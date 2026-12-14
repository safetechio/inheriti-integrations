import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { lstat, readFile, readdir } from 'node:fs/promises';
import { isAbsolute, relative, resolve } from 'node:path';
import { promisify } from 'node:util';
import { parseDocument, stringify } from 'yaml';
import { CLI_VERSION, COMPOSE_RUNTIME } from '../cli-version.js';
import { CLI_COMMAND } from '../install-identity.js';
import type { Terminal } from '../output.js';
import { saveRunnerFile, saveRunnerLauncher } from './portable-runner-setup.js';
import { promptSelect } from '../render/select.js';

const override = 'compose.inheriti.yaml';
const mount = '/run/inheriti';
const names = ['compose.yaml', 'compose.yml', 'docker-compose.yaml', 'docker-compose.yml'];
const record = (item: unknown): item is Record<string, unknown> =>
  typeof item === 'object' && item !== null && !Array.isArray(item);

async function imageEntrypoint(image: unknown) {
  if (typeof image !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9._/@:-]*$/.test(image))
    throw new Error('Use a local image with a fixed name or explicitly set entrypoint: [] for a direct command.');
  try {
    const { stdout } = await promisify(execFile)('docker', ['image', 'inspect', '--format', '{{json .Config.Entrypoint}}', image],
      { timeout: 5000, maxBuffer: 4096 });
    return JSON.parse(stdout) ?? [];
  } catch {
    throw new Error('Cannot check the image entrypoint. Make the image available locally and retry.');
  }
}

async function packageStart(files: string[]): Promise<string | undefined> {
  if (!files.includes('package.json')) return;
  const info = await lstat('package.json');
  if (!info.isFile() || info.size > 512 * 1024) return;
  let pkg: unknown;
  try { pkg = JSON.parse(await readFile('package.json', 'utf8')); }
  catch { return; }
  if (!record(pkg) || !record(pkg.scripts) || typeof pkg.scripts.start !== 'string' || !pkg.scripts.start.trim()) return;
  const managers = new Set<string>();
  if (files.includes('yarn.lock')) managers.add('yarn');
  if (files.includes('package-lock.json') || files.includes('npm-shrinkwrap.json')) managers.add('npm');
  if (files.includes('pnpm-lock.yaml')) managers.add('pnpm');
  if (pkg.packageManager !== undefined) {
    const declared = typeof pkg.packageManager === 'string' && /^(yarn|npm|pnpm)@[0-9]/.exec(pkg.packageManager);
    if (!declared) return;
    managers.add(declared[1]!);
  }
  if (managers.size === 1) return './inheriti-start.sh ' + Array.from(managers)[0] + ' start';
}

export async function previewRunnerStart(terminal: Terminal, envNames: readonly string[], keyPath: string, signal?: AbortSignal) {
  const files = await readdir('.');
  const compose = names.some(name => files.includes(name));
  const start = await packageStart(files);
  const dockerfile = files.includes('Dockerfile');
  const choices = [];
  if (compose) choices.push({ value: 'compose', label: 'Docker Compose', description: 'Select a service and preview an override' });
  if (start) choices.push({ value: 'package', label: start, description: 'Run the existing start script on this host' });
  if (dockerfile && !compose) {
    terminal.write('Dockerfile detected. A host launcher does not change an image. For containers, cancel and configure a Compose service.');
  }
  const manual = { value: 'manual', label: 'Other host command', description: 'Prefix your usual command with ./inheriti-start.sh' };
  let mode = choices[0]?.value ?? 'manual';
  if (choices.length > 1 || (dockerfile && !compose)) {
    choices.push(manual, { value: 'cancel', label: 'Cancel', description: 'Leave setup unchanged' });
    const choice = await promptSelect('How does this app start?', choices, signal);
    if (!choice || choice === 'cancel') return null;
    mode = choice;
  }
  if (mode === 'compose') {
    const plan = await composePreview(terminal, envNames, keyPath);
    if (!plan) return null;
    return { compose: plan };
  }
  terminal.write('The launcher supplies environment variables at startup. It does not edit app files or start the service.');
  terminal.write('Restart to load rotated values. The process stops when authorization expires.');
  if (mode !== 'package' || !start) return {};
  terminal.write('Detected package.json start script. Review the script before running: ' + start);
  return { start };
}

