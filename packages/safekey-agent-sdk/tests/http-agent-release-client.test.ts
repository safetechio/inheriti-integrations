import { createHash, generateKeyPairSync, randomBytes, verify } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
  AgentInstallation, AgentReleaseRequest, CommandBus, HttpAgentReleaseClient, Id,
  ListAssignedReleaseRequestsQuery, ListAssignedReleaseRequestsQueryHandler, ListAssignedReleaseRequestsUseCase,
  CustodyMaterial, NodeCustodianShareEnvelope, NodeCustodyEncryption, NodeInstallationIdentity, QueryBus,
  ReceiveCustodianShareCommand, ReceiveCustodianShareCommandHandler, ReceiveCustodianShareUseCase, RecordReleaseDecisionCommand, RecordReleaseDecisionCommandHandler,
  RecordReleaseDecisionUseCase, SealedOrganizationKey, StoreCustodyClaim,
} from '../src/index.js';
import { SqliteCustodyStore } from '../src/modules/custody/infrastructure/sqlite-custody-store.js';
import type { ReleaseRequestData } from '../src/index.js';

describe('SafeKey Agent release decisions', () => {
  const tenantId = new Id(Id.generate());
  const memberId = new Id(Id.generate());
  const installationId = new Id(Id.generate());
  const installation = new AgentInstallation(tenantId, memberId, installationId, 2);
  const signing = generateKeyPairSync('ed25519');
  const wrapping = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const identity = new NodeInstallationIdentity(signing.privateKey, wrapping.privateKey);
  const destinationFingerprint = 'a'.repeat(64);
  const nonce = Buffer.alloc(32, 7).toString('base64url');
  const endpoint = `https://business-api-dev.inheriti.com/integrations/v1/safekey-agent-installations/${installationId.value}/release-requests`;
  const after = new Id('10000000-0000-4000-8000-000000000001');
  const release: ReleaseRequestData = {
    id: '20000000-0000-4000-8000-000000000001',
    tenantId: tenantId.value, memberId: memberId.value, installationId: installationId.value,
    installationRevision: 2, grantId: Id.generate(), grantRevision: 3,
    connectionId: Id.generate(), connectionRevision: 4, jobId: Id.generate(),
    planId: Id.generate(), revealId: Id.generate(), materialVersion: '7',
    stage: 'CUSTODIAN_SHARE', status: 'REQUESTED', destinationFingerprint, nonce, expiresAt: '2099-01-01T00:00:00.000Z',
  };

  const scopeDigest = createHash('sha256').update(JSON.stringify([
    'inheriti.safekey-agent.release-context.v1', release.id, release.tenantId, release.memberId,
    release.installationId, release.installationRevision, release.grantId, release.grantRevision, release.connectionId,
    release.connectionRevision, release.jobId, release.planId, release.revealId, release.materialVersion,
    release.stage, release.destinationFingerprint, release.nonce, release.expiresAt,
  ]), 'utf8').digest('hex');

  it('signs the cursor and the complete decision challenge through the SDK buses', async () => {
    const request = vi.fn<typeof fetch>().mockImplementation(async (url, init) => {
      const action = String(url) === endpoint ? 'list' : 'decide';
      expect(String(url)).toBe(action === 'list' ? endpoint : `${endpoint}/${release.id}/decision`);
      expect(init).toMatchObject({ method: 'POST', cache: 'no-store', credentials: 'omit', redirect: 'error' });
      const body = JSON.parse(String(init?.body));
      const { signature, observedAt, ...fields } = body;
      expect(fields).toEqual({
        tenantId: release.tenantId, memberId: release.memberId, revision: 2,
        ...(action === 'list' ? { after: after.value } : {
          approved: false, nonce, materialVersion: '7', destinationFingerprint, scopeDigest,
        }),
      });
      const isList = action === 'list';
      const transcript = Buffer.from(JSON.stringify([
        'inheriti.safekey-agent.release.v1', action, release.tenantId, release.memberId,
        release.installationId, 2, observedAt, isList ? null : release.id, isList ? null : false,
        isList ? after.value : null, isList ? null : nonce, isList ? null : '7', isList ? null : destinationFingerprint,
        isList ? null : scopeDigest,
      ]));
      expect(verify(null, transcript, signing.publicKey, Buffer.from(signature, 'base64url'))).toBe(true);
      return Response.json(isList ? { ok: true, result: { items: [release], nextCursor: release.id } } : { ok: true });
    });
    const client = new HttpAgentReleaseClient('dev', installation, identity, request);
    const queryBus = new QueryBus();
    queryBus.register(ListAssignedReleaseRequestsQuery, new ListAssignedReleaseRequestsQueryHandler(new ListAssignedReleaseRequestsUseCase(client)));
    const commandBus = new CommandBus();
    commandBus.register(RecordReleaseDecisionCommand, new RecordReleaseDecisionCommandHandler(new RecordReleaseDecisionUseCase(client)));

    const page = await queryBus.ask(new ListAssignedReleaseRequestsQuery(after.value));
    expect(page).toEqual({ items: [release], nextCursor: release.id });
    const [item] = page.items;
    if (!item) throw new Error('Missing test result.');
    await expect(commandBus.execute(new RecordReleaseDecisionCommand(item, false))).resolves.toBeUndefined();
  });

  it('binds the displayed plan, job, stage and expiry even when the request and challenge are unchanged', async () => {
    const request = vi.fn<typeof fetch>().mockImplementation(async (_url, init) => {
      const body = JSON.parse(String(init?.body));
      return Response.json({ ok: body.scopeDigest === scopeDigest }, { status: body.scopeDigest === scopeDigest ? 200 : 403 });
    });
    const client = new HttpAgentReleaseClient('dev', installation, identity, request);
    await expect(client.decide(AgentReleaseRequest.from(release), true)).resolves.toBeUndefined();
    for (const change of [
      { planId: Id.generate() },
      { jobId: Id.generate() },
      { stage: 'ORGANISATION_KEY' as const },
      { expiresAt: '2099-01-01T00:00:01.000Z' },
    ]) {
      await expect(client.decide(AgentReleaseRequest.from({ ...release, ...change }), true)).rejects.toThrow('HTTP 403');
    }
  });

  it('signs Agent authentication and rejects a different signing destination', async () => {
    const fingerprint = createHash('sha256').update(signing.publicKey.export({ type: 'spki', format: 'der' })).digest('hex');
    const challenge: ReleaseRequestData = { ...release, stage: 'AGENT_AUTHENTICATION', destinationFingerprint: fingerprint };
    const fetch = vi.fn<typeof globalThis.fetch>().mockImplementation(async (url, init) => {
      if (String(url) === endpoint) return Response.json({ ok: true, result: { items: [challenge] } });
      const { observedAt, signature, scopeDigest } = JSON.parse(String(init?.body));
      expect(scopeDigest).toBe(createHash('sha256').update(JSON.stringify([
        'inheriti.safekey-agent.release-context.v1', challenge.id, challenge.tenantId, challenge.memberId,
        challenge.installationId, challenge.installationRevision, challenge.grantId, challenge.grantRevision,
        challenge.connectionId, challenge.connectionRevision, challenge.jobId, challenge.planId,
        challenge.revealId, challenge.materialVersion, 'AGENT_AUTHENTICATION', fingerprint, challenge.nonce, challenge.expiresAt,
      ])).digest('hex'));
      expect(verify(null, Buffer.from(JSON.stringify([
        'inheriti.safekey-agent.release.v1', 'decide', challenge.tenantId, challenge.memberId,
        challenge.installationId, 2, observedAt, challenge.id, true, null, nonce, '7', fingerprint, scopeDigest,
      ])), signing.publicKey, Buffer.from(signature, 'base64url'))).toBe(true);
      return Response.json({ ok: true });
    });
    const client = new HttpAgentReleaseClient('dev', installation, identity, fetch);
    const { items: [request] } = await client.list();
    if (!request) throw new Error('Missing authentication challenge.');
    await expect(client.decide(request, true)).resolves.toBeUndefined();
    const mismatched = AgentReleaseRequest.from({ ...challenge, destinationFingerprint });
    await expect(client.decide(mismatched, true)).rejects.toThrow('another signing key');
    expect(fetch).toHaveBeenCalledTimes(2);

    const otherIdentity = { signChallenge: identity.signChallenge.bind(identity) };
    const signingOnlyClient = new HttpAgentReleaseClient('dev', installation, otherIdentity, fetch);
    await expect(signingOnlyClient.list()).rejects.toThrow('another signing key');
  });

  it('restores an approved request after reconnecting', async () => {
    const approved = { ...release, status: 'APPROVED' };
    const request = vi.fn<typeof fetch>().mockResolvedValue(Response.json({
      ok: true, result: { items: [approved] },
    }));
    const client = new HttpAgentReleaseClient('dev', installation, identity, request);

    const page = await client.list();
    expect(page.items[0]?.toPrimitives()).toEqual(approved);
  });

  it('stops sending release material when the policy window closes between attempts', async () => {
    const model = AgentReleaseRequest.from({
      ...release, stage: 'ORGANISATION_KEY', status: 'APPROVED', materialId: Id.generate(),
    });
    const send = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ ok: true, result: { confirmed: false } }));
    const canDeliver = vi.fn().mockResolvedValueOnce(true).mockResolvedValueOnce(false);
    const client = new HttpAgentReleaseClient('dev', installation, identity, send, canDeliver);

    expect(await client.deliverOrganizationKey(model, new SealedOrganizationKey(Buffer.alloc(256)))).toBe(false);
    expect(canDeliver).toHaveBeenCalledTimes(2);
    expect(send).toHaveBeenCalledOnce();
  });

  it.each(['APPROVED', 'COMMITTED'] as const)(
    'confirms the signed share claim from durable custody after reconnecting in %s',
    async status => {
      const data: ReleaseRequestData = {
        ...release, stage: 'CUSTODIAN_SHARE_CLAIM', status,
        ...(status === 'COMMITTED' && { expiresAt: '2000-01-01T00:00:00.000Z' }),
        materialId: Id.generate(), destinationFingerprint: identity.fingerprints.wrapping,
      };
      const model = AgentReleaseRequest.from(data);
      const claim = model.toCustodianShareClaim();
      const material = new CustodyMaterial(Buffer.alloc(4096, 0x5a));
      const envelope = new NodeCustodianShareEnvelope().seal(claim, material, identity.publicKeys.wrappingPublicKey);
      const digest = createHash('sha256').update(JSON.stringify([
        'inheriti.safekey-agent.release-context.v1', data.id, data.tenantId, data.memberId,
        data.installationId, data.installationRevision, data.grantId, data.grantRevision, data.connectionId,
        data.connectionRevision, data.jobId, data.planId, data.revealId, data.materialVersion,
        data.stage, data.destinationFingerprint, data.nonce, data.expiresAt, data.materialId,
      ])).digest('hex');
      const key = randomBytes(32);
      const directory = mkdtempSync(join(tmpdir(), 'safekey-release-share-'));
      const path = join(directory, 'custody.sqlite');
      const store = new SqliteCustodyStore(path);
      const encryption = new NodeCustodyEncryption({
        current: async () => ({ version: 'test-v1', key }), byVersion: async () => key,
      });
      try {
        const request = vi.fn<typeof fetch>().mockImplementation(async (url, init) => {
          const action = String(url).endsWith('/receive') ? 'receive' : 'confirm';
          expect(String(url)).toBe(`${endpoint}/${data.id}/${action}`);
          const { observedAt, signature, ...proof } = JSON.parse(String(init?.body));
          expect(proof).toEqual({
            tenantId: data.tenantId, memberId: data.memberId, revision: data.installationRevision,
            nonce: data.nonce, materialVersion: data.materialVersion,
            destinationFingerprint: data.destinationFingerprint, scopeDigest: digest,
          });
          const transcript = Buffer.from(JSON.stringify([
            'inheriti.safekey-agent.release.v1', action, data.tenantId, data.memberId, data.installationId,
            data.installationRevision, observedAt, data.id, null, null, data.nonce, data.materialVersion,
            data.destinationFingerprint, digest,
          ]));
          expect(verify(null, transcript, signing.publicKey, Buffer.from(signature, 'base64url'))).toBe(true);
          if (action === 'receive') return Response.json({ ok: true, result: { envelope: envelope.toPrimitives() } });

          const disk = new SqliteCustodyStore(path);
          try {
            const record = await disk.read(claim);
            expect(record?.confirmation).toBe('pending');
            if (!record) throw new Error('Missing durable custody record.');
            const received = await encryption.open(claim, record);
            try {
              expect(received.equals(material)).toBe(true);
            } finally {
              received.clear();
            }
          } finally {
            disk.close();
          }
          if (request.mock.calls.length === 2) return Response.json({ ok: false }, { status: 503 });
          return Response.json({ ok: true });
        });
        const client = new HttpAgentReleaseClient('dev', installation, identity, request);
        const commandBus = new CommandBus();
        const useCase = new ReceiveCustodianShareUseCase(client, identity, new StoreCustodyClaim(store, encryption), store);
        commandBus.register(ReceiveCustodianShareCommand, new ReceiveCustodianShareCommandHandler(useCase));

        await expect(commandBus.execute(new ReceiveCustodianShareCommand(data))).rejects.toThrow('HTTP 503');
        await commandBus.execute(new ReceiveCustodianShareCommand({ ...data, status: 'COMMITTED' }));
        await commandBus.execute(new ReceiveCustodianShareCommand({ ...data, status: 'COMMITTED' }));

        expect((await store.read(claim))?.confirmation).toBe('confirmed');
        expect(request.mock.calls.map(([url]) => String(url).split('/').at(-1))).toEqual(['receive', 'confirm', 'confirm']);
      } finally {
        material.clear();
        store.close();
        rmSync(directory, { recursive: true, force: true });
      }
    },
  );

  it('rejects mismatched installations, invalid cursors and expired decisions', async () => {
    const request = vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json({
      ok: true, result: { items: [{ ...release, installationRevision: 1 }] },
    })).mockResolvedValueOnce(Response.json({
      ok: true, result: { items: [release], nextCursor: after.value },
    }));
    const client = new HttpAgentReleaseClient('dev', installation, identity, request);

    await expect(client.list()).rejects.toThrow('another installation');
    await expect(client.list()).rejects.toThrow('Invalid release request cursor');
    await expect(client.decide(AgentReleaseRequest.from({
      ...release, expiresAt: '2000-01-01T00:00:00.000Z',
    }), true)).rejects.toThrow('has expired');
    expect(request).toHaveBeenCalledTimes(2);
    expect(() => new HttpAgentReleaseClient('http://business.example' as never, installation, identity, request)).toThrow('environment');
  });
});
