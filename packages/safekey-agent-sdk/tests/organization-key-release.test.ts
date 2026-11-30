import { createHash, createPublicKey, generateKeyPairSync, sign, verify, type KeyObject } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import {
  AgentInstallation, AgentReleaseRequest, CustodyMaterial, DeliverCustodianShareReleaseUseCase,
  DeliverOrganizationKeyReleaseUseCase, Id, NodeCustodianShareEnvelope, NodeOrganizationKeyReleaseEnvelope,
  SealOrganizationKeyReleaseUseCase, StoredCustodyClaim,
} from '../src/index.js';

const destination = generateKeyPairSync('rsa', { modulusLength: 2048 });
const publicKey = destination.publicKey.export({ format: 'pem', type: 'spki' }).toString();
const fingerprint = createHash('sha256').update(destination.publicKey.export({ format: 'der', type: 'spki' })).digest('hex');

const scope = {
  id: Id.generate(), tenantId: Id.generate(), memberId: Id.generate(), installationId: Id.generate(), installationRevision: 4,
  grantId: Id.generate(), grantRevision: 2, connectionId: Id.generate(), connectionRevision: 3, jobId: Id.generate(),
  planId: Id.generate(), revealId: Id.generate(), materialId: Id.generate(), materialVersion: '2',
  destinationFingerprint: fingerprint, nonce: 'A'.repeat(43), expiresAt: new Date(Date.now() + 120_000).toISOString(),
  stage: 'ORGANISATION_KEY' as const, status: 'APPROVED' as const,
};
const installation = new AgentInstallation(new Id(scope.tenantId), new Id(scope.memberId), new Id(scope.installationId), 4);
const wrapping = new NodeOrganizationKeyReleaseEnvelope();
const stored = new StoredCustodyClaim('test-key', new Uint8Array(), new Uint8Array(), new Uint8Array(), 'confirmed');

describe('sealing a confirmed Organisation Key for a Job', () => {
  it('reads the exact released claim, clears the local key and binds the packet to its job and destination', async () => {
    const request = AgentReleaseRequest.from(scope);
    const material = new CustodyMaterial(Buffer.from('0123456789abcdef'.repeat(4)));
    const read = vi.fn().mockResolvedValue(stored);
    const open = vi.fn().mockResolvedValue(material);
    const useCase = new SealOrganizationKeyReleaseUseCase(installation, { read }, { open }, wrapping);

    const sealed = await useCase.execute(request, publicKey);

    expect(read.mock.calls[0]?.[0].identity).toEqual({
      organizationId: scope.tenantId, memberId: scope.memberId, installationId: scope.installationId,
      installationRevision: 4, materialKind: 'organization-key', materialId: scope.tenantId, requestId: scope.materialId,
    });
    expect(open).toHaveBeenCalledWith(read.mock.calls[0]?.[0], stored);
    expect(material.toBytes()).toEqual(new Uint8Array(64));
    expect(() => wrapping.open(request, sealed, destination.privateKey)).toThrow('must be committed');
    const committed = { ...scope, status: 'COMMITTED' as const };
    const released = AgentReleaseRequest.from(committed);
    const decoded = wrapping.open(released, sealed, destination.privateKey);
    try {
      expect(decoded).toEqual(Buffer.from('0123456789abcdef'.repeat(4), 'hex'));
    } finally {
      decoded.fill(0);
    }
    expect(() => wrapping.open(AgentReleaseRequest.from({ ...committed, jobId: Id.generate() }), sealed, destination.privateKey))
      .toThrow();
    expect(() => wrapping.open(AgentReleaseRequest.from({ ...committed, materialId: Id.generate() }), sealed, destination.privateKey))
      .toThrow();
    const other = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey;
    expect(() => wrapping.open(released, sealed, other)).toThrow('Invalid Organisation Key release destination.');
  });

  it('checks the assignment, approval and confirmation before reading plaintext', async () => {
    const read = vi.fn().mockResolvedValue(new StoredCustodyClaim(
      'test-key', new Uint8Array(), new Uint8Array(), new Uint8Array(), 'pending',
    ));
    const open = vi.fn();
    const useCase = new SealOrganizationKeyReleaseUseCase(installation, { read }, { open }, wrapping);
    await expect(useCase.execute(AgentReleaseRequest.from({ ...scope, installationRevision: 3 }), publicKey))
      .rejects.toThrow('another installation');
    await expect(useCase.execute(AgentReleaseRequest.from({ ...scope, status: 'REQUESTED' }), publicKey))
      .rejects.toThrow('approved request');
    expect(read).not.toHaveBeenCalled();
    await expect(useCase.execute(AgentReleaseRequest.from(scope), publicKey)).rejects.toThrow('unconfirmed');
    expect(open).not.toHaveBeenCalled();
  });
});

