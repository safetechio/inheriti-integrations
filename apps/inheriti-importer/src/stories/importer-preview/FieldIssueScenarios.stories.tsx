import { useEffect, useState } from 'react';
import { Text } from '@main-components';
import { parseVaultFile } from '@modules/import/infrastructure/parsers';
import { importSessionFromVaultState } from '@modules/import/infrastructure/stores/vault-session-adapter';
import { initialVaultState } from '@modules/import/infrastructure/stores/vault-store';
import { ImporterFlow } from '@modules/importer-preview/ImporterFlow';
import { projectImporterWorkspace } from '@modules/importer-preview/ImporterFlow/application/importer-workspace-projection';
import { createEmptyWorkspace } from '@modules/plans/domain/workspace-model';
import fixture from '../../../tests/fixtures/sample-imports/field-issue-scenarios.passbolt.json';
import { ShellFixture } from './shell-fixtures';

const fileName = 'field-issue-scenarios.passbolt.json';
const sourceId = 'fixture:field-issue-scenarios';

async function projectScenario() {
  const parsed = await parseVaultFile(
    new TextEncoder().encode(JSON.stringify(fixture)).buffer,
    fileName,
  );
  const session = importSessionFromVaultState({
    ...initialVaultState,
    vaults: [
      {
        id: sourceId,
        name: parsed.name,
        kind: parsed.kind,
        fileName,
        importedAt: '',
        diagnostics: parsed.diagnostics,
      },
    ],
    entries: parsed.entries.map((entry) => {
      const current = { ...entry, sourceId };
      return { current, original: current };
    }),
  });
  const workspace = createEmptyWorkspace();
  const initial = projectImporterWorkspace(session, workspace);
  const invalid = initial.assets.find(({ name }) => name === 'Lab login with invalid username')!;
  const notes = initial.assets.find(({ name }) => name === 'Lab login with imported notes')!;
  const missing = initial.assets.find(({ name }) => name === 'Lab asset with a missing field')!;
  const username = session.nodesById[invalid.sourceNodeId!].fieldIds.find(
    (id) => session.fieldsById[id]?.name === 'username',
  )!;

  return projectImporterWorkspace(
    session,
    workspace,
    {},
    { [invalid.id]: { 'secret.username': username } },
    {},
    new Set(),
    { [missing.id]: 'SEED-PHRASE' },
    { entryNotes: { [notes.sourceNodeId!]: null } },
  );
}

export function ImportWithIssues() {
  const [projection, setProjection] = useState<Awaited<ReturnType<typeof projectScenario>>>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    void projectScenario().then(setProjection, () => setFailed(true));
  }, []);

  return (
    <ShellFixture>
      {projection ? (
        <ImporterFlow
          initialStage="assets"
          files={[{ id: sourceId, name: fileName, format: 'Passbolt', status: 'imported' }]}
          assets={projection.assets}
          unassigned={projection.unassigned}
          plans={projection.plans}
          checklist={[]}
          preservation={{ coverage: projection.coverage, noteSources: projection.noteSources }}
        />
      ) : (
        <Text>{failed ? 'Could not load the fixture.' : 'Loading import fixture…'}</Text>
      )}
    </ShellFixture>
  );
}
ImportWithIssues.meta = { iframed: true };
