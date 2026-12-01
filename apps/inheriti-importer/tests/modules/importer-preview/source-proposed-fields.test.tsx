// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { ImportCoverage } from '@modules/importer-preview/AssetReviewQueue/components/ImportCoverage';
import type { ReviewAsset } from '@modules/importer-preview/AssetReviewQueue';

afterEach(cleanup);

it('counts and lists only pending fields without proposals in review', () => {
  const owner: ReviewAsset = {
    id: 'account',
    sourceId: 'source',
    sourceNodeId: 'entry',
    name: 'Account',
    source: 'Vault.json',
    type: 'USER-PSWD',
    status: 'needs-review',
    mapped: [],
    unmapped: ['Region'],
    rationale: '',
    alternatives: [],
    schemaFields: [{ key: 'secret.username', label: 'Username', sourceFieldId: 'user' }],
  };
  render(
    <ImportCoverage
      reviewAssets={[owner]}
      sourceNames={new Map([['source', 'Vault.json']])}
      assetNames={new Map([['account', 'Account']])}
      coverage={{
        ready: false,
        diagnostics: [],
        fields: [
          {
            id: 'user',
            name: 'Username',
            sourceId: 'source',
            nodeId: 'entry',
            status: 'pending',
            destinations: [],
          },
          {
            id: 'region',
            name: 'Region',
            sourceId: 'source',
            nodeId: 'entry',
            status: 'pending',
            destinations: [],
          },
        ],
      }}
    />,
  );
  const trigger = screen.getByRole('button', { name: 'View source field details' });
  expect(trigger.textContent).toContain('1 field issue');
  fireEvent.click(trigger);
  const dialog = within(screen.getByRole('dialog', { name: 'Fields with issues' }));
  expect(dialog.queryByText('Username')).toBeNull();
  expect(dialog.getByText('Region')).toBeTruthy();
});
