import { createPublicKey, verify } from 'node:crypto';
import { expect, it, vi } from 'vitest';
import { connectSetupTerminal, type TerminalExchange } from '../src/commands/automation-terminal.js';

function exchange() {
  const attempt = { id: 'test-attempt', comparison: '45FA72DE', expiresAt: Date.now() + 120000 };
  const transport = {
    start: vi.fn(async (_locator: string, _publicKey: string) => attempt),
    connect: vi.fn<TerminalExchange['connect']>(async () => undefined),
    consume: vi.fn<TerminalExchange['consume']>(async () => true),
    consumed: vi.fn<TerminalExchange['consumed']>(async () => false),
    cancel: vi.fn<TerminalExchange['cancel']>(async () => undefined),
  };
  return { attempt, transport };
}

it('uses a fresh in-memory key and signs the exact approved request', async () => {
  const { transport, attempt } = exchange();
  const code = 'abcd-3a37e640';
  const cli = await connectSetupTerminal(code.toUpperCase(), transport);
  const x = transport.start.mock.calls[0]![1];
  const key = createPublicKey({ format: 'jwk', key: { kty: 'OKP', crv: 'Ed25519', x } });
  expect(cli.comparison).toBe(attempt.comparison);
  transport.consume.mockResolvedValueOnce(false);
  expect(await cli.check()).toBe(false);
  expect(() => cli.request('setup', '{}')).toThrow();
  const checking = cli.check();
  await expect(cli.check()).rejects.toThrow();
  expect(await checking).toBe(true);
  const request = cli.request('setup', '{}');
  const bytes = Buffer.from(JSON.stringify(['business-terminal-v1', code, attempt.id, 2, 'request:setup', '{}']));
  expect(verify(null, bytes, key, Buffer.from(request.signature, 'base64url'))).toBe(true);
  await cli.cancel();
  expect(() => cli.request('setup', '{}')).toThrow();
  await connectSetupTerminal(code, transport);
  expect(transport.start.mock.calls[1]![1]).not.toBe(x);
});

it('refuses invalid codes and expired challenges before connecting', async () => {
  const { transport, attempt } = exchange();
  await expect(connectSetupTerminal('invalid', transport)).rejects.toThrow();
  expect(transport.start).not.toHaveBeenCalled();
  attempt.expiresAt = Date.now() - 1;
  await expect(connectSetupTerminal('abcd-3a37e640', transport)).rejects.toThrow();
  expect(transport.connect).not.toHaveBeenCalled();
});

it('releases a terminal when the connection acknowledgement is lost', async () => {
  const { transport, attempt } = exchange();
  const code = 'abcd-3a37e640';
  transport.connect.mockRejectedValueOnce(new Error('Lost response'));
  transport.cancel.mockRejectedValueOnce(new Error('Already connected'));
  await expect(connectSetupTerminal(code, transport)).rejects.toThrow('Lost response');
  const x = transport.start.mock.calls[0]![1];
  const key = createPublicKey({ format: 'jwk', key: { kty: 'OKP', crv: 'Ed25519', x } });
  const bytes = Buffer.from(JSON.stringify(['business-terminal-v1', code, attempt.id, 1, 'cancel', '']));
  expect(verify(null, bytes, key, Buffer.from(transport.cancel.mock.calls[1]![0].signature, 'base64url'))).toBe(true);
});