export async function composePreview(terminal: Terminal, envNames: readonly string[], keyPath: string) {
  const files = await readdir('.');
  const bases = names.filter(name => files.includes(name));
  if (!bases.length) return;
  if (bases.length !== 1 || process.env.COMPOSE_FILE || files.some(name => /^(docker-)?compose\.override\.ya?ml$/.test(name)))
    throw new Error('Multiple Compose inputs detected. Review the effective service configuration manually.');
  const base = bases[0]!;
  const info = await lstat(base);
  if (!info.isFile() || info.size > 512 * 1024) throw new Error('Expected a regular Compose file under 512 KiB.');
  const doc = parseDocument(await readFile(base, 'utf8'), { prettyErrors: false });
  if (doc.errors.length || doc.warnings.length) throw new Error('Cannot safely parse the Compose file.');
  const model: unknown = doc.toJS({ maxAliasCount: 0 });
  if (!record(model) || model.include || !record(model.services)) throw new Error('Expected a standalone Compose services map.');
  const services = Object.keys(model.services);
  if (!services.length || services.some(name => !/^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/.test(name)))
    throw new Error('Invalid Compose service names.');
  const name = await promptSelect('Which Compose service should receive the secrets?',
    services.map(value => ({ value, label: value, description: '' })));
  if (!name) return null;
  const service = model.services[name];
  if (!record(service) || service.extends || service.deploy || service.scale || service.volumes_from || service.profiles ||
      service.privileged || service.env_file || service.post_start || service.pre_stop)
    throw new Error('Use one unprivileged service without inheritance, profiles, lifecycle hooks, replicas or env_file.');
  const uid = String(service.user ?? '').split(':')[0];
  if (!process.getuid?.() || uid !== String(process.getuid()))
    throw new Error('Set a numeric non-root Compose user matching the target account so it can read the restricted key.');
  if (!Array.isArray(service.command) || !service.command.length || service.command.some(arg =>
    typeof arg !== 'string' || !arg || /[$\x00-\x1f]/.test(arg)) || /(^|\/)(sh|bash|dash|zsh|ash)$/.test(service.command[0]))
    throw new Error('Use a direct Compose command array, for example [node, server.js].');
  const entry = service.entrypoint ?? await imageEntrypoint(service.image);
  if (!Array.isArray(entry) || (entry.length && !(entry.length === 1 && entry[0] === 'docker-entrypoint.sh')))
    throw new Error('Custom image entrypoint detected. Review the startup command manually.');
  const env = service.environment ?? {};
  const keys = Array.isArray(env) ? env.map(value => String(value).split('=')[0]!) : record(env) ? Object.keys(env) : [''];
  if (keys.some(key => !key || key.includes('$') || key.startsWith('INHERITI_AUTOMATION_') || envNames.includes(key)))
    throw new Error('Remove conflicting Compose variables before enabling Inheriti. Keep a rollback configuration.');
  const volumes = service.volumes ?? [];
  if (!Array.isArray(volumes) || volumes.some(v => {
    const target = typeof v === 'string' ? v.split(':')[1] ?? v : record(v) ? v.target : undefined;
    return typeof target !== 'string' || target.includes('$') || target === '/' || target === '/run' || target.startsWith(mount);
  })) throw new Error('Check for conflicting mounts under /run/inheriti.');
  const key = resolve(keyPath);
  if (key !== keyPath || !isAbsolute(keyPath) || !relative('.', key).startsWith('../') || /[$\r\n]/.test(key))
    throw new Error('Store the signing key outside the deployment folder on the target.');
  const bind = (source: string, target: string) => ({ type: 'bind', source, target, read_only: true });
  const canBuild = !service.build && typeof service.image === 'string' &&
    /^[a-zA-Z0-9][a-zA-Z0-9._/@:-]*$/.test(service.image) && !service.pull_policy;
  let embedded = false;
  if (canBuild) {
    const choice = await promptSelect('How should the service get Inheriti?', [
      { value: 'build', label: 'Add the runtime automatically', description: 'Build a local image from this service image (Node.js 22+ and /bin/sh)' },
      { value: 'installed', label: 'Use the installed CLI', description: 'The image already contains the matching CLI' },
    ]);
    if (!choice) return null;
    if (choice !== 'build' && choice !== 'installed') throw new Error('Invalid Compose installation option.');
    embedded = choice === 'build';
  }
  if (embedded) {
    const required = ['Dockerfile', 'runner.js', 'package.json'];
    const entries = await readdir(COMPOSE_RUNTIME, { withFileTypes: true }).catch(() => []);
    if (COMPOSE_RUNTIME.includes('$') || !required.every(file => entries.some(item => item.name === file && item.isFile())) ||
        entries.some(item => !item.isFile() || (!required.includes(item.name) && item.name !== '.dockerignore')) ||
        JSON.parse(await readFile(resolve(COMPOSE_RUNTIME, 'package.json'), 'utf8')).version !== CLI_VERSION)
      throw new Error('Install the matching packaged CLI with its Compose runtime and retry.');
  }
  const imageId = createHash('sha256').update(JSON.stringify([process.cwd(), name, service.image, CLI_VERSION])).digest('hex').slice(0, 20);
  const content = stringify({ services: { [name]: {
    ...(embedded ? { image: 'localhost/inheriti-runner:' + imageId, pull_policy: 'never',
      build: { context: COMPOSE_RUNTIME, args: { BASE_IMAGE: service.image } } } : {}),
    entrypoint: [...entry, '/bin/sh', mount + '/start.sh'],
    volumes: [bind('./inheriti-start.sh', mount + '/start.sh'), bind(key, mount + '/runner.pem')],
  } } });
  const command = 'docker compose -f ' + base;
  terminal.write(`Preview: ${override} for ${name} only. Keep the original command and mount the launcher and signing key read-only.`);
  terminal.write('The process stops when authorization expires. For continuous service, plan for reauthorization and restart. Application stdout and stderr are hidden by default.');
  if (embedded) terminal.write('The printed startup command builds a separate image. Only the packaged runtime enters the build context. The original image and Compose file stay unchanged.');
  else terminal.write(`The image must include /bin/sh and ${CLI_COMMAND} ${CLI_VERSION}. No images will be built or started.`);
  terminal.write(content);
  return { override, content, embedded, keyPath: mount + '/runner.pem',
    start: `${command} -f ${override} up -d ${embedded ? '--build ' : ''}--no-deps ${name}`,
    rollback: `${command} up -d --no-deps --force-recreate ${name}` };
}

export type ComposePlan = NonNullable<Awaited<ReturnType<typeof composePreview>>>;

export async function saveComposeDeployment(compose: ComposePlan, script: string, terminal: Terminal) {
  const executable = compose.embedded ? 'node /opt/inheriti/dist/runner.js' : CLI_COMMAND;
  const recovery = compose.embedded ? 'Rebuild with the printed Compose command.' : `Install ${CLI_COMMAND} ${CLI_VERSION} in the service image.`;
  const check = `test "$(${executable} --version)" = '${CLI_VERSION}' || { echo '${recovery}' >&2; exit 1; }`;
  const pinned = script.replace(/^#!\/bin\/sh\n/, () => '#!/bin/sh\n' + check + '\n');
  await saveRunnerLauncher(pinned, compose.keyPath, compose.embedded);
  await saveRunnerFile(compose.override, compose.content, 0o600);
  terminal.write(`After access is active, run: ${compose.start}`);
  terminal.write(`Rollback after restoring the original configuration: ${compose.rollback}`);
}
