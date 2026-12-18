import { generateKeyPairSync } from 'node:crypto';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { execFile } from 'node:child_process';
import { copyFile, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { parse, stringify } from 'yaml';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { composePreview, previewRunnerStart, saveComposeDeployment } from '../src/commands/runner-compose.js';
import { CLI_VERSION } from '../src/cli-version.js';
import { CLI_COMMAND } from '../src/install-identity.js';

const runtime = vi.hoisted(() => ({ path: '' }));
vi.mock('../src/cli-version.js', async original => {
  const cli = await original<typeof import('../src/cli-version.js')>();
  return { CLI_VERSION: cli.CLI_VERSION + '-local.0', get COMPOSE_RUNTIME() { return runtime.path; } };
});
const select = vi.hoisted(() => vi.fn());
vi.mock('../src/render/select.js', () => ({ promptSelect: select }));
const terminal = { interactive: true, columns: 100, stdoutIsTTY: true, write: vi.fn(), writeError: vi.fn() };
const cwd = process.cwd();
let root: string;
let key: string;
const service = { image: 'node:24-bookworm-slim', entrypoint: [], command: ['node', '/app.cjs', 'one argument'], user: String(process.getuid?.()) };
const preview = () => composePreview(terminal, ['API_TOKEN'], key);
const write = (changes: object) => writeFile('compose.yaml', stringify({ services: {
  api: Object.assign({}, service, changes), worker: { image: 'node:24-bookworm-slim', command: ['node', 'worker.js'] },
} }));

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'runner-compose-'));
  key = join(root, 'key.pem');
  await mkdir(join(root, 'release'));
  process.chdir(join(root, 'release'));
  vi.stubEnv('COMPOSE_FILE', undefined);
  select.mockImplementation((title: string) => title.startsWith('Which') ? 'api' : 'installed');
  terminal.write.mockClear();
});
afterEach(async () => {
  process.chdir(cwd);
  vi.unstubAllEnvs();
  await rm(root, { recursive: true, force: true });
});

it('previews only the selected service without copying the original environment or command', async () => {
  await write({ environment: { EXISTING: 'fixture-never-print' } });
  const before = await readFile('compose.yaml', 'utf8');
  const result = (await preview())!;
  expect(Object.keys(parse(result.content).services)).toEqual(['api']);
  expect(parse(result.content).services.api.command).toBeUndefined();
  expect(result.start).toContain('--no-deps api');
  expect(terminal.write).toHaveBeenCalledWith(expect.stringContaining('stops when authorization expires'));
  expect(result.rollback).not.toContain('compose.inheriti');
  expect(terminal.write.mock.calls.flat().join(' ')).not.toContain('fixture-never-print');
  expect(await readFile('compose.yaml', 'utf8')).toBe(before);
  select.mockReturnValue(undefined);
  expect(await preview()).toBeNull();
});

it.each([
  { command: 'node server.js' }, { command: ['sh', '-c', 'node server.js'] }, { entrypoint: ['custom'] },
  { user: '0' }, { environment: ['API_TOKEN=fixture'] }, { env_file: '.env' }, { deploy: { replicas: 2 } },
  { volumes: ['./data:/run/inheriti'] }, { privileged: true },
])('rejects unsafe service configuration %#', async changes => {
  await write(changes);
  await expect(preview()).rejects.toThrow();
  expect(terminal.write).not.toHaveBeenCalled();
});

