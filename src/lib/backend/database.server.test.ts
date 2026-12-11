// MongoDB stand-ins: these tests do not certify a live Atlas deployment.
import { beforeEach, describe, it, expect, vi } from "vitest";
import { Binary, BSON, ObjectId, type Db, type Document } from "mongodb";
import { Query } from "mingo";
import { randomBytes } from "node:crypto";
import {
  DEFAULT_BACKUP_SETTINGS,
  validateSettings,
  storedBackupSettings,
  includedCollection,
  nextBackupAt,
  redact,
  safeDocument,
  encryptSnapshot,
  decryptSnapshot,
  checksum,
  encryptionKey,
  validateSnapshot,
  type Snapshot,
} from "../../../worker/backup-core.mjs";
import {
  captureSnapshot,
  createStoredBackup,
  previewRestore,
  restoreVerified,
  backupEngine,
} from "../../../worker/backup-engine.mjs";
import {
  backupStorage,
  type BackupStorage,
} from "../../../worker/backup-storage.mjs";
let db: Db,
  rows: Record<string, Document[]>,
  failInsert = "";
vi.mock("./mongo.server", () => ({ withDb: (fn: (db: Db) => unknown) => fn(db) }));
vi.mock("./security.server", () => ({ checkSession: async () => ({}) }));
const { databaseDashboard, databaseAction, saveBackupSettings } = await import("./database.server");
const { Route } = await import("../../routes/api/admin/database/index");
const { signSession } = await import("./telegram-auth");
const owner = 1000000001,
  secret = "testing-session-signature-only".repeat(2),
  key = randomBytes(32);
