import { generateKeyPairSync, randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
  AcceptCustodianShareClaimUseCase, ConfirmCustodyClaim, CustodyClaim, CustodyMaterial,
  Id, NodeCustodianShareEnvelope, NodeCustodyEncryption, NodeInstallationIdentity, SealedCustodianShare, StoreCustodyClaim,
} from '../src/index.js';
import type { CustodyClaimPrimitives, CustodyStore } from '../src/index.js';
import { SqliteCustodyStore } from '../src/modules/custody/infrastructure/sqlite-custody-store.js';

const signing = generateKeyPairSync('ed25519').privateKey;
const wrapping = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey;
const installation = new NodeInstallationIdentity(signing, wrapping);
const producer = new NodeCustodianShareEnvelope();
const scope: CustodyClaimPrimitives = {
  organizationId: Id.generate(), memberId: Id.generate(), installationId: Id.generate(),
  installationRevision: 1, requestId: Id.generate(), materialKind: 'share', materialId: Id.generate(),
};
const claim = CustodyClaim.from(scope);
const share = new CustodyMaterial(Buffer.alloc(4096, 0x5a));
const seal = () => producer.seal(claim, share, installation.publicKeys.wrappingPublicKey);

describe('custodian share claim', () => {
  it('reads the durable encrypted share before confirming and skips confirmation on retry', async () => {
    const key = randomBytes(32);
    const encryption = new NodeCustodyEncryption({
      current: async () => ({ version: 'test-v1', key }),
      byVersion: async () => key,
    });
    const directory = mkdtempSync(join(tmpdir(), 'safekey-first-share-'));
    const store = new SqliteCustodyStore(join(directory, 'custody.sqlite'));
    try {
      const custody = new StoreCustodyClaim(store, encryption);
      const client = { confirm: vi.fn(async (confirmedClaim: CustodyClaim) => {
        const record = await store.read(confirmedClaim);
        expect(record?.confirmation).toBe('pending');
        expect(record!.ciphertext).not.toEqual(share.toBytes());
        const storedShare = await encryption.open(confirmedClaim, record!);
        try {
          expect(storedShare.equals(share)).toBe(true);
        } finally {
          storedShare.clear();
        }
      }) };
      const accept = new AcceptCustodianShareClaimUseCase(installation, custody, new ConfirmCustodyClaim(store, custody, client));
      const envelope = SealedCustodianShare.fromPrimitives(JSON.parse(JSON.stringify(seal().toPrimitives())));
      await accept.execute(claim, envelope);
      await accept.execute(claim, envelope);

      expect(client.confirm).toHaveBeenCalledExactlyOnceWith(claim);
      expect((await store.read(claim))?.confirmation).toBe('confirmed');
    } finally {
      store.close();
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it('rejects a moved claim, rotated installation key and authenticated ciphertext tampering before storage', async () => {
    const custody = { execute: vi.fn() };
    const confirm = { execute: vi.fn() };
    const accept = new AcceptCustodianShareClaimUseCase(installation, custody, confirm);
    const sealed = seal();

    for (const changed of [{ requestId: Id.generate() }, { materialId: Id.generate() }, { installationRevision: 2 }]) {
      await expect(accept.execute(CustodyClaim.from({ ...scope, ...changed }), sealed)).rejects.toThrow();
    }

    const rotated = new NodeInstallationIdentity(signing, generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey);
    await expect(new AcceptCustodianShareClaimUseCase(rotated, custody, confirm).execute(claim, sealed)).rejects.toThrow();

    const envelope = sealed.toPrimitives();
    const ciphertext = Buffer.from(envelope.ciphertext, 'base64url');
    ciphertext[0] = ciphertext[0]! ^ 1;
    await expect(accept.execute(claim, SealedCustodianShare.fromPrimitives({
      ...envelope, ciphertext: ciphertext.toString('base64url'),
    }))).rejects.toThrow();

    expect(custody.execute).not.toHaveBeenCalled();
    expect(confirm.execute).not.toHaveBeenCalled();
  });

  it('rejects malformed envelopes and does not confirm an unreadable record', async () => {
    const sealed = seal();
    const envelope = sealed.toPrimitives();
    expect(() => SealedCustodianShare.fromPrimitives({ ...envelope, version: 2 })).toThrow();
    expect(() => SealedCustodianShare.fromPrimitives({ ...envelope, wrappedKey: envelope.wrappedKey + '=' })).toThrow();
    const unreadable: CustodyStore = { read: async () => undefined, insertIfAbsent: vi.fn(), confirm: vi.fn() };
    const custody = new StoreCustodyClaim(unreadable, new NodeCustodyEncryption({
      current: async () => ({ version: 'test-v1', key: randomBytes(32) }),
      byVersion: async () => undefined,
    }));
    const client = { confirm: vi.fn() };
    const accept = new AcceptCustodianShareClaimUseCase(installation, custody, new ConfirmCustodyClaim(unreadable, custody, client));

    await expect(accept.execute(claim, sealed)).rejects.toThrow('no durable record');
    expect(unreadable.insertIfAbsent).toHaveBeenCalledOnce();
    expect(client.confirm).not.toHaveBeenCalled();
    expect(unreadable.confirm).not.toHaveBeenCalled();
  });
});
