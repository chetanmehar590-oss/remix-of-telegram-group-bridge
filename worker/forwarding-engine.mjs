import { ObjectId } from 'mongodb';
import { safeAutoNotify } from './notification-core.mjs';
import { randomUUID } from 'node:crypto';
import { permittedChat, permittedAccountDialog } from './group-access.mjs';
import { taskAccount, sourceMessages, sendAccountMessage } from './account-forwarding.mjs';
import { failAccount } from './account-runtime.mjs';
import { recoveryState, providerFailure, nextSendTime } from './forwarding-core.mjs';
const defaultSettings = { enabled: false, speed: 0.2, delay: 5, maxDelay: 86400, messageLimit: 100, groupLimit: 50, media: true, autoForward: false, autoRetry: true, maxRetries: 3, stopOnError: true };
const permission = message => Object.assign(new Error(message), { permissionError: true });
export function forwardingEngine(db, { workerId, tg, minimumInterval = 3000, stopping = () => false, clock = () => Date.now(), adapters = {} }) {
 const tasks=db.collection('forwarding_tasks'),queue=db.collection('forwarding_queue'),logs=db.collection('forwarding_logs');
 const openAccount=adapters.taskAccount??taskAccount,send=adapters.sendAccountMessage??sendAccountMessage,readSource=adapters.sourceMessages??sourceMessages,checkChat=adapters.permittedChat??permittedChat;
 const now=()=>new Date(clock());
 const chatAccess=async(task,context,chatId,source=false)=>{
  const dialog=await db.collection('telegram_account_dialogs').findOne({account_id:context.id,user_id:task.ownerTelegramId,telegram_chat_id:chatId});
  return dialog ? permittedAccountDialog(db,task.ownerTelegramId,chatId,context.id,source) : checkChat(db,tg,task.ownerTelegramId,chatId,source);
 };
 const settings=async()=>({...defaultSettings,...(await db.collection('forwarding_settings').findOne({key:'global'}))?.values});
 const log=async(task,message,extra={})=>logs.insertOne({taskId:String(task._id),ownerTelegramId:task.ownerTelegramId,message,createdAt:now(),...extra});
 async function recover() {
  // A claim before submission is safely recoverable; a submitted request is never assumed sent or retried blindly.
  const stale=await queue.find({status:{$in:['claimed','sending']},leaseUntil:{$lte:now()}}).toArray();
  for(const job of stale){const status=recoveryState(job.status);const changed=await queue.updateOne({_id:job._id,status:job.status,leaseUntil:{$lte:now()}},{$set:{status,updatedAt:now(),...(status==='unknown'?{lastError:'Worker interrupted an in-flight request; inspect Telegram before retrying'}:{})},$unset:{leaseOwner:'',leaseUntil:''}});if(changed.modifiedCount&&status==='unknown'){await tasks.updateOne({_id:new ObjectId(job.taskId),status:{$in:['running','queued','scheduled']}},{$set:{status:'paused',lastError:'An in-flight Telegram result is uncertain',updatedAt:now()}});await logs.insertOne({taskId:job.taskId,ownerTelegramId:job.ownerTelegramId,message:'Interrupted submission is uncertain; no automatic resend',level:'error',createdAt:now()});}}
 }
 async function claimTask(){if(stopping())return null;return tasks.findOneAndUpdate({schemaVersion:2,status:{$in:['queued','scheduled','running']},deletedAt:{$exists:false},$and:[{$or:[{lockedUntil:{$exists:false}},{lockedUntil:{$lte:now()}}]},{$or:[{nextAttemptAt:{$exists:false}},{nextAttemptAt:{$lte:now()}}]}]},{$set:{status:'running',lockedBy:workerId,lockedUntil:new Date(clock()+60000),updatedAt:now()}},{returnDocument:'after'});}
 async function active(task){return !stopping()&&await tasks.findOne({_id:task._id,status:'running',lockedBy:workerId,lockedUntil:{$gt:now()}});}
 async function validate(task,g){
  if(!g.enabled)throw permission('Forwarding is disabled by the Owner');
  if(task.delaySec<g.delay||task.delaySec>g.maxDelay||task.messageLimit>g.messageLimit||task.targetChatIds.length>g.groupLimit)throw permission('Owner forwarding limits changed');
  if(task.includeMedia&&!g.media||task.automatic&&!g.autoForward)throw permission('Media or automatic forwarding is disabled');
  if(task.accountIds?.length!==1)throw permission('Select one authorized Telegram account');
  const user=await db.collection('users').findOne({telegram_id:task.ownerTelegramId,account_status:'active'});if(!user)throw permission('Task owner is not active');
  const expired=user.subscription_expires_at&&new Date(user.subscription_expires_at).getTime()<=clock();
  const plan=await db.collection('plans').findOne({code:expired?'free':user.subscription_id,active:true});
  if(!plan||task.targetChatIds.length>Number(plan.limits?.groups??0)||task.targetChatIds.length>Number(user.forwarding_limits?.groups??Infinity)||task.automatic&&!plan.features?.includes('Scheduler / Auto Forward'))throw permission('User plan or forwarding permission changed');
 }
 async function prepare(task,context){
  if(task.prepared)return;
  if(task.sourceChatId&&!await chatAccess(task,context,task.sourceChatId,true))throw permission('Forwarding source permissions are unavailable');
  let snapshot=task.pendingSourceIds;
  let cursor=task.pendingSourceCursor??task.lastSourceMessageId??0;
  if(!snapshot){const read=task.messageType==='Custom message'?[0]:await readSource(db,context,task);snapshot=Array.isArray(read)?read:read.ids;cursor=Array.isArray(read)?Math.max(cursor,...read):Math.max(cursor,read.cursor);await tasks.updateOne({_id:task._id,lockedBy:workerId,status:'running'},{$set:{pendingSourceIds:snapshot,pendingSourceCursor:cursor,updatedAt:now()}});}
  if(!await active(task))return;
  const operations=[];
  for(const chat of task.targetChatIds)for(const messageId of snapshot){const key=task.messageType==='Custom message'?'custom':String(messageId);operations.push({updateOne:{filter:{taskId:String(task._id),targetChatId:chat,sourceMessageKey:key},update:{$setOnInsert:{_id:new ObjectId(),taskId:String(task._id),ownerTelegramId:task.ownerTelegramId,accountId:context.id,sourceMessageId:messageId,sourceMessageKey:key,targetChatId:chat,sequence:messageId,status:'queued',attempts:0,nextAttemptAt:now(),createdAt:now(),updatedAt:now()}},upsert:true}});}
  if(operations.length)await queue.bulkWrite(operations,{ordered:false});
  await tasks.updateOne({_id:task._id,lockedBy:workerId,status:'running'},{$set:{prepared:true,prepareAttempts:0,lastSourceMessageId:Math.max(task.lastSourceMessageId??0,cursor,...snapshot),updatedAt:now()},$unset:{pendingSourceIds:'',pendingSourceCursor:''}});
  await log(task,`Source snapshot prepared: ${snapshot.length} eligible messages; no messages sent`);
  if(snapshot.length)await safeAutoNotify(db,{event:'forwarding_started',userId:task.ownerTelegramId,key:`${task._id}:${Math.max(task.lastSourceMessageId??0,cursor,...snapshot)}`,vars:{task:task.name??'Forwarding task'}});
 }
 async function finish(task){
  const outstanding=await queue.countDocuments({taskId:String(task._id),status:{$in:['queued','retry','claimed','sending']}});if(outstanding)return;
  const unknown=await queue.countDocuments({taskId:String(task._id),status:'unknown'}),failed=await queue.countDocuments({taskId:String(task._id),status:'failed'});
  const status=unknown?'paused':failed?'failed':task.automatic?'scheduled':'completed';
  await tasks.updateOne({_id:task._id,lockedBy:workerId,status:'running'},{$set:{status,updatedAt:now(),...(task.automatic&&!unknown&&!failed?{prepared:false,nextAttemptAt:new Date(clock()+Math.max(60,task.intervalSec??300)*1000)}:{}),...(status==='completed'?{completedAt:now()}:{})},$unset:{lockedBy:'',lockedUntil:''}});
  if(status==='completed')await log(task,'Task completed; counters include only Telegram-acknowledged messages');
  if(status==='completed')await safeAutoNotify(db,{event:'forwarding_completed',userId:task.ownerTelegramId,key:String(task._id),vars:{task:task.name??'Forwarding task'}});
  if(status==='failed')await safeAutoNotify(db,{event:'forwarding_failed',userId:task.ownerTelegramId,key:`${task._id}:${task.lastSourceMessageId??0}`,vars:{task:task.name??'Forwarding task'}});
 }
 async function process(task){
  let context,job,submitted=false,acknowledgementSaved=false,heartbeat;
  const leaseToken=`${workerId}:${randomUUID()}`;
  try {
   let g=await settings();await validate(task,g);
   context=await openAccount(db,task,workerId);if(!context)throw permission('An authorized account is required; no Bot API fallback');
   // Renew leases independently while Telegram is responding; renewals never change a pause/stop signal.
   heartbeat=setInterval(()=>{void Promise.all([tasks.updateOne({_id:task._id,status:'running',lockedBy:workerId},{$set:{lockedUntil:new Date(clock()+60000)}}),db.collection('telegram_accounts').updateOne({_id:context.account._id,lease_owner:context.lease},{$set:{lease_until:new Date(clock()+60000)}}),...(job?[queue.updateOne({_id:job._id,leaseOwner:leaseToken,status:{$in:['claimed','sending']}},{$set:{leaseUntil:new Date(clock()+60000)}})]:[])]).catch(()=>{});},10000);
   await prepare(task,context);if(!await active(task))return;
   job=await queue.findOneAndUpdate({taskId:String(task._id),status:{$in:['queued','retry']},nextAttemptAt:{$lte:now()}},{$set:{status:'claimed',leaseOwner:leaseToken,leaseUntil:new Date(clock()+60000),updatedAt:now()},$inc:{attempts:1}},{sort:{sequence:1},returnDocument:'after'});
   if(!job){const next=await queue.find({taskId:String(task._id),status:{$in:['queued','retry']}}).sort({nextAttemptAt:1}).limit(1).toArray();if(next[0])await tasks.updateOne({_id:task._id,lockedBy:workerId,status:'running'},{$set:{nextAttemptAt:next[0].nextAttemptAt}});else await finish(task);return;}
   g=await settings();await validate(task,g);
   const target=await chatAccess(task,context,job.targetChatId),source=task.sourceChatId?await chatAccess(task,context,task.sourceChatId,true):task.messageType==='Custom message';
   if(!task.targetChatIds.includes(job.targetChatId)||job.accountId!==context.id)throw permission('Queue destination or account does not match saved task');
   if(!target||!source)throw permission('Source or target permissions are no longer authorized');
   const freshAccount=await db.collection('telegram_accounts').findOne({_id:context.account._id});
   const next=nextSendTime({now:clock(),taskDelay:task.delaySec,minDelay:g.delay,speed:g.speed,accountInterval:Math.max(minimumInterval,Number(freshAccount?.min_interval_ms??0)),groupDelay:Number(target.delay_sec??0),lastAttemptAt:new Date(freshAccount?.last_attempt_at??0).getTime(),floodUntil:new Date(freshAccount?.next_available_at??0).getTime()});
   if(next>clock()){await queue.updateOne({_id:job._id,leaseOwner:leaseToken},{$set:{status:'queued',nextAttemptAt:new Date(next)},$inc:{attempts:-1},$unset:{leaseOwner:'',leaseUntil:''}});await tasks.updateOne({_id:task._id,lockedBy:workerId,status:'running'},{$set:{nextAttemptAt:new Date(next)}});return;}
   const result=await send(db,context,task,job.targetChatId,job.sourceMessageId,{beforeSubmit:async()=>{
    if(!await active(task))throw Object.assign(permission('Task paused, stopped or worker is shutting down'),{interrupted:true});
    const current=await settings();await validate(task,current);
    const held=await db.collection('telegram_accounts').findOne({_id:context.account._id,lease_owner:context.lease,lease_until:{$gt:now()},enabled:true,forwarding_enabled:true});if(!held)throw permission('Account lease or access changed');
    if(!await db.collection('users').findOne({telegram_id:held.user_id,account_status:'active'}))throw permission('Account owner is no longer active');
    const marked=await queue.updateOne({_id:job._id,status:'claimed',leaseOwner:leaseToken,leaseUntil:{$gt:now()}},{$set:{status:'sending',submittedAt:now(),updatedAt:now()}});if(!marked.matchedCount)throw Object.assign(permission('Queue lease lost'),{interrupted:true});submitted=true;
    await db.collection('telegram_accounts').updateOne({_id:context.account._id,lease_owner:context.lease},{$set:{last_attempt_at:now()}});
   }});
   if(!result?.messageIds?.length){const e=new Error('Telegram did not return a message acknowledgement');throw e;}
   // Commit the acknowledgement and log together. If this fails, recovery treats the submission as uncertain.
   const session=db.client.startSession();try{await session.withTransaction(async()=>{const done=await queue.updateOne({_id:job._id,status:'sending',leaseOwner:leaseToken},{$set:{status:'sent',sentMessageIds:result.messageIds,sentAt:now(),updatedAt:now(),lastError:''},$unset:{leaseOwner:'',leaseUntil:''}},{session});if(!done.matchedCount)throw new Error('Acknowledgement lease lost');if(task.repeat&&task.messageType==='Custom message'){const round=Number(job.sourceMessageId??0)+1;const wait=Math.max(minimumInterval,Number(task.repeatEverySec??task.delaySec)*1000);await queue.updateOne({taskId:String(task._id),targetChatId:job.targetChatId,sourceMessageKey:`custom:${round}`},{$setOnInsert:{_id:new ObjectId(),taskId:String(task._id),ownerTelegramId:task.ownerTelegramId,accountId:context.id,sourceMessageId:round,sourceMessageKey:`custom:${round}`,targetChatId:job.targetChatId,sequence:round,status:'queued',attempts:0,nextAttemptAt:new Date(clock()+wait),createdAt:now(),updatedAt:now()}},{upsert:true,session});}await logs.insertOne({taskId:String(task._id),ownerTelegramId:task.ownerTelegramId,accountId:context.id,targetChatId:job.targetChatId,sourceMessageId:job.sourceMessageId,sourceChatId:task.sourceChatId??null,status:'sent',attempts:job.attempts??1,dedupe_key:`job:${job._id}:sent`,message:'Telegram acknowledged message',sentMessageIds:result.messageIds,createdAt:now()},{session});});}finally{await session.endSession();}
   acknowledgementSaved=true;
   const delay=Math.max(minimumInterval,task.delaySec*1000,g.delay*1000,1000/g.speed,result.interval??0,Number(target.delay_sec??0)*1000)+(task.randomDelay?Math.floor(Math.random()*5000):0);
   const nextAt=new Date(clock()+delay);await db.collection('telegram_accounts').updateOne({_id:context.account._id},{$set:{next_available_at:nextAt}});await tasks.updateOne({_id:task._id,lockedBy:workerId,status:'running'},{$set:{nextAttemptAt:nextAt,updatedAt:now()}});await finish(task);
  }catch(error){
   if(acknowledgementSaved){await tasks.updateOne({_id:task._id,lockedBy:workerId,status:'running'},{$set:{status:'queued',lastError:'Acknowledgement recorded; finalization will resume',nextAttemptAt:new Date(clock()+5000)}}).catch(()=>{});return;}
   if(error.interrupted&&!submitted&&job){const current=await tasks.findOne({_id:task._id});await queue.updateOne({_id:job._id,leaseOwner:leaseToken,status:'claimed'},{$set:{status:['stopped','cancelled'].includes(current?.status)?'cancelled':'queued',updatedAt:now()},$inc:{attempts:-1},$unset:{leaseOwner:'',leaseUntil:''}});return;}
   const g=await settings().catch(()=>defaultSettings);
   if(error.accountBusy){await tasks.updateOne({_id:task._id,lockedBy:workerId,status:'running'},{$set:{status:'queued',nextAttemptAt:new Date(clock()+5000)}});return;}
   const outcome=providerFailure(error,submitted,job?.attempts??((task.prepareAttempts??0)+1),g);
   if(context)await failAccount(db,context.account,error).catch(()=>{});
   if(job){await queue.updateOne({_id:job._id,leaseOwner:leaseToken,status:{$in:['claimed','sending']}},{$set:{status:outcome.status,retryable:outcome.retryable,lastError:outcome.message,updatedAt:now(),nextAttemptAt:new Date(clock()+(outcome.waitMs??0))},$unset:{leaseOwner:'',leaseUntil:''}});}
   // Step 16: per-attempt outcome log; best-effort and deduplicated so logging can never block or repeat forwarding.
   if(job)await logs.insertOne({taskId:String(task._id),ownerTelegramId:task.ownerTelegramId,accountId:context?.id??null,targetChatId:job.targetChatId,sourceMessageId:job.sourceMessageId??null,sourceChatId:task.sourceChatId??null,status:outcome.status,attempts:job.attempts??1,floodWait:/FLOOD/i.test(String(outcome.message??''))||!!outcome.waitMs,message:String(outcome.message??'').slice(0,300),dedupe_key:`job:${job._id}:${job.attempts??1}:${outcome.status}`,createdAt:now()}).catch(()=>{});
   if(job&&context&&outcome.status==='failed')await db.collection('telegram_accounts').updateOne({_id:context.account._id},{$inc:{failed:1}});
   if(outcome.waitMs&&context)await db.collection('telegram_accounts').updateOne({_id:context.account._id},{$set:{next_available_at:new Date(clock()+outcome.waitMs)}});
   const pause=(!job&&outcome.status!=='retry')||outcome.pause;
   await tasks.updateOne({_id:task._id,lockedBy:workerId,status:'running'},{$set:{...(pause?{status:'paused'}:{status:'queued'}),lastError:outcome.message,updatedAt:now(),nextAttemptAt:new Date(clock()+(outcome.waitMs??5000))},...(!job?{$inc:{prepareAttempts:1}}:{})});
   await log(task,outcome.message,{level:'error',...(job?{targetChatId:job.targetChatId}:{}),...(context?{accountId:context.id}:{})});
  }finally{if(heartbeat)clearInterval(heartbeat);await context?.close();await tasks.updateOne({_id:task._id,lockedBy:workerId},{$unset:{lockedBy:'',lockedUntil:''}});}
 }
 return {recover,claimTask,process,async tick(){await recover();const task=await claimTask();if(task)await process(task);return Boolean(task);}};
}
