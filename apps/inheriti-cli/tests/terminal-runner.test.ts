import { generateKeyPairSync } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { BUSINESS_DEPLOYMENTS, type AutomationConnection } from '@safetech/inheriti-elements-core/node-base';
import { runTerminalSetup } from '../src/commands/terminal-runner.js';

vi.mock('../src/render/select.js', () => ({ promptSelect: async () => 'yes' }));
vi.mock('../src/automation-secrets.js', () => ({ pairAutomationIdentity: async () => undefined }));

it.each(['local', 'dev', 'stg', 'prod'] as const)('resumes a lost grant response on %s with the original runner identity and no second grant or operator login', async deployment => {
  const root = await mkdtemp(join(tmpdir(), 'inheriti-terminal-'));
  const cwd = process.cwd();
  const connectionId = '3a37e640-7588-433c-b922-6d0476f5caa0';
  const setup = { setupId: connectionId, connectionId, planId: '02f2f0ad-0c54-4f71-a0f3-e5d85f68bf70',
    grantId: '6c2d1e9a-8b7f-4a3c-b5d4-1e0f9a8b7c62', serviceName: 'payments', responsibleMemberId: 'member',
    responsibleMemberType: 'HUMAN', fields: [], workload: {}, provider: 'PORTABLE', destination: 'portable-runner', runnerMode: 'LOCAL' };
  const key = join(root, 'runner.pem');
  let connection: AutomationConnection | null = null;
  let grantStatus: string | undefined;
  const operations: string[] = [];
  const errors: string[] = [];
  const terminal = { interactive: true, write: vi.fn(), writeError: (line: string) => errors.push(line) };
  const config = { business: true, deployment, ...BUSINESS_DEPLOYMENTS[deployment] };
  const run = () => runTerminalSetup({} as never, 'ABCD-3A37E640', config as never, terminal as never, new AbortController().signal);
  try {
    process.chdir(root);
    await writeFile(key, generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'pem' }), { mode: 0o600 });
    vi.stubEnv('INHERITI_AUTOMATION_PRIVATE_KEY_FILE', key);
    vi.stubGlobal('fetch', async (url: URL, init: RequestInit) => {
      expect(url.origin).toBe(new URL(config.apiUrl).origin);
      expect(init.credentials).toBe('omit');
      expect(new Headers(init.headers).has('authorization')).toBe(false);
      const body = JSON.parse(String(init.body));
      const ok = (result?: unknown) => Response.json({ ok: true, result });
      if (url.pathname.endsWith('/start')) return ok({ id: 'test', expiresAt: Date.now() + 120000, comparison: '01234567' });
      if (url.pathname.includes('/proof/')) return ok(true);
      operations.push(body.operation);
      switch (body.operation) {
        case 'setup': return ok({ organizationId: 'abcd-org', organization: 'Demo', responsible: 'Member',
          plan: 'Payments', setup, assets: [{ id: 'asset', code: 'stripe', fieldNames: ['key'] }], grantStatus });
        case 'connection': return ok({ connection });
        case 'register-runner':
          connection = { id: connectionId, environment: config.environment, provider: 'PORTABLE', name: 'payments',
            status: 'PENDING_VERIFICATION', trust: { method: 'PORTABLE_SIGNED_ASSERTION', environment: config.environment,
              runnerSubject: connectionId, keyId: connectionId, publicKey: body.payload } };
          return ok();
        case 'pair':
          connection!.status = 'VERIFIED';
          return ok({ expiresAt: new Date(Date.now() + 120000).toISOString() });
        case 'create-grant':
          grantStatus = 'PENDING_VERIFICATION';
          throw new Error('Lost grant response');
        case 'activate-grant':
          grantStatus = 'ACTIVE';
          return ok();
        default: throw new Error('Unexpected operation');
      }
    });
    expect(await run()).toBe(1);
    expect(grantStatus, errors.join(' ')).toBe('PENDING_VERIFICATION');
    expect(await run(), errors.join(' ')).toBe(0);
    expect(grantStatus).toBe('ACTIVE');
    expect(operations.filter(op => op === 'register-runner')).toHaveLength(1);
    expect(operations.filter(op => op === 'create-grant')).toHaveLength(1);
    expect(await readFile('inheriti-start.sh', 'utf8')).toContain('STRIPE_KEY');
  } finally {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    process.chdir(cwd);
    await rm(root, { recursive: true, force: true });
  }
});

it.each([
  { ...BUSINESS_DEPLOYMENTS.stg, deployment: 'prod' },
  { ...BUSINESS_DEPLOYMENTS.dev, deployment: 'stg' },
  { ...BUSINESS_DEPLOYMENTS.prod, deployment: 'prod', apiUrl: 'https://other.example/' },
])('rejects an environment or endpoint mismatch before connecting', async config => {
  const fetch = vi.spyOn(globalThis, 'fetch')
  try {
    await expect(runTerminalSetup({} as never, 'ABCD-3A37E640', { business: true, ...config } as never,
      { interactive: true } as never, new AbortController().signal)).rejects.toThrow('Inheriti® Business CLI')
    expect(fetch).not.toHaveBeenCalled()
  } finally { fetch.mockRestore() }
})
