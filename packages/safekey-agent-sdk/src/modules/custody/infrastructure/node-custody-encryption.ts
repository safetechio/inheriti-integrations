import { CustodyClaimBinding } from './custody-claim-binding.js';
import type { CustodyClaim } from '../domain/models/custody-claim.js';
import { CustodyMaterial } from '../domain/models/custody-material.js';
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import type { CustodyEncryption } from '../domain/services/custody-encryption.js';
import { StoredCustodyClaim } from '../domain/models/stored-custody-claim.js';

export interface CustodyKeyProvider {
  current(): Promise<{ version: string; key: Uint8Array }>;
  byVersion(version: string): Promise<Uint8Array | undefined>;
}

export class NodeCustodyEncryption implements CustodyEncryption {
  constructor(private readonly keys: CustodyKeyProvider) {}

  async seal(claim: CustodyClaim, material: CustodyMaterial): Promise<StoredCustodyClaim> {
    const { version, key } = await this.keys.current();
    if (!version || key.length !== 32) throw new Error('Invalid current custody key');
    const nonce = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', key, nonce, { authTagLength: 16 });
    cipher.setAAD(this.associatedData(claim, version));
    const bytes = material.toBytes();
    try {
      const ciphertext = Buffer.concat([cipher.update(bytes), cipher.final()]);
      return new StoredCustodyClaim(version, nonce, ciphertext, cipher.getAuthTag(), 'pending');
    } finally {
      bytes.fill(0);
    }
  }

  async open(claim: CustodyClaim, record: StoredCustodyClaim): Promise<CustodyMaterial> {
    const key = await this.keys.byVersion(record.keyVersion);
    if (key?.length !== 32 || record.nonce.length !== 12 || record.tag.length !== 16) {
      throw new Error('Invalid custody key or encrypted record');
    }
    const decipher = createDecipheriv('aes-256-gcm', key, record.nonce, { authTagLength: 16 });
    decipher.setAAD(this.associatedData(claim, record.keyVersion));
    decipher.setAuthTag(record.tag);
    const material = decipher.update(record.ciphertext);
    try {
      decipher.final();
      return new CustodyMaterial(material);
    } catch {
      throw new Error('Custody record authentication failed');
    } finally {
      material.fill(0);
    }
  }

  private associatedData(claim: CustodyClaim, version: string): Buffer {
    return Buffer.from(JSON.stringify([Buffer.from(CustodyClaimBinding.forClaim(claim)).toString('base64url'), version]));
  }
}
