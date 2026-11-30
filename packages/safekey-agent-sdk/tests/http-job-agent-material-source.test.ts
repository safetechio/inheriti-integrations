import { describe, expect, it, vi } from 'vitest';
import {
  CustodyMaterial, HttpCustodianShareProducer, HttpJobAgentMaterialSource, HttpJobAgentReleaseClient, Id,
} from '../src/index.js';

describe('Agent material source for an Automation reveal', () => {
  it.each([true, false])('assembles the encrypted plan material after custody and clears temporary bytes (response ok=%s)', async valid => {
    const [tenantId, jobId, organisationKeyClaimId, organisationKeyRequestId, custodianShareClaimId,
      custodianShareRequestId, custodianShareId, firstCustodyReservationId, planId, revealId] =
      Array.from({ length: 10 }, () => new Id(Id.generate())) as [Id, Id, Id, Id, Id, Id, Id, Id, Id, Id];
    const key = new Uint8Array(32).fill(7);
    const shard = new CustodyMaterial(new TextEncoder().encode('encrypted-shard'));
    const order: string[] = [];
    const acquire = vi.spyOn(HttpJobAgentReleaseClient.prototype, 'acquire').mockImplementation(async () => {
      order.push('key');
      return key;
    });
    const share = vi.spyOn(HttpJobAgentReleaseClient.prototype, 'acquireCustodianShare').mockImplementation(async () => {
      order.push('share');
      return shard;
    });
    const custody = vi.spyOn(HttpCustodianShareProducer.prototype, 'collectAndDeliver').mockImplementation(async () => {
      order.push('custody');
    });
    let materialAttempts = 0;
    const request = vi.fn<typeof fetch>().mockImplementation(async (url, init) => {
      order.push('material');
      expect(String(url)).toContain(`/${revealId.value}/agent-material`);
      expect(JSON.parse(String(init?.body))).toEqual({
        organisationKeyRequestId: organisationKeyRequestId.value, custodianShareRequestId: custodianShareRequestId.value,
      });
      if (++materialAttempts === 1 && valid) return new Response(null, { status: 503 });
      return Response.json({ ok: true, result: {
        tenantId: tenantId.value, planId: valid ? planId.value : Id.generate(), mergeThreshold: 2,
        masterKeyWrapped: true, planKey: 'wrapped-key', verifiedStorageLayerTypes: [],
        sourceReference: { system: 'INHERITI_BUSINESS', contextId: tenantId.value, planId: planId.value },
        shares: [{ id: Id.generate(), shareType: 'VALIDATOR_SHARD', storageLayerId: 'vault', data: 'encrypted-validator' }],
      } });
    });
    const source = new HttpJobAgentMaterialSource('dev', {
      tenantId, jobId, token: 'job-token', organisationKeyClaimId, organisationKeyRequestId, custodianShareClaimId,
      custodianShareRequestId, custodianShareId, firstCustodyReservationId,
    }, request);
    try {
      const result = source.acquire({
        session: { id: revealId.value, planId: planId.value, materialVersion: '7', expiresAt: new Date(Date.now() + 30_000).toISOString() },
        keyReference: { system: 'INHERITI_BUSINESS', contextId: tenantId.value },
      });
      if (valid) {
        const { organisationKey, material } = await result;
        expect(organisationKey).toBe(key);
        expect(material.shares).toHaveLength(2);
        expect(material.shares[1]).toMatchObject({ id: custodianShareId.value, shareType: 'CUSTODIAN_KEY_SHARD', data: 'encrypted-shard' });
      } else {
        await expect(result).rejects.toThrow('Invalid Agent reveal material');
        expect([...key]).toEqual(Array(32).fill(0));
      }
      expect(order).toEqual(['key', 'custody', 'share', 'material', ...(valid ? ['material'] : [])]);
      expect(custody).toHaveBeenCalledWith(expect.objectContaining({
        custodyRequestId: firstCustodyReservationId, deliveryRequestId: custodianShareClaimId, materialVersion: '7',
      }));
      expect([...shard.toBytes()].every(byte => byte === 0)).toBe(true);
    } finally {
      key.fill(0);
      acquire.mockRestore();
      share.mockRestore();
      custody.mockRestore();
    }
  });
});
