import { expect, it } from 'vitest';
import { parseVaultFile } from '@modules/import/infrastructure/parsers';
import { VaultFileImportParser } from '@modules/import/infrastructure/vault-file-import-parser';

const encoded = (text: string) => new TextEncoder().encode(text).buffer;
const header = 'username,username2,username3,title,password,note,url,category';

it.each(['otpUrl', 'otpSecret'])('imports Dashlane logins and preserves %s', async (otpColumn) => {
  const data = encoded(
    `\uFEFF${header},${otpColumn},customField\r\n` +
      'primary,backup,mail@example.test,"Example, Inc."," secret ","Line one\r\nLine two",' +
      'https://example.test,Operations/Team,synthetic-otp,extra value\r\n',
  );
  const result = await new VaultFileImportParser().parse({ fileName: 'credentials.csv', data });
  expect(result.source.kind).toBe('dashlane');
  expect(result.nodes.find(({ kind }) => kind === 'entry')).toMatchObject({
    name: 'Example, Inc.',
    path: ['Operations/Team', 'Example, Inc.'],
    sourceHints: { sourceKind: 'dashlane' },
  });
  expect(
    Object.fromEntries(result.fields.map(({ name, value }) => [name, value.reveal()])),
  ).toEqual({
    username: 'primary',
    password: ' secret ',
    notes: 'Line one\r\nLine two',
    url: 'https://example.test',
    'extra:username2': 'backup',
    'extra:username3': 'mail@example.test',
    [`extra:${otpColumn}`]: 'synthetic-otp',
    'extra:customField': 'extra value',
  });
  expect(result.fields.find(({ name }) => name === `extra:${otpColumn}`)?.metadata).toMatchObject({
    sourceFieldType: 'otp',
    sourceAutoMapping: 'manual-only',
  });
});

it('accepts reordered headers and recognizes the empty category marker', async () => {
  const data = encoded(
    'note,title,password,category,username3,url,username\n' +
      'An example,Example,synthetic-password,noCategory,,https://example.test,primary\n',
  );
  const result = await parseVaultFile(data, 'renamed.csv');
  expect(result.kind).toBe('dashlane');
  expect(result.entries).toMatchObject([{ title: 'Example', notes: 'An example', groupPath: [] }]);
});

it.each([
  [`${header},Title\n`, 'invalid or duplicate headers'],
  [`${header}\nexample,backup,Example,missing-columns\n`, 'malformed or incomplete rows'],
  [`${header}\n`, 'contains no items'],
])('rejects invalid Dashlane exports with a specific error', async (csv, reason) => {
  await expect(parseVaultFile(encoded(csv), 'credentials.csv')).rejects.toThrow(reason);
});

it('does not classify a generic credential CSV by its filename', async () => {
  const generic = 'title,username,password,note,url\nExample,primary,synthetic-password,,\n';
  await expect(parseVaultFile(encoded(generic), 'credentials.csv')).rejects.toThrow(
    'Unsupported CSV headers',
  );
});
