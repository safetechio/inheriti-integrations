import { expect, it, vi } from 'vitest';
import { managedEnrollment } from '../src/background/service-worker/managed-enrollment.js';

it('reads the administrator policy, retains only an enforcement marker and blocks lost policy', async () => {
  const store: Record<string, unknown> = {};
  const get = vi.fn().mockResolvedValue({});
  const set = vi.fn(async values => { Object.assign(store, values); });
  const read = () => managedEnrollment('account', { get }, { get: vi.fn(async () => store), set });
  expect(await read()).toBeUndefined();
  get.mockResolvedValue({ OrganizationTrust: '{"account":{"publicKey":"fixture"}}' });
  expect(await read()).toEqual({ publicKey: 'fixture' });
  expect(store).toEqual({ account: true });
  get.mockResolvedValue({});
  await expect(read()).rejects.toThrow('invalid_organization_access');
  store.account = { publicKey: 'substitute' };
  await expect(read()).rejects.toThrow('invalid_organization_access');
});
