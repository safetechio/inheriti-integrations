import { describe, expect, it, vi } from 'vitest';
import { automationConfigurationComplete, pairAutomationIdentity, withAutomationSecrets } from '../src/automation-secrets.js';
import { generateKeyPairSync, randomUUID, verify } from 'node:crypto';
import { mkdtemp, writeFile, chmod, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const clientFactory = vi.hoisted(() => vi.fn());
vi.mock('@safetech/inheriti-elements-core/node-base', async importOriginal => ({
  ...await importOriginal<typeof import('@safetech/inheriti-elements-core/node-base')>(),
  AutomationProviderValue: (await import('../../../packages/core/src/automation-provider.js')).AutomationProviderValue,
  createNodeAutomationRevealClient: clientFactory,
}));

const environment = {
  INHERITI_AUTOMATION_CONNECTION_ID: 'connection-1',
  INHERITI_AUTOMATION_AUDIENCE: 'inheriti-business',
  ACTIONS_ID_TOKEN_REQUEST_URL: 'https://token.actions.githubusercontent.com/oidc',
  ACTIONS_ID_TOKEN_REQUEST_TOKEN: 'github-request-token',
};

describe('automation context SDK compatibility', () => {
  it.each([false, true])('requires SDK context support before opening a contextual reveal: %s', async supported => {
    const close = vi.fn();
    const openReveal = vi.fn().mockResolvedValue({ close });
    clientFactory.mockReturnValue({ getPlan: vi.fn(), openReveal, ...(supported ? { supportsOperationContext: true } : {}) });
    const transport = vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(String(input));
      if (url.hostname === 'token.actions.githubusercontent.com') return Response.json({ value: 'proof' });
      if (url.pathname.endsWith('/key-reference')) return Response.json({ ok: true, result: { planId: 'plan-1', custodyProvider: 'SAFEKEY_MOBILE' } });
      if (url.pathname.endsWith('/end')) return Response.json({ ok: true });
      return Response.json({ ok: true, result: { sessionToken: 'token', expiresAt: new Date(Date.now() + 120_000).toISOString() } });
    });
    const operationContext = { reason: 'Deploy version 2' };
    const pending = withAutomationSecrets('https://business.example/api', environment,
      context => context.core.withReveal('plan-1', { mode: 'DIRECT', ...{ operationContext } }, async () => undefined), transport);
    if (supported) {
      await pending;
      expect(openReveal).toHaveBeenCalledWith('plan-1', { mode: 'DIRECT', operationContext });
      expect(close).toHaveBeenCalledWith('COMPLETED');
    } else {
      await expect(pending).rejects.toThrow('automation_context_sdk_update_required');
      expect(openReveal).not.toHaveBeenCalled();
    }
    expect(String(transport.mock.calls.at(-1)?.[0])).toContain('/automation/jobs/end');
  });
});

it.each([true, false])('selects SafeKey Agent from the grant with SDK support: %s', async (supported) => {
  const jobId = randomUUID();
  const close = vi.fn();
  const openReveal = vi.fn().mockResolvedValue({ close });
  clientFactory.mockReturnValue({ getPlan: vi.fn(), openReveal, supportsAgentMaterialSource: supported });
  const transport = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    if (url.hostname === 'token.actions.githubusercontent.com') return Response.json({ value: 'proof' });
    if (url.pathname.endsWith('/end')) return Response.json({ ok: true });
    if (url.pathname === '/automation/reveals/plans/plan-1/material/key-reference') {
      expect(init?.headers).toEqual({ authorization: 'Bearer job-token' });
      return Response.json({ ok: true, result: { planId: 'plan-1', custodyProvider: 'SAFEKEY_AGENT' } });
    }
    return Response.json({ ok: true, result: {
      jobId, sessionToken: 'job-token', expiresAt: new Date(Date.now() + 120_000).toISOString(),
    } });
  });
  const work = vi.fn(async () => undefined);
  const pending = withAutomationSecrets('https://business-api-dev.inheriti.com', environment,
    context => context.core.withReveal('plan-1', {}, work), transport, 'dev');
  if (supported) {
    await pending;
    expect(work).toHaveBeenCalledOnce();
    expect(close).toHaveBeenCalledWith('COMPLETED');
  } else {
    await expect(pending).rejects.toThrow('automation_safekey_agent_sdk_update_required');
    expect(work).not.toHaveBeenCalled();
    expect(openReveal).not.toHaveBeenCalled();
  }
  expect(clientFactory).toHaveBeenLastCalledWith(expect.objectContaining({
    agentMaterialSource: expect.objectContaining({ acquire: expect.any(Function) }),
  }));
  expect(String(transport.mock.calls.at(-1)?.[0])).toContain('/automation/jobs/end');
});