function fakeDb(): Db {
  const match = (d: Document, f: Document) => new Query(f).test(d);
  const clone = (v: unknown) =>
    BSON.EJSON.parse(BSON.EJSON.stringify(v, { relaxed: false }), { relaxed: false }) as Record<
      string,
      Document[]
    >;
  const session = {
    async withTransaction(fn: () => Promise<void>) {
      const old = clone(rows);
      try {
        await fn();
      } catch (e) {
        rows = old;
        throw e;
      }
    },
    async endSession() {},
  };
  return {
    databaseName: "yonic",
    client: { startSession: () => session },
    command: async () => ({ ok: 1 }),
    stats: async () => ({ storageSize: 100, indexSize: 25 }),
    listCollections: () => ({
      toArray: async () =>
        Object.keys(rows).map((name) => ({ name, type: "collection", options: {} })),
    }),
    collection(name: string) {
      rows[name] ??= [];
      return {
        listIndexes: () => ({ toArray: async () => [{ v: 2, name: "_id_", key: { _id: 1 } }] }),
        countDocuments: async (f: Document = {}) =>
          (rows[name] ?? []).filter((d) => match(d, f)).length,
        findOne: async (f: Document = {}) => (rows[name] ?? []).find((d) => match(d, f)) ?? null,
        find(f: Document = {}) {
          let out = (rows[name] ?? []).filter((d) => match(d, f));
          const cur = {
            sort(s: Document) {
              const item = Object.entries(s)[0];
              if (item) {
                const [k, dir] = item;
                out = [...out].sort(
                  (a, b) => (a[k] > b[k] ? 1 : a[k] < b[k] ? -1 : 0) * Number(dir),
                );
              }
              return cur;
            },
            limit(n: number) {
              out = out.slice(0, n);
              return cur;
            },
            toArray: async () => out,
            async *[Symbol.asyncIterator]() {
              yield* out;
            },
          };
          return cur;
        },
        async updateOne(f: Document, u: Document, o: Document = {}) {
          let d = (rows[name] ?? []).find((d) => match(d, f));
          if (!d && o["upsert"]) {
            d = { _id: new ObjectId(), ...f, ...u["$setOnInsert"] };
            if (d) rows[name]?.push(d);
          }
          if (!d) return { matchedCount: 0 };
          Object.assign(d, u["$set"] ?? {});
          for (const [k, v] of Object.entries(u["$inc"] ?? {}))
            d[k] = Number(d[k] ?? 0) + Number(v);
          return { matchedCount: 1 };
        },
        async updateMany(f: Document, u: Document) {
          for (const d of rows[name] ?? []) if (match(d, f)) Object.assign(d, u["$set"] ?? {});
        },
        async findOneAndUpdate(f: Document, u: Document) {
          const d = (rows[name] ?? []).find((d) => match(d, f));
          if (!d) return null;
          Object.assign(d, u["$set"] ?? {});
          for (const [k, v] of Object.entries(u["$inc"] ?? {}))
            d[k] = Number(d[k] ?? 0) + Number(v);
          return d;
        },
        async insertOne(d: Document) {
          if (failInsert === name) throw new Error("Insertion failed");
          rows[name]?.push({ _id: new ObjectId(), ...d });
          return {};
        },
        async insertMany(d: Document[]) {
          if (failInsert === name) throw new Error("Insertion failed");
          rows[name]?.push(...d);
        },
        async deleteMany(f: Document) {
          rows[name] = (rows[name] ?? []).filter((d) => !match(d, f));
        },
        async deleteOne(f: Document) {
          const index = (rows[name] ?? []).findIndex((d) => match(d, f));
          if (index >= 0) rows[name]?.splice(index, 1);
        },
      };
    },
  } as unknown as Db;
}
function memoryStorage() {
  const objects = new Map<string, Buffer>();
  const storage: BackupStorage = {
    put: vi.fn(async (k, b) => {
      objects.set(k, Buffer.from(b));
    }),
    get: vi.fn(async (k) => {
      const b = objects.get(k);
      if (!b) throw new Error("missing");
      return b;
    }),
    remove: vi.fn(async (k) => {
      objects.delete(k);
    }),
  };
  return { storage, objects };
}
const snapshot = (): Snapshot => ({
  version: 1,
  database: "yonic",
  createdAt: new Date("2026-12-10"),
  collections: [
    {
      name: "users",
      options: {},
      indexes: [{ name: "_id_", key: { _id: 1 } }],
      documents: [
        { _id: new ObjectId(), telegram_id: 501, registration_date: new Date("2026-12-01") },
      ],
    },
  ],
});
beforeEach(() => {
  rows = {
    users: [{ _id: new ObjectId(), telegram_id: 501, first_name: "Real row from stand-in" }],
    wallets: [{ _id: new ObjectId(), telegramId: 501, balance: 20 }],
    plans: [],
  };
  failInsert = "";
  db = fakeDb();
  process.env["OWNER_TELEGRAM_ID"] = String(owner);
  process.env["SESSION_SECRET"] = secret;
  vi.unstubAllEnvs();
});
function config() {
  vi.stubEnv("BACKUP_ENCRYPTION_KEY", key.toString("base64"));
}
describe("encryption and credential-free snapshots", () => {
  it("encrypts backup data and preserves BSON identity/dates after decryption", () => {
    const s = snapshot(),
      bytes = encryptSnapshot(s, key);
    expect(bytes.includes(Buffer.from("telegram_id"))).toBe(false);
    const result = decryptSnapshot(bytes, key);
    expect(result.collections[0]?.documents[0]?.["_id"]).toBeInstanceOf(ObjectId);
    expect(result.collections[0]?.documents[0]?.["registration_date"]).toBeInstanceOf(Date);
    expect(checksum(bytes)).toHaveLength(64);
  });
  it("rejects tampering and the wrong encryption key", () => {
    const bytes = encryptSnapshot(snapshot(), key),
      bad = Buffer.from(bytes);
    bad[40] = (bad[40] ?? 0) ^ 1;
    expect(() => decryptSnapshot(bad, key)).toThrow();
    expect(() => decryptSnapshot(bytes, randomBytes(32))).toThrow();
  });
  it("rejects unconfigured or malformed encryption keys", () => {
    expect(() => encryptionKey({})).toThrow();
    expect(() => encryptionKey({ BACKUP_ENCRYPTION_KEY: "abc" })).toThrow();
  });
  it("removes nested credentials, token strings and session material", () => {
    expect(
      redact({
        safe: 1,
        nested: {
          botToken: "do not export",
          session: "x",
          text: "mongodb://user:password@host/db",
        },
        password: "x",
      }),
    ).toEqual({ safe: 1, nested: { text: "[redacted]" } });
    expect(
      safeDocument("telegram_accounts", {
        _id: "a",
        encrypted_session_reference: "encrypted",
        connection_status: "connected",
        forwarding_enabled: true,
      }),
    ).toEqual({ _id: "a", connection_status: "disconnected", forwarding_enabled: false });
  });
  it("rejects imported manifests containing credential fields", () => {
    const s = snapshot();
    s.collections[0]?.documents.push({ _id: "x", botToken: "x" });
    expect(() => validateSnapshot(s)).toThrow("credentials");
  });
  it("pauses restored tasks and marks interrupted sends unknown", () => {
    expect(safeDocument("forwarding_queue", { _id: "q", status: "sending" })["status"]).toBe(
      "unknown",
    );
    expect(
      safeDocument("scheduled_tasks", { _id: "s", status: "running", enabled: true }),
    ).toMatchObject({ status: "paused", enabled: false });
  });
  it("enforces the bounded 12 MiB snapshot cap", () => {
    const s = snapshot();
    s.collections[0]?.documents.push({ _id: "x", text: "x".repeat(12 * 1024 * 1024) });
    expect(() => encryptSnapshot(s, key)).toThrow("12 MiB");
  });
  it("captures real stand-in collections and excludes authentication sessions", async () => {
    rows["security_sessions"] = [{ _id: "session", token: "secret" }];
    const s = await captureSnapshot(db);
    expect(s.collections.map((c) => c.name)).toEqual(["users", "wallets", "plans"]);
    expect(s.collections[0]?.documents).toHaveLength(1);
  });
});
describe("database inspection and storage", () => {
  it("returns exact collection counts, indexes and measured storage", async () => {
    const result = await databaseDashboard(db);
    expect(result.totalCollections).toBe(3);
    expect(result.totalDocuments).toBe(2);
    expect(result.storageBytes).toBe(125);
    expect(result.collections[0]?.indexes[0]?.key).toEqual({ _id: 1 });
    expect(result.lastBackup).toBeNull();
  });
  it("propagates failed database connectivity instead of a healthy reading", async () => {
    vi.spyOn(db, "command").mockRejectedValue(new Error("Disconnected"));
    await expect(databaseDashboard(db)).rejects.toThrow("Disconnected");
  });
  it("marks storage statistics unavailable when access is denied", async () => {
    vi.spyOn(db, "stats").mockRejectedValue(new Error("Denied"));
    const r = await databaseDashboard(db);
    expect(r.storageBytes).toBeNull();
    expect(r.storageError).toContain("unavailable");
  });
  it("uploads, reads back, verifies integrity and only then marks Completed", async () => {
    const { storage } = memoryStorage(),
      id = new ObjectId();
    await createStoredBackup(db, id, owner, "Manual", storage, key);
    expect(storage.put).toHaveBeenCalledOnce();
    expect(storage.get).toHaveBeenCalledOnce();
    expect(rows["backups"]?.[0]).toMatchObject({ status: "Completed", kind: "Manual" });
    const p = await previewRestore(db, String(id), storage, key);
    expect(p.collections.map((c) => c.name)).toEqual(["users", "wallets", "plans"]);
  });
  it("does not mark a failed upload as completed", async () => {
    const { storage } = memoryStorage();
    vi.mocked(storage.put).mockRejectedValue(new Error("Upload failed"));
    await expect(
      createStoredBackup(db, new ObjectId(), owner, "Manual", storage, key),
    ).rejects.toThrow();
    expect(rows["backups"]?.some((b) => b["status"] === "Completed") ?? false).toBe(false);
  });
  it("rejects corrupt stored objects before restore writes", async () => {
    const { storage, objects } = memoryStorage(),
      id = new ObjectId();
    await createStoredBackup(db, id, owner, "Manual", storage, key);
    objects.set(`yonic-backups/${id}.ybk`, Buffer.from("corrupted"));
    await expect(previewRestore(db, String(id), storage, key)).rejects.toThrow("integrity");
  });
  it("requires encryption before queuing backup work", async () => {
    await expect(
      databaseAction(db, owner, { action: "create", idempotencyKey: crypto.randomUUID() }),
    ).rejects.toMatchObject({ status: 503 });
  });
  it("queues manual requests once for the same idempotency key", async () => {
    config();
    const idempotencyKey = crypto.randomUUID();
    await databaseAction(db, owner, { action: "create", idempotencyKey });
    await databaseAction(db, owner, { action: "create", idempotencyKey });
    expect(rows["backup_jobs"]).toHaveLength(1);
  });
  it("validates storage key paths for downloads", async () => {
    config();
    await expect(backupStorage(db).get("../secrets")).rejects.toThrow(
      "Invalid backup file",
    );
  });
  it("stores encrypted bytes in MongoDB without external calls or storage credentials", async () => {
    config();
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const storage = backupStorage(db), id = new ObjectId();
    await createStoredBackup(db, id, owner, "Manual", storage, key);
    expect(rows["backup_files"]?.[0]?.["data"]).toBeInstanceOf(Binary);
    expect(rows["backups"]?.[0]?.["storage_provider"]).toBe("MongoDB Atlas");
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(includedCollection("backup_files")).toBe(false);
    const snapshot = await captureSnapshot(db);
    expect(snapshot.collections.some(c => c.name === "backup_files")).toBe(false);
    await storage.remove(`yonic-backups/${id}.ybk`);
    await expect(storage.get(`yonic-backups/${id}.ybk`)).rejects.toThrow("not available");
    fetchSpy.mockRestore();
  });
  it("rejects oversized MongoDB backup files without writing them", async () => {
    await expect(backupStorage(db).put(`yonic-backups/${new ObjectId()}.ybk`, Buffer.alloc(12 * 1024 * 1024 + 33))).rejects.toThrow("safe limit");
    expect(rows["backup_files"]).toHaveLength(0);
  });
  it("returns only validated encrypted download bytes with private attachment headers", async () => {
    config();
    const id = new ObjectId(), storage = backupStorage(db);
    await createStoredBackup(db, id, owner, "Manual", storage, key);
    const response = await databaseAction(db, owner, { action: "download", id: String(id) });
    expect(response).toBeInstanceOf(Response);
    if (!(response instanceof Response)) throw new Error("Missing binary response");
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(response.headers.get("content-disposition")).toContain("attachment;");
    const bytes = Buffer.from(await response.arrayBuffer());
    expect(decryptSnapshot(bytes, key).database).toBe("yonic");
  });
  it("refuses corrupted or missing downloads instead of producing an external link", async () => {
    config();
    const id = new ObjectId(), storage = backupStorage(db);
    await createStoredBackup(db, id, owner, "Manual", storage, key);
    const file = rows["backup_files"]?.[0];
    if (!file) throw new Error("Missing file");
    file["data"] = new Binary(Buffer.alloc(Number(file["bytes"])));
    await expect(databaseAction(db, owner, { action: "download", id: String(id) })).rejects.toThrow("integrity");
    rows["backup_files"] = [];
    await expect(databaseAction(db, owner, { action: "download", id: String(id) })).rejects.toThrow("not available");
  });
  it("restores MongoDB snapshots without overwriting stored or safety backup bytes", async () => {
    config();
    rows["activity_logs"] = [];
    const id = new ObjectId(), storage = backupStorage(db);
    await createStoredBackup(db, id, owner, "Manual", storage, key);
    const original = await storage.get(`yonic-backups/${id}.ybk`);
    const wallet = rows["wallets"]?.[0];
    if (wallet) wallet["balance"] = 90;
    await restoreVerified(db, String(id), owner, new ObjectId(), storage, key);
    expect(Number(rows["wallets"]?.[0]?.["balance"])).toBe(20);
    expect(await storage.get(`yonic-backups/${id}.ybk`)).toEqual(original);
    expect(rows["backup_files"]).toHaveLength(2);
    expect(rows["backups"]?.some(b => b["kind"] === "Safety")).toBe(true);
  });
  it("normalizes stored legacy provider metadata but rejects external providers in new settings", () => {
    expect(storedBackupSettings({ ...DEFAULT_BACKUP_SETTINGS, provider: "legacy" }).provider).toBe("MongoDB Atlas");
    expect(() => validateSettings({ ...DEFAULT_BACKUP_SETTINGS, provider: "external" })).toThrow("Invalid backup settings");
  });
  it("runs the default worker storage against MongoDB only", async () => {
    config();
    const now = Date.now();
    rows["backup_jobs"] = [{ _id: new ObjectId(), kind: "Backup", owner_id: owner, status: "Queued", attempts: 0, next_attempt_at: new Date(now), created_at: new Date(now) }];
    await backupEngine(db, { workerId: "mongo-only", clock: () => now, notify: async () => ({}) }).tick();
    expect(rows["backup_jobs"]?.[0]?.["status"]).toBe("Completed");
    expect(rows["backup_files"]).toHaveLength(1);
  });
});
describe("schedules, recovery and safe restoration", () => {
  it("validates settings and refuses to disable encryption", () => {
    expect(() => validateSettings({ ...DEFAULT_BACKUP_SETTINGS, encryption: false })).toThrow();
    expect(() => validateSettings({ ...DEFAULT_BACKUP_SETTINGS, retentionDays: 6 })).toThrow();
    expect(() =>
      validateSettings({ ...DEFAULT_BACKUP_SETTINGS, timezone: "Invalid/Zone" }),
    ).toThrow();
  });
  it("calculates daily weekly and monthly timezone schedules", () => {
    const now = new Date("2026-12-10T03:00:00Z");
    expect(nextBackupAt(DEFAULT_BACKUP_SETTINGS, now).toISOString()).toBe(
      "2026-12-11T02:00:00.000Z",
    );
    expect(
      nextBackupAt({ ...DEFAULT_BACKUP_SETTINGS, frequency: "Weekly" }, now).toISOString(),
    ).toBe("2026-12-14T02:00:00.000Z");
    expect(
      nextBackupAt({ ...DEFAULT_BACKUP_SETTINGS, frequency: "Monthly" }, now).toISOString(),
    ).toBe("2027-01-01T02:00:00.000Z");
    expect(
      nextBackupAt({ ...DEFAULT_BACKUP_SETTINGS, timezone: "Asia/Kolkata" }, now).toISOString(),
    ).toBe("2026-12-10T20:30:00.000Z");
  });
  it("persists settings and refuses automatic backups without credentials", async () => {
    await expect(
      saveBackupSettings(db, owner, { ...DEFAULT_BACKUP_SETTINGS, enabled: true }),
    ).rejects.toMatchObject({ status: 503 });
    config();
    await saveBackupSettings(db, owner, { ...DEFAULT_BACKUP_SETTINGS, enabled: true });
    expect(rows["backup_settings"]?.[0]?.["next_run_at"]).toBeInstanceOf(Date);
  });
  it("executes a due schedule once across consecutive worker instances", async () => {
    const { storage } = memoryStorage(),
      now = Date.now();
    rows["backup_settings"] = [
      {
        key: "global",
        values: { ...DEFAULT_BACKUP_SETTINGS, enabled: true },
        next_run_at: new Date(now - 1000),
      },
    ];
    const opts = {
      workerId: "one",
      clock: () => now,
      storageFactory: () => storage,
      keyFactory: () => key,
      notify: async () => ({}),
    };
    await backupEngine(db, opts).tick();
    await backupEngine(db, { ...opts, workerId: "two" }).tick();
    expect(rows["backup_jobs"]).toHaveLength(1);
    expect(rows["backup_jobs"]?.[0]?.["status"]).toBe("Completed");
  });
  it("retries temporary backup errors and emits only final failure alerts", async () => {
    const { storage } = memoryStorage();
    vi.mocked(storage.put).mockRejectedValue(new Error("temporary"));
    const now = Date.now(),
      notify = vi.fn(async () => ({}));
    rows["backup_jobs"] = [
      {
        _id: new ObjectId(),
        kind: "Backup",
        owner_id: owner,
        status: "Queued",
        attempts: 0,
        created_at: new Date(now),
        next_attempt_at: new Date(now),
      },
    ];
    await backupEngine(db, {
      workerId: "one",
      clock: () => now,
      storageFactory: () => storage,
      keyFactory: () => key,
      notify,
    }).tick();
    expect(rows["backup_jobs"]?.[0]?.["status"]).toBe("Retry");
    expect(notify).not.toHaveBeenCalled();
  });
  it("never automatically retries interrupted restores", async () => {
    const now = Date.now();
    rows["backup_jobs"] = [
      { _id: new ObjectId(), kind: "Restore", status: "Running", lease_until: new Date(now - 1) },
    ];
    await backupEngine(db, { workerId: "one", clock: () => now }).tick();
    expect(rows["backup_jobs"]?.[0]?.["status"]).toBe("Failed");
  });
  it("makes and verifies a safety backup before atomic restore", async () => {
    const { storage } = memoryStorage(),
      id = new ObjectId(),
      historyId = new ObjectId();
    rows["activity_logs"] = [];
    rows["restore_history"] = [{ _id: historyId, status: "Running" }];
    rows["backups"] = [];
    const original = rows["wallets"]?.[0]?.["balance"];
    await createStoredBackup(db, id, owner, "Manual", storage, key);
    const wallet = rows["wallets"]?.[0];
    if (wallet) wallet["balance"] = 75;
    await restoreVerified(db, String(id), owner, historyId, storage, key);
    expect(Number(rows["wallets"]?.[0]?.["balance"])).toBe(Number(original));
    expect(rows["backups"]?.filter((b) => b["kind"] === "Safety")).toHaveLength(1);
    expect(rows["restore_history"]?.[0]?.["status"]).toBe("Completed");
    expect(rows["activity_logs"]?.some((r) => r["action"] === "owner:backup:restored")).toBe(true);
  });
  it("rolls all data back when any restore insertion fails", async () => {
    const { storage } = memoryStorage(),
      id = new ObjectId();
    rows["activity_logs"] = [];
    rows["restore_history"] = [];
    rows["backups"] = [];
    await createStoredBackup(db, id, owner, "Manual", storage, key);
    const wallet = rows["wallets"]?.[0];
    if (wallet) wallet["balance"] = 90;
    failInsert = "wallets";
    await expect(
      restoreVerified(db, String(id), owner, new ObjectId(), storage, key),
    ).rejects.toThrow("Insertion failed");
    expect(Number(rows["wallets"]?.[0]?.["balance"])).toBe(90);
  });
  it("rejects restore when the collection set changed", async () => {
    const { storage } = memoryStorage(),
      id = new ObjectId();
    await createStoredBackup(db, id, owner, "Manual", storage, key);
    rows["new_business_collection"] = [];
    await expect(
      restoreVerified(db, String(id), owner, new ObjectId(), storage, key),
    ).rejects.toThrow("Collection set changed");
  });
});
describe("Owner authentication", () => {
  async function call(method: string, user?: number, body?: unknown) {
    const handlers = Route.options.server?.handlers as Record<
      string,
      (ctx: { request: Request }) => Promise<Response>
    >;
    const handler = handlers[method];
    if (!handler) throw new Error("Missing handler");
    const headers: Record<string, string> = {};
    if (user)
      headers["authorization"] =
        `Bearer ${await signSession({ tgId: user, sid: crypto.randomUUID(), exp: Math.floor(Date.now() / 1000) + 600 }, secret)}`;
    const init: RequestInit = { method, headers };
    if (body !== undefined) init.body = JSON.stringify(body);
    return handler({ request: new Request("https://app.test/api/admin/database", init) });
  }
  it("rejects anonymous access to every database method", async () => {
    for (const m of ["GET", "POST", "PUT"]) expect((await call(m)).status).toBe(401);
  });
  it("rejects ordinary users for reads and writes", async () => {
    for (const m of ["GET", "POST", "PUT"]) expect((await call(m, 501)).status).toBe(403);
  });
  it("allows only a verified Owner and returns no cacheable data", async () => {
    const r = await call("GET", owner);
    expect(r.status).toBe(200);
    expect(r.headers.get("cache-control")).toBe("no-store");
  });
  it("rejects invalid commands after Owner authentication", async () => {
    expect((await call("POST", owner, { action: "dropDatabase" })).status).toBe(400);
  });
});

