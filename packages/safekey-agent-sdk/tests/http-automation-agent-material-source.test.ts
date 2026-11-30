import { describe, expect, it, vi } from 'vitest';
import { HttpAutomationAgentMaterialSource, HttpJobAgentMaterialSource, Id } from '../src/index.js';

describe('SafeKey Agent trusted Job scope', () => {
  it('rejects a scope issued for another Job before requesting material', async () => {
    const tenantId = Id.generate();
    const jobId = Id.generate();
    const acquire = vi.spyOn(HttpJobAgentMaterialSource.prototype, 'acquire');
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(Response.json({
      ok: true, result: { tenantId, jobId: Id.generate() },
    }));
    const source = new HttpAutomationAgentMaterialSource('dev', jobId, async () => 'current-job-token', fetcher);
    const revealId = Id.generate();
    try {
      await expect(source.acquire({
        session: { id: revealId, planId: Id.generate(), expiresAt: new Date(Date.now() + 10_000).toISOString() },
        keyReference: { system: 'INHERITI_BUSINESS', contextId: tenantId },
      })).rejects.toThrow('another Job');
      expect(fetcher).toHaveBeenCalledWith(new URL(`https://business-api-dev.inheriti.com/automation/reveals/${revealId}/agent-material-scope`), {
        method: 'GET', redirect: 'error', credentials: 'omit', cache: 'no-store',
        headers: { Authorization: 'Bearer current-job-token' },
      });
      expect(acquire).not.toHaveBeenCalled();
    } finally {
      acquire.mockRestore();
    }
  });
});