describe('workload identity pairing', () => {
  it('sends native proof directly to Business without a ticket or operator session', async () => {
    const calls: { path: string; body?: unknown }[] = [];
    const transport = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input));
      calls.push({ path: url.pathname, body: init?.body ? JSON.parse(String(init.body)) : undefined });
      if (url.hostname === 'token.actions.githubusercontent.com') return Response.json({ value: 'native-proof' });
      return Response.json({ ok: true });
    });
    await pairAutomationIdentity('https://business.example/integrations/', environment, transport);
    expect(calls).toEqual([
      { path: '/oidc' },
      { path: '/integrations/v1/automation-identity-pairings/redeem', body: { connectionId: 'connection-1', proof: 'native-proof' } },
    ]);
  });
});

describe('automation provider configuration', () => {
  it('checks each provider through the same preflight and rejects an unsupported provider before a job', async () => {
    expect(automationConfigurationComplete(environment)).toBe(true);
    expect(automationConfigurationComplete({ INHERITI_AUTOMATION_PROVIDER: 'GOOGLE_CLOUD',
      INHERITI_AUTOMATION_CONNECTION_ID: 'connection-1', INHERITI_AUTOMATION_AUDIENCE: 'audience' })).toBe(true);
    expect(automationConfigurationComplete({ INHERITI_AUTOMATION_PROVIDER: 'AWS',
      INHERITI_AUTOMATION_CONNECTION_ID: 'connection-1' })).toBe(false);
    expect(automationConfigurationComplete({ INHERITI_AUTOMATION_PROVIDER: 'PORTABLE',
      INHERITI_AUTOMATION_CONNECTION_ID: 'connection-1' })).toBe(false);
    expect(automationConfigurationComplete({ ...environment, INHERITI_AUTOMATION_PROVIDER: 'toString' })).toBe(false);
    const transport = vi.fn();
    await expect(withAutomationSecrets('https://business.example/api', {
      ...environment, INHERITI_AUTOMATION_PROVIDER: 'GITHUB',
    }, async () => 0, transport)).rejects.toThrow('automation_provider_invalid');
    await expect(withAutomationSecrets('https://business.example/api', {
      ...environment, INHERITI_AUTOMATION_PROVIDER: 'toString',
    }, async () => 0, transport)).rejects.toThrow('automation_provider_invalid');
    expect(transport).not.toHaveBeenCalled();
  });
});

