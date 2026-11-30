import { constants, createHash, createPublicKey, privateDecrypt, publicEncrypt } from 'node:crypto';
import type { KeyObject } from 'node:crypto';
import type { CustodyMaterial } from '../../custody/domain/models/custody-material.js';
import { SealedOrganizationKey } from '../../custody/domain/models/sealed-organization-key.js';
import type { AgentReleaseRequest } from '../domain/models/agent-release-request.js';
import type { OrganizationKeyReleaseSealer } from '../domain/services/organization-key-release-sealer.js';

export class NodeOrganizationKeyReleaseEnvelope implements OrganizationKeyReleaseSealer {
  seal(request: AgentReleaseRequest, material: CustodyMaterial, destinationPublicKey: string): SealedOrganizationKey {
    request.toOrganizationKeyCustodyClaim(new Date()).verifyOrganizationKey(material);
    const destination = createPublicKey(destinationPublicKey);
    const options = this.options(request, destination);
    const hex = material.toBytes();
    const key = Buffer.alloc(32);
    try {
      for (let i = 0; i < key.length; i++) {
        key[i] = 16 * this.hexDigit(hex[2 * i]!) + this.hexDigit(hex[2 * i + 1]!);
      }
      return new SealedOrganizationKey(publicEncrypt(options, key));
    } finally {
      hex.fill(0);
      key.fill(0);
    }
  }

  open(request: AgentReleaseRequest, material: SealedOrganizationKey, destinationPrivateKey: KeyObject): Uint8Array {
    request.requireCommittedOrganizationKey(new Date());
    const options = this.options(request, destinationPrivateKey);
    const decoded = privateDecrypt(options, material.toBytes());
    if (decoded.length === 32) return decoded;
    decoded.fill(0);
    throw new Error('Invalid Organisation Key release.');
  }

  private options(request: AgentReleaseRequest, key: KeyObject) {
    const destination = key.type === 'public' ? key : createPublicKey(key);
    const bits = destination.asymmetricKeyDetails?.modulusLength ?? 0;
    if (destination.asymmetricKeyType !== 'rsa' || bits < 2048 || bits > 4096) {
      throw new Error('Invalid Organisation Key release destination.');
    }
    const scope = request.toPrimitives();
    const fingerprint = createHash('sha256').update(destination.export({ type: 'spki', format: 'der' })).digest('hex');
    if (fingerprint !== scope.destinationFingerprint) throw new Error('Invalid Organisation Key release destination.');

    const label = JSON.stringify([
      'inheriti.safekey-agent.organisation-key-release.v1',
      scope.id, scope.tenantId, scope.memberId, scope.installationId, scope.installationRevision,
      scope.grantId, scope.grantRevision, scope.connectionId, scope.connectionRevision, scope.jobId,
      scope.planId, scope.revealId, scope.materialVersion, scope.materialId, scope.destinationFingerprint,
      scope.nonce, scope.expiresAt,
    ]);
    return { key, padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha256', oaepLabel: createHash('sha256').update(label).digest() };
  }

  private hexDigit(byte: number): number {
    return byte <= 57 ? byte - 48 : byte - 87;
  }
}
