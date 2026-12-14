import { businessAvailabilityError } from '@safetech/inheriti-elements-core';
import { availabilityMessage } from '../../../messages.js';
import { createHash, createPrivateKey, createPublicKey, generateKeyPairSync, randomUUID, sign } from 'node:crypto';
import { hostname } from 'node:os';
import { app } from 'electron';
import { ProtectedCheckpoint } from '../../launcher/main/protected-checkpoint.js';
import type { InboxLocalIdentity, InboxRecipient } from '@safetech/inheriti-elements-core/inbox';

type StoredIdentity = {
  encryptionPrivateKey: string;
  signingPrivateKey: string;
  encryptionPublicKey: string;
  signingPublicKey: string;
  signingKeyFingerprint: string;
};
type StagedReplacement = { identity: StoredIdentity; expectedSigningFingerprint: string };
type Principal = { issuer: string; subject: string };

export type InboxIdentityState = { linked?: boolean; status: 'unlinked' | 'unavailable' | 'ready' | 'missing' | 'preparing' | 'replacement_required' | 'error'; message?: string; memberId?: string };

function principalScope(principal: Principal | undefined): { subject: string; family: string } {
  if (!principal || typeof principal.subject !== 'string' || !principal.subject) throw new Error('reauthentication_required');
  if (typeof principal.issuer !== 'string' || !principal.issuer) throw new Error('inbox_issuer_unavailable');
  return { subject: principal.subject, family: createHash('sha256').update(principal.issuer).digest('hex') };
}

type ChatDevice = Pick<InboxRecipient, 'memberId' | 'deviceId' | 'encryptionPublicKey' | 'signingPublicKey'>;

export function safetyNumber(organizationId: string, first: ChatDevice, second: ChatDevice): string {
  if (first.memberId === second.memberId) throw new Error('invalid_inbox_participant');
  const pair = [first, second].sort((a, b) => a.memberId < b.memberId ? -1 : 1)
    .map(device => [device.memberId, device.deviceId, device.encryptionPublicKey, device.signingPublicKey]);
  const digest = createHash('sha256').update(JSON.stringify(['inheriti.chat.safety.v1', organizationId, pair])).digest('hex');
  return BigInt('0x' + digest.slice(0, 32)).toString().padStart(40, '0');
}

function generateIdentity(): StoredIdentity {
  const encryption = generateKeyPairSync('rsa', { modulusLength: 2048, publicExponent: 0x10001 });
  const signing = generateKeyPairSync('ed25519');
  const encryptionPublicKey = encryption.publicKey.export({ format: 'der', type: 'spki' }).toString('base64');
  const signingPublicKey = signing.publicKey.export({ format: 'der', type: 'spki' }).toString('base64');
  return {
    encryptionPrivateKey: encryption.privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64'),
    signingPrivateKey: signing.privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64'),
    encryptionPublicKey,
    signingPublicKey,
    signingKeyFingerprint: createHash('sha256').update(Buffer.from(signingPublicKey, 'base64')).digest('hex'),
  };
}

function preparationError(error: unknown): string {
  switch (error instanceof Error ? error.message : '') {
    case 'inbox_identity_replacement_required': return 'Secure Chat access was revoked on this computer.';
    case 'inbox_identity_recovery_required': return "This computer no longer matches the device linked to this account.";
    case 'inbox_device_changed': return 'This computer has not been verified for Secure Chat.';
    case 'inbox_identity_changed': return 'Secure Chat access on this computer changed. Check the account before trying again.';
    default: return availabilityMessage(error) ?? 'Could not prepare Secure Chat. Sign in and try again.';
  }
}

export class TrayInboxIdentity {
  private readonly checkpoint = new ProtectedCheckpoint();
  private status: InboxIdentityState = { status: 'missing' };
  private pending: Promise<InboxIdentityState> | undefined;
  private pendingOrganization: string | undefined;
  private requestAbort: AbortController | undefined;
  private generation = 0;
  private operationTail: Promise<void> = Promise.resolve();
  private operationOrganization: string | undefined;

  constructor(private readonly apiUrl: string, private readonly environment: 'TEST' | 'LIVE', private readonly token: () => Promise<string | undefined>,
    private readonly getPrincipal: () => Promise<Principal | undefined>, private readonly onStateChange?: () => void,
    private readonly trustedDevices?: (id: string, memberId?: string) => Promise<readonly InboxRecipient[] | undefined>) {}

