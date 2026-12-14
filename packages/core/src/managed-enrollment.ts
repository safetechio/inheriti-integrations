import { open, mkdir, rename, unlink, lstat } from 'node:fs/promises';
import { constants } from 'node:fs';
import { randomUUID, createPublicKey } from 'node:crypto';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { enrollmentDigest, enrollmentKey, type EnrollmentScope } from './organization-access.js';

export function readNodeEnrollment(scope: EnrollmentScope) {
  return enrollmentKey(scope).then(readEnrollment);
}

const directory = (kind: string) => join(homedir(), '.inheriti', kind);
const location = (kind: string, key: string) => join(directory(kind), key + '.json');

async function readPrivate(path: string) {
  const file = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0)).catch(error => {
    if (error.code !== 'ENOENT') throw error;
    return undefined;
  });
  if (!file) return undefined;
  try {
    const stat = await file.stat();
    if (!stat.isFile() || stat.size > 4_194_304 || (process.getuid &&
        (stat.uid !== process.getuid() || (stat.mode & 0o077) !== 0))) throw new Error('invalid_organization_access');
    return JSON.parse(await file.readFile('utf8')) as unknown;
  } finally { await file.close(); }
}

async function readEnrollment(key: string) {
  const record = await readPrivate(location('devices', key));
  const expected = await readPrivate(location('trust', key));
  if (record === undefined && expected === undefined) return undefined;
  if (record === undefined || expected !== await enrollmentDigest(key, record)) throw new Error('invalid_organization_access');
  return record;
}

async function replacePrivate(kind: string, key: string, value: unknown) {
  const dir = directory(kind);
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const stat = await lstat(dir);
  if (!stat.isDirectory() || (process.getuid && (stat.uid !== process.getuid() || (stat.mode & 0o077) !== 0)))
    throw new Error('invalid_organization_access');
  const temp = join(dir, randomUUID());
  const file = await open(temp, 'wx', 0o600);
  try {
    try { await file.writeFile(JSON.stringify(value)); await file.sync(); }
    finally { await file.close(); }
    await rename(temp, location(kind, key));
  } catch (error) { await unlink(temp).catch(() => {}); throw error; }
}

// The digest is delivered by the independent operator, never inferred from Business.
export async function installNodeEnrollment(scope: EnrollmentScope, input: unknown, expected: string) {
  const record = structuredClone(input) as { subject: string; anchor: { tenantId: string }; expiresAt: number;
    authority: { endpoint: string; spki: string } };
  const key = await enrollmentKey(scope);
  if (!scope.subject || !scope.organizationId || record?.subject !== scope.subject || record.anchor?.tenantId !== scope.organizationId ||
      !Number.isSafeInteger(record.expiresAt) || record.expiresAt <= Date.now() || !record.authority ||
      JSON.stringify(record).length > 4_194_304 || expected !== await enrollmentDigest(key, record))
    throw new Error('invalid_organization_access');
  const url = new URL(record.authority.endpoint);
  const publicKey = createPublicKey({ key: Buffer.from(record.authority.spki, 'base64'), format: 'der', type: 'spki' });
  if (url.protocol !== 'https:' || url.username || url.password || url.hash || url.origin === new URL(scope.apiUrl).origin ||
      publicKey.asymmetricKeyDetails?.namedCurve !== 'prime256v1' ||
      publicKey.export({ type: 'spki', format: 'der' }).toString('base64') !== record.authority.spki)
    throw new Error('untrusted_authority');
  // Pin first. An interrupted update must not select the legacy path.
  await replacePrivate('trust', key, expected);
  await replacePrivate('devices', key, record);
  await readEnrollment(key);
  return key;
}
