export class CustodyMaterial {
  readonly #bytes: Uint8Array;

  constructor(bytes: Uint8Array) {
    this.#bytes = new Uint8Array(bytes);
  }

  get isEmpty(): boolean {
    return this.#bytes.length === 0;
  }

  get isOrganizationKey(): boolean {
    return this.#bytes.length === 64 && this.#bytes.every(byte =>
      (byte >= 48 && byte <= 57) || (byte >= 97 && byte <= 102),
    );
  }

  equals(other: CustodyMaterial): boolean {
    return this.#bytes.length === other.#bytes.length
      && this.#bytes.reduce((difference, byte, index) => difference | (byte ^ other.#bytes[index]!), 0) === 0;
  }

  copy(): CustodyMaterial {
    return new CustodyMaterial(this.#bytes);
  }

  toBytes(): Uint8Array {
    return new Uint8Array(this.#bytes);
  }

  clear(): void {
    this.#bytes.fill(0);
  }
}
