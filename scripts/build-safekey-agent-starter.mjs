import { spawnSync } from 'node:child_process';
import { copyFile, lstat, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { buildDeployment } from './build-deployment.mjs';

const sdkName = '@safetech/safekey-agent-sdk';
const tarballPattern = /^safetech-safekey-agent-sdk-\d+\.\d+\.\d+(?:-[A-Za-z0-9.-]+)?(?:\+[A-Za-z0-9.-]+)?\.tgz$/u;
const integrityPattern = /^sha512-[A-Za-z0-9+/]{86}==$/u;

export async function buildSafeKeyAgentSdk(root) {
  const sdk = resolve(root, '../../packages/safekey-agent-sdk');
  await rm(join(sdk, 'dist'), { recursive: true, force: true });
  const compile = spawnSync(process.execPath,
    [createRequire(import.meta.url).resolve('typescript/bin/tsc'), '-p', 'tsconfig.build.json'],
    { cwd: sdk, stdio: 'inherit' });
  if (compile.status !== 0) throw new Error('Could not build the SafeKey Agent SDK.');
}

export async function buildSafeKeyAgentStarter(root, output) {
  const template = resolve(root, '../safekey-agent-starter/template');
  const deployment = buildDeployment();

  // Include only source files so local enrollment data never enters a CLI package.
  const names = [
    '.dockerignore', '.env.example', '.gitignore', 'Dockerfile', 'README.md',
    'package-lock.json', 'package.json', 'tsconfig.json',
    'src/agent-files.ts', 'src/api.controller.ts', 'src/file-agent-policy.ts',
    'src/main.controller.ts', 'src/main.ts',
  ];
  const entries = await Promise.all(names.map(async (name) => {
    const path = join(template, name);
    if (!(await lstat(path)).isFile()) throw new Error('Unsafe SafeKey Agent starter file type.');
    return [name, await readFile(path, 'utf8')];
  }));
  const files = Object.fromEntries(entries);
  const manifest = JSON.parse(files['package.json']);
  if (!deployment || deployment === 'local') {
    await bundleWorkspaceSdk(resolve(root, '../../packages/safekey-agent-sdk'), output, files, manifest);
  } else {
    const lock = JSON.parse(files['package-lock.json']);
    const pin = lock.packages[`node_modules/${sdkName}`];
    const version = pin?.version;
    const url = `https://github.com/safetechio/inheriti-integrations/releases/download/safekey-agent-sdk-v${version}/safetech-safekey-agent-sdk-${version}.tgz`;
    if (!/^\d+\.\d+\.\d+$/u.test(version) || manifest.dependencies[sdkName] !== url ||
        lock.packages[''].dependencies[sdkName] !== url || pin.resolved !== url || !integrityPattern.test(pin.integrity)) {
      throw new Error('SafeKey Agent starter must pin a versioned SDK release and its SHA-512 integrity.');
    }
  }
  // npm pack can strip nested .gitignore and package-lock.json files.
  await writeFile(join(output, 'safekey-agent-starter.json'), JSON.stringify(files));
}

async function bundleWorkspaceSdk(sdk, output, files, manifest) {
  const staging = await mkdtemp(join(tmpdir(), 'safekey-agent-starter-'));
  const vendor = join(staging, 'vendor');
  const windows = process.platform === 'win32';
  const npm = (args, cwd, options) => spawnSync(windows ? 'npm.cmd' : 'npm', args, { cwd, shell: windows, ...options });
  try {
    await mkdir(vendor);
    const pack = npm(['pack', '--json', '--ignore-scripts', '--pack-destination', windows ? `"${vendor}"` : vendor],
      sdk, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] });
    if (pack.status !== 0) throw new Error('Could not package the SafeKey Agent SDK.');
    const [packed] = JSON.parse(pack.stdout);
    if (packed.name !== sdkName || !tarballPattern.test(packed.filename) || !integrityPattern.test(packed.integrity)) {
      throw new Error('Unexpected SafeKey Agent SDK tarball.');
    }
    const vendorPath = `file:vendor/${packed.filename}`;
    manifest.dependencies[sdkName] = vendorPath;
    files['package.json'] = `${JSON.stringify(manifest, null, 2)}\n`;
    const lock = JSON.parse(files['package-lock.json']);
    // Always resolve the SDK from this workspace's tarball, including when the version is unchanged.
    delete lock.packages[`node_modules/${sdkName}`];
    await writeFile(join(staging, 'package.json'), files['package.json']);
    await writeFile(join(staging, 'package-lock.json'), `${JSON.stringify(lock, null, 2)}\n`);
    const install = npm(['install', '--package-lock-only', '--ignore-scripts', '--no-audit', '--no-fund'], staging, { stdio: 'inherit' });
    if (install.status !== 0) throw new Error('Could not lock the local SafeKey Agent SDK.');
    files['package-lock.json'] = await readFile(join(staging, 'package-lock.json'), 'utf8');
    const pinned = JSON.parse(files['package-lock.json']).packages[`node_modules/${sdkName}`];
    if (pinned?.version !== packed.version || pinned.resolved !== vendorPath || pinned.integrity !== packed.integrity) {
      throw new Error('SafeKey Agent starter lockfile does not match the bundled SDK tarball.');
    }
    files['.dockerignore'] += `!vendor\n!vendor/${packed.filename}\n`;
    files.Dockerfile = files.Dockerfile.replace('RUN npm ci', 'COPY vendor/ ./vendor/\nRUN npm ci');
    await copyFile(join(vendor, packed.filename), join(output, packed.filename));
  } finally {
    await rm(staging, { recursive: true, force: true });
  }
}
