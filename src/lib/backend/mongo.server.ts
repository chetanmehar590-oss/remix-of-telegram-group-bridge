// MongoDB access. Workers cannot share sockets between requests, so each request opens and closes its own client.
import { MongoClient, type Db } from "mongodb";
import { HttpError } from "./http.server";

export async function withDb<T>(fn: (db: Db) => Promise<T>): Promise<T> {
  const uri = process.env["MONGO_URI"];
  if (!uri) throw new HttpError(503, "Database is not configured (MONGO_URI missing)");
  const client = new MongoClient(uri, { serverSelectionTimeoutMS: 8000, connectTimeoutMS: 8000, maxPoolSize: 1, retryWrites: true });
  try {
    await client.connect();
  } catch (e) {
    console.error("MongoDB connection failed");
    await client.close().catch(() => {});
    throw new HttpError(503, "Database connection failed");
  }
  try {
    const fromUri = client.options.dbName;
    const name = process.env["MONGO_DB_NAME"] ?? (fromUri && fromUri !== "test" ? fromUri : "yonic");
    return await fn(client.db(name));
  } finally {
    await client.close().catch(() => {});
  }
}

export const indexSpecs: Record<string, { key: Record<string, 1 | -1 | "text">; unique?: boolean; sparse?: boolean; partialFilterExpression?: Record<string, unknown> }[]> = {
  users: [{ key: { telegram_id: 1 }, unique: true }, { key: { username: 1 } }, { key: { account_status: 1, last_active: -1 } }, { key: { registration_date: -1 } }, { key: { subscription_id: 1 } }, { key: { referral_code: 1 }, unique: true, sparse: true }],
  user_authorizations: [{ key: { user_id: 1 }, unique: true }, { key: { status: 1, updated_at: -1 } }],
  plans: [{ key: { code: 1 }, unique: true }, { key: { active: 1, sortOrder: 1 } }],
  subscriptions: [{ key: { telegramId: 1, status: 1 } }, { key: { status: 1, endsAt: 1 } }, { key: { idempotencyKey: 1 }, unique: true, sparse: true }],
  payment_gateways: [{ key: { key: 1 }, unique: true }, { key: { sortOrder: 1 } }],
  wallets: [{ key: { telegramId: 1 }, unique: true }],
  transactions: [{ key: { idempotencyKey: 1 }, unique: true }, { key: { telegramId: 1, createdAt: -1 } }],
  payments: [{ key: { idempotencyKey: 1 }, unique: true }, { key: { providerRef: 1 }, unique: true, sparse: true }, { key: { status: 1, createdAt: -1 } }, { key: { telegramId: 1, createdAt: -1 } }],
  withdrawals: [{ key: { idempotencyKey: 1 }, unique: true }, { key: { status: 1, createdAt: -1 } }, { key: { telegramId: 1, createdAt: -1 } }],
  groups: [{ key: { user_id: 1, telegram_chat_id: 1 }, unique: true, sparse: true }, { key: { user_id: 1, created_at: -1 } }, { key: { is_active: 1, access_enabled: 1, connection_status: 1 } }, { key: { username: 1 } }, { key: { telegram_chat_id: 1 } }],
  telegram_accounts: [{ key: { user_id: 1, created_at: -1 } }, { key: { telegram_user_id: 1 }, unique: true, sparse: true }, { key: { telegram_username: 1 } }, { key: { assigned_user_id: 1 } }, { key: { connection_status: 1, last_checked_at: 1 } }],
  telegram_account_jobs: [{ key: { account_id: 1, status: 1 } }, { key: { actor_id: 1, created_at: -1 } }],
  telegram_account_dialogs: [{ key: { account_id: 1, telegram_chat_id: 1 }, unique: true }, { key: { user_id: 1, account_id: 1, title: 1 } }, { key: { account_id: 1, seen_run: 1 } }],
  telegram_dialog_syncs: [{ key: { status: 1, next_attempt_at: 1, lease_until: 1 } }, { key: { user_id: 1, next_sync_at: 1 } }],
  forwarding_tasks: [{ key: { ownerTelegramId: 1, status: 1 } }, { key: { schemaVersion: 1, status: 1, nextAttemptAt: 1, lockedUntil: 1 } }, { key: { ownerTelegramId: 1, idempotencyKey: 1 }, unique: true, partialFilterExpression: { idempotencyKey: { $type: 'string' } } }],
  forwarding_queue: [{ key: { taskId: 1, targetChatId: 1, sourceMessageKey: 1 }, unique: true }, { key: { taskId: 1, status: 1, sequence: 1 } }, { key: { status: 1, leaseUntil: 1, nextAttemptAt: 1 } }, { key: { ownerTelegramId: 1, sentAt: -1 } }],
  forwarding_logs: [{ key: { taskId: 1, createdAt: -1 } }, { key: { ownerTelegramId: 1, createdAt: -1 } }, { key: { createdAt: -1 } }, { key: { status: 1, createdAt: -1 } }, { key: { dedupe_key: 1 }, unique: true, sparse: true }],
  forwarding_settings: [{ key: { key: 1 }, unique: true }],
  worker_health: [{ key: { kind: 1, lastSeenAt: -1 } }],
  scheduled_tasks: [{ key: { status: 1, enabled: 1, next_run_at: 1 } }, { key: { user_id: 1, status: 1 } }, { key: { created_by: 1, idempotency_key: 1 }, unique: true, partialFilterExpression: { idempotency_key: { $type: "string" } } }, { key: { status: 1, lock_until: 1 } }],
  automation_rules: [{ key: { status: 1, enabled: 1, next_run_at: 1 } }, { key: { status: 1, lock_until: 1 } }],
  task_execution_logs: [{ key: { task_id: 1, created_at: -1 } }, { key: { created_at: -1 } }, { key: { dedupe_key: 1 }, unique: true, sparse: true }],
  task_retries: [{ key: { task_id: 1, created_at: -1 } }],
  referrals: [{ key: { referredTelegramId: 1, level: 1 }, unique: true }, { key: { referrerTelegramId: 1, level: 1, createdAt: -1 } }, { key: { code: 1 } }, { key: { createdAt: -1 } }],
  rewards: [{ key: { key: 1 }, unique: true }, { key: { telegramId: 1, status: 1, createdAt: -1 } }, { key: { status: 1, createdAt: -1 } }, { key: { paymentId: 1 }, sparse: true }],
  referral_settings: [{ key: { key: 1 }, unique: true }],
  referral_transactions: [{ key: { rewardId: 1, createdAt: -1 } }, { key: { telegramId: 1, createdAt: -1 } }],
  notifications: [{ key: { dedupe_key: 1 }, unique: true, sparse: true }, { key: { status: 1, next_run_at: 1 } }, { key: { created_at: -1 } }, { key: { source: 1, event: 1, status: 1 } }],
  notification_recipients: [{ key: { notification_id: 1, occurrence: 1, user_id: 1 }, unique: true, partialFilterExpression: { notification_id: { $type: "string" } } }, { key: { dedupe_key: 1 }, unique: true, sparse: true }, { key: { user_id: 1, deleted: 1, created_at: -1 } }, { key: { user_id: 1, is_read: 1 } }, { key: { expires_at: 1 } }],
  notification_settings: [{ key: { key: 1 }, unique: true }],
  notification_templates: [{ key: { event: 1 }, unique: true }],
  notification_queue: [{ key: { recipient_id: 1 }, unique: true }, { key: { status: 1, next_attempt_at: 1 } }, { key: { notification_id: 1, status: 1 } }, { key: { status: 1, lease_until: 1 } }],
  notification_logs: [{ key: { notification_id: 1, created_at: -1 } }, { key: { created_at: -1 } }],
  broadcasts: [{ key: { schema_version: 1, status: 1, next_attempt_at: 1, locked_until: 1 } }, { key: { owner_id: 1, created_at: -1 } }, { key: { owner_id: 1, idempotency_key: 1 }, unique: true, partialFilterExpression: { idempotency_key: { $type: 'string' } } }, { key: { root_id: 1, status: 1 } }],
  broadcast_recipients: [{ key: { broadcast_id: 1, user_id: 1 }, unique: true }, { key: { broadcast_id: 1, status: 1, next_attempt_at: 1 } }, { key: { status: 1, lease_until: 1 } }, { key: { created_at: -1 } }],
  broadcast_logs: [{ key: { broadcast_id: 1, created_at: -1 } }, { key: { owner_id: 1, created_at: -1 } }],
  message_templates: [{ key: { kind: 1, updated_at: -1 } }],
  content_templates: [{ key: { name_key: 1 }, unique: true }, { key: { "draft.kind": 1, "draft.order": 1, updated_at: -1 } }, { key: { "draft.category": 1 } }, { key: { "draft.slot": 1, "draft.language": 1 } }],
  app_content: [{ key: { content_id: 1 }, unique: true }, { key: { placement_key: 1 }, unique: true, sparse: true }, { key: { language: 1, order: 1 } }, { key: { media_ref: 1 }, sparse: true }],
  content_categories: [{ key: { name_key: 1 }, unique: true }],
  content_versions: [{ key: { content_id: 1, version: 1 }, unique: true }, { key: { created_at: -1 } }],
  broadcast_runtime: [{ key: { key: 1 }, unique: true }],
  templates: [{ key: { key: 1 }, unique: true }],
  app_settings: [{ key: { key: 1 }, unique: true }],
  feature_flags: [{ key: { key: 1 }, unique: true }],
  system_limits: [{ key: { key: 1 }, unique: true }],
  registration_settings: [{ key: { key: 1 }, unique: true }],
  maintenance_settings: [{ key: { key: 1 }, unique: true }],
  themes: [{ key: { key: 1 }, unique: true }, { key: { owner_id: 1, updated_at: -1 } }],
  appearance_settings: [{ key: { updated_at: -1 } }],
  theme_versions: [{ key: { version: 1 }, unique: true }, { key: { created_at: -1 } }],
  branding_assets: [{ key: { kind: 1, created_at: -1 } }],
  support_tickets: [{ key: { ticket_id: 1 }, unique: true }, { key: { user_id: 1, idempotency_key: 1 }, unique: true, partialFilterExpression: { idempotency_key: { $type: "string" } } }, { key: { user_id: 1, status: 1, updated_at: -1 } }, { key: { status: 1, priority: 1, updated_at: -1 } }, { key: { username: 1 } }],
  support_messages: [{ key: { message_id: 1 }, unique: true }, { key: { ticket_id: 1, created_at: 1 } }, { key: { ticket_id: 1, sender_id: 1, idempotency_key: 1 }, unique: true, partialFilterExpression: { idempotency_key: { $type: "string" } } }, { key: { "attachments.file_id": 1 } }],
  support_categories: [{ key: { key: 1 }, unique: true }, { key: { enabled: 1, order: 1 } }],
  support_faqs: [{ key: { category: 1, order: 1 } }, { key: { published: 1, order: 1 } }],
  support_settings: [{ key: { key: 1 }, unique: true }, { key: { expires_at: 1 }, sparse: true }],
  support_activity_logs: [{ key: { ticket_id: 1, created_at: -1 } }, { key: { created_at: -1 } }],
  faqs: [{ key: { order: 1 } }],
  activity_logs: [{ key: { createdAt: -1 } }, { key: { telegramId: 1, createdAt: -1 } }],
  system_logs: [{ key: { createdAt: -1 } }],
  system_error_logs: [{ key: { created_at: -1 } }, { key: { fingerprint: 1, minute: 1 }, unique: true }],
  report_exports: [{ key: { created_at: -1 } }],
  logs_settings: [{ key: { key: 1 }, unique: true }],
  api_integrations: [{ key: { key: 1 }, unique: true }],
  webhooks: [{ key: { name: 1 } }],
  backups: [{ key: { created_at: -1 } }, { key: { status: 1, completed_at: -1 } }],
  backup_files: [{ key: { updated_at: -1 } }],
  backup_jobs: [{ key: { dedupe_key: 1 }, unique: true }, { key: { status: 1, next_attempt_at: 1, lease_until: 1 } }],
  backup_settings: [{ key: { key: 1 }, unique: true }],
  backup_runtime: [{ key: { key: 1 }, unique: true }],
  restore_history: [{ key: { created_at: -1 } }, { key: { backup_id: 1, status: 1 } }],
  security_sessions: [{ key: { tg_id: 1, revoked_at: 1, expires_at: -1 } }, { key: { init_hash: 1 } }, { key: { revoked_at: 1, last_seen_at: -1 } }],
  security_logs: [{ key: { created_at: -1 } }, { key: { user_id: 1, created_at: -1 } }, { key: { event: 1, created_at: -1 } }],
  login_attempts: [{ key: { kind: 1, ip: 1, created_at: -1 } }, { key: { kind: 1, ip: 1 }, unique: true, partialFilterExpression: { kind: "block" } }],
  blocked_users: [{ key: { user_id: 1, active: 1 } }, { key: { active: 1, created_at: -1 } }],
  security_settings: [{ key: { key: 1 }, unique: true }],
  rate_limits: [],
};

