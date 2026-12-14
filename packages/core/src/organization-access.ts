import type { KeyVault, MasterKeyResolver } from '@safetech/inheriti-client-sdk';

// The host obtains this from independent custody. A failed check must never select the legacy relay.
export type OrganizationAccess = MasterKeyResolver & {
  organizationId: string;
  resolvePlan?(planId: string, ...args: Parameters<MasterKeyResolver['resolve']>): Promise<string | undefined>;
  resolveConfiguration?: OrganizationAccess['resolvePlan'];
  resolveCreation?: MasterKeyResolver['resolve'];
  inboxDevices?(expectedMemberId?: string): Promise<readonly import('./inbox.js').InboxRecipient[] | undefined>;
  verifyEnrollment?(): Promise<void>;
  verifyLocal(value: string): Promise<void>;
};

export function trustedCustody(access: OrganizationAccess, vault: KeyVault, purpose: 'plan' | 'organization' = 'plan') {
  const check = (ref: Parameters<KeyVault['load']>[0]) => {
    if (!access.organizationId || ref.system !== 'INHERITI_BUSINESS' || ref.contextId !== access.organizationId)
      throw new Error('invalid_organization_access');
  };
  const masterKeys: Pick<OrganizationAccess, 'resolve' | 'resolvePlan'> = {
    async resolve(ref, signal, onSession) {
      check(ref);
      // Older SDKs cannot forward a plan ID. Never silently broaden a plan-specific request.
      if (purpose === 'plan' && resolvePlan) throw new Error('confirmed_relay_unavailable');
      return access.resolve(ref, signal, onSession);
    },
  };
  const resolvePlan = access.resolvePlan;
  if (resolvePlan) masterKeys.resolvePlan = (planId, ref, signal, onSession) => {
    check(ref);
    if (!planId) throw new Error('invalid_organization_access');
    return resolvePlan.call(access, planId, ref, signal, onSession);
  };
  const keyVault: KeyVault = {
    async load(ref) {
      check(ref);
      const key = await vault.load(ref);
      if (key) await access.verifyLocal(hex(key));
      return key;
    },
    async store(ref, key) {
      check(ref);
      await access.verifyLocal(hex(key));
      await vault.store(ref, key);
    },
    remove: ref => vault.remove(ref),
  };
  return { masterKeys, keyVault };
}

function hex(bytes: Uint8Array) {
  return Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
}

export type RelayDisplay = (number: string) => () => void;

export type EnrollmentScope = {
  apiUrl: string;
  environment: 'TEST' | 'LIVE';
  organizationId: string;
  subject: string;
};

export async function enrollmentKey(scope: EnrollmentScope) {
  const bytes = new TextEncoder().encode(JSON.stringify([new URL(scope.apiUrl).href, scope.environment, scope.organizationId, scope.subject]));
  return 'inheriti-' + hex(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)));
}

// Commit to the exact account, deployment and delivery metadata, including the authority.
export async function enrollmentDigest(key: string, record: unknown) {
  const bytes = new TextEncoder().encode(JSON.stringify(['inheriti.enrollment.v1', key, record]));
  return hex(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)));
}

// Only independently provisioned records are accepted. A missing record after selection is a failure.
export async function enrolledAccess(scope: EnrollmentScope, options: {
  authorityTransport?: typeof fetch;
  read(key: string): Promise<unknown>;
  activeSubject(): Promise<string | undefined>;
  present: RelayDisplay;
  sdk: object;
  api: object;
}): Promise<OrganizationAccess | undefined> {
  if (!scope.subject || !scope.organizationId) throw new Error('invalid_organization_access');
  const key = await enrollmentKey(scope);
  const initial = await options.read(key);
  if (initial === undefined) return undefined;
  const pin = structuredClone((initial as { authority?: { endpoint: string; spki: string; refreshTicket?: string } })?.authority);
  if (!pin || typeof pin.endpoint !== 'string' || typeof pin.spki !== 'string') throw new Error('untrusted_authority');
  const endpoint = new URL(pin.endpoint);
  if (endpoint.protocol !== 'https:' || endpoint.origin === new URL(scope.apiUrl).origin ||
      endpoint.username || endpoint.password || endpoint.hash) throw new Error('untrusted_authority');
  const current = async () => {
    const record = await options.read(key) as { authority?: typeof pin; subject: string; expiresAt: number; anchor: { tenantId: string } } | undefined;
    if (!record || pin?.endpoint !== record.authority?.endpoint || pin?.spki !== record.authority?.spki ||
        pin.refreshTicket !== record.authority?.refreshTicket || record.subject !== scope.subject || record.anchor?.tenantId !== scope.organizationId ||
        !Number.isSafeInteger(record.expiresAt) || record.expiresAt <= Date.now() ||
        await options.activeSubject() !== scope.subject) throw new Error('invalid_organization_access');
    return record;
  };
  // Keep the published pre-enrollment SDK usable for existing organisations only.
  const factory = Reflect.get(options.sdk, 'createConfirmedOrganizationAccess');
  if (typeof factory !== 'function') throw new Error('confirmed_relay_unavailable');
  const access: OrganizationAccess = factory({ organizationId: scope.organizationId, api: options.api, current, present: options.present, authorityTransport: options.authorityTransport });
  return { ...access, async inboxDevices(expectedMemberId?: string) {
    if (!access.inboxDevices) throw new Error('untrusted_inbox_directory');
    const devices = await access.inboxDevices(expectedMemberId);
    if (!Array.isArray(devices) || await options.activeSubject() !== scope.subject) throw new Error('invalid_organization_access');
    return devices;
  } };
}
