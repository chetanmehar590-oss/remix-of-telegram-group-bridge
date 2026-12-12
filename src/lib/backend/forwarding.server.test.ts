import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { Query } from 'mingo';
import { ObjectId,type Db } from 'mongodb';
import { createForwardTask, controlForwardTask, deleteForwardTask, getForwardTask, listForwardTasks, saveForwardSettings } from './forwarding.server';
import { safeForwardingDefaults } from './forwarding';
const id='a'.repeat(24),target='b'.repeat(24),accountId='c'.repeat(24),actor={tgId:123,isOwner:false},owner={tgId:1000000001,isOwner:true};
// Isolated driver contracts: never production sample rows or live Telegram tests.
function database(options:{task?:Record<string,unknown>|null;accountOwner?:number;assignedTo?:number;settings?:Record<string,unknown>;unknown?:number;count?:number;dialogs?:Record<string,unknown>[];identity?:number}={}){
 const calls:{name:string;op:string;args:unknown[]}[]=[];
 const task=options.task===undefined?null:options.task;
 const db={client:{startSession:()=>({withTransaction:async<T,>(fn:()=>Promise<T>)=>fn(),endSession:vi.fn()})},collection:(name:string)=>{
 const track=(op:string,args:unknown[])=>calls.push({name,op,args});
 let lastFilter:Record<string,unknown>={};
 const chain={sort:()=>chain,skip:()=>chain,limit:()=>chain,toArray:async()=>name==='groups'&&!options.dialogs?[{_id:new ObjectId(target),telegram_chat_id:'-100222'}]:name==='telegram_account_dialogs' ? (options.dialogs ?? []).filter(d => new Query(lastFilter).test(d)) : []};
 return{
 findOne:async(...args:unknown[])=>{track('findOne',args);if(name==='user_authorizations')return{user_id:123,status:'approved'};if(name==='users')return{_id:new ObjectId(),telegram_id:123,account_status:'active',subscription_id:'free'};if(name==='plans')return{limits:{groups:10,forwardingTasks:3},features:['Scheduler / Auto Forward']};if(name==='forwarding_settings' && (args[0] as {key?:string}).key !== 'global')return null;if(name==='forwarding_settings')return{values:{...safeForwardingDefaults,enabled:true,...options.settings}};if(name==='telegram_accounts')return{_id:new ObjectId(accountId),user_id:options.accountOwner??123,assigned_user_id:options.assignedTo??null,authorized_user_ids:options.assignedTo?[options.assignedTo]:[],telegram_user_id:options.identity??123,account_status:'active',connection_status:'connected',enabled:true,forwarding_enabled:true,daily_limit:10,last_checked_at:new Date()};if(name==='groups'&&options.dialogs)return null;if(name==='groups')return{_id:new ObjectId(id),telegram_chat_id:'-100111'};if(name==='forwarding_tasks')return task;return null;},
 find:(...args:unknown[])=>{track('find',args);lastFilter=args[0] as Record<string,unknown>;return chain;},aggregate:()=>({toArray:async()=>[]}),countDocuments:async(...args:unknown[])=>{track('count',args);return name==='forwarding_queue'?options.unknown??0:options.count??0;},
 insertOne:async(...args:unknown[])=>{track('insertOne',args);return{acknowledged:true};},updateOne:async(...args:unknown[])=>{track('updateOne',args);return{matchedCount:1};},updateMany:async(...args:unknown[])=>{track('updateMany',args);return{matchedCount:1};},findOneAndUpdate:async(...args:unknown[])=>{track('findOneAndUpdate',args);return task;},
 };}} as unknown as Db;return{db,calls};
}
beforeEach(()=>vi.stubEnv('OWNER_TELEGRAM_ID',String(owner.tgId)));
afterEach(()=>vi.unstubAllEnvs());
const draft={name:'Driver contract',sourceId:id,targetIds:[target],accountId,messageType:'Custom message',message:'Unit text',idempotencyKey:'unit-draft-123'};
const task=(status:string)=>({_id:new ObjectId(id),schemaVersion:2,name:'Driver contract',ownerTelegramId:123,sourceId:id,targetIds:[target],accountIds:[accountId],status,messageLimit:10,delaySec:5,includeMedia:true,automatic:false,runAt:new Date(0),nextAttemptAt:new Date(0)});
describe('protected forwarding API operations',()=>{
 it('creates an audited draft without any claimed success counters',async()=>{const {db,calls}=database();const t=await createForwardTask(db,actor,draft);expect(t.status).toBe('draft');expect(t.sent).toBe(0);expect(calls.some(c=>c.name==='forwarding_logs'&&c.op==='insertOne')).toBe(true);});
 it('starts a valid task in the persistent queue',async()=>{const {db}=database();expect((await createForwardTask(db,actor,{...draft,start:true})).status).toBe('queued');});
 it('stores future tasks as scheduled rather than running',async()=>{const {db}=database();const t=await createForwardTask(db,actor,{...draft,start:true,runAt:new Date(Date.now()+86400000).toISOString()});expect(t.status).toBe('scheduled');});
 it('rejects forged task ownership',async()=>{await expect(createForwardTask(database().db,actor,{...draft,user_id:456})).rejects.toMatchObject({status:403});});
 it('rejects another users account',async()=>{await expect(createForwardTask(database({accountOwner:456}).db,actor,draft)).rejects.toMatchObject({status:403});});
 it('enforces Owner disabled state before starting',async()=>{await expect(createForwardTask(database({settings:{enabled:false}}).db,actor,{...draft,start:true})).rejects.toMatchObject({status:409});});
 it('enforces configured task limits',async()=>{await expect(createForwardTask(database({count:3}).db,actor,draft)).rejects.toMatchObject({status:409});});
 it('returns the original task for an idempotent creation',async()=>{const {db,calls}=database({task:task('queued')});const t=await createForwardTask(db,actor,draft);expect(t.id).toBe(id);expect(calls.some(c=>c.name==='forwarding_tasks'&&c.op==='insertOne')).toBe(false);});
 for(const [from,action,to]of[['running','pause','paused'],['paused','resume','queued'],['queued','stop','stopped'],['queued','cancel','cancelled']]as const){it(`${action} is status-guarded and audited`,async()=>{const {db,calls}=database({task:task(from)});await controlForwardTask(db,actor,id,{action});const update=calls.find(c=>c.op==='findOneAndUpdate');expect((update?.args[0]as Record<string,unknown>)['status']).toBe(from);expect((update?.args[1]as {$set:{status:string}}).$set.status).toBe(to);expect(calls.some(c=>c.name==='activity_logs'&&c.op==='insertOne')).toBe(true);});}
 it('blocks resume while a result is uncertain',async()=>{await expect(controlForwardTask(database({task:task('paused'),unknown:1}).db,actor,id,{action:'resume'})).rejects.toMatchObject({status:409});});
 it('blocks resuming stopped work',async()=>{await expect(controlForwardTask(database({task:task('stopped')}).db,owner,id,{action:'resume'})).rejects.toMatchObject({status:409});});
 it('preserves provider waits on resume',async()=>{await expect(controlForwardTask(database({task:{...task('paused'),nextAttemptAt:new Date(Date.now()+100000)}}).db,actor,id,{action:'resume'})).rejects.toMatchObject({status:409});});
 it('refuses live deletion and archives stopped tasks',async()=>{await expect(deleteForwardTask(database({task:task('running')}).db,actor,id)).rejects.toMatchObject({status:409});expect(await deleteForwardTask(database({task:task('stopped')}).db,actor,id)).toEqual({deleted:true});});
 it('denies missing or other-user task details',async()=>{await expect(getForwardTask(database().db,actor,id)).rejects.toMatchObject({status:404});});
 it('scopes list and log queries to the authenticated user',async()=>{const {db,calls}=database();await listForwardTasks(db,actor,{});const find=calls.find(c=>c.name==='forwarding_tasks'&&c.op==='find');expect((find?.args[0]as Record<string,unknown>)['ownerTelegramId']).toBe(123);});
 it('prevents user global settings changes',async()=>{await expect(saveForwardSettings(database().db,actor,safeForwardingDefaults,true)).rejects.toMatchObject({status:403});});
 it('Owner disabling forwarding pauses queued/running/scheduled tasks',async()=>{const {db,calls}=database();await saveForwardSettings(db,owner,safeForwardingDefaults,true);const update=calls.find(c=>c.name==='forwarding_tasks'&&c.op==='updateMany');expect((update?.args[1]as {$set:{status:string}}).$set.status).toBe('paused');});
});

