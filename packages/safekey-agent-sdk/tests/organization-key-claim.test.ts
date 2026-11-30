import { createHash, generateKeyPairSync } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  AcceptOrganizationKeyClaimCommand, AcceptOrganizationKeyClaimCommandHandler, AcceptOrganizationKeyClaimUseCase,
  NodeCustodyEncryption, NodeInstallationIdentity, StoreCustodyClaim,
  type CustodyClaimPrimitives, type CustodyStore, type StoredCustodyClaim,
} from '../src/index.js';

const material = new TextEncoder().encode('567890abcdef1234'.repeat(4));
const key = Buffer.alloc(32, 7);
const claim: CustodyClaimPrimitives = {
  organizationId: '805c1dbc-86e5-4cb0-9891-154fcfac7de8',
  memberId: '48d0dd2e-cac4-4b61-88b3-5d4b65a12de4',
  installationId: '06453113-73df-43d7-a1ee-e8b5fcb6eddf',
  installationRevision: 2,
  requestId: '4c56f8d4-8a73-4cd8-b2c2-f6d5bf9e6c97',
  materialId: 'b3fd97b7-68d1-47af-8037-87dc0809d55a',
  materialKind: 'organization-key',
};

async function sealKey(publicKey: ReturnType<typeof generateKeyPairSync>['publicKey'], value: Uint8Array = material) {
  const imported = await crypto.subtle.importKey(
    'spki', new Uint8Array(publicKey.export({ type: 'spki', format: 'der' })),
    { name: 'RSA-OAEP', hash: 'SHA-256' }, false, ['encrypt'],
  );
  const binding = JSON.stringify([
    'inheriti.custody.v1', claim.organizationId, claim.memberId, claim.installationId,
    claim.requestId, claim.materialId, claim.installationRevision, claim.materialKind,
  ]);
  const label = createHash('sha256').update('inheriti.safekey-agent.organisation-key.v1').update(binding).digest();
  return new Uint8Array(await crypto.subtle.encrypt({ name: 'RSA-OAEP', label: new Uint8Array(label) }, imported, new Uint8Array(value)));
}

describe('AcceptOrganizationKeyClaim', () => {
  const signing = generateKeyPairSync('ed25519');
  const wrapping = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const identity = new NodeInstallationIdentity(signing.privateKey, wrapping.privateKey);

  function setup() {
    const records = new Map<string, StoredCustodyClaim>();
    const store: CustodyStore = {
      read: async claim => records.get(claim.identity.requestId),
      insertIfAbsent: async (claim, record) => {
        const id = claim.identity.requestId;
        if (!records.has(id)) records.set(id, record);
      },
      confirm: async () => {},
    };
    const encryption = new NodeCustodyEncryption({
      current: async () => ({ version: 'test-v1', key }),
      byVersion: async () => key,
    });
    const workflow = new StoreCustodyClaim(store, encryption);
    return { handler: new AcceptOrganizationKeyClaimCommandHandler(new AcceptOrganizationKeyClaimUseCase(identity, workflow)), records };
  }

  it('accepts WebCrypto Organisation Key delivery for the exact request and durably stores only ciphertext', async () => {
    const { handler, records } = setup();
    const sealedOrganizationKey = await sealKey(wrapping.publicKey);
    await expect(handler.handle(new AcceptOrganizationKeyClaimCommand(claim, sealedOrganizationKey))).resolves.toBeUndefined();
    const [record] = records.values();
    expect(records.size).toBe(1);
    expect(Buffer.from(record!.ciphertext)).not.toEqual(Buffer.from(material));
  });

  it('rejects another installation revision, recipient and invalid key before writing anything', async () => {
    const { handler, records } = setup();
    const sealedOrganizationKey = await sealKey(wrapping.publicKey);
    await expect(handler.handle(new AcceptOrganizationKeyClaimCommand({ ...claim, installationRevision: 3 }, sealedOrganizationKey))).rejects.toThrow();
    const wrongRecipient = await sealKey(generateKeyPairSync('rsa', { modulusLength: 2048 }).publicKey);
    await expect(handler.handle(new AcceptOrganizationKeyClaimCommand(claim, wrongRecipient))).rejects.toThrow();
    const invalid = await sealKey(wrapping.publicKey, new Uint8Array(64));
    await expect(handler.handle(new AcceptOrganizationKeyClaimCommand(claim, invalid))).rejects.toThrow('Invalid Organisation Key');
    expect(records.size).toBe(0);
  });
});
