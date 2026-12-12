// Persistent Worker authorization gate. Owner identity comes only from the server environment.
const failure = message => Object.assign(new Error(message), { permissionError: true });

export async function requireWorkerAuthorization(db, userId) {
  const user = await db.collection('users').findOne({ telegram_id: userId, account_status: 'active' });
  if (!user) throw failure('Task owner is not active');
  if (String(userId) === String(process.env.OWNER_TELEGRAM_ID ?? '')) return user;
  const record = await db.collection('user_authorizations').findOne({ user_id: userId });
  const status = record?.status ?? 'pending';
  if (status !== 'approved') throw failure(`Owner authorization is ${status}; protected Telegram features are blocked`);
  return user;
}

/** Discovery may continue for the currently approved owner/assignee, never for a revoked requester. */
export async function authorizedWorkerUser(db, userIds) {
  let last;
  for (const id of [...new Set(userIds.filter(id => Number.isSafeInteger(Number(id)) && Number(id) > 0).map(Number))]) {
    try { return await requireWorkerAuthorization(db, id); } catch (error) { last = error; }
  }
  throw last ?? failure('No authorized user is assigned to this Telegram account');
}
