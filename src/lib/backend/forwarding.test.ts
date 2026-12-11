import { describe, it, expect } from 'vitest';
import { forwardCreate, forwardingSettingsSchema, nextTaskStatus, effectiveDelayMs, forwardScope, publicTask, safeForwardingDefaults } from './forwarding';
const id='a'.repeat(24),target='b'.repeat(24),account='c'.repeat(24);
const draft={name:'Unit test task',sourceId:id,targetIds:[target],accountId:account,messageType:'Custom message',message:'Unit text',idempotencyKey:'test-task-123'};
describe('forwarding safety and task rules',()=>{
 it('accepts validated text tasks without accepting a forged status',()=>{expect(forwardCreate.parse(draft).message).toBe('Unit text');expect(()=>forwardCreate.parse({...draft,status:'completed'})).toThrow();});
 it('rejects source-as-target and duplicate destinations',()=>{expect(()=>forwardCreate.parse({...draft,targetIds:[id]})).toThrow();expect(()=>forwardCreate.parse({...draft,targetIds:[target,target]})).toThrow();});
 it('rejects empty custom text and recurring custom spam',()=>{expect(()=>forwardCreate.parse({...draft,message:''})).toThrow();expect(()=>forwardCreate.parse({...draft,automatic:true})).toThrow();});
 it('bounds source message snapshots and rejects duplicate IDs',()=>{expect(()=>forwardCreate.parse({...draft,messageType:'Recent messages',messageIds:[5,5]})).toThrow();expect(()=>forwardCreate.parse({...draft,messageIds:[1,2],messageLimit:1})).toThrow();});
 it('requires at least one second and never allows duplicate protection off',()=>{expect(()=>forwardingSettingsSchema.parse({...safeForwardingDefaults,delay:0})).toThrow();expect(()=>forwardingSettingsSchema.parse({...safeForwardingDefaults,skipDuplicates:false})).toThrow();expect(()=>forwardingSettingsSchema.parse({...safeForwardingDefaults,speed:1000})).toThrow();});
 it('does not let maximum delay fall below minimum delay',()=>{expect(()=>forwardingSettingsSchema.parse({...safeForwardingDefaults,delay:10,maxDelay:5})).toThrow();});
 it('starts drafts and pauses running tasks',()=>{expect(nextTaskStatus('draft','start')).toBe('queued');expect(nextTaskStatus('running','pause')).toBe('paused');});
 it('resumes paused tasks and stops queued tasks',()=>{expect(nextTaskStatus('paused','resume')).toBe('queued');expect(nextTaskStatus('queued','stop')).toBe('stopped');});
 it('never resumes stopped or cancelled tasks',()=>{expect(()=>nextTaskStatus('stopped','resume')).toThrow();expect(()=>nextTaskStatus('cancelled','retry')).toThrow();});
 it('respects actual provider waits and the slowest configured interval',()=>{expect(effectiveDelayMs(5,safeForwardingDefaults,3000,10,45000,1000,2000)).toBe(45000);expect(effectiveDelayMs(5,safeForwardingDefaults,15000,0,0,1000,2000)).toBe(16000);});
 it('scopes histories to the signed-in user unless verified Owner',()=>{expect(forwardScope({tgId:123,isOwner:false})).toEqual({ownerTelegramId:123});expect(forwardScope({tgId:1000000001,isOwner:true})).toEqual({});});
 it('counts provider acknowledgements, not processing as delivery',()=>{const t=publicTask({_id:id,ownerTelegramId:123,status:'running',session:'private'},{sent:3,failed:1,unknown:2,queued:4});expect(t.sent).toBe(3);expect(t.unknown).toBe(2);expect(t.progress).toBe(40);expect(JSON.stringify(t)).not.toContain('private');});
});