class JobDestinationProofFixture {
  private readonly identity = generateKeyPairSync('ed25519');
  private readonly trust = { tenantId: scope.tenantId, grantId: scope.grantId, planId: scope.planId };

  sign(request: AgentReleaseRequest, key: KeyObject = this.identity.privateKey): Buffer {
    return sign(null, this.challenge(request), key);
  }

  verify(request: AgentReleaseRequest, candidate: string, proof?: Buffer): string {
    request.requireCurrent(new Date());
    const { tenantId, grantId, planId, destinationFingerprint } = request.toPrimitives();
    const der = createPublicKey(candidate).export({ format: 'der', type: 'spki' });
    if (tenantId !== this.trust.tenantId || grantId !== this.trust.grantId || planId !== this.trust.planId
      || createHash('sha256').update(der).digest('hex') !== destinationFingerprint
      || !proof || !verify(null, this.challenge(request), this.identity.publicKey, proof)) {
      throw new Error('Unverified Job destination.');
    }
    return candidate;
  }

  private challenge(request: AgentReleaseRequest): Buffer {
    return Buffer.from(JSON.stringify(['inheriti.safekey-agent.job-destination.v1', request.toPrimitives()]));
  }
}

describe.each(['ORGANISATION_KEY', 'CUSTODIAN_SHARE'] as const)('independent Job destination proof for %s', stage => {
  const custodianShareId = new Id(Id.generate());
  const approved = AgentReleaseRequest.from({ ...scope, stage });
  const untrustedIdentity = generateKeyPairSync('ed25519');
  const proof = new JobDestinationProofFixture();

  class ReleaseFixture {
    readonly read = vi.fn().mockResolvedValue(stored);
    readonly open = vi.fn(async () => new CustodyMaterial(
      Buffer.from(stage === 'ORGANISATION_KEY' ? '0123456789abcdef'.repeat(4) : 'synthetic-custodian-share'),
    ));
    readonly send = vi.fn().mockResolvedValue(false);

    execute(request: AgentReleaseRequest, signature?: Buffer, destinationPublicKey = publicKey) {
      const verifiedDestination = (candidate: AgentReleaseRequest) => proof.verify(candidate, destinationPublicKey, signature);
      if (stage === 'CUSTODIAN_SHARE') {
        return new DeliverCustodianShareReleaseUseCase(installation, {
          custodianShareReleaseDestination: async candidate => ({ destinationPublicKey: verifiedDestination(candidate), custodianShareId }),
          deliverCustodianShareRelease: this.send,
        }, { read: this.read }, { open: this.open }, new NodeCustodianShareEnvelope()).execute(request);
      }
      return new DeliverOrganizationKeyReleaseUseCase({
        organizationKeyDestination: async candidate => verifiedDestination(candidate),
        deliverOrganizationKey: this.send,
      }, new SealOrganizationKeyReleaseUseCase(installation, { read: this.read }, { open: this.open }, wrapping)).execute(request);
    }
  }

  it('opens custody and sends a sealed packet with a trusted proof for this request', async () => {
    const release = new ReleaseFixture();
    await release.execute(approved, proof.sign(approved));
    expect(release.read).toHaveBeenCalledOnce();
    expect(release.open).toHaveBeenCalledOnce();
    expect(release.send).toHaveBeenCalledOnce();
  });

  const otherStage = stage === 'ORGANISATION_KEY' ? 'CUSTODIAN_SHARE' : 'ORGANISATION_KEY';
  const otherDestination = generateKeyPairSync('rsa', { modulusLength: 2048 }).publicKey;
  const changedDestination = AgentReleaseRequest.from({
    ...scope, stage,
    destinationFingerprint: createHash('sha256').update(otherDestination.export({ format: 'der', type: 'spki' })).digest('hex'),
  });
  const expired = AgentReleaseRequest.from({ ...scope, stage, expiresAt: new Date(Date.now() - 1).toISOString() });
  const wrongGrant = AgentReleaseRequest.from({ ...scope, stage, grantId: Id.generate() });
  it.each([
    { scenario: 'missing proof', request: approved },
    { scenario: 'untrusted signer', request: approved, signature: proof.sign(approved, untrustedIdentity.privateKey) },
    { scenario: 'different request', request: approved, signature: proof.sign(AgentReleaseRequest.from({ ...scope, stage, id: Id.generate() })) },
    { scenario: 'different stage', request: approved, signature: proof.sign(AgentReleaseRequest.from({ ...scope, stage: otherStage })) },
    { scenario: 'different grant', request: wrongGrant, signature: proof.sign(wrongGrant) },
    { scenario: 'different destination', request: changedDestination, signature: proof.sign(approved), candidate: otherDestination.export({ format: 'pem', type: 'spki' }).toString() },
    { scenario: 'expired request', request: expired, signature: proof.sign(expired), error: 'Release request has expired.' },
  ])('rejects $scenario before any custody read', async ({ request, signature, candidate, error }) => {
    const release = new ReleaseFixture();
    await expect(release.execute(request, signature, candidate)).rejects.toThrow(error ?? 'Unverified Job destination.');
    expect(release.read).not.toHaveBeenCalled();
    expect(release.open).not.toHaveBeenCalled();
    expect(release.send).not.toHaveBeenCalled();
  });
});

