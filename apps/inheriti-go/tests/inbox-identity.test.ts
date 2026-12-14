import { createHash, verify } from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const stored = new Map<string, unknown>();
vi.mock('electron', () => ({ app: { getPath: () => '/test/tray' } }));
vi.mock('../src/modules/launcher/main/protected-checkpoint.js', () => ({
  ProtectedCheckpoint: class {
    isAvailable() { return true; }
    getItem(path: string) { return stored.get(path) ?? null; }
    setItem(path: string, value: unknown) { stored.set(path, value); }
    removeItem(path: string) { stored.delete(path); }
  },
}));

import { TrayInboxIdentity } from '../src/modules/inbox/main/identity.js';

const token = (sid: string) => `header.${Buffer.from(JSON.stringify({ iss: 'https://issuer.test', sub: 'user-1', sid })).toString('base64url')}.signature`;
const businessToken = `header.${Buffer.from(JSON.stringify({ iss: 'https://business.test', sub: 'local-user-1' })).toString('base64url')}.signature`;
const principal = async () => ({ issuer: 'https://issuer.test', subject: 'user-1' });
const envelope = (result?: unknown) => ({ ok: true, result });

function linkFixture(initial?: Record<string, unknown>, devices?: ConstructorParameters<typeof TrayInboxIdentity>[5]) {
  let current = initial ?? null;
  let request: Record<string, string>;
  let currentToken = businessToken;
  const identity = new TrayInboxIdentity('https://api.test/integrations/', 'TEST', async () => currentToken, principal, undefined, devices);
  const fetcher = vi.fn(async (url: URL, init: RequestInit) => {
    const respond = (data: unknown) => ({ ok: true, json: async () => envelope(data) });
    if (init.method === 'GET') return respond(url.pathname.endsWith('/link') ?
      { memberId: 'member-1', now: Date.now(), device: current } : current);
    expect(url.pathname).toBe('/integrations/v1/inbox/devices/me/link');
    expect(init.body).not.toContain('Private');
    request = JSON.parse(String(init.body));
    const { memberId, previous, purpose, requestId, expiresAt, encryptionPublicKey, signingPublicKey, signature } = request;
    const tenant = (init.headers as Record<string, string>)['x-organization-id'];
    const payload = JSON.stringify(['inheriti.go.link.v1', tenant, memberId, previous, purpose, requestId, expiresAt, encryptionPublicKey, signingPublicKey]);
    expect(verify(null, Buffer.from(payload), { key: Buffer.from(signingPublicKey!, 'base64'), format: 'der', type: 'spki' },
      Buffer.from(signature!, 'base64'))).toBe(true);
    return respond(null);
  });
  vi.stubGlobal('fetch', fetcher);
  return { identity, fetcher, renew() { currentToken = token('login-b'); }, approve(linked = true) {
    current = { id: 'device-1', memberId: 'member-1', version: 1, status: 'ACTIVE', tenantId: 'org-1',
      encryptionPublicKey: request.encryptionPublicKey, signingPublicKey: request.signingPublicKey,
      linkedAt: linked ? new Date().toISOString() : null,
      signingKeyFingerprint: createHash('sha256').update(Buffer.from(request.signingPublicKey!, 'base64')).digest('hex') };
  } };
}

async function connected(org = 'org-1') {
  const fixture = linkFixture();
  await fixture.identity.prepare(org);
  await fixture.identity.requestLink(org);
  fixture.approve();
  expect(await fixture.identity.checkLink(org)).toBe(true);
  return fixture;
}