it.runIf(process.env.INHERITI_TEST_COMPOSE === '1')('starts and recreates a network-isolated API with a read-only identity', async () => {
  const project = 'inheriti-test-' + root.split('-').at(-1)!.toLowerCase();
  const compose = (...args: string[]) => promisify(execFile)('docker', ['compose', '-p', project, '-f', 'compose.yaml',
    '-f', 'compose.inheriti.yaml', ...args], { timeout: 20000 });
  await writeFile(key, 'test-identity', { mode: 0o600 });
  await writeFile('app.cjs', `
    const assert = require('node:assert/strict')
    assert.equal(process.argv[2], 'one argument')
    assert.equal(process.env.API_TOKEN, 'synthetic-only')
    const server = require('node:http').createServer((req, res) => res.end('healthy'))
    server.listen(0, '127.0.0.1', async () => {
      const response = await fetch('http://127.0.0.1:' + server.address().port)
      assert.equal(await response.text(), 'healthy')
      console.log('API_OK')
      server.close()
    })
  `);
  await writeFile('fixture-cli', `#!/bin/sh
set -eu
if [ "$1" = --version ]; then echo '${CLI_VERSION}'; exit 0; fi
test "$1" = secrets
test "$2" = exec
shift 2
test "$(cat "$INHERITI_AUTOMATION_PRIVATE_KEY_FILE")" = test-identity
if (echo invalid >> "$INHERITI_AUTOMATION_PRIVATE_KEY_FILE") 2>/dev/null; then exit 1; fi
export API_TOKEN=synthetic-only
exec "$@"
`, { mode: 0o700 });
  await write({ entrypoint: undefined, network_mode: 'none', read_only: true, cap_drop: ['ALL'],
    volumes: ['./app.cjs:/app.cjs:ro', './fixture-cli:/usr/local/bin/' + CLI_COMMAND + ':ro'] });
  const result = (await preview())!;
  await saveComposeDeployment(result, '#!/bin/sh\nset -eu\nexec \'inheriti\' \'secrets\' \'exec\' "$@"\n', terminal);
  try {
    for (let i = 0; i < 2; i++) {
      const run = await compose('up', '--force-recreate', '--no-deps', '--exit-code-from', 'api', 'api');
      expect(run.stdout).toContain('API_OK');
    }
    expect(await readFile(key, 'utf8')).toBe('test-identity');
  } finally {
    await compose('down', '--volumes');
  }
}, 65000);

async function buildRunnerFixture() {
  const execute = promisify(execFile);
  runtime.path = join(root, 'dist', 'compose-runtime');
  await execute(process.execPath, ['--input-type=module', '-e',
    "import {buildCliBundles} from '../../scripts/build-cli-bundles.mjs'; await buildCliBundles(process.cwd(),process.argv[1]);",
    join(root, 'dist')], { cwd, env: { ...process.env, INHERITI_BUILD_DEPLOYMENT: 'local' } });
  const pair = generateKeyPairSync('ed25519');
  await writeFile(key, pair.privateKey.export({ type: 'pkcs8', format: 'pem' }), { mode: 0o600 });
  await writeFile('public.pem', pair.publicKey.export({ type: 'spki', format: 'pem' }));
  await execute(process.execPath, ['tests/fixtures/runner-release.mjs', process.cwd()], { cwd, timeout: 15000 });
}

async function prepareStandaloneRunner() {
  await buildRunnerFixture();
  await symlink(join(cwd, 'node_modules'), join(root, 'node_modules'), 'junction');
  await writeFile(join(root, 'package.json'), JSON.stringify({ type: 'module', version: CLI_VERSION }));
  await expect(readFile(join(root, 'dist/workers/ssdp-v2.node-worker.js'))).rejects.toMatchObject({ code: 'ENOENT' });
  await expect(readFile(join(runtime.path, 'ssdp-v2.node-worker.js'))).rejects.toMatchObject({ code: 'ENOENT' });
  const connection = '3a37e640-7588-433c-b922-6d0476f5caa0';
  const env = {
    HOME: root, PATH: process.env.PATH, TEST_SCOPE: 'authorized',
    INHERITI_AUTOMATION_PROVIDER: 'PORTABLE', INHERITI_AUTOMATION_CONNECTION_ID: connection,
    INHERITI_AUTOMATION_KEY_ID: connection, INHERITI_AUTOMATION_RUNNER_SUBJECT: connection,
    INHERITI_AUTOMATION_ENVIRONMENT: 'TEST', INHERITI_AUTOMATION_PRIVATE_KEY_FILE: key,
  };
  const runner = join(root, 'dist', 'runner.js');
  await copyFile(join(runtime.path, 'runner.js'), runner);
  const run = (entry: string, script: string) => promisify(execFile)(process.execPath, [
    '--require', join(process.cwd(), 'business.cjs'), entry,
    'secrets', 'exec', '02f2f0ad-0c54-4f71-a0f3-e5d85f68bf70', '--automation', '--env', 'API_TOKEN=stripe.key',
    '--', process.execPath, '-e', script,
  ], { env, timeout: 20000 });
  return { run, runner };
}

