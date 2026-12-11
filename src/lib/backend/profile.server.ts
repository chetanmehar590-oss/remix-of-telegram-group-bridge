import type { Db } from 'mongodb';
/** Match the group-cap scope, not a potentially stale user mirror. */
export async function profileUsage(db: Db, tgId: number) {
  const [connectedAccounts, joinedGroups] = await Promise.all([
    db.collection('telegram_accounts').countDocuments({ user_id: tgId, connection_status: 'connected', removed_at: { $exists: false } }),
    db.collection('groups').countDocuments({ user_id: tgId, user_removed: { $ne: true } }),
  ]);
  return { connectedAccounts, joinedGroups };
}
