import { createHash } from 'node:crypto';

const queueCollection = 'automationLeadQueue';
const consentFields = ['email', 'firstName', 'lastName', 'company', 'phone'];

function required(value, name) {
  if (typeof value !== 'string' || value.length === 0) throw new Error(`Missing ${name}.`);
  return value;
}

export function stableQueueId(eventId, leadId) {
  required(eventId, 'event ID');
  required(leadId, 'lead ID');
  return createHash('sha256').update(`${eventId}\0${leadId}`).digest('hex');
}

function leadFromEvent(event) {
  const eventId = required(event?.id, 'event ID');
  const leadId = required(event?.leadId ?? event?.data?.leadId ?? event?.data?.id, 'lead ID');
  const source = event?.data ?? {};
  const payload = Object.fromEntries(consentFields.filter(field => typeof source[field] === 'string').map(field => [field, source[field]]));
  const optedIn = source.marketingOptIn === true || source.consent === true;
  return { eventId, leadId, payload, optedIn };
}

/**
 * Adapter contract for Firestore: transaction.get/set must provide create-once
 * semantics for a document. Replays can dispatch again until the lead is complete.
 */
export async function enqueueLead(event, firestore, dispatch) {
  const lead = leadFromEvent(event);
  const id = stableQueueId(lead.eventId, lead.leadId);
  if (!lead.optedIn) return { queueId: id, created: false, dispatched: false, skipped: true };
  const decision = await firestore.runTransaction(async transaction => {
    const ref = firestore.collection(queueCollection).doc(id);
    const snapshot = await transaction.get(ref);
    const current = snapshot.exists ? snapshot.data() : undefined;
    if (current?.status === 'DONE') return { created: false, dispatch: false };
    transaction.set(ref, current ? {
      dispatchAttempts: (current.dispatchAttempts ?? 0) + 1,
      dispatchStartedAt: new Date().toISOString(),
    } : {
      eventId: lead.eventId,
      leadId: lead.leadId,
      payload: lead.payload,
      status: 'QUEUED',
      attempts: 0,
      dispatchAttempts: 1,
      createdAt: new Date().toISOString(),
    }, { merge: true });
    return { created: !snapshot.exists, dispatch: true };
  });
  if (!decision.dispatch) return { queueId: id, created: decision.created, dispatched: false };
  try {
    await dispatch({ queueId: id });
    await firestore.collection(queueCollection).doc(id).update({ dispatchedAt: new Date().toISOString() });
    return { queueId: id, created: decision.created, dispatched: true };
  } catch {
    await firestore.collection(queueCollection).doc(id).update({ lastDispatchFailureAt: new Date().toISOString() });
    throw new Error('Lead queue dispatch failed; the queued record is retryable.');
  }
}

async function claimQueueItem(firestore, document, now) {
  const leaseId = `${document.id}:${now.getTime()}:${Math.random().toString(16).slice(2)}`;
  return firestore.runTransaction(async transaction => {
    const ref = firestore.collection(queueCollection).doc(document.id);
    const snapshot = await transaction.get(ref);
    if (!snapshot.exists) return undefined;
    const item = snapshot.data();
    const leaseExpired = item.status === 'PROCESSING' && Date.parse(item.leaseExpiresAt ?? '') <= now.getTime();
    if (item.status === 'DONE' || (item.status === 'PROCESSING' && !leaseExpired)) return undefined;
    if (item.status !== 'QUEUED' && !leaseExpired) return undefined;
    const claimed = { ...item, status: 'PROCESSING', leaseId, leaseExpiresAt: new Date(now.getTime() + 60_000).toISOString() };
    transaction.set(ref, claimed, { merge: true });
    return claimed;
  });
}

export async function processLeadBatch({ firestore, request = fetch, env = process.env, now = new Date(), queueId }) {
  const limit = Number(env.WORKER_BATCH_SIZE ?? 10);
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100) throw new Error('WORKER_BATCH_SIZE must be an integer from 1 to 100.');
  const endpoint = new URL(required(env.CRM_ENDPOINT_URL, 'CRM endpoint URL'));
  if (endpoint.username || endpoint.password || (endpoint.protocol !== 'https:' &&
      (endpoint.protocol !== 'http:' || !['127.0.0.1', 'localhost', '[::1]'].includes(endpoint.hostname)))) {
    throw new Error('Use an HTTPS endpoint or a loopback HTTP test receiver.');
  }
  const apiKey = required(env.CRM_API_KEY, 'CRM API key');
  const snapshot = queueId
    ? { docs: [{ id: queueId, ref: firestore.collection(queueCollection).doc(queueId) }] }
    : await firestore.collection(queueCollection).where('status', '==', 'QUEUED').orderBy('createdAt').limit(limit).get();
  const results = [];
  for (const document of snapshot.docs) {
    const item = await claimQueueItem(firestore, document, now);
    if (!item) continue;
    try {
      const response = await request(endpoint.href, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${apiKey}`, 'idempotency-key': document.id },
        body: JSON.stringify({ eventId: item.eventId, leadId: item.leadId, lead: item.payload }),
        redirect: 'error',
        signal: AbortSignal.timeout(15_000),
      });
      if (!response.ok) throw new Error('CRM request failed');
      const finalized = await firestore.runTransaction(async transaction => {
        const ref = firestore.collection(queueCollection).doc(document.id);
        const snapshot = await transaction.get(ref);
        if (!snapshot.exists || snapshot.data().status !== 'PROCESSING' || snapshot.data().leaseId !== item.leaseId) return false;
        transaction.set(ref, { status: 'DONE', processedAt: now.toISOString(), leaseId: null, leaseExpiresAt: null }, { merge: true });
        return true;
      });
      if (finalized) results.push({ queueId: document.id, status: 'DONE' });
    } catch {
      await firestore.runTransaction(async transaction => {
        const ref = firestore.collection(queueCollection).doc(document.id);
        const snapshot = await transaction.get(ref);
        if (snapshot.exists && snapshot.data().status === 'PROCESSING' && snapshot.data().leaseId === item.leaseId) {
          transaction.set(ref, { status: 'QUEUED', attempts: (item.attempts ?? 0) + 1, lastAttemptAt: now.toISOString(), leaseId: null, leaseExpiresAt: null }, { merge: true });
        }
      });
      throw new Error('CRM delivery failed; Cloud Run should retry the job.');
    }
  }
  return results;
}