it('reconstructs in the standalone CLI and runner without external worker files', async () => {
  const { run, runner } = await prepareStandaloneRunner();
  for (const entry of [join(root, 'dist', 'main.js'), runner]) {
    const { stdout, stderr } = await run(entry, "process.exit(process.env.API_TOKEN === 'synthetic-only' ? 0 : 1)");
    expect(stdout).toContain('AUTHORIZED_JOB_ENDED');
    expect(stdout + stderr).not.toMatch(/UNEXPECTED_REQUEST|test-job-token|synthetic-only/);
  }
}, 60000);

it('detects a healthy stale process and verifies the replacement after restart with the same runner identity', async () => {
  const { run, runner } = await prepareStandaloneRunner();
  const observations: string[] = [];
  const provider = createServer((req, res) => {
    const auth = req.headers.authorization;
    const version = auth === 'Bearer synthetic-only' ? 'v1' : auth === 'Bearer synthetic-replacement' ? 'v2' : 'unknown';
    const accepted = version === 'v2' || (version === 'v1' && observations.length < 2);
    observations.push(version + (accepted ? ':accepted' : ':denied'));
    const finish = () => res.writeHead(accepted ? 204 : 401).end();
    // Replace the protected material while the first process is still running.
    if (observations.length === 1) {
      void promisify(execFile)(process.execPath, ['tests/fixtures/runner-release.mjs', process.cwd(), 'replacement'],
        { cwd, timeout: 10000 }).then(finish, () => res.writeHead(500).end());
    } else finish();
  });
  provider.listen(0, '127.0.0.1');
  await once(provider, 'listening');
  try {
    const address = provider.address();
    if (!address || typeof address === 'string') throw new Error('Missing provider address');
    const probe = async (statuses: number[]) => {
      const { stdout, stderr } = await run(runner, `
        (async () => {
          for (const expected of ${JSON.stringify(statuses)}) {
            const result = await fetch('http://127.0.0.1:${address.port}', {
              headers: { authorization: 'Bearer ' + process.env.API_TOKEN }
            });
            if (result.status !== expected) process.exit(1);
          }
        })();
      `);
      expect(stdout + stderr).not.toMatch(/synthetic-only|synthetic-replacement|test-job-token/);
    };
    await probe([204, 204, 401]);
    await probe([204]);
    expect(observations).toEqual(['v1:accepted', 'v1:accepted', 'v1:denied', 'v2:accepted']);
  } finally {
    provider.close();
  }
}, 60000);

