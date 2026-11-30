export interface SealedCustodianSharePrimitives {
  readonly version: 1;
  readonly wrappedKey: string;
  readonly iv: string;
  readonly ciphertext: string;
}

export class SealedCustodianShare {
  static readonly maxShareBytes = 65_536;
  readonly #envelope: SealedCustodianSharePrimitives;

  private constructor(envelope: SealedCustodianSharePrimitives) {
    this.#envelope = envelope;
  }

  static fromPrimitives(input: unknown): SealedCustodianShare {
    if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('Invalid custodian share envelope.');
    const { version, wrappedKey, iv, ciphertext } = input as Record<string, unknown>;
    if (Object.keys(input).length !== 4 || version !== 1
      || !this.isBase64Url(wrappedKey, 256, 512) || !this.isBase64Url(iv, 12, 12)
      || !this.isBase64Url(ciphertext, 17, this.maxShareBytes + 16)) {
      throw new Error('Invalid custodian share envelope.');
    }
    return new SealedCustodianShare({ version, wrappedKey, iv, ciphertext });
  }

  toPrimitives(): SealedCustodianSharePrimitives {
    return { ...this.#envelope };
  }

  private static isBase64Url(value: unknown, minimum: number, maximum: number): value is string {
    if (typeof value !== 'string' || value.length > Math.ceil(maximum * 4 / 3)) return false;
    const size = Math.floor(value.length * 3 / 4);
    if (size < minimum || size > maximum || !/^[A-Za-z0-9_-]+$/.test(value)) return false;

    const remainder = value.length % 4;
    if (remainder === 1) return false;
    if (remainder === 2) return /[AQgw]$/.test(value);
    if (remainder === 3) return /[AEIMQUYcgkosw048]$/.test(value);
    return true;
  }
}