describe('GitHub automation secret session', () => {
  it('keeps credentials in memory, renews with a fresh proof, and ends the job', async () => {
    const paths: string[] = [];
    const bodies: unknown[] = [];
    let proofNumber = 0;
    const transport = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input));
      paths.push(url.pathname);
      bodies.push(init?.body ? JSON.parse(String(init.body)) : undefined);
      if (url.hostname === 'token.actions.githubusercontent.com')
        return Response.json({ value: `proof-${++proofNumber}` });
      if (url.pathname.endsWith('/end')) return Response.json({ ok: true });
      return Response.json({ ok: true, result: {
        sessionToken: paths.some((path) => path.endsWith('/renew')) ? 'second-token' : 'first-token',
        expiresAt: new Date(Date.now() + (paths.some((path) => path.endsWith('/renew')) ? 120_000 : 15_000)).toISOString(),
      } });
    });
    clientFactory.mockImplementation(({ getBearerToken }) => ({ getPlan: vi.fn(), openReveal: vi.fn(), getBearerToken }));
    await withAutomationSecrets('https://business.example/integrations/', environment, async (context) => {
      expect(await Promise.all([context.core.getAccessToken(), context.core.getAccessToken()]))
        .toEqual(['second-token', 'second-token']);
    }, transport);
    expect(paths).toEqual(['/oidc', '/automation/jobs', '/oidc', '/automation/jobs/renew', '/automation/jobs/end']);
    expect(clientFactory).toHaveBeenCalledWith(expect.objectContaining({ apiUrl: 'https://business.example/' }));
    expect(bodies[1]).toEqual({ connectionId: 'connection-1', proof: 'proof-1' });
    expect(bodies[3]).toEqual({ proof: 'proof-2' });
    expect(JSON.stringify(bodies)).not.toContain('github-request-token');
  });

  it('ends a started job after a failed reveal and never includes proof or bearer in the error', async () => {
    const paths: string[] = [];
    const transport = vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(String(input));
      paths.push(url.pathname);
      return url.hostname === 'token.actions.githubusercontent.com'
        ? Response.json({ value: 'private-proof' })
        : url.pathname.endsWith('/end') ? Response.json({ ok: true })
          : Response.json({ ok: true, result: { sessionToken: 'private-bearer', expiresAt: new Date(Date.now() + 120_000).toISOString() } });
    });
    clientFactory.mockReturnValue({ getPlan: vi.fn(), openReveal: vi.fn() });
    await expect(withAutomationSecrets('https://business.example/api', environment, async () => { throw new Error('denied'); }, transport)).rejects.toThrow('denied');
    expect(paths.at(-1)).toBe('/automation/jobs/end');
  });

  it('does not create a client or job when GitHub identity is incomplete', async () => {
    clientFactory.mockClear();
    const transport = vi.fn();
    await expect(withAutomationSecrets('https://business.example/api', { ...environment, ACTIONS_ID_TOKEN_REQUEST_TOKEN: undefined }, async () => 0, transport)).rejects.toThrow('automation_github_configuration_required');
    expect(transport).not.toHaveBeenCalled();
    expect(clientFactory).not.toHaveBeenCalled();
  });

  it('closes a failed reveal as ERROR before ending the job', async () => {
    const close = vi.fn(async () => undefined);
    clientFactory.mockReturnValue({ getPlan: vi.fn(), openReveal: vi.fn(async () => ({ close })) });
    const transport = vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(String(input));
      if (url.hostname === 'token.actions.githubusercontent.com') return Response.json({ value: 'proof' });
      if (url.pathname.endsWith('/key-reference')) return Response.json({ ok: true, result: { planId: 'plan-1' } });
      return Response.json({ ok: true, result: { sessionToken: 'bearer', expiresAt: new Date(Date.now() + 120_000).toISOString() } });
    });
    await expect(withAutomationSecrets('https://business.example/api', environment,
      (context) => context.core.withReveal('plan-1', {}, async () => { throw new Error('action denied'); }), transport)).rejects.toThrow('action denied');
    expect(close).toHaveBeenCalledWith('ERROR');
  });
});

