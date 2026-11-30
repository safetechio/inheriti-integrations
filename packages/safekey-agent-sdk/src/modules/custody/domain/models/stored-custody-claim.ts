export type CustodyConfirmation = 'pending' | 'confirmed';

export class StoredCustodyClaim {
  constructor(
    readonly keyVersion: string,
    readonly nonce: Uint8Array,
    readonly ciphertext: Uint8Array,
    readonly tag: Uint8Array,
    readonly confirmation: CustodyConfirmation,
  ) {
    if (confirmation !== 'pending' && confirmation !== 'confirmed') {
      throw new Error('Invalid custody confirmation');
    }
  }

  get isConfirmed(): boolean {
    return this.confirmation === 'confirmed';
  }
}
