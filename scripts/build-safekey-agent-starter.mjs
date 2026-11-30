import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstat, readFile, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';

export async function buildSafeKeyAgentSdk(root) {
  const sdk = resolve(root, '../../packages/safekey-agent-sdk');
  await rm(join(sdk, 'dist'), { recursive: true, force: true });
  const compile = spawnSync(process.execPath,
    [createRequire(import.meta.url).resolve('typescript/bin/tsc'), '-p', 'tsconfig.build.json'],
    { cwd: sdk, stdio: 'inherit' });
  if (compile.status !== 0) throw new Error('Could not build the SafeKey Agent SDK.');
}

export async function buildSafeKeyAgentStarter(root, output) {
  const sdk = resolve(root, '../../packages/safekey-agent-sdk');
  const template = resolve(root, '../safekey-agent-starter/template');
  const sdkName = '@safetech/safekey-agent-sdk';
  const sdkTarball = 'safetech-safekey-agent-sdk-0.1.0.tgz';
  const vendorPath = `file:vendor/${sdkTarball}`;
  const lock = JSON.parse(await readFile(join(template, 'package-lock.json'), 'utf8'));
  const pinned = lock.packages[`node_modules/${sdkName}`];
  if (pinned?.resolved !== vendorPath) throw new Error('SafeKey Agent starter lockfile must pin the bundled SDK tarball.');

  const windows = process.platform === 'win32';
  const pack = spawnSync(windows ? 'npm.cmd' : 'npm',
    ['pack', '--ignore-scripts', '--pack-destination', windows ? `"${output}"` : output],
    { cwd: sdk, stdio: 'inherit', shell: windows });
  if (pack.status !== 0) throw new Error('Could not package the SafeKey Agent SDK.');
  const digest = createHash('sha512').update(await readFile(join(output, sdkTarball))).digest('base64');
  // The local tarball is produced by this build. Keep the registry resolutions unchanged
  // and bind the generated lockfile to the bytes bundled for this platform.
  pinned.integrity = `sha512-${digest}`;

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
    return [name, name === 'package-lock.json' ? `${JSON.stringify(lock, null, 2)}\n` : await readFile(path, 'utf8')];
  }));
  // npm pack can strip nested .gitignore and package-lock.json files.
  await writeFile(join(output, 'safekey-agent-starter.json'), JSON.stringify(Object.fromEntries(entries)));
}
