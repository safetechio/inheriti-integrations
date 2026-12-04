import { createHash, createPrivateKey, createPublicKey, generateKeyPairSync, randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { mkdtemp, mkdir, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { pathToFileURL } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { completeWords } from '../src/commands/completion.js';
import { commandUsage } from '../src/commands/help.js';
import { SafeKeyAgentCommand } from '../src/commands/safekey-agent.js';
import { SafeKeyAgentEnrollmentCommand } from '../src/commands/safekey-agent-enrollment.js';

const cliBuild = vi.hoisted(() => ({ deployment: 'prod' as string | undefined }));
vi.mock('../src/configuration.js', async (original) => ({
  ...(await original<object>()),
  get BUILD_DEPLOYMENT() { return cliBuild.deployment; },
}));

const directories: string[] = [];
const servers: ReturnType<typeof createServer>[] = [];
const enrollmentId = '861b6cc1-8b60-4549-8ec4-7bbf54431073';
const sdk = 'safetech-safekey-agent-sdk-1.2.3-dev.1.tgz';
const starterManifest = (dependency: string) => JSON.stringify({ dependencies: { '@safetech/safekey-agent-sdk': dependency } });
const testTerminal = () => {
  const output: string[] = [];
  const errors: string[] = [];
  return { output, errors, write: (line: string) => output.push(line), writeError: (line: string) => errors.push(line),
    stdoutIsTTY: false, interactive: false, columns: 120 };
};
const directory = async () => {
  const path = await mkdtemp(join(tmpdir(), 'inheriti-safekey-agent-'));
  directories.push(path);
  return path;
};
afterEach(async () => {
  cliBuild.deployment = 'prod';
  await Promise.all(servers.splice(0).map((server) => new Promise<void>((resolve) => server.close(() => resolve()))));
  await Promise.all(directories.splice(0).map((path) => rm(path, { recursive: true, force: true })));
});

describe('SafeKey Agent local commands', () => {
  it('generates the starter with its dotfiles, lockfile and SDK only in a new directory', async () => {
    const root = await directory();
    const assets = join(root, 'assets');
    await mkdir(assets);
    await writeFile(join(assets, 'safekey-agent-starter.json'), JSON.stringify({
      '.gitignore': 'node_modules\n', 'package-lock.json': '{}', 'src/index.js': 'export {};',
      'package.json': starterManifest(`file:vendor/${sdk}`),
    }));
    await writeFile(join(assets, sdk), 'packed sdk');
    const terminal = testTerminal();
    const output = join(root, 'starter');
    const bundle = pathToFileURL(`${assets}/`);
    expect(await SafeKeyAgentCommand.execute(['init', output], terminal, 'Usage', bundle)).toBe(0);
    expect(await readFile(join(output, '.gitignore'), 'utf8')).toBe('node_modules\n');
    expect(await readFile(join(output, 'package-lock.json'), 'utf8')).toBe('{}');
    expect(await readFile(join(output, 'vendor', sdk), 'utf8')).toBe('packed sdk');
    await writeFile(join(output, '.gitignore'), 'operator contents');
    expect(await SafeKeyAgentCommand.execute(['init', output], terminal, 'Usage', bundle)).toBe(1);
    expect(await readFile(join(output, '.gitignore'), 'utf8')).toBe('operator contents');
  });

  it('generates a release-pinned starter without a bundled tarball', async () => {
    const root = await directory();
    const asset = 'https://github.com/safetechio/inheriti-integrations/releases/download/safekey-agent-sdk-v0.1.0/safetech-safekey-agent-sdk-0.1.0.tgz';
    const manifest = starterManifest(asset);
    await writeFile(join(root, 'safekey-agent-starter.json'), JSON.stringify({
      'package.json': manifest, 'package-lock.json': '{}',
    }));
    const output = join(root, 'starter');
    expect(await SafeKeyAgentCommand.execute(['init', output], testTerminal(), 'Usage', pathToFileURL(`${root}/`))).toBe(0);
    expect(await readFile(join(output, 'package.json'), 'utf8')).toBe(manifest);
    expect((await readdir(output)).sort()).toEqual(['package-lock.json', 'package.json']);
  });

  it('rejects a local tarball path outside the bundle before creating the destination', async () => {
    const root = await directory();
    await writeFile(join(root, 'safekey-agent-starter.json'), JSON.stringify({
      'package.json': starterManifest(`file:vendor/../${sdk}`),
    }));
    const output = join(root, 'starter');
    expect(await SafeKeyAgentCommand.execute(['init', output], testTerminal(), 'Usage', pathToFileURL(`${root}/`))).toBe(1);
    expect(await readdir(root)).toEqual(['safekey-agent-starter.json']);
  });

  it('documents setup without a deployment flag', async () => {
    const terminal = testTerminal();
    const usage = commandUsage(['safekey-agent', 'setup'], {});
    expect(usage).toContain('setup DIRECTORY');
    expect(usage).not.toContain('--env');
    expect(usage).toContain('does not verify runtime readiness or complete provisioning');
    await completeWords(undefined, terminal, ['safekey-agent', ''], {});
    expect(terminal.output).toContain('setup\tConfigure a generated starter');
    terminal.output.length = 0;
    await completeWords(undefined, terminal, ['safekey-agent', 'setup', './agent', '--'], {});
    expect(terminal.output).toEqual(['--help\t']);
  });

  it.each(['local', 'dev', 'stg'])('writes the %s CLI build deployment into the starter', async (deployment) => {
    cliBuild.deployment = deployment;
    const root = await directory();
    const starter = new URL('../../safekey-agent-starter/template/package.json', import.meta.url);
    await writeFile(join(root, 'package.json'), await readFile(starter));
    expect(await SafeKeyAgentCommand.execute(['setup', root], testTerminal(), 'Usage', pathToFileURL(`${root}/`))).toBe(0);
    expect(await readFile(join(root, '.env'), 'utf8')).toBe(`SAFEKEY_AGENT_ENV=${deployment}\n`);
  });

  it('configures a generated starter with private files, without overwriting an existing setup', async () => {
    const starter = new URL('../../safekey-agent-starter/template/package.json', import.meta.url);
    const root = await directory();
    await writeFile(join(root, 'package.json'), await readFile(starter));
    const terminal = testTerminal();
    const bundle = pathToFileURL(`${root}/`);
    const setup = (...args: string[]) => SafeKeyAgentCommand.execute(['setup', root, ...args], terminal, 'Usage', bundle);

    expect(await setup('--env', 'dev')).toBe(1);
    expect(await readdir(root)).toEqual(['package.json']);

    // Preserve an existing config and remove files created by the failed attempt.
    await writeFile(join(root, '.env'), 'CUSTOM_SETTING=1\n');
    expect(await setup()).toBe(1);
    expect(await readFile(join(root, '.env'), 'utf8')).toBe('CUSTOM_SETTING=1\n');
    expect((await readdir(root)).sort()).toEqual(['.env', 'package.json']);
    await rm(join(root, '.env'));

    expect(await setup()).toBe(0);
    expect(terminal.output).toContain('SafeKey Agent configuration prepared. Provisioning is not complete; runtime readiness has not been verified. See the starter README.md for the supported next steps.');
    expect(await readFile(join(root, '.env'), 'utf8')).toBe('SAFEKEY_AGENT_ENV=prod\n');
    expect(JSON.parse(await readFile(join(root, 'data', 'policy.json'), 'utf8'))).toEqual({ version: 1, mode: 'basic' });
    const signing = await readFile(join(root, 'keys', 'signing.pem'));
    const wrapping = await readFile(join(root, 'keys', 'wrapping.pem'));
    const custody = await readFile(join(root, 'keys', 'custody-1.key'));
    const operator = await readFile(join(root, 'keys', 'operator-token'), 'utf8');
    expect(createPrivateKey(signing).asymmetricKeyType).toBe('ed25519');
    expect(createPrivateKey(wrapping).asymmetricKeyDetails?.modulusLength).toBe(3072);
    const wrappingFingerprint = createHash('sha256').update(createPublicKey(wrapping).export({ type: 'spki', format: 'der' })).digest('hex');
    expect(terminal.output).toContain(`Wrapping key fingerprint: ${wrappingFingerprint}`);
    expect(terminal.output.join('\n')).not.toContain('PRIVATE KEY');
    expect(custody).toHaveLength(32);
    expect(operator).toMatch(/^[0-9a-f]{64}$/u);
    if (process.platform !== 'win32') {
      for (const path of ['keys', 'data']) expect((await stat(join(root, path))).mode & 0o777).toBe(0o700);
      for (const path of ['.env', 'keys/signing.pem', 'keys/wrapping.pem', 'keys/custody-1.key', 'keys/operator-token', 'data/policy.json']) {
        expect((await stat(join(root, path))).mode & 0o777).toBe(0o600);
      }
    }
    expect(await setup()).toBe(1);
    expect(await readFile(join(root, '.env'), 'utf8')).toBe('SAFEKEY_AGENT_ENV=prod\n');
    expect(await readFile(join(root, 'keys', 'operator-token'), 'utf8')).toBe(operator);
    expect([...terminal.output, ...terminal.errors].join('\n')).not.toContain(operator);
  });

  it('refuses to configure directories that do not contain a generated starter', async () => {
    const root = await directory();
    await writeFile(join(root, 'package.json'), '{"name":"another-app"}');
    const terminal = testTerminal();
    expect(await SafeKeyAgentCommand.execute(['setup', root], terminal, 'Usage', pathToFileURL(`${root}/`))).toBe(1);
    expect(await readdir(root)).toEqual(['package.json']);
  });

  it('sends tokens to the loopback link endpoint and prints only the comparison code', async () => {
    const root = await directory();
    const operator = 'a'.repeat(64);
    const token = 'B'.repeat(43);
    const operatorFile = join(root, 'operator-token');
    await writeFile(operatorFile, `${operator}\n`);
    const received: unknown[] = [];
    const server = createServer(async (request, response) => {
      if (request.url === '/link' && request.method === 'POST') {
        let body = '';
        for await (const chunk of request) body += chunk;
        received.push(request.headers.authorization, JSON.parse(body));
        response.end(JSON.stringify({ id: enrollmentId, comparisonCode: '00012345', expiresAt: '2030-01-01T00:00:00Z', token }));
      } else response.end(JSON.stringify({ status: 'ready', ready: true, token }));
    });
    servers.push(server);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('Expected TCP address');
    const url = `http://localhost:${address.port}`;
    const terminal = testTerminal();
    const args = ['link', '--url', url, '--operator-token-file', operatorFile, '--enrollment-id', enrollmentId, '--label', 'Agent'];
    const bundle = pathToFileURL(`${root}/`);
    const input = Readable.from([`${token}\n`]) as typeof process.stdin;
    expect(await SafeKeyAgentCommand.execute(args, terminal, 'Usage', bundle, input)).toBe(0);
    expect(received).toEqual([`Bearer ${operator}`, { id: enrollmentId, label: 'Agent', token }]);
    expect(terminal.output).toEqual(['Comparison code: 00012345']);
    expect(await SafeKeyAgentCommand.execute(['status', '--url', url], terminal, 'Usage', bundle)).toBe(0);
    expect(terminal.output.at(-1)).toBe('{"status":"ready","ready":true}');
    expect(terminal.output.join()).not.toContain(token);
    expect(terminal.output.join()).not.toContain(operator);
  });

  it.each(['test-request-123', 'spoofed\n'])('prints only allowlisted degraded status diagnostics (%j)', async requestId => {
    const root = await directory();
    const server = createServer((_request, response) => {
      response.end(JSON.stringify({
        status: 'degraded', ready: false, lastFailure: {
          operation: 'Installation status check', status: 400, code: 'Bad Request',
          requestId, description: 'private-value',
        },
      }));
    });
    servers.push(server);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('Expected TCP address');
    const terminal = testTerminal();
    expect(await SafeKeyAgentCommand.execute(['status', '--url', `http://localhost:${address.port}`],
      terminal, 'Usage', pathToFileURL(`${root}/`))).toBe(0);
    expect(JSON.parse(terminal.output.at(-1)!)).toEqual({
      status: 'degraded', ready: false, lastFailure: {
        operation: 'Installation status check', status: 400, code: 'Bad Request',
        ...(requestId.includes('\n') ? {} : { requestId }),
      },
    });
  });

  it('rejects non-loopback URLs and redirects', async () => {
    const server = createServer((_request, response) => {
      response.writeHead(307, { location: 'http://127.0.0.1:1/status' }).end();
    });
    servers.push(server);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('Expected TCP address');
    const terminal = testTerminal();
    const bundle = pathToFileURL(`${await directory()}/`);
    expect(await SafeKeyAgentCommand.execute(['status', '--url', 'http://localhost@example.org'], terminal, 'Usage', bundle)).toBe(1);
    expect(await SafeKeyAgentCommand.execute(['status', '--url', `http://127.0.0.1:${address.port}`], terminal, 'Usage', bundle)).toBe(1);
    expect(terminal.output).toEqual([]);
    expect(terminal.errors).toHaveLength(2);
  });
});

describe('SafeKey Agent CLI enrollment', () => {
  async function fixture() {
    const root = await directory();
    const tenantId = randomUUID();
    const operatorToken = 'a'.repeat(64);
    const accessToken = 'test-access-token';
    const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
    const fingerprint = createHash('sha256').update(publicKey.export({ format: 'der', type: 'spki' })).digest('hex');
    await mkdir(join(root, 'keys'));
    await mkdir(join(root, 'data'));
    await writeFile(join(root, 'keys', 'wrapping.pem'), privateKey.export({ format: 'pem', type: 'pkcs8' }));
    await writeFile(join(root, 'keys', 'operator-token'), operatorToken);
    const path = join(root, 'data', 'installation.json');
    const terminal = { ...testTerminal(), interactive: true };
    return { root, tenantId, operatorToken, accessToken, fingerprint, path, terminal };
  }

  it('registers a token proof, verifies the Agent key and human code, and installs the Business configuration', async () => {
    const { root, tenantId, operatorToken, accessToken, fingerprint, path, terminal } = await fixture();
    let proof: string | undefined;
    let enrollmentId: string | undefined;
    let token: string | undefined;
    let confirmation: { installationId: string; memberId: string; comparisonCode: string } | undefined;
    const comparisonCode = '01234567';
    const server = createServer(async (request, response) => {
      let body = '';
      for await (const chunk of request) body += chunk;
      expect(request.url).toBe('/link');
      expect(request.headers.authorization).toBe(`Bearer ${operatorToken}`);
      const link = JSON.parse(body);
      expect(link.id).toBe(enrollmentId);
      token = link.token;
      expect(createHash('sha256').update(link.token).digest('hex')).toBe(proof);
      response.end(JSON.stringify({ id: enrollmentId, comparisonCode, expiresAt: '2030-01-01T00:00:00Z' }));
    });
    servers.push(server);
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('Expected TCP address');
    let businessFingerprint = '0'.repeat(64);
    let replacement: string | undefined;
    let cancelled = 0;
    let invited = 0;
    let confirmed = 0;
    let failure: 'confirm' | 'denied' | 'lookup' | undefined;
    const session = {
      apiUrl: 'https://business.example/integrations/',
      organizationId: tenantId,
      environment: 'TEST' as const,
      getBearerToken: async () => accessToken,
      fetchImpl: async (input: URL | RequestInfo, init?: RequestInit) => {
        const pathname = new URL(input.toString()).pathname;
        const headers = new Headers(init?.headers);
        expect(headers.get('authorization')).toBe(`Bearer ${accessToken}`);
        expect(headers.get('x-organization-id')).toBe(tenantId);
        expect(headers.get('x-elements-environment')).toBe('TEST');
        if (pathname === '/integrations/v1/safekey-agent/enrollments') {
          invited++;
          const enrollment = JSON.parse(String(init?.body));
          expect(Object.keys(enrollment).sort()).toEqual(replacement ? ['id', 'invitationProof', 'memberId'] : ['id', 'invitationProof']);
          expect(enrollment.memberId).toBe(replacement);
          enrollmentId = enrollment.id;
          proof = enrollment.invitationProof;
          return Response.json({ ok: true });
        }
        if (pathname === `/integrations/v1/safekey-agent/enrollments/${enrollmentId}`) {
          if (init?.method === 'DELETE') {
            cancelled++;
            return Response.json({ ok: true });
          }
          return Response.json({ ok: true, result: { id: enrollmentId, status: 'PROVED', candidate: { wrappingFingerprint: businessFingerprint } } });
        }
        if (pathname === `/integrations/v1/safekey-agent/enrollments/${enrollmentId}/confirm`) {
          confirmed++;
          confirmation = JSON.parse(String(init?.body));
          expect(confirmation?.comparisonCode).toBe(comparisonCode);
          if (failure === 'confirm') throw new TypeError('Lost confirmation response');
          if (failure === 'denied') return new Response(null, { status: 403 });
          return Response.json({ ok: true });
        }
        expect(pathname).toBe(`/integrations/v1/safekey-agent/members/${confirmation?.memberId}/installation`);
        if (failure === 'lookup') return new Response(null, { status: 403 });
        return Response.json({ ok: true, result: {
          id: confirmation?.installationId, memberId: confirmation?.memberId, status: 'ACTIVE', revision: replacement ? 2 : 1, wrappingFingerprint: fingerprint,
        } });
      },
    };
    const args = ['enroll', root, '--url', `http://127.0.0.1:${address.port}`, '--label', 'Agent'];
    const enroll = (confirm: () => Promise<string>) => SafeKeyAgentEnrollmentCommand.execute(args, terminal, 'Usage', session, confirm);
    expect(await enroll(async () => { throw new Error('Must not ask for confirmation'); })).toBe(1);
    expect(terminal.errors.at(-1)).toContain('different Agent verification key');
    expect(confirmation).toBeUndefined();
    businessFingerprint = fingerprint;
    expect(await enroll(async () => '11111111')).toBe(1);
    expect(confirmation).toBeUndefined();
    let overlapping: Promise<number> | undefined;
    expect(await enroll(async () => {
      overlapping = enroll(async () => comparisonCode);
      return comparisonCode;
    })).toBe(0);
    expect(await overlapping).toBe(1);
    expect(invited).toBe(3);
    expect(cancelled).toBe(2);
    expect(JSON.parse(await readFile(path, 'utf8'))).toEqual({
      tenantId, memberId: confirmation?.memberId, installationId: confirmation?.installationId, revision: 1,
    });
    replacement = confirmation?.memberId;
    const previous = confirmation?.installationId;
    expect(replacement).toBeTruthy();
    expect(await SafeKeyAgentEnrollmentCommand.execute([...args, '--replace', replacement!], terminal, 'Usage', session,
      async () => comparisonCode)).toBe(0);
    expect(confirmation?.installationId).not.toBe(previous);
    expect(JSON.parse(await readFile(path, 'utf8'))).toEqual({
      tenantId, memberId: replacement, installationId: confirmation?.installationId, revision: 2,
    });
    expect(await readdir(join(root, 'data'))).toEqual(['installation.json']);
    const saved = await readFile(path, 'utf8');
    for (const [stage, message] of [
      ['confirm', `The link outcome is unconfirmed. Verify the intended Agent installation for member ID ${replacement} in Business before repeating enrollment.`],
      ['denied', 'Check the organisation and your SafeKey Agent administration permissions.'],
      ['lookup', 'Business confirmed the link. The local configuration could not be verified.'],
    ] as const) {
      failure = stage;
      const priorConfirmations = confirmed;
      const priorInvitations = invited;
      const priorErrors = terminal.errors.length;
      expect(await SafeKeyAgentEnrollmentCommand.execute([...args, '--replace', replacement!], terminal, 'Usage', session,
        async () => comparisonCode)).toBe(1);
      expect(terminal.errors.at(-1)).toContain(message);
      if (stage === 'denied') expect(terminal.errors.slice(priorErrors)).toEqual([message]);
      expect(confirmed).toBe(priorConfirmations + 1);
      expect(invited).toBe(priorInvitations + 1);
      expect(cancelled).toBe(2);
      expect(await readFile(path, 'utf8')).toBe(saved);
    }
    const output = [...terminal.output, ...terminal.errors].join('\n');
    expect(output).toContain('SafeKey Agent: Agent');
    expect(output).toContain('Installation configuration saved. Runtime readiness and overall provisioning have not been verified.');
    expect(output).toContain(`Comparison code from the Agent: ${comparisonCode}`);
    expect(output).not.toContain(token);
    expect(output).not.toContain(accessToken);
    expect(output).not.toContain(operatorToken);
    expect(output).not.toContain('Lost confirmation response');
  });

  it('recovers the current configuration and refuses to overwrite foreign or newer installations', async () => {
    const { root, tenantId, accessToken, fingerprint, terminal } = await fixture();
    const mountedData = join(root, 'mounted');
    const path = join(mountedData, 'installation.json');
    await mkdir(mountedData);
    await mkdir(`${path}.lock`);
    await writeFile(join(`${path}.lock`, 'owner'), '2147483647');
    const memberId = randomUUID();
    const installationId = randomUUID();
    const command = () => SafeKeyAgentEnrollmentCommand.execute(['install', root, '--member', memberId, '--data-dir', mountedData], terminal, 'Usage', {
      apiUrl: 'https://business.example/integrations/',
      organizationId: tenantId,
      environment: 'TEST',
      getBearerToken: async () => accessToken,
      fetchImpl: async () => Response.json({ ok: true, result: {
        id: installationId, memberId, status: 'ACTIVE', revision: 2, wrappingFingerprint: fingerprint,
      } }),
    });
    const prior = { tenantId, memberId, installationId: randomUUID(), revision: 1 };
    await writeFile(path, JSON.stringify(prior));
    expect(await command()).toBe(0);
    expect(JSON.parse(await readFile(path, 'utf8'))).toEqual({ ...prior, installationId, revision: 2 });
    expect(await command()).toBe(0);
    for (const existing of [{ ...prior, revision: 3 }, { ...prior, memberId: randomUUID() }, { ...prior, tenantId: randomUUID() }]) {
      await writeFile(path, JSON.stringify(existing));
      expect(await command()).toBe(1);
      expect(JSON.parse(await readFile(path, 'utf8'))).toEqual(existing);
      expect(await readdir(mountedData)).toEqual(['installation.json']);
      expect(await readdir(join(root, 'data'))).toEqual([]);
    }
  });

  it.each([[503, 'SERVICE_MAINTENANCE', 'temporarily unavailable for maintenance'], [503, undefined, 'plan service is unavailable'],
    [401, 'SERVICE_MAINTENANCE', 'Sign in']])('preserves installation on a failed Business lookup (%s)', async (status, wireCode, expected) => {
    const { root, tenantId, accessToken, terminal, path } = await fixture();
    let calls = 0;
    expect(await SafeKeyAgentEnrollmentCommand.execute(['install', root, '--member', enrollmentId], terminal, 'Usage', {
      apiUrl: 'https://business.example/integrations/', organizationId: tenantId, environment: 'TEST',
      getBearerToken: async () => accessToken, fetchImpl: async (_input, init) => {
        calls++;
        expect(init?.method).toBe('GET');
        return wireCode ? Response.json({ error: wireCode }, { status }) : new Response('Unavailable', { status });
      },
    })).toBe(1);
    expect(calls).toBe(1);
    expect(terminal.errors.join(' ')).toContain(expected);
    await expect(readFile(path, 'utf8')).rejects.toMatchObject({ code: 'ENOENT' });
  });

});
