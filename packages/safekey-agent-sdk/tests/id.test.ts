import { describe, expect, it } from 'vitest';
import { Id } from '../src/index.js';

describe('Id', () => {
  it('compares and serializes UUIDs using the Business convention', () => {
    const value = Id.generate();
    const id = new Id(value);
    expect(id.equals(new Id(value))).toBe(true);
    expect(id.toPrimitives()).toBe(value);
    expect(id.toString()).toBe(value);
    expect(Id.fromName('safekey-agent').equals(Id.fromName('safekey-agent'))).toBe(true);
  });

  it.each(['', 'ticket', '../status'])('requires a client ID and rejects invalid values', value => {
    expect(() => new Id(value)).toThrow('invalid_id_format');
  });
});
