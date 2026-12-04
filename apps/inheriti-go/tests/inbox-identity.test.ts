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

describe('Tray Inbox identity', () => {
  beforeEach(() => { stored.clear(); vi.restoreAllMocks(); });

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

  it('restores the same device keys across logins and never sends private material', async () => {
    let registered: { signingPublicKey: string; encryptionPublicKey: string } | undefined;
    const fetcher = vi.fn().mockImplementation(async (_url, init: RequestInit) => {
      if (init.method === 'GET') return { ok: true, json: async () => envelope(registered ? {
        status: 'ACTIVE', memberId: 'member-1',
        signingKeyFingerprint: (await import('node:crypto')).createHash('sha256').update(Buffer.from(registered.signingPublicKey, 'base64')).digest('hex'),
      } : undefined) };
      registered = JSON.parse(String(init.body));
      return { ok: true, json: async () => envelope({ memberId: 'member-1' }) };
    });
    vi.stubGlobal('fetch', fetcher);
    const first = new TrayInboxIdentity('https://api.test/integrations/', 'TEST', async () => token('login-a'), principal);
    expect(await first.prepare('org-1')).toEqual({ status: 'ready', memberId: 'member-1' });
    const legacyPath = [...stored.keys()][0];
    expect(registered).toEqual({ encryptionPublicKey: expect.any(String), signingPublicKey: expect.any(String) });
    expect(JSON.stringify(registered)).not.toContain('Private');
    const second = new TrayInboxIdentity('https://api.test/integrations/', 'TEST', async () => businessToken, principal);
    expect(await second.prepare('org-1')).toEqual({ status: 'ready', memberId: 'member-1' });
    expect(fetcher).toHaveBeenCalledTimes(3);
    expect(stored.size).toBe(1);
    expect([...stored.keys()][0]).toBe(legacyPath);
  });

  it('finds an existing member after restart without requesting the organization key', async () => {
    let registered: { signingPublicKey: string; encryptionPublicKey: string } | undefined;
    const fetcher = vi.fn().mockImplementation(async (_url, init: RequestInit) => {
      if (init.method === 'POST') {
        registered = JSON.parse(String(init.body));
        return { ok: true, json: async () => envelope({ memberId: 'member-1' }) };
      }
      return { ok: true, json: async () => envelope(registered ? {
        id: 'device-1', tenantId: 'org-1', memberId: 'member-1', status: 'ACTIVE',
        signingKeyFingerprint: (await import('node:crypto')).createHash('sha256').update(Buffer.from(registered.signingPublicKey, 'base64')).digest('hex'),
      } : null) };
    });
    vi.stubGlobal('fetch', fetcher);
    await new TrayInboxIdentity('https://api.test/integrations/', 'TEST', async () => token('login-a'), principal).prepare('org-1');
    const restarted = new TrayInboxIdentity('https://api.test/integrations/', 'TEST', async () => token('login-b'), principal);
    expect(await restarted.registeredMemberId('org-1')).toBe('member-1');
    expect(restarted.state()).toEqual({ status: 'missing' });
    expect(fetcher).toHaveBeenCalledTimes(3);
  });

  it('passes matching protected keys only to a validated main-process operation', async () => {
    let registered: { signingPublicKey: string; encryptionPublicKey: string } | undefined;
    const fetcher = vi.fn().mockImplementation(async (_url, init: RequestInit) => {
      if (init.method === 'POST') {
        registered = JSON.parse(String(init.body));
        return { ok: true, json: async () => envelope({ memberId: 'member-1' }) };
      }
      return { ok: true, json: async () => envelope(registered ? {
        id: 'device-1', tenantId: 'org-1', memberId: 'member-1', status: 'ACTIVE',
        encryptionPublicKey: registered.encryptionPublicKey, signingPublicKey: registered.signingPublicKey,
        signingKeyFingerprint: (await import('node:crypto')).createHash('sha256').update(Buffer.from(registered.signingPublicKey, 'base64')).digest('hex'),
      } : null) };
    });
    vi.stubGlobal('fetch', fetcher);
    const identity = new TrayInboxIdentity('https://api.test/integrations/', 'TEST', async () => token('login-a'), principal);
    expect(await identity.prepare('org-1')).toEqual({ status: 'ready', memberId: 'member-1' });
    const run = vi.fn().mockResolvedValue('done');
    expect(await identity.withIdentity('org-1', run)).toBe('done');
    expect(run).toHaveBeenCalledWith(expect.objectContaining({
      tenantId: 'org-1', memberId: 'member-1', deviceId: 'device-1',
      signingPrivateKey: expect.any(String), encryptionPrivateKey: expect.any(String),
    }), expect.any(AbortSignal));
    expect(fetcher).toHaveBeenCalledTimes(3);
    identity.clear();
    await expect(identity.withIdentity('org-1', run)).rejects.toThrow('inbox_identity_not_ready');
  });

  it('drops an operation result after the window hides', async () => {
    let registered: { signingPublicKey: string; encryptionPublicKey: string } | undefined;
    vi.stubGlobal('fetch', vi.fn().mockImplementation(async (_url, init: RequestInit) => {
      if (init.method === 'POST') {
        registered = JSON.parse(String(init.body));
        return { ok: true, json: async () => envelope({ memberId: 'member-1' }) };
      }
      return { ok: true, json: async () => envelope(registered ? {
        id: 'device-1', tenantId: 'org-1', memberId: 'member-1', status: 'ACTIVE',
        signingKeyFingerprint: (await import('node:crypto')).createHash('sha256').update(Buffer.from(registered.signingPublicKey, 'base64')).digest('hex'),
      } : null) };
    }));
    const identity = new TrayInboxIdentity('https://api.test/integrations/', 'TEST', async () => token('login-a'), principal);
    await identity.prepare('org-1');
    let finish!: (value: string) => void;
    const pending = identity.withIdentity('org-1', async () => new Promise<string>((resolve) => { finish = resolve; }));
    await vi.waitFor(() => expect(finish).toBeTypeOf('function'));
    identity.cancelOperation();
    finish('plaintext');
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
  });

  it('serializes overlapping operations and drops queued work after clear', async () => {
    let registered: { signingPublicKey: string } | undefined;
    vi.stubGlobal('fetch', vi.fn().mockImplementation(async (_url, init: RequestInit) => {
      if (init.method === 'POST') {
        registered = JSON.parse(String(init.body));
        return { ok: true, json: async () => envelope({ memberId: 'member-1' }) };
      }
      return { ok: true, json: async () => envelope(registered ? {
        id: 'device-1', tenantId: 'org-1', memberId: 'member-1', status: 'ACTIVE',
        signingKeyFingerprint: (await import('node:crypto')).createHash('sha256').update(Buffer.from(registered.signingPublicKey, 'base64')).digest('hex'),
      } : null) };
    }));
    let currentToken = token('login-a');
    const identity = new TrayInboxIdentity('https://api.test/integrations/', 'TEST', async () => currentToken, principal);
    await identity.prepare('org-1');
    let finish!: (value: string) => void;
    const first = identity.withIdentity('org-1', () => new Promise<string>((resolve) => { finish = resolve; }));
    const secondRun = vi.fn().mockResolvedValue('second');
    const second = identity.withIdentity('org-1', secondRun);
    await vi.waitFor(() => expect(finish).toBeTypeOf('function'));
    expect(secondRun).not.toHaveBeenCalled();
    currentToken = token('login-b');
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


  it('replaces only after explicit consent and keeps staged keys across a failed request', async () => {
    const oldFingerprint = 'a'.repeat(64);
    let current: { status: string; memberId: string; signingKeyFingerprint: string } = {
      status: 'ACTIVE', memberId: 'member-1', signingKeyFingerprint: oldFingerprint,
    };
    let fail = true;
    const submissions: { expectedSigningFingerprint: string; signingPublicKey: string; encryptionPublicKey: string }[] = [];
    const fetcher = vi.fn().mockImplementation(async (url: URL, init: RequestInit) => {
      if (init.method === 'GET') return { ok: true, json: async () => envelope(current) };
      expect(String(url)).toContain('/v1/inbox/devices/replace');
      const submitted = JSON.parse(String(init.body));
      submissions.push(submitted);
      if (fail) throw new Error('offline');
      current = { status: 'ACTIVE', memberId: 'member-1', signingKeyFingerprint: (await import('node:crypto'))
        .createHash('sha256').update(Buffer.from(submitted.signingPublicKey, 'base64')).digest('hex') };
      return { ok: true, json: async () => envelope(current) };
    });
    vi.stubGlobal('fetch', fetcher);
    const identity = new TrayInboxIdentity('https://api.test/integrations/', 'TEST', async () => token('login-a'), principal);
    expect(() => identity.replace('org-1')).toThrow('inbox_replacement_not_required');
    expect(await identity.prepare('org-1')).toMatchObject({ status: 'replacement_required' });
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(await identity.replace('org-1')).toMatchObject({ status: 'replacement_required' });
    expect(stored.size).toBe(1);
    fail = false;
    expect(await identity.replace('org-1')).toEqual({ status: 'ready', memberId: 'member-1' });
    expect(submissions).toHaveLength(2);
    expect(submissions[0]).toEqual(submissions[1]);
    expect(submissions[0]!.expectedSigningFingerprint).toBe(oldFingerprint);
    expect(JSON.stringify(submissions)).not.toContain('Private');
    expect(stored.size).toBe(1);
    expect(await identity.registeredMemberId('org-1')).toBe('member-1');
  });

  it('reconciles a successful replacement whose response was lost without replacing again', async () => {
    let current = { status: 'REVOKED', memberId: 'member-1', signingKeyFingerprint: 'b'.repeat(64) };
    let posts = 0;
    vi.stubGlobal('fetch', vi.fn().mockImplementation(async (_url, init: RequestInit) => {
      if (init.method === 'GET') return { ok: true, json: async () => envelope(current) };
      posts += 1;
      const submitted = JSON.parse(String(init.body));
      current = { status: 'ACTIVE', memberId: 'member-1', signingKeyFingerprint: (await import('node:crypto'))
        .createHash('sha256').update(Buffer.from(submitted.signingPublicKey, 'base64')).digest('hex') };
      throw new Error('response lost');
    }));
    const identity = new TrayInboxIdentity('https://api.test/integrations/', 'TEST', async () => token('login-a'), principal);
    expect(await identity.prepare('org-1')).toMatchObject({ status: 'replacement_required' });
    expect(await identity.replace('org-1')).toMatchObject({ status: 'replacement_required' });
    expect(await identity.replace('org-1')).toEqual({ status: 'ready', memberId: 'member-1' });
    expect(posts).toBe(1);
    expect(stored.size).toBe(1);
  });

  it('finishes replacement without requesting an Organisation Key', async () => {
    let current = { status: 'REVOKED', memberId: 'member-1', signingKeyFingerprint: 'c'.repeat(64) };
    let posts = 0;
    vi.stubGlobal('fetch', vi.fn().mockImplementation(async (_url, init: RequestInit) => {
      if (init.method === 'GET') return { ok: true, json: async () => envelope(current) };
      posts += 1;
      const submitted = JSON.parse(String(init.body));
      current = { status: 'ACTIVE', memberId: 'member-1', signingKeyFingerprint: (await import('node:crypto'))
        .createHash('sha256').update(Buffer.from(submitted.signingPublicKey, 'base64')).digest('hex') };
      return { ok: true, json: async () => envelope(current) };
    }));
    const identity = new TrayInboxIdentity('https://api.test/integrations/', 'TEST', async () => token('login-a'), principal);
    expect(await identity.prepare('org-1')).toMatchObject({ status: 'replacement_required' });
    expect(await identity.replace('org-1')).toEqual({ status: 'ready', memberId: 'member-1' });
    expect(posts).toBe(1);
  });

  it('allows an unclaimed Organisation Key during device registration', async () => {
    vi.stubGlobal('fetch', vi.fn().mockImplementation(async (_url, init: RequestInit) => ({
      ok: true, json: async () => envelope(init.method === 'GET' ? null : { memberId: 'member-1' }),
    })));
    const identity = new TrayInboxIdentity('https://api.test/integrations/', 'TEST', async () => token('login-a'), principal);
    expect(await identity.prepare('org-1')).toEqual({ status: 'ready', memberId: 'member-1' });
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
    await vi.waitFor(() => expect(fetcher).toHaveBeenCalledTimes(3));
    finish[2]!({ ok: true, json: async () => envelope({ memberId: 'member-1' }) });
    expect(await newRequest).toEqual({ status: 'ready', memberId: 'member-1' });
  });
});
