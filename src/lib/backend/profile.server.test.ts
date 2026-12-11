import { it, expect } from 'vitest';
import type { Db, Document } from 'mongodb';
import { Query } from 'mingo';
import { profileUsage } from './profile.server';
it('profile usage counts only own non-removed groups and own connected accounts', async () => {
  const rows: Record<string, Document[]> = {groups:[{user_id:7},{user_id:7,user_removed:true},{user_id:8}],telegram_accounts:[{user_id:7,connection_status:'connected'},{user_id:7,connection_status:'revoked'},{user_id:8,connection_status:'connected'}]};
  const db={collection:(name:string)=>({countDocuments:async(f:Document)=>(rows[name]??[]).filter(d=>new Query(f).test(d)).length})} as unknown as Db;
  expect(await profileUsage(db,7)).toEqual({connectedAccounts:1,joinedGroups:1});
});
