import {
  constants, createCipheriv, createDecipheriv, createHash, createPublicKey, privateDecrypt, publicEncrypt, randomBytes,
} from 'node:crypto';
import type { KeyObject } from 'node:crypto';
import type { Id } from '../../../shared/domain/models/id.js';
import type { AgentReleaseRequest } from '../../release/domain/models/agent-release-request.js';
import type { CustodyClaim } from '../domain/models/custody-claim.js';
import { CustodyMaterial } from '../domain/models/custody-material.js';
import { SealedCustodianShare } from '../domain/models/sealed-custodian-share.js';
import { CustodyClaimBinding } from './custody-claim-binding.js';

export class NodeCustodianShareEnvelope {
  seal(claim: CustodyClaim, share: CustodyMaterial, wrappingPublicKey: string): SealedCustodianShare {
    claim.requireCustodianShare();
    claim.requireMaterial(share);
    const recipient = createPublicKey(wrappingPublicKey);
    return this.sealBound(share, recipient, this.scope(claim));
  }

  sealForRelease(request: AgentReleaseRequest, shareId: Id, share: CustodyMaterial, publicKey: string): SealedCustodianShare {
    request.toReleasedCustodianShareClaim(shareId, new Date()).requireMaterial(share);
    const destination = createPublicKey(publicKey);
    this.requireDestination(request, destination);
    return this.sealBound(share, destination, this.releaseScope(request, shareId));
  }

  openRelease(request: AgentReleaseRequest, shareId: Id, sealed: SealedCustodianShare, privateKey: KeyObject): CustodyMaterial {
    request.toReleasedCustodianShareClaim(shareId, new Date());
    if (request.toPrimitives().status !== 'COMMITTED') throw new Error('Custodian share release must be committed before opening.');
    this.requireDestination(request, createPublicKey(privateKey));
    return this.openBound(sealed, privateKey, this.releaseScope(request, shareId));
  }

  private sealBound(share: CustodyMaterial, recipient: KeyObject, scope: Buffer): SealedCustodianShare {
    this.requireWrappingKey(recipient);
    const material = share.toBytes();
    const encryptionKey = randomBytes(32);
    try {
      if (material.length > SealedCustodianShare.maxShareBytes) throw new Error('Custodian share exceeds the envelope limit.');
      const iv = randomBytes(12);
      const cipher = createCipheriv('aes-256-gcm', encryptionKey, iv, { authTagLength: 16 });
      cipher.setAAD(scope);
      const ciphertext = Buffer.concat([cipher.update(material), cipher.final(), cipher.getAuthTag()]);
      const wrappedKey = publicEncrypt(this.keyOptions(recipient, scope), encryptionKey);
      return SealedCustodianShare.fromPrimitives({
        version: 1, wrappedKey: wrappedKey.toString('base64url'), iv: iv.toString('base64url'),
        ciphertext: ciphertext.toString('base64url'),
      });
    } finally {
      material.fill(0);
      encryptionKey.fill(0);
    }
  }

  open(claim: CustodyClaim, sealed: SealedCustodianShare, wrappingPrivateKey: KeyObject): CustodyMaterial {
    claim.requireCustodianShare();
    return this.openBound(sealed, wrappingPrivateKey, this.scope(claim));
  }

  private openBound(sealed: SealedCustodianShare, wrappingPrivateKey: KeyObject, scope: Buffer): CustodyMaterial {
    const keySize = this.requireWrappingKey(wrappingPrivateKey);
    const { wrappedKey, iv, ciphertext } = sealed.toPrimitives();
    const wrapped = Buffer.from(wrappedKey, 'base64url');
    if (wrapped.length !== keySize) throw new Error('Invalid custodian share wrapped key.');
    const encryptionKey = privateDecrypt(this.keyOptions(wrappingPrivateKey, scope), wrapped);
    let preliminary: Buffer | undefined;
    let final: Buffer | undefined;
    try {
      const encrypted = Buffer.from(ciphertext, 'base64url');
      const decipher = createDecipheriv('aes-256-gcm', encryptionKey, Buffer.from(iv, 'base64url'), { authTagLength: 16 });
      decipher.setAAD(scope);
      decipher.setAuthTag(encrypted.subarray(-16));
      preliminary = decipher.update(encrypted.subarray(0, -16));
      final = decipher.final();
      // GCM emits plaintext before verification. Only copy it after final() authenticates it.
      const material = Buffer.concat([preliminary, final]);
      try {
        return new CustodyMaterial(material);
      } finally {
        material.fill(0);
      }
    } finally {
      preliminary?.fill(0);
      final?.fill(0);
      encryptionKey.fill(0);
    }
  }

  private scope(claim: CustodyClaim): Buffer {
    return Buffer.from(JSON.stringify(['inheriti.safekey-agent.custodian-share.v1', CustodyClaimBinding.forClaim(claim)]));
  }

  private releaseScope(request: AgentReleaseRequest, shareId: Id): Buffer {
    const { status: _status, ...scope } = request.toPrimitives();
    return Buffer.from(JSON.stringify(['inheriti.safekey-agent.custodian-share-release.v1', scope, shareId.value]));
  }

  private requireDestination(request: AgentReleaseRequest, key: KeyObject): void {
    const fingerprint = createHash('sha256').update(key.export({ format: 'der', type: 'spki' })).digest('hex');
    if (fingerprint !== request.toPrimitives().destinationFingerprint) throw new Error('Invalid custodian share release destination.');
  }

  private keyOptions(key: KeyObject, scope: Buffer) {
    return {
      key, padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha256', oaepLabel: createHash('sha256').update(scope).digest(),
    };
  }

  private requireWrappingKey(key: KeyObject): number {
    const bits = key.asymmetricKeyDetails?.modulusLength ?? 0;
    if (key.asymmetricKeyType !== 'rsa' || bits < 2048 || bits > 4096) {
      throw new Error('An RSA custodian share wrapping key between 2048 and 4096 bits is required.');
    }
    return Math.ceil(bits / 8);
  }
}
