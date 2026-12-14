import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { SafeKeyAgentPlanAccessCommand } from '../src/commands/safekey-agent-plan-access.js';

describe('SafeKey Agent direct plan access', () => {
  const plan = randomUUID();
  const member = randomUUID();
  const organizationId = randomUUID();
  const processId = randomUUID();
  const args = ['grant-access', '--plan', plan, '--member', member];

  it('rechecks the independent enrollment before mutation and stops if it changed after the read', async () => {
    let checks = 0;
    const calls: string[] = [];
    const errors: string[] = [];
    const code = await SafeKeyAgentPlanAccessCommand.execute(args, {
      write() {}, writeError: message => errors.push(message), stdoutIsTTY: false, interactive: false, columns: 120,
    }, {
      apiUrl: 'https://business.example/integrations/', organizationId, environment: 'TEST',
      getBearerToken: async () => {
        if (++checks > 1) throw new Error('untrusted_authority');
        return 'operator';
      },
      fetchImpl: async (_, init) => {
        calls.push(init?.method ?? '');
        return Response.json({ ok: true, result: { alreadyGranted: false, edit: null } });
      },
    }, 'usage');
    expect(code).toBe(1);
    expect(calls).toEqual(['GET']);
    expect(errors).toEqual(['untrusted_authority']);
  });

  it('starts an edit, waits for the existing authentication and moderation, and resumes to grant access', async () => {
    const output: string[] = [];
    const errors: string[] = [];
    const terminal = { write: (line: string) => output.push(line), writeError: (line: string) => errors.push(line),
      stdoutIsTTY: false, interactive: false, columns: 120 };
    const context = {
      apiUrl: 'https://business.example/integrations/', organizationId, environment: 'TEST' as const,
      getBearerToken: async () => 'test-operator-token',
    };
    const calls: string[] = [];
    let stage = 'PENDING_AUTHENTICATION';
    let initialized = false;
    let requestedModeration = false;
    let alreadyGranted = false;
    const fetchImpl: typeof fetch = async (input, init) => {
      const url = new URL(String(input));
      expect(init?.headers).toMatchObject({ 'x-organization-id': organizationId, 'x-elements-environment': 'TEST' });
      const route = url.pathname.replace(`/integrations/v1/plans/${plan}/safekey-agent-access/members/${member}`, '');
      calls.push(`${init?.method} ${route}`);
      const edit = { processId, status: stage, needsModerationRequest: stage === 'PENDING_AUTHENTICATION' && initialized };
      if (route === '/edit' && init?.method === 'GET') return Response.json({ ok: true, result: { alreadyGranted, edit: initialized ? edit : null } });
      if (route === '/edit' && init?.method === 'POST') {
        expect(JSON.parse(String(init.body)).processId).toEqual(expect.any(String));
        initialized = true;
        return Response.json({ ok: true, result: { alreadyGranted, edit } });
      }
      if (route === `/edit/${processId}/moderation`) {
        requestedModeration = true;
        return Response.json({ ok: true });
      }
      if (route === '') {
        expect(requestedModeration).toBe(true);
        expect(JSON.parse(String(init?.body))).toEqual({ processId });
        alreadyGranted = true;
        return Response.json({ ok: true });
      }
      throw new Error('Unexpected route');
    };
    expect(await SafeKeyAgentPlanAccessCommand.execute(args, terminal, { ...context, fetchImpl }, 'usage')).toBe(1);
    expect(output.at(-1)).toContain('authentication');
    expect(await SafeKeyAgentPlanAccessCommand.execute(args, terminal, { ...context, fetchImpl }, 'usage')).toBe(1);
    expect(output.at(-1)).toContain('moderator approval');
    stage = 'ACCESS_GRANTED';
    expect(await SafeKeyAgentPlanAccessCommand.execute(args, terminal, { ...context, fetchImpl }, 'usage')).toBe(0);
    expect(await SafeKeyAgentPlanAccessCommand.execute(args, terminal, { ...context, fetchImpl }, 'usage')).toBe(0);
    expect(calls).toEqual(['GET /edit', 'POST /edit', 'GET /edit', `POST /edit/${processId}/moderation`, 'GET /edit', 'PUT ', 'GET /edit']);
    expect(errors).toEqual([]);
  });

  it.each([[503, 'SERVICE_MAINTENANCE', 'temporarily unavailable for maintenance'], [503, undefined, 'plan service is unavailable'],
    [401, 'SERVICE_MAINTENANCE', 'Sign in']])('does not initiate an edit when the current access status fails (%s)', async (status, wireCode, expected) => {
    const errors: string[] = [];
    let requests = 0;
    const terminal = { write: () => undefined, writeError: (line: string) => errors.push(line),
      stdoutIsTTY: false, interactive: false, columns: 120 };
    const result = await SafeKeyAgentPlanAccessCommand.execute(args, terminal, {
      apiUrl: 'https://business.example/integrations/', organizationId, environment: 'TEST',
      getBearerToken: async () => 'test-token', fetchImpl: async (_input, init) => {
        requests++;
        expect(init?.method).toBe('GET');
        return wireCode ? Response.json({ error: wireCode }, { status }) : new Response('Unavailable', { status });
      },
    }, 'usage');
    expect(result).toBe(1);
    expect(requests).toBe(1);
    expect(errors.join(' ')).toContain(expected);
  });

});