describe('Tray Inbox identity', () => {
  beforeEach(() => { stored.clear(); vi.restoreAllMocks(); });

  it('does not promote a staged replacement before independent approval or after revocation', async () => {
    const devices = vi.fn().mockResolvedValue([]);
    const { identity, approve } = linkFixture({ status: 'REVOKED', id: 'old', version: 1, signingKeyFingerprint: 'a'.repeat(64) }, devices);
    await identity.prepare('org-1');
    await identity.requestLink('org-1');
    approve();
    await expect(identity.checkLink('org-1')).rejects.toThrow('inbox_device_changed');
    identity.clear();
    expect(await identity.prepare('org-1')).toMatchObject({ status: 'error' });
    const [path, pending] = [...stored.entries()][0]!;
    expect(path.endsWith('/replacement')).toBe(true);
    const { encryptionPublicKey, signingPublicKey } = (pending as { identity: Record<string, string> }).identity;
    devices.mockResolvedValue([{ memberId: 'member-1', deviceId: 'device-1', encryptionPublicKey, signingPublicKey }]);
    expect(await identity.prepare('org-1')).toMatchObject({ status: 'ready', linked: true });
    expect(stored.has(path)).toBe(false);
    devices.mockResolvedValue([]);
    const use = vi.fn();
    await expect(identity.withIdentity('org-1', use)).rejects.toThrow('inbox_device_changed');
    expect(use).not.toHaveBeenCalled();
  });

  it('requires possession of the private encryption key before confirming the first computer', async () => {
    const devices = vi.fn();
    const { identity, approve } = linkFixture(undefined, devices);
    await identity.prepare('org-1');
    await identity.requestLink('org-1');
    approve();
    const storedIdentity = [...stored.values()][0] as Record<string, string>;
    const { encryptionPublicKey, signingPublicKey } = storedIdentity;
    devices.mockResolvedValue([{ memberId: 'member-1', deviceId: 'device-1', encryptionPublicKey, signingPublicKey }]);
    storedIdentity.encryptionPrivateKey = storedIdentity.signingPrivateKey!;
    await expect(identity.checkLink('org-1')).rejects.toThrow('inbox_identity_recovery_required');
  });

  it('passes authentication expiry through preparation for session cleanup', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 401 }));
    const identity = new TrayInboxIdentity('https://api.test/integrations/', 'TEST', async () => token('login-a'), principal);
    await expect(identity.prepare('org-1')).rejects.toThrow('inbox_identity_http_401');
  });

  it('reports temporary maintenance without enrolling a new device or discarding identity', async () => {
    const fetcher = vi.fn().mockResolvedValue(new Response(JSON.stringify({ error: 'SERVICE_MAINTENANCE' }), { status: 503 }));
    vi.stubGlobal('fetch', fetcher);
    const identity = new TrayInboxIdentity('https://api.test/integrations/', 'TEST', async () => token('login-a'), principal);
    expect(await identity.prepare('org-1')).toEqual({ status: 'error', message: 'Inheriti® Business is undergoing maintenance. Try again later.' });
    expect(fetcher).toHaveBeenCalledOnce();
    expect(fetcher.mock.calls[0]?.[1]?.method).toBe('GET');
    expect(stored.size).toBe(0);
  });

  it.each(['cancelPreparation', 'clear'] as const)('does not forward a stale authentication failure after %s', async (cancel) => {
    let rejectToken!: (error: Error) => void;
    const pendingToken = new Promise<string>((_resolve, reject) => { rejectToken = reject; });
    const identity = new TrayInboxIdentity('https://api.test/integrations/', 'TEST', () => pendingToken, principal);
    const preparing = identity.prepare('org-1');
    identity[cancel]();
    rejectToken(Object.assign(new Error('operator_token_expired'), { code: 'operator_token_expired' }));
    await expect(preparing).resolves.toEqual({ status: 'missing' });
    expect(identity.state()).toEqual({ status: 'missing' });
  });

  it('starts without registering or generating keys and only accepts the signed computer after confirmation', async () => {
    const { identity, fetcher, approve } = linkFixture();
    expect(await identity.prepare('org-1')).toEqual({ status: 'unlinked' });
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(stored.size).toBe(0);
    const link = await identity.requestLink('org-1');
    expect(link).toMatchObject({ purpose: 'SETUP', organizationId: 'org-1' });
    expect(identity.state().status).toBe('unlinked');
    expect(await identity.checkLink('org-1')).toBe(false);
    approve();
    expect(await identity.checkLink('org-1')).toBe(true);
    const restarted = new TrayInboxIdentity('https://api.test/integrations/', 'TEST', async () => businessToken, principal);
    expect(await restarted.registeredMemberId('org-1')).toBe('member-1');
    expect(await restarted.prepare('org-1')).toEqual({ status: 'ready', memberId: 'member-1', linked: true });
    expect(stored.size).toBe(1);
    await expect(restarted.requestLink('org-1')).rejects.toThrow();
    expect(fetcher.mock.calls.filter(([, init]) => init.method === 'POST')).toHaveLength(1);
  });

  it('keeps existing chats ready throughout confirmation and reuses both keys', async () => {
    const { identity, approve } = linkFixture();
    await identity.prepare('org-1');
    await identity.requestLink('org-1');
    approve(false);
    const previous = [...stored.values()][0];
    expect(await identity.prepare('org-1')).toEqual({ status: 'ready', memberId: 'member-1' });
    expect((await identity.requestLink('org-1')).purpose).toBe('CONFIRM');
    expect(await identity.checkLink('org-1')).toBe(false);
    expect(identity.state().status).toBe('ready');
    approve();
    expect(await identity.checkLink('org-1')).toBe(true);
    expect([...stored.values()]).toEqual([previous]);
  });

  it('passes matching protected keys only to a validated main-process operation', async () => {
    const { identity } = await connected();
    const run = vi.fn().mockResolvedValue('done');
    expect(await identity.withIdentity('org-1', run)).toBe('done');
    expect(run).toHaveBeenCalledWith(expect.objectContaining({
      tenantId: 'org-1', memberId: 'member-1', deviceId: 'device-1',
      signingPrivateKey: expect.any(String), encryptionPrivateKey: expect.any(String),
    }), expect.any(AbortSignal));
    identity.clear();
    await expect(identity.withIdentity('org-1', run)).rejects.toThrow('inbox_identity_not_ready');
  });

  it('drops an operation result after the window hides', async () => {
    const { identity } = await connected();
    let finish!: (value: string) => void;
    const pending = identity.withIdentity('org-1', async () => new Promise<string>((resolve) => { finish = resolve; }));
    await vi.waitFor(() => expect(finish).toBeTypeOf('function'));
    identity.cancelOperation();
    finish('plaintext');
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
  });

  it('serializes overlapping operations and drops queued work after clear', async () => {
    const { identity, renew } = await connected();
    let finish!: (value: string) => void;
    const first = identity.withIdentity('org-1', () => new Promise<string>((resolve) => { finish = resolve; }));
    const secondRun = vi.fn().mockResolvedValue('second');
    const second = identity.withIdentity('org-1', secondRun);
    await vi.waitFor(() => expect(finish).toBeTypeOf('function'));
    expect(secondRun).not.toHaveBeenCalled();
    renew();
    finish('first');
    expect(await first).toBe('first');
    expect(await second).toBe('second');

    const activeRun = vi.fn(() => new Promise<string>((resolve) => { finish = resolve; }));
    const active = identity.withIdentity('org-1', activeRun);
    const staleRun = vi.fn().mockResolvedValue('stale');
    const stale = identity.withIdentity('org-1', staleRun);
    await vi.waitFor(() => expect(activeRun).toHaveBeenCalledTimes(1));
    identity.clear();
    finish('late');
    await expect(active).rejects.toMatchObject({ name: 'AbortError' });
    await expect(stale).rejects.toThrow('inbox_identity_not_ready');
    expect(staleRun).not.toHaveBeenCalled();
  });

  it('refuses an active remote identity without matching local private keys', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => envelope({ status: 'ACTIVE', signingKeyFingerprint: 'other' }) }));
    const identity = new TrayInboxIdentity('https://api.test/integrations/', 'TEST', async () => token('login-a'), principal);
    expect(await identity.prepare('org-1')).toMatchObject({ status: 'replacement_required' });
    expect(stored.size).toBe(0);
  });

  it('does not register after revocation', async () => {
    const fetcher = vi.fn().mockResolvedValue({ ok: true, json: async () => envelope({ status: 'REVOKED', signingKeyFingerprint: 'other' }) });
    vi.stubGlobal('fetch', fetcher);
    const identity = new TrayInboxIdentity('https://api.test/integrations/', 'TEST', async () => token('login-a'), principal);
    expect(await identity.prepare('org-1')).toEqual({ status: 'replacement_required', message: 'Secure Chat access was revoked on this computer.' });
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(stored.size).toBe(0);
  });


  it.each(['ACTIVE', 'REVOKED'])('stages a replacement for %s and recovers after restart', async status => {
    const { identity, approve, fetcher } = linkFixture({ status, id: 'other', version: 1, signingKeyFingerprint: 'a'.repeat(64) });
    expect(await identity.prepare('org-1')).toMatchObject({ status: 'replacement_required' });
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect((await identity.requestLink('org-1')).purpose).toBe('REPLACE');
    const staged = [...stored.values()][0];
    await identity.requestLink('org-1');
    expect([...stored.values()]).toEqual([staged]);
    expect(await identity.checkLink('org-1')).toBe(false);
    approve();
    identity.clear();
    expect(await identity.prepare('org-1')).toMatchObject({ status: 'ready', linked: true });
    expect(stored.size).toBe(1);
  });

  it('does not register when a pending lookup finishes after clear', async () => {
    let finishLookup!: (response: { ok: boolean; json: () => Promise<unknown> }) => void;
    const fetcher = vi.fn().mockReturnValue(new Promise((resolve) => { finishLookup = resolve; }));
    vi.stubGlobal('fetch', fetcher);
    const identity = new TrayInboxIdentity('https://api.test/integrations/', 'TEST', async () => token('login-a'), principal);
    const preparing = identity.prepare('org-1');
    await vi.waitFor(() => expect(fetcher).toHaveBeenCalledTimes(1));
    identity.clear();
    finishLookup({ ok: true, json: async () => envelope({ status: 'ACTIVE', signingKeyFingerprint: 'other' }) });
    expect(await preparing).toEqual({ status: 'missing' });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it('allows an immediate new-organization request without old cleanup clearing it', async () => {
    const finish: Array<(response: { ok: boolean; json: () => Promise<unknown> }) => void> = [];
    const fetcher = vi.fn().mockImplementation(() => new Promise((resolve) => { finish.push(resolve); }));
    vi.stubGlobal('fetch', fetcher);
    const identity = new TrayInboxIdentity('https://api.test/integrations/', 'TEST', async () => token('login-a'), principal);
    const oldRequest = identity.prepare('org-1');
    await vi.waitFor(() => expect(fetcher).toHaveBeenCalledTimes(1));
    identity.clear();
    const newRequest = identity.prepare('org-2');
    await vi.waitFor(() => expect(fetcher).toHaveBeenCalledTimes(2));
    finish[0]!({ ok: true, json: async () => envelope(null) });
    expect(await oldRequest).toMatchObject({ status: 'preparing' });
    expect(identity.prepare('org-2')).toBe(newRequest);
    finish[1]!({ ok: true, json: async () => envelope(null) });
    expect(await newRequest).toEqual({ status: 'unlinked' });
    expect(fetcher).toHaveBeenCalledTimes(2);
  });
});