  state(): InboxIdentityState { return this.status; }
  async registeredMemberId(organizationId: string): Promise<string | undefined> {
    if (this.status.status === 'ready') return this.status.memberId;
    if (!this.checkpoint.isAvailable()) return undefined;
    const bearer = await this.token();
    if (!bearer) return undefined;
    const identity = this.checkpoint.getItem<StoredIdentity>(this.identityPath(await this.getPrincipal(), organizationId));
    if (!identity) return undefined;
    const current = await this.request('GET', 'devices/me', bearer, organizationId, new AbortController().signal);
    if (current === null) return undefined;
    this.assertCurrentIdentity(current, identity);
    if (!current || typeof current !== 'object' || !('memberId' in current) || typeof current.memberId !== 'string' || !current.memberId)
      throw new Error('invalid_inbox_identity_response');
    await this.checkComputer(organizationId, current, identity);
    return current.memberId;
  }
  cancelOperation(): void { if (!this.pending) { this.generation += 1; this.requestAbort?.abort(); } }
  clear(): void {
    this.generation += 1;
    this.requestAbort?.abort();
    this.requestAbort = undefined;
    this.pending = undefined;
    this.pendingOrganization = undefined;
    this.operationTail = Promise.resolve();
    this.operationOrganization = undefined;
    this.status = { status: 'missing' };
  }

  cancelPreparation(): void {
    if (!this.pending) return;
    this.generation += 1;
    this.requestAbort?.abort();
    this.requestAbort = undefined;
    this.pending = undefined;
    this.pendingOrganization = undefined;
    this.status = { status: 'missing' };
    this.onStateChange?.();
  }

  async withIdentity<T>(organizationId: string, run: (identity: InboxLocalIdentity, signal: AbortSignal) => Promise<T>): Promise<T> {
    if (this.status.status !== 'ready' || this.pending || (this.operationOrganization && this.operationOrganization !== organizationId))
      throw new Error('inbox_identity_not_ready');
    const generation = this.generation;
    const queued = this.operationOrganization !== undefined;
    const bearerAtEnqueue = this.token();
    const principalAtEnqueue = this.getPrincipal();
    void bearerAtEnqueue.catch(() => {});
    void principalAtEnqueue.catch(() => {});
    const previous = this.operationTail;
    let release!: () => void;
    const slot = new Promise<void>((resolve) => { release = resolve; });
    this.operationTail = slot;
    this.operationOrganization = organizationId;
    await previous;
    const abort = new AbortController();
    try {
      if (generation !== this.generation || this.status.status !== 'ready' || this.pending) throw new Error('inbox_identity_not_ready');
      this.requestAbort = abort;
      const originalBearer = await bearerAtEnqueue;
      abort.signal.throwIfAborted();
      if (!originalBearer) throw new Error('reauthentication_required');
      const bearer = queued ? await this.token() : originalBearer;
      abort.signal.throwIfAborted();
      if (!bearer) throw new Error('reauthentication_required');
      const originalPrincipal = await principalAtEnqueue;
      const currentPrincipal = queued ? await this.getPrincipal() : originalPrincipal;
      const originalScope = principalScope(originalPrincipal);
      const currentScope = principalScope(currentPrincipal);
      if (queued) {
        if (originalScope.subject !== currentScope.subject || originalScope.family !== currentScope.family)
          throw new Error('inbox_identity_not_ready');
      }
      const identity = this.checkpoint.getItem<StoredIdentity>(this.identityPath(currentPrincipal, organizationId));
      const current = await this.request('GET', 'devices/me', bearer, organizationId, abort.signal);
      abort.signal.throwIfAborted();
      this.assertCurrentIdentity(current, identity);
      const device = current as { id: string; tenantId: string; memberId: string };
      if (!device.id || device.tenantId !== organizationId || !device.memberId || device.memberId !== this.status.memberId || !identity) throw new Error('invalid_inbox_identity_response');
      await this.checkComputer(organizationId, device, identity);
      abort.signal.throwIfAborted();
      const result = await run({
        tenantId: device.tenantId, memberId: device.memberId, deviceId: device.id,
        encryptionPublicKey: identity.encryptionPublicKey, encryptionPrivateKey: identity.encryptionPrivateKey,
        signingPublicKey: identity.signingPublicKey, signingPrivateKey: identity.signingPrivateKey,
      }, abort.signal);
      abort.signal.throwIfAborted();
      return result;
    } finally {
      if (this.requestAbort === abort) this.requestAbort = undefined;
      if (this.operationTail === slot) this.operationOrganization = undefined;
      release();
    }
  }

