import { chmod, mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { generateAutomationRuntimeBundle } from '@safetech/inheriti-elements-core/node-base';
import { expect, it, vi } from 'vitest';

vi.mock('../src/install-identity.js', () => ({ CLI_COMMAND: 'inheriti-dev' }));
import { saveRunnerLauncher } from '../src/commands/portable-runner-setup.js';

it('saves the generated runtime for the installed CLI and refuses to reuse an unsafe launcher', async () => {
  const root = await mkdtemp(join(tmpdir(), 'inheriti-launcher-'));
  const before = process.cwd();
  try {
    process.chdir(root);
    const bundle = generateAutomationRuntimeBundle({
      planId: '02f2f0ad-0c54-4f71-a0f3-e5d85f68bf70',
      connection: {
        id: '3a37e640-7588-433c-b922-6d0476f5caa0', name: 'Payments', provider: 'PORTABLE', environment: 'TEST',
        status: 'VERIFIED', trust: { method: 'PORTABLE_SIGNED_ASSERTION', keyId: 'payments', runnerSubject: 'payments',
          environment: 'TEST', publicKey: 'public' },
      },
      mappings: [{ selector: 'stripe.key', envName: 'STRIPE_SECRET_KEY' }],
    });
    const key = join(root, "runner's key.pem");
    const file = join(root, 'inheriti-start.sh');
    await saveRunnerLauncher(bundle.script, key);
    await saveRunnerLauncher(bundle.script, key);
    expect((await stat(file)).mode & 0o777).toBe(0o700);
    const script = await readFile(file, 'utf8');
    expect(script).toContain("exec 'inheriti-dev' 'secrets' 'exec'");
    expect(script).toContain("runner'\\''s key.pem");
    await expect(saveRunnerLauncher(bundle.script, '/another/key')).rejects.toThrow('already exists');
    await chmod(file, 0o755);
    await expect(saveRunnerLauncher(bundle.script, key)).rejects.toThrow('already exists');
    expect(await readFile(file, 'utf8')).toBe(script);
  } finally {
    process.chdir(before);
    await rm(root, { recursive: true, force: true });
  }
});
