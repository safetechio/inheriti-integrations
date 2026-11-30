import { v4, v5, validate } from 'uuid';

export class Id {
  constructor(readonly value: string) {
    if (!validate(value)) throw new Error('invalid_id_format');
  }

  static generate(): string {
    return v4();
  }

  static fromName(name: string): Id {
    return new Id(v5(name, v5.URL));
  }

  equals(id: Id): boolean {
    return this.value === id.value;
  }

  toPrimitives(): string {
    return this.value;
  }

  toString(): string {
    return this.value;
  }
}
