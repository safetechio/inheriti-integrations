import { describe, expect, it, vi } from 'vitest';
import { MemoryKeyVault } from '@safetech/inheriti-client-sdk/node-base';
import { createOrganizationKeys } from '../src/organization-keys.js';
import { createQuickPlanOperations } from '../src/quick-plan.js';
import { trustedCustody } from '../src/organization-access.js';

const ref = { system: 'INHERITI_BUSINESS' as const, contextId: 'org' };
const options = { apiUrl: 'https://example.test/', environment: 'TEST' as const,
  organizationId: 'org', getBearerToken: async () => 'token' };
const key = 'ab'.repeat(32);

describe('optional signed organization access', () => {
  it('checks the actual SDK vault on release and reuse without falling back after a device change', async () => {
    const verifyLocal = vi.fn(async () => {});
    const resolve = vi.fn(async () => key);
    const fetchImpl = vi.fn();
    const keys = createOrganizationKeys({ ...options, fetchImpl, organizationAccess: { organizationId: 'org', verifyLocal, resolve } });
    expect(await keys.resolve('org')).toBe(key);
    expect(verifyLocal).toHaveBeenCalledWith(key);
    verifyLocal.mockRejectedValueOnce(new Error('untrusted_recipient'));
    await expect(keys.resolve('org')).rejects.toThrow('untrusted_recipient');
    await expect(keys.resolve('another')).rejects.toThrow('invalid_organization_access');
    expect(resolve).toHaveBeenCalledOnce();
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('rejects a different organization before the legacy or custom plan creation path', async () => {
    const acquireKey = vi.fn();
    const resolve = vi.fn().mockRejectedValue(new Error('trust_rollback'));
    const organizationAccess = { organizationId: 'org', verifyLocal: vi.fn(), resolve: vi.fn(), resolveCreation: resolve };
    expect(() => createQuickPlanOperations({ ...options, organizationId: 'other', organizationAccess })).toThrow('invalid_organization_access');
    const operations = createQuickPlanOperations({ ...options, organizationAccess, acquireKey });
    await expect(operations.acquireKey(new AbortController().signal, vi.fn())).rejects.toThrow('trust_rollback');
    expect(organizationAccess.resolve).not.toHaveBeenCalled();
    expect(acquireKey).not.toHaveBeenCalled();
  });

  it('requires a separate creation approval and checks it before returning the value', async () => {
    const resolve = vi.fn();
    const verifyLocal = vi.fn().mockRejectedValue(new Error('untrusted_recipient'));
    const access = { organizationId: 'org', resolve, verifyLocal };
    const signal = new AbortController().signal;
    await expect(createQuickPlanOperations({ ...options, organizationAccess: access }).acquireKey(signal, vi.fn()))
      .rejects.toThrow('confirmed_relay_unavailable');
    const resolveCreation = vi.fn().mockResolvedValue(key);
    const operations = createQuickPlanOperations({ ...options, organizationAccess: { ...access, resolveCreation } });
    await expect(operations.acquireKey(signal, vi.fn())).rejects.toThrow('untrusted_recipient');
    expect(resolveCreation).toHaveBeenCalledWith(ref, signal, expect.any(Function));
    expect(resolve).not.toHaveBeenCalled();
    expect(verifyLocal).toHaveBeenCalledWith(key);
  });

  it('never persists a rejected delivery', async () => {
    const vault = new MemoryKeyVault();
    const custody = trustedCustody({ organizationId: 'org', verifyLocal: vi.fn().mockRejectedValue(new Error('changed')), resolve: vi.fn() }, vault);
    await expect(custody.keyVault.store(ref, new Uint8Array(32))).rejects.toThrow('changed');
    expect(await vault.load(ref)).toBeUndefined();
  });
});

it('keeps the exact reveal plan separate from creation and organization access', async () => {
  const resolve = vi.fn();
  const resolvePlan = vi.fn().mockRejectedValue(new Error('denied'));
  const resolveCreation = vi.fn();
  const { masterKeys } = trustedCustody({ organizationId: 'org', resolve, resolvePlan, resolveCreation, verifyLocal: vi.fn() }, new MemoryKeyVault());
  await expect(masterKeys.resolve(ref)).rejects.toThrow('confirmed_relay_unavailable');
  expect(() => masterKeys.resolvePlan!('plan', { ...ref, contextId: 'other' })).toThrow('invalid_organization_access');
  await expect(masterKeys.resolvePlan!('plan', ref)).rejects.toThrow('denied');
  expect(resolvePlan).toHaveBeenCalledWith('plan', ref, undefined, undefined);
  expect(resolve).not.toHaveBeenCalled();
  expect(resolveCreation).not.toHaveBeenCalled();
});

it('keeps a deliberate organization vault request available with the published SDK', async () => {
  const resolvePlan = vi.fn();
  const resolve = vi.fn().mockResolvedValue(key);
  const keys = createOrganizationKeys({ ...options, organizationAccess: { organizationId: 'org', verifyLocal: vi.fn(), resolvePlan, resolve } });
  expect(await keys.resolve('org')).toBe(key);
  expect(resolve).toHaveBeenCalledOnce();
  expect(resolvePlan).not.toHaveBeenCalled();
});
