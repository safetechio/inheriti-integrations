import assert from 'node:assert/strict';
import { generateKeyPairSync, randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import test from 'node:test';

test('startup requires the operator profile after opting into independent release checks', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'agent-profile-'));
  const oldEnv = { ...process.env };
  t.after(async () => {
    process.env = oldEnv;
    await rm(dir, { recursive: true, force: true });
  });
  // Exercise the actual starter with the same SDK installation as the CLI.
  await build({ entryPoints: [fileURLToPath(new URL('../template/src/agent-files.ts', import.meta.url))],
    platform: 'node', target: 'node24', format: 'esm', outfile: join(dir, 'agent-files.mjs') });
  await symlink(new URL('../../inheriti-cli/node_modules', import.meta.url), join(dir, 'node_modules'));
  const { AgentFiles } = await import(pathToFileURL(join(dir, 'agent-files.mjs')));
  const sdk = await import(new URL('../../inheriti-cli/node_modules/@safetech/safekey-agent-sdk/dist/index.js', import.meta.url));
  process.env.SAFEKEY_AGENT_DATA_DIR = join(dir, 'data');
  await mkdir(process.env.SAFEKEY_AGENT_DATA_DIR);
  delete process.env.SAFEKEY_AGENT_RELEASE_TRUST_FILE;
  const identity = { fingerprints: { signing: 'a'.repeat(64), wrapping: 'b'.repeat(64) } };
  const load = () => new AgentFiles().releaseTrust('local', identity);
  assert.deepEqual(await load(), {});
  const path = join(dir, 'profile.json');
  process.env.SAFEKEY_AGENT_RELEASE_TRUST_FILE = path;
  await assert.rejects(load(), /does not support|Missing or invalid/);
  delete process.env.SAFEKEY_AGENT_RELEASE_TRUST_FILE;
  await assert.rejects(load(), /Missing required/);
  process.env.SAFEKEY_AGENT_RELEASE_TRUST_FILE = path;

  const installation = { tenantId: randomUUID(), memberId: randomUUID(), installationId: randomUUID(), revision: 4 };
  await writeFile(join(dir, 'data', 'installation.json'), JSON.stringify(installation));
  const key = () => generateKeyPairSync('ed25519').publicKey.export({ type: 'spki', format: 'der' }).toString('base64url');
  const anchor = {
    tenantId: installation.tenantId, memberId: installation.memberId, installationId: installation.installationId,
    installationRevision: installation.revision, environment: 'local',
    signingFingerprint: identity.fingerprints.signing, wrappingFingerprint: identity.fingerprints.wrapping,
    grantPublicKey: key(), witnessPublicKey: key(),
  };
  const save = fields => writeFile(path, JSON.stringify({ endpoint: 'https://witness.example/active', ...anchor, ...fields }));
  await save({});
  if (!sdk.httpsAgentReleaseWitness) {
    await assert.rejects(load(), /does not support/);
    return;
  }
  const { releaseTrust } = await load();
  assert.deepEqual(releaseTrust.anchor, anchor);
  assert.equal(typeof releaseTrust.read, 'function');
  for (const field of ['environment', 'tenantId', 'memberId', 'installationId', 'installationRevision', 'signingFingerprint', 'wrappingFingerprint']) {
    await save({ [field]: 'wrong' });
    await assert.rejects(load(), /does not match/);
  }
  await save({ endpoint: 'http://witness.example/active' });
  await assert.rejects(load(), /endpoint/);
});
