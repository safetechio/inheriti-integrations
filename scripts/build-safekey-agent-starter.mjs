import { createHash } from 'node:crypto';
import { lstat, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { buildDeployment } from './build-deployment.mjs';
import { packageDirectory } from './package-directory.mjs';

const sdkName = '@safetech/safekey-agent-sdk';
const integrityPattern = /^sha512-[A-Za-z0-9+/]{86}==$/u;

export async function readSafeKeyAgentSdkPin(root) {
  const template = resolve(root, '../safekey-agent-starter/template');
  const manifest = JSON.parse(await readFile(join(template, 'package.json'), 'utf8'));
  const lock = JSON.parse(await readFile(join(template, 'package-lock.json'), 'utf8'));
  const cliManifest = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'));
  const pin = lock.packages[`node_modules/${sdkName}`];
  const version = pin?.version;
  const filename = `safetech-safekey-agent-sdk-${version}.tgz`;
  const url = `https://github.com/safetechio/inheriti-integrations/releases/download/safekey-agent-sdk-v${version}/${filename}`;
  if (!/^\d+\.\d+\.\d+$/u.test(version) || manifest.dependencies[sdkName] !== url ||
      cliManifest.dependencies[sdkName] !== url || lock.packages[''].dependencies[sdkName] !== url ||
      pin.resolved !== url || !integrityPattern.test(pin.integrity)) {
    throw new Error('The CLI and SafeKey Agent starter must pin the same versioned SDK release and its SHA-512 integrity.');
  }
  const sdk = await packageDirectory(root, sdkName);
  const installed = JSON.parse(await readFile(join(sdk, 'package.json'), 'utf8'));
  if (installed.name !== sdkName || installed.version !== version) {
    throw new Error('Installed SafeKey Agent SDK does not match the pinned release.');
  }
  return { version, filename, url, integrity: pin.integrity };
}

export async function buildSafeKeyAgentStarter(root, output, pin, options = {}) {
  const template = resolve(root, '../safekey-agent-starter/template');
  const deployment = options.deployment ?? buildDeployment();
  const tarballPath = options.tarballPath ?? process.env.SAFEKEY_AGENT_SDK_TARBALL;
  const local = !deployment || deployment === 'local';
  if (!local && tarballPath !== undefined) {
    throw new Error('SAFEKEY_AGENT_SDK_TARBALL is only supported for local builds.');
  }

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
  if (local) {
    await bundleReleasedSdk(output, files, pin, tarballPath, options.fetchImpl ?? fetch);
  }
  // npm pack can strip nested .gitignore and package-lock.json files.
  await writeFile(join(output, 'safekey-agent-starter.json'), JSON.stringify(files));
}

async function bundleReleasedSdk(output, files, pin, tarballPath, fetchImpl) {
  const tarball = tarballPath === undefined ? await downloadSdk(pin.url, fetchImpl) : await readFile(tarballPath);
  const integrity = `sha512-${createHash('sha512').update(tarball).digest('base64')}`;
  if (integrity !== pin.integrity) throw new Error('SafeKey Agent SDK tarball does not match the pinned SHA-512 integrity.');
  const vendorPath = `file:vendor/${pin.filename}`;
  const manifest = JSON.parse(files['package.json']);
  manifest.dependencies[sdkName] = vendorPath;
  files['package.json'] = `${JSON.stringify(manifest, null, 2)}\n`;
  const lock = JSON.parse(files['package-lock.json']);
  lock.packages[''].dependencies[sdkName] = vendorPath;
  lock.packages[`node_modules/${sdkName}`].resolved = vendorPath;
  files['package-lock.json'] = `${JSON.stringify(lock, null, 2)}\n`;
  files['.dockerignore'] += `!vendor\n!vendor/${pin.filename}\n`;
  files.Dockerfile = files.Dockerfile.replace('RUN npm ci', 'COPY vendor/ ./vendor/\nRUN npm ci');
  await writeFile(join(output, pin.filename), tarball);
}

async function downloadSdk(url, fetchImpl) {
  const response = await fetchImpl(url);
  if (!response.ok) throw new Error(`Could not download the pinned SafeKey Agent SDK: HTTP ${response.status}.`);
  return Buffer.from(await response.arrayBuffer());
}