it.runIf(process.env.INHERITI_TEST_COMPOSE === '1')('starts the packaged API only after both Agent releases and successful reconstruction', async () => {
  const docker = promisify(execFile);
  const project = 'inheriti-runtime-' + root.split('-').at(-1)!.toLowerCase();
  const compose = (...args: string[]) => docker('docker', ['compose', '-p', project, '-f', 'compose.yaml',
    '-f', 'compose.inheriti.yaml', ...args], { timeout: 45000, env: { ...process.env, DOCKER_BUILDKIT: '0' } });
  await buildRunnerFixture();
  await writeFile('probe', '');
  await writeFile('api.cjs', `
    const fs = require('node:fs')
    fs.writeFileSync('/probe', 'started')
    if (process.env.API_TOKEN !== 'synthetic-only') process.exit(2)
    const http = require('node:http')
    const server = http.createServer((req, res) => res.end('healthy'))
    server.listen(0, '127.0.0.1', () => {
      http.get('http://127.0.0.1:' + server.address().port, response => {
        if (response.statusCode === 200) fs.writeFileSync('/probe', 'healthy')
        response.resume()
        server.close()
      })
    })
  `);
  await write({ entrypoint: undefined, network_mode: 'none', read_only: true, cap_drop: ['ALL'],
    command: ['node', '/api.cjs'],
    environment: { NODE_OPTIONS: '--require=/business.cjs' },
    volumes: ['./probe:/probe', './api.cjs:/api.cjs:ro', './material.json:/material.json:ro',
      './business.cjs:/business.cjs:ro', './public.pem:/public.pem:ro'] });
  select.mockImplementation((title: string) => title.startsWith('Which') ? 'api' : 'build');
  const plan = (await preview())!;
  const image = parse(plan.content).services.api.image;
  expect(plan.embedded).toBe(true);
  expect(plan.start).toContain('--build');
  const { generateAutomationRuntimeBundle } = await import('@safetech/inheriti-elements-core/node-base');
  const bundle = generateAutomationRuntimeBundle({
    planId: '02f2f0ad-0c54-4f71-a0f3-e5d85f68bf70',
    connection: { id: '3a37e640-7588-433c-b922-6d0476f5caa0', name: 'Payments', provider: 'PORTABLE', environment: 'TEST',
      status: 'VERIFIED', trust: { method: 'PORTABLE_SIGNED_ASSERTION', keyId: '3a37e640-7588-433c-b922-6d0476f5caa0', runnerSubject: '3a37e640-7588-433c-b922-6d0476f5caa0',
        environment: 'TEST', publicKey: await readFile('public.pem', 'utf8') } },
    mappings: [{ selector: 'stripe.key', envName: 'API_TOKEN' }],
  });
  await saveComposeDeployment(plan, bundle.script, terminal);
  let built = false;
  try {
    const result = await compose('up', '--build', '--no-deps', '--exit-code-from', 'api', 'api').catch(error => error);
    built = true;
    expect(result.stdout).toContain('SIGNED_REQUEST_DENIED');
    expect(result.stdout + result.stderr).toContain('Inheriti® Business did not authorize the workload');
    expect(await readFile('probe', 'utf8')).toBe('');
    expect(result.code).toBe(1);
    const offline = await compose('run', '--rm', '--no-deps', '-T', '-e', 'TEST_SCOPE=offline', 'api').catch(error => error);
    expect(offline.code).toBe(1);
    expect(offline.stdout + offline.stderr).toContain('Cannot reach Inheriti® Business');
    expect(await readFile('probe', 'utf8')).toBe('');
    const mismatch = await compose('run', '--rm', '--no-deps', '-T', '-e', 'TEST_SCOPE=mismatch', 'api').catch(error => error);
    expect(mismatch.stdout).toContain('MISMATCHED_JOB_ENDED');
    expect(mismatch.stdout).not.toMatch(/UNEXPECTED_REQUEST|test-job-token/);
    expect(mismatch.code).toBe(1);
    expect(mismatch.stdout + mismatch.stderr).toContain('different job');
    expect(await readFile('probe', 'utf8')).toBe('');
    const authorized = await compose('run', '--rm', '--no-deps', '-T', '-e', 'TEST_SCOPE=authorized', 'api');
    expect(await readFile('probe', 'utf8')).toBe('healthy');
    expect(authorized.stdout).toContain('AUTHORIZED_JOB_ENDED');
    expect(authorized.stdout + authorized.stderr).not.toMatch(/UNEXPECTED_REQUEST|test-job-token|synthetic-only/);
  } finally {
    await compose('down', '--volumes');
    if (built) await docker('docker', ['image', 'rm', image]);
  }
}, 95000);

it('suggests the project start script without displaying or executing its contents', async () => {
  const content = JSON.stringify({ packageManager: 'yarn@4.1.0', scripts: { start: 'echo fixture-never-print > ran' } });
  await writeFile('package.json', content);
  expect(await previewRunnerStart(terminal, ['API_TOKEN'], key)).toEqual({ start: './inheriti-start.sh yarn start' });
  expect(terminal.write.mock.calls.flat().join(' ')).not.toContain('fixture-never-print');
  expect(await readFile('package.json', 'utf8')).toBe(content);
  await expect(readFile('ran')).rejects.toMatchObject({ code: 'ENOENT' });
  await writeFile('package-lock.json', '{}');
  expect(await previewRunnerStart(terminal, [], key)).toEqual({});
});

it('lets the user choose a host process over Compose and cancel Dockerfile-only setup', async () => {
  await write({});
  await writeFile('package.json', JSON.stringify({ scripts: { start: 'node server.js' } }));
  await writeFile('yarn.lock', '');
  select.mockResolvedValueOnce('package');
  expect(await previewRunnerStart(terminal, [], key)).toEqual({ start: './inheriti-start.sh yarn start' });
  await rm('compose.yaml');
  await writeFile('Dockerfile', 'FROM scratch');
  select.mockResolvedValueOnce('cancel');
  expect(await previewRunnerStart(terminal, [], key)).toBeNull();
});