describe('portable automation secret session', () => {
  it('signs fresh EdDSA assertions for the API contract on start and renew', async () => {
    if (process.platform === 'win32') return;
    const directory = await mkdtemp(join(tmpdir(), 'inheriti-portable-test-'));
    try {
      const keys = generateKeyPairSync('ed25519');
      const path = join(directory, 'private.pem');
      await writeFile(path, keys.privateKey.export({ type: 'pkcs8', format: 'pem' }), { mode: 0o600 });
      const portableEnvironment = { INHERITI_AUTOMATION_PROVIDER: 'PORTABLE',
        INHERITI_AUTOMATION_CONNECTION_ID: 'connection-1', INHERITI_AUTOMATION_KEY_ID: 'key_1',
        INHERITI_AUTOMATION_PRIVATE_KEY_FILE: path, INHERITI_AUTOMATION_RUNNER_SUBJECT: 'controller-1',
        INHERITI_AUTOMATION_ENVIRONMENT: 'prod' };
      const proofs: string[] = [];
      const transport = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = new URL(String(input));
        if (url.pathname.endsWith('/end')) return Response.json({ ok: true });
        const body = JSON.parse(String(init?.body));
        proofs.push(body.proof);
        return Response.json({ ok: true, result: { sessionToken: 'bearer',
          expiresAt: new Date(Date.now() + (proofs.length === 1 ? 15_000 : 120_000)).toISOString() } });
      });
      clientFactory.mockImplementation(({ getBearerToken }) => ({ getPlan: vi.fn(), openReveal: vi.fn(), getBearerToken }));
      await withAutomationSecrets('https://business.example/api', portableEnvironment,
        async (context) => { await context.core.getAccessToken(); }, transport);
      expect(proofs).toHaveLength(2);
      for (const proof of proofs) {
        const [header, claims, signature] = proof.split('.');
        expect(JSON.parse(Buffer.from(header!, 'base64url').toString())).toEqual({ alg: 'EdDSA', typ: 'JWT', kid: 'key_1' });
        expect(JSON.parse(Buffer.from(claims!, 'base64url').toString())).toMatchObject({
          iss: 'urn:inheriti:automation:portable', aud: 'urn:inheriti:automation:connection:connection-1',
          sub: 'controller-1', environment: 'prod',
        });
        expect(verify(null, Buffer.from(`${header}.${claims}`), keys.publicKey, Buffer.from(signature!, 'base64url'))).toBe(true);
      }
      expect(proofs[0]).not.toBe(proofs[1]);
      await chmod(path, 0o644);
      await expect(withAutomationSecrets('https://business.example/api', portableEnvironment,
        async () => 0, transport)).rejects.toThrow('automation_portable_key_permissions_invalid');
      await expect(withAutomationSecrets('https://business.example/api', { ...portableEnvironment,
        INHERITI_AUTOMATION_KEY_ID: undefined }, async () => 0, transport))
        .rejects.toThrow('automation_portable_configuration_required');
      expect(proofs).toHaveLength(2);
    } finally { await rm(directory, { recursive: true, force: true }); }
  });
});

describe('Google Cloud automation secret session', () => {
  const googleEnvironment = {
    INHERITI_AUTOMATION_PROVIDER: 'GOOGLE_CLOUD',
    INHERITI_AUTOMATION_CONNECTION_ID: 'connection-1',
    INHERITI_AUTOMATION_AUDIENCE: 'https://business.example/automation/connection-1',
  };

  it('uses fresh metadata identity tokens for start and renew', async () => {
    const paths: string[] = [];
    const bodies: unknown[] = [];
    let proofNumber = 0;
    const transport = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input));
      paths.push(url.pathname);
      bodies.push(init?.body ? JSON.parse(String(init.body)) : undefined);
      if (url.hostname === 'metadata.google.internal') {
        expect(init?.headers).toEqual({ 'Metadata-Flavor': 'Google' });
        expect(init?.redirect).toBe('error');
        expect(url.searchParams.get('audience')).toBe(googleEnvironment.INHERITI_AUTOMATION_AUDIENCE);
        return new Response(`google-proof-${++proofNumber}`);
      }
      if (url.pathname.endsWith('/end')) return Response.json({ ok: true });
      return Response.json({ ok: true, result: {
        sessionToken: proofNumber === 1 ? 'first-token' : 'second-token',
        expiresAt: new Date(Date.now() + (proofNumber === 1 ? 15_000 : 120_000)).toISOString(),
      } });
    });
    clientFactory.mockImplementation(({ getBearerToken }) => ({ getPlan: vi.fn(), openReveal: vi.fn(), getBearerToken }));
    await withAutomationSecrets('https://business.example/api', googleEnvironment, async (context) => {
      expect(await context.core.getAccessToken()).toBe('second-token');
    }, transport);
    expect(paths).toEqual([
      '/computeMetadata/v1/instance/service-accounts/default/identity', '/automation/jobs',
      '/computeMetadata/v1/instance/service-accounts/default/identity', '/automation/jobs/renew', '/automation/jobs/end',
    ]);
    expect(bodies[1]).toEqual({ connectionId: 'connection-1', proof: 'google-proof-1' });
    expect(bodies[3]).toEqual({ proof: 'google-proof-2' });
  });

  it('fails before job start for wrong audience or oversized proof', async () => {
    const transport = vi.fn(async () => new Response(new ReadableStream({
      start(controller) {
        controller.enqueue(new Uint8Array(16_384));
        controller.enqueue(new Uint8Array(1));
        controller.close();
      },
    })));
    await expect(withAutomationSecrets('https://business.example/api', { ...googleEnvironment, INHERITI_AUTOMATION_AUDIENCE: 'wrong' }, async () => 0, transport))
      .rejects.toThrow('automation_google_audience_invalid');
    expect(transport).not.toHaveBeenCalled();
    await expect(withAutomationSecrets('https://business.example/api', googleEnvironment, async () => 0, transport))
      .rejects.toThrow('automation_google_proof_invalid');
    expect(transport).toHaveBeenCalledTimes(1);
  });
});