describe('Organisation Key delivery over Inheriti Business', () => {
  it('binds the signed Agent delivery to the exact ciphertext', async () => {
    const { HttpAgentReleaseClient } = await import('../src/index.js');
    const { verify, sign } = await import('node:crypto');
    const signing = generateKeyPairSync('ed25519');
    const request = AgentReleaseRequest.from(scope);
    const calls = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ ok: true, result: { destinationPublicKey: publicKey } }))
      .mockResolvedValueOnce(Response.json({ ok: false, error: 'safekey_agent_organisation_key_recipient_not_waiting' }, { status: 400 }))
      .mockResolvedValueOnce(Response.json({ ok: false, error: 'safekey_agent_organisation_key_handoff_unconfirmed' }, { status: 400 }))
      .mockResolvedValueOnce(Response.json({ ok: true, result: { confirmed: false } }))
      .mockResolvedValueOnce(Response.json({ ok: true, result: { confirmed: true } }));
    const client = new HttpAgentReleaseClient('dev', installation, {
      signChallenge: async challenge => sign(null, challenge, signing.privateKey),
    }, calls);
    const material = new CustodyMaterial(Buffer.from('0123456789abcdef'.repeat(4)));
    const sealed = wrapping.seal(request, material, publicKey);
    material.clear();

    await expect(client.organizationKeyDestination(request)).resolves.toBe(publicKey);
    await expect(client.deliverOrganizationKey(request, sealed)).resolves.toBe(true);
    const [destinationCall, firstDelivery, , , deliveryCall] = calls.mock.calls;
    expect(destinationCall?.[0]).toMatchObject({ pathname: expect.stringMatching(/organisation-key-destination$/) });
    expect(deliveryCall?.[0]).toMatchObject({ pathname: expect.stringMatching(/organisation-key-delivery$/) });
    const body = JSON.parse(String(deliveryCall?.[1]?.body));
    expect(body.envelopeDigest).toBe(createHash('sha256').update(body.envelope).digest('hex'));
    expect(JSON.parse(String(firstDelivery?.[1]?.body)).envelope).toBe(body.envelope);
    const transcript = Buffer.from(JSON.stringify([
      'inheriti.safekey-agent.release.v1', 'organisation-key-delivery', scope.tenantId, scope.memberId,
      scope.installationId, scope.installationRevision, body.observedAt, scope.id, null, null, scope.nonce,
      scope.materialVersion, scope.destinationFingerprint, body.scopeDigest, body.envelopeDigest,
    ]));
    expect(verify(null, transcript, signing.publicKey, Buffer.from(body.signature, 'base64url'))).toBe(true);
  });

  it.each(['before', 'after'] as const)('recovers when the connection drops %s packet delivery', async drop => {
    const { HttpJobOrganizationKeyReleaseClient } = await import('../src/index.js');
    const { createPublicKey } = await import('node:crypto');
    const paths: string[] = [];
    let released: typeof scope | undefined;
    let jobKey: string | undefined;
    let encrypted: string | undefined;
    let receiveAttempts = 0;
    let confirmationAttempts = 0;
    const transport = vi.fn<typeof fetch>().mockImplementation(async (url, init) => {
      const path = new URL(String(url)).pathname;
      paths.push(path);
      expect(init?.headers).toMatchObject({ Authorization: 'Bearer job-token' });
      if (path.endsWith('/requests')) {
        const body = JSON.parse(String(init?.body));
        expect(body).toMatchObject({ requestId: scope.id, custodyClaimId: scope.materialId });
        if (jobKey) expect(body.destinationPublicKey).toBe(jobKey);
        jobKey = String(body.destinationPublicKey);
        const destination = createPublicKey(jobKey);
        released = {
          ...scope, destinationFingerprint: createHash('sha256').update(destination.export({ format: 'der', type: 'spki' })).digest('hex'),
        };
        return Response.json({ ok: true, result: { request: { ...released, status: encrypted ? 'COMMITTED' : 'REQUESTED' } } });
      }
      if (path.endsWith('/receive') && released && jobKey) {
        const disconnect = ++receiveAttempts <= 2;
        if (disconnect && drop === 'before') throw new TypeError('Connection lost before delivery');
        if (!encrypted) {
          const material = new CustodyMaterial(Buffer.from('0123456789abcdef'.repeat(4)));
          const envelope = wrapping.seal(AgentReleaseRequest.from(released), material, jobKey);
          material.clear();
          encrypted = Buffer.from(envelope.toBytes()).toString('base64url');
        }
        if (disconnect && drop === 'after') throw new TypeError('Connection lost after delivery');
        return Response.json({
          ok: true, result: { request: { ...released, status: 'COMMITTED' }, envelope: encrypted },
        });
      }
      if (path.endsWith('/confirm')) {
        if (++confirmationAttempts === 1) throw new TypeError('Connection lost after confirmation');
        return Response.json({ ok: true });
      }
      throw new Error('Unexpected Organisation Key request');
    });
    const execute = new HttpJobOrganizationKeyReleaseClient('dev', transport);
    const opened = await execute.acquire({
      revealId: new Id(scope.revealId), requestId: new Id(scope.id), custodyClaimId: new Id(scope.materialId),
      tenantId: new Id(scope.tenantId), planId: new Id(scope.planId), jobId: new Id(scope.jobId), token: 'job-token',
    });
    try {
      expect(opened).toEqual(new Uint8Array(Buffer.from('0123456789abcdef'.repeat(4), 'hex')));
      expect(paths.map(path => path.split('/').at(-1))).toEqual(['requests', 'receive', 'requests', 'receive', 'requests', 'receive', 'confirm', 'confirm']);
    } finally {
      opened.fill(0);
    }
  });
});

