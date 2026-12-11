import { createHash } from 'node:crypto';
import { mkdtemp, mkdir, readFile, writeFile, rm, cp } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import assert from 'node:assert/strict';
import test from 'node:test';
import { buildSafeKeyAgentStarter, readSafeKeyAgentSdkPin } from './build-safekey-agent-starter.mjs';

const sdk = '@safetech/safekey-agent-sdk';
const version = '0.1.1';
const filename = `safetech-safekey-agent-sdk-${version}.tgz`;
const url = `https://github.com/safetechio/inheriti-integrations/releases/download/safekey-agent-sdk-v${version}/${filename}`;
const tarball = Buffer.from('test release tarball');
const integrity = `sha512-${createHash('sha512').update(tarball).digest('base64')}`;
const manifest = { dependencies: { [sdk]: url } };
const pin = { version, filename, url, integrity };

async function fixture(t) {
  const workspace = await mkdtemp(join(tmpdir(), 'inheriti-starter-test-'));
  t.after(() => rm(workspace, { recursive: true, force: true }));
  const root = join(workspace, 'apps/inheriti-cli');
  const template = join(workspace, 'apps/safekey-agent-starter/template');
  const output = join(root, 'dist');
  const installed = join(root, 'node_modules', sdk);
  await mkdir(output, { recursive: true });
  await mkdir(installed, { recursive: true });
  await mkdir(join(template, 'src'), { recursive: true });
  for (const file of ['.dockerignore', '.env.example', '.gitignore', 'Dockerfile', 'README.md', 'tsconfig.json',
    'src/agent-files.ts', 'src/api.controller.ts', 'src/file-agent-policy.ts', 'src/main.controller.ts', 'src/main.ts']) {
    await cp(new URL(`../apps/safekey-agent-starter/template/${file}`, import.meta.url), join(template, file));
  }
  await writeFile(join(root, 'package.json'), JSON.stringify(manifest));
  await writeFile(join(template, 'package.json'), JSON.stringify(manifest));
  await writeFile(join(template, 'package-lock.json'), JSON.stringify({ packages: {
    '': manifest, [`node_modules/${sdk}`]: { version, resolved: url, integrity, dependencies: { uuid: '11.1.1' } },
  } }));
  await writeFile(join(installed, 'package.json'), JSON.stringify({ name: sdk, version }));
  return { root, template, output, installed };
}

async function starter(output) {
  return JSON.parse(await readFile(join(output, 'safekey-agent-starter.json'), 'utf8'));
}

test('requires the CLI, starter manifest, lock and installed SDK to agree', async (t) => {
  const { root, installed, template } = await fixture(t);
  assert.deepEqual(await readSafeKeyAgentSdkPin(root), pin);
  await writeFile(join(root, 'package.json'), JSON.stringify({ dependencies: { [sdk]: 'workspace:*' } }));
  await assert.rejects(readSafeKeyAgentSdkPin(root), /same versioned SDK release/);
  await writeFile(join(root, 'package.json'), JSON.stringify(manifest));
  await writeFile(join(installed, 'package.json'), JSON.stringify({ name: sdk, version: '0.1.0' }));
  await assert.rejects(readSafeKeyAgentSdkPin(root), /Installed SafeKey Agent SDK does not match/);
  await writeFile(join(installed, 'package.json'), JSON.stringify({ name: sdk, version }));
  const lockfile = join(template, 'package-lock.json');
  const lock = JSON.parse(await readFile(lockfile, 'utf8'));
  lock.packages[`node_modules/${sdk}`].integrity = 'invalid';
  await writeFile(lockfile, JSON.stringify(lock));
  await assert.rejects(readSafeKeyAgentSdkPin(root), /SHA-512 integrity/);
});

test('local starter bundles exactly the pinned release and changes only its dependency location', async (t) => {
  const { root, output } = await fixture(t);
  await buildSafeKeyAgentStarter(root, output, await readSafeKeyAgentSdkPin(root), {
    deployment: 'local', fetchImpl: async (requested) => {
      assert.equal(requested, url);
      return new Response(tarball);
    },
  });
  const files = await starter(output);
  assert.deepEqual(await readFile(join(output, filename)), tarball);
  const vendor = `file:vendor/${filename}`;
  const lock = JSON.parse(files['package-lock.json']);
  assert.equal(JSON.parse(files['package.json']).dependencies[sdk], vendor);
  assert.equal(lock.packages[''].dependencies[sdk], vendor);
  assert.deepEqual(lock.packages[`node_modules/${sdk}`], { version, resolved: vendor, integrity, dependencies: { uuid: '11.1.1' } });
  assert.ok(files['.dockerignore'].includes(`!vendor/${filename}`));
  assert.match(files.Dockerfile, /COPY vendor\/ \.\/vendor\/\nRUN npm ci/u);
});

test('rejects a tarball that differs from the pinned release', async (t) => {
  const { root, output } = await fixture(t);
  await assert.rejects(buildSafeKeyAgentStarter(root, output, pin, {
    deployment: 'local', fetchImpl: async () => new Response('unexpected package'),
  }), /does not match the pinned SHA-512 integrity/);
  await assert.rejects(readFile(join(output, filename)), { code: 'ENOENT' });
});

test('local file override preserves the exact pin and deployment builds never vendor it', async (t) => {
  const { root, output } = await fixture(t);
  const tarballPath = join(root, filename);
  await writeFile(tarballPath, tarball);
  await buildSafeKeyAgentStarter(root, output, pin, { deployment: 'local', tarballPath, fetchImpl: async () => assert.fail('unexpected download') });
  assert.deepEqual(await readFile(join(output, filename)), tarball);
  await rm(join(output, filename));
  await assert.rejects(buildSafeKeyAgentStarter(root, output, pin, { deployment: 'prod', tarballPath }), /only supported for local builds/);
  await buildSafeKeyAgentStarter(root, output, pin, { deployment: 'prod', fetchImpl: async () => assert.fail('unexpected download') });
  assert.equal(JSON.parse((await starter(output))['package.json']).dependencies[sdk], url);
  await assert.rejects(readFile(join(output, filename)), { code: 'ENOENT' });
});