export async function ensureCollections(db: Db) {
  const existing = new Set((await db.listCollections({}, { nameOnly: true }).toArray()).map((c) => c.name));
  const created: string[] = [];
  for (const [name, specs] of Object.entries(indexSpecs)) {
    if (!existing.has(name)) { await db.createCollection(name); created.push(name); }
    if (name === "groups") {
      // Retire the legacy global-chat uniqueness: authorized users may share the same chat.
      const indexes = await db.collection(name).listIndexes().toArray();
      for (const index of indexes) if (index.name && Object.keys(index.key).length === 1 && index.key["chatId"] === 1 && index.unique) await db.collection(name).dropIndex(index.name);
      await db.command({ collMod: "groups", validationLevel: "moderate", validator: { $jsonSchema: {
        bsonType: "object", required: ["user_id", "telegram_chat_id", "group_name", "group_type", "connection_status", "permissions", "is_active", "access_enabled", "created_at", "updated_at"],
        properties: { user_id: { bsonType: ["int", "long", "double"], minimum: 1 }, telegram_chat_id: { bsonType: "string", pattern: "^-[1-9][0-9]{0,15}$" }, group_name: { bsonType: "string", minLength: 1, maxLength: 128 },
          group_type: { enum: ["group", "supergroup", "channel"] }, connection_status: { enum: ["verified", "permission_error", "disconnected"] }, member_count: { bsonType: ["int", "long", "double", "null"], minimum: 0 },
          permissions: { bsonType: "object", required: ["forwarding", "source", "target"], properties: { forwarding: { bsonType: "bool" }, source: { bsonType: "bool" }, target: { bsonType: "bool" } } },
          is_active: { bsonType: "bool" }, access_enabled: { bsonType: "bool" }, created_at: { bsonType: "date" }, updated_at: { bsonType: "date" }, last_synced_at: { bsonType: ["date", "null"] } },
      } } });
    }
    if (name === 'telegram_accounts') await db.command({ collMod: name, validationLevel: 'moderate', validator: { $jsonSchema: {
      bsonType: 'object', required: ['user_id', 'label', 'account_status', 'connection_status', 'enabled', 'forwarding_enabled', 'created_at', 'updated_at'],
      properties: { user_id: { bsonType: ['int', 'long', 'double'], minimum: 1 }, telegram_user_id: { bsonType: ['int', 'long', 'double'], minimum: 1 }, label: { bsonType: 'string', minLength: 1, maxLength: 100 },
        account_status: { enum: ['active', 'inactive', 'banned'] }, connection_status: { enum: ['connected', 'disconnected', 'expired', 'revoked', 'revoking', 'error'] },
        encrypted_session_reference: { bsonType: 'string', pattern: '^v1\\.' }, enabled: { bsonType: 'bool' }, forwarding_enabled: { bsonType: 'bool' }, created_at: { bsonType: 'date' }, updated_at: { bsonType: 'date' } }
    } } });
    if (name === 'broadcasts') await db.command({ collMod: name, validationLevel: 'moderate', validator: { $jsonSchema: {
      bsonType: 'object', required: ['schema_version','owner_id','title','message_content','message_type','target_audience','status','recipient_count','created_at','updated_at'],
      properties: { schema_version: { enum: [1] }, owner_id: { bsonType: ['int','long','double'], minimum: 1 }, title: { bsonType: 'string', minLength: 1, maxLength: 100 }, message_content: { bsonType: 'string', maxLength: 4096 }, message_type: { enum: ['Text','Photo','Video','File','Document'] }, status: { enum: ['Draft','Queued','Scheduled','Running','Paused','Completed','Cancelled'] }, recipient_count: { bsonType: ['int','long','double'], minimum: 0 }, scheduled_at: { bsonType: ['date','null'] }, created_at: { bsonType: 'date' }, updated_at: { bsonType: 'date' } }
    } } });
    if (name === 'broadcast_recipients') await db.command({ collMod: name, validator: { $jsonSchema: { bsonType: 'object', required: ['broadcast_id','owner_id','user_id','status','attempts','created_at'], properties: { broadcast_id: { bsonType: 'string', pattern: '^[a-f0-9]{24}$' }, user_id: { bsonType: ['int','long','double'], minimum: 1 }, status: { enum: ['pending','retry','claimed','sending','sent','failed','unknown','skipped','cancelled'] }, attempts: { bsonType: ['int','long','double'], minimum: 0 }, telegram_message_id: { bsonType: ['int','long','double'], minimum: 1 } } } } });
    if (['feature_flags','system_limits','registration_settings','maintenance_settings'].includes(name)) await db.command({ collMod: name, validationLevel: 'moderate', validator: { $jsonSchema: { bsonType: 'object', required: ['key','values','updated_by','created_at','updated_at'], properties: { key: { enum: ['global'] }, values: { bsonType: 'object' }, updated_by: { bsonType: ['int','long','double'], minimum: 1 }, created_at: { bsonType: 'date' }, updated_at: { bsonType: 'date' } } } } });
    if (name === 'broadcast_logs') await db.command({ collMod: name, validator: { $jsonSchema: { bsonType: 'object', required: ['broadcast_id','owner_id','event','created_at'], properties: { broadcast_id: { bsonType: 'string', pattern: '^[a-f0-9]{24}$' }, owner_id: { bsonType: ['int','long','double'], minimum: 1 }, event: { bsonType: 'string', minLength: 1 }, created_at: { bsonType: 'date' } } } } });
    if (name === 'broadcast_runtime') await db.command({ collMod: name, validator: { $jsonSchema: { bsonType: 'object', required: ['key','next_at'], properties: { key: { bsonType: 'string' }, next_at: { bsonType: 'date' } } } } });
    if (name === 'content_templates') await db.command({ collMod: name, validationLevel: 'moderate', validator: { $jsonSchema: { bsonType: 'object', required: ['owner_id','draft','version','name_key','created_at','updated_at'], properties: { _id: { bsonType: 'string' }, version: { bsonType: ['int','long','double'], minimum: 1 }, name_key: { bsonType: 'string', minLength: 1, maxLength: 100 }, draft: { bsonType: 'object', required: ['name','kind','slot','text','buttons','active','language'] }, published: { bsonType: ['object','null'] } } } } });
    if (name === 'app_content') await db.command({ collMod: name, validator: { $jsonSchema: { bsonType: 'object', required: ['content_id','item','slot','language','version'], properties: { content_id: { bsonType: 'string' }, item: { bsonType: 'object' } } } } });
    if (name === 'appearance_settings') await db.command({ collMod: name, validationLevel: 'moderate', validator: { $jsonSchema: { bsonType: 'object', required: ['draft','version','published_version','updated_at'], properties: { _id: { enum: ['current'] }, draft: { bsonType: 'object' }, published: { bsonType: ['object','null'] }, version: { bsonType: ['int','long','double'], minimum: 1 } } } } });
    if (name === 'theme_versions') await db.command({ collMod: name, validator: { $jsonSchema: { bsonType: 'object', required: ['version','action','snapshot','owner_id','created_at'], properties: { version: { bsonType: ['int','long','double'], minimum: 1 }, snapshot: { bsonType: 'object' } } } } });
    if (name === 'branding_assets') await db.command({ collMod: name, validator: { $jsonSchema: { bsonType: 'object', required: ['kind','mime','size','width','height','owner_id','created_at'], properties: { kind: { enum: ['logo','icon','headerLogo','favicon'] }, mime: { enum: ['image/png','image/jpeg','image/webp'] }, size: { bsonType: ['int','long','double'], minimum: 1, maximum: 2097152 } } } } });
    if (name === 'notification_recipients') await db.command({ collMod: name, validationLevel: 'moderate', validator: { $jsonSchema: { bsonType: 'object', required: ['user_id','title','message','notification_type','priority','status','is_read','deleted','created_at','updated_at'], properties: { user_id: { bsonType: ['int','long','double'], minimum: 1 }, title: { bsonType: 'string', minLength: 1, maxLength: 120 }, message: { bsonType: 'string', maxLength: 4096 }, is_read: { bsonType: 'bool' }, deleted: { bsonType: 'bool' } } } } });
    if (name === 'notifications') await db.command({ collMod: name, validationLevel: 'moderate', validator: { $jsonSchema: { bsonType: 'object', required: ['title','message','notification_type','priority','audience','status','revision','created_at','updated_at'], properties: { status: { enum: ['Draft','Queued','Scheduled','Running','Paused','Sent','Cancelled'] }, title: { bsonType: 'string', minLength: 1, maxLength: 120 } } } } });
    if (name === 'notification_queue') await db.command({ collMod: name, validator: { $jsonSchema: { bsonType: 'object', required: ['recipient_id','user_id','status','attempts','created_at'], properties: { status: { enum: ['pending','claimed','sending','retry','sent','failed','unknown','skipped','cancelled'] } } } } });
    if (name === 'content_versions') await db.command({ collMod: name, validator: { $jsonSchema: { bsonType: 'object', required: ['content_id','version','action','snapshot','owner_id','created_at'], properties: { version: { bsonType: ['int','long','double'], minimum: 1 } } } } });
    if (name === 'message_templates') await db.command({ collMod: name, validationLevel: 'moderate', validator: { $jsonSchema: { bsonType: 'object', required: ['kind','owner_id','name','message_content','buttons','created_at','updated_at'], properties: { kind: { enum: ['broadcast'] }, name: { bsonType: 'string', minLength: 1, maxLength: 100 }, message_content: { bsonType: 'string', maxLength: 4096 }, buttons: { bsonType: 'array', maxItems: 5 } } } } });
    if (name === 'rewards') await db.command({ collMod: name, validationLevel: 'moderate', validator: { $jsonSchema: { bsonType: 'object', required: ['key', 'telegramId', 'type', 'amount', 'status', 'createdAt'], properties: { key: { bsonType: 'string' }, telegramId: { bsonType: ['int', 'long', 'double'], minimum: 1 }, type: { enum: ['signup', 'deposit_commission', 'first_deposit', 'milestone'] }, amount: { bsonType: ['int', 'long', 'double'], minimum: 0 }, status: { enum: ['pending', 'approved', 'rejected', 'expired'] } } } } });
    if (name === 'referrals') await db.command({ collMod: name, validationLevel: 'moderate', validator: { $jsonSchema: { bsonType: 'object', required: ['referrerTelegramId', 'referredTelegramId', 'level', 'status'], properties: { referrerTelegramId: { bsonType: ['int', 'long', 'double'], minimum: 1 }, referredTelegramId: { bsonType: ['int', 'long', 'double'], minimum: 1 }, level: { enum: [1, 2, 3] }, status: { enum: ['active', 'inactive'] } } } } });
    if (name === 'telegram_account_jobs') await db.collection(name).createIndex({ expires_at: 1 }, { expireAfterSeconds: 0 });
    // Step 15 expiry policies: logs/attempts/rate buckets carry their own expires_at; sessions linger 2 days past expiry for replay checks.
    if (['security_logs', 'login_attempts', 'rate_limits'].includes(name)) await db.collection(name).createIndex({ expires_at: 1 }, { expireAfterSeconds: 0 });
    if (['system_error_logs', 'report_exports'].includes(name)) await db.collection(name).createIndex({ expires_at: 1 }, { expireAfterSeconds: 0 });
    if (name === 'security_sessions') await db.collection(name).createIndex({ expires_at: 1 }, { expireAfterSeconds: 172800 });
    if (name === 'forwarding_tasks') await db.command({ collMod: name, validationLevel: 'moderate', validator: { $jsonSchema: { bsonType: 'object', required: ['ownerTelegramId', 'status'], properties: { ownerTelegramId: { bsonType: ['int','long','double'], minimum: 1 }, status: { enum: ['draft','scheduled','queued','running','paused','stopped','cancelled','completed','failed'] }, schemaVersion: { bsonType: ['int','long','double'] } } } } });
    if (name === 'forwarding_queue') await db.command({ collMod: name, validator: { $jsonSchema: { bsonType: 'object', required: ['taskId','ownerTelegramId','targetChatId','sourceMessageKey','status'], properties: { taskId: { bsonType: 'string' }, targetChatId: { bsonType: 'string', pattern: '^-' }, status: { enum: ['queued','retry','claimed','sending','sent','failed','skipped','unknown','cancelled'] } } } } });
    if (specs.length) await db.collection(name).createIndexes(specs.map((s) => ({ key: s.key, ...(s.unique ? { unique: true } : {}), ...(s.sparse ? { sparse: true } : {}), ...(s.partialFilterExpression ? { partialFilterExpression: s.partialFilterExpression } : {}) })));
  }
  return { created, total: Object.keys(indexSpecs).length };
}

export async function logActivity(db: Db, entry: { telegramId?: number; action: string; meta?: Record<string, unknown> }) {
  await db.collection("activity_logs").insertOne({ ...entry, createdAt: new Date() });
}
