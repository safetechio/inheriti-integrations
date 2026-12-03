import type { ImportSession } from '@modules/import/domain/import-model';
import type { ImportSourceRecord, VaultSourceKind } from '@modules/import/domain/vault';
import type { VaultState } from '@modules/import/infrastructure/stores/vault-store';
import type { ImportFile } from '../../SourceImportStatus';

const formatLabels: Record<VaultSourceKind, string> = {
  keepass: 'KeePass',
  onepassword: '1Password',
  passbolt: 'Passbolt',
  dashlane: 'Dashlane',
  kubernetes: 'Kubernetes',
  vault: 'Vault',
  dotenv: 'dotenv',
  cloud: 'Cloud',
};

function pendingFormat(source: ImportSourceRecord): string {
  const extension = source.file.name.split('.').pop()?.toLowerCase();
  if (extension === 'kdbx') return 'KeePass';
  if (extension === '1pux') return '1Password';
  if (extension === 'yaml' || extension === 'yml') return 'YAML';
  if (extension === 'env') return 'dotenv';
  if (extension === 'csv') return 'CSV';
  if (extension === 'json') return 'JSON';
  return 'File';
}

export function projectImportSources(state: VaultState, session: ImportSession): ImportFile[] {
  const emptyEntries = new Map<string, number>();
  for (const node of Object.values(session.nodesById)) {
    if (node.kind === 'entry' && node.fieldIds.length === 0)
      emptyEntries.set(node.sourceId, (emptyEntries.get(node.sourceId) ?? 0) + 1);
  }
  const entriesById = new Map(state.entries.map(({ current }) => [current.id, current]));
  return state.sources.map((source) => {
    const vault = state.vaults.find((item) => item.id === source.vaultId || item.id === source.id);
    const diagnostics = source.diagnostics?.map((diagnostic) => {
      const entry = diagnostic.entryId ? entriesById.get(diagnostic.entryId) : undefined;
      return entry && entry.sourceId === (source.vaultId ?? source.id)
        ? { ...diagnostic, entryName: entry.title || 'Untitled entry' }
        : diagnostic;
    });
    const withoutFields = emptyEntries.get(source.vaultId ?? source.id);
    return {
      id: source.id,
      name: source.file.name,
      format: vault ? formatLabels[vault.kind] : pendingFormat(source),
      entries: source.entries,
      ...(withoutFields ? { emptyEntries: withoutFields } : {}),
      warnings:
        source.warnings.length +
        (source.diagnostics?.filter(({ kind }) => kind !== 'transformed').length ?? 0),
      ...(diagnostics?.length ? { diagnostics } : {}),
      status: source.status,
      detail: source.detail,
      warningMessages: source.warnings.slice(),
    };
  });
}
