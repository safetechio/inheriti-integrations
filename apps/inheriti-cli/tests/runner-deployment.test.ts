import { verify } from 'node:crypto';
import { copyFile, mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { ApprovedAutomationSetup, AutomationConnection, AutomationSetupOperations } from '@safetech/inheriti-elements-core/node-base';
import type { CliConfiguration } from '../src/configuration.js';
import { enrollRunner, prepareRunnerDeployment } from '../src/commands/runner-deployment.js';

const prompts = vi.hoisted(() => ({ promptSelect: vi.fn(), promptText: vi.fn() }));
vi.mock('../src/render/select.js', () => prompts);

const cwd = process.cwd();
const id = '3a37e640-7588-433c-b922-6d0476f5caa0';
const setup = { connectionId: id, planId: '02f2f0ad-0c54-4f71-a0f3-e5d85f68bf70', serviceName: 'Payments' } as ApprovedAutomationSetup;
const config = { apiUrl: 'https://business.example.test', environment: 'TEST', business: true } as CliConfiguration;
const mappings = [{ selector: 'stripe.key', envName: 'STRIPE_SECRET_KEY' }];
const lines: string[] = [];
const terminal = { interactive: true, stdoutIsTTY: true, columns: 120, write: (line: string) => lines.push(line), writeError: vi.fn() };
let root: string;
let target: string;
let operator: string;
let connection: AutomationConnection;
const create = vi.fn(async (input: AutomationConnection) => { connection = input; connection.status = 'PENDING_VERIFICATION'; });
const start = vi.fn(async () => ({ expiresAt: new Date(Date.now() + 600000).toISOString() }));
const operations = { listConnections: async () => [], createConnection: create, startPairing: start,
  getConnection: async () => connection } as unknown as AutomationSetupOperations;
const prepare = () => prepareRunnerDeployment(setup, mappings, config, operations, terminal, new AbortController().signal);
const manifest = 'inheriti-runner.json';

beforeEach(async () => {
  vi.resetAllMocks();
  lines.length = 0;
  root = await mkdtemp(join(tmpdir(), 'inheriti-deployment-'));
  operator = join(root, 'operator');
  target = join(root, 'target');
  await mkdir(operator);
  await mkdir(target);
  process.chdir(operator);
  vi.stubEnv('INHERITI_ELEMENTS_STATE_DIR', join(operator, 'state'));
  vi.stubEnv('INHERITI_AUTOMATION_PRIVATE_KEY_FILE', undefined);
});
afterEach(async () => {
  process.chdir(cwd);
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  await rm(root, { recursive: true, force: true });
});

it('prepares without a local key, confirms a target and checks the actual signed pairing request', async () => {
  let enrollment: Promise<number>;
  let resume!: (value: string) => void;
  const pairing = new Promise<string>(resolve => { resume = resolve; });
  let ready!: () => void;
  const displayed = new Promise<void>(resolve => { ready = resolve; });
  const redeem = vi.fn(async (url: URL, request: RequestInit) => {
    if (url.pathname === '/integrations/v1/automation-identity-pairings/challenge') {
      expect(JSON.parse(String(request.body))).toEqual({ connectionId: id });
      return Response.json({ ok: true, result: { challenge: 'a'.repeat(43) } });
    }
    expect(url.pathname).toBe('/integrations/v1/automation-identity-pairings/redeem');
    expect(start).toHaveBeenCalledOnce();
    const { connectionId, proof } = JSON.parse(String(request.body));
    expect(connectionId).toBe(id);
    const [header, body, signature] = proof.split('.');
    if (connection.trust.method !== 'PORTABLE_SIGNED_ASSERTION') throw new Error('Wrong provider');
    expect(verify(null, Buffer.from(header + '.' + body), connection.trust.publicKey, Buffer.from(signature, 'base64url'))).toBe(true);
    expect(JSON.parse(Buffer.from(body, 'base64url').toString())).toMatchObject({
      sub: id, pairingChallenge: 'a'.repeat(43), environment: 'TEST', aud: 'urn:inheriti:automation:connection:' + id,
    });
    connection.status = 'VERIFIED';
    return Response.json({ ok: true });
  });
  vi.stubGlobal('fetch', redeem);
  prompts.promptSelect.mockImplementation(async (title: string) => {
    if (title === 'Next step') { ready(); return pairing; }
    if (title.startsWith('Has the target')) {
      process.chdir(target);
      resume('verify');
      expect(await enrollment).toBe(0);
      process.chdir(operator);
      return 'verified';
    }
    return 'yes';
  });
  prompts.promptText.mockImplementationOnce(async () => {
    expect(await readdir(operator)).toEqual([manifest]);
    const data = await readFile(manifest, 'utf8');
    expect(data).not.toContain(root);
    expect(Object.keys(JSON.parse(data))).toEqual(['schema', 'version', 'deployment', 'environment', 'connectionId', 'planId', 'mappings']);
    await copyFile(manifest, join(target, manifest));
    process.chdir(target);
    vi.stubEnv('INHERITI_ELEMENTS_STATE_DIR', join(target, 'state'));
    enrollment = enrollRunner(config, terminal);
    await Promise.race([displayed, enrollment.then(() => { throw new Error('Target stopped early'); })]);
    process.chdir(operator);
    return lines.find(line => line.startsWith('Public code: '))!.split(': ')[1];
  });
  expect(await prepare()).toBe(true);
  expect(redeem).toHaveBeenCalledTimes(2);
  const fingerprint = lines.find(line => line.startsWith('Fingerprint: '))!.split(': ')[1]!;
  expect(lines.filter(line => line.includes(fingerprint))).toHaveLength(2);
  expect(await readdir(operator)).toEqual([manifest]);
  expect((await stat(join(target, 'state/runners', id + '.pem'))).mode & 0o777).toBe(0o600);
  expect(await readFile(join(target, 'inheriti-start.sh'), 'utf8')).toContain('STRIPE_SECRET_KEY=stripe.key');
  expect(lines.join(' ')).not.toContain('PRIVATE KEY');
  process.chdir(target);
  const key = join(target, 'state/runners', id + '.pem');
  await rm(key);
  prompts.promptSelect.mockResolvedValue('yes');
  await expect(enrollRunner(config, terminal)).rejects.toThrow('original runner');
  await expect(stat(key)).rejects.toMatchObject({ code: 'ENOENT' });
  expect(redeem).toHaveBeenCalledTimes(2);
});

it('keeps the operator offline from mutations when preparation is paused and rejects a changed environment', async () => {
  prompts.promptSelect.mockResolvedValue('yes');
  prompts.promptText.mockResolvedValue(undefined);
  expect(await prepare()).toBe(false);
  expect(await prepare()).toBe(false);
  expect(create).not.toHaveBeenCalled();
  expect(start).not.toHaveBeenCalled();
  const data = JSON.parse(await readFile(manifest, 'utf8'));
  data.environment = 'LIVE';
  await writeFile(manifest, JSON.stringify(data));
  await expect(enrollRunner(config, terminal)).rejects.toThrow('environment');
  await expect(prepare()).rejects.toThrow('already exists');
  expect(await readdir(operator)).toEqual([manifest]);
});

it('does not register a key if the comparison fails, or accept a pending connection as verified', async () => {
  const { generateKeyPairSync } = await import('node:crypto');
  const encoded = generateKeyPairSync('ed25519').publicKey.export({ type: 'spki', format: 'der' }).toString('base64url');
  prompts.promptText.mockResolvedValue(encoded);
  prompts.promptSelect.mockResolvedValueOnce('yes').mockResolvedValueOnce('no');
  expect(await prepare()).toBe(false);
  expect(create).not.toHaveBeenCalled();
  expect(start).not.toHaveBeenCalled();
  prompts.promptSelect.mockResolvedValueOnce('yes').mockResolvedValueOnce('yes').mockResolvedValueOnce('verified');
  await expect(prepare()).rejects.toThrow('verification is pending');
  expect(start).toHaveBeenCalledOnce();
  expect(await readdir(operator)).toEqual([manifest]);
});

it('keeps a different key until explicit replacement and matching fingerprint confirmation', async () => {
  const { generateKeyPairSync } = await import('node:crypto');
  const old = generateKeyPairSync('ed25519').publicKey.export({ type: 'spki', format: 'pem' }).toString();
  const encoded = generateKeyPairSync('ed25519').publicKey.export({ type: 'spki', format: 'der' }).toString('base64url');
  const current: AutomationConnection = { id, revision: 8, provider: 'PORTABLE', environment: 'TEST',
    name: 'Payments', status: 'VERIFIED', trust: { method: 'PORTABLE_SIGNED_ASSERTION', keyId: 'enroll_v1_' + id,
      environment: 'TEST', runnerSubject: id, publicKey: old } };
  const changeTrust = vi.fn(async (_id: string, trust: AutomationConnection['trust']) => {
    current.trust = trust;
    current.status = 'PENDING_VERIFICATION';
  });
  const ops = { ...operations, changeTrust, listConnections: async () => [current], getConnection: async () => current };
  const replace = () => prepareRunnerDeployment({ ...setup, runnerMode: 'DEPLOYMENT' }, mappings, config, ops, terminal, new AbortController().signal);
  prompts.promptText.mockResolvedValue(encoded);
  prompts.promptSelect.mockResolvedValueOnce('yes').mockResolvedValueOnce('no');
  expect(await replace()).toBe(false);
  prompts.promptSelect.mockResolvedValueOnce('yes').mockResolvedValueOnce('replace').mockResolvedValueOnce('no');
  expect(await replace()).toBe(false);
  expect(changeTrust).not.toHaveBeenCalled();
  prompts.promptSelect.mockResolvedValueOnce('yes').mockResolvedValueOnce('replace').mockResolvedValueOnce('yes').mockResolvedValueOnce('pause');
  expect(await replace()).toBe(false);
  expect(changeTrust).toHaveBeenCalledWith(id, expect.objectContaining({ publicKey: expect.not.stringContaining(old) }), 8);
  expect(start).toHaveBeenCalledOnce();
  expect(create).not.toHaveBeenCalled();
});
