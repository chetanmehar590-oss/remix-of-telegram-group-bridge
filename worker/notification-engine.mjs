// Persistent notification queue (Koyeb worker). Owner notifications are expanded into per-user in-app rows in batches;
// optional Telegram copies go through notification_queue with leases, bounded retries and a shared send interval.
import { ObjectId } from 'mongodb';
import { deliveryOutcome, MAX_ATTEMPTS } from './broadcast-core.mjs';
import { audienceFilter, expiredSubscriptionIds, loadNotificationSettings, nextRun, telegramAllowed, telegramText, safeAutoNotify } from './notification-core.mjs';
export const NOTIFY_INTERVAL_MS = 1100; // ~1 msg/s: below Telegram's ~30/s bot limit and per-chat limits.
export function notificationEngine(db,{workerId,send,clock=()=>Date.now(),stopping=()=>false}){
 const col=db.collection('notifications'),rec=db.collection('notification_recipients'),queue=db.collection('notification_queue'),logs=db.collection('notification_logs');
 const tx=async fn=>{const session=db.client.startSession();try{return await session.withTransaction(()=>fn(session));}finally{await session.endSession();}};
 const date=()=>new Date(clock()),lease=()=>new Date(clock()+60000);
 const log=(event,extra={})=>logs.insertOne({event,...extra,created_at:date()});
 let lastSend=0,lastScan=0;
 async function heartbeat(status='running'){const [pending,failed]=await Promise.all([queue.countDocuments({status:{$in:['pending','retry']}}),queue.countDocuments({status:'failed'})]);await db.collection('worker_health').updateOne({_id:`${workerId}:notifications`},{$set:{kind:'notifications',status,lastSeenAt:date(),queuePending:pending,queueFailed:failed}},{upsert:true});}
 /** Restart recovery: expired notification locks are released (expansion is idempotent); interrupted sends become unknown and are never resent. */
 async function recover(){
  await col.updateMany({status:'Running',locked_until:{$lt:date()}},{$set:{status:'Queued'},$unset:{lock_owner:'',locked_until:''}});
  const lost=await queue.find({status:'sending',lease_until:{$lt:date()}}).limit(100).toArray();
  for(const j of lost){const r=await queue.updateOne({_id:j._id,status:'sending'},{$set:{status:'unknown',error:'Worker stopped after submission; delivery uncertain',updated_at:date()},$unset:{lease_owner:'',lease_until:''}});if(r.modifiedCount){await rec.updateOne({_id:new ObjectId(j.recipient_id)},{$set:{telegram_status:'unknown'}});await log('telegram_unknown',{recipient_id:j.recipient_id,notification_id:j.notification_id});}}
  await queue.updateMany({status:'claimed',lease_until:{$lt:date()}},{$set:{status:'pending'},$unset:{lease_owner:'',lease_until:''}});
 }
 async function expand(){
  if(stopping())return false;
  const n=await col.findOneAndUpdate({status:{$in:['Queued','Scheduled']},next_run_at:{$lte:date()}},{$set:{status:'Running',lock_owner:workerId,locked_until:lease(),updated_at:date()}},{sort:{next_run_at:1},returnDocument:'after'});
  if(!n)return false;
  const s=await loadNotificationSettings(db);
  if(!s.enabled||s.types[n.notification_type]===false){await col.updateOne({_id:n._id,lock_owner:workerId},{$set:{status:'Paused',pause_reason:'Notifications or this type are disabled in Settings',updated_at:date()},$unset:{lock_owner:'',locked_until:''}});await log('paused_by_settings',{notification_id:String(n._id)});return true;}
  const expired=n.audience==='Expired Subscription Users'?await expiredSubscriptionIds(db):[];
  const users=await db.collection('users').find({$and:[audienceFilter(n,date(),expired),{telegram_id:{$gt:n.cursor??0}}]}).sort({telegram_id:1}).limit(500).toArray();
  const wantsTg=n.channel==='Both'||n.channel==='Telegram',now=date(),ops=[],tgUsers=[];
  for(const u of users){
   const p=u.notification_prefs??{};
   if(s.allowUserPreferences&&p.types?.[n.notification_type]===false&&!['Important','Maintenance'].includes(n.notification_type))continue;
   const tg=wantsTg&&telegramAllowed(u,n.notification_type,s);if(tg)tgUsers.push(u.telegram_id);
   ops.push({updateOne:{filter:{notification_id:String(n._id),occurrence:n.occurrence,user_id:u.telegram_id},update:{$setOnInsert:{_id:new ObjectId(),notification_id:String(n._id),occurrence:n.occurrence,user_id:u.telegram_id,source:n.source??'owner',title:n.title,message:n.message,description:n.description??'',notification_type:n.notification_type,priority:n.priority,media_reference:n.media_reference??null,button_data:n.button_data??null,status:'delivered',is_read:false,read_at:null,deleted:false,scheduled_at:n.scheduled_at??null,expires_at:n.expires_at??null,telegram_status:tg?'pending':'not_requested',created_at:now,updated_at:now}},upsert:true}});
  }
  await tx(async session=>{
   const guard={_id:n._id,status:'Running',lock_owner:workerId,occurrence:n.occurrence,revision:n.revision,locked_until:{$gt:date()}};
   const held=await col.updateOne(guard,{$set:{locked_until:lease(),updated_at:date()},$inc:{revision:1}},{session});
   if(!held.matchedCount)return;
   if(ops.length)await rec.bulkWrite(ops,{ordered:false,session});
   if(tgUsers.length){const rows=await rec.find({notification_id:String(n._id),occurrence:n.occurrence,user_id:{$in:tgUsers}},{projection:{_id:1,user_id:1},session}).toArray();
    await queue.bulkWrite(rows.map(r=>({updateOne:{filter:{recipient_id:String(r._id)},update:{$setOnInsert:{recipient_id:String(r._id),notification_id:String(n._id),user_id:r.user_id,status:'pending',attempts:0,next_attempt_at:now,created_at:now,updated_at:now}},upsert:true}})),{ordered:false,session});}
   const patch={updated_at:date(),cursor:users.length?users.at(-1).telegram_id:n.cursor??0,status:'Queued'};
   if(users.length<500){
    const count=await rec.countDocuments({notification_id:String(n._id),occurrence:n.occurrence},{session});
    const next=n.repeat&&n.repeat!=='None'?nextRun((n.next_run_at??now).toISOString(),n.timezone||'UTC',n.repeat,clock()):null;
    Object.assign(patch,next?{status:'Scheduled',next_run_at:new Date(next),occurrence:n.occurrence+1,cursor:0,last_sent_at:now,last_recipient_count:count}:{status:'Sent',sent_at:now,last_recipient_count:count});
    await logs.insertOne({event:'occurrence_delivered',notification_id:String(n._id),occurrence:n.occurrence,recipients:count,created_at:date()},{session});
    if(n.source==='auto'&&n.event==='maintenance_started')await logs.insertOne({event:'maintenance_announced',notification_id:String(n._id),created_at:date()},{session});
   }
   await col.updateOne({_id:n._id,status:'Running',lock_owner:workerId,revision:n.revision+1},{$set:patch,$unset:{lock_owner:'',locked_until:''}},{session});
  });
  return true;
 }
 async function sendOne(){
  if(stopping()||clock()-lastSend<NOTIFY_INTERVAL_MS)return false;
  const job=await queue.findOneAndUpdate({status:{$in:['pending','retry']},next_attempt_at:{$lte:date()},paused:{$ne:true}},{$set:{status:'claimed',lease_owner:workerId,lease_until:lease()}},{sort:{next_attempt_at:1},returnDocument:'after'});
  if(!job)return false;
  const r=await rec.findOne({_id:new ObjectId(job.recipient_id)});const user=r&&await db.collection('users').findOne({telegram_id:r.user_id});const s=await loadNotificationSettings(db);
  if(!r||r.deleted||(r.expires_at&&r.expires_at<=date())||!telegramAllowed(user,r.notification_type,s)){await queue.updateOne({_id:job._id,lease_owner:workerId},{$set:{status:'skipped',error:'Recipient no longer eligible for Telegram',updated_at:date()},$unset:{lease_owner:'',lease_until:''}});if(r)await rec.updateOne({_id:r._id},{$set:{telegram_status:'skipped'}});return true;}
  const marked=await tx(async session=>{
   if(stopping())return false;
   if(job.notification_id){
    const parent=await col.findOne({_id:new ObjectId(job.notification_id)},{session});
    if(!parent||['Paused','Cancelled','Draft'].includes(parent.status))return false;
    const held=await col.updateOne({_id:parent._id,status:parent.status,revision:parent.revision},{$inc:{revision:1}},{session});if(!held.matchedCount)return false;
   }
   const r=await queue.updateOne({_id:job._id,lease_owner:workerId,status:'claimed',paused:{$ne:true},lease_until:{$gt:date()}},{$set:{status:'sending',updated_at:date()},$inc:{attempts:1}},{session});return r.matchedCount===1;
  });
  if(!marked){const parent=job.notification_id&&await col.findOne({_id:new ObjectId(job.notification_id)});await queue.updateOne({_id:job._id,lease_owner:workerId,status:'claimed'},{$set:{status:parent?.status==='Cancelled'?'cancelled':'pending',...(parent?.status==='Paused'?{paused:true}:{})},$unset:{lease_owner:'',lease_until:''}});return true;}
  lastSend=clock();let result;try{result=await send(r);}catch{result=null;}
  const o=deliveryOutcome(result,job.attempts+1);
  if(o.status==='sent'){const saved=await queue.updateOne({_id:job._id,status:'sending',lease_owner:workerId},{$set:{status:'sent',message_id:result.result.message_id,sent_at:date(),updated_at:date()},$unset:{lease_owner:'',lease_until:''}});if(saved.matchedCount)await rec.updateOne({_id:r._id},{$set:{telegram_status:'sent'}});}
  else if(o.status==='retry'||(o.status==='failed'&&o.retryable&&job.attempts+1<MAX_ATTEMPTS)){await queue.updateOne({_id:job._id,status:'sending',lease_owner:workerId},{$set:{status:'retry',error:o.error,next_attempt_at:new Date(clock()+Math.max(o.waitMs,30000*(job.attempts+1))),updated_at:date()},$unset:{lease_owner:'',lease_until:''}});if(o.waitMs)lastSend=clock()+o.waitMs;}
  else{const saved=await queue.updateOne({_id:job._id,status:'sending',lease_owner:workerId},{$set:{status:o.status==='unknown'?'unknown':'failed',error:o.error,updated_at:date()},$unset:{lease_owner:'',lease_until:''}});if(!saved.matchedCount)return true;await rec.updateOne({_id:r._id},{$set:{telegram_status:o.status==='unknown'?'unknown':'failed'}});await log(o.status==='unknown'?'telegram_unknown':'telegram_failed',{recipient_id:job.recipient_id,notification_id:job.notification_id,error:o.error});
   if(o.error==='Bot blocked or contact unavailable')await db.collection('users').updateOne({telegram_id:r.user_id},{$set:{botBlocked:true}});}
  return true;
 }
 /** Subscription expiry reminders/expired notices, created only from real subscription records (deduplicated per period). */
 async function scanSubscriptions(){
  if(clock()-lastScan<10*60000)return;lastScan=clock();const s=await loadNotificationSettings(db),now=date();
  const soon=await db.collection('subscriptions').find({status:'active',endsAt:{$gt:now,$lte:new Date(clock()+s.expiringSoonDays*86400000)}}).limit(500).toArray();
  for(const x of soon)await safeAutoNotify(db,{event:'subscription_expiring',userId:x.telegramId,key:`${x._id}:${new Date(x.endsAt).toISOString()}`,vars:{plan:x.planCode,ends_at:new Date(x.endsAt).toISOString().slice(0,10)}});
  const ended=await db.collection('subscriptions').find({status:'expired',endedAt:{$gte:new Date(clock()-3*86400000)}}).limit(500).toArray();
  for(const x of ended)await safeAutoNotify(db,{event:'subscription_expired',userId:x.telegramId,key:String(x._id),vars:{plan:x.planCode}});
 }
 async function tick(){await recover();await expand();await sendOne();await scanSubscriptions();}
 return{tick,recover,expand,sendOne,scanSubscriptions,heartbeat};
}
export function telegramNotificationSender(token,fetcher=fetch){return async r=>{
 const body={chat_id:r.user_id,text:telegramText(r),disable_web_page_preview:true,...(r.button_data?.url?{reply_markup:{inline_keyboard:[[{text:r.button_data.text,url:r.button_data.url}]]}}:{})};
 const res=await fetcher(`https://api.telegram.org/bot${token}/sendMessage`,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body),signal:AbortSignal.timeout(20000)});return await res.json();
};}
