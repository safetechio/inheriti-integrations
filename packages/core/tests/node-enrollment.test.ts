import { generateKeyPairSync } from 'node:crypto';
import { chmod, mkdtemp, rm, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { enrollmentDigest, enrollmentKey, enrolledAccess } from '../src/organization-access.js';
import { installNodeEnrollment, readNodeEnrollment } from '../src/node-enrollment.js';

const scope = { apiUrl: 'https://api.test/integrations/', environment: 'TEST' as const, subject: 'sub', organizationId: 'org' };
const spki = generateKeyPairSync('ec', { namedCurve: 'prime256v1' }).publicKey.export({ format: 'der', type: 'spki' }).toString('base64');
const record = { authority: { endpoint: 'https://witness.test/check', spki }, subject: 'sub', anchor: { tenantId: 'org' }, expiresAt: Date.now() + 60_000 };
let home: string;
beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), 'enrollment-test-'));
  vi.stubEnv('HOME', home);
  vi.stubEnv('USERPROFILE', home);
});
afterEach(async () => {
  vi.unstubAllEnvs();
  await rm(home, { recursive: true, force: true });
});

it('requires independent scope commitment and cannot fall back on profile deletion or tampering', async () => {
  const key = await enrollmentKey(scope);
  const digest = await enrollmentDigest(key, record);
  expect(await readNodeEnrollment(scope)).toBeUndefined();
  await expect(installNodeEnrollment({ ...scope, environment: 'LIVE' }, record, digest)).rejects.toThrow();
  await expect(installNodeEnrollment(scope, record, '0'.repeat(64))).rejects.toThrow();
  await installNodeEnrollment(scope, record, digest);
  expect(await readNodeEnrollment(scope)).toEqual(record);
  const path = join(home, '.inheriti/devices', key + '.json');
  if (process.getuid) {
    await chmod(path, 0o644);
    await expect(readNodeEnrollment(scope)).rejects.toThrow('invalid_organization_access');
    await chmod(path, 0o600);
  }
  await writeFile(path, JSON.stringify({ ...record, authority: undefined }));
  await expect(readNodeEnrollment(scope)).rejects.toThrow('invalid_organization_access');
  await unlink(path);
  await expect(readNodeEnrollment(scope)).rejects.toThrow('invalid_organization_access');
  await installNodeEnrollment(scope, record, digest);
  await unlink(join(home, '.inheriti/trust', key + '.json'));
  await expect(readNodeEnrollment(scope)).rejects.toThrow('invalid_organization_access');
});

it('denies missing, same-origin and substituted pins, and does not use a pre-enrollment SDK', async () => {
  const read = vi.fn().mockResolvedValue(record);
  const options = { read, sdk: {}, api: {}, activeSubject: async () => scope.subject, present: vi.fn() };
  await expect(enrolledAccess(scope, options)).rejects.toThrow('confirmed_relay_unavailable');
  for (const authority of [undefined, { spki, endpoint: 'https://api.test/check' }, { spki, endpoint: 'http://test/check' }]) {
    read.mockResolvedValueOnce({ ...record, authority });
    await expect(enrolledAccess(scope, options)).rejects.toThrow('untrusted_authority');
  }
  const sdk = { createConfirmedOrganizationAccess: ({ current }: { current(): Promise<unknown> }) => ({ verifyLocal: current }) };
  const provider = await enrolledAccess(scope, { ...options, sdk });
  read.mockResolvedValueOnce({ ...record, authority: { ...record.authority, refreshTicket: "substituted" } });
  await expect(provider!.verifyLocal("key")).rejects.toThrow("invalid_organization_access");
  read.mockResolvedValue({ ...record, authority: { ...record.authority, endpoint: 'https://another.test/check' } });
  await expect(provider!.verifyLocal('key')).rejects.toThrow('invalid_organization_access');
});
