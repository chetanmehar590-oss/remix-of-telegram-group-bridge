// Encrypted, credential-free, bounded MongoDB application snapshots. No filesystem persistence.
import { BSON } from "mongodb";
import { createCipheriv, createDecipheriv, randomBytes, createHash } from "node:crypto";
import { Temporal } from "@js-temporal/polyfill";
export const MAX_BACKUP_BYTES = 12 * 1024 * 1024;
export const DEFAULT_BACKUP_SETTINGS = {
  enabled: false,
  frequency: "Daily",
  retentionDays: 30,
  time: "02:00",
  timezone: "UTC",
  provider: "MongoDB Atlas",
  encryption: true,
  notifications: true,
};
const EXCLUDED = new Set([
  "security_sessions",
  "rate_limits",
  "login_attempts",
  "telegram_account_jobs",
  "backups",
  "backup_files",
  "backup_settings",
  "backup_jobs",
  "restore_history",
  "backup_runtime",
]);
export function includedCollection(name) {
  return (
    /^[a-zA-Z][a-zA-Z0-9_.-]{0,119}$/.test(name) &&
    !name.startsWith("system.") &&
    !EXCLUDED.has(name)
  );
}
export function restorableCollection(name) {
  return (
    includedCollection(name) &&
    !/(?:logs|report_exports|worker_health)$/.test(name) &&
    !["maintenance_settings", "security_settings", "blocked_users"].includes(name)
  );
}
const secretKey =
  /(?:secret|token|password|credential|session|init.?data|api.?hash|mongo.?uri|private.?key|authorization|cookie)/i;
