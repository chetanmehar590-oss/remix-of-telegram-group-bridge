import { ObjectId, type Db } from "mongodb";
import { z } from "zod";
import { HttpError } from "./http.server";
import {
  DEFAULT_BACKUP_SETTINGS,
  validateSettings,
  storedBackupSettings,
  nextBackupAt,
  encryptionKey,
} from "../../../worker/backup-core.mjs";
import { backupStorage } from "../../../worker/backup-storage.mjs";
import { auditBackup, previewRestore } from "../../../worker/backup-engine.mjs";
import { checksum, decryptSnapshot } from "../../../worker/backup-core.mjs";
const idSchema = z.string().regex(/^[a-f0-9]{24}$/);
function configured() {
  try {
    encryptionKey();
    return true;
  } catch {
    return false;
  }
}
export async function databaseDashboard(db: Db) {
  const start = performance.now();
  await db.command({ ping: 1 });
  const responseMs = Math.round(performance.now() - start);
  const definitions = await db.listCollections({}, { nameOnly: false }).toArray();
  const collections = [];
  for (const c of definitions) {
    if (c.type !== "collection") continue;
    const count = await db.collection(c.name).countDocuments();
    const indexes = await db.collection(c.name).listIndexes().toArray();
    collections.push({
      name: c.name,
      count,
      indexes: indexes.map((i) => ({
        name: i.name,
        key: i.key,
        unique: i.unique === true,
        expireAfterSeconds: i.expireAfterSeconds ?? null,
      })),
      validator: !!c.options?.["validator"],
    });
  }
  let storageBytes: null | number = null,
    storageError: null | string = null;
  try {
    const stats = await db.stats({ scale: 1 });
    storageBytes = Number(stats["storageSize"]) + Number(stats["indexSize"]);
  } catch {
    storageError = "Storage statistics are unavailable for this database role";
  }
  const [last, backupJobs, history, settings, lastError, failedOperations] = await Promise.all([
    db
      .collection("backups")
      .find({ status: "Completed" })
      .sort({ completed_at: -1 })
      .limit(1)
      .toArray(),
    db.collection("backup_jobs").find().sort({ created_at: -1 }).limit(50).toArray(),
    db.collection("restore_history").find().sort({ created_at: -1 }).limit(50).toArray(),
    db.collection("backup_settings").findOne({ key: "global" }),
    db
      .collection("system_logs")
      .find({ source: "database", level: "error" })
      .sort({ createdAt: -1 })
      .limit(1)
      .toArray(),
    db.collection("system_error_logs").countDocuments(),
  ]);
  const backups = await db
    .collection("backups")
    .find()
    .sort({ created_at: -1 })
    .limit(50)
    .toArray();
  return {
    connection: "Connected",
    database: db.databaseName,
    totalCollections: collections.length,
    totalDocuments: collections.reduce((n, c) => n + c.count, 0),
    storageBytes,
    storageError,
    responseMs,
    health: storageError ? "Connected; statistics restricted" : "Connected",
    poolHealth: "Request connected (pool size 1); server-wide pool metrics unavailable",
    lastDatabaseError: lastError.length
      ? "A database connectivity error was recorded; review Logs & Reports"
      : null,
    failedOperations,
    backupFailures: await db.collection("backup_jobs").countDocuments({ status: "Failed" }),
    lastBackup: last[0]?.["completed_at"] ?? null,
    backupStatus: backupJobs[0]?.["status"] ?? "No backup jobs",
    collections,
    backups: backups.map((b) => ({
      _id: String(b._id),
      kind: b["kind"],
      status: b["status"],
      bytes: b["bytes"],
      collections: b["collections"],
      created_at: b["created_at"],
      completed_at: b["completed_at"],
      error: b["error"],
    })),
    jobs: backupJobs.map((j) => ({
      _id: String(j._id),
      kind: j["kind"],
      status: j["status"],
      attempts: j["attempts"],
      created_at: j["created_at"],
      error: j["error"],
    })),
    restores: history.map((h) => ({
      _id: String(h._id),
      backup_id: h["backup_id"],
      safety_backup_id: h["safety_backup_id"],
      status: h["status"],
      created_at: h["created_at"],
    })),
    settings: storedBackupSettings(settings?.["values"] ?? DEFAULT_BACKUP_SETTINGS),
    nextRun: settings?.["next_run_at"] ?? null,
    storageConfigured: configured(),
  };
}
export async function saveBackupSettings(db: Db, actor: number, input: unknown) {
  let values;
  try {
    values = validateSettings(input);
  } catch {
    throw new HttpError(400, "Invalid backup settings");
  }
  if (values.enabled && !configured())
    throw new HttpError(
      503,
      "Configure backup encryption before enabling automatic backups",
    );
  await db
    .collection("backup_settings")
    .updateOne(
      { key: "global" },
      {
        $set: {
          values,
          next_run_at: values.enabled ? nextBackupAt(values) : null,
          updated_at: new Date(),
          updated_by: actor,
        },
      },
      { upsert: true },
    );
  await auditBackup(db, actor, "settings", "global");
  return values;
}
const requestSchema = z
  .object({
    action: z.enum(["create", "verify", "restore", "delete", "download", "retry"]),
    id: idSchema.optional(),
    confirmation: z.string().max(100).optional(),
    idempotencyKey: z.string().uuid().optional(),
  })
  .strict();
