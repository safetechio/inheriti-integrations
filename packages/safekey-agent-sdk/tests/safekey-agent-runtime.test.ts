import { constants, createHash, generateKeyPairSync, publicEncrypt } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
  AgentInstallation, AgentReleaseRequest, CustodyClaim, CustodyMaterial, Id, NodeCustodianShareEnvelope,
  NodeInstallationIdentity, ReadAgentStatusQuery, SafeKeyAgentRuntime,
  type CustodyStore, type SafeKeyAgentOptions,
} from '../src/index.js';
import { CustodyClaimBinding } from '../src/modules/custody/infrastructure/custody-claim-binding.js';
import { SqliteCustodyStore } from '../src/modules/custody/infrastructure/sqlite-custody-store.js';

const identity = new NodeInstallationIdentity(
  generateKeyPairSync('ed25519').privateKey,
  generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey,
);
const tenantId = '805c1dbc-86e5-4cb0-9891-154fcfac7de8';
const memberId = '48d0dd2e-cac4-4b61-88b3-5d4b65a12de4';
const installationId = '06453113-73df-43d7-a1ee-e8b5fcb6eddf';
const claimId = '4c56f8d4-8a73-4cd8-b2c2-f6d5bf9e6c97';
const installation = new AgentInstallation(new Id(tenantId), new Id(memberId), new Id(installationId), 1);
const active = { installationId, revision: 1, status: 'ACTIVE' };
const claim = { id: claimId, tenantId, memberId, installationId, revision: 1, status: 'REQUESTED' };

function options(fetch: typeof globalThis.fetch, loadInstallation: SafeKeyAgentOptions['loadInstallation']): SafeKeyAgentOptions {
  const custodyStore: CustodyStore = { read: vi.fn(), insertIfAbsent: vi.fn(), confirm: vi.fn() };
  return {
    environment: 'dev',
    identity,
    custodyKeyProvider: { current: vi.fn(), byVersion: vi.fn() },
    custodyStore, fetch, loadInstallation, pollIntervalMs: 5,
  };
}

