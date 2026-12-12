import { Api, utils } from 'teleproto';
import bigInt from 'big-integer';
import { createHash } from 'node:crypto';
import { acknowledgementIds } from './forwarding-core.mjs';
import { permittedAccountDialog } from './group-access.mjs';
import { ObjectId } from 'mongodb';
import { authorizedAccount, leaseAccount, releaseAccount, openAccount, failAccount, authFailure } from './account-runtime.mjs';
export function messageRandomId(taskId, chatId, messageId) {
  return bigInt(createHash('sha256').update(`${taskId}:${chatId}:${messageId}`).digest().readBigInt64BE().toString());
}
export async function taskAccount(db, task, workerId) {
  if (!task.accountIds?.length) return null; // Explicit Bot API tasks remain separate.
  if (task.accountIds.length !== 1 || !ObjectId.isValid(task.accountIds[0])) throw new Error('Select exactly one authorized Telegram account');
  const id = task.accountIds[0], lease = `${workerId}:task:${task._id}`;
  const account = await leaseAccount(db, id, lease, 300000);
  if (!account) { const error = new Error('Account is busy or waiting for Telegram'); error.accountBusy = true; throw error; }
  if (!authorizedAccount({ ...account, last_checked_at: new Date() }, task.ownerTelegramId)) { await releaseAccount(db, id, lease); throw Object.assign(new Error('Account is disabled, disconnected or unauthorized'), { permissionError: true }); }
  const originalOwner = await db.collection('users').findOne({ telegram_id: account.user_id, account_status: 'active' });
  if (!originalOwner) { await releaseAccount(db, id, lease); throw Object.assign(new Error('Account owner is not active'), { permissionError: true }); }
  try { const client = await openAccount(account); const invoke = client.invoke.bind(client); client.invoke = (request, dcId, options = {}) => invoke(request, dcId, { timeout: 30000, maxRetryCount: 0, ...options }); await db.collection('telegram_accounts').updateOne({ _id: account._id, lease_owner: lease }, { $set: { last_checked_at: new Date() } }); return { id, lease, account, client, async close() { await client.disconnect().catch(() => {}); await releaseAccount(db, id, lease); } }; }
  catch (e) { await failAccount(db, account, e); await releaseAccount(db, id, lease); throw e; }
}
export async function peer(client, db, task, chatId, source) {
  const accountId = task.accountIds?.[0];
  const dialog = accountId ? await db.collection('telegram_account_dialogs').findOne({ account_id: accountId, user_id: task.ownerTelegramId, telegram_chat_id: chatId }) : null;
  if (dialog && !await permittedAccountDialog(db, task.ownerTelegramId, chatId, accountId, source)) throw new Error('Discovered group access changed');
  const group = dialog ?? await db.collection('groups').findOne({ user_id: task.ownerTelegramId, telegram_chat_id: chatId });
  if (!group) throw new Error('Group access unavailable');
  let entity;
  const saved = dialog?.input_peer;
  const savedPeer = saved?.kind === 'channel' ? new Api.InputPeerChannel({ channelId: bigInt(saved.id), accessHash: bigInt(saved.hash) }) : saved?.kind === 'chat' ? new Api.InputPeerChat({ chatId: bigInt(saved.id) }) : null;
  try { entity = await client.getEntity(savedPeer ?? (group.username ? `@${group.username.replace(/^@/, '')}` : bigInt(chatId))); }
  catch (error) { if (error.seconds || authFailure(error)) throw error; if (dialog) throw new Error('Sync this Telegram account again to refresh its chat access'); await client.getDialogs({ limit: 200 }); entity = await client.getEntity(bigInt(chatId)); }
  if (utils.getPeerId(entity).toString() !== chatId || (source && entity.noforwards)) throw new Error('Telegram chat identity or protected-content access denied');
  if (entity.className === 'Channel') {
    const { participant } = await client.getParticipant(entity, 'me');
    if (dialog && (entity.left || participant.className === 'ChannelParticipantLeft' || participant.className === 'ChannelParticipantBanned' && (participant.left || participant.bannedRights?.viewMessages || !source && participant.bannedRights?.sendMessages))) throw new Error('Connected account cannot access or send to this chat');
    if (dialog && !source && !['ChannelParticipantCreator', 'ChannelParticipantAdmin'].includes(participant.className) && entity.defaultBannedRights?.sendMessages) throw new Error('Connected account cannot send to this chat');
    if (!dialog && !['ChannelParticipantCreator', 'ChannelParticipantAdmin'].includes(participant.className)) throw new Error('Connected account must administer this chat');
    if (!source && entity.broadcast && participant.className !== 'ChannelParticipantCreator' && !participant.adminRights?.postMessages) throw new Error('Account cannot post in this channel');
  } else if (entity.className === 'Chat') {
    const full = await client.invoke(new Api.messages.GetFullChat({ chatId: entity.id }));
    const member = full.fullChat.participants?.participants?.find(p => Number(p.userId) === Number(client._yfpIdentity?.id));
    if (!member || (!dialog && !['ChatParticipantCreator', 'ChatParticipantAdmin'].includes(member.className)) || (dialog && (entity.left || entity.deactivated || !source && !['ChatParticipantCreator', 'ChatParticipantAdmin'].includes(member.className) && entity.defaultBannedRights?.sendMessages))) throw new Error('Connected account must administer this group');
  } else throw new Error('Only verified groups and channels are permitted');
  return client.getInputEntity(entity);
}
// The client is checked immediately before sending; no browser identity is trusted.
export async function sendAccountMessage(db, context, task, chatId, messageId, options = {}) {
  if (!task.targetChatIds.includes(chatId) || task.accountIds?.[0] !== context.id) throw new Error('Destination or account is not selected in this task');
  const col = db.collection('telegram_accounts');
  const account = await col.findOne({ _id: new ObjectId(context.id), lease_owner: context.lease, lease_until: { $gt: new Date() } });
  // Freshness comes from the live getMe below, so a run of failed sends cannot age the session out mid-task.
  if (!authorizedAccount(account && { ...account, last_checked_at: new Date() }, task.ownerTelegramId)) throw new Error('Account is disabled, disconnected or no longer authorized for this task');
  const user = await db.collection('users').findOne({ telegram_id: task.ownerTelegramId, account_status: 'active' });
  if (!user) throw new Error('User account is not active');
  const me = await context.client.getMe(); context.client._yfpIdentity = me;
  if (Number(me.id) !== account.telegram_user_id) throw new Error('AUTH_KEY_INVALID');
  await col.updateOne({ _id: account._id, lease_owner: context.lease }, { $set: { last_checked_at: new Date() } });
  const fromPeer = task.sourceChatId ? await peer(context.client, db, task, task.sourceChatId, true) : null, toPeer = await peer(context.client, db, task, chatId, false);
  if (task.messageType !== 'Custom message') {
    if (!fromPeer) throw Object.assign(new Error('Source group is required to forward messages'), { permissionError: true });
    const messages = await context.client.getMessages(fromPeer, { ids: [messageId] });
    const message = messages[0];
    if (!message || message.className === 'MessageEmpty' || message.noforwards || (!task.includeMedia && message.media)) throw Object.assign(new Error('Source message is missing, protected or has disabled media'), { permissionError: true });
  }
  const today = new Date().toISOString().slice(0, 10);
  // Cap zero means sending is not authorized. Counters reserve attempts, not imaginary deliveries.
  if (account.usage_date !== today) await col.updateOne({ _id: account._id, lease_owner: context.lease }, { $set: { usage_date: today, daily_used: 0 } });
  const sysLimits = (await db.collection('system_limits').findOne({ key: 'global' }))?.values ?? {};
  const globalCap = (v) => (Number.isInteger(v) && v >= 0 ? v : Infinity);
  const cap = Math.min(Number(account.daily_limit ?? 0), globalCap(sysLimits.accountDailyLimit));
  const reserved = await col.updateOne({ _id: account._id, lease_owner: context.lease, enabled: true, forwarding_enabled: true, connection_status: 'connected', daily_used: { $lt: cap } }, { $inc: { daily_used: 1 }, $set: { lease_until: new Date(Date.now() + 300000) } });
  if (!reserved.matchedCount) throw new Error('Account daily limit reached or access changed');
  const expired = user.subscription_expires_at && new Date(user.subscription_expires_at).getTime() <= Date.now();
  const plan = await db.collection('plans').findOne({ code: expired ? 'free' : user.subscription_id, active: true });
  const userCap = Math.min(Number(user.forwarding_limits?.daily ?? Infinity), Number(plan?.limits?.dailyMessages ?? 0), globalCap(sysLimits.dailyForwards));
  const month = today.slice(0, 7), monthlyCap = Math.min(Number(plan?.limits?.monthlyMessages ?? 0), globalCap(sysLimits.monthlyForwards));
  const userReserve = await db.collection('users').updateOne({ _id: user._id, account_status: 'active', $expr: { $and: [{ $lt: [{ $cond: [{ $eq: ['$forwarding_usage_date', today] }, { $ifNull: ['$forwarding_attempts', 0] }, 0] }, userCap] }, { $lt: [{ $cond: [{ $eq: ['$forwarding_usage_month', month] }, { $ifNull: ['$forwarding_monthly_attempts', 0] }, 0] }, monthlyCap] }] } }, [{ $set: { forwarding_usage_month: month, forwarding_monthly_attempts: { $add: [{ $cond: [{ $eq: ['$forwarding_usage_month', month] }, { $ifNull: ['$forwarding_monthly_attempts', 0] }, 0] }, 1] }, forwarding_usage_date: today, forwarding_attempts: { $add: [{ $cond: [{ $eq: ['$forwarding_usage_date', today] }, { $ifNull: ['$forwarding_attempts', 0] }, 0] }, 1] } } }]);
  if (!userReserve.matchedCount) throw new Error('User forwarding limit reached');
  const freshTask = await db.collection('forwarding_tasks').findOne({ _id: task._id, status: 'running' });
  const freshAccount = await col.findOne({ _id: account._id, lease_owner: context.lease, enabled: true, forwarding_enabled: true, connection_status: 'connected' });
  if (!freshTask || !authorizedAccount(freshAccount, task.ownerTelegramId)) throw new Error('Task or account access changed');
  for (const [id, source] of [...(task.sourceChatId ? [[task.sourceChatId, true]] : []), [chatId, false]]) {
    const dialog = await db.collection('telegram_account_dialogs').findOne({ account_id: context.id, user_id: task.ownerTelegramId, telegram_chat_id: id });
    if (dialog && !await permittedAccountDialog(db, task.ownerTelegramId, id, context.id, source)) throw new Error('Discovered group access changed before submission');
  }
  await options.beforeSubmit?.();
  const randomId = messageRandomId(String(task._id), chatId, task.messageType === 'Custom message' ? (task.repeat ? messageId : 0) : messageId);
  const response = await context.client.invoke(task.messageType === 'Custom message' ? new Api.messages.SendMessage({ peer: toPeer, message: task.customText, randomId, noWebpage: true }) : new Api.messages.ForwardMessages({ fromPeer, toPeer, id: [messageId], randomId: [randomId], dropAuthor: Boolean(task.asCopy) }));
  const messageIds = acknowledgementIds(response, randomId);
  if (!messageIds.length) throw new Error('Telegram returned no message acknowledgement');
  await col.updateOne({ _id: account._id }, { $inc: { forwarded: 1 }, $set: { last_active_at: new Date(), last_checked_at: new Date(), updated_at: new Date() } });
  return { ok: true, messageIds, interval: Math.max(1000, account.min_interval_ms ?? 3000) };
}

export async function sourceMessages(db, context, task) {
 const me = await context.client.getMe(); context.client._yfpIdentity = me;
 if (Number(me.id) !== context.account.telegram_user_id) throw new Error('AUTH_KEY_INVALID');
 const from = await peer(context.client, db, task, task.sourceChatId, true);
 const params = task.messageIds?.length ? { ids: task.messageIds } : { limit: task.messageLimit, ...(task.automatic && task.lastSourceMessageId ? { minId: task.lastSourceMessageId, reverse: true } : {}) };
 const messages = await context.client.getMessages(from, params);
 if (task.messageIds?.length && task.messageIds.some(id => !messages.some(m => m?.id === id && m.className !== 'MessageEmpty'))) throw Object.assign(new Error('An explicit source message was not found'), { permissionError: true });
 const ids = messages.filter(m => m?.className === 'Message' && !m.noforwards && (task.includeMedia || !m.media) && (m.message || m.media) && (!task.automatic || m.id > (task.lastSourceMessageId ?? 0))).slice(0, task.messageLimit).map(m => m.id).sort((a,b) => a-b);
 return { ids, cursor: Math.max(task.lastSourceMessageId ?? 0, ...messages.filter(m => Number.isInteger(m?.id)).map(m => m.id)) };
}