export async function databaseAction(db: Db, actor: number, input: unknown) {
  const d = requestSchema.parse(input);
  if (!configured())
    throw new HttpError(503, "Backup encryption is not configured");
  if (d.action === "create") {
    if (!d.idempotencyKey) throw new HttpError(400, "Idempotency key required");
    const id = new ObjectId();
    await db
      .collection("backup_jobs")
      .updateOne(
        { dedupe_key: `manual:${actor}:${d.idempotencyKey}` },
        {
          $setOnInsert: {
            _id: id,
            kind: "Backup",
            backup_kind: "Manual",
            owner_id: actor,
            status: "Queued",
            attempts: 0,
            created_at: new Date(),
            next_attempt_at: new Date(),
          },
        },
        { upsert: true },
      );
    await auditBackup(db, actor, "queued", id);
    return { status: "Queued" };
  }
  if (!d.id) throw new HttpError(400, "Backup ID required");
  const backupId = d.id,
    oid = new ObjectId(backupId);
  if (d.action === "retry") {
    const job = await db
      .collection("backup_jobs")
      .findOne({ _id: oid, kind: "Backup", status: "Failed" });
    if (!job)
      throw new HttpError(409, "Only failed backup jobs can retry; restores require inspection");
    await db
      .collection("backup_jobs")
      .updateOne(
        { _id: oid, status: "Failed" },
        { $set: { status: "Queued", attempts: 0, next_attempt_at: new Date() } },
      );
    await auditBackup(db, actor, "retry", d.id);
    return { status: "Queued" };
  }
  const b = await db.collection("backups").findOne({ _id: oid, status: "Completed" });
  if (!b) throw new HttpError(404, "Completed backup not found");
  const storage = backupStorage(db),
    key = encryptionKey();
  if (d.action === "download") {
    const bytes = await storage.get(String(b["object_key"]));
    if (checksum(bytes) !== b["sha256"]) throw new HttpError(409, "Backup integrity mismatch");
    const snapshot = decryptSnapshot(bytes, key);
    if (snapshot.database !== db.databaseName) throw new HttpError(409, "Backup database mismatch");
    await auditBackup(db, actor, "download", d.id);
    return new Response(new Uint8Array(bytes), { headers: {
      "content-type": "application/octet-stream",
      "content-disposition": `attachment; filename="yonic-backup-${d.id}.ybk"`,
      "cache-control": "private, no-store",
      "x-content-type-options": "nosniff",
    } });
  }
  if (d.action === "verify") {
    const p = await previewRestore(db, d.id, storage, key);
    await auditBackup(db, actor, "verified", d.id);
    return p;
  }
  if (d.action === "delete") {
    if (d.confirmation !== `DELETE ${d.id}`)
      throw new HttpError(400, "Explicit delete confirmation required");
    if (
      b["kind"] === "Safety" ||
      (await db
        .collection("restore_history")
        .findOne({ $or: [{ backup_id: d.id }, { safety_backup_id: d.id }] }))
    )
      throw new HttpError(409, "Restore-related backups are protected");
    const latest = await db
      .collection("backups")
      .find({ status: "Completed" })
      .sort({ completed_at: -1 })
      .limit(1)
      .toArray();
    if (String(latest[0]?.["_id"]) === d.id)
      throw new HttpError(409, "The latest successful backup is protected");
    await storage.remove(String(b["object_key"]));
    await db
      .collection("backups")
      .updateOne(
        { _id: oid, status: "Completed" },
        { $set: { status: "Deleted", deleted_at: new Date() } },
      );
    await auditBackup(db, actor, "deleted", d.id);
    return { status: "Deleted" };
  }
  if (d.confirmation !== `RESTORE ${d.id}`)
    throw new HttpError(400, "Explicit restore confirmation required");
  const m = await db.collection("maintenance_settings").findOne({ key: "global" });
  if (
    m?.["values"]?.maintenance !== true ||
    m["values"].maintenanceStart ||
    m["values"].maintenanceEnd
  )
    throw new HttpError(409, "Enable unscheduled maintenance before restoring");
  await previewRestore(db, d.id, storage, key);
  if (!d.idempotencyKey) throw new HttpError(400, "Idempotency key required");
  const id = new ObjectId(),
    dedupe_key = `restore:${actor}:${d.idempotencyKey}`;
  const session = db.client.startSession();
  try {
    await session.withTransaction(async () => {
      const existing = await db.collection("backup_jobs").findOne({ dedupe_key }, { session });
      if (existing) return;
      await db
        .collection("backup_jobs")
        .insertOne(
          {
            _id: id,
            dedupe_key,
            kind: "Restore",
            backup_id: d.id,
            owner_id: actor,
            status: "Queued",
            attempts: 0,
            created_at: new Date(),
            next_attempt_at: new Date(),
          },
          { session },
        );
      await db
        .collection("restore_history")
        .insertOne(
          { _id: id, backup_id: d.id, status: "Queued", owner_id: actor, created_at: new Date() },
          { session },
        );
      await auditBackup(db, actor, "restore_confirmed", backupId, session);
    });
  } finally {
    await session.endSession();
  }
  return { status: "Queued" };
}