describe('SafeKey Agent runtime', () => {
  it('polls a newly loaded installation and requires a local decision', async () => {
    let loaded: AgentInstallation | undefined;
    const approve = vi.fn();
    const request: typeof fetch = async (url, init) => {
      switch (new URL(String(url)).pathname.split('/').at(-1)) {
        case 'status': return Response.json({ ok: true, result: active });
        case 'list': return Response.json({ ok: true, result: {
          items: [{ ...claim, expiresAt: new Date(Date.now() + 60_000).toISOString() }],
        } });
        case 'decide':
          approve(JSON.parse(String(init?.body)).approved);
          return Response.json({ ok: true });
        case 'release-requests': return Response.json({ ok: true, result: { items: [] } });
        default: throw new Error('Unexpected endpoint');
      }
    };
    const defaults = options(request, () => loaded);
    const conservative = await SafeKeyAgentRuntime.create(defaults);
    try {
      conservative.start();
      await vi.waitFor(async () => expect(await conservative.queryBus.ask(new ReadAgentStatusQuery()))
        .toEqual({ status: 'unlinked', ready: false }));
      loaded = installation;
      await vi.waitFor(() => expect(conservative.health().ready).toBe(true));
      expect(approve).not.toHaveBeenCalled();
    } finally {
      await conservative.stop();
    }
    const runtime = await SafeKeyAgentRuntime.create({
      ...defaults, policy: { decide: input => input.kind === 'organization-key-custody' && input.claim.requestId === claimId },
    });
    try {
      runtime.start();
      await vi.waitFor(() => expect(approve).toHaveBeenCalledWith(true));
    } finally {
      await runtime.stop();
    }
  });

  it('aborts in-flight HTTP and waits for it during shutdown with only one polling loop', async () => {
    let cleanedUp = false;
    const request = vi.fn<typeof fetch>().mockImplementation((_url, init) => new Promise((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => {
        queueMicrotask(() => {
          cleanedUp = true;
          reject(init.signal?.reason);
        });
      }, { once: true });
    }));
    const runtime = await SafeKeyAgentRuntime.create(options(request, () => installation));
    try {
      runtime.start();
      runtime.start();
      await vi.waitFor(() => expect(request).toHaveBeenCalledTimes(1));
    } finally {
      await runtime.stop();
    }
    expect(cleanedUp).toBe(true);
    expect(runtime.health()).toEqual({ status: 'stopped', ready: false });
    expect(request).toHaveBeenCalledTimes(1);
  });

  it('reports safe diagnostics while degraded and clears them after recovery', async () => {
    let unhealthy = true;
    const request: typeof fetch = async url => {
      if (unhealthy) return Response.json({ error: 'Bad Request', description: 'private-value' }, {
        status: 400, headers: { 'x-request-id': 'test-request-123' },
      });
      if (new URL(String(url)).pathname.endsWith('/status')) return Response.json({ ok: true, result: active });
      return Response.json({ ok: true, result: { items: [] } });
    };
    const runtime = await SafeKeyAgentRuntime.create(options(request, () => installation));
    try {
      runtime.start();
      await vi.waitFor(() => expect(runtime.health()).toEqual({
        status: 'degraded', ready: false, lastFailure: {
          operation: 'Installation status check', status: 400, code: 'Bad Request', requestId: 'test-request-123',
        },
      }));
      unhealthy = false;
      await vi.waitFor(() => expect(runtime.health()).toEqual({ status: 'ready', ready: true }));
    } finally {
      await runtime.stop();
    }
  });

  it('retries a failed poll and recovers its readiness', async () => {
    const request = vi.fn<typeof fetch>().mockImplementation(async url => {
      if (new URL(String(url)).pathname.endsWith('/status')) return Response.json({ ok: true, result: active });
      return Response.json({ ok: true, result: { items: [] } });
    }).mockResolvedValueOnce(new Response(null, { status: 503 }));
    const runtime = await SafeKeyAgentRuntime.create(options(request, () => installation));
    try {
      runtime.start();
      await vi.waitFor(() => expect(runtime.health()).toEqual({ status: 'ready', ready: true }));
      expect(request.mock.calls.length).toBeGreaterThanOrEqual(4);
    } finally {
      await runtime.stop();
    }
  });
  it.each(['organization-key', 'share'] as const)('restarts and replays a lost %s confirmation even when policy defers new work', async materialKind => {
    const orgKey = materialKind === 'organization-key';
    const expiresAt = new Date(Date.now() + 60_000).toISOString();
    const release = AgentReleaseRequest.from({
      id: claimId, tenantId, memberId, installationId, installationRevision: 1,
      grantId: Id.generate(), grantRevision: 1, connectionId: Id.generate(), connectionRevision: 1,
      jobId: Id.generate(), planId: Id.generate(), revealId: Id.generate(), materialVersion: '1',
      stage: 'CUSTODIAN_SHARE_CLAIM', status: 'COMMITTED', materialId: Id.generate(),
      destinationFingerprint: identity.fingerprints.wrapping, nonce: Buffer.alloc(32).toString('base64url'), expiresAt,
    });
    const target = orgKey ? CustodyClaim.from({
      organizationId: tenantId, memberId, installationId, installationRevision: 1,
      requestId: claimId, materialId: tenantId, materialKind,
    }) : release.toCustodianShareClaim();
    const wrappingKey = identity.publicKeys.wrappingPublicKey;
    const material = Buffer.from('f'.repeat(64));
    const label = createHash('sha256').update('inheriti.safekey-agent.organisation-key.v1')
      .update(CustodyClaimBinding.forClaim(target)).digest();
    const packet = orgKey ? {
      sealedMaterial: publicEncrypt({
        key: wrappingKey, padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha256', oaepLabel: label,
      }, material).toString('base64url'),
    } : {
      envelope: new NodeCustodianShareEnvelope().seal(target, new CustodyMaterial(material), wrappingKey).toPrimitives(),
    };

    let remoteAcknowledged = false;
    let currentRun: 'original' | 'restarted' = 'original';
    const receives = vi.fn();
    const confirms = vi.fn();
    const request: typeof fetch = async (url, init) => {
      switch (new URL(String(url)).pathname.split('/').at(-1)) {
        case 'status': return Response.json({ ok: true, result: active });
        case 'list': return Response.json({ ok: true, result: {
          items: orgKey && !remoteAcknowledged ? [{ ...claim, status: 'HANDED_OFF', expiresAt }] : [],
        } });
        case 'release-requests': return Response.json({ ok: true, result: {
          items: !orgKey && !remoteAcknowledged ? [release.toPrimitives()] : [],
        } });
        case 'receive':
          receives();
          return Response.json({ ok: true, result: packet });
        case 'acknowledge':
        case 'confirm': {
          const body = JSON.parse(String(init?.body));
          if (orgKey) expect(body.claimId).toBe(claimId);
          else expect(body).toMatchObject({ nonce: release.toPrimitives().nonce, destinationFingerprint: identity.fingerprints.wrapping });
          confirms(currentRun);
          remoteAcknowledged = true;
          if (currentRun === 'original') throw new Error('Lost acknowledgement response');
          return Response.json({ ok: true });
        }
        default: throw new Error('Unexpected endpoint');
      }
    };
    const directory = mkdtempSync(join(tmpdir(), 'agent-runtime-receipts-'));
    const path = join(directory, 'custody.sqlite');
    const key = Buffer.alloc(32, 7);
    const defaults = {
      environment: 'dev' as const, identity, loadInstallation: () => installation,
      custodyDatabasePath: path, fetch: request, pollIntervalMs: 5,
      policy: { decide: () => currentRun === 'original' ? true : undefined },
      custodyKeyProvider: { current: async () => ({ version: 'v1', key }), byVersion: async () => key },
    };
    try {
      const original = await SafeKeyAgentRuntime.create(defaults);
      try {
        original.start();
        await vi.waitFor(() => expect(confirms).toHaveBeenCalledWith('original'));
      } finally {
        await original.stop();
      }
      currentRun = 'restarted';
      const restarted = await SafeKeyAgentRuntime.create(defaults);
      try {
        restarted.start();
        await vi.waitFor(async () => expect((await restarted.custodyStore.read(target))?.confirmation).toBe('confirmed'));
        expect(confirms).toHaveBeenCalledWith('restarted');
        expect(receives).toHaveBeenCalledOnce();
      } finally {
        await restarted.stop();
      }
      const reopened = new SqliteCustodyStore(path);
      try {
        expect(await reopened.pendingConfirmations(target.identity)).toEqual([]);
        expect((await reopened.read(target))?.isConfirmed).toBe(true);
      } finally {
        reopened.close();
      }
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

});
