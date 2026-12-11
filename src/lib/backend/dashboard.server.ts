import type { Db, Document } from 'mongodb';

/** Every metric is read from MongoDB; no provider readiness is inferred from configuration. */
export async function dashboardStats(db: Db, now = new Date()) {
  const today = new Date(now); today.setUTCHours(0, 0, 0, 0);
  const week = new Date(today.getTime() - 6 * 86400000);
  const count = (c: string, f: Document = {}) => db.collection(c).countDocuments(f);
  const sum = async (c: string, f: Document) => {
    const rows = await db.collection(c).aggregate([{ $match: f }, { $group: { _id: null, total: { $sum: '$amount' } } }]).toArray();
    return Number(rows[0]?.['total'] ?? 0);
  };
  const daily = async (c: string, f: Document, field: string, amount = false) => db.collection(c).aggregate([
    { $match: { ...f, [field]: { $gte: week, $lte: now } } },
    { $group: { _id: { $dateToString: { date: `$${field}`, format: '%Y-%m-%d', timezone: '+00:00' } }, value: { $sum: amount ? '$amount' : 1 } } },
  ]).toArray();
  const [users, activeUsers, banned, groups, accounts, runningTasks, pendingPayments, pendingWithdrawals, revenue, premiumUsers, totalForwards, newToday, forwardsToday, depositsToday, referralEarnings, userDays, forwardDays, revenueDays, activities, health] = await Promise.all([
    count('users'), count('users', { account_status: 'active', last_active: { $gte: new Date(now.getTime() - 7 * 86400000) } }), count('users', { account_status: 'banned' }),
    count('groups'), count('telegram_accounts'), count('forwarding_tasks', { status: 'running' }), count('payments', { status: 'pending' }), count('withdrawals', { status: 'pending' }),
    sum('payments', { status: 'success' }), count('users', { account_status: 'active', subscription_id: { $nin: ['free', null] }, subscription_expires_at: { $gt: now } }), count('forwarding_queue', { status: 'sent' }),
    count('users', { registration_date: { $gte: today, $lte: now } }), count('forwarding_queue', { status: 'sent', sentAt: { $gte: today, $lte: now } }),
    sum('payments', { status: 'success', verifiedAt: { $gte: today, $lte: now } }), sum('transactions', { status: 'success', type: 'referral_reward' }),
    daily('users', {}, 'registration_date'), daily('forwarding_queue', { status: 'sent' }, 'sentAt'), daily('payments', { status: 'success' }, 'verifiedAt', true),
    db.collection('activity_logs').find({ action: /^owner[:_]/ }, { projection: { action: 1, createdAt: 1 } }).sort({ createdAt: -1 }).limit(5).toArray(),
    db.collection('worker_health').find({ kind: 'forwarding' }).toArray(),
  ]);
  await db.command({ ping: 1 });
  const days = Array.from({ length: 7 }, (_, i) => new Date(week.getTime() + i * 86400000).toISOString().slice(0, 10));
  const values = (rows: Document[]) => days.map(d => Number(rows.find(r => r['_id'] === d)?.['value'] ?? 0));
  return { users, activeUsers, banned, groups, accounts, runningTasks, pendingPayments, pendingWithdrawals, revenue, premiumUsers, totalForwards,
    newToday, forwardsToday, depositsToday, referralEarnings, days, series: [values(forwardDays), values(userDays), values(revenueDays)],
    activities: activities.map(a => ({ action: String(a['action']), time: a['createdAt'] })),
    system: { database: 'Connected', worker: health.some(w => w['status'] === 'running' && new Date(w['lastSeenAt']).getTime() > now.getTime() - 30000) ? 'Running' : 'Not verified' } };
}
