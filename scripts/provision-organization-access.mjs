// Operator console only. The profile contains sensitive public metadata. Keep it off argv and logs.
import { readFileSync } from 'node:fs';
import { enrollmentDigest, enrollmentKey } from '../packages/core/dist/organization-access.js';
import { installNodeEnrollment } from '../packages/core/dist/managed-enrollment.js';

const [, , operation, expected] = process.argv;
const { scope, record } = JSON.parse(readFileSync(0, 'utf8'));
const key = await enrollmentKey(scope);
if (operation === 'commitment') {
  console.log(await enrollmentDigest(key, record));
} else if (operation === 'guard' && /^[a-f0-9]{64}$/.test(expected ?? '') && expected === await enrollmentDigest(key, record)) {
  console.log(JSON.stringify({ OrganizationTrust: JSON.stringify({ [key]: record }) }));
} else if (operation === 'install' && /^[a-f0-9]{64}$/.test(expected ?? '')) {
  await installNodeEnrollment(scope, record, expected);
  console.log('Installed', key);
} else {
  throw new Error('Expected commitment, guard or install <independent SHA-256> and a profile on stdin');
}
