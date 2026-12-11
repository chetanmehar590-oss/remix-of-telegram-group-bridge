import { describe, it, expect } from 'vitest';
import { Query, Aggregator } from 'mingo';
import type { Db, Document } from 'mongodb';
import { dashboardStats } from './dashboard.server';
const now = new Date('2026-12-10T08:00:00Z');
function dbFor(rows: Record<string, Document[]>, pingFails = false) {
  return { command: async () => {if(pingFails)throw new Error('connection failed');return {ok:1};}, collection: (name: string) => {
    const docs=rows[name]??[];
    return {
      countDocuments: async (f: Document = {}) => docs.filter(d=>new Query(f).test(d)).length,
      aggregate: (p: Document[]) => ({toArray: async()=>new Aggregator(p).run(docs)}),
      find: (f: Document = {}) => {let out=docs.filter(d=>new Query(f).test(d));const cur={sort:()=>cur,limit:(n:number)=>{out=out.slice(0,n);return cur;},toArray:async()=>out};return cur;},
    };
  }} as unknown as Db;
}
describe('real dashboard readings', () => {
  it('counts only acknowledged forwards and verified payments, including UTC daily values', async () => {
    const d=await dashboardStats(dbFor({
      forwarding_queue:[{status:'sent',sentAt:now},{status:'unknown',sentAt:now},{status:'failed',sentAt:now}],
      payments:[{status:'success',amount:25,verifiedAt:now},{status:'pending',amount:900,createdAt:now}],
      users:[{account_status:'active',registration_date:now,subscription_id:'pro',subscription_expires_at:new Date('2027-01-01'),last_active:now}],
      transactions:[{type:'referral_reward',status:'success',amount:5},{type:'referral_reward',status:'pending',amount:100}],
    }),now);
    expect(d.totalForwards).toBe(1);expect(d.forwardsToday).toBe(1);expect(d.revenue).toBe(25);expect(d.depositsToday).toBe(25);expect(d.referralEarnings).toBe(5);expect(d.premiumUsers).toBe(1);expect(d.series[0]).toEqual([0,0,0,0,0,0,1]);
  });
  it('a stale heartbeat never proves the worker is running', async () => {
    const d=await dashboardStats(dbFor({worker_health:[{kind:'forwarding',status:'running',lastSeenAt:new Date(0)}]}),now);
    expect(d.system.worker).toBe('Not verified');expect(d.users).toBe(0);expect(d.revenue).toBe(0);
  });
  it('a failed ping does not return connected readings', async () => {
    await expect(dashboardStats(dbFor({},true),now)).rejects.toThrow('connection failed');
  });
});
