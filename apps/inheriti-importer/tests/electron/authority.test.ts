import { afterEach, expect, it, vi } from 'vitest';
import { createRequire } from 'node:module';
const { challengeAuthority } = createRequire(import.meta.url)('../../electron/lib/authority.cjs');
const profile = { authority: { endpoint: 'https://witness.test/check' }, expiresAt: Date.now() + 60_000 };
const api = 'https://business.test';
const nonce = '0'.repeat(64);
afterEach(() => vi.unstubAllGlobals());

it('sends only the nonce to the independently installed endpoint without credentials or redirects', async () => {
  const request = vi.fn().mockResolvedValue(new Response(new Uint8Array(64), { headers: { 'content-length': '64' } }));
  vi.stubGlobal('fetch', request);
  expect(await challengeAuthority(profile, api, nonce)).toHaveLength(64);
  expect(request).toHaveBeenCalledWith(new URL(profile.authority.endpoint), expect.objectContaining({
    body: nonce, credentials: 'omit', redirect: 'error', method: 'POST',
  }));
  expect(request.mock.calls[0]![1].headers).toBeUndefined();
});

it('refuses alternate destinations, malformed challenges, missing profiles and truncated signatures', async () => {
  const request = vi.fn().mockResolvedValue(new Response(new Uint8Array(63), { headers: { 'content-length': '64' } }));
  vi.stubGlobal('fetch', request);
  await expect(challengeAuthority(undefined, api, nonce)).rejects.toThrow();
  await expect(challengeAuthority(profile, api, api)).rejects.toThrow();
  await expect(challengeAuthority(profile, profile.authority.endpoint, nonce)).rejects.toThrow();
  expect(request).not.toHaveBeenCalled();
  await expect(challengeAuthority(profile, api, nonce)).rejects.toThrow();
});

it('restricts refresh to the installed grant without requesting the inbox directory', async () => {
  const request = vi.fn().mockResolvedValue(new Response('{}', { headers: { 'content-length': '2' } }));
  vi.stubGlobal('fetch', request);
  const installed = { ...profile, authority: { ...profile.authority, refreshTicket: 'token' } };
  const body = (ticket: string, inbox: boolean) => JSON.stringify([ticket, 1, 'sha256:' + nonce, inbox]);
  await expect(challengeAuthority(installed, api, body('other', false))).rejects.toThrow();
  await expect(challengeAuthority(installed, api, body('token', true))).rejects.toThrow();
  expect(request).not.toHaveBeenCalled();
  expect(await challengeAuthority(installed, api, body('token', false))).toHaveLength(2);
  expect(request).toHaveBeenCalledWith(new URL(profile.authority.endpoint + '/refresh'), expect.objectContaining({
    body: body('token', false), credentials: 'omit', redirect: 'error',
  }));
});
