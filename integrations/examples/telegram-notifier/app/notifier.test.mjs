import assert from 'node:assert/strict';
import { test } from 'node:test';
import { sendNotification } from './notifier.mjs';

const env = { TELEGRAM_BOT_TOKEN: '123:synthetic', TELEGRAM_CHAT_ID: '-123456' };

test('sends one plain-text test message to the selected chat', async () => {
  let calls = 0;
  await sendNotification(env, async (url, options) => {
    calls++;
    assert.equal(url, 'https://api.telegram.org/bot123:synthetic/sendMessage');
    assert.equal(options.method, 'POST');
    assert.equal(options.redirect, 'error');
    assert.equal(JSON.parse(options.body).chat_id, env.TELEGRAM_CHAT_ID);
    return Response.json({ ok: true });
  });
  assert.equal(calls, 1);
});

test('rejects a failed delivery without forwarding credential-bearing errors', async () => {
  await assert.rejects(sendNotification(env, async () => { throw new Error(env.TELEGRAM_BOT_TOKEN); }),
    { message: 'Telegram delivery could not be confirmed. Check the test chat before retrying.' });
  await assert.rejects(sendNotification(env, async () => Response.json({ ok: false })), /could not be confirmed/);
});
