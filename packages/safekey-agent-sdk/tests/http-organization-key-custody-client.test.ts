import { generateKeyPairSync, sign, verify } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import {
  AgentInstallation, CustodyClaim, HttpOrganizationKeyCustodyClient, Id,
  ReceiveOrganizationKeyUseCase, SealedOrganizationKey,
} from '../src/index.js';

const claimId = '4c56f8d4-8a73-4cd8-b2c2-f6d5bf9e6c97';
const nextClaimId = '5c56f8d4-8a73-4cd8-b2c2-f6d5bf9e6c97';
const tenantId = '805c1dbc-86e5-4cb0-9891-154fcfac7de8';
const memberId = '48d0dd2e-cac4-4b61-88b3-5d4b65a12de4';
const installationId = '06453113-73df-43d7-a1ee-e8b5fcb6eddf';
const revision = 2;
const installation = new AgentInstallation(new Id(tenantId), new Id(memberId), new Id(installationId), revision);
const claim = CustodyClaim.from({
  requestId: claimId, organizationId: tenantId, materialId: tenantId, materialKind: 'organization-key',
  installationId, memberId, installationRevision: revision,
});

describe('HTTP Organisation Key custody', () => {
  it('signs every action for the same installation and binds the decision and request ID', async () => {
    const keys = generateKeyPairSync('ed25519');
    const identity = { signChallenge: async (proof: Uint8Array) => sign(null, proof, keys.privateKey) };
    const sealed = Buffer.alloc(256, 7);
    const request = vi.fn<typeof fetch>().mockImplementation(async (url, init) => {
      const path = new URL(String(url)).pathname;
      const action = path.split('/').at(-1);
      const body = JSON.parse(String(init?.body));
      expect(init).toMatchObject({ method: 'POST', cache: 'no-store', redirect: 'error', credentials: 'omit' });
      expect(path).toBe(`/integrations/v1/safekey-agent-custody/${action}`);
      expect(body).toMatchObject({ tenantId, memberId, installationId, revision });
      const proof = Buffer.from(JSON.stringify([
        'inheriti.safekey-agent.custody.v1', action, tenantId, memberId, installationId,
        revision, body.observedAt, body.claimId ?? null, body.approved ?? null,
        ...(body.after === undefined ? [] : [body.after]),
      ]));
      expect(verify(null, proof, keys.publicKey, Buffer.from(body.signature, 'base64url'))).toBe(true);
      if (action === 'list') {
        const hasCursor = body.after !== undefined;
        if (hasCursor) expect(body.after).toBe(claimId);
        return Response.json({ ok: true, result: {
          items: [{
            id: hasCursor ? nextClaimId : claimId, tenantId, memberId, installationId,
            revision, status: hasCursor ? 'ACKNOWLEDGED' : 'REQUESTED', expiresAt: '2026-11-27T00:00:00.000Z',
          }],
          ...(hasCursor ? {} : { nextCursor: claimId }),
        } });
      }
      expect(body.claimId).toBe(claimId);
      if (action === 'decide') expect(body.approved).toBe(false);
      if (action === 'receive') return Response.json({ ok: true, result: { sealedMaterial: sealed.toString('base64url') } });
      return Response.json({ ok: true });
    });

    const client = new HttpOrganizationKeyCustodyClient('dev', installation, identity, request);
    const [item, second] = await client.list();
    expect(item?.claim.identity).toEqual(claim.identity);
    expect(second?.claim.identity.requestId).toBe(nextClaimId);
    expect(second?.status).toBe('CONFIRMED');
    await client.decide(claim, false);
    expect(Buffer.from((await client.receive(claim))!.toBytes())).toEqual(sealed);
    await client.confirm(claim);
    expect(request).toHaveBeenCalledTimes(5);
    expect(new URL(String(request.mock.lastCall?.[0])).pathname).toMatch(/\/acknowledge$/);
  });

  it.each([['malformed', 'not-an-id'], ['repeated', claimId], ['regressing', '3c56f8d4-8a73-4cd8-b2c2-f6d5bf9e6c97'], ['skipping', '6c56f8d4-8a73-4cd8-b2c2-f6d5bf9e6c97']])(
    'rejects a %s cursor instead of polling indefinitely', async (_case, nextCursor) => {
      const item = { tenantId, memberId, installationId, revision, status: 'HANDED_OFF', expiresAt: '2026-11-27T00:00:00.000Z' };
      const request = vi.fn<typeof fetch>()
        .mockResolvedValueOnce(Response.json({ ok: true, result: { items: [{ ...item, id: claimId }], nextCursor: claimId } }))
        .mockResolvedValueOnce(Response.json({ ok: true, result: { items: [{ ...item, id: nextClaimId }], nextCursor } }));
      const client = new HttpOrganizationKeyCustodyClient(
        'dev', installation, { signChallenge: async () => Buffer.alloc(64) }, request,
      );
      await expect(client.list()).rejects.toThrow();
      expect(request).toHaveBeenCalledTimes(2);
    },
  );

  it('rejects a claim repeated across pages even when the last page has no cursor', async () => {
    const item = { id: claimId, tenantId, memberId, installationId, revision, status: 'HANDED_OFF', expiresAt: '2026-11-27T00:00:00.000Z' };
    const request = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ ok: true, result: { items: [item], nextCursor: claimId } }))
      .mockResolvedValueOnce(Response.json({ ok: true, result: { items: [item] } }));
    const client = new HttpOrganizationKeyCustodyClient(
      'dev', installation, { signChallenge: async () => Buffer.alloc(64) }, request,
    );
    await expect(client.list()).rejects.toThrow('Custody claims did not advance');
  });

  it('rejects a foreign claim and treats an empty receive envelope as a timeout', async () => {
    const request = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ ok: true }));
    const client = new HttpOrganizationKeyCustodyClient(
      'dev', installation, { signChallenge: async () => Buffer.alloc(64) }, request,
    );
    await expect(client.receive(CustodyClaim.from({ ...claim.identity, installationRevision: 3 }))).rejects.toThrow('another installation');
    expect(request).not.toHaveBeenCalled();
    await expect(client.receive(claim)).resolves.toBeUndefined();
  });

  it.each(['safekey_agent_custody_denied', 'safekey_agent_custody_not_available'])(
    'reports receive rejection %s with correlation and without retrying', async code => {
      const request = vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json(
        { ok: false, error: code, description: 'private diagnostic' },
        { status: 400, headers: { 'x-request-id': 'custody-check-42' } },
      ));
      const client = new HttpOrganizationKeyCustodyClient(
        'dev', installation, { signChallenge: async () => Buffer.alloc(64) }, request,
      );

      await expect(client.receive(claim)).rejects.toMatchObject({ diagnostic: {
        operation: 'Organisation Key custody request', status: 400, code, requestId: 'custody-check-42',
      } });
      expect(request).toHaveBeenCalledTimes(1);
    },
  );

  it('accepts before confirming and leaves confirmations untouched after a local failure or timeout', async () => {
    const receive = vi.fn().mockResolvedValueOnce(new SealedOrganizationKey(Buffer.alloc(256)))
      .mockResolvedValueOnce(undefined).mockResolvedValueOnce(new SealedOrganizationKey(Buffer.alloc(256)));
    const execute = vi.fn().mockRejectedValueOnce(new Error('local storage unavailable')).mockResolvedValueOnce(undefined);
    const confirm = vi.fn();
    const useCase = new ReceiveOrganizationKeyUseCase({ receive }, { execute }, { execute: confirm });
    await expect(useCase.execute(claim)).rejects.toThrow('local storage unavailable');
    await expect(useCase.execute(claim)).resolves.toBe(false);
    expect(confirm).not.toHaveBeenCalled();
    await expect(useCase.execute(claim)).resolves.toBe(true);
    expect(confirm).toHaveBeenCalledExactlyOnceWith(claim);
    expect(execute.mock.invocationCallOrder[1]!).toBeLessThan(confirm.mock.invocationCallOrder[0]!);
  });
});
