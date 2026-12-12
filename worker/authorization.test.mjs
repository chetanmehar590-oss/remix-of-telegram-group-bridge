import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Query } from 'mingo';
import { authorizedWorkerUser, requireWorkerAuthorization } from './authorization.mjs';

function dbWith(status) {
  const rows = {
    users: [{ telegram_id: 123, account_status: 'active' }, { telegram_id: 456, account_status: 'active' }],
    user_authorizations: status === undefined ? [] : [{ user_id: 123, status }],
  };
  return { collection: name => ({ findOne: async filter => rows[name]?.find(row => new Query(filter).test(row)) ?? null }) };
}

test('Worker denies Pending, Rejected and Revoked users before Telegram work', async () => {
  for (const status of [undefined, 'pending', 'rejected', 'revoked']) await assert.rejects(requireWorkerAuthorization(dbWith(status), 123), /authorization is/i);
});

test('Worker accepts an Approved normal user and only the environment Owner without a stored role', async () => {
  assert.equal((await requireWorkerAuthorization(dbWith('approved'), 123)).telegram_id, 123);
  const previous = process.env.OWNER_TELEGRAM_ID;
  process.env.OWNER_TELEGRAM_ID = '456';
  try { assert.equal((await requireWorkerAuthorization(dbWith(undefined), 456)).telegram_id, 456); }
  finally { if (previous === undefined) delete process.env.OWNER_TELEGRAM_ID; else process.env.OWNER_TELEGRAM_ID = previous; }
});

test('discovery uses an approved assignee but never a revoked one', async () => {
  const previous = process.env.OWNER_TELEGRAM_ID;
  process.env.OWNER_TELEGRAM_ID = '456';
  try { assert.equal((await authorizedWorkerUser(dbWith('revoked'), [123, 456])).telegram_id, 456); }
  finally { if (previous === undefined) delete process.env.OWNER_TELEGRAM_ID; else process.env.OWNER_TELEGRAM_ID = previous; }
  await assert.rejects(authorizedWorkerUser(dbWith('revoked'), [123]), /revoked/);
});
