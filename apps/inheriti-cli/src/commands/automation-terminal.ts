import { generateKeyPairSync, sign } from 'node:crypto';

type Attempt = { id: string; comparison: string; expiresAt: number };
type Proof = { locator: string; id: string; signature: string };

export interface TerminalExchange {
  start(locator: string, publicKey: string): Promise<Attempt>;
  connect(proof: Proof): Promise<void>;
  consume(proof: Proof): Promise<boolean>;
  consumed(proof: Proof): Promise<boolean>;
  cancel(proof: Proof): Promise<void>;
}

export async function connectSetupTerminal(locator: string, exchange: TerminalExchange) {
  if (!/^[a-f0-9]{4}-[a-f0-9]{8}$/i.test(locator)) throw new Error('Invalid setup code.');
  const code = locator.toLowerCase();
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  const attempt = await exchange.start(code, publicKey.export({ format: 'jwk' }).x!);
  if (typeof attempt.id !== 'string' || !attempt.id || attempt.id.length > 64 || typeof attempt.comparison !== 'string' ||
      !/^[A-F0-9]{8}$/.test(attempt.comparison) || !Number.isSafeInteger(attempt.expiresAt) || attempt.expiresAt <= Date.now())
    throw new Error('Terminal request unavailable. Copy the current setup command from the widget.');
  let sequence = 0;
  let active = false;
  let checking = false;
  let closed = false;
  let pending = Promise.resolve();
  const proof = (action: string, payload = '', counter = sequence) => {
    if (closed) throw new Error('Terminal request closed.');
    const bytes = Buffer.from(JSON.stringify(['business-terminal-v1', code, attempt.id, counter, action, payload]));
    return { locator: code, id: attempt.id, signature: sign(null, bytes, privateKey).toString('base64url') };
  };
  const cancel = async () => {
    if (closed) return;
    const signed = proof('cancel');
    // A denied request leaves the server one step behind. A lost handshake can leave it one step ahead.
    const alternate = proof('cancel', '', active ? sequence - 1 : sequence + 1);
    closed = true;
    await exchange.cancel(signed).catch(() => exchange.cancel(alternate));
  };
  try {
    await exchange.connect(proof('connect'));
  } catch (error) {
    await cancel().catch(() => undefined);
    throw error;
  }
  sequence++;
  return {
    comparison: attempt.comparison,
    expiresAt: attempt.expiresAt,
    async check() {
      if (checking || active || attempt.expiresAt <= Date.now()) throw new Error('Terminal request no longer pending.');
      checking = true;
      try {
        const accepted = await exchange.consume(proof('consume')).catch(async error => {
          if (closed || !(await exchange.consumed(proof('consumed', '', sequence + 1)))) throw error;
          return true;
        });
        if (accepted !== true || closed) return false;
        sequence++;
        active = true;
        return true;
      } finally {
        checking = false;
      }
    },
    request<T>(operation: string, payload: string, send: (proof: Proof) => Promise<T>): Promise<T> {
      if (!active) return Promise.reject(new Error('Approve this terminal in SafeKey Mobile first.'));
      // The server consumes counters in order. A lost response leaves the counter uncertain until a fresh setup.
      const result = pending.then(() => {
        const signed = proof('request:' + operation, payload);
        sequence++;
        return send(signed);
      });
      pending = result.then(() => undefined, async () => { await cancel().catch(() => undefined); });
      return result;
    },
    cancel,
  };
}