describe('custodian share release to the Job', () => {
  it('uses the confirmed origin claim and returns a scoped committed share before confirming as the Job', async () => {
    const {
      DeliverCustodianShareReleaseUseCase, HttpJobAgentReleaseClient, NodeCustodianShareEnvelope, SealedCustodianShare,
    } = await import('../src/index.js');
    const { createPublicKey } = await import('node:crypto');
    const custodianShareId = new Id(Id.generate());
    const wrapping = new NodeCustodianShareEnvelope();
    const share = new CustodyMaterial(Buffer.from('plan-protected-custodian-shard'));
    const read = vi.fn().mockResolvedValue(stored);
    const send = vi.fn();
    let release: Record<string, unknown>;
    let publicKey = '';
    let confirmed = false;
    const transport = vi.fn<typeof fetch>().mockImplementation(async (url, init) => {
      const path = new URL(String(url)).pathname;
      if (path.endsWith('/release-requests')) {
        const body = JSON.parse(String(init?.body));
        expect(body.custodyClaimId).toBe(scope.materialId);
        publicKey = String(body.destinationPublicKey);
        release = {
          ...scope, stage: 'CUSTODIAN_SHARE',
          destinationFingerprint: createHash('sha256').update(createPublicKey(publicKey).export({ format: 'der', type: 'spki' })).digest('hex'),
        };
        return Response.json({ ok: true, result: { request: { ...release, status: 'REQUESTED' }, custodianShareId: custodianShareId.value } });
      }
      if (path.endsWith('/receive')) {
        const request = AgentReleaseRequest.from(release);
        await new DeliverCustodianShareReleaseUseCase(installation, {
          custodianShareReleaseDestination: async () => ({ destinationPublicKey: publicKey, custodianShareId }),
          deliverCustodianShareRelease: send.mockResolvedValue(false),
        }, { read }, { open: async () => share }, wrapping).execute(request);
        const sealed: ReturnType<typeof SealedCustodianShare.fromPrimitives> = send.mock.calls[0]?.[1];
        const envelope = Buffer.from(JSON.stringify(sealed.toPrimitives())).toString('base64url');
        const committed = AgentReleaseRequest.from({ ...release, status: 'COMMITTED' });
        expect(() => wrapping.openRelease(committed, new Id(Id.generate()), sealed, destination.privateKey)).toThrow();
        return Response.json({ ok: true, result: {
          request: committed.toPrimitives(), envelope, custodianShareId: custodianShareId.value,
        } });
      }
      if (path.endsWith('/confirm')) {
        confirmed = true;
        return Response.json({ ok: true });
      }
      throw new Error('Unexpected release path');
    });
    const result = await new HttpJobAgentReleaseClient('dev', transport).acquireCustodianShare({
      revealId: new Id(scope.revealId), requestId: new Id(scope.id), custodyClaimId: new Id(scope.materialId), custodianShareId,
      tenantId: new Id(scope.tenantId), planId: new Id(scope.planId), jobId: new Id(scope.jobId), token: 'job-token',
    });
    try {
      expect(result.toBytes()).toEqual(new TextEncoder().encode('plan-protected-custodian-shard'));
      expect(confirmed).toBe(true);
      expect(read.mock.calls[0]?.[0].identity).toMatchObject({ requestId: scope.materialId, materialId: custodianShareId.value });
      expect(share.toBytes().every(byte => byte === 0)).toBe(true);
    } finally {
      result.clear();
    }
  });
});
