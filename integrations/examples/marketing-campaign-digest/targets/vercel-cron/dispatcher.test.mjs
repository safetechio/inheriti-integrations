import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { GET } from './api/marketing-digest.mjs';

test('requires configured Cron authentication before attempting to dispatch', async () => {
  const before = process.env.CRON_SECRET;
  const request = new Request('https://starter.example/api/marketing-digest');
  try {
    delete process.env.CRON_SECRET;
    assert.equal((await GET(request)).status, 503);
    process.env.CRON_SECRET = 'synthetic-cron-secret';
    assert.equal((await GET(request)).status, 401);
    const wrongSecret = new Request(request, {
      headers: { authorization: 'Bearer synthetic-cron-wrong!' },
    });
    assert.equal((await GET(wrongSecret)).status, 401);
  } finally {
    if (before === undefined) delete process.env.CRON_SECRET;
    else process.env.CRON_SECRET = before;
  }
});