  async requestLink(organizationId: string) {
    const status = this.status.status;
    if (this.pending || this.status.linked || !['ready', 'unlinked', 'replacement_required'].includes(status))
      throw new Error('inbox_identity_not_ready');
    const generation = this.generation;
    const bearer = await this.token();
    if (!bearer) throw new Error('reauthentication_required');
    const path = this.identityPath(await this.getPrincipal(), organizationId);
    const signal = AbortSignal.timeout(15000);
    const context = await this.request('GET', 'devices/me/link', bearer, organizationId, signal);
    if (generation !== this.generation || !context || typeof context !== 'object' || !('memberId' in context) ||
        typeof context.memberId !== 'string' || !('now' in context) || typeof context.now !== 'number' || !('device' in context))
      throw new Error('invalid_inbox_identity_response');
    const current = context.device;
    const purpose = status === 'ready' ? 'CONFIRM' : status === 'unlinked' ? 'SETUP' : 'REPLACE';
    let previous = 'NEW';
    let identity = this.checkpoint.getItem<StoredIdentity>(path);
    if (purpose === 'SETUP') {
      if (current !== null) throw new Error('inbox_identity_changed');
      if (!identity) {
        identity = generateIdentity();
        this.checkpoint.setItem(path, identity);
      }
    } else {
      if (!current || typeof current !== 'object' || !('id' in current) || !('version' in current) ||
          !('status' in current) || !('signingKeyFingerprint' in current) || typeof current.signingKeyFingerprint !== 'string')
        throw new Error('invalid_inbox_identity_response');
      previous = [current.id, current.version, current.status, 'linkedAt' in current && current.linkedAt ? 'LINKED' : 'LEGACY'].join(':');
      if (purpose === 'CONFIRM') this.assertCurrentIdentity(current, identity);
      else {
        const staged = this.checkpoint.getItem<StagedReplacement>(path + '/replacement');
        if (staged && staged.expectedSigningFingerprint !== current.signingKeyFingerprint) throw new Error('inbox_identity_changed');
        identity = staged?.identity ?? generateIdentity();
        if (!staged) this.checkpoint.setItem(path + '/replacement', { identity, expectedSigningFingerprint: current.signingKeyFingerprint });
      }
    }
    if (!identity) throw new Error('inbox_identity_not_ready');
    const { signingPublicKey, encryptionPublicKey } = identity;
    const requestId = randomUUID();
    const expiresAt = context.now + 300000;
    const message = JSON.stringify(['inheriti.go.link.v1', organizationId, context.memberId, previous,
      purpose, requestId, expiresAt, encryptionPublicKey, signingPublicKey]);
    const signature = sign(null, Buffer.from(message), {
      key: Buffer.from(identity.signingPrivateKey, 'base64'), format: 'der', type: 'pkcs8',
    }).toString('base64');
    await this.request('POST', 'devices/me/link', bearer, organizationId, signal, {
      memberId: context.memberId, previous, purpose, requestId, expiresAt, encryptionPublicKey, signingPublicKey, signature,
    });
    if (generation !== this.generation) throw new Error('inbox_identity_changed');
    return { organizationId, requestId, purpose };
  }

  async checkLink(organizationId: string): Promise<boolean> {
    const generation = this.generation;
    const bearer = await this.token();
    if (!bearer) return false;
    const current = await this.request('GET', 'devices/me', bearer, organizationId, AbortSignal.timeout(10000));
    if (generation !== this.generation || !current || typeof current !== 'object' || !('linkedAt' in current) ||
        !current.linkedAt || !('memberId' in current) || typeof current.memberId !== 'string') return false;
    const path = this.identityPath(await this.getPrincipal(), organizationId);
    if (generation !== this.generation) return false;
    const replacement = this.status.status === 'replacement_required';
    const identity = replacement ? this.checkpoint.getItem<StagedReplacement>(path + '/replacement')?.identity :
      this.checkpoint.getItem<StoredIdentity>(path);
    if (!identity || !('signingKeyFingerprint' in current) || current.signingKeyFingerprint !== identity.signingKeyFingerprint) return false;
    this.assertCurrentIdentity(current, identity);
    await this.checkComputer(organizationId, current, identity);
    if (generation !== this.generation) return false;
    if (replacement) {
      this.checkpoint.setItem(path, identity);
      this.checkpoint.removeItem(path + '/replacement');
    }
    this.set({ status: 'ready', memberId: current.memberId, linked: true }, generation);
    return true;
  }

