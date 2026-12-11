import { GridFSBucket, ObjectId, type Db, type Document, type ClientSession } from 'mongodb';
import { z } from 'zod';
import { HttpError } from './http.server';
import { oid } from './crud.server';
import { audienceFilter, controlState, draftSchema, eligibleFilter, inlineButtonSchema, validateBroadcast, type BroadcastInput, type Broadcast } from './broadcasts';
const actorCheck=(id:number)=>{if(String(id)!==process.env['OWNER_TELEGRAM_ID'])throw new HttpError(403,'Owner only');};
const querySchema=z.object({q:z.string().max(100).default(''),status:z.string().max(30).default('All'),from:z.string().max(40).default(''),to:z.string().max(40).default(''),page:z.coerce.number().int().min(1).max(100000).default(1),limit:z.coerce.number().int().min(1).max(100).default(50)});
function validInput(input:BroadcastInput,mode:'Draft'|'Queue'){try{return validateBroadcast(input,mode);}catch(e){throw new HttpError(400,e instanceof Error?e.message:'Invalid broadcast');}}
const escape=(s:string)=>s.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
function dateRange(from:string,to:string){const r:Record<string,Date>={};if(from){if(!Number.isFinite(Date.parse(from)))throw new HttpError(400,'Invalid start date');r['$gte']=new Date(from);}if(to){if(!Number.isFinite(Date.parse(to)))throw new HttpError(400,'Invalid end date');r['$lt']=new Date(Date.parse(to)+86400000);}return Object.keys(r).length?r:null;}
const iso=(d:unknown)=>d instanceof Date?d.toISOString():null;
function publicBroadcast(d:Document):Broadcast{
 const counts=d['counts']??{};
 const sent=Number(counts.sent??0),failed=Number(counts.failed??0),unknown=Number(counts.unknown??0),skipped=Number(counts.skipped??0)+Number(counts.cancelled??0);
 return {id:String(d['_id']),title:d['title'],audience:d['target_audience'],selectedIds:d['selected_user_ids']??[],type:d['message_type'],message:d['message_content'],attachment:d['media_reference']??null,buttons:d['buttons']??[],scheduled:d['scheduled']??false,scheduleAt:iso(d['scheduled_at'])??'',timezone:d['timezone']??'UTC',repeat:d['repeat']??'None',silent:!!d['silent'],format:d['format']??'Plain',status:d['status'],recipientCount:d['recipient_count']??0,delivered:sent,failed,pending:d['status']==='Cancelled'?0:Math.max(0,(d['recipient_count']??0)-sent-failed-unknown-skipped),unknown,skipped,createdAt:iso(d['created_at'])??'',startTime:iso(d['started_at']),completionTime:iso(d['completed_at']),deliveries:[],repeatStopped:!!d['repeat_stopped']};
}
async function hydrateCounts(db:Db,docs:Document[]){
 if(!docs.length)return[];
 const rows=await db.collection('broadcast_recipients').aggregate([{$match:{broadcast_id:{$in:docs.map(d=>String(d['_id']))}}},{$group:{_id:{id:'$broadcast_id',status:'$status'},count:{$sum:1}}}]).toArray();
 return docs.map(d=>{const counts:Record<string,number>={};for(const r of rows)if(r['_id'].id===String(d['_id']))counts[r['_id'].status]=r['count'];return publicBroadcast({...d,counts});});
}
async function transaction<T>(db:Db,fn:(session:ClientSession)=>Promise<T>){const s=db.client.startSession();try{return await s.withTransaction(()=>fn(s));}finally{await s.endSession();}}
async function audit(db:Db,owner:number,id:string,action:string,session?:ClientSession){const entry={telegramId:owner,action:`broadcast_${action}`,meta:{broadcastId:id},createdAt:new Date()};await db.collection('activity_logs').insertOne(entry,session?{session}:{});await db.collection('broadcast_logs').insertOne({broadcast_id:id,owner_id:owner,event:action,created_at:new Date()},session?{session}:{});}
export async function overview(db:Db,actor:number,input:unknown){
 actorCheck(actor);const q=querySchema.parse(input);const filter:Document={schema_version:1};if(q.status!=='All')filter['status']=q.status;if(q.q)filter['$or']=[{title:new RegExp(escape(q.q),'i')},{message_content:new RegExp(escape(q.q),'i')},...(/^[a-f0-9]{24}$/.test(q.q)?[{_id:oid(q.q)}]:[])];const range=dateRange(q.from,q.to);if(range)filter['created_at']=range;
 const [docs,total,templates,registered,eligible,active,inactive,totalBroadcasts,deliveryCounts,health]=await Promise.all([
 db.collection('broadcasts').find(filter).sort({created_at:-1}).skip((q.page-1)*q.limit).limit(q.limit).toArray(),db.collection('broadcasts').countDocuments(filter),
 db.collection('message_templates').find({kind:'broadcast'}).sort({updated_at:-1}).limit(100).toArray(),db.collection('users').countDocuments({}),db.collection('users').countDocuments(eligibleFilter()),
 db.collection('users').countDocuments({account_status:'active',last_active:{$gte:new Date(Date.now()-7*86400000)}}),db.collection('users').countDocuments({account_status:{$ne:'banned'},$or:[{account_status:'inactive'},{last_active:{$lt:new Date(Date.now()-7*86400000)}},{last_active:null}]}),
 db.collection('broadcasts').countDocuments({schema_version:1}),db.collection('broadcast_recipients').aggregate([{$group:{_id:'$status',count:{$sum:1}}}]).toArray(),db.collection('worker_health').findOne({kind:'broadcast'},{sort:{lastSeenAt:-1}})]);
 const counts:Record<string,number>={};for(const d of deliveryCounts)counts[String(d['_id'])]=d['count'];
 return {broadcasts:await hydrateCounts(db,docs),templates:templates.map(t=>({id:String(t['_id']),name:t['name'],message:t['message_content'],buttons:t['buttons'],format:t['format']})),total,page:q.page,pages:Math.ceil(total/q.limit),stats:{registered,eligible,active,inactive,totalBroadcasts,delivered:counts['sent']??0,failed:counts['failed']??0,pending:(counts['pending']??0)+(counts['retry']??0)+(counts['claimed']??0)+(counts['sending']??0),unknown:counts['unknown']??0},worker:health?{status:health['status'],lastSeenAt:iso(health['lastSeenAt'])}:null};
}
export async function previewAudience(db:Db,actor:number,input:unknown){
 actorCheck(actor);const q=z.object({audience:draftSchema.shape.audience,selectedIds:draftSchema.shape.selectedIds,q:z.string().max(100).default(''),page:z.coerce.number().int().min(1).default(1)}).strict().parse(input);
 const filter:Document=audienceFilter(q);if(q.q)filter['$or']=[{username:new RegExp(escape(q.q),'i')},{first_name:new RegExp(escape(q.q),'i')},...(/^\d+$/.test(q.q)?[{telegram_id:Number(q.q)}]:[])];
 const [users,total]=await Promise.all([db.collection('users').find(filter,{projection:{telegram_id:1,first_name:1,last_name:1,username:1,subscription_id:1}}).sort({telegram_id:1}).skip((q.page-1)*100).limit(100).toArray(),db.collection('users').countDocuments(filter)]);
 return{total,page:q.page,pages:Math.ceil(total/100),users:users.map(u=>({id:String(u['telegram_id']),name:[u['first_name'],u['last_name']].filter(Boolean).join(' ')||String(u['telegram_id']),username:u['username']?`@${u['username']}`:String(u['telegram_id']),plan:u['subscription_id']??'free',eligible:true}))};
}
async function mediaCheck(db:Db,actor:number,data:BroadcastInput){
 if(!data.attachment)return;
 const f=await db.collection('broadcast_media.files').findOne({_id:oid(data.attachment.id),'metadata.owner_id':actor});
 if(!f||f['length']!==data.attachment.size||f['metadata']?.mime!==data.attachment.mime||f['filename']!==data.attachment.name)throw new HttpError(400,'Uploaded media reference is invalid');
}
function fields(data:BroadcastInput){return{title:data.title,target_audience:data.audience,selected_user_ids:[...new Set(data.selectedIds)],message_type:data.type,message_content:data.message,media_reference:data.attachment,buttons:data.buttons,scheduled:data.scheduled,scheduled_at:data.scheduled&&data.scheduleAt?new Date(data.scheduleAt):null,timezone:data.timezone,repeat:data.repeat,silent:data.silent,format:data.format};}
export async function saveBroadcast(db:Db,actor:number,input:unknown,id?:string){
 actorCheck(actor);const b=z.object({draft:draftSchema,mode:z.enum(['Draft','Queue']),idempotencyKey:z.string().min(8).max(100)}).strict().parse(input);const data=validInput(b.draft,b.mode);await mediaCheck(db,actor,data);
 return transaction(db,async session=>{
 const col=db.collection('broadcasts');const now=new Date();let doc:Document|null=null;
 if(!id){doc=await col.findOne({owner_id:actor,idempotency_key:b.idempotencyKey},{session});if(doc)return(await hydrateCounts(db,[doc]))[0];}
 else{doc=await col.findOne({_id:oid(id),schema_version:1},{session});if(!doc)throw new HttpError(404,'Broadcast not found');if(!['Draft','Scheduled'].includes(doc['status'])||doc['prepared']||doc['preparing_cursor'])throw new HttpError(409,'Only unprepared drafts or schedules can be edited');}
 const state=b.mode==='Draft'?'Draft':data.scheduled?'Scheduled':'Queued';const filter=audienceFilter(data,now);const count=b.mode==='Queue'?await db.collection('users').countDocuments(filter,{session}):0;
 if(b.mode==='Queue'&&!count)throw new HttpError(409,'No eligible bot contacts in this audience');
 const patch={...fields(data),status:state,audience_filter:filter,recipient_snapshot_at:now,recipient_count:count,prepared:false,preparing_cursor:0,repeat_stopped:false,delivered_count:0,failed_count:0,next_attempt_at:data.scheduled&&data.scheduleAt?new Date(data.scheduleAt):now,updated_at:now};
 const recordId=doc?doc['_id']:new ObjectId();
 if(doc){const r=await col.updateOne({_id:doc['_id'],status:doc['status'],revision:doc['revision']},{$set:patch,$inc:{revision:1}},{session});if(!r.matchedCount)throw new HttpError(409,'Broadcast changed; refresh');}
 else await col.insertOne({_id:recordId,schema_version:1,owner_id:actor,idempotency_key:b.idempotencyKey,revision:1,created_at:now,...patch},{session});
 await audit(db,actor,String(recordId),id?'edit':'create',session);
 return publicBroadcast({_id:recordId,created_at:doc?.['created_at']??now,...patch});
 });
}
export async function controlBroadcast(db:Db,actor:number,id:string,input:unknown){
 actorCheck(actor);const {action}=z.object({action:z.enum(['start','pause','resume','cancel','retry','stop-repeat'])}).strict().parse(input);
 return transaction(db,async session=>{
 const col=db.collection('broadcasts');const doc=await col.findOne({_id:oid(id),schema_version:1},{session});if(!doc)throw new HttpError(404,'Broadcast not found');
 if(action==='stop-repeat'){const root=doc['root_id']??id;await col.updateOne({_id:oid(root)},{$set:{repeat_stopped:true,updated_at:new Date()},$inc:{revision:1}},{session});await col.updateOne({_id:doc['_id']},{$set:{repeat_stopped:true,updated_at:new Date()},$inc:{revision:1}},{session});await col.updateMany({root_id:root,status:{$in:['Queued','Scheduled','Paused']}},{$set:{status:'Cancelled',repeat_stopped:true}},{session});await audit(db,actor,id,action,session);return{status:doc['status']};}
 let state:string;try{state=controlState(doc['status'],action);}catch(e){throw new HttpError(409,e instanceof Error?e.message:'Invalid action');}
 const now=new Date();const patch:Document={status:state,updated_at:now};
 if(action==='resume'||action==='retry'){
  if(await db.collection('broadcast_recipients').countDocuments({broadcast_id:id,status:{$in:['unknown','sending']}},{session}))throw new HttpError(409,'Uncertain or in-flight messages must be inspected; automatic resend is unsafe');
  if(doc['next_attempt_at'] instanceof Date&&doc['next_attempt_at']>now)patch['next_attempt_at']=doc['next_attempt_at'];
 }
 if(action==='start'){
  const row=publicBroadcast(doc);const data:BroadcastInput={title:row.title,audience:row.audience,selectedIds:row.selectedIds,type:row.type,message:row.message,attachment:doc['media_reference']??null,buttons:row.buttons,scheduled:row.scheduled,scheduleAt:row.scheduleAt,timezone:row.timezone,repeat:row.repeat,silent:row.silent,format:row.format};validInput(data,'Queue');await mediaCheck(db,actor,data);
  const filter=audienceFilter(data,now),count=await db.collection('users').countDocuments(filter,{session});if(!count)throw new HttpError(409,'No eligible recipients');
  Object.assign(patch,{status:data.scheduled?'Scheduled':'Queued',audience_filter:filter,recipient_snapshot_at:now,recipient_count:count,prepared:false,preparing_cursor:0,next_attempt_at:data.scheduled?new Date(data.scheduleAt):now});
 }
 if(action==='retry'){const r=await db.collection('broadcast_recipients').updateMany({broadcast_id:id,status:'failed',retryable:true,attempts:{$lt:4}},{$set:{status:'pending',updated_at:now}},{session});if(!r.matchedCount)throw new HttpError(409,'No safely retryable failures remain');patch['completed_at']=null;patch['failed_count']=await db.collection('broadcast_recipients').countDocuments({broadcast_id:id,status:'failed'},{session});}
 if(action==='cancel'){patch['repeat_stopped']=true;if(doc['root_id'])await col.updateOne({_id:oid(doc['root_id'])},{$set:{repeat_stopped:true},$inc:{revision:1}},{session});await db.collection('broadcast_recipients').updateMany({broadcast_id:id,status:{$in:['pending','retry','claimed']}},{$set:{status:'cancelled',updated_at:now}},{session});}
 const r=await col.updateOne({_id:doc['_id'],status:doc['status'],revision:doc['revision']},{$set:patch,$inc:{revision:1}},{session});if(!r.matchedCount)throw new HttpError(409,'Broadcast changed; refresh');await audit(db,actor,id,action,session);return{status:patch['status']};
 });
}
export async function deleteBroadcast(db:Db,actor:number,id:string){
 actorCheck(actor);return transaction(db,async session=>{const doc=await db.collection('broadcasts').findOne({_id:oid(id),schema_version:1},{session});if(!doc)throw new HttpError(404,'Broadcast not found');if(!['Draft','Cancelled'].includes(doc['status']))throw new HttpError(409,'Cancel before deleting');if(await db.collection('broadcast_recipients').countDocuments({broadcast_id:id,status:{$in:['sending','unknown','sent']}},{session}))throw new HttpError(409,'Delivery records must be retained; this broadcast cannot be deleted');await db.collection('broadcasts').deleteOne({_id:doc['_id'],status:doc['status'],revision:doc['revision']},{session});await db.collection('broadcast_recipients').deleteMany({broadcast_id:id},{session});await audit(db,actor,id,'delete',session);return{deleted:true};});
}
export async function getBroadcast(db:Db,actor:number,id:string){actorCheck(actor);const d=await db.collection('broadcasts').findOne({_id:oid(id),schema_version:1});if(!d)throw new HttpError(404,'Broadcast not found');return(await hydrateCounts(db,[d]))[0];}
export async function reports(db:Db,actor:number,input:unknown,all=false){
 actorCheck(actor);const q=querySchema.extend({id:z.string().regex(/^[a-f0-9]{24}$/).optional()}).parse(input);const filter:Document={};if(q.id)filter['broadcast_id']=q.id;if(q.status!=='All')filter['status']=q.status==='Delivered'?'sent':q.status==='Pending'?{$in:['pending','retry','claimed','sending']}:q.status.toLowerCase();if(q.q)filter['$or']=[{username:new RegExp(escape(q.q),'i')},{title:new RegExp(escape(q.q),'i')},...(/^\d+$/.test(q.q)?[{user_id:Number(q.q)}]:[])];const range=dateRange(q.from,q.to);if(range)filter['created_at']=range;
 const cursor=db.collection('broadcast_recipients').find(filter).sort({created_at:-1});if(!all)cursor.skip((q.page-1)*q.limit).limit(q.limit);else cursor.limit(100001);
 const [rows,total]=await Promise.all([cursor.toArray(),db.collection('broadcast_recipients').countDocuments(filter)]);if(all&&total>100000)throw new HttpError(413,'Narrow your filters to export at most 100,000 rows');
 return{total,page:q.page,pages:Math.ceil(total/q.limit),rows:rows.map(d=>({broadcastId:d['broadcast_id'],title:d['title'],userId:String(d['user_id']),username:d['username']||String(d['user_id']),status:d['status']==='sent'?'Delivered':d['status']==='failed'?'Failed':['pending','retry','claimed','sending'].includes(d['status'])?'Pending':d['status'],error:d['error']??'',attempts:d['attempts']??0,sentAt:iso(d['sent_at']),messageId:d['telegram_message_id']??null,createdAt:iso(d['created_at'])??''}))};
}
export async function saveTemplate(db:Db,actor:number,input:unknown,id?:string){actorCheck(actor);const data=z.object({name:z.string().trim().min(1).max(100),message:z.string().min(1).max(4096),buttons:z.array(inlineButtonSchema).max(5),format:draftSchema.shape.format}).strict().parse(input);const patch={kind:'broadcast',name:data.name,message_content:data.message,buttons:data.buttons,format:data.format,owner_id:actor,updated_at:new Date()};if(id){const r=await db.collection('message_templates').updateOne({_id:oid(id),kind:'broadcast'},{$set:patch});if(!r.matchedCount)throw new HttpError(404,'Template not found');}else{const r=await db.collection('message_templates').insertOne({...patch,created_at:new Date()});id=String(r.insertedId);}await audit(db,actor,id,'template_save');return{id};}
export async function deleteTemplate(db:Db,actor:number,id:string){actorCheck(actor);const r=await db.collection('message_templates').deleteOne({_id:oid(id),kind:'broadcast'});if(!r.deletedCount)throw new HttpError(404,'Template not found');await audit(db,actor,id,'template_delete');return{deleted:true};}
export async function uploadMedia(db:Db,actor:number,request:Request){
 actorCheck(actor);const length=Number(request.headers.get('content-length')??0);if(length>21*1024*1024)throw new HttpError(413,'Maximum attachment size is 20 MB');
 const form=await request.formData();const file=form.get('file');if(!(file instanceof File)||!file.size||file.size>20*1024*1024)throw new HttpError(400,'Choose a non-empty file no larger than 20 MB');
 const mime=file.type||'application/octet-stream';const bytes=new Uint8Array(await file.arrayBuffer());
 if(mime.startsWith('image/')&&!((mime==='image/jpeg'&&bytes[0]===255&&bytes[1]===216)||(mime==='image/png'&&bytes[0]===137&&bytes[1]===80&&bytes[2]===78&&bytes[3]===71)||(mime==='image/webp'&&String.fromCharCode(...bytes.slice(0,4))==='RIFF'&&String.fromCharCode(...bytes.slice(8,12))==='WEBP')))throw new HttpError(400,'Invalid raster image');
 if(mime==='video/mp4'&&String.fromCharCode(...bytes.slice(4,8))!=='ftyp')throw new HttpError(400,'Invalid MP4 video');
 const name=file.name.replace(/[\x00-\x1f/\\]/g,'_').slice(0,255)||'attachment';const bucket=new GridFSBucket(db,{bucketName:'broadcast_media'});const stream=bucket.openUploadStream(name,{metadata:{owner_id:actor,mime}});
 try{await new Promise<void>((resolve,reject)=>{stream.on('finish',resolve);stream.on('error',reject);stream.end(bytes);});}catch{await stream.abort().catch(()=>{});throw new HttpError(503,'Media upload failed');}
 await audit(db,actor,String(stream.id),'media_upload');return{id:String(stream.id),name,size:file.size,mime};
}
export async function mediaResponse(db:Db,actor:number,id:string){actorCheck(actor);const f=await db.collection('broadcast_media.files').findOne({_id:oid(id),'metadata.owner_id':actor});if(!f)throw new HttpError(404,'Media not found');const bucket=new GridFSBucket(db,{bucketName:'broadcast_media'});const parts:Uint8Array[]=[];for await(const part of bucket.openDownloadStream(oid(id)))parts.push(new Uint8Array(part));const blob=new Blob(parts as BlobPart[],{type:f['metadata']?.mime??'application/octet-stream'});return new Response(blob,{headers:{'content-type':blob.type,'cache-control':'no-store','content-disposition':'attachment','x-content-type-options':'nosniff'}});}
