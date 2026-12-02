import assert from 'node:assert/strict';
import { test } from 'node:test';
import { enqueueLead, processLeadBatch, stableQueueId } from './lead-sync.mjs';

test('reuses one queue record across deliveries and retains completion when a dispatch response is lost', async () => {
  const records = new Map();
  const firestore = {
    collection: () => ({ doc: id => ({ id, update: async patch => records.set(id, { ...records.get(id), ...patch }) }) }),
    runTransaction: async callback => callback({ get: async ref => ({ exists: records.has(ref.id), data: () => records.get(ref.id) }), set: (ref, value) => records.set(ref.id, { ...records.get(ref.id), ...value }) }),
  };
  const event = { id: 'event-1', data: { id: 'lead-7', email: 'lead@example.test', marketingOptIn: true } };
  let dispatches = 0;
  const first = await enqueueLead(event, firestore, async () => { dispatches++; });
  const second = await enqueueLead(event, firestore, async () => { dispatches++; });
  assert.equal(first.queueId, second.queueId);
  assert.equal(first.created, true);
  assert.equal(second.dispatched, true);
  assert.equal(dispatches, 2);
  await assert.rejects(enqueueLead(event, firestore, async () => {
    records.get(first.queueId).status = 'DONE';
    throw new Error('Dispatch response was lost.');
  }), /dispatch failed/);
  assert.equal(records.get(first.queueId).status, 'DONE');
  assert.equal((await enqueueLead(event, firestore, async () => assert.fail('Completed lead must not dispatch'))).dispatched, false);
});

test('processes a bounded batch and keeps failed CRM deliveries retryable', async () => {
  const item = { eventId: 'event-1', leadId: 'lead-7', payload: { email: 'lead@example.test' }, status: 'QUEUED', attempts: 0 };
  const ref = { id: 'queue-1', update: async patch => Object.assign(item, patch) };
  const firestore = {
    collection: () => ({ doc: id => ({ id, ref, update: async patch => Object.assign(item, patch) }), where: () => ({ orderBy: () => ({ limit: () => ({ get: async () => ({ docs: [{ id: ref.id, ref }] }) }) }) }) }),
    runTransaction: async callback => callback({ get: async () => ({ exists: true, data: () => item }), set: (_ref, value) => Object.assign(item, value) }),
  };
  await assert.rejects(processLeadBatch({ firestore, env: { CRM_ENDPOINT_URL: 'https://crm.test/leads', CRM_API_KEY: 'synthetic', WORKER_BATCH_SIZE: '1' }, request: async () => Response.json({}, { status: 503 }), now: new Date('2026-12-02T00:00:00Z') }), /Cloud Run should retry/);
  assert.equal(item.status, 'QUEUED');
  assert.equal(item.attempts, 1);
});

test('uses a stable CRM idempotency key and does not process a completed record again', async () => {
  const item = { eventId: 'event-1', leadId: 'lead-7', payload: {}, status: 'QUEUED', attempts: 0 };
  const ref = { id: 'queue-1', update: async patch => Object.assign(item, patch) };
  const firestore = { collection: () => ({ doc: () => ({ id: ref.id, update: ref.update }), where: () => ({ orderBy: () => ({ limit: () => ({ get: async () => ({ docs: [{ id: ref.id, ref }] }) }) }) }) }), runTransaction: async callback => callback({ get: async () => ({ exists: true, data: () => item }), set: (_ref, value) => Object.assign(item, value) }) };
  let calls = 0;
  const request = async (_url, options) => { calls++; assert.equal(options.headers['idempotency-key'], 'queue-1'); return Response.json({ ok: true }); };
  await processLeadBatch({ firestore, request, env: { CRM_ENDPOINT_URL: 'https://crm.test', CRM_API_KEY: 'synthetic' } });
  assert.equal(item.status, 'DONE');
  await processLeadBatch({ firestore, request, env: { CRM_ENDPOINT_URL: 'https://crm.test', CRM_API_KEY: 'synthetic' } });
  assert.equal(calls, 1);
});

test('skips non-opt-in leads and keeps the trigger path lead ID authoritative', async () => {
  const firestore = { runTransaction: async () => { throw new Error('must not enqueue'); } };
  const result = await enqueueLead({ id: 'event-2', leadId: 'path-lead', data: { leadId: 'payload-lead', email: 'lead@example.test' } }, firestore, async () => {});
  assert.equal(result.skipped, true);
  assert.equal(result.queueId, stableQueueId('event-2', 'path-lead'));
});
