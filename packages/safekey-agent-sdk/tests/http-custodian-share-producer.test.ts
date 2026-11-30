import { generateKeyPairSync } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import {
  CustodyClaim, CustodyMaterial, HttpCustodianShareProducer, Id, NodeCustodianShareEnvelope, SealedCustodianShare,
} from '../src/index.js';

const revealId = new Id(Id.generate());
const planId = new Id(Id.generate());
const requestId = new Id(Id.generate());
const shareId = new Id(Id.generate());
const claim = {
  requestId: requestId.value,
  materialId: shareId.value,
  organizationId: Id.generate(),
  memberId: Id.generate(),
  installationId: Id.generate(),
  installationRevision: 2,
  materialKind: 'share',
} as const;
const share = new CustodyMaterial(Buffer.from('sample-share'));
const token = 'job-token';
const ciphertext = 'opaque+data/with==padding';
const collectedShare = {
  id: shareId.value, shareType: 'CUSTODIAN_KEY_SHARD', storageLayerId: Id.generate(), data: ciphertext,
};
const collectedMaterial = {
  planId: planId.value, masterKeyWrapped: true, shares: [collectedShare],
};
const collection = { revealId, planId, custodyRequestId: requestId, materialVersion: '17', token };

describe('HttpCustodianShareProducer', () => {
  it('collects once and delivers the encrypted share verbatim under the same request ID', async () => {
    const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
    const request = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ ok: true, result: collectedMaterial }))
      .mockResolvedValueOnce(Response.json({
        ok: true,
        result: { ...claim, wrappingPublicKey: publicKey.export({ type: 'spki', format: 'pem' }) },
      }))
      .mockResolvedValueOnce(Response.json({ ok: true, result: { confirmed: false } }))
      .mockResolvedValueOnce(Response.json({ ok: true, result: { confirmed: true } }));

    await new HttpCustodianShareProducer('dev', request).collectAndDeliver(collection);

    const base = `https://business-api-dev.inheriti.com/automation/reveals/${revealId.value}`;
    const deliveryPath = `${base}/custodian-share/requests/${requestId.value}/deliver`;
    expect(request.mock.calls.map(([url]) => String(url))).toEqual([
      `${base}/material`, `${base}/custodian-share/requests`, deliveryPath, deliveryPath,
    ]);
    const [collect, authorize, deliver] = request.mock.calls;
    expect(collect?.[1]).toMatchObject({ headers: { Authorization: `Bearer ${token}` } });
    expect(JSON.parse(String(collect?.[1]?.body))).toEqual({ materialVersion: '17', custodyRequestId: requestId.value });
    expect(JSON.parse(String(authorize?.[1]?.body))).toEqual({ requestId: requestId.value });
    const opened = new NodeCustodianShareEnvelope().open(
      CustodyClaim.from(claim), SealedCustodianShare.fromPrimitives(JSON.parse(String(deliver?.[1]?.body))), privateKey,
    );
    expect(new TextDecoder().decode(opened.toBytes())).toBe(ciphertext);
  });

  it.each([
    { planId: Id.generate() },
    { masterKeyWrapped: false },
    { planKey: 'unexpected-plan-key' },
    { shares: [] },
    { shares: [collectedShare, collectedShare] },
    { shares: [{ ...collectedShare, shareType: 'DATA_SHARD' }] },
    { shares: [{ ...collectedShare, data: null }] },
  ])('rejects invalid collection before requesting delivery (%j)', async replacement => {
    const request = vi.fn<typeof fetch>().mockResolvedValueOnce(
      Response.json({ ok: true, result: { ...collectedMaterial, ...replacement } }),
    );
    await expect(new HttpCustodianShareProducer('dev', request).collectAndDeliver(collection))
      .rejects.toThrow('Invalid collected custodian share material.');
    expect(request).toHaveBeenCalledTimes(1);
  });

  it('repeats the same reservation when the transport loses the collection response', async () => {
    const { publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
    const request = vi.fn<typeof fetch>()
      .mockRejectedValueOnce(new TypeError('Connection closed'))
      .mockResolvedValueOnce(Response.json({ ok: true, result: collectedMaterial }))
      .mockResolvedValueOnce(Response.json({
        ok: true,
        result: { ...claim, wrappingPublicKey: publicKey.export({ type: 'spki', format: 'pem' }) },
      }))
      .mockResolvedValueOnce(Response.json({ ok: true, result: { confirmed: true } }));

    await new HttpCustodianShareProducer('dev', request).collectAndDeliver(collection);

    const [initial, retry] = request.mock.calls;
    expect(retry?.[0].toString()).toBe(initial?.[0].toString());
    expect(retry?.[1]?.body).toBe(initial?.[1]?.body);
    expect(request).toHaveBeenCalledTimes(4);
  });

  it('keeps the original reservation when an expired delivery needs a fresh request ID', async () => {
    const { publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
    const deliveryRequestId = new Id(Id.generate());
    const request = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ ok: true, result: collectedMaterial }))
      .mockResolvedValueOnce(Response.json({
        ok: true, result: {
          ...claim, requestId: deliveryRequestId.value,
          wrappingPublicKey: publicKey.export({ type: 'spki', format: 'pem' }),
        },
      }))
      .mockResolvedValueOnce(Response.json({ ok: true, result: { confirmed: true } }));

    await new HttpCustodianShareProducer('dev', request).collectAndDeliver({
      ...collection, deliveryRequestId,
    });

    const [collect, authorize, deliver] = request.mock.calls;
    expect(JSON.parse(String(collect?.[1]?.body)).custodyRequestId).toBe(requestId.value);
    expect(JSON.parse(String(authorize?.[1]?.body)).requestId).toBe(deliveryRequestId.value);
    expect(deliver?.[0].toString()).toContain(`/${deliveryRequestId.value}/deliver`);
  });

  it('finishes a recovered request with an existing confirmation without sending the share again', async () => {
    const request = vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json({
      ok: true, result: { planId: planId.value, masterKeyWrapped: true, confirmed: true },
    }));
    await new HttpCustodianShareProducer('dev', request).collectAndDeliver(collection);
    expect(request).toHaveBeenCalledTimes(1);
  });

  it('does not retry a failed material collection', async () => {
    const request = vi.fn<typeof fetch>().mockResolvedValueOnce(
      Response.json({ ok: false, error: 'safekey_agent_custody_approval_pending' }, { status: 400 }),
    );
    await expect(new HttpCustodianShareProducer('dev', request).collectAndDeliver(collection))
      .rejects.toThrow('Custodian share collection failed (HTTP 400).');
    expect(request).toHaveBeenCalledTimes(1);
  });

  it('authorizes the requested share, then delivers an envelope bound to the returned installation', async () => {
    const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
    const request = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({
        ok: true,
        result: { ...claim, wrappingPublicKey: publicKey.export({ type: 'spki', format: 'pem' }) },
      }))
      .mockResolvedValueOnce(Response.json({ ok: true, result: { confirmed: true } }));
    const producer = new HttpCustodianShareProducer('dev', request);
    const signal = new AbortController().signal;

    await producer.deliver({ revealId, requestId, shareId, share, token, signal });

    const path = `https://business-api-dev.inheriti.com/automation/reveals/${revealId.value}/custodian-share/requests`;
    const [authorization, delivery] = request.mock.calls;
    expect(authorization?.[0].toString()).toBe(path);
    expect(delivery?.[0].toString()).toBe(`${path}/${requestId.value}/deliver`);
    for (const [, init] of request.mock.calls) {
      expect(init).toMatchObject({
        method: 'POST', headers: { Authorization: 'Bearer job-token' }, redirect: 'error', cache: 'no-store',
        signal: expect.any(AbortSignal),
      });
    }
    expect(authorization?.[1]?.body).toBe(JSON.stringify({ requestId: requestId.value }));
    const body = JSON.parse(String(delivery?.[1]?.body));
    expect(Object.keys(body).sort()).toEqual(['ciphertext', 'iv', 'version', 'wrappedKey']);
    const opened = new NodeCustodianShareEnvelope().open(
      CustodyClaim.from(claim), SealedCustodianShare.fromPrimitives(body), privateKey,
    );
    expect(opened.equals(share)).toBe(true);
  });

  it('retries pending approval and handoff with the original request and envelope', async () => {
    const { publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
    const request = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ ok: false, error: 'safekey_agent_custody_approval_pending' }, { status: 400 }))
      .mockResolvedValueOnce(Response.json({
        ok: true,
        result: {
          ...claim,
          wrappingPublicKey: publicKey.export({ type: 'spki', format: 'pem' }),
          expiresAt: new Date(Date.now() + 10_000).toISOString(),
        },
      }))
      .mockResolvedValueOnce(Response.json({ ok: false, error: 'safekey_agent_custody_recipient_not_waiting' }, { status: 400 }))
      .mockResolvedValueOnce(Response.json({ ok: false, error: 'safekey_agent_custody_handoff_unconfirmed' }, { status: 400 }))
      .mockResolvedValueOnce(Response.json({ ok: true, result: { confirmed: false } }))
      .mockResolvedValueOnce(Response.json({ ok: true, result: { confirmed: true } }));

    await new HttpCustodianShareProducer('dev', request)
      .deliver({ revealId, requestId, shareId, share, token });
    const bodies = request.mock.calls.map(([, init]) => init?.body);
    expect(bodies).toEqual([bodies[0], bodies[0], bodies[2], bodies[2], bodies[2], bodies[2]]);
  });

  it('honors the caller cancellation during a pending response', async () => {
    const controller = new AbortController();
    const request = vi.fn<typeof fetch>().mockImplementation(async () => {
      setTimeout(() => controller.abort(), 20);
      return Response.json({ ok: false, error: 'safekey_agent_custody_approval_pending' }, { status: 400 });
    });
    await expect(new HttpCustodianShareProducer('dev', request)
      .deliver({ revealId, requestId, shareId, share, token, signal: controller.signal }))
      .rejects.toMatchObject({ name: 'AbortError' });
    expect(request).toHaveBeenCalledTimes(1);
  });

  it('does not deliver after the authorization expires', async () => {
    const request = vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json({
      ok: true,
      result: { ...claim, wrappingPublicKey: 'unused-key', expiresAt: new Date(0).toISOString() },
    }));
    await expect(new HttpCustodianShareProducer('dev', request)
      .deliver({ revealId, requestId, shareId, share, token }))
      .rejects.toThrow('Custodian share delivery expired.');
    expect(request).toHaveBeenCalledTimes(1);
  });

  it('does not retry other Business errors', async () => {
    const request = vi.fn<typeof fetch>().mockResolvedValueOnce(
      Response.json({ ok: false, error: 'authorization_denied' }, { status: 400 }),
    );
    await expect(new HttpCustodianShareProducer('dev', request)
      .deliver({ revealId, requestId, shareId, share, token }))
      .rejects.toThrow('HTTP 400');
    expect(request).toHaveBeenCalledTimes(1);
  });

  it.each([
    { materialId: Id.generate() },
    { requestId: Id.generate() },
    { materialKind: 'organization-key' },
  ])('rejects authorization outside the requested share scope (%j)', async (replacement) => {
    const request = vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json({
      ok: true, result: { ...claim, ...replacement, wrappingPublicKey: 'invalid-key' },
    }));

    await expect(new HttpCustodianShareProducer('dev', request)
      .deliver({ revealId, requestId, shareId, share, token }))
      .rejects.toThrow('Invalid custodian share delivery authorization.');
    expect(request).toHaveBeenCalledTimes(1);
  });
});
