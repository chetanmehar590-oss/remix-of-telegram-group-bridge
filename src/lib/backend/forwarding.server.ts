import { ObjectId, type Db, type Document, type Filter } from 'mongodb';
import { z } from 'zod';
import { HttpError, requireActiveUser } from './http.server';
import { oid } from './crud.server';
import { forwardingTaskDecision, loadSettings } from './app-config.server';
import { accountBlockReason } from './accounts';
import { forwardCreate, forwardingSettingsSchema, forwardingPrefs, safeForwardingDefaults, forwardAction, forwardScope, nextTaskStatus, publicTask, type ForwardCreate } from './forwarding';
type Actor = { tgId: number; isOwner: boolean };
async function transaction<T>(db: Db, fn: (session: import('mongodb').ClientSession) => Promise<T>) { const session = db.client.startSession(); try { const result = await session.withTransaction(() => fn(session)); if (result === undefined) throw new HttpError(500, 'Operation was not committed'); return result; } finally { await session.endSession(); } }
export async function getForwardingSettings(db: Db) { const doc = await db.collection('forwarding_settings').findOne({ key: 'global' }); return forwardingSettingsSchema.parse(doc?.['values'] ?? safeForwardingDefaults); }
async function resources(db: Db, userId: number, task: Pick<ForwardCreate, 'accountId'|'sourceId'|'targetIds'|'delay'|'media'|'automatic'|'messageLimit'>, starting = false) {
 const user = await requireActiveUser(db, { tgId: userId }); const settings = await getForwardingSettings(db);
 const expired = user['subscription_expires_at'] && new Date(user['subscription_expires_at']).getTime() <= Date.now();
 const plan = await db.collection('plans').findOne({ code: expired ? 'free' : user['subscription_id'], active: true });
 if (!plan) throw new HttpError(409, 'An active plan is required');
 if (starting && !settings.enabled) throw new HttpError(409, 'Forwarding is disabled by the Owner');
 if (task.delay < settings.delay || task.delay > settings.maxDelay) throw new HttpError(400, `Delay must be ${settings.delay}–${settings.maxDelay} seconds`);
 if (task.messageLimit > settings.messageLimit) throw new HttpError(400, 'Message limit exceeds the Owner task limit');
 if (task.targetIds.length > Math.min(settings.groupLimit, Number(plan['limits']?.groups ?? 0), Number(user['forwarding_limits']?.groups ?? Infinity))) throw new HttpError(400, 'Target group limit exceeded');
 if (task.media && !settings.media) throw new HttpError(409, 'Media forwarding is disabled');
 if (task.automatic && (!settings.autoForward || !plan['features']?.includes('Scheduler / Auto Forward'))) throw new HttpError(409, 'Automatic forwarding is unavailable');
 const account = await db.collection('telegram_accounts').findOne({ _id: oid(task.accountId), removed_at: { $exists: false } });
 if (!account) throw new HttpError(404, 'Selected Telegram account was not found; choose it again');
 const blocked = accountBlockReason(account, userId, { requireFresh: false });
 if (blocked) throw new HttpError(403, blocked);
 if (starting && Number(account['daily_limit'] ?? 0) <= 0) throw new HttpError(409, 'The Owner must set a daily sending limit above 0 for this Telegram account (Owner Panel → Accounts)');
 const base = { user_id: userId, is_active: true, access_enabled: true, user_removed: { $ne: true }, connection_status: 'verified' };
 const noSource = !task.sourceId;
 const legacySource = noSource ? null : await db.collection('groups').findOne({ _id: oid(task.sourceId), ...base, 'permissions.source': true, 'bot_permissions.can_read': true });
 const legacyTargets = await db.collection('groups').find({ _id: { $in: task.targetIds.map(oid) }, ...base, group_type: { $ne: 'channel' }, 'permissions.forwarding': true, 'permissions.target': true, 'bot_permissions.can_send': true }).toArray();
 const dialogBase = { account_id: task.accountId, user_id: userId, access_status: 'accessible' };
 // Discovered dialogs belong to accounts the user connected; targets also need the account's verified send right.
 const ownAccount = account['user_id'] === userId;
 const discovered = ownAccount ? [
  ...(noSource ? [] : await db.collection('telegram_account_dialogs').find({ ...dialogBase, _id: oid(task.sourceId) }).toArray()),
  ...await db.collection('telegram_account_dialogs').find({ ...dialogBase, type: { $in: ['group', 'supergroup'] }, send_permission: 'allowed', _id: { $in: task.targetIds.map(oid) } }).toArray(),
 ] : [];
 // Existing Owner group restrictions always win over a visible dialog.
 const allowedDialogs: Document[] = [];
 for (const dialog of discovered) {
  const restriction = await db.collection('groups').findOne({ user_id: userId, telegram_chat_id: dialog['telegram_chat_id'] });
  const sourceRole = String(dialog['_id']) === task.sourceId;
  if (restriction && (!restriction['is_active'] || !restriction['access_enabled'] || restriction['user_removed'] || !(sourceRole ? restriction['permissions']?.source : restriction['permissions']?.forwarding && restriction['permissions']?.target))) continue;
  allowedDialogs.push(dialog);
 }
 const source = noSource ? null : legacySource ?? allowedDialogs.find(d => String(d['_id']) === task.sourceId);
 const targets = task.targetIds.map(id => legacyTargets.find(d => String(d['_id']) === id) ?? allowedDialogs.find(d => String(d['_id']) === id)).filter((d): d is Document => d !== undefined);

 if (!noSource && !source) throw new HttpError(403, 'Source group is not authorized for this Telegram account');
 if (targets.length !== task.targetIds.length) throw new HttpError(403, `${task.targetIds.length - targets.length} selected group(s) are not verified sendable for this Telegram account; rescan and select again`);
 if (source && targets.some(g => g['telegram_chat_id'] === source['telegram_chat_id'])) throw new HttpError(400, 'Source cannot be a target');
 return { user, plan, settings, source, targets, account };
}
export async function createForwardTask(db: Db, actor: Actor, input: unknown) {
 await requireActiveUser(db, actor); const data = forwardCreate.parse(input);
 if (!actor.isOwner && data.user_id !== undefined && data.user_id !== actor.tgId) throw new HttpError(403, 'You cannot create tasks for another user');
 const userId = data.user_id ?? actor.tgId;
 const existing = await db.collection('forwarding_tasks').findOne({ ownerTelegramId: userId, idempotencyKey: data.idempotencyKey });
 if (existing) return publicTask(existing, await taskCounts(db, String(existing._id)));
 const r = await resources(db, userId, data, data.start);
 if (!actor.isOwner) { const app = await loadSettings(db); const scheduled = await db.collection('forwarding_tasks').countDocuments({ ownerTelegramId: userId, deletedAt: { $exists: false }, status: 'scheduled' }); const refusal = forwardingTaskDecision(app, { runAt: data.runAt, automatic: data.automatic, message: data.message, messageType: data.messageType, media: data.media }, scheduled); if (refusal) throw new HttpError(409, refusal); }
 const runAt = data.runAt ? new Date(data.runAt) : new Date();
 if (data.runAt && runAt.getTime() < Date.now() - 60000) throw new HttpError(400, 'Choose a future schedule time');
 return transaction(db, async session => {
  await db.collection('users').updateOne({ _id: r.user._id, account_status: 'active' }, { $inc: { forwarding_catalogue_version: 1 } }, { session });
  const count = await db.collection('forwarding_tasks').countDocuments({ ownerTelegramId: userId, deletedAt: { $exists: false }, status: { $in: ['draft','scheduled','queued','running','paused'] } }, { session });
  if (count >= Number(r.plan['limits']?.forwardingTasks ?? 0)) throw new HttpError(409, 'Your active forwarding-task limit has been reached');
  const now = new Date(), doc = { _id: new ObjectId(), schemaVersion: 2, name: data.name, ownerTelegramId: userId, sourceId: data.sourceId, targetIds: data.targetIds, sourceChatId: r.source ? r.source['telegram_chat_id'] : '', targetChatIds: r.targets.map(g => g['telegram_chat_id']), accountIds: [data.accountId], messageType: data.messageType, customText: data.messageType === 'Custom message' ? data.message : '', messageIds: data.messageIds, messageLimit: data.messageLimit, delaySec: data.delay, includeMedia: data.media, asCopy: data.asCopy, automatic: data.automatic, randomDelay: data.randomDelay, repeat: data.repeat, repeatEverySec: data.repeatEverySec, intervalSec: data.intervalSec,
   runAt, nextAttemptAt: runAt, status: data.start ? runAt > now ? 'scheduled' : 'queued' : 'draft', idempotencyKey: data.idempotencyKey, prepared: false, retryCount: 0, lastSourceMessageId: 0, createdAt: now, updatedAt: now };
  await db.collection('forwarding_tasks').insertOne(doc, { session });
  await db.collection('forwarding_logs').insertOne({ taskId: String(doc._id), ownerTelegramId: userId, action: 'created', message: 'Task created; no messages sent', actorId: actor.tgId, createdAt: now }, { session });
  await db.collection('activity_logs').insertOne({ telegramId: actor.tgId, action: 'forwarding:create', meta: { taskId: String(doc._id) }, createdAt: now }, { session });
  return publicTask(doc);
 });
}
export async function taskCounts(db: Db, id: string) { const result = await db.collection('forwarding_queue').aggregate([{ $match: { taskId: id } }, { $group: { _id: '$status', count: { $sum: 1 } } }]).toArray(); return Object.fromEntries(result.map(r => [String(r['_id']), Number(r['count'])])) as Record<string, number>; }
async function taskRecord(db: Db, actor: Actor, id: string) { await requireActiveUser(db, actor); const t = await db.collection('forwarding_tasks').findOne({ _id: oid(id), ...forwardScope(actor), deletedAt: { $exists: false } }); if (!t) throw new HttpError(404, 'Task not found'); return t; }
export async function getForwardTask(db: Db, actor: Actor, id: string) {
 const t = await taskRecord(db, actor, id);
 const [counts, logs, jobs] = await Promise.all([taskCounts(db,id), db.collection('forwarding_logs').find({ taskId: id }).sort({ createdAt: -1 }).limit(200).toArray(), db.collection('forwarding_queue').find({ taskId: id }).sort({ sequence: 1 }).limit(200).toArray()]);
 return { task: publicTask(t,counts), logs: logs.map(publicLog), jobs: jobs.map(j => ({ id: String(j._id), targetChatId: j['targetChatId'], sourceMessageId: j['sourceMessageId'] ?? null, status: j['status'], error: j['lastError'] ?? '', attempts: j['attempts'] ?? 0, sentMessageIds: j['sentMessageIds'] ?? [], nextAttemptAt: j['nextAttemptAt'] ?? null })) };
}
function publicLog(l: Document) { return { id: String(l['_id']), taskId: String(l['taskId']), ownerTelegramId: l['ownerTelegramId'], event: String(l['message'] ?? l['action']), level: String(l['level'] ?? 'info'), time: l['createdAt'], targetChatId: l['targetChatId'] ?? null, accountId: l['accountId'] ?? null }; }
export async function listForwardTasks(db: Db, actor: Actor, query: unknown) {
 await requireActiveUser(db, actor);
 const q = z.object({ page: z.coerce.number().int().min(1).default(1), limit: z.coerce.number().int().min(1).max(100).default(100), q: z.string().trim().max(100).default(''), status: z.enum(['all','draft','scheduled','queued','running','paused','stopped','cancelled','completed','failed']).default('all'), user_id: z.coerce.number().int().positive().optional() }).parse(query);
 const filter: Filter<Document> = { ...forwardScope(actor), deletedAt: { $exists: false } };
 if (q.user_id) { if (!actor.isOwner && q.user_id !== actor.tgId) throw new HttpError(403,'Owner only'); filter['ownerTelegramId']=q.user_id; }
 if (q.status !== 'all') filter['status']=q.status;
 if (q.q) { const re = new RegExp(q.q.replace(/[.*+?^${}()|[\]\\]/g,'\\$&'),'i'); filter['$or']=[{name:re},{ownerTelegramId:Number(q.q)||-1}, ...(ObjectId.isValid(q.q)?[{_id:new ObjectId(q.q)}]:[])]; }
 const [items,total,settings,prefs,health,stats,logs,report] = await Promise.all([
 db.collection('forwarding_tasks').find(filter).sort({createdAt:-1}).skip((q.page-1)*q.limit).limit(q.limit).toArray(), db.collection('forwarding_tasks').countDocuments(filter), getForwardingSettings(db), db.collection('forwarding_settings').findOne({key:`user:${actor.tgId}`}), workerHealth(db),
 db.collection('forwarding_queue').aggregate([{ $match: forwardScope(actor) },{ $group: {_id:'$status',count:{$sum:1}} }]).toArray(), db.collection('forwarding_logs').find(forwardScope(actor)).sort({createdAt:-1}).limit(200).toArray(), forwardingReport(db, actor)]);
 const mapped = await Promise.all(items.map(async t => publicTask(t,await taskCounts(db,String(t._id)))));
 return { items:mapped,total,pages:Math.ceil(total/q.limit),page:q.page,settings,preferences:forwardingPrefs.parse(prefs?.['values']??{}),health,stats:Object.fromEntries(stats.map(s=>[s['_id'],s['count']])),logs:logs.map(publicLog), report };
}
export async function controlForwardTask(db: Db, actor: Actor, id: string, input: unknown) {
 const {action}=forwardAction.parse(input),t=await taskRecord(db,actor,id);
 if(t['schemaVersion']!==2) throw new HttpError(409,'Legacy task must be recreated with validated account and groups');
 let status; try { status=nextTaskStatus(String(t['status']),action); } catch(e){throw new HttpError(409,e instanceof Error?e.message:'Unavailable action');}
 if(['start','resume','retry'].includes(action)) {
  const settings = await getForwardingSettings(db);
  if(action==='retry' && Number(t['retryCount'] ?? 0) >= settings.maxRetries) throw new HttpError(409,'Task retry limit reached');
  if(action==='retry' && !await db.collection('forwarding_queue').countDocuments({taskId:id,status:'failed',retryable:true})) throw new HttpError(409,'No safely retryable failed jobs; use Resume after correcting preflight access');
  await resources(db,Number(t['ownerTelegramId']),{accountId:String((t['accountIds'] as string[])[0]),sourceId:String(t['sourceId']),targetIds:t['targetIds'],delay:Number(t['delaySec']),media:t['includeMedia']===true,automatic:t['automatic']===true,messageLimit:Number(t['messageLimit'])},true);
  const unknown=await db.collection('forwarding_queue').countDocuments({taskId:id,status:{$in:['unknown','sending']}});
  if(unknown) throw new HttpError(409,'A provider result is uncertain or still in flight; inspect it before restarting');
  if(t['nextAttemptAt'] && new Date(t['nextAttemptAt']).getTime()>Date.now() && action!=='start') throw new HttpError(409,'Scheduled delay or Telegram FloodWait has not elapsed');
 }
 return transaction(db,async session=>{
  const next=await db.collection('forwarding_tasks').findOneAndUpdate({_id:t._id,status:t['status']},{$set:{status:status==='queued'&&new Date(t['runAt']).getTime()>Date.now()?'scheduled':status,updatedAt:new Date()},...(action==='retry'?{$inc:{retryCount:1}}:{})},{returnDocument:'after',session});
  if(!next)throw new HttpError(409,'Task changed; refresh and retry');
  if(action==='retry') await db.collection('forwarding_queue').updateMany({taskId:id,status:'failed',retryable:true},{$set:{status:'queued',nextAttemptAt:new Date(),lastError:''}},{session});
  if(action==='stop'||action==='cancel') await db.collection('forwarding_queue').updateMany({taskId:id,status:{$in:['queued','retry','claimed']}},{$set:{status:'cancelled',updatedAt:new Date()}},{session});
  await db.collection('forwarding_logs').insertOne({taskId:id,ownerTelegramId:t['ownerTelegramId'],actorId:actor.tgId,action,message:`${action} requested`,createdAt:new Date()},{session});
  await db.collection('activity_logs').insertOne({telegramId:actor.tgId,action:`forwarding:${action}`,meta:{taskId:id},createdAt:new Date()},{session});
  return publicTask(next,await taskCounts(db,id));
 });
}
export async function deleteForwardTask(db:Db,actor:Actor,id:string){const t=await taskRecord(db,actor,id);if(['running','queued','scheduled'].includes(String(t['status'])))throw new HttpError(409,'Stop or cancel the task before deleting');if(await db.collection('forwarding_queue').countDocuments({taskId:id,status:{$in:['claimed','sending']}}))throw new HttpError(409,'Wait for the in-flight operation before deleting');return transaction(db,async session=>{await db.collection('forwarding_tasks').updateOne({_id:t._id,status:t['status']},{$set:{deletedAt:new Date(),status:'cancelled'}},{session});await db.collection('forwarding_logs').insertOne({taskId:id,ownerTelegramId:t['ownerTelegramId'],action:'deleted',message:'Task archived; history retained',actorId:actor.tgId,createdAt:new Date()},{session});return{deleted:true};});}
export async function saveForwardSettings(db:Db,actor:Actor,input:unknown,global=false){await requireActiveUser(db,actor);if(global&&!actor.isOwner)throw new HttpError(403,'Owner only');const values=global?forwardingSettingsSchema.parse(input):forwardingPrefs.parse(input);return transaction(db,async session=>{await db.collection('forwarding_settings').updateOne({key:global?'global':`user:${actor.tgId}`},{$set:{values,updatedAt:new Date()}},{upsert:true,session});if(global){const g=forwardingSettingsSchema.parse(values);await db.collection('forwarding_tasks').updateMany({status:{$in:['running','queued','scheduled']},...(!g.enabled?{}:{$or:[...(!g.media?[{includeMedia:true}]:[]),...(!g.autoForward?[{automatic:true}]:[]),{delaySec:{$lt:g.delay}},{delaySec:{$gt:g.maxDelay}}]})},{$set:{status:'paused',lastError:'Owner forwarding settings changed',updatedAt:new Date()}},{session});}await db.collection('activity_logs').insertOne({telegramId:actor.tgId,action:'forwarding:settings',meta:{global},createdAt:new Date()},{session});return{saved:true,values};});}
export async function workerHealth(db:Db){const rows=await db.collection('worker_health').find({kind:'forwarding'}).toArray();return rows.map(w=>({id:String(w['_id']),status:w['status'],lastSeenAt:w['lastSeenAt'],alive:w['status']==='running'&&new Date(w['lastSeenAt']).getTime()>Date.now()-30000,telegramVerifiedAt:w['telegramVerifiedAt']??null}));}

export async function forwardingReport(db:Db,actor:Actor){
 const match={...forwardScope(actor),status:'sent'};
 const [days,accounts,groups]=await Promise.all([
  db.collection('forwarding_queue').aggregate([{$match:{...match,sentAt:{$gte:new Date(Date.now()-7*86400000)}}},{$group:{_id:{$dateToString:{format:'%Y-%m-%d',date:'$sentAt'}},sent:{$sum:1}}},{$sort:{_id:1}}]).toArray(),
  db.collection('forwarding_queue').aggregate([{$match:match},{$group:{_id:'$accountId',sent:{$sum:1}}}]).toArray(),
  db.collection('forwarding_queue').aggregate([{$match:match},{$group:{_id:'$targetChatId',sent:{$sum:1}}}]).toArray()
 ]);return{daily:days.map(d=>({day:String(d['_id']),sent:Number(d['sent'])})),accounts:accounts.map(d=>({id:String(d['_id']),sent:Number(d['sent'])})),groups:groups.map(d=>({id:String(d['_id']),sent:Number(d['sent'])}))};
}
