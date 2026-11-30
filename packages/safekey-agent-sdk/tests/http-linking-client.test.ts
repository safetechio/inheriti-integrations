import { describe, expect, it, vi } from 'vitest';

import { AgentEnrollment, EnrollmentProof, HttpLinkingClient, Id } from '../src/index.js';

const enrollmentId = Id.generate();
const endpoint = 'dev' as const;
const token = 'S'.repeat(43);
const enrollment = new AgentEnrollment(new Id(enrollmentId), 'Automation store');
const keys = { signingPublicKey: 'signing', wrappingPublicKey: 'wrapping' };
const expiresAt = new Date().toISOString();

describe('HttpLinkingClient', () => {
  it('sends enrollment credentials only as bearer authorization to the Business endpoints', async () => {
    const fetchImpl = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({
        ok: true,
        result: { id: enrollmentId, signingChallenge: 'aaa', wrappingChallenge: 'bbb', expiresAt },
      }))
      .mockResolvedValueOnce(Response.json({
        ok: true,
        result: { id: enrollmentId, comparisonCode: '12345678', expiresAt },
      }));
    const client = new HttpLinkingClient(endpoint, token, fetchImpl);

    expect(await client.start(enrollment, keys)).toEqual({
      id: enrollment.id, signingChallenge: 'aaa', wrappingChallenge: 'bbb', expiresAt: new Date(expiresAt),
    });
    const proof = new EnrollmentProof('ccc', 'ddd');
    expect(await client.prove(enrollment.id, proof)).toEqual({ id: enrollment.id, comparisonCode: '12345678', expiresAt: new Date(expiresAt) });
    expect(JSON.stringify(client)).not.toContain(token);

    for (const [index, action] of ['challenge', 'proof'].entries()) {
      const [url, request] = fetchImpl.mock.calls[index]!;
      expect(String(url)).toBe(`https://business-api-dev.inheriti.com/integrations/v1/safekey-agent-enrollments/${enrollmentId}/${action}`);
      expect(request).toMatchObject({
        method: 'POST', redirect: 'error', credentials: 'omit',
        headers: { Authorization: `Bearer ${token}` },
        body: JSON.stringify(index === 0 ? { label: enrollment.label, ...keys } : proof),
      });
    }
  });

  it('rejects a mismatched enrollment ID and credential-bearing unsafe URLs', async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(Response.json({
      ok: true,
      result: { id: Id.generate(), signingChallenge: 'aaa', wrappingChallenge: 'bbb', expiresAt },
    }));
    const client = new HttpLinkingClient(endpoint, token, fetchImpl);

    await expect(client.start(enrollment, keys)).rejects.toThrow('Invalid installation linking response.');
    expect(() => new HttpLinkingClient('http://business.example' as never, token)).toThrow('environment');
    expect(() => new HttpLinkingClient('https://user:secret@business.example' as never, token)).toThrow('environment');
  });
});
