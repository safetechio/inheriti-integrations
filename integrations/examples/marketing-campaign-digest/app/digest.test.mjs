import assert from 'node:assert/strict';
import { test } from 'node:test';
import { campaignDigest } from './digest.mjs';

const env = { MAILCHIMP_API_KEY: 'synthetic-key', MAILCHIMP_DATA_CENTER: 'us1' };
const now = new Date('2026-12-02T08:00:00Z');

test('returns totals for campaigns sent during the previous UTC day', async () => {
  const digest = await campaignDigest(env, async (url, options) => {
    assert.equal(url.origin, 'https://us1.api.mailchimp.com');
    assert.equal(url.pathname, '/3.0/reports');
    assert.equal(url.searchParams.get('since_send_time'), '2026-12-01T00:00:00.000Z');
    assert.equal(url.searchParams.get('before_send_time'), '2026-12-02T00:00:00.000Z');
    assert.equal(options.headers.authorization, 'Basic ' + Buffer.from('inheriti:synthetic-key').toString('base64'));
    return Response.json({ total_items: 1, reports: [
      { clicks: { clicks_total: 9 }, bounces: { hard_bounces: 2, soft_bounces: 3 }, unsubscribed: 1, private: 'ignored' },
    ] });
  }, now);
  assert.deepEqual(digest, { reportDate: '2026-12-01', campaigns: 1, clicks: 9, bounces: 5, unsubscribes: 1 });
});

test('rejects incomplete reports and keeps vendor errors private', async () => {
  await assert.rejects(campaignDigest(env, async () => Response.json({ total_items: 101, reports: [] }), now), /complete report/);
  await assert.rejects(campaignDigest(env, async () => { throw new Error(env.MAILCHIMP_API_KEY); }, now),
    /did not return a complete report/);
  await assert.rejects(campaignDigest({ ...env, MARKETING_REPORT_DATE: '2026-02-30' }), /valid UTC date/);
});