  prepare(organizationId: string): Promise<InboxIdentityState> {
    if (this.requestAbort && !this.pending) throw new Error('inbox_identity_in_progress');
    if (this.pending) {
      if (this.pendingOrganization !== organizationId) throw new Error('inbox_identity_in_progress');
      return this.pending;
    }
    const generation = this.generation;
    const abort = new AbortController();
    this.requestAbort = abort;
    this.pendingOrganization = organizationId;
    this.set({ status: 'preparing', message: 'Securing this computer…' }, generation);
    const pending = this.runPrepare(organizationId, generation, abort.signal);
    const tracked = pending.finally(() => {
      if (this.pending === tracked) {
        this.pending = undefined;
        this.pendingOrganization = undefined;
      }
      if (this.requestAbort === abort) this.requestAbort = undefined;
    });
    this.pending = tracked;
    return this.pending;
  }

  private async runPrepare(organizationId: string, generation: number, signal: AbortSignal): Promise<InboxIdentityState> {
    if (!this.checkpoint.isAvailable()) return this.set({ status: 'unavailable', message: 'Secure local storage is unavailable.' }, generation);
    try {
      const bearer = await this.token();
      signal.throwIfAborted();
      if (!bearer) throw new Error('reauthentication_required');
      const path = this.identityPath(await this.getPrincipal(), organizationId);
      let identity = this.checkpoint.getItem<StoredIdentity>(path);
      const current = await this.request('GET', 'devices/me', bearer, organizationId, signal);
      signal.throwIfAborted();
      const stagedPath = `${path}/replacement`;
      const staged = this.checkpoint.getItem<StagedReplacement>(stagedPath);
      const replacementRegistered = staged && current && typeof current === 'object' && 'status' in current && current.status === 'ACTIVE'
        && 'signingKeyFingerprint' in current && staged.identity.signingKeyFingerprint === current.signingKeyFingerprint
        && (!('encryptionPublicKey' in current) || current.encryptionPublicKey === staged.identity.encryptionPublicKey)
        && (!('signingPublicKey' in current) || current.signingPublicKey === staged.identity.signingPublicKey);
      if (replacementRegistered && staged) identity = staged.identity;
      if (current !== null) {
        this.assertCurrentIdentity(current, identity);
        if (!current || typeof current !== 'object' || !('memberId' in current) || typeof current.memberId !== 'string' || !current.memberId) throw new Error('invalid_inbox_identity_response');
        if (!identity) throw new Error('inbox_identity_not_ready');
        await this.checkComputer(organizationId, current, identity);
        signal.throwIfAborted();
        if (generation !== this.generation) return this.status;
        if (replacementRegistered) {
          this.checkpoint.setItem(path, identity);
          this.checkpoint.removeItem(stagedPath);
        }
        return this.set({ status: 'ready', memberId: current.memberId, ...('linkedAt' in current && current.linkedAt ? { linked: true } : {}) }, generation);
      }
      return this.set({ status: 'unlinked' }, generation);
    } catch (error) {
      if (signal.aborted || generation !== this.generation) return this.status;
      const reason = error instanceof Error ? error.message : '';
      const code = error && typeof error === 'object' && 'code' in error ? error.code : undefined;
      const status = error && typeof error === 'object' && 'status' in error ? error.status : undefined;
      if (status === 401 || code === 'operator_token_expired' || code === 'reauthentication_required' ||
        reason === 'inbox_identity_http_401' || reason === 'operator_token_expired' || reason === 'reauthentication_required') throw error;
      const replacementRequired = reason === 'inbox_identity_replacement_required' || reason === 'inbox_identity_recovery_required';
      return this.set({ status: replacementRequired ? 'replacement_required' : 'error', message: preparationError(error) }, generation);
    }
  }

  private async checkComputer(organizationId: string, current: object, identity: StoredIdentity) {
    if (!this.trustedDevices) return;
    if (!('memberId' in current) || typeof current.memberId !== 'string') throw new Error('invalid_inbox_identity_response');
    const devices = await this.trustedDevices(organizationId, current.memberId);
    if (devices === undefined) return;
    if (!('tenantId' in current) || current.tenantId !== organizationId || !('id' in current) || !('memberId' in current))
      throw new Error('inbox_device_changed');
    const matches = devices.filter(device => device.memberId === current.memberId);
    const device = matches[0];
    if (!device || matches.length !== 1 || device.deviceId !== current.id ||
        device.encryptionPublicKey !== identity.encryptionPublicKey || device.signingPublicKey !== identity.signingPublicKey)
      throw new Error('inbox_device_changed');
    // Verify possession of both keys before promoting a staged computer.
    for (const [secret, expected] of [[identity.encryptionPrivateKey, device.encryptionPublicKey],
      [identity.signingPrivateKey, device.signingPublicKey]] as const) {
      const privateKey = createPrivateKey({ key: Buffer.from(secret, 'base64'), format: 'der', type: 'pkcs8' });
      if (createPublicKey(privateKey).export({ format: 'der', type: 'spki' }).toString('base64') !== expected)
        throw new Error('inbox_identity_recovery_required');
    }
  }

