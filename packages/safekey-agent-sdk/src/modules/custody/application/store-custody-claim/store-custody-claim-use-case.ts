import type { CustodyAcceptance } from '../../domain/services/custody-acceptance.js';
import type { CustodyEncryption } from '../../domain/services/custody-encryption.js';
import type { CustodyStore } from '../../domain/repositories/custody-store.js';
import type { StoredCustodyClaim } from '../../domain/models/stored-custody-claim.js';
import type { CustodyClaim } from '../../domain/models/custody-claim.js';
import type { CustodyMaterial } from '../../domain/models/custody-material.js';

export class StoreCustodyClaim implements CustodyAcceptance {
  constructor(
    private readonly store: CustodyStore,
    private readonly encryption: CustodyEncryption,
    private readonly confirmationContext?: string,
  ) {}

  async execute(claim: CustodyClaim, material?: CustodyMaterial): Promise<{ confirmation: StoredCustodyClaim['confirmation'] }> {
    if (material) claim.requireMaterial(material);

    const offeredMaterial = material?.copy();
    try {
      const acceptance = await this.findOrAccept(claim, offeredMaterial);
      await this.verifyAcceptance(claim, acceptance, offeredMaterial);
      return { confirmation: acceptance.confirmation };
    } finally {
      offeredMaterial?.clear();
    }
  }

  private async verifyAcceptance(
    claim: CustodyClaim, acceptance: StoredCustodyClaim, offeredMaterial?: CustodyMaterial,
  ): Promise<void> {
    const acceptedMaterial = await this.encryption.open(claim, acceptance);
    try {
      claim.verifyStoredMaterial(acceptedMaterial, offeredMaterial);
    } finally {
      acceptedMaterial.clear();
    }
  }

  private async findOrAccept(claim: CustodyClaim, material?: CustodyMaterial): Promise<StoredCustodyClaim> {
    const acceptance = await this.store.read(claim);
    if (acceptance) return acceptance;
    if (!material) throw new Error('Custody claim has no durable record');

    const record = await this.encryption.seal(claim, material);
    if (this.confirmationContext === undefined) await this.store.insertIfAbsent(claim, record);
    else await this.store.insertIfAbsent(claim, record, this.confirmationContext);
    const accepted = await this.store.read(claim);
    if (!accepted) throw new Error('Custody claim has no durable record');
    return accepted;
  }
}
