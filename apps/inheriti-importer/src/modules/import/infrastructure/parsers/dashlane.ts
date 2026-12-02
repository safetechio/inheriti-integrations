import Papa from 'papaparse';
import { VaultFormatError, type ParseResult } from '@modules/import/domain/vault';
import { decodeText } from './utils/secret-fields';

const credentialColumns = ['title', 'username', 'password', 'url', 'note'];
const standardColumns = new Set([...credentialColumns, 'category']);
const normalize = (header: string) => header.trim().toLowerCase();

function hasDashlaneHeaders(headers: string[]): boolean {
  const keys = new Set(headers.map(normalize));
  return (
    credentialColumns.every((key) => keys.has(key)) &&
    (keys.has('username2') || keys.has('username3'))
  );
}

export function isDashlaneCsv(text: string): boolean {
  const [firstLine = ''] = text.trimStart().split(/\r\n|\n|\r/, 1);
  const {
    data: [headers = []],
    errors,
  } = Papa.parse<string[]>(firstLine, { delimiter: ',' });
  return errors.length === 0 && hasDashlaneHeaders(headers);
}

export function parseDashlaneCsv(data: ArrayBuffer, fileName: string): ParseResult {
  const {
    data: [headers = [], ...rows],
    errors,
  } = Papa.parse<string[]>(decodeText(data), {
    delimiter: ',',
    skipEmptyLines: true,
  });
  const keys = headers.map(normalize);
  if (
    !hasDashlaneHeaders(headers) ||
    keys.some((key) => !key) ||
    new Set(keys).size !== keys.length
  ) {
    throw new VaultFormatError('The Dashlane credentials CSV has invalid or duplicate headers.');
  }
  if (errors.length || rows.some((row) => row.length !== headers.length)) {
    throw new VaultFormatError('The Dashlane credentials CSV has malformed or incomplete rows.');
  }
  const entries = rows.filter((row) => row.some((value) => value !== ''));
  if (!entries.length)
    throw new VaultFormatError('The Dashlane credentials CSV contains no items.');

  return {
    kind: 'dashlane',
    name: fileName.replace(/\.csv$/i, ''),
    entries: entries.map((row, index) => {
      const values = new Map(keys.map((key, column) => [key, row[column]]));
      const get = (key: string) => values.get(key) ?? '';
      const category = get('category');
      const group = category === 'noCategory' ? '' : category;
      return {
        id: `csv:${index + 1}`,
        title: get('title') || `Untitled ${index + 1}`,
        username: get('username'),
        password: get('password'),
        url: get('url'),
        notes: get('note'),
        fieldMetadata: { notes: { sourceKey: headers[keys.indexOf('note')], sourceRole: 'notes' } },
        group,
        groupPath: group ? [group] : [],
        category: group,
        tags: [],
        team: '',
        extraFields: keys.flatMap((key, column) => {
          const value = row[column];
          if (standardColumns.has(key) || value === '') return [];
          const sourceKey = headers[column].trim();
          return [
            {
              key: sourceKey,
              value,
              metadata: {
                sourceKey,
                sourceAutoMapping: 'manual-only',
                ...((key === 'otpurl' || key === 'otpsecret') && { sourceFieldType: 'otp' }),
              },
            },
          ];
        }),
      };
    }),
    warnings: [],
  };
}