  async checkRecipients(organizationId: string, recipients: InboxRecipient[], devices?: readonly InboxRecipient[]) {
    const ownId = this.status.memberId;
    if (!ownId) throw new Error('inbox_identity_not_ready');
    const path = this.identityPath(await this.getPrincipal(), organizationId);
    const saved = this.checkpoint.getItem<Record<string, string>>(path + '/verified/' + ownId);
    if (!saved && !devices) return;
    const identity = this.checkpoint.getItem<StoredIdentity>(path);
    if (new Set(recipients.map(item => item.memberId)).size !== recipients.length ||
        new Set(recipients.map(item => item.deviceId)).size !== recipients.length) throw new Error('inbox_device_changed');
    const own = recipients.find(item => item.memberId === ownId);
    if (!own || !identity || own.encryptionPublicKey !== identity.encryptionPublicKey ||
        own.signingPublicKey !== identity.signingPublicKey) throw new Error('inbox_identity_recovery_required');
    for (const peer of recipients) {
      if (peer.memberId === ownId && !devices) continue;
      // A directory response alone cannot replace an independently approved chat device.
      if (devices) {
        const matches = devices.filter(device => device.memberId === peer.memberId);
        const trusted = matches[0];
        if (matches.length !== 1 || !trusted || trusted.deviceId !== peer.deviceId ||
            trusted.encryptionPublicKey !== peer.encryptionPublicKey || trusted.signingPublicKey !== peer.signingPublicKey)
          throw new Error('inbox_device_changed');
      } else if (saved?.[peer.memberId] && saved[peer.memberId] !== safetyNumber(organizationId, own, peer)) {
        throw new Error('inbox_device_changed');
      }
    }
  }

  private identityPath(principal: Principal | undefined, organizationId: string): string {
    const { subject, family } = principalScope(principal);
    const device = createHash('sha256').update(hostname()).update(app.getPath('userData')).digest('hex');
    return `inbox/identity/${this.environment}/${family}/${subject}/${organizationId}/${device}`;
  }

  private assertCurrentIdentity(current: unknown, identity: StoredIdentity | null): void {
    if (!current || typeof current !== 'object' || !('status' in current)) throw new Error('invalid_inbox_identity_response');
    if (current.status === 'REVOKED') throw new Error('inbox_identity_replacement_required');
    if (current.status !== 'ACTIVE' || !('signingKeyFingerprint' in current)) throw new Error('invalid_inbox_identity_response');
    if (!identity || current.signingKeyFingerprint !== identity.signingKeyFingerprint
      || ('encryptionPublicKey' in current && current.encryptionPublicKey !== identity.encryptionPublicKey)
      || ('signingPublicKey' in current && current.signingPublicKey !== identity.signingPublicKey)) throw new Error('inbox_identity_recovery_required');
  }

  private set(value: InboxIdentityState, generation: number): InboxIdentityState {
    if (generation === this.generation) { this.status = value; this.onStateChange?.(); }
    return this.status;
  }

  private async request(method: 'GET' | 'POST', route: string, bearer: string, organizationId: string, signal: AbortSignal, body?: object): Promise<unknown> {
    const response = await fetch(new URL(`v1/inbox/${route}`, this.apiUrl), {
      method,
      signal,
      headers: {
        authorization: `Bearer ${bearer}`,
        'x-elements-environment': this.environment,
        'x-organization-id': organizationId,
        ...(body ? { 'content-type': 'application/json' } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    signal.throwIfAborted();
    if (!response.ok) throw await businessAvailabilityError(response) ?? new Error(`inbox_identity_http_${response.status}`);
    const envelope: unknown = await response.json();
    signal.throwIfAborted();
    if (!envelope || typeof envelope !== 'object' || !('ok' in envelope) || envelope.ok !== true) throw new Error('invalid_inbox_identity_response');
    return 'result' in envelope ? envelope.result ?? null : null;
  }
}
