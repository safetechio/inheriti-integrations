import { describe, expect, it } from 'vitest';
import { AgentHttpError, readAgentFailureDiagnostic } from '../src/shared/infrastructure/agent-http-error.js';

describe('Agent HTTP diagnostics', () => {
  it('retains safe status, code and correlation only', async () => {
    const error = await AgentHttpError.from(Response.json({
      error: 'Bad Request', description: 'private diagnostic', token: 'private token',
    }, { status: 400, headers: { 'x-request-id': 'request-123' } }), 'Installation status check');
    expect(error.message).toBe('Installation status check failed (HTTP 400).');
    expect(error.diagnostic).toEqual({
      operation: 'Installation status check', status: 400, code: 'Bad Request', requestId: 'request-123',
    });
    expect(JSON.stringify(error)).not.toContain('private');
  });

  it.each([
    'safekey_agent_custody_claim_expired',
    'safekey_agent_installation_denied',
    'safekey_agent_release_request_invalid',
  ])('preserves an allowlisted API domain code (%s)', async code => {
    const error = await AgentHttpError.from(Response.json({
      error: code, description: 'private diagnostic',
    }, { status: 400 }), 'Release request');
    expect(error.diagnostic).toEqual({ operation: 'Release request', status: 400, code });
    expect(JSON.stringify(error)).not.toContain('private');
  });

  it.each([null, 'not-json', JSON.stringify({ error: 'private-token' })])('preserves HTTP status for unsafe or missing error bodies', async body => {
    const error = await AgentHttpError.from(new Response(body, {
      status: 400, headers: { 'x-request-id': 'x'.repeat(129) },
    }), 'Release request');
    expect(error.diagnostic).toEqual({ operation: 'Release request', status: 400 });
  });

  it('handles a previously consumed error response without reading it again', async () => {
    const response = Response.json({ error: 'Bad Request' }, { status: 400 });
    const body: unknown = await response.json();
    expect((await AgentHttpError.from(response, 'Release request', body)).code).toBe('Bad Request');
  });

  it('sanitizes external status diagnostics', () => {
    expect(readAgentFailureDiagnostic({
      operation: 'Agent poll', status: 400, code: 'private-token', requestId: 'invalid id', description: 'private',
    })).toEqual({ operation: 'Agent poll', status: 400 });
    expect(readAgentFailureDiagnostic({ operation: 'Agent poll', requestId: 'test-request\n' }))
      .toEqual({ operation: 'Agent poll' });
    expect(readAgentFailureDiagnostic({ operation: 'private-token' })).toBeUndefined();
  });
});
