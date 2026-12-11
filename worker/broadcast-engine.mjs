// Persistent Bot API broadcast queue. The provider has no idempotent-send API: unknown submissions are never resent.
import { ObjectId, GridFSBucket } from 'mongodb';
import { botEligible, recoverRecipient, deliveryOutcome, BROADCAST_INTERVAL_MS, nextOccurrence, broadcastAudienceFilter } from './broadcast-core.mjs';
export function broadcastEngine(db,{workerId,send,ownerId,clock=()=>Date.now(),stopping=()=>false,beforeSubmit=async()=>{}}){
 const col=db.collection('broadcasts'),queue=db.collection('broadcast_recipients');
 const date=()=>new Date(clock()),lease=()=>new Date(clock()+60000);
 const log=async(b,event,extra={})=>db.collection('broadcast_logs').insertOne({broadcast_id:String(b._id),owner_id:b.owner_id,event,...extra,created_at:date()});
 async function tx(fn){const session=db.client.startSession();try{return await session.withTransaction(()=>fn(session));}finally{await session.endSession();}}
 async function heartbeat(status='running'){await db.collection('worker_health').updateOne({_id:`${workerId}:broadcast`},{$set:{kind:'broadcast',status,lastSeenAt:date()}},{upsert:true});}
 async function recover(){
  const expired=await queue.find({status:{$in:['claimed','sending']},lease_until:{$lt:date()}}).limit(100).toArray();
  for(const j of expired)await tx(async session=>{
   const state=recoverRecipient(j.status);
   const r=await queue.updateOne({_id:j._id,status:j.status,lease_until:{$lt:date()}},{$set:{status:state,error:state==='unknown'?'Worker interrupted after submission; delivery uncertain':'',updated_at:date()},$unset:{lease_owner:'',lease_until:''}},{session});
   if(r.matchedCount&&state==='unknown'){await col.updateOne({_id:new ObjectId(j.broadcast_id),status:{$ne:'Cancelled'}},{$set:{status:'Paused',updated_at:date()},$inc:{revision:1}},{session});await db.collection('broadcast_logs').insertOne({broadcast_id:j.broadcast_id,owner_id:j.owner_id??ownerId,event:'uncertain_recovery',user_id:j.user_id,created_at:date()},{session});}
  });
 }
 async function claim(){if(stopping())return null;return col.findOneAndUpdate({schema_version:1,owner_id:ownerId,status:{$in:['Queued','Scheduled','Running']},next_attempt_at:{$lte:date()},$or:[{locked_until:{$lt:date()}},{locked_until:null}]},{$set:{status:'Running',lock_owner:workerId,locked_until:lease(),updated_at:date()},$inc:{revision:1}},{sort:{next_attempt_at:1},returnDocument:'after'});}
 async function release(b){await col.updateOne({_id:b._id,lock_owner:workerId},{$unset:{lock_owner:'',locked_until:''}});}
 async function prepare(b){
  await tx(async session=>{
   const fresh=await col.findOne({_id:b._id,lock_owner:workerId,status:'Running'},{session});if(!fresh||stopping())return;
   const filter={$and:[fresh.audience_filter??{telegram_id:{$in:[]}}, {telegram_id:{$gt:fresh.preparing_cursor??0},registration_date:{$lte:fresh.recipient_snapshot_at}}]};
   const users=await db.collection('users').find(filter,{session}).sort({telegram_id:1}).limit(500).toArray();
   if(users.length)await queue.bulkWrite(users.map(u=>({updateOne:{filter:{broadcast_id:String(b._id),user_id:u.telegram_id},update:{$setOnInsert:{broadcast_id:String(b._id),owner_id:b.owner_id,user_id:u.telegram_id,username:u.username?`@${u.username}`:String(u.telegram_id),title:b.title,status:'pending',attempts:0,retryable:false,next_attempt_at:date(),created_at:date(),updated_at:date()}},upsert:true}})),{ordered:true,session});
   const patch={locked_until:lease(),updated_at:date()};
   if(users.length)patch.preparing_cursor=users.at(-1).telegram_id;
   if(users.length<500){patch.prepared=true;patch.recipient_count=await queue.countDocuments({broadcast_id:String(b._id)},{session});}
   const r=await col.updateOne({_id:b._id,lock_owner:workerId,status:'Running',revision:fresh.revision},{$set:patch,$inc:{revision:1}},{session});if(!r.matchedCount)throw new Error('Broadcast changed during preparation');
  });
 }
 async function reserve(){
  const runtime=db.collection('broadcast_runtime');try{await runtime.updateOne({key:'bot-rate'},{$setOnInsert:{next_at:new Date(0)}},{upsert:true});}catch(e){if(e?.code!==11000)throw e;}
  return runtime.findOneAndUpdate({key:'bot-rate',next_at:{$lte:date()}},{$set:{next_at:new Date(clock()+BROADCAST_INTERVAL_MS)}},{returnDocument:'after'});
 }
 async function waitUntil(ms){await db.collection('broadcast_runtime').updateOne({key:'bot-rate'},{$max:{next_at:new Date(clock()+ms)}},{upsert:true});}
 async function content(b){
  const media=b.media_reference;if(!media)return null;
  const f=await db.collection('broadcast_media.files').findOne({_id:new ObjectId(media.id),'metadata.owner_id':b.owner_id});if(!f)throw new Error('Persisted attachment is missing');
  if(f.metadata?.telegram_file_id)return{...media,fileId:f.metadata.telegram_file_id};
  const parts=[];for await(const part of new GridFSBucket(db,{bucketName:'broadcast_media'}).openDownloadStream(new ObjectId(media.id)))parts.push(part);
  return{...media,blob:new Blob(parts,{type:media.mime})};
 }
 async function finish(b){
  const pending=await queue.countDocuments({broadcast_id:String(b._id),status:{$in:['pending','retry','claimed','sending']}});if(pending)return;
  const unknown=await queue.countDocuments({broadcast_id:String(b._id),status:'unknown'});
  await tx(async session=>{
   const fresh=await col.findOne({_id:b._id,status:'Running',lock_owner:workerId},{session});if(!fresh)return;
   await col.updateOne({_id:b._id,status:'Running',lock_owner:workerId},{$set:{status:unknown?'Paused':'Completed',completed_at:unknown?null:date(),updated_at:date()},$inc:{revision:1}},{session});
   if(!unknown&&fresh.repeat!=='None'&&!fresh.repeat_stopped){
    const root= fresh.root_id??String(fresh._id);const parent=await col.findOne({_id:new ObjectId(root)},{session});
    if(parent&&!parent.repeat_stopped){const runAt=new Date(nextOccurrence(fresh.scheduled_at.toISOString(),fresh.timezone,fresh.repeat,clock()));const childId=new ObjectId();const key=`repeat:${root}:${runAt.toISOString()}`;
     await col.updateOne({owner_id:ownerId,idempotency_key:key},{$setOnInsert:{...fresh,_id:childId,idempotency_key:key,root_id:root,scheduled_at:runAt,next_attempt_at:runAt,status:'Scheduled',prepared:false,preparing_cursor:0,recipient_count:0,recipient_snapshot_at:date(),audience_filter:broadcastAudienceFilter({audience:fresh.target_audience,selectedIds:fresh.selected_user_ids??[]},date()),created_at:date(),updated_at:date(),delivered_count:0,failed_count:0,started_at:null,completed_at:null,lock_owner:null,locked_until:null,revision:1}},{upsert:true,session});
    }
   }
  });
 }
 async function process(b){
  try{
   if(stopping())return;
   if(!b.prepared){await prepare(b);return;}
   const j=await queue.findOneAndUpdate({broadcast_id:String(b._id),status:{$in:['pending','retry']},next_attempt_at:{$lte:date()}},{$set:{status:'claimed',lease_owner:workerId,lease_until:lease(),updated_at:date()}},{sort:{user_id:1},returnDocument:'after'});
   if(!j){await col.updateOne({_id:b._id},{$max:{next_attempt_at:new Date(clock()+1000)}});await finish(b);return;}
   await col.updateOne({_id:b._id},{$max:{next_attempt_at:new Date(clock()+1000)}});
   const user=await db.collection('users').findOne({telegram_id:j.user_id});
   if(!botEligible(user)){await queue.updateOne({_id:j._id,status:'claimed',lease_owner:workerId},{$set:{status:'skipped',error:'Contact is no longer eligible',updated_at:date()},$unset:{lease_owner:'',lease_until:''}});await log(b,'recipient_skipped',{user_id:j.user_id});return;}
   let media;try{media=await content(b);}catch{await queue.updateOne({_id:j._id,status:'claimed'},{$set:{status:'failed',retryable:false,error:'Stored attachment unavailable',updated_at:date()},$unset:{lease_owner:'',lease_until:''}});await col.updateOne({_id:b._id,status:'Running'},{$set:{status:'Paused'},$inc:{revision:1}});return;}
   await beforeSubmit();
   if(stopping()||!await reserve()){await queue.updateOne({_id:j._id,status:'claimed',lease_owner:workerId},{$set:{status:'pending'},$unset:{lease_owner:'',lease_until:''}});return;}
   const permitted=await tx(async session=>{
    const fresh=await col.findOne({_id:b._id,status:'Running',owner_id:ownerId,lock_owner:workerId},{session});
    const current=await db.collection('users').findOne({telegram_id:j.user_id},{session});
    if(!fresh||stopping()||!botEligible(current))return false;
    // Serialize control operations with the exact point of submission.
    const r=await col.updateOne({_id:b._id,status:'Running',revision:fresh.revision,lock_owner:workerId},{$set:{locked_until:lease(),started_at:fresh.started_at??date()},$inc:{revision:1}},{session});if(!r.matchedCount)return false;
    const q=await queue.updateOne({_id:j._id,status:'claimed',lease_owner:workerId},{$set:{status:'sending',submitted_at:date(),lease_until:lease()},$inc:{attempts:1}},{session});return q.matchedCount===1;
   });
   if(!permitted){const fresh=await col.findOne({_id:b._id});await queue.updateOne({_id:j._id,status:'claimed',lease_owner:workerId},{$set:{status:fresh?.status==='Cancelled'?'cancelled':'pending'},$unset:{lease_owner:'',lease_until:''}});return;}
   let response;try{response=await send(b,j.user_id,media);}catch{response=null;}
   const outcome=deliveryOutcome(response,(j.attempts??0)+1);
   if(outcome.waitMs)await waitUntil(outcome.waitMs);
   await tx(async session=>{
    const state=await col.findOne({_id:b._id},{session});
    const patch={status:state?.status==='Cancelled'&&outcome.status==='retry'?'cancelled':outcome.status,retryable:outcome.retryable,error:outcome.error,updated_at:date(),next_attempt_at:new Date(clock()+outcome.waitMs)};
    if(outcome.status==='sent'){patch.telegram_message_id=response.result.message_id;patch.sent_at=date();}
    const r=await queue.updateOne({_id:j._id,status:'sending',lease_owner:workerId},{$set:patch,$unset:{lease_owner:'',lease_until:''}},{session});
    if(!r.matchedCount)return;
    if(outcome.status==='sent'||outcome.status==='failed')await col.updateOne({_id:b._id},{$inc:{[outcome.status==='sent'?'delivered_count':'failed_count']:1}},{session});
    await db.collection('broadcast_logs').insertOne({broadcast_id:String(b._id),user_id:j.user_id,event:patch.status,telegram_message_id:patch.telegram_message_id??null,error:outcome.error,created_at:date()},{session});
    if(outcome.status==='unknown'||[401,404].includes(response?.error_code))await col.updateOne({_id:b._id,status:{$ne:'Cancelled'}},{$set:{status:'Paused'},$inc:{revision:1}},{session});
    if(outcome.waitMs)await col.updateOne({_id:b._id},{$max:{next_attempt_at:new Date(clock()+outcome.waitMs)}},{session});
    if(response?.error_code===403)await db.collection('users').updateOne({telegram_id:j.user_id},{$set:{botBlocked:true,botContactAllowed:false,bot_contact_error:'Bot blocked or contact unavailable',bot_contact_error_at:date()}},{session});
   });
   if(outcome.status==='sent'&&b.media_reference){const r=response.result;const fileId=r.document?.file_id??r.video?.file_id??r.photo?.at(-1)?.file_id;if(fileId)await db.collection('broadcast_media.files').updateOne({_id:new ObjectId(b.media_reference.id)},{$set:{'metadata.telegram_file_id':fileId}});}
   await finish(b);
  }finally{await release(b);}
 }
 async function tick(){await heartbeat(stopping()?'stopping':'running');if(stopping())return;await recover();const b=await claim();if(b)await process(b);}
 return{tick,recover,claim,process,heartbeat};
}
export function telegramBroadcastSender(token,fetcher=fetch){return async(b,chatId,media)=>{
 const method=b.message_type==='Text'?'sendMessage':b.message_type==='Photo'?'sendPhoto':b.message_type==='Video'?'sendVideo':'sendDocument';
 const mediaKey=method==='sendPhoto'?'photo':method==='sendVideo'?'video':'document';
 const body={chat_id:chatId,disable_notification:!!b.silent,protect_content:false,...(b.format!=='Plain'?{parse_mode:b.format}:{}),...(b.buttons?.length?{reply_markup:{inline_keyboard:b.buttons.map(button=>[button])}}:{}),...(method==='sendMessage'?{text:b.message_content}:{caption:b.message_content})};
 let payload,headers;
 if(media?.blob){payload=new FormData();for(const[k,v]of Object.entries(body))payload.append(k,typeof v==='object'?JSON.stringify(v):String(v));payload.append(mediaKey,media.blob,media.name);}
 else{payload=JSON.stringify({...body,...(media?.fileId?{[mediaKey]:media.fileId}:{})});headers={'content-type':'application/json'};}
 const res=await fetcher(`https://api.telegram.org/bot${token}/${method}`,{method:'POST',...(headers?{headers}:{}),body:payload,signal:AbortSignal.timeout(20000)});
 return await res.json();
};}