describe("restoration safeguards and failure recovery", () => {
  it("preserves current blocks, disabled user status and audit history", async () => {
    const { storage } = memoryStorage(),
      id = new ObjectId();
    rows["blocked_users"] = [{ _id: new ObjectId(), user_id: 501, active: true }];
    rows["activity_logs"] = [];
    rows["restore_history"] = [];
    rows["backups"] = [];
    const user = rows["users"]?.[0];
    if (user) user["account_status"] = "active";
    await createStoredBackup(db, id, owner, "Manual", storage, key);
    if (user) user["account_status"] = "disabled";
    rows["activity_logs"]?.push({ _id: new ObjectId(), action: "after_backup" });
    await restoreVerified(db, String(id), owner, new ObjectId(), storage, key);
    expect(rows["users"]?.[0]?.["account_status"]).toBe("disabled");
    expect(rows["blocked_users"]?.[0]?.["active"]).toBe(true);
    expect(rows["activity_logs"]?.some((d) => d["action"] === "after_backup")).toBe(true);
  });
  it("never leaves pending notification or broadcast copies runnable", () => {
    for (const collection of ["notification_queue", "broadcast_recipients"])
      for (const status of ["pending", "retry"])
        expect(safeDocument(collection, { _id: "q", status })["status"]).toBe("cancelled");
    expect(safeDocument("forwarding_queue", { _id: "q", status: "queued" })["status"]).toBe(
      "skipped",
    );
  });
  it("rejects index metadata changes before safety backup or overwrite", async () => {
    const { storage } = memoryStorage(),
      id = new ObjectId();
    await createStoredBackup(db, id, owner, "Manual", storage, key);
    const original = db.collection.bind(db);
    vi.spyOn(db, "collection").mockImplementation((name: string) => {
      const c = original(name);
      if (name === "users")
        vi.spyOn(c, "listIndexes").mockReturnValue({
          toArray: async () => [
            { name: "_id_", key: { _id: 1 } },
            { name: "new_index", key: { username: 1 } },
          ],
        } as never);
      return c;
    });
    await expect(
      restoreVerified(db, String(id), owner, new ObjectId(), storage, key),
    ).rejects.toThrow("Indexes or validators changed");
    expect(rows["backups"]?.some((b) => b["kind"] === "Safety")).toBe(false);
  });
  it("reconciles a completed restore after a worker restart without replay", async () => {
    const id = new ObjectId(),
      now = Date.now();
    rows["backup_jobs"] = [
      {
        _id: id,
        kind: "Restore",
        owner_id: owner,
        status: "Running",
        lease_until: new Date(now - 1),
      },
    ];
    rows["restore_history"] = [{ _id: id, status: "Completed" }];
    await backupEngine(db, { workerId: "restarted", clock: () => now }).tick();
    expect(rows["backup_jobs"]?.[0]?.["status"]).toBe("Completed");
  });
  it("recovers an interrupted backup with the same job identity", async () => {
    const { storage } = memoryStorage(),
      id = new ObjectId(),
      now = Date.now();
    rows["backup_jobs"] = [
      {
        _id: id,
        kind: "Backup",
        owner_id: owner,
        status: "Running",
        attempts: 1,
        lease_until: new Date(now - 1),
      },
    ];
    await backupEngine(db, {
      workerId: "restarted",
      clock: () => now,
      storageFactory: () => storage,
      keyFactory: () => key,
      notify: async () => ({}),
    }).tick();
    expect(rows["backup_jobs"]).toHaveLength(1);
    expect(rows["backup_jobs"]?.[0]).toMatchObject({ _id: id, status: "Completed" });
  });
  it("fails after bounded retries and emits a completion-free failure alert", async () => {
    const { storage } = memoryStorage(),
      now = Date.now(),
      notify = vi.fn(async () => ({}));
    vi.mocked(storage.put).mockRejectedValue(new Error("Storage unavailable"));
    rows["backup_jobs"] = [
      {
        _id: new ObjectId(),
        kind: "Backup",
        owner_id: owner,
        status: "Retry",
        attempts: 2,
        created_at: new Date(now),
        next_attempt_at: new Date(now),
      },
    ];
    await backupEngine(db, {
      workerId: "one",
      clock: () => now,
      storageFactory: () => storage,
      keyFactory: () => key,
      notify,
    }).tick();
    expect(rows["backup_jobs"]?.[0]?.["status"]).toBe("Failed");
    expect(notify).toHaveBeenCalledWith(db, expect.objectContaining({ event: "backup_failed" }));
  });
  it("does not claim work when another backup engine holds its durable lock", async () => {
    const { storage } = memoryStorage(),
      now = Date.now();
    rows["backup_runtime"] = [
      { _id: "global", worker_id: "other", lease_until: new Date(now + 10000) },
    ];
    rows["backup_jobs"] = [
      { _id: new ObjectId(), kind: "Backup", status: "Queued", next_attempt_at: new Date(now) },
    ];
    await backupEngine(db, {
      workerId: "one",
      clock: () => now,
      storageFactory: () => storage,
      keyFactory: () => key,
    }).tick();
    expect(storage.put).not.toHaveBeenCalled();
    expect(rows["backup_jobs"]?.[0]?.["status"]).toBe("Queued");
  });
  it("retains the latest completed backup even when retention runs without jobs", async () => {
    const { storage } = memoryStorage(),
      now = Date.now(),
      old = new ObjectId(),
      latest = new ObjectId();
    rows["backups"] = [
      {
        _id: old,
        status: "Completed",
        kind: "Manual",
        completed_at: new Date(now - 60 * 86400000),
        object_key: `yonic-backups/${old}.ybk`,
      },
      {
        _id: latest,
        status: "Completed",
        kind: "Manual",
        completed_at: new Date(now - 40 * 86400000),
        object_key: `yonic-backups/${latest}.ybk`,
      },
    ];
    await backupEngine(db, {
      workerId: "one",
      clock: () => now,
      storageFactory: () => storage,
      keyFactory: () => key,
    }).tick();
    expect(storage.remove).toHaveBeenCalledWith(`yonic-backups/${old}.ybk`);
    expect(rows["backups"]?.find((b) => b["_id"].equals(latest))?.["status"]).toBe("Completed");
  });
});

