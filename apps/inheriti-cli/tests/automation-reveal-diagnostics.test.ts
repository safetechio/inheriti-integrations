import { expect, it } from 'vitest';
import { withAutomationSecrets } from '../src/automation-secrets.js';
import { messageFor } from '../src/commands/errors.js';

it.each([
  ['start', 'merge_process_already_active', 'Starting the reveal', 'already active'],
  ['lookup', 'automation_reveal_denied', 'Reading the newly created reveal', 'plan access'],
  ['lookup', 'untrusted_diagnostic', 'Reading the newly created reveal', 'API request failed'],
])('identifies a rejected %s with the real SDK and a simulated %s response', async (stage, code, operation, guidance) => {
  const environment = {
    INHERITI_AUTOMATION_CONNECTION_ID: 'connection',
    INHERITI_AUTOMATION_AUDIENCE: 'audience',
    ACTIONS_ID_TOKEN_REQUEST_URL: 'https://token.actions.githubusercontent.com/oidc',
    ACTIONS_ID_TOKEN_REQUEST_TOKEN: 'private-token',
  };
  const calls: string[] = [];
  const transport: typeof fetch = async input => {
    const path = new URL(String(input)).pathname;
    calls.push(path);
    if (path === '/oidc') return Response.json({ value: 'proof' });
    if (path === '/automation/jobs') return Response.json({ ok: true, result: {
      sessionToken: 'private-token', expiresAt: new Date(Date.now() + 120000).toISOString(),
    } });
    if (path === '/automation/reveals/plans/plan-1') return Response.json({ ok: true, result: {
      id: 'plan-1', name: 'Plan', status: 'ACTIVE', createdAt: new Date().toISOString(),
      assetSummary: { count: 1, types: ['USER-PSWD'], names: ['Database'] },
      governance: { mode: 'DIRECT', minimumApprovals: 0 },
      participantSummary: { owners: 1, mergers: 0, moderators: 0 }, authentication: [],
      assets: [{ id: 'asset-1', code: 'db', type: 'USER-PSWD', name: 'Database', isBinary: false, fieldNames: ['username'] }],
      participants: [{ id: 'owner-1', displayName: 'Participant', relationships: ['OWNER'], lifecycle: 'ACTIVE' }],
      revealPolicy: { masterKeyRelease: 'REQUIRED', custodian: 'FORCE' }, source: { kind: 'NATIVE' },
    } });
    if (path.endsWith('/material/key-reference')) return Response.json({ ok: true, result: {
      planId: 'plan-1', masterKeyWrapped: true, tenantId: 'business-1',
      sourceReference: { system: 'INHERITI_BUSINESS', contextId: 'business-1', planId: 'plan-1' },
    } });
    if (path.endsWith('/end') || (path === '/automation/reveals' && stage === 'lookup')) return Response.json({ ok: true });
    if (path === '/automation/reveals' || path.includes('/by-key/'))
      return Response.json({ ok: false, error: code, description: 'private-data' }, { status: 400 });
    throw new Error('Unexpected request');
  };
  const failure = await withAutomationSecrets('https://business.example/', environment,
    ctx => ctx.core.withReveal('plan-1', { mode: 'DIRECT' }, async () => undefined), transport).catch(error => error);
  const message = messageFor(failure, true);
  expect(message).toContain(operation);
  expect(message).toContain(guidance);
  expect(message).toContain('HTTP 400');
  expect(message).not.toMatch(/untrusted_diagnostic|private-|plan-1|by-key/);
  expect(calls.at(-1)).toBe('/automation/jobs/end');
  expect(calls.some(path => path.includes('relay-sessions'))).toBe(false);
});
