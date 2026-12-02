import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { campaign } from './campaign.mjs';

const env = {
  MAILCHIMP_DATA_CENTER: 'us1',
  MAILCHIMP_TEST_AUDIENCE_ID: 'testaudience',
  MAILCHIMP_DRAFT_API_KEY: 'synthetic-draft',
  MAILCHIMP_SEND_API_KEY: 'synthetic-send',
};
const sample = fileURLToPath(new URL('./campaign.sample.json', import.meta.url));

test('prepares draft content and checks readiness without sending', async () => {
  const requests = [];
  const report = [];
  const result = await campaign(['draft', sample], env, async (url, options) => {
    requests.push([options.method, new URL(url).pathname]);
    assert.equal(options.headers.authorization, 'Bearer synthetic-draft');
    if (options.method === 'POST') {
      assert.equal(JSON.parse(options.body).recipients.list_id, 'testaudience');
      return Response.json({ id: 'draft123' });
    }
    return Response.json({ is_ready: false });
  }, update => report.push(update));
  assert.deepEqual(requests, [
    ['POST', '/3.0/campaigns'],
    ['PUT', '/3.0/campaigns/draft123/content'],
    ['GET', '/3.0/campaigns/draft123/send-checklist'],
  ]);
  assert.deepEqual(report, [{ campaignId: 'draft123', draftCreated: true }]);
  assert.deepEqual(result, { campaignId: 'draft123', ready: false });
});

test('requires the separate send credential, matching audience and a ready checklist', async () => {
  await assert.rejects(campaign(['send', 'draft123'], { ...env, MAILCHIMP_SEND_API_KEY: '' },
    () => assert.fail('Unexpected outbound request')), /credential is unavailable/u);
  const request = (audience, ready) => async (url, options) => {
    assert.equal(options.headers.authorization, 'Bearer synthetic-send');
    if (url.endsWith('send-checklist')) return Response.json({ is_ready: ready });
    assert.equal(options.method, 'GET');
    return Response.json({ id: 'draft123', type: 'regular', status: 'save', recipients: { list_id: audience } });
  };
  await assert.rejects(campaign(['send', 'draft123'], env, request('wrong', true)), /different audience/u);
  await assert.rejects(campaign(['send', 'draft123'], env, request('testaudience', false)), /still requires review/u);
  const result = await campaign(['send', 'draft123'], env, async (url, options) => {
    if (options.method === 'POST') {
      assert.ok(url.endsWith('/draft123/actions/send'));
      return new Response(null, { status: 204 });
    }
    return request('testaudience', true)(url, options);
  });
  assert.deepEqual(result, { campaignId: 'draft123', sendAccepted: true });
});
