import { describe, expect, it } from 'vitest';
import { projectImportSources } from '@modules/importer-preview/ImporterFlow/application/import-source-projection';
import { noImportableFieldsCode } from '@modules/import/domain/import-diagnostic';
import * as kdbxweb from 'kdbxweb';
import { parseVaultFile } from '@modules/import/infrastructure/parsers';
import { setupKdbxCrypto } from '@shared/infrastructure/crypto/crypto-engine';
import { importSessionFromVaultState } from '@modules/import/infrastructure/stores/vault-session-adapter';
import { sourceSuggestions } from '@modules/importer-preview/ImporterFlow/application/importer-workspace-suggestions';
import { entriesFromParse, initialVaultState, vaultReducer, type VaultState } from '@modules/import/infrastructure/stores/vault-store';

function project(state: VaultState) {
  return projectImportSources(state, importSessionFromVaultState(state));
}

describe('projectImportSources', () => {
  it('labels 1Password exports before and after parsing', () => {
    const source = {
      id: 'source-1',
      file: { name: 'vault.1pux', data: new ArrayBuffer(0) },
      status: 'retrying' as const,
      warnings: [],
      entries: 0,
    };
    const pending = project({ ...initialVaultState, sources: [source] });
    expect(pending[0].format).toBe('1Password');

    const loaded = project({
      ...initialVaultState,
      sources: [{ ...source, status: 'imported', vaultId: 'source-1' }],
      vaults: [
        {
          id: 'source-1',
          name: 'Vault',
          kind: 'onepassword',
          fileName: 'vault.1pux',
          importedAt: '2026-09-08T00:00:00.000Z',
          warnings: [],
        },
      ],
    });
    expect(loaded[0].format).toBe('1Password');
  });

  it('projects stable source identity, parser warnings, and actual entry counts', () => {
    const files = project({
      ...initialVaultState,
      vaults: [
        {
          id: 'source-1',
          name: 'Production',
          kind: 'keepass',
          fileName: 'production.kdbx',
          importedAt: '2026-09-08T00:00:00.000Z',
          warnings: ['Entry 4 has no title.'],
        },
      ],
      sources: [
        {
          id: 'source-1',
          file: { name: 'production.kdbx', data: new ArrayBuffer(0) },
          status: 'warning',
          warnings: ['Entry 4 has no title.'],
          entries: 12,
          vaultId: 'source-1',
        },
      ],
    });

    expect(files).toEqual([
      {
        id: 'source-1',
        name: 'production.kdbx',
        format: 'KeePass',
        entries: 12,
        warnings: 1,
        status: 'warning',
        detail: undefined,
        warningMessages: ['Entry 4 has no title.'],
      },
    ]);
  });

  it.each(['KP2A_URL', 'KP2A_URL_1'])(
    'counts empty KeePass entries separately and detects %s as a website',
    async (alternateUrlField) => {
      await setupKdbxCrypto();
      const db = kdbxweb.Kdbx.create(new kdbxweb.Credentials(null), 'Example vault');
      const group = db.getDefaultGroup();
      const login = db.createEntry(group);
      const longUrl = `https://console.example.test/database/${'x'.repeat(101)}`;
      login.fields.set('Title', 'Database login');
      login.fields.set('UserName', 'operator');
      login.fields.set('Password', 'example-password');
      login.fields.set('URL', longUrl);
      login.fields.set(alternateUrlField, 'database.cluster.example.test');
      const archive = db.createGroup(group, 'Archive');
      db.createEntry(archive).fields.set('Title', 'Title only');

      const file = { name: 'example.kdbx', data: await db.save() };
      const parsed = await parseVaultFile(file.data, file.name);
      const source = { id: 'source-1', file, status: 'retrying' as const, warnings: [] };
      const state = vaultReducer({ ...initialVaultState, sources: [source] }, {
        type: 'import',
        vault: {
          id: source.id,
          kind: parsed.kind,
          name: parsed.name,
          fileName: file.name,
          importedAt: '2026-12-03T00:00:00.000Z',
        },
        entries: entriesFromParse(parsed, source.id),
        warnings: parsed.warnings,
      });
      const session = importSessionFromVaultState(state);

      expect(projectImportSources(state, session)[0]).toMatchObject({
        entries: 2,
        status: 'warning',
        warnings: 1,
        diagnostics: [{
          code: noImportableFieldsCode,
          entryName: 'Title only',
          sourcePath: ['Archive', 'Entry 2 in source'],
        }],
      });
      const assets = sourceSuggestions(session);
      expect(assets).toHaveLength(1);
      const website = assets[0].fieldBindings['secret.appOrWebsite'];
      expect(website?.kind === 'source' && session.fieldsById[website.sourceFieldId].value.reveal())
        .toBe('database.cluster.example.test');
      expect(Object.values(session.fieldsById).some((field) => field.value.reveal() === longUrl)).toBe(true);
    },
  );
});
