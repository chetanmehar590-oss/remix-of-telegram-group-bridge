import { ObjectId, BSON } from "mongodb";
import {
  DEFAULT_BACKUP_SETTINGS,
  storedBackupSettings,
  nextBackupAt,
  includedCollection,
  restorableCollection,
  safeDocument,
  encryptSnapshot,
  decryptSnapshot,
  encryptionKey,
  checksum,
  metadataKey,
  MAX_BACKUP_BYTES,
} from "./backup-core.mjs";
import { backupStorage } from "./backup-storage.mjs";
import { safeAutoNotify } from "./notification-core.mjs";
export async function auditBackup(db, actor, event, id, session) {
  await db.collection("activity_logs").insertOne(
    {
      telegramId: actor,
      action: `owner:backup:${event}`,
      meta: { backup_id: String(id) },
      createdAt: new Date(),
    },
    session ? { session } : {},
  );
}
export async function captureSnapshot(db) {
  const cols = (await db.listCollections().toArray()).filter(
    (c) => c.type === "collection" && includedCollection(c.name),
  );
  const definitions = [];
  for (const c of cols) {
    definitions.push({
      name: c.name,
      options: c.options ?? {},
      indexes: await db.collection(c.name).listIndexes().toArray(),
    });
  }
  const session = db.client.startSession();
  let snapshot;
  try {
    await session.withTransaction(
      async () => {
        snapshot = {
          version: 1,
          database: db.databaseName,
          createdAt: new Date(),
          collections: [],
        };
        let size = 0;
        for (const c of definitions) {
          const documents = [];
          for await (const doc of db.collection(c.name).find({}, { session })) {
            const safe = safeDocument(c.name, doc);
            size += Buffer.byteLength(BSON.EJSON.stringify(safe, { relaxed: false }));
            if (size > MAX_BACKUP_BYTES) throw new Error("Snapshot exceeds the safe 12 MiB limit");
            documents.push(safe);
          }
          snapshot.collections.push({ ...c, documents });
        }
      },
      { readConcern: { level: "snapshot" }, writeConcern: { w: "majority" } },
    );
  } finally {
    await session.endSession();
  }
  return snapshot;
}
export async function createStoredBackup(db, id, actor, kind, storage, key) {
  const snapshot = await captureSnapshot(db),
    bytes = encryptSnapshot(snapshot, key),
    object_key = `yonic-backups/${id}.ybk`;
  await storage.put(object_key, bytes);
  const verify = await storage.get(object_key);
  if (checksum(verify) !== checksum(bytes))
    throw new Error("Uploaded backup failed integrity check");
  decryptSnapshot(verify, key);
  const result = {
    object_key,
    storage_provider: "MongoDB Atlas",
    sha256: checksum(bytes),
    bytes: bytes.length,
    database: db.databaseName,
    collections: snapshot.collections.map((c) => ({ name: c.name, count: c.documents.length })),
    completed_at: new Date(),
  };
  await db.collection("backups").updateOne(
    { _id: new ObjectId(String(id)) },
    {
      $set: { ...result, status: "Completed", kind, owner_id: actor },
      $setOnInsert: { created_at: new Date() },
    },
    { upsert: true },
  );
  await auditBackup(db, actor, "completed", id);
  return result;
}
export async function loadVerifiedBackup(db, id, storage, key) {
  const b = await db.collection("backups").findOne({ _id: new ObjectId(id), status: "Completed" });
  if (!b) throw new Error("Completed backup not found");
  const bytes = await storage.get(b.object_key);
  if (checksum(bytes) !== b.sha256) throw new Error("Backup integrity mismatch");
  const snapshot = decryptSnapshot(bytes, key);
  if (snapshot.database !== db.databaseName) throw new Error("Backup database mismatch");
  return { backup: b, snapshot };
}
export async function previewRestore(db, id, storage, key) {
  const { snapshot } = await loadVerifiedBackup(db, id, storage, key);
  return {
    backup_id: id,
    database: snapshot.database,
    created_at: snapshot.createdAt,
    collections: snapshot.collections
      .filter((c) => restorableCollection(c.name))
      .map((c) => ({ name: c.name, count: c.documents.length })),
    excluded: snapshot.collections.filter((c) => !restorableCollection(c.name)).map((c) => c.name),
    warning:
      "Credentials are omitted. Accounts reconnect; queued work stays paused. Audit history and current security controls are preserved.",
  };
}
export async function restoreVerified(db, id, actor, historyId, storage, key) {
  const { snapshot } = await loadVerifiedBackup(db, id, storage, key);
  const targets = snapshot.collections.filter((c) => restorableCollection(c.name)),
    current = (await db.listCollections().toArray()).filter(
      (c) => c.type === "collection" && restorableCollection(c.name),
    );
  if (
    current.length !== targets.length ||
    current.some((c) => !targets.some((t) => t.name === c.name))
  )
    throw new Error("Collection set changed; restore rejected");
  for (const c of current) {
    const t = targets.find((t) => t.name === c.name);
    if (
      metadataKey({
        options: c.options ?? {},
        indexes: await db.collection(c.name).listIndexes().toArray(),
      }) !== metadataKey(t)
    )
      throw new Error("Indexes or validators changed; restore rejected");
  }
  const safetyId = new ObjectId();
  await createStoredBackup(db, safetyId, actor, "Safety", storage, key);
  await db
    .collection("restore_history")
    .updateOne(
      { _id: historyId },
      { $set: { safety_backup_id: String(safetyId), phase: "Safety verified" } },
    );
  const session = db.client.startSession();
  try {
    await session.withTransaction(
      async () => {
        for (const c of targets) {
          if (c.name === "users") {
            const live = await db
              .collection("users")
              .find({}, { session, projection: { telegram_id: 1, account_status: 1 } })
              .toArray();
            const statuses = new Map(live.map((u) => [Number(u.telegram_id), u.account_status]));
            for (const d of c.documents) {
              const status = statuses.get(Number(d.telegram_id));
              if (["banned", "disabled", "inactive"].includes(status)) d.account_status = status;
            }
          }
          await db.collection(c.name).deleteMany({}, { session });
          if (c.documents.length)
            await db.collection(c.name).insertMany(c.documents, { session, ordered: true });
        }
        await auditBackup(db, actor, "restored", id, session);
        await db
          .collection("restore_history")
          .updateOne(
            { _id: historyId },
            { $set: { status: "Completed", completed_at: new Date() } },
            { session },
          );
      },
      {
        readConcern: { level: "snapshot" },
        writeConcern: { w: "majority" },
        maxCommitTimeMS: 30000,
      },
    );
  } finally {
    await session.endSession();
  }
}
export function backupEngine(
  db,
  {
    workerId,
    clock = () => Date.now(),
    storageFactory = () => backupStorage(db),
    keyFactory = () => encryptionKey(),
    notify = safeAutoNotify,
    beforeRestore = async () => {},
    afterRestore = async () => {},
  },
) {
  const jobs = db.collection("backup_jobs"),
    runtime = db.collection("backup_runtime");
  let busy = false;
  async function tick() {
    if (busy) return;
    busy = true;
    let acquired = false,
      heartbeat;
    try {
      const time = new Date(clock());
      await runtime.updateOne(
        { _id: "global" },
        { $setOnInsert: { key: "global", lease_until: new Date(0), restoring: false } },
        { upsert: true },
      );
      const lock = await runtime.findOneAndUpdate(
        { _id: "global", lease_until: { $lte: time } },
        { $set: { worker_id: workerId, lease_until: new Date(clock() + 300000) } },
        { returnDocument: "after" },
      );
      if (!lock) return;
      acquired = true;
      heartbeat = setInterval(() => {
        void runtime
          .updateOne(
            { _id: "global", worker_id: workerId },
            { $set: { lease_until: new Date(clock() + 300000) } },
          )
          .catch(() => {});
      }, 30000);
      const now = new Date(clock()),
        settings = storedBackupSettings(
          (await db.collection("backup_settings").findOne({ key: "global" }))?.values ??
            DEFAULT_BACKUP_SETTINGS,
        );
      const expired = await jobs
        .find({ status: "Running", lease_until: { $lte: now } })
        .limit(50)
        .toArray();
      for (const j of expired) {
        const done = await db
          .collection(j.kind === "Restore" ? "restore_history" : "backups")
          .findOne({ _id: j._id, status: "Completed" });
        const status = done
          ? "Completed"
          : j.kind === "Restore" || Number(j.attempts ?? 0) >= 3
            ? "Failed"
            : "Retry";
        await jobs.updateOne(
          { _id: j._id, status: "Running" },
          {
            $set: {
              status,
              next_attempt_at: now,
              error: done ? null : "Worker interrupted; restore outcomes require inspection",
            },
          },
        );
        if (j.kind === "Restore" && !done) {
          await db.collection("restore_history").updateOne(
            { _id: j._id },
            {
              $set: {
                status: "Failed",
                error: "Worker interrupted; verify data and safety backup before a new restore",
              },
            },
          );
          await auditBackup(db, j.owner_id, "interrupted", j._id);
          if (settings.notifications)
            await notify(db, {
              event: "backup_failed",
              userId: j.owner_id,
              key: String(j._id),
              vars: { kind: "Restore" },
            });
        }
      }
      const conf = await db.collection("backup_settings").findOne({ key: "global" });
      if (settings.enabled && conf?.next_run_at && conf.next_run_at <= now) {
        const occurrence = conf.next_run_at.toISOString(),
          id = new ObjectId();
        await jobs.updateOne(
          { dedupe_key: `scheduled:${occurrence}` },
          {
            $setOnInsert: {
              _id: id,
              kind: "Backup",
              backup_kind: settings.frequency,
              status: "Queued",
              attempts: 0,
              owner_id: Number(process.env.OWNER_TELEGRAM_ID),
              created_at: now,
              next_attempt_at: now,
            },
          },
          { upsert: true },
        );
        await db
          .collection("backup_settings")
          .updateOne(
            { key: "global", next_run_at: conf.next_run_at },
            { $set: { next_run_at: nextBackupAt(settings, now) } },
          );
      }
      // Retention uses successful metadata only; never delete the newest successful or a restore safety backup.
      const cutoff = new Date(clock() - settings.retentionDays * 86400000),
        latest = await db
          .collection("backups")
          .find({ status: "Completed" })
          .sort({ completed_at: -1 })
          .limit(1)
          .toArray();
      const old = await db
        .collection("backups")
        .find({
          status: "Completed",
          kind: { $ne: "Safety" },
          completed_at: { $lt: cutoff },
          _id: { $nin: latest.map((b) => b._id) },
        })
        .limit(20)
        .toArray();
      for (const b of old) {
        const used = await db
          .collection("restore_history")
          .findOne({ backup_id: String(b._id), status: { $in: ["Queued", "Running"] } });
        if (used) continue;
        try {
          await storageFactory().remove(b.object_key);
        } catch {
          await db
            .collection("system_logs")
            .insertOne({
              source: "backup-worker",
              level: "error",
              message: "Backup retention deletion failed",
              createdAt: new Date(),
            })
            .catch(() => {});
          continue;
        }
        await db
          .collection("backups")
          .updateOne(
            { _id: b._id, status: "Completed" },
            { $set: { status: "Deleted", deleted_at: new Date(clock()) } },
          );
        await auditBackup(db, Number(process.env.OWNER_TELEGRAM_ID), "retention_deleted", b._id);
      }
      const job = await jobs.findOneAndUpdate(
        { status: { $in: ["Queued", "Retry"] }, next_attempt_at: { $lte: now } },
        {
          $set: {
            status: "Running",
            worker_id: workerId,
            lease_until: new Date(clock() + 300000),
            started_at: now,
          },
          $inc: { attempts: 1 },
        },
        { sort: { created_at: 1 }, returnDocument: "after" },
      );
      if (!job) return;
      const lease = setInterval(() => {
        void jobs
          .updateOne(
            { _id: job._id, status: "Running", worker_id: workerId },
            { $set: { lease_until: new Date(clock() + 300000) } },
          )
          .catch(() => {});
      }, 30000);
      try {
        const storage = storageFactory(),
          key = keyFactory();
        await auditBackup(db, job.owner_id, "started", job._id);
        if (job.kind === "Restore") {
          await runtime.updateOne(
            { _id: "global", worker_id: workerId },
            { $set: { restoring: true } },
          );
          await beforeRestore();
          const m = await db.collection("maintenance_settings").findOne({ key: "global" });
          if (
            m?.values?.maintenance !== true ||
            m.values.maintenanceStart ||
            m.values.maintenanceEnd
          )
            throw new Error("Unscheduled maintenance mode is required before restore");
          await restoreVerified(db, job.backup_id, job.owner_id, job._id, storage, key);
        } else
          await createStoredBackup(
            db,
            job._id,
            job.owner_id,
            job.backup_kind ?? "Manual",
            storage,
            key,
          );
        await jobs.updateOne(
          { _id: job._id, status: "Running", worker_id: workerId },
          { $set: { status: "Completed", completed_at: new Date(clock()) } },
        );
        if (settings.notifications)
          await notify(db, {
            event: "backup_completed",
            userId: job.owner_id,
            key: String(job._id),
            vars: { kind: job.kind },
          });
      } catch (e) {
        const committed = await db
          .collection(job.kind === "Restore" ? "restore_history" : "backups")
          .findOne({ _id: job._id, status: "Completed" });
        if (committed) {
          await jobs.updateOne(
            { _id: job._id, status: "Running", worker_id: workerId },
            { $set: { status: "Completed", completed_at: new Date(clock()) } },
          );
          return;
        }
        const retry = job.kind !== "Restore" && job.attempts < 3;
        const error =
          "Backup operation failed; check storage, encryption configuration and database access";
        await jobs.updateOne(
          { _id: job._id, status: "Running", worker_id: workerId },
          {
            $set: {
              status: retry ? "Retry" : "Failed",
              error,
              next_attempt_at: new Date(clock() + 60000 * job.attempts),
              completed_at: new Date(clock()),
            },
          },
        );
        await db
          .collection(job.kind === "Restore" ? "restore_history" : "backups")
          .updateOne(
            { _id: job._id, status: { $ne: "Completed" } },
            {
              $set: { status: retry ? "Retry" : "Failed", error },
              $setOnInsert: { created_at: now },
            },
            { upsert: true },
          )
          .catch(() => {});
        await auditBackup(db, job.owner_id, "failed", job._id);
        if (settings.notifications && !retry)
          await notify(db, {
            event: "backup_failed",
            userId: job.owner_id,
            key: String(job._id),
            vars: { kind: job.kind },
          });
      } finally {
        clearInterval(lease);
        if (job.kind === "Restore") {
          await runtime.updateOne(
            { _id: "global", worker_id: workerId },
            { $set: { restoring: false } },
          );
          await afterRestore();
        }
      }
    } finally {
      if (heartbeat) clearInterval(heartbeat);
      if (acquired)
        await runtime
          .updateOne(
            { _id: "global", worker_id: workerId },
            { $set: { lease_until: new Date(0), restoring: false } },
          )
          .catch(() => {});
      busy = false;
    }
  }
  return { tick };
}