const discoveredRows = (ownerId = 123, linkedAccount = accountId) => [
 {_id:new ObjectId(id),account_id:linkedAccount,user_id:ownerId,telegram_chat_id:'-100111',access_status:'accessible',type:'supergroup',send_permission:'allowed'},
 {_id:new ObjectId(target),account_id:linkedAccount,user_id:ownerId,telegram_chat_id:'-100222',access_status:'accessible',type:'supergroup',send_permission:'allowed'},
 {_id:new ObjectId('d'.repeat(24)),account_id:linkedAccount,user_id:ownerId,telegram_chat_id:'-100333',access_status:'accessible',type:'supergroup',send_permission:'allowed'}
];
describe('discovered forwarding destination contracts, not live Telegram',()=>{
 it('saves only selected destinations and the explicitly authorized account',async()=>{
  const {db,calls}=database({dialogs:discoveredRows()});
  const task=await createForwardTask(db,actor,draft);
  expect(task.targetIds).toEqual([target]);expect(task.accountId).toBe(accountId);
  const inserted=calls.find(c=>c.name==='forwarding_tasks'&&c.op==='insertOne')?.args[0] as Record<string,unknown>;
  expect(inserted['targetChatIds']).toEqual(['-100222']);expect(inserted['accountIds']).toEqual([accountId]);
 });
 it('rejects groups discovered under another account session',async()=>{
  await expect(createForwardTask(database({dialogs:discoveredRows(123,'e'.repeat(24))}).db,actor,draft)).rejects.toMatchObject({status:403});
 });
 it('accepts original-owner dialog rows for an account assigned to the task user',async()=>{
  const result=await createForwardTask(database({accountOwner:456,assignedTo:123,dialogs:discoveredRows(456)}).db,actor,draft);
  expect(result.targetIds).toEqual([target]);
 });
 it('accepts a second Telegram account connected by the same user',async()=>{
  expect((await createForwardTask(database({dialogs:discoveredRows(),identity:456}).db,actor,draft)).targetIds).toEqual([target]);
 });
 it('rejects a target whose Telegram send permission is not verified',async()=>{
  const rows=discoveredRows();const destination=rows[1];if(destination)destination['send_permission']='unverified';
  await expect(createForwardTask(database({dialogs:rows}).db,actor,draft)).rejects.toMatchObject({status:403});
 });
 it('rejects a formerly visible destination',async()=>{
  const rows=discoveredRows();const destination=rows[1];if(destination)destination.access_status='no_longer_visible';
  await expect(createForwardTask(database({dialogs:rows}).db,actor,draft)).rejects.toMatchObject({status:403});
 });
});
