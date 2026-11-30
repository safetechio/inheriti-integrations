import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import {
  constants, createCipheriv, createDecipheriv, createHash, generateKeyPairSync,
  privateDecrypt, publicEncrypt, randomBytes,
} from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { KeyObject } from 'node:crypto';
import {
  ConfirmCustodyClaim, CustodyClaim, CustodyMaterial, Id, NodeCustodyEncryption, StoreCustodyClaim,
  type CustodyClaimPrimitives, type CustodyKeyProvider,
} from '../src/index.js';
import { SqliteCustodyStore } from '../src/modules/custody/infrastructure/sqlite-custody-store.js';

type DirectEnvelope = {
  installationId: string;
  recipientFingerprint: string;
  wrappedContentKey: string;
  nonce: string;
  ciphertext: string;
  tag: string;
};

const identity: CustodyClaimPrimitives = {
  organizationId: Id.generate(), memberId: Id.generate(), installationId: Id.generate(),
  installationRevision: 1, requestId: Id.generate(), materialKind: 'share', materialId: Id.generate(),
};

const keys: CustodyKeyProvider = {
  current: async () => ({ version: 'test-v1', key: Buffer.alloc(32, 7) }),
  byVersion: async version => version === 'test-v1' ? Buffer.alloc(32, 7) : undefined,
};

const fingerprint = (publicKey: KeyObject): string =>
  createHash('sha256').update(publicKey.export({ type: 'spki', format: 'der' })).digest('hex');

function encryptForInstallation(material: Uint8Array, installationId: string, publicKey: KeyObject): DirectEnvelope {
  const recipientFingerprint = fingerprint(publicKey);
  const contentKey = randomBytes(32);
  const nonce = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', contentKey, nonce);
  cipher.setAAD(Buffer.from(JSON.stringify([installationId, recipientFingerprint])));
  const ciphertext = Buffer.concat([cipher.update(material), cipher.final()]);
  const wrappedContentKey = publicEncrypt({
    key: publicKey, padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha256',
    oaepLabel: createHash('sha256').update(installationId).digest(),
  }, contentKey);
  contentKey.fill(0);
  return {
    installationId, recipientFingerprint, wrappedContentKey: wrappedContentKey.toString('base64url'),
    nonce: nonce.toString('base64url'), ciphertext: ciphertext.toString('base64url'), tag: cipher.getAuthTag().toString('base64url'),
  };
}

function readJson(request: IncomingMessage): Promise<DirectEnvelope> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    request.on('data', chunk => chunks.push(Buffer.from(chunk)));
    request.on('end', () => {
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')) as DirectEnvelope); } catch (error) { reject(error); }
    });
    request.on('error', reject);
  });
}

function writeResponse(reply: ServerResponse, status: number, body: object): void {
  const encoded = JSON.stringify(body);
  reply.writeHead(status, { 'content-type': 'application/json', 'content-length': Buffer.byteLength(encoded) });
  reply.end(encoded);
}

describe('direct custody transport contract', () => {
  const resources: Array<() => void> = [];

  afterEach(() => { for (const close of resources.splice(0)) close(); });

  it('delivers only to the intended installation over loopback and confirms durable readback', async () => {
    const installation = generateKeyPairSync('rsa', { modulusLength: 2048 });
    const wrongInstallation = generateKeyPairSync('rsa', { modulusLength: 2048 });
    const acceptedClaim = CustodyClaim.from(identity);
    const material = Buffer.from('synthetic customer-hosted custody material');
    const dir = mkdtempSync(join(tmpdir(), 'safekey-transport-'));
    const databasePath = join(dir, 'custody.sqlite');
    const store = new SqliteCustodyStore(databasePath);
    const claim = new StoreCustodyClaim(store, new NodeCustodyEncryption(keys));
    const confirmationClient = { confirm: vi.fn(async () => undefined) };
    const confirm = new ConfirmCustodyClaim(store, claim, confirmationClient);
    const expectedRecipient = fingerprint(installation.publicKey);
    let accepted = 0;

    const server = createServer(async (request, reply) => {
      if (request.method !== 'POST' || request.url !== '/direct-custody') {
        writeResponse(reply, 404, { error: 'not-found' }); return;
      }
      try {
        const envelope = await readJson(request);
        if (envelope.installationId !== identity.installationId || envelope.recipientFingerprint !== expectedRecipient) {
          writeResponse(reply, 403, { error: 'recipient-denied' }); return;
        }
        const wrappedContentKey = privateDecrypt({
          key: installation.privateKey, padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha256',
          oaepLabel: createHash('sha256').update(envelope.installationId).digest(),
        }, Buffer.from(envelope.wrappedContentKey, 'base64url'));
        const decipher = createDecipheriv('aes-256-gcm', wrappedContentKey, Buffer.from(envelope.nonce, 'base64url'));
        decipher.setAAD(Buffer.from(JSON.stringify([envelope.installationId, envelope.recipientFingerprint])));
        decipher.setAuthTag(Buffer.from(envelope.tag, 'base64url'));
        const plaintext = Buffer.concat([decipher.update(Buffer.from(envelope.ciphertext, 'base64url')), decipher.final()]);
        const offered = new CustodyMaterial(plaintext);
        try { await claim.execute(acceptedClaim, offered); } finally { offered.clear(); }
        plaintext.fill(0); wrappedContentKey.fill(0); accepted += 1;
        writeResponse(reply, 200, { confirmation: 'pending' });
      } catch { writeResponse(reply, 400, { error: 'invalid-direct-custody' }); }
    });
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    resources.push(() => server.close()); resources.push(() => store.close());
    resources.push(() => rmSync(dir, { recursive: true, force: true }));
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('Loopback receiver did not expose a port');
    const endpoint = `http://127.0.0.1:${address.port}/direct-custody`;
    const wrongResponse = await fetch(endpoint, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify(encryptForInstallation(material, identity.installationId, wrongInstallation.publicKey)),
    });
    expect(wrongResponse.status).toBe(403);
    expect(await wrongResponse.text()).not.toContain(material.toString());
    expect(await store.read(acceptedClaim)).toBeUndefined();

    const acceptedResponse = await fetch(endpoint, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify(encryptForInstallation(material, identity.installationId, installation.publicKey)),
    });
    expect(acceptedResponse.status).toBe(200);
    expect(await acceptedResponse.json()).toEqual({ confirmation: 'pending' });
    expect(accepted).toBe(1);

    const record = await store.read(acceptedClaim);
    expect(record?.confirmation).toBe('pending');
    expect(readFileSync(databasePath).includes(material)).toBe(false);
    await expect(claim.execute(acceptedClaim)).resolves.toEqual({ confirmation: 'pending' });

    await confirm.execute(acceptedClaim);
    expect(confirmationClient.confirm).toHaveBeenCalledOnce();
    expect((await store.read(acceptedClaim))?.confirmation).toBe('confirmed');
    await expect(confirm.execute(acceptedClaim)).resolves.toBeUndefined();
    expect(confirmationClient.confirm).toHaveBeenCalledOnce();
  });
});
