import { createHash, createPublicKey } from 'node:crypto';
import { lstat, readFile } from 'node:fs/promises';
import { CLI_VERSION as version } from '../cli-version.js';
import { hostname } from 'node:os';
import { generateAutomationRuntimeBundle } from '@safetech/inheriti-elements-core/node-base';
import type { ApprovedAutomationSetup, AutomationConnection, AutomationSetupOperations } from '@safetech/inheriti-elements-core/node-base';
import { pairAutomationIdentity } from '../automation-secrets.js';
import type { CliConfiguration } from '../configuration.js';
import { CLI_COMMAND } from '../install-identity.js';
import type { Terminal } from '../output.js';
import { promptSelect, promptText } from '../render/select.js';
import { previewRunnerStart, saveComposeDeployment } from './runner-compose.js';
import { portableRunnerSetup, runnerKeyPath, saveRunnerFile, saveRunnerLauncher } from './portable-runner-setup.js';

const file = 'inheriti-runner.json';
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
type Mapping = { envName: string; selector: string };
type Manifest = {
  schema: 1; version: string; deployment: string; environment: 'TEST' | 'LIVE';
  connectionId: string; planId: string; mappings: Mapping[];
};

function fingerprint(content: string, publicKey: string) {
  return createHash('sha256').update(content).update(publicKey.trim()).digest('hex').slice(0, 24).match(/.{4}/g)!.join('-');
}

const enrollmentKeyId = (id: string) => 'enroll_v1_' + id;

function connectionFor(manifest: Manifest, publicKey: string): AutomationConnection {
  const id = manifest.connectionId;
  return { id, name: 'Custom runner', provider: 'PORTABLE', environment: manifest.environment, status: 'PENDING_VERIFICATION',
    trust: { method: 'PORTABLE_SIGNED_ASSERTION', keyId: enrollmentKeyId(id), runnerSubject: id, environment: manifest.environment, publicKey } };
}

function checkTrust(actual: AutomationConnection, expected: AutomationConnection) {
  const trust = actual.trust;
  if (actual.id !== expected.id || actual.provider !== 'PORTABLE' || actual.environment !== expected.environment ||
      !['VERIFIED', 'PENDING_VERIFICATION'].includes(actual.status) || trust.method !== 'PORTABLE_SIGNED_ASSERTION' ||
      expected.trust.method !== 'PORTABLE_SIGNED_ASSERTION' || trust.publicKey.trim() !== expected.trust.publicKey.trim() ||
      trust.runnerSubject !== expected.id || trust.keyId !== expected.trust.keyId || trust.environment !== expected.environment)
    throw new Error('Runner identity differs from the reserved connection. Restore the original key or review access in Inheriti® Business.');
}

export async function prepareRunnerDeployment(setup: ApprovedAutomationSetup, mappings: Mapping[], config: CliConfiguration,
  operations: Pick<AutomationSetupOperations, 'listConnections' | 'getConnection' | 'createConnection' | 'startPairing'> &
    Partial<Pick<AutomationSetupOperations, 'changeTrust'>>, terminal: Terminal, signal: AbortSignal) {
  const manifest: Manifest = { schema: 1, version, deployment: config.deployment ?? 'local', environment: config.environment,
    connectionId: setup.connectionId, planId: setup.planId, mappings: mappings.map(({ selector, envName }) => ({ selector, envName })) };
  const content = JSON.stringify(manifest, null, 2) + '\n';
  if (Buffer.byteLength(content) > 65536) throw new Error('Runner manifest is too large. Select fewer fields.');
  terminal.write(`Create ${file} with plan and connection IDs, field mappings and CLI version ${version}. No credentials or keys.`);
  if (await promptSelect('Prepare a deployment?', [
    { value: 'yes', description: 'Write the manifest and wait for the target' },
    { value: 'no', description: 'Cancel' },
  ], signal) !== 'yes' || signal.aborted) return false;
  await saveRunnerFile(file, content, 0o600);
  terminal.write(`Deploy ${file} with the app. On the target, use ${CLI_COMMAND} ${version} and run: ${CLI_COMMAND} automation setup --enroll`);
  const encoded = (await promptText('Target public key', 'Copy only the public code from the trusted target console. Esc pauses setup.'))?.trim();
  if (!encoded || signal.aborted) return false;
  if (!/^[A-Za-z0-9_-]{59}$/.test(encoded)) throw new Error('Invalid runner public code.');
  const key = createPublicKey({ key: Buffer.from(encoded, 'base64url'), type: 'spki', format: 'der' });
  if (key.asymmetricKeyType !== 'ed25519' || key.export({ type: 'spki', format: 'der' }).toString('base64url') !== encoded)
    throw new Error('Expected an Ed25519 public key.');
  const publicKey = key.export({ type: 'spki', format: 'pem' }).toString();
  const expected = connectionFor(manifest, publicKey);
  const existing = (await operations.listConnections()).find(item => item.id === setup.connectionId);
  const replacing = existing?.trust.method === 'PORTABLE_SIGNED_ASSERTION' && existing.trust.publicKey.trim() !== publicKey.trim();
  if (existing && !replacing) checkTrust(existing, expected);
  if (existing && replacing) {
    if (!operations.changeTrust || setup.runnerMode !== 'DEPLOYMENT' || existing.trust.method !== 'PORTABLE_SIGNED_ASSERTION' ||
        existing.revision === undefined || !Number.isSafeInteger(existing.revision) || existing.revision < 1)
      throw new Error('Runner identity changed. Review access in Inheriti® Business before replacing this target.');
    checkTrust(existing, connectionFor(manifest, existing.trust.publicKey));
    terminal.write('A different key is registered. Stop unless you are replacing a lost or retired runner.');
    terminal.write('Replacement invalidates the old key and suspends all linked grants. Only this plan will be reactivated.');
    if (await promptSelect('Replace the registered runner?', [
      { value: 'no', description: 'Stop and keep the existing runner' },
      { value: 'replace', description: 'Replace the runner after comparing the new fingerprint' },
    ], signal) !== 'replace' || signal.aborted) return false;
  }
  terminal.write(`Compare with the trusted target console: ${fingerprint(content, publicKey)}`);
  if (await promptSelect('Does the fingerprint match this deployment and target?', [
    { value: 'no', description: 'Stop without granting access' },
    { value: 'yes', description: 'Confirm this identity and grant access only after verification' },
  ], signal) !== 'yes' || signal.aborted) return false;
  if (!existing) await operations.createConnection({ id: expected.id, provider: 'PORTABLE', environment: expected.environment,
    name: setup.serviceName, trust: expected.trust });
  if (existing && replacing && operations.changeTrust) await operations.changeTrust(existing.id, expected.trust, existing.revision);
  if (replacing || existing?.status !== 'VERIFIED') {
    const pending = await operations.getConnection(expected.id);
    checkTrust(pending, expected);
    const window = await operations.startPairing(expected.id);
    terminal.write(`Choose Verify on the target before ${window.expiresAt}. Then continue here.`);
    if (await promptSelect('Has the target completed verification?', [
      { value: 'verified', description: 'Check verification in Inheriti® Business' },
      { value: 'pause', description: 'Pause and rerun setup later' },
    ], signal) !== 'verified' || signal.aborted) return false;
  }
  const actual = await operations.getConnection(expected.id);
  checkTrust(actual, expected);
  if (actual.status !== 'VERIFIED') throw new Error('Runner verification is pending. No grant was created. Repeat setup to resume.');
  return !signal.aborted;
}

