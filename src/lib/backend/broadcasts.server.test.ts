import { describe,it,expect,vi,beforeEach } from 'vitest';
import { ObjectId,type Db } from 'mongodb';
import { Query,Aggregator } from 'mingo';
import { blankBroadcast } from './broadcasts';
import { controlBroadcast,deleteBroadcast,getBroadcast,saveBroadcast,previewAudience,reports,saveTemplate,deleteTemplate } from './broadcasts.server';
import { writableCollection } from './crud.server';
import { indexSpecs } from './mongo.server';
const owner=1000000001,id='a'.repeat(24),now=new Date();
function fixture(){
 const rows:Record<string,Record<string,any>[]>={users:[{_id:new ObjectId(),telegram_id:123,username:'recipient',botContactAllowed:true,bot_contact_verified_at:now,registration_date:now,account_status:'active'}],broadcasts:[],broadcast_recipients:[],broadcast_logs:[],activity_logs:[],message_templates:[]};
 const calls:{collection:string;op:string;args:any[]}[]=[];
 const match=(d:any,f:any)=>new Query(f).test(d);
 const apply=(d:any,u:any)=>{Object.assign(d,u.$set??{});for(const[k,v]of Object.entries(u.$inc??{}))d[k]=(d[k]??0)+Number(v);for(const k of Object.keys(u.$unset??{}))delete d[k];};
 const db={client:{startSession:()=>({withTransaction:async(fn:()=>Promise<unknown>)=>fn(),endSession:vi.fn()})},collection(name:string){const data=rows[name]??(rows[name]=[]);const track=(op:string,args:any[])=>calls.push({collection:name,op,args});return{
 findOne:async(f:any={})=>data.find(d=>match(d,f))??null,
 find(f:any={}){let found=data.filter(d=>match(d,f));const c={sort:()=>c,skip(n:number){found=found.slice(n);return c;},limit(n:number){found=found.slice(0,n);return c;},toArray:async()=>found};return c;},
 countDocuments:async(f:any={})=>data.filter(d=>match(d,f)).length,
 aggregate:(p:any[])=>({toArray:async()=>new Aggregator(p).run(data)}),
 insertOne:async(d:any)=>{track('insert',[d]);const doc={...d,_id:d._id??new ObjectId()};data.push(doc);return{insertedId:doc._id};},
 updateOne:async(f:any,u:any,opts:any={})=>{track('update',[f,u,opts]);let doc=data.find(d=>match(d,f));if(!doc&&opts.upsert){doc={...f,...u.$setOnInsert,_id:u.$setOnInsert?._id??new ObjectId()};if(doc)data.push(doc);}if(!doc)return{matchedCount:0};apply(doc,u);return{matchedCount:1};},
 updateMany:async(f:any,u:any)=>{track('updateMany',[f,u]);const found=data.filter(d=>match(d,f));found.forEach(d=>apply(d,u));return{matchedCount:found.length};},
 deleteOne:async(f:any)=>{const index=data.findIndex(d=>match(d,f));if(index<0)return{deletedCount:0};data.splice(index,1);return{deletedCount:1};},
 deleteMany:async(f:any)=>{const keep=data.filter(d=>!match(d,f));data.splice(0,data.length,...keep);return{deletedCount:1};},
 };}} as unknown as Db;
 return{db,rows,calls};
}
const input={draft:{...blankBroadcast(),title:'Real contract input',message:'Message'},mode:'Draft',idempotencyKey:'create-test-123'};
const record=(status:string)=>({_id:new ObjectId(id),schema_version:1,owner_id:owner,title:'Contract',message_content:'Text',message_type:'Text',target_audience:'All Eligible Bot Users',selected_user_ids:[],media_reference:null,buttons:[],scheduled:false,timezone:'UTC',repeat:'None',format:'Plain',status,revision:1,recipient_count:1,prepared:false,created_at:now,updated_at:now});
beforeEach(()=>{vi.stubEnv('OWNER_TELEGRAM_ID',String(owner));});
describe('MongoDB broadcast operation contracts',()=>{
 it('creates an audited draft without sent counters',async()=>{const f=fixture();const d=await saveBroadcast(f.db,owner,input);expect(d?.status).toBe('Draft');expect(d?.delivered).toBe(0);expect(f.rows['activity_logs']?.length).toBe(1);});
 it('queues only verified contacts',async()=>{const f=fixture();const d=await saveBroadcast(f.db,owner,{...input,mode:'Queue'});expect(d?.recipientCount).toBe(1);expect(d?.status).toBe('Queued');});
 it('rejects empty eligible audiences',async()=>{const f=fixture();f.rows['users']=[];await expect(saveBroadcast(f.db,owner,{...input,mode:'Queue'})).rejects.toMatchObject({status:409});});
 it('stores future schedules instead of immediately sending',async()=>{const f=fixture();const d=await saveBroadcast(f.db,owner,{...input,mode:'Queue',draft:{...input.draft,scheduled:true,scheduleAt:new Date(Date.now()+86400000).toISOString()}});expect(d?.status).toBe('Scheduled');});
 it('repeated creation keys return the original broadcast',async()=>{const f=fixture();const first=await saveBroadcast(f.db,owner,input);const again=await saveBroadcast(f.db,owner,input);expect(again?.id).toBe(first?.id);expect(f.rows['broadcasts']?.length).toBe(1);});
 it('edits a draft with a status and revision guard',async()=>{const f=fixture();f.rows['broadcasts']=[record('Draft')];await saveBroadcast(f.db,owner,{...input,draft:{...input.draft,title:'Changed'}},id);expect(f.calls.some(c=>c.op==='update'&&c.args[0].revision===1)).toBe(true);expect(f.rows['broadcasts']?.[0]?.['title']).toBe('Changed');});
 it('running broadcasts cannot be edited',async()=>{const f=fixture();f.rows['broadcasts']=[record('Running')];await expect(saveBroadcast(f.db,owner,input,id)).rejects.toMatchObject({status:409});});
 it('start converts a stored draft without trusting presentation counters',async()=>{const f=fixture();f.rows['broadcasts']=[record('Draft')];expect(await controlBroadcast(f.db,owner,id,{action:'start'})).toEqual({status:'Queued'});});
 for(const[from,action,to]of [['Running','pause','Paused'],['Paused','resume','Queued'],['Queued','cancel','Cancelled']] as const)it(`${action} is persisted and audited`,async()=>{const f=fixture();f.rows['broadcasts']=[record(from)];expect(await controlBroadcast(f.db,owner,id,{action})).toEqual({status:to});expect(f.rows['broadcast_logs']?.length).toBe(1);});
 it('uncertain messages block resume',async()=>{const f=fixture();f.rows['broadcasts']=[record('Paused')];f.rows['broadcast_recipients']=[{broadcast_id:id,status:'unknown'}];await expect(controlBroadcast(f.db,owner,id,{action:'resume'})).rejects.toMatchObject({status:409});});
 it('safe failed messages may be manually retried within total attempt limits',async()=>{const f=fixture();f.rows['broadcasts']=[record('Completed')];f.rows['broadcast_recipients']=[{broadcast_id:id,status:'failed',retryable:true,attempts:1}];await controlBroadcast(f.db,owner,id,{action:'retry'});expect(f.rows['broadcast_recipients']?.[0]?.['status']).toBe('pending');});
 it('retry never resets total attempt counts',async()=>{const f=fixture();f.rows['broadcasts']=[record('Completed')];f.rows['broadcast_recipients']=[{broadcast_id:id,status:'failed',retryable:true,attempts:4}];await expect(controlBroadcast(f.db,owner,id,{action:'retry'})).rejects.toMatchObject({status:409});});
 it('drafts can be deleted',async()=>{const f=fixture();f.rows['broadcasts']=[record('Draft')];expect(await deleteBroadcast(f.db,owner,id)).toEqual({deleted:true});});
 it('acknowledged history cannot be deleted',async()=>{const f=fixture();f.rows['broadcasts']=[record('Cancelled')];f.rows['broadcast_recipients']=[{broadcast_id:id,status:'sent'}];await expect(deleteBroadcast(f.db,owner,id)).rejects.toMatchObject({status:409});});
 it('private broadcast data requires the recomputed Owner ID',async()=>{await expect(getBroadcast(fixture().db,123,id)).rejects.toMatchObject({status:403});});
 it('missing details return 404 rather than a fake record',async()=>{await expect(getBroadcast(fixture().db,owner,id)).rejects.toMatchObject({status:404});});
 it('audience preview uses database contacts only',async()=>{const f=fixture();const d=await previewAudience(f.db,owner,{audience:'All Eligible Bot Users',selectedIds:[]});expect(d.total).toBe(1);expect(d.users[0]?.id).toBe('123');});
 it('delivery counts are read from acknowledged recipient records',async()=>{const f=fixture();f.rows['broadcasts']=[record('Completed')];f.rows['broadcast_recipients']=[{broadcast_id:id,status:'sent'}];expect((await getBroadcast(f.db,owner,id))?.delivered).toBe(1);});
 it('Delivered report filtering maps to actual sent records',async()=>{const f=fixture();f.rows['broadcast_recipients']=[{broadcast_id:id,user_id:123,status:'sent',created_at:now},{broadcast_id:id,user_id:456,status:'pending',created_at:now}];expect((await reports(f.db,owner,{status:'Delivered'})).total).toBe(1);});
 it('Pending report filtering includes retries and claims',async()=>{const f=fixture();f.rows['broadcast_recipients']=[{broadcast_id:id,user_id:123,status:'retry',created_at:now}];expect((await reports(f.db,owner,{status:'Pending'})).total).toBe(1);});
 it('templates persist and delete via dedicated APIs',async()=>{const f=fixture();const t=await saveTemplate(f.db,owner,{name:'Notice',message:'Template',buttons:[],format:'Plain'});expect(f.rows['message_templates']?.length).toBe(1);await deleteTemplate(f.db,owner,t.id);expect(f.rows['message_templates']?.length).toBe(0);});
 it('generic CRUD cannot bypass broadcast controls',()=>{expect(()=>writableCollection('broadcasts')).toThrow();expect(()=>writableCollection('broadcast_recipients')).toThrow();expect(()=>writableCollection('message_templates')).toThrow();});
 it('recipient uniqueness is broadcast plus user',()=>{expect(indexSpecs['broadcast_recipients']?.some(s=>s.unique&&s.key['broadcast_id']===1&&s.key['user_id']===1)).toBe(true);});
});
describe('additional lifecycle safeguards',()=>{
 it('in-flight sending blocks retry even with other known failures',async()=>{const f=fixture();f.rows['broadcasts']=[record('Paused')];f.rows['broadcast_recipients']=[{broadcast_id:id,status:'sending'},{broadcast_id:id,status:'failed',retryable:true,attempts:1}];await expect(controlBroadcast(f.db,owner,id,{action:'retry'})).rejects.toMatchObject({status:409});});
 it('cancel marks pending recipients cancelled, not delivered',async()=>{const f=fixture();f.rows['broadcasts']=[record('Queued')];f.rows['broadcast_recipients']=[{broadcast_id:id,status:'pending'}];await controlBroadcast(f.db,owner,id,{action:'cancel'});expect(f.rows['broadcast_recipients']?.[0]?.['status']).toBe('cancelled');});
 it('stop-repeat cancels future unsent occurrences',async()=>{const f=fixture();f.rows['broadcasts']=[{...record('Completed'),repeat:'Daily'},{...record('Scheduled'),_id:new ObjectId(),root_id:id}];await controlBroadcast(f.db,owner,id,{action:'stop-repeat'});expect(f.rows['broadcasts']?.[1]?.['status']).toBe('Cancelled');expect(f.rows['broadcasts']?.[0]?.['repeat_stopped']).toBe(true);});
 it('forged media references cannot be saved',async()=>{const f=fixture();await expect(saveBroadcast(f.db,owner,{...input,draft:{...input.draft,type:'Document',attachment:{id:'b'.repeat(24),name:'data.txt',size:4,mime:'text/plain'}}})).rejects.toMatchObject({status:400});});
 it('date-filtered reports include only matching records',async()=>{const f=fixture();f.rows['broadcast_recipients']=[{broadcast_id:id,user_id:123,status:'sent',created_at:new Date('2026-12-02')},{broadcast_id:id,user_id:456,status:'sent',created_at:new Date('2026-11-01')}];expect((await reports(f.db,owner,{from:'2026-12-01',to:'2026-12-03'})).total).toBe(1);});
});
