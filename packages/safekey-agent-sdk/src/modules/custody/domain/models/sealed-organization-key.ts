export class SealedOrganizationKey {
  readonly #sealed: Uint8Array;

  constructor(sealed: Uint8Array) {
    this.#sealed = new Uint8Array(sealed);
  }

  toBytes(): Uint8Array {
    return new Uint8Array(this.#sealed);
  }
}
