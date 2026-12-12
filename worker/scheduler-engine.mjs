// Persistent scheduler: claims due tasks/rules with a lease and hands each occurrence to the existing
// forwarding, broadcast or notification engines. It never sends Telegram messages itself, so Telegram
// rate limits and FloodWait stay with those engines. Occurrence keys make every hand-off idempotent.
import { ObjectId } from 'mongodb';
import { nextOccurrence, retryDelayMs, isTemporary, PermanentError } from './scheduler-core.mjs';
import { broadcastAudienceFilter } from './broadcast-core.mjs';
import { requireWorkerAuthorization } from './authorization.mjs';

export const SCHEDULER_LEASE_MS = 60000;
const dup = e => e && e.code === 11000;

export function schedulerEngine(db, { workerId, clock = () => Date.now(), stopping = () => false }) {
  const tasks = db.collection('scheduled_tasks'), rules = db.collection('automation_rules'), logs = db.collection('task_execution_logs'), retries = db.collection('task_retries');
  const date = () => new Date(clock());
  const log = (doc) => logs.insertOne({ ...doc, worker_id: workerId, created_at: date() });

  async function gates() {
    const [f, m] = await Promise.all([db.collection('feature_flags').findOne({ key: 'global' }), db.collection('maintenance_settings').findOne({ key: 'global' })]);
    const fl = f?.values?.features ?? {}, mv = m?.values ?? {}, now = clock();
    const maint = mv.maintenance === true && !(mv.maintenanceStart && now < Date.parse(mv.maintenanceStart)) && !(mv.maintenanceEnd && now >= Date.parse(mv.maintenanceEnd));
    return { scheduler: fl.scheduler !== false && !maint, forwarding: fl.forwarding !== false, broadcasts: fl.broadcasts !== false, notifications: fl.notifications !== false };
  }

  /** Expired leases go back to pending; the occurrence key prevents a second hand-off. */
  async function recover() {
    for (const col of [tasks, rules]) {
      const stale = await col.find({ status: 'running', lock_until: { $lt: date() } }).limit(100).toArray();
      for (const t of stale) {
        const r = await col.updateOne({ _id: t._id, status: 'running', lock_until: { $lt: date() } }, { $set: { status: 'pending', updated_at: date() }, $unset: { lock_owner: '', lock_until: '' } });
        if (r.modifiedCount) await log({ task_id: String(t._id), kind: col === rules ? 'rule' : 'task', occurrence: t.occurrence, outcome: 'recovered', message: 'Lease expired; the occurrence will be checked again without duplicating it' });
      }
    }
  }

  async function forwardOccurrence(t, key, g) {
    if (!g.forwarding) throw new Error('Forwarding is disabled by the Owner');
    const src = await db.collection('forwarding_tasks').findOne({ _id: new ObjectId(t.source_id), deletedAt: { $exists: false } });
    if (!src) throw new PermanentError('The source forwarding task no longer exists');
    if (t.user_id && src.ownerTelegramId !== t.user_id) throw new PermanentError('The source task belongs to another user');
    let user;
    try { user = await requireWorkerAuthorization(db, src.ownerTelegramId); }
    catch (error) { throw new PermanentError(error?.message ?? 'The task owner is not authorized'); }
    const existing = await db.collection('forwarding_tasks').findOne({ ownerTelegramId: src.ownerTelegramId, idempotencyKey: key });
    if (existing) return String(existing._id);
    const plan = await db.collection('plans').findOne({ code: user.subscription_id ?? 'free' });
    const active = await db.collection('forwarding_tasks').countDocuments({ ownerTelegramId: src.ownerTelegramId, deletedAt: { $exists: false }, status: { $in: ['scheduled', 'queued', 'running', 'paused'] } });
    if (active >= Number(plan?.limits?.forwardingTasks ?? 0)) throw new Error('Active forwarding-task limit reached; will retry later');
    const now = date(), doc = { _id: new ObjectId(), schemaVersion: 2, name: `${src.name} (scheduled)`.slice(0, 100), ownerTelegramId: src.ownerTelegramId, sourceId: src.sourceId, targetIds: src.targetIds, sourceChatId: src.sourceChatId, targetChatIds: src.targetChatIds,
      accountIds: src.accountIds, messageType: src.messageType, customText: src.customText ?? '', messageIds: src.messageIds ?? [], messageLimit: src.messageLimit, delaySec: src.delaySec, includeMedia: src.includeMedia, asCopy: src.asCopy, automatic: false, randomDelay: src.randomDelay, intervalSec: src.intervalSec,
      runAt: now, nextAttemptAt: now, status: 'queued', idempotencyKey: key, prepared: false, retryCount: 0, lastSourceMessageId: 0, scheduledTaskId: String(t._id), createdAt: now, updatedAt: now };
    try { await db.collection('forwarding_tasks').insertOne(doc); } catch (e) { if (dup(e)) { const d = await db.collection('forwarding_tasks').findOne({ ownerTelegramId: src.ownerTelegramId, idempotencyKey: key }); if (d) return String(d._id); } throw e; }
    await db.collection('forwarding_logs').insertOne({ taskId: String(doc._id), ownerTelegramId: src.ownerTelegramId, action: 'created', message: 'Queued by the Scheduler; no messages sent yet', actorId: 0, createdAt: now });
    return String(doc._id);
  }
  async function broadcastOccurrence(t, key, g) {
    if (!g.broadcasts) throw new Error('Broadcasts are disabled by the Owner');
    const src = await db.collection('broadcasts').findOne({ _id: new ObjectId(t.source_id), schema_version: 1 });
    if (!src) throw new PermanentError('The source broadcast no longer exists');
    const existing = await db.collection('broadcasts').findOne({ owner_id: src.owner_id, idempotency_key: key });
    if (existing) return String(existing._id);
    const now = date(), filter = broadcastAudienceFilter({ audience: src.target_audience, selectedIds: src.selected_user_ids ?? [] }, now);
    const count = await db.collection('users').countDocuments(filter);
    if (!count) throw new PermanentError('No eligible bot contacts in this audience');
    const doc = { _id: new ObjectId(), schema_version: 1, owner_id: src.owner_id, idempotency_key: key, revision: 1, title: src.title, target_audience: src.target_audience, selected_user_ids: src.selected_user_ids ?? [], message_type: src.message_type, message_content: src.message_content,
      media_reference: src.media_reference ?? null, buttons: src.buttons ?? [], scheduled: false, scheduled_at: null, timezone: src.timezone, repeat: 'None', silent: src.silent, format: src.format, status: 'Queued', audience_filter: filter, recipient_snapshot_at: now, recipient_count: count,
      prepared: false, preparing_cursor: 0, repeat_stopped: false, delivered_count: 0, failed_count: 0, next_attempt_at: now, scheduled_task_id: String(t._id), created_at: now, updated_at: now };
    try { await db.collection('broadcasts').insertOne(doc); } catch (e) { if (dup(e)) { const d = await db.collection('broadcasts').findOne({ owner_id: src.owner_id, idempotency_key: key }); if (d) return String(d._id); } throw e; }
    return String(doc._id);
  }
  async function insertNotification(base, key) {
    const existing = await db.collection('notifications').findOne({ dedupe_key: key });
    if (existing) return String(existing._id);
    const now = date(), doc = { _id: new ObjectId(), dedupe_key: key, source: 'scheduler', event: null, ...base, channel: base.channel ?? 'In-App', send_mode: 'now', schedule_local: '', repeat: 'None', scheduled_at: null, next_run_at: now,
      expires_at: new Date(now.getTime() + (base.expiry_ms ?? 7 * 86400000)), status: 'Queued', occurrence: 1, cursor: 0, revision: 1, created_at: now, updated_at: now };
    delete doc.expiry_ms;
    try { await db.collection('notifications').insertOne(doc); } catch (e) { if (dup(e)) { const d = await db.collection('notifications').findOne({ dedupe_key: key }); if (d) return String(d._id); } throw e; }
    return String(doc._id);
  }
  async function notificationOccurrence(t, key, g) {
    if (!g.notifications) throw new Error('Notifications are disabled by the Owner');
    const src = await db.collection('notifications').findOne({ _id: new ObjectId(t.source_id) });
    if (!src) throw new PermanentError('The source notification no longer exists');
    const life = src.expires_at && src.next_run_at ? Math.max(3600000, src.expires_at - src.next_run_at) : undefined;
    return insertNotification({ owner_id: src.owner_id, title: src.title, message: src.message, description: src.description ?? '', notification_type: src.notification_type, priority: src.priority, media_reference: src.media_reference ?? null, button_data: src.button_data ?? null,
      audience: src.audience, selected_ids: src.selected_ids ?? [], channel: src.channel, timezone: src.timezone ?? 'UTC', scheduled_task_id: String(t._id), expiry_ms: life }, key);
  }
  async function contentOccurrence(t, key, g) {
    if (!g.notifications) throw new Error('Notifications are disabled by the Owner');
    const c = await db.collection('app_content').findOne({ content_id: t.source_id });
    if (!c?.item) throw new PermanentError('That content is not published');
    const now = clock();
    if (c.item.active === false || (c.item.startAt && Date.parse(c.item.startAt) > now) || (c.item.expiresAt && Date.parse(c.item.expiresAt) <= now)) throw new PermanentError('That content is not live right now');
    return insertNotification({ owner_id: t.created_by, title: String(c.item.title || c.item.name || 'Update').slice(0, 120), message: String(c.item.text ?? '').slice(0, 4096), description: '', notification_type: 'General', priority: 'Normal',
      media_reference: null, button_data: null, audience: t.audience ?? 'All Eligible Users', selected_ids: [], channel: 'In-App', timezone: t.schedule?.timezone ?? 'UTC', scheduled_task_id: String(t._id) }, key);
  }
  async function ruleOccurrence(r, key, g) {
    if (!g.notifications) throw new Error('Notifications are disabled by the Owner');
    const now = date(), days = Number(r.params?.days ?? 3), f = { account_status: 'active' };
    if (r.trigger === 'new_user') f.registration_date = { $gte: new Date(now.getTime() - days * 86400000) };
    else if (r.trigger === 'plan_expiring') f.subscription_expires_at = { $gt: now, $lte: new Date(now.getTime() + days * 86400000) };
    else if (r.trigger === 'inactive_users') f.last_active = { $lt: new Date(now.getTime() - days * 86400000) };
    else throw new PermanentError('Unknown trigger');
    const users = await db.collection('users').find(f, { projection: { telegram_id: 1 } }).limit(5000).toArray();
    let ids = users.map(u => u.telegram_id);
    if (r.repeat_condition === 'once_per_user' && ids.length) {
      const fresh = [];
      for (const id of ids) { try { await logs.insertOne({ kind: 'rule_hit', task_id: String(r._id), user_id: id, dedupe_key: `rule:${r._id}:${id}`, created_at: now }); fresh.push(id); } catch (e) { if (!dup(e)) throw e; } }
      ids = fresh;
    }
    if (!ids.length) return null;
    return insertNotification({ owner_id: r.created_by, title: r.title, message: r.message, description: '', notification_type: r.notification_type ?? 'General', priority: 'Normal', media_reference: null, button_data: null, audience: 'Selected Users', selected_ids: ids, channel: r.channel ?? 'In-App', timezone: r.schedule?.timezone ?? 'UTC', automation_rule_id: String(r._id) }, key);
  }

  async function runOne(col, kind) {
    if (stopping()) return false;
    const t = await col.findOneAndUpdate({ status: 'pending', enabled: { $ne: false }, next_run_at: { $lte: date() } }, { $set: { status: 'running', lock_owner: workerId, lock_until: new Date(clock() + SCHEDULER_LEASE_MS), updated_at: date() } }, { sort: { next_run_at: 1 }, returnDocument: 'after' });
    if (!t) return false;
    const occ = t.occurrence ?? 1, key = `sched:${kind}:${t._id}:${occ}`, started = clock();
    const own = { _id: t._id, lock_owner: workerId, status: 'running' };
    try {
      const g = await gates();
      if (!g.scheduler) throw new Error('The Scheduler is disabled or maintenance is active');
      const target = kind === 'rule' ? await ruleOccurrence(t, key, g) : t.action === 'broadcast' ? await broadcastOccurrence(t, key, g) : t.action === 'notification' ? await notificationOccurrence(t, key, g) : t.action === 'content' ? await contentOccurrence(t, key, g) : await forwardOccurrence(t, key, g);
      const next = t.schedule ? nextOccurrence(t.schedule, t.next_run_at, date()) : null;
      const patch = next ? { status: 'pending', next_run_at: next, occurrence: occ + 1, retry_count: 0, last_run_at: date(), last_outcome: 'success' } : { status: 'completed', next_run_at: null, completed_at: date(), last_run_at: date(), last_outcome: 'success', retry_count: 0 };
      await col.updateOne(own, { $set: { ...patch, updated_at: date() }, $inc: { runs: 1 }, $unset: { lock_owner: '', lock_until: '', last_error: '' } });
      await log({ task_id: String(t._id), kind, occurrence: occ, outcome: 'success', target_type: kind === 'rule' ? 'notification' : t.action, target_id: target, message: target ? 'Handed to the delivery engine; delivery is reported by that engine' : 'No matching users this run', duration_ms: clock() - started });
    } catch (e) {
      const msg = String(e?.message ?? e).slice(0, 300), attempt = (t.retry_count ?? 0) + 1, max = t.max_retries ?? 3;
      if (isTemporary(e) && attempt <= max) {
        const at = new Date(clock() + retryDelayMs(t.retry_delay_sec ?? 60, attempt));
        await col.updateOne(own, { $set: { status: 'pending', next_run_at: at, retry_count: attempt, last_error: msg, last_outcome: 'retrying', updated_at: date() }, $unset: { lock_owner: '', lock_until: '' } });
        await retries.insertOne({ task_id: String(t._id), kind, occurrence: occ, attempt, error: msg, retry_at: at, created_at: date() });
        await log({ task_id: String(t._id), kind, occurrence: occ, outcome: 'retry_scheduled', message: msg, attempt });
      } else {
        const next = t.failure_action === 'skip' && t.schedule ? nextOccurrence(t.schedule, t.next_run_at, date()) : null;
        const status = next ? 'pending' : t.failure_action === 'pause' ? 'paused' : 'failed';
        await col.updateOne(own, { $set: { status, ...(next ? { next_run_at: next, occurrence: occ + 1 } : {}), retry_count: 0, last_error: msg, last_outcome: 'failed', updated_at: date() }, $inc: { failures: 1 }, $unset: { lock_owner: '', lock_until: '' } });
        await log({ task_id: String(t._id), kind, occurrence: occ, outcome: 'failed', message: msg, final_status: status });
      }
    }
    return true;
  }

  return {
    recover, runOne,
    async tick() { await recover(); for (let i = 0; i < 20 && !stopping(); i++) { const a = await runOne(tasks, 'task'), b = await runOne(rules, 'rule'); if (!a && !b) break; } },
    heartbeat: (status = 'running') => db.collection('worker_health').updateOne({ _id: `${workerId}:scheduler` }, { $set: { kind: 'scheduler', status, lastSeenAt: date() } }, { upsert: true }),
  };
}