describe('AWS automation secret session', () => {
  it('identifies an AWS metadata timeout during pairing', async () => {
    const calls: string[] = [];
    const transport = vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(String(input));
      calls.push(url.pathname);
      if (url.hostname === '169.254.169.254') throw new DOMException('Timed out', 'TimeoutError');
      return Response.json({ ok: true, result: { challenge: 'a'.repeat(43), expiresAt: new Date(Date.now() + 60_000).toISOString() } });
    });
    await expect(pairAutomationIdentity('https://business.example/api', {
      INHERITI_AUTOMATION_PROVIDER: 'AWS', INHERITI_AUTOMATION_CONNECTION_ID: 'connection-1', AWS_REGION: 'us-east-1',
    }, transport)).rejects.toThrow('automation_aws_metadata_timeout');
    expect(calls).toEqual(['/automation/jobs/aws-challenge', '/latest/api/token']);
  });

  it('rejects ECS host escapes and oversized metadata without a content length', async () => {
    const base = { INHERITI_AUTOMATION_PROVIDER: 'AWS', INHERITI_AUTOMATION_CONNECTION_ID: 'connection-1', AWS_REGION: 'us-east-1' };
    const challenge = Response.json({ ok: true, result: { challenge: 'a'.repeat(43), expiresAt: new Date(Date.now() + 60_000).toISOString() } });
    const escaped = vi.fn(async () => challenge.clone());
    await expect(withAutomationSecrets('https://business.example/api', {
      ...base, AWS_CONTAINER_CREDENTIALS_RELATIVE_URI: '//attacker.example/v2/credentials',
    }, async () => 0, escaped)).rejects.toThrow('automation_aws_role_credentials_required');
    expect(escaped).toHaveBeenCalledTimes(1);
    const oversized = vi.fn(async (input: RequestInfo | URL) => {
      if (new URL(String(input)).hostname !== '169.254.170.2') return challenge.clone();
      return new Response(new ReadableStream({ start(controller) {
        controller.enqueue(new Uint8Array(16_384));
        controller.enqueue(new Uint8Array(1));
        controller.close();
      } }));
    });
    await expect(withAutomationSecrets('https://business.example/api', {
      ...base, AWS_CONTAINER_CREDENTIALS_RELATIVE_URI: '/v2/credentials/task',
    }, async () => 0, oversized)).rejects.toThrow('automation_aws_role_credentials_required');
    expect(oversized).toHaveBeenCalledTimes(2);
    const oversizedImdsToken = vi.fn(async (input: RequestInfo | URL) => {
      if (new URL(String(input)).hostname !== '169.254.169.254') return challenge.clone();
      return new Response(new ReadableStream({ start(controller) {
        controller.enqueue(new Uint8Array(4097));
        controller.close();
      } }));
    });
    await expect(withAutomationSecrets('https://business.example/api', base,
      async () => 0, oversizedImdsToken)).rejects.toThrow('automation_aws_role_credentials_required');
    expect(oversizedImdsToken).toHaveBeenCalledTimes(2);
  });

  it('requests a fresh challenge and signs it with temporary ECS role credentials for start and renew', async () => {
    const paths: string[] = [];
    const proofs: Array<Record<string, string>> = [];
    let challenges = 0;
    const transport = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input));
      paths.push(url.pathname);
      if (url.hostname === '169.254.170.2') return Response.json({
        AccessKeyId: 'ASIAEXAMPLE000000000', SecretAccessKey: 'synthetic-secret', Token: 'role-session-token',
        Expiration: new Date(Date.now() + 3_600_000).toISOString(),
      });
      if (url.pathname.endsWith('/aws-challenge')) return Response.json({ ok: true, result: {
        challenge: `challenge-${++challenges}`, expiresAt: new Date(Date.now() + 60_000).toISOString(),
      } });
      if (url.pathname.endsWith('/end')) return Response.json({ ok: true });
      const body = JSON.parse(String(init?.body));
      proofs.push(JSON.parse(body.proof));
      return Response.json({ ok: true, result: { sessionToken: 'bearer',
        expiresAt: new Date(Date.now() + (proofs.length === 1 ? 15_000 : 120_000)).toISOString() } });
    });
    clientFactory.mockImplementation(({ getBearerToken }) => ({ getPlan: vi.fn(), openReveal: vi.fn(), getBearerToken }));
    await withAutomationSecrets('https://business.example/api', {
      INHERITI_AUTOMATION_PROVIDER: 'AWS', INHERITI_AUTOMATION_CONNECTION_ID: 'connection-1',
      AWS_REGION: 'us-east-1', AWS_CONTAINER_CREDENTIALS_RELATIVE_URI: '/v2/credentials/task',
    }, async (context) => { await context.core.getAccessToken(); }, transport);
    expect(paths).toEqual([
      '/automation/jobs/aws-challenge', '/v2/credentials/task', '/automation/jobs',
      '/automation/jobs/aws-challenge', '/v2/credentials/task', '/automation/jobs/renew', '/automation/jobs/end',
    ]);
    expect(proofs.map((proof) => proof.challenge)).toEqual(['challenge-1', 'challenge-2']);
    expect(proofs[0]?.authorization).toContain('SignedHeaders=content-type;host;x-amz-date;x-amz-security-token;x-inheriti-aws-challenge');
    expect(proofs[0]?.securityToken).toBe('role-session-token');
    expect(proofs[0]?.region).toBe('us-east-1');
  });
});

it.each([
  [503, 'SERVICE_MAINTENANCE', 'service_maintenance'],
  [503, undefined, 'elements_api_unavailable'],
  [401, 'SERVICE_MAINTENANCE', 'automation_job_denied'],
])('does not replay a job request after status %s (%s)', async (status, wireCode, code) => {
  const transport = vi.fn(async (input: RequestInfo | URL) => {
    if (new URL(String(input)).hostname === 'token.actions.githubusercontent.com') return Response.json({ value: 'proof' });
    return wireCode ? Response.json({ ok: false, error: wireCode }, { status }) : new Response('Unavailable', { status });
  });
  const work = vi.fn();
  await expect(withAutomationSecrets('https://business.example/api', environment, work, transport)).rejects.toThrow(code);
  expect(work).not.toHaveBeenCalled();
  expect(transport.mock.calls.filter(([input]) => new URL(String(input)).hostname === 'business.example')).toHaveLength(1);
});