export function redact(value) {
  if (value === null || value === undefined || value instanceof Date || value?._bsontype)
    return value;
  if (Array.isArray(value)) return value.map(redact);
  if (typeof value === "object")
    return Object.fromEntries(
      Object.entries(value)
        .filter(([k]) => !secretKey.test(k))
        .map(([k, v]) => [k, redact(v)]),
    );
  if (
    typeof value === "string" &&
    /mongodb(?:\+srv)?:\/\/|Bearer\s+|\d{8,12}:[A-Za-z0-9_-]{30,}/i.test(value)
  )
    return "[redacted]";
  return value;
}
export function safeDocument(name, doc) {
  const d = redact(doc);
  if (name === "telegram_accounts") {
    d.connection_status = "disconnected";
    d.forwarding_enabled = false;
  }
  if (["forwarding_queue", "broadcast_recipients", "notification_queue"].includes(name)) {
    if (["sending", "claimed"].includes(d.status)) d.status = "unknown";
    else if (["queued", "pending", "retry"].includes(d.status)) {
      d.status = name === "forwarding_queue" ? "skipped" : "cancelled";
      d.error = "Restored queue entry requires a fresh submission";
    }
  }
  if (["forwarding_tasks"].includes(name) && ["running", "queued", "scheduled"].includes(d.status))
    d.status = "paused";
  if (
    ["notifications", "broadcasts"].includes(name) &&
    ["Running", "Queued", "Scheduled"].includes(d.status)
  )
    d.status = "Paused";
  if (["scheduled_tasks", "automation_rules"].includes(name)) {
    d.enabled = false;
    d.status = "paused";
  }
  return d;
}
export function validateSettings(v) {
  const s = { ...DEFAULT_BACKUP_SETTINGS, ...v };
  if (
    typeof s.enabled !== "boolean" ||
    typeof s.notifications !== "boolean" ||
    s.encryption !== true ||
    s.provider !== "MongoDB Atlas" ||
    !["Daily", "Weekly", "Monthly"].includes(s.frequency) ||
    !Number.isInteger(s.retentionDays) ||
    s.retentionDays < 7 ||
    s.retentionDays > 365 ||
    !/^([01]\d|2[0-3]):[0-5]\d$/.test(s.time)
  )
    throw new Error("Invalid backup settings");
  try {
    Temporal.Now.zonedDateTimeISO(s.timezone);
  } catch {
    throw new Error("Invalid timezone");
  }
  return Object.fromEntries(Object.keys(DEFAULT_BACKUP_SETTINGS).map((k) => [k, s[k]]));
}
// Normalize only stored provider metadata; incoming settings remain strictly validated.
export function storedBackupSettings(v) {
  return validateSettings({ ...v, provider: DEFAULT_BACKUP_SETTINGS.provider });
}
export function nextBackupAt(settings, now = new Date()) {
  const s = validateSettings(settings),
    z = Temporal.Instant.fromEpochMilliseconds(now.getTime()).toZonedDateTimeISO(s.timezone),
    [hour, minute] = s.time.split(":").map(Number);
  let d = z.with({ hour, minute, second: 0, millisecond: 0, microsecond: 0, nanosecond: 0 });
  if (s.frequency === "Weekly") {
    const delta = (8 - d.dayOfWeek) % 7;
    d = d.add({ days: delta });
  }
  if (s.frequency === "Monthly") d = d.with({ day: 1 });
  while (d.epochMilliseconds <= now.getTime())
    d =
      s.frequency === "Monthly"
        ? d.add({ months: 1 })
        : d.add({ days: s.frequency === "Weekly" ? 7 : 1 });
  return new Date(d.epochMilliseconds);
}
export function encryptionKey(env = process.env) {
  const s = env.BACKUP_ENCRYPTION_KEY;
  if (!s) throw new Error("Backup encryption is not configured");
  const key = Buffer.from(s, "base64");
  if (key.length !== 32) throw new Error("Backup encryption key must be 32 bytes in base64");
  return key;
}
export function encryptSnapshot(snapshot, key) {
  const plain = Buffer.from(BSON.EJSON.stringify(snapshot, { relaxed: false }));
  if (plain.length > MAX_BACKUP_BYTES) throw new Error("Snapshot exceeds the safe 12 MiB limit");
  const iv = randomBytes(12),
    cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(Buffer.from("YONIC-BACKUP-v1"));
  const body = Buffer.concat([cipher.update(plain), cipher.final()]);
  return Buffer.concat([Buffer.from("YBK1"), iv, cipher.getAuthTag(), body]);
}
export function decryptSnapshot(bytes, key) {
  if (bytes.length > MAX_BACKUP_BYTES + 32 || bytes.subarray(0, 4).toString() !== "YBK1")
    throw new Error("Invalid backup envelope");
  const decipher = createDecipheriv("aes-256-gcm", key, bytes.subarray(4, 16));
  decipher.setAAD(Buffer.from("YONIC-BACKUP-v1"));
  decipher.setAuthTag(bytes.subarray(16, 32));
  const plain = Buffer.concat([decipher.update(bytes.subarray(32)), decipher.final()]);
  const s = BSON.EJSON.parse(plain.toString(), { relaxed: false });
  s.version = Number(s.version);
  validateSnapshot(s);
  return s;
}
export function checksum(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}
export function validateSnapshot(s) {
  if (
    s?.version !== 1 ||
    typeof s.database !== "string" ||
    !Array.isArray(s.collections) ||
    !s.collections.length
  )
    throw new Error("Invalid backup manifest");
  const names = new Set();
  for (const c of s.collections) {
    if (
      !includedCollection(c.name) ||
      names.has(c.name) ||
      !Array.isArray(c.documents) ||
      !Array.isArray(c.indexes) ||
      !c.options ||
      typeof c.options !== "object"
    )
      throw new Error("Invalid collection manifest");
    names.add(c.name);
    for (const d of c.documents) {
      if (!d || typeof d !== "object" || d._id === undefined)
        throw new Error("Invalid backup document");
      if (
        BSON.EJSON.stringify(redact(d), { relaxed: false }) !==
        BSON.EJSON.stringify(d, { relaxed: false })
      )
        throw new Error("Backup contains credentials");
    }
  }
  return s;
}
export function metadataKey(c) {
  return BSON.EJSON.stringify(
    {
      options: c.options,
      indexes: c.indexes
        .map(({ v, ns, ...i }) => i)
        .sort((a, b) => String(a.name).localeCompare(String(b.name))),
    },
    { relaxed: false },
  );
}