it('checks trusted chat devices automatically and keeps unenrolled conversations available', async () => {
  stored.clear();
  const { identity } = await connected('org');
  const registered = [...stored.values()][0] as { encryptionPublicKey: string; signingPublicKey: string };
  const own = { ...registered, memberId: 'member-1', deviceId: 'device1', tenantId: 'org',
    encryptionPrivateKey: 'private', signingPrivateKey: 'private' };
  const peer = { memberId: 'peer', deviceId: 'device2', encryptionPublicKey: 'enc', signingPublicKey: 'sig' };
  await identity.checkRecipients('org', [own, peer]);
  await identity.checkRecipients('org', [own, peer], [own, peer]);
  await expect(identity.checkRecipients('org', [own, peer], [])).rejects.toThrow('inbox_device_changed');
  await expect(identity.checkRecipients('org', [own, peer], [own, peer, peer])).rejects.toThrow('inbox_device_changed');
  await expect(identity.checkRecipients('org', [own, peer], [peer])).rejects.toThrow('inbox_device_changed');
  await expect(identity.checkRecipients('org', [own, own, peer], [own, peer])).rejects.toThrow('inbox_device_changed');
  for (const field of ['encryptionPublicKey', 'signingPublicKey', 'deviceId']) {
    const changed = { ...peer, [field]: 'new' };
    await expect(identity.checkRecipients('org', [own, changed], [own, peer])).rejects.toThrow('inbox_device_changed');
    await identity.checkRecipients('org', [own, changed], [own, changed]);
  }
});