describe("destructive action confirmations", () => {
  it("requires exact Owner confirmation before deletion", async () => {
    config();
    const id = new ObjectId();
    rows["backups"] = [{ _id: id, status: "Completed", kind: "Manual" }];
    await expect(
      databaseAction(db, owner, { action: "delete", id: String(id) }),
    ).rejects.toMatchObject({ status: 400, message: "Explicit delete confirmation required" });
    expect(rows["backups"]?.[0]?.["status"]).toBe("Completed");
  });
  it("protects the latest successful backup from confirmed deletion", async () => {
    config();
    const id = new ObjectId();
    rows["backups"] = [{ _id: id, status: "Completed", kind: "Manual", completed_at: new Date() }];
    await expect(
      databaseAction(db, owner, { action: "delete", id: String(id), confirmation: `DELETE ${id}` }),
    ).rejects.toMatchObject({ status: 409 });
    expect(rows["backups"]?.[0]?.["status"]).toBe("Completed");
  });
  it("requires exact restore confirmation and active unscheduled maintenance", async () => {
    config();
    const id = new ObjectId();
    rows["backups"] = [{ _id: id, status: "Completed", kind: "Manual" }];
    await expect(
      databaseAction(db, owner, { action: "restore", id: String(id) }),
    ).rejects.toMatchObject({ status: 400 });
    await expect(
      databaseAction(db, owner, {
        action: "restore",
        id: String(id),
        confirmation: `RESTORE ${id}`,
      }),
    ).rejects.toMatchObject({ status: 409 });
    expect(rows["restore_history"] ?? []).toHaveLength(0);
  });
});
