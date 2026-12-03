import type { ImportSession } from '@modules/import/domain/import-model';
import { noImportableFieldsCode, type ImportDiagnostic } from '@modules/import/domain/import-diagnostic';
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
  const entriesById = new Map<string, VaultState['entries'][number]['current']>();
  const entryPositions = new Map<string, number>();
  const emptyEntryDiagnostics = new Map<string, ImportDiagnostic[]>();
  for (const { current } of state.entries) {
    entriesById.set(current.id, current);
    const position = (entryPositions.get(current.sourceId) ?? 0) + 1;
    entryPositions.set(current.sourceId, position);
    const node = session.nodesById[current.id];
    if (node?.kind !== 'entry' || node.fieldIds.length > 0) continue;
    const diagnostics = emptyEntryDiagnostics.get(current.sourceId) ?? [];
    diagnostics.push({
      code: noImportableFieldsCode,
      kind: 'skipped',
      message: 'These entries had no readable data to import, such as a username, password, website or notes.',
      count: 1,
      entryId: node.id,
      entryName: node.name.trim() || 'Untitled entry',
      sourcePath: [...node.path, `Entry ${position} in source`],
    });
    emptyEntryDiagnostics.set(current.sourceId, diagnostics);
  }
  return state.sources.map((source) => {
    const vault = state.vaults.find((item) => item.id === source.vaultId || item.id === source.id);
    const sourceId = source.vaultId ?? source.id;
    const diagnostics = (source.diagnostics ?? []).map((diagnostic) => {
      const entry = diagnostic.entryId ? entriesById.get(diagnostic.entryId) : undefined;
      return entry && entry.sourceId === sourceId
        ? { ...diagnostic, entryName: entry.title || 'Untitled entry' }
        : diagnostic;
    });
    const skippedEntries = emptyEntryDiagnostics.get(sourceId) ?? [];
    const details = [...skippedEntries, ...diagnostics];
    return {
      id: source.id,
      name: source.file.name,
      format: vault ? formatLabels[vault.kind] : pendingFormat(source),
      entries: source.entries,
      warnings:
        source.warnings.length +
        skippedEntries.length +
        (source.diagnostics?.filter(({ kind }) => kind !== 'transformed').length ?? 0),
      ...(details.length ? { diagnostics: details } : {}),
      status: source.status === 'imported' && skippedEntries.length ? 'warning' : source.status,
      detail: source.detail,
      warningMessages: source.warnings.slice(),
    };
  });
}
