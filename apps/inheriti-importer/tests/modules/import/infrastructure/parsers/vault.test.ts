import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseVault } from '@modules/import/infrastructure/parsers/vault';

function buffer(text: string): ArrayBuffer {
  return new TextEncoder().encode(text).buffer;
}

describe('parseVault', () => {
  it('keeps the payments-service path out of source notes', () => {
    const fileName = 'vault-kv-dump.json';
    const fixture = readFileSync(`tests/fixtures/sample-imports/${fileName}`, 'utf8');
    const { entries } = parseVault(buffer(fixture), fileName);

    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      title: 'payments-service',
      group: 'secret/data/eduorg',
      notes: '',
    });
    expect(entries[0].extraFields.map((field) => field.key)).toEqual([
      'api_key',
      'api_secret',
      'webhook_signing_key',
    ]);
  });

  it('reads a KV v2 vault kv get JSON export', () => {
    const result = parseVault(
      buffer(
        JSON.stringify({
          request_id: 'req-1',
          lease_id: '',
          data: {
            data: { username: 'ada', password: 's3cret' },
            metadata: { path: 'secret/data/github', version: 2 },
          },
        }),
      ),
      'github.json',
    );

    expect(result.kind).toBe('vault');
    expect(result.entries[0]).toMatchObject({
      title: 'github',
      username: 'ada',
      password: 's3cret',
      notes: '',
    });
  });

  it('reads KV v1 responses and named path dumps', () => {
    const v1 = parseVault(
      buffer(
        JSON.stringify({
          request_id: 'req-2',
          data: { API_KEY: 'abc', url: 'https://api.example.com' },
        }),
      ),
      'v1.json',
    );
    expect(v1.entries[0]).toMatchObject({
      password: '',
      url: 'https://api.example.com',
    });
    expect(v1.entries[0].extraFields).toEqual([{ key: 'API_KEY', value: 'abc' }]);

    const named = parseVault(
      buffer(
        JSON.stringify({
          'secret/ops/db': { username: 'root', password: 'hunter2', notes: 'Database access' },
          'secret/ops/vpn': {
            request_id: 'req-3',
            data: { data: { password: 'tunnel' } },
          },
          'secret/ops/cache': {
            request_id: 'req-4',
            path: 'secret/data/ops/cache',
            data: { data: { notes: 'Cache access' } },
          },
        }),
      ),
      'dump.json',
    );
    expect(named.entries).toMatchObject([
      { title: 'db', group: 'secret/ops', password: 'hunter2', notes: 'Database access' },
      { id: 'req-3', title: 'vpn', group: 'secret/ops', password: 'tunnel', notes: '' },
      {
        id: 'req-4',
        title: 'cache',
        group: 'secret/data/ops',
        notes: 'Cache access',
        fieldMetadata: { notes: { sourceKey: 'notes' } },
        extraFields: [],
      },
    ]);
  });

  it('preserves an ambiguous secret field as an extra', () => {
    const result = parseVault(
      buffer(JSON.stringify({ request_id: 'req-4', data: { secret: 'opaque' } })),
      'secret.json',
    );

    expect(result.entries[0].password).toBe('');
    expect(result.entries[0].extraFields).toEqual([{ key: 'secret', value: 'opaque' }]);
  });

  it('preserves nested KV values as JSON text', () => {
    const result = parseVault(
      buffer(JSON.stringify({ request_id: 'req-5', data: { config: { region: 'eu' } } })),
      'nested.json',
    );

    expect(result.entries[0].extraFields).toEqual([
      {
        key: 'config',
        value: '{"region":"eu"}',
        metadata: { sourceKey: 'config', sourceFieldType: 'json' },
      },
    ]);
  });

  it('keeps fields beside named paths without promoting structured aliases', () => {
    const result = parseVault(
      buffer(
        JSON.stringify({
          'secret/ops/db': { username: 'example' },
          TOKEN: 'opaque',
          password: { parts: ['one', 'two'] },
        }),
      ),
    );

    expect(result.entries).toHaveLength(2);
    expect(result.entries[1]).toMatchObject({
      title: 'Vault secrets',
      password: '',
      extraFields: [
        { key: 'TOKEN', value: 'opaque' },
        {
          key: 'password',
          value: '{"parts":["one","two"]}',
          metadata: { sourceFieldType: 'json' },
        },
      ],
    });
  });

  it('rejects malformed YAML documents', () => {
    expect(() => parseVault(buffer('request_id: req\ndata: [broken\n'), 'broken.yaml')).toThrow(
      'not valid JSON or YAML',
    );
  });
});
