import { InstallationPublicKeys } from '../domain/models/installation-public-keys.js';
import { NodeCustodianShareEnvelope } from '../../custody/infrastructure/node-custodian-share-envelope.js';
import type { CustodianShareClaimRecipient } from '../../custody/domain/services/custodian-share-claim-recipient.js';
import type { SealedCustodianShare } from '../../custody/domain/models/sealed-custodian-share.js';
import { CustodyClaimBinding } from '../../custody/infrastructure/custody-claim-binding.js';
import type { CustodyClaim } from '../../custody/domain/models/custody-claim.js';
import { CustodyMaterial } from '../../custody/domain/models/custody-material.js';
import type { SealedOrganizationKey } from '../../custody/domain/models/sealed-organization-key.js';
import type { OrganizationKeyClaimRecipient } from '../../custody/domain/services/organization-key-claim-recipient.js';
import { InstallationStatusProof, type AgentInstallation } from '../domain/models/agent-installation.js';
import type { InstallationStatusSigner } from '../domain/services/installation-status-signer.js';
import { constants, createHash, createPublicKey, privateDecrypt, sign } from 'node:crypto';
import type { KeyObject } from 'node:crypto';

import type { InstallationIdentity } from '../domain/services/installation-identity.js';

export class NodeInstallationIdentity implements InstallationIdentity, InstallationStatusSigner, OrganizationKeyClaimRecipient, CustodianShareClaimRecipient {
  readonly #custodianShares = new NodeCustodianShareEnvelope();
  readonly #signingKey: KeyObject;
  readonly #wrappingKey: KeyObject;

  constructor(signingKey: KeyObject, wrappingKey: KeyObject) {
    if (signingKey.type !== 'private' || signingKey.asymmetricKeyType !== 'ed25519') {
      throw new Error('An Ed25519 installation signing key is required.');
    }
    if (
      wrappingKey.type !== 'private' ||
      wrappingKey.asymmetricKeyType !== 'rsa' ||
      (wrappingKey.asymmetricKeyDetails?.modulusLength ?? 0) < 2048 ||
      (wrappingKey.asymmetricKeyDetails?.modulusLength ?? 0) > 4096
    ) {
      throw new Error('An RSA installation wrapping key of at least 2048 bits is required.');
    }

    this.#signingKey = signingKey;
    this.#wrappingKey = wrappingKey;
  }

  get publicKeys(): InstallationPublicKeys {
    return new InstallationPublicKeys(
      createPublicKey(this.#signingKey).export({ type: 'spki', format: 'pem' }).toString(),
      createPublicKey(this.#wrappingKey).export({ type: 'spki', format: 'pem' }).toString(),
    );
  }

  get fingerprints() {
    return { signing: this.fingerprint(this.#signingKey), wrapping: this.fingerprint(this.#wrappingKey) };
  }

  private fingerprint(key: KeyObject): string {
    return createHash('sha256').update(createPublicKey(key).export({ type: 'spki', format: 'der' })).digest('hex');
  }

  async openOrganizationKey(sealed: SealedOrganizationKey, claim: CustodyClaim): Promise<CustodyMaterial> {
    const oaepLabel = createHash('sha256').update('inheriti.safekey-agent.organisation-key.v1').update(CustodyClaimBinding.forClaim(claim)).digest();
    const material = privateDecrypt({
      key: this.#wrappingKey, padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha256', oaepLabel,
    }, sealed.toBytes());
    try {
      return new CustodyMaterial(material);
    } finally {
      material.fill(0);
    }
  }

  async openCustodianShare(sealed: SealedCustodianShare, claim: CustodyClaim): Promise<CustodyMaterial> {
    return this.#custodianShares.open(claim, sealed, this.#wrappingKey);
  }

  async proveInstallationStatus(installation: AgentInstallation, time: Date) {
    const observedAt = time.toISOString();
    const transcript = Buffer.from(JSON.stringify([
      'inheriti.safekey-agent.installation-status.v1',
      installation.tenantId.value,
      installation.memberId.value,
      installation.installationId.value,
      installation.revision,
      observedAt,
    ]));
    return new InstallationStatusProof(time, sign(null, transcript, this.#signingKey).toString('base64url'));
  }

  async signChallenge(bytes: Uint8Array): Promise<Uint8Array> {
    return sign(null, bytes, this.#signingKey);
  }

  async proveWrappingChallenge(ciphertext: Uint8Array, transcript: Uint8Array): Promise<Uint8Array> {
    const plaintext = privateDecrypt({
      key: this.#wrappingKey,
      padding: constants.RSA_PKCS1_OAEP_PADDING,
      oaepHash: 'sha256',
      oaepLabel: createHash('sha256').update(transcript).digest(),
    }, ciphertext);
    try {
      if (plaintext.length !== 32) throw new Error('Invalid installation wrapping challenge.');
      return createHash('sha256').update(transcript).update(plaintext).digest();
    } finally {
      plaintext.fill(0);
    }
  }
}
