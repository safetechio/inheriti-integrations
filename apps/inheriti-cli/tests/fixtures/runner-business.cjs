const assert = require('node:assert/strict');
const { verify } = require('node:crypto');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');

const planId = '02f2f0ad-0c54-4f71-a0f3-e5d85f68bf70';
const tenantId = 'aaf062d7-9de6-4955-9f42-c14ff736dd9f';
const jobId = '9f3c4b28-33ed-42ae-a340-537880f7708b';
const revealId = '0d4a0a1e-7dc9-4efc-9e04-8bfdd3839960';
const expiresAt = new Date(Date.now() + 90000).toISOString();
const ok = result => Response.json({ ok: true, result });
let idempotencyKey;
let workloadId;
let mismatch = false;
let reconstructed = false;
let closed = false;
const releases = new Map();
const confirmed = [];
const material = JSON.parse(readFileSync(join(__dirname, 'material.json'), 'utf8'));
const { createHash, createPublicKey, randomBytes } = require('node:crypto');

globalThis.fetch = async (input, request) => {
  const url = new URL(input);
  assert.equal(url.origin, 'http://business.localhost:3400');
  const path = url.pathname;
  if (path === '/automation/jobs') {
    const { proof, connectionId } = JSON.parse(request.body);
    workloadId = connectionId;
    const [header, claims, signature] = proof.split('.');
    assert(verify(null, Buffer.from(header + '.' + claims), readFileSync(join(__dirname, 'public.pem')), Buffer.from(signature, 'base64url')));
    assert.equal(JSON.parse(Buffer.from(claims, 'base64url')).sub, connectionId);
    if (process.env.TEST_SCOPE === 'offline') throw new TypeError('Simulated network outage');
    if (!['mismatch', 'authorized'].includes(process.env.TEST_SCOPE)) {
      console.log('SIGNED_REQUEST_DENIED');
      return Response.json({ ok: false }, { status: 403 });
    }
    return ok({ jobId, expiresAt, sessionToken: 'test-job-token' });
  }
  assert.equal(new Headers(request.headers).get('authorization'), 'Bearer test-job-token');
  if (path === '/automation/jobs/end') {
    if (closed && reconstructed && confirmed.length === 2) console.log('AUTHORIZED_JOB_ENDED');
    if (mismatch) console.log('MISMATCHED_JOB_ENDED');
    return ok({});
  }
  const session = { id: revealId, idempotencyKey, applicationId: 'app', environment: 'TEST',
    planId, mode: 'DIRECT', stage: reconstructed ? 'ACTIONS_OPEN' : 'AUTHORIZED', materialVersion: '1', expiresAt,
    createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() };
  if (path === '/automation/reveals/plans/' + planId) return ok({
    id: planId, name: 'Plan', status: 'ACTIVE', createdAt: new Date().toISOString(),
    assetSummary: { count: 1, types: ['USER-PSWD'], names: ['Payments'] },
    governance: { mode: 'DIRECT', minimumApprovals: 0 },
    participantSummary: { owners: 1, mergers: 0, moderators: 0 }, authentication: [],
    assets: [{ id: 'asset-1', code: 'stripe', type: 'USER-PSWD', name: 'Payments', isBinary: false, fieldNames: ['key'] }],
    participants: [{ id: 'owner-1', displayName: 'Owner', relationships: ['OWNER'], lifecycle: 'ACTIVE' }],
    revealPolicy: { masterKeyRelease: 'REQUIRED', custodian: 'FORCE' }, source: { kind: 'NATIVE' },
  });
  if (path.endsWith('/material/key-reference')) return ok({
    planId, tenantId, masterKeyWrapped: true, custodyProvider: 'SAFEKEY_AGENT',
    sourceReference: { planId, system: 'INHERITI_BUSINESS', contextId: tenantId },
  });
  if (path === '/automation/reveals') {
    idempotencyKey = JSON.parse(request.body).idempotencyKey;
    return new Response(null, { status: 201 });
  }
  if (path === '/automation/reveals/by-key/' + idempotencyKey || path === '/automation/reveals/' + revealId) return ok(session);
  if (path === '/automation/reveals/' + revealId + '/agent-material-scope') {
    if (process.env.TEST_SCOPE === 'authorized') {
      const { Id } = await import('@safetech/safekey-agent-sdk');
      return ok({ tenantId, jobId, organisationKeyClaimId: Id.generate(), custodianShareClaimId: Id.generate(),
        custodianShareId: material.custodian.id });
    }
    mismatch = true;
    return ok({ tenantId, jobId: revealId });
  }
  if (path.endsWith('/requests') || path.endsWith('/release-requests')) {
    const { AgentReleaseRequest, CustodyMaterial, Id, NodeCustodianShareEnvelope, NodeOrganizationKeyReleaseEnvelope }
      = await import('@safetech/safekey-agent-sdk');
    const { requestId, custodyClaimId, destinationPublicKey } = JSON.parse(request.body);
    const share = path.endsWith('/release-requests');
    const fingerprint = createHash('sha256').update(createPublicKey(destinationPublicKey).export({ format: 'der', type: 'spki' })).digest('hex');
    const scope = { id: requestId, materialId: custodyClaimId, tenantId, jobId, revealId, planId,
      memberId: Id.generate(), installationId: Id.generate(), grantId: Id.generate(), connectionId: workloadId,
      installationRevision: 1, grantRevision: 1, connectionRevision: 1, materialVersion: '1',
      stage: share ? 'CUSTODIAN_SHARE' : 'ORGANISATION_KEY', status: 'APPROVED',
      destinationFingerprint: fingerprint, nonce: randomBytes(32).toString('base64url'), expiresAt };
    const release = AgentReleaseRequest.from(scope);
    const bytes = new CustodyMaterial(Buffer.from(share ? material.custodian.data : material.master));
    const sealed = share
      ? Buffer.from(JSON.stringify(new NodeCustodianShareEnvelope().sealForRelease(release, new Id(material.custodian.id), bytes, destinationPublicKey).toPrimitives()))
      : Buffer.from(new NodeOrganizationKeyReleaseEnvelope().seal(release, bytes, destinationPublicKey).toBytes());
    bytes.clear();
    const result = { request: scope, custodianShareId: material.custodian.id };
    releases.set(path + '/' + requestId, { ...result, request: { ...scope, status: 'COMMITTED' }, envelope: sealed.toString('base64url') });
    return ok(result);
  }
  if (path.endsWith('/receive')) return ok(releases.get(path.slice(0, -8)));
  if (path.endsWith('/confirm')) {
    confirmed.push(releases.get(path.slice(0, -8)).request.id);
    return ok({});
  }
  if (path.endsWith('/agent-material')) {
    assert.deepEqual(JSON.parse(request.body), { organisationKeyRequestId: confirmed[0], custodianShareRequestId: confirmed[1] });
    return ok({ planId, tenantId, mergeThreshold: 2, masterKeyWrapped: true, planKey: material.planKey,
      shares: material.shares, verifiedStorageLayerTypes: [], sourceReference: { planId, system: 'INHERITI_BUSINESS', contextId: tenantId } });
  }
  if (path.endsWith('/reconstruction')) {
    reconstructed = true;
    return ok({ ...session, stage: 'ACTIONS_OPEN' });
  }
  if (path.endsWith('/actions') || path.endsWith('/outcome')) return ok({ id: 'action-1' });
  if (path.endsWith('/close')) {
    closed = true;
    return ok({ ...session, stage: 'CLOSED' });
  }
  console.log('UNEXPECTED_REQUEST');
  throw new Error('Unexpected test request');
};