export async function enrollRunner(config: CliConfiguration, terminal: Terminal) {
  if (!terminal.interactive || !config.business) throw new Error('Open an interactive Inheriti® Business CLI on the target.');
  const stat = await lstat(file);
  if (!stat.isFile() || stat.size > 65536) throw new Error('Invalid runner manifest.');
  const content = await readFile(file, 'utf8');
  const data: Manifest = JSON.parse(content);
  if (data?.schema !== 1 || data.version !== version || data.deployment !== (config.deployment ?? 'local') ||
      data.environment !== config.environment || typeof data.connectionId !== 'string' || !uuid.test(data.connectionId) ||
      typeof data.planId !== 'string' || !uuid.test(data.planId) || !Array.isArray(data.mappings) ||
      !data.mappings.every(m => typeof m?.selector === 'string' && typeof m.envName === 'string'))
    throw new Error('Manifest does not match this CLI version or environment. Recreate it on the workstation.');
  const connection = connectionFor(data, '');
  const bundle = generateAutomationRuntimeBundle({ planId: data.planId, connection, mappings: data.mappings });
  terminal.write(`Target: ${JSON.stringify(hostname())} in ${JSON.stringify(process.cwd())}. Environment: ${data.environment}.`);
  terminal.write(`Variables: ${data.mappings.map(m => m.envName).join(', ')}. Keep the runner state outside the app on persistent storage.`);
  const startup = await previewRunnerStart(terminal, data.mappings.map(m => m.envName), runnerKeyPath(data.connectionId));
  if (startup === null) return 0;
  const compose = startup.compose;
  if (await promptSelect(compose ? 'Accept this override and prepare the target key?' : 'Create or reuse a restricted key on this target?', [
    { value: 'no', description: 'Cancel' }, { value: 'yes', description: 'Continue on this machine' },
  ]) !== 'yes') return 0;
  const launcher = await lstat('inheriti-start.sh').catch((error: NodeJS.ErrnoException) => {
    if (error.code !== 'ENOENT') throw error;
    return undefined;
  });
  const existingPath = launcher ? runnerKeyPath(data.connectionId) : undefined;
  const runner = await portableRunnerSetup({ provider: 'PORTABLE', connectionId: data.connectionId }, config.environment, undefined, existingPath);
  terminal.write(`Public code: ${createPublicKey(runner.publicKey).export({ type: 'spki', format: 'der' }).toString('base64url')}`);
  terminal.write(`Fingerprint: ${fingerprint(content, runner.publicKey)}`);
  terminal.write('Compare both consoles. Wait for the operator to open pairing before verifying.');
  const action = await promptSelect('Next step', [
    { value: 'cancel', description: 'Stop' }, { value: 'verify', description: 'Verify with Inheriti® Business' },
    { value: 'restore', description: 'Restore launcher only for an already verified runner' },
  ]);
  if (action !== 'verify' && action !== 'restore') return 0;
  if (action === 'verify') {
    runner.identity.INHERITI_AUTOMATION_KEY_ID = enrollmentKeyId(data.connectionId);
    try {
      await pairAutomationIdentity(config.apiUrl, runner.identity);
    } catch {
      throw new Error('Verification failed. Check that Inheriti® Business supports target enrollment and the operator opened pairing for this key. Rerun automation setup --enroll with the same key.');
    }
  }
  if (compose) {
    await saveComposeDeployment(compose, bundle.script, terminal);
    return 0;
  }
  await saveRunnerLauncher(bundle.script, runner.identity.INHERITI_AUTOMATION_PRIVATE_KEY_FILE);
  terminal.write('Launcher ready. Wait for the operator to confirm active access.');
  terminal.write(startup.start ?? 'Run ./inheriti-start.sh followed by the original app command.');
  return 0;
}
