// @vitest-environment happy-dom
import { readFile } from 'node:fs/promises';
import { useState } from 'react';
import { VaultFileImportParser } from '@modules/import/infrastructure/vault-file-import-parser';
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { createEmptyImportSession, SensitiveValue } from '@modules/import/domain/import-model';
import { AssetReviewQueue, type ReviewAsset } from '@modules/importer-preview/AssetReviewQueue';
import type {
  FieldOperationPreview,
  FieldOperationRequest,
} from '@modules/importer-preview/AssetReviewQueue/field-operations';
import { FieldOperationModal } from '@modules/importer-preview/AssetReviewQueue/components/FieldOperationModal';
import { useImporterWorkspace } from '@modules/importer-preview/ImporterFlow/application/importer-workspace';
import { createEmptyWorkspace } from '@modules/plans/domain/workspace-model';
import type { SourceCoverage } from '@modules/mapping/application/source-coverage';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const origin: ReviewAsset = {
  id: 'origin',
  type: 'USER-PSWD',
  name: 'Primary account',
  source: 'Synthetic vault',
  sourceId: 'file',
  sourceNodeId: 'entry',
  status: 'needs-review',
  rationale: '',
  alternatives: [],
  mapped: ['Username'],
  unmapped: ['Recovery', 'Recovery', 'Device'],
  unmappedSourceFieldIds: ['r1', 'device', 'r2'],
  schemaFields: [
    { key: 'secret.username', label: 'Username', sourceFieldId: 'user' },
    { key: 'secret.password', label: 'Password', required: true },
  ],
};
const created: ReviewAsset = {
  ...origin,
  id: 'created',
  name: 'New protected asset',
  type: 'PLAIN-TEXT',
};
const coverage: SourceCoverage = {
  diagnostics: [],
  ready: false,
  fields: [
    { id: 'user', name: 'Username', status: 'pending' },
    { id: 'r1', name: 'Recovery', status: 'pending' },
    { id: 'device', name: 'Device', status: 'pending' },
    { id: 'r2', name: 'Recovery', status: 'pending' },
    { id: 'excluded', name: 'Excluded', status: 'excluded' },
    { id: 'foreign', name: 'Recovery', sourceId: 'other', status: 'pending' },
  ].map((field) => ({
    sourceId: 'file',
    nodeId: 'entry',
    destinations: [],
    ...field,
  })) as SourceCoverage['fields'],
};

function makePreview(request: FieldOperationRequest): FieldOperationPreview {
  const operationId = 'operation';
  const groups = request.groups ?? [
    {
      id: 'entry:ASSET-operation-0',
      nodeId: 'entry',
      name: 'Preview group',
      type: 'PLAIN-TEXT',
      fieldBindings: { 'secret.text': request.fieldIds },
    },
  ];
  const canConfirm = groups.every(
    ({ name, fieldBindings }) => name.trim() && Object.keys(fieldBindings).length,
  );
  return {
    request: { ...request, operationId },
    token: Symbol(),
    assets: [],
    groups,
    errors: canConfirm ? [] : ['Complete each destination’s field mapping before confirming.'],
    canConfirm,
    affectedEntryCount: 1,
    compatibleEntryCount: 1,
    skippedEntryCount: 0,
    movedFieldCount: 1,
    remainingFieldCount: 1,
  };
}
const updated = {
  success: true,
  message: 'Fields organized.',
  createdAssetIds: [created.id],
  changedAssetIds: [origin.id],
};
const restored = {
  success: true,
  message: 'Fields restored.',
  createdAssetIds: [],
  changedAssetIds: [origin.id],
};
const controls = () => ({
  preview: vi.fn(makePreview),
  commit: vi.fn(() => updated),
  undo: vi.fn(() => restored),
  canUndo: false,
  assetTypes: ['PLAIN-TEXT', 'API-KEY'],
  schemaFields: (type: string) =>
    type === 'API-KEY' ? [{ key: 'secret.apiKey', label: 'API key', required: true }] : [],
});
const openFields = () => {
  fireEvent.click(screen.getByRole('button', { name: /^View (asset issues|included fields)$/ }));
  return within(screen.getByRole('dialog', { name: /— (Issues|Included fields)$/ }));
};

it('selects exact local IDs by checkbox and modifier range while blocking asset shortcuts', () => {
  const fieldOperations = controls();
  const onAction = vi.fn();
  const onAcceptAllEligible = vi.fn();
  const resolveSourceValue = vi.fn();
  render(
    <AssetReviewQueue
      assets={[origin]}
      onAction={onAction}
      onAcceptAllEligible={onAcceptAllEligible}
      resolveSourceValue={resolveSourceValue}
      preservation={{ coverage, noteSources: [], fieldOperations }}
    />,
  );
  expect(screen.getByText('Password *')).toBeTruthy();
  expect(screen.queryByText('Recovery')).toBeNull();
  const fields = openFields();
  expect(fields.queryByRole('heading', { name: 'Fields to resolve' })).toBeNull();
  expect(fields.queryByText(/These fields are already included in this asset/)).toBeNull();
  expect(fields.getByText(/These fields have no destination. Before you can continue/)).toBeTruthy();
  expect(fields.queryByRole('button', { name: 'Exclude fields' })).toBeNull();
  expect(fields.getAllByRole('checkbox', { name: 'Select Recovery' })).toHaveLength(2);
  expect(fields.queryByRole('checkbox', { name: 'Select Username' })).toBeNull();
  expect(fields.queryByRole('checkbox', { name: 'Select Excluded' })).toBeNull();
  fireEvent.click(fields.getAllByText('Recovery')[0], { metaKey: true });
  fireEvent.click(fields.getAllByRole('checkbox', { name: 'Select Recovery' })[1], {
    shiftKey: true,
  });
  expect(fields.getByText('3 selected')).toBeTruthy();
  fireEvent.click(fields.getByText('Device'), { ctrlKey: true });
  expect(fields.getByText('2 selected')).toBeTruthy();
  fireEvent.keyDown(document.body, { key: 'x' });
  fireEvent.keyDown(document.body, { key: 'a', ctrlKey: true, shiftKey: true });
  expect(onAction).not.toHaveBeenCalled();
  expect(onAcceptAllEligible).not.toHaveBeenCalled();
  fireEvent.click(fields.getByRole('button', { name: 'Create assets' }));
  expect(fieldOperations.preview).toHaveBeenLastCalledWith(
    expect.objectContaining({ fieldIds: ['r1', 'r2'] }),
  );
  fireEvent.keyDown(document.body, { key: 'a' });
  expect(onAction).not.toHaveBeenCalled();
  expect(resolveSourceValue).not.toHaveBeenCalled();
});

it('confirms field exclusions without a summary and reports a failed exclusion in the dialog', () => {
  const onExcludeFields = vi
    .fn<(ids: string[]) => { changedIds: string[]; skippedIds: string[] }>()
    .mockReturnValueOnce({ changedIds: [], skippedIds: ['r1', 'r2'] })
    .mockReturnValueOnce({ changedIds: ['r1'], skippedIds: ['r2'] });
  function Queue() {
    const [currentCoverage, setCoverage] = useState(coverage);
    return (
      <AssetReviewQueue
        assets={[origin]}
        preservation={{
          coverage: currentCoverage,
          noteSources: [],
          fieldOperations: controls(),
          onExcludeFields: (ids) => {
            const result = onExcludeFields(ids);
            setCoverage((current) => ({
              ...current,
              fields: current.fields.map((field) =>
                result.changedIds.includes(field.id) ? { ...field, status: 'excluded' } : field,
              ),
            }));
            return result;
          },
        }}
      />
    );
  }
  render(<Queue />);
  const issues = openFields();
  const exclude = () => issues.getByRole('button', { name: 'Exclude fields' });
  const confirm = () => {
    fireEvent.click(exclude());
    return within(screen.getByRole('dialog', { name: 'Exclude 2 unresolved fields?' }));
  };
  expect(exclude().hasAttribute('disabled')).toBe(true);
  for (const checkbox of issues.getAllByRole('checkbox', { name: 'Select Recovery' })) {
    fireEvent.click(checkbox);
  }
  fireEvent.click(confirm().getByRole('button', { name: 'Cancel' }));
  expect(onExcludeFields).not.toHaveBeenCalled();
  expect(issues.getByText('2 selected')).toBeTruthy();
  fireEvent.keyDown(confirm().getByRole('button', { name: 'Cancel' }), { key: 'Escape' });
  expect(onExcludeFields).not.toHaveBeenCalled();
  expect(issues.getByText('2 selected')).toBeTruthy();

  fireEvent.click(confirm().getByRole('button', { name: 'Confirm exclusion' }));
  expect(onExcludeFields).toHaveBeenNthCalledWith(1, ['r1', 'r2']);
  expect(issues.getByRole('alert').textContent).toBe('The selected fields could not be excluded.');
  expect(issues.getByText('2 selected')).toBeTruthy();

  fireEvent.click(confirm().getByRole('button', { name: 'Confirm exclusion' }));
  expect(onExcludeFields).toHaveBeenNthCalledWith(2, ['r1', 'r2']);
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(screen.getByRole('status').textContent).toBe('1 field excluded · 1 skipped');
  const reopened = openFields();
  expect(reopened.getByText('0 selected')).toBeTruthy();
  expect(reopened.getByRole('button', { name: 'Exclude fields' }).hasAttribute('disabled')).toBe(
    true,
  );
  expect(reopened.getAllByRole('checkbox', { name: 'Select Recovery' })).toHaveLength(1);
  expect(reopened.getByRole('checkbox', { name: 'Select Device' })).toBeTruthy();
});

it('selects only visible actionable fields by aisle drag and Ctrl-drag inside the popover', () => {
  vi.stubGlobal('requestAnimationFrame', () => 1);
  vi.stubGlobal('cancelAnimationFrame', () => {});
  render(
    <AssetReviewQueue
      assets={[origin]}
      preservation={{ coverage, noteSources: [], fieldOperations: controls() }}
    />,
  );
  const fields = openFields();
  const panel = fields.getByText('Device').closest('.asset-source-fields-list')!;
  vi.spyOn(
    panel.closest('.mw-panel-body')!.parentElement!.parentElement!,
    'getBoundingClientRect',
  ).mockReturnValue({
    left: 0,
    top: 0,
    right: 100,
    bottom: 100,
  } as DOMRect);
  const rowIds = ['r1', 'device', 'r2'];
  for (const [index, id] of rowIds.entries()) {
    const row = panel.querySelector(`[data-source-field-id="${id}"]`)!;
    vi.spyOn(row, 'getClientRects').mockReturnValue({ length: 1 } as DOMRectList);
    vi.spyOn(row, 'getBoundingClientRect').mockReturnValue({
      left: 10,
      top: 10 + index * 35,
      right: 95,
      bottom: 35 + index * 35,
    } as DOMRect);
  }
  fireEvent.click(fields.getByText('Device'));
  expect(fields.getByText('0 selected')).toBeTruthy();
  fireEvent.pointerDown(panel, { pointerType: 'mouse', button: 0, clientX: 1, clientY: 1 });
  fireEvent.pointerMove(document, { clientX: 95, clientY: 50 });
  fireEvent.pointerUp(document);
  expect(fields.getByText('2 selected')).toBeTruthy();
  const last = fields.getAllByText('Recovery')[1]!;
  fireEvent.pointerDown(last, {
    pointerType: 'mouse',
    button: 0,
    ctrlKey: true,
    clientX: 20,
    clientY: 84,
  });
  fireEvent.pointerMove(document, { clientX: 95, clientY: 350 });
  fireEvent.pointerUp(document);
  fireEvent.click(last, { ctrlKey: true });
  expect(fields.getByText('3 selected')).toBeTruthy();
  fireEvent.keyDown(last, { key: 'Escape' });
  expect(fields.getByText('0 selected')).toBeTruthy();
  fireEvent.keyDown(last, { key: 'a', ctrlKey: true });
  expect(fields.getByText('3 selected')).toBeTruthy();
});

it('shares the review footer and organizes exactly selected entries from general coverage', () => {
  const other: ReviewAsset = {
    ...origin,
    id: 'other-account',
    sourceId: 'other',
    sourceNodeId: 'other-entry',
    name: 'Other account',
    unmappedSourceFieldIds: ['foreign'],
    schemaFields: [{ key: 'secret.password', label: 'Password' }],
  };
  const alternate: ReviewAsset = { ...other, id: 'beta-target', name: 'Other destination' };
  const fieldOperations = controls();
  fieldOperations.canUndo = true;
  fieldOperations.preview.mockImplementation((request) => {
    const result = makePreview(request);
    const entries = request.entries?.map((entry) => {
      const asset = entry.sourceAssetId === origin.id ? origin : other;
      return { ...entry, nodeId: asset.sourceNodeId!, sourceId: asset.sourceId!, name: asset.name };
    });
    return {
      ...result,
      groups:
        request.groups ??
        entries?.map((entry) => ({
          id: entry.targetAssetId ?? `${entry.nodeId}:group`,
          nodeId: entry.nodeId,
          type: 'PLAIN-TEXT',
          name: `${entry.name} group`,
          fieldBindings: entries.length > 1 ? {} : { 'secret.text': entry.fieldIds },
        })) ??
        result.groups,
      affectedEntryCount: entries?.length ?? 1,
      entries,
    };
  });
  const onExcludeFields = vi.fn(() => ({ changedIds: [], skippedIds: [] }));
  const onSelect = vi.fn();
  render(
    <AssetReviewQueue
      assets={[origin, other, alternate]}
      sourceFiles={[
        { id: 'file', name: 'Alpha' },
        { id: 'other', name: 'Beta' },
      ]}
      onSelect={onSelect}
      preservation={{
        coverage: {
          ...coverage,
          fields: coverage.fields.map((field) =>
            field.sourceId === 'other' ? { ...field, nodeId: 'other-entry' } : field,
          ),
        },
        noteSources: [],
        fieldOperations,
        onExcludeFields,
      }}
    />,
  );
  const labels = ['Create assets', 'Map fields', 'Exclude fields'];
  const issues = openFields();
  expect(issues.getAllByRole('button', { name: /^(Create|Suggest|Split)/ })).toEqual([
    issues.getByRole('button', { name: 'Create assets' }),
  ]);
  for (const name of labels) {
    expect(issues.getByRole('button', { name }).getAttribute('aria-disabled')).toBe('true');
  }
  fireEvent.click(issues.getByRole('button', { name: /^Close / }));
  fireEvent.click(screen.getByRole('button', { name: 'View source field details' }));
  const details = () => within(screen.getByRole('dialog', { name: 'Fields with issues' }));
  expect(details().getAllByTitle('Primary account · Alpha').length).toBeGreaterThan(0);
  expect(details().queryByTitle('Proposed in Primary account · Username')).toBeNull();
  expect(details().queryByRole('checkbox', { name: 'Username from Alpha' })).toBeNull();
  expect(details().getByText('0 selected')).toBeTruthy();
  for (const name of labels) {
    expect(details().getByRole('button', { name }).getAttribute('aria-disabled')).toBe('true');
  }
  expect(details().getAllByRole('button', { name: /^(Create|Suggest|Split)/ })).toEqual([
    details().getByRole('button', { name: 'Create assets' }),
  ]);
  fireEvent.keyDown(details().getByRole('region', { name: 'Fields with issues' }), {
    key: 'a',
    ctrlKey: true,
  });
  fireEvent.click(details().getByRole('button', { name: 'Create assets' }));
  expect(fieldOperations.preview).toHaveBeenLastCalledWith(
    expect.objectContaining({
      fieldIds: ['r1', 'device', 'r2', 'foreign'],
      entries: [
        { sourceAssetId: origin.id, fieldIds: ['r1', 'device', 'r2'] },
        { sourceAssetId: other.id, fieldIds: ['foreign'] },
      ],
    }),
  );
  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
  expect(details().getByText('4 selected')).toBeTruthy();
  expect(screen.getAllByRole('dialog')).toHaveLength(1);
  fireEvent.click(details().getByRole('button', { name: 'Clear' }));
  const selectDevice = () =>
    fireEvent.click(details().getByRole('checkbox', { name: 'Device from Alpha' }));
  selectDevice();
  for (const name of labels) {
    expect(details().getByRole('button', { name }).getAttribute('aria-disabled')).not.toBe('true');
  }
  fireEvent.click(details().getByRole('button', { name: 'Create assets' }));
  expect(fieldOperations.preview).toHaveBeenLastCalledWith({
    action: 'create',
    sourceAssetId: origin.id,
    fieldIds: ['device'],
    entries: [{ sourceAssetId: origin.id, fieldIds: ['device'] }],
  });
  expect(screen.getAllByRole('dialog')).toHaveLength(1);
  const single = within(screen.getByRole('dialog', { name: 'Create assets' }));
  expect(single.getByRole('heading', { name: 'Primary account · Alpha' })).toBeTruthy();
  expect(single.queryByRole('checkbox', { name: /compatible entries/i })).toBeNull();
  fireEvent.click(single.getByRole('button', { name: 'Cancel' }));
  expect(details().getByText('1 selected')).toBeTruthy();

  fireEvent.click(details().getByRole('checkbox', { name: 'Recovery from Beta' }));
  fireEvent.click(details().getByRole('button', { name: 'Create assets' }));
  const several = within(screen.getByRole('dialog', { name: 'Create assets' }));
  const tabs = within(several.getByRole('group', { name: 'Field operation sources' }));
  expect(tabs.getByRole('button', { name: /All/ }).getAttribute('aria-pressed')).toBe('true');
  expect(several.getByRole('button', { name: 'Edit Other account · Beta' })).toBeTruthy();
  fireEvent.click(tabs.getByRole('button', { name: /Alpha/ }));
  expect(several.queryByRole('group', { name: 'Other account group' })).toBeNull();
  fireEvent.click(tabs.getByRole('button', { name: /Beta/ }));
  expect(several.getByRole('button', { name: 'Edit Other account', exact: true })).toBeTruthy();
  expect(several.queryByRole('button', { name: 'Edit Other account · Beta' })).toBeNull();
  fireEvent.click(several.getByRole('button', { name: 'Edit Other account', exact: true }));
  fireEvent.click(several.getByRole('button', { name: 'Group entries as Plain Text' }));
  expect(fieldOperations.preview).toHaveBeenLastCalledWith(
    expect.objectContaining({
      action: 'create',
      groups: [
        expect.objectContaining({ nodeId: 'entry', fieldBindings: {} }),
        expect.objectContaining({
          nodeId: 'other-entry',
          fieldBindings: { 'secret.text': ['foreign'] },
        }),
      ],
    }),
  );
  fireEvent.click(
    several.getByRole('button', { name: 'Add asset group for Other account · Beta' }),
  );
  expect(fieldOperations.preview).toHaveBeenLastCalledWith(
    expect.objectContaining({
      groups: expect.arrayContaining([
        expect.objectContaining({
          id: 'other-entry:ASSET-operation-extra-1',
          nodeId: 'other-entry',
        }),
      ]),
    }),
  );
  fireEvent.click(several.getByRole('button', { name: 'Cancel' }));
  expect(details().getByText('2 selected')).toBeTruthy();
  fireEvent.click(details().getByRole('button', { name: 'Map fields' }));
  expect(fieldOperations.preview).toHaveBeenLastCalledWith({
    action: 'move',
    sourceAssetId: origin.id,
    fieldIds: ['device', 'foreign'],
    entries: [
      { sourceAssetId: origin.id, fieldIds: ['device'], targetAssetId: origin.id },
      { sourceAssetId: other.id, fieldIds: ['foreign'], targetAssetId: other.id },
    ],
  });
  const mapping = within(screen.getByRole('dialog', { name: 'Map fields' }));
  expect(mapping.queryByRole('combobox', { name: /Target asset/ })).toBeNull();
  expect(mapping.getByRole('heading', { name: 'Other account · Beta' })).toBeTruthy();
  fireEvent.click(mapping.getByRole('button', { name: 'Save mappings' }));
  expect(screen.queryByRole('dialog')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'View source field details' }));
  expect(details().getByText('0 selected')).toBeTruthy();
  expect(details().queryByText(updated.message)).toBeNull();
  expect(onSelect).not.toHaveBeenCalled();
  fireEvent.click(details().getByRole('button', { name: 'Close Fields with issues' }));
  fireEvent.click(screen.getByRole('button', { name: 'Undo field changes' }));
  expect(fieldOperations.undo).toHaveBeenCalledOnce();
  expect(screen.getByRole('status').textContent).toBe(restored.message);
});

it('disables organization before opening a preview for an unavailable source asset', () => {
  const fieldOperations = controls();
  render(
    <AssetReviewQueue
      assets={[origin]}
      sourceFiles={[
        { id: 'file', name: 'Alpha' },
        { id: 'other', name: 'Beta' },
      ]}
      preservation={{
        coverage: {
          ...coverage,
          fields: coverage.fields.map((field) =>
            field.id === 'foreign' ? { ...field, nodeName: 'Other entry' } : field,
          ),
        },
        noteSources: [],
        fieldOperations,
      }}
    />,
  );
  fireEvent.click(screen.getByRole('button', { name: 'View source field details' }));
  const details = within(screen.getByRole('dialog', { name: 'Fields with issues' }));
  expect(details.getByText('Other entry · Beta')).toBeTruthy();
  fireEvent.click(details.getByRole('checkbox', { name: 'Device from Alpha' }));
  fireEvent.click(details.getByRole('checkbox', { name: 'Recovery from Beta' }));
  expect(
    (details.getByRole('button', { name: 'Create assets' }) as HTMLButtonElement).disabled,
  ).toBe(true);
  expect(details.queryByRole('alert')).toBeNull();
  expect(details.getByText('2 selected')).toBeTruthy();
  expect(fieldOperations.preview).not.toHaveBeenCalled();
});

it('renders the first 20 compact entries and confirms the complete 1,000-entry preview', () => {
  const fields = Array.from({ length: 1000 }, (_, index) => ({
    id: `field-${index}`,
    nodeId: `entry-${index}`,
    sourceId: 'file',
    name: `Field ${index}`,
    status: 'pending' as const,
    destinations: [],
  }));
  const entries = fields.map(({ id, nodeId, sourceId }, index) => ({
    nodeId,
    sourceId,
    name: `Entry ${index}`,
    fieldIds: [id],
    sourceAssetId: `asset-${index}`,
  }));
  const request = {
    action: 'create' as const,
    sourceAssetId: entries[0].sourceAssetId,
    fieldIds: fields.map(({ id }) => id),
    entries,
  };
  const initialPreview: FieldOperationPreview = {
    ...makePreview(request),
    entries,
    groups: entries.map(({ nodeId, name, fieldIds }) => ({
      id: `group-${nodeId}`,
      nodeId,
      name,
      type: 'PLAIN-TEXT',
      fieldBindings: { 'secret.text': fieldIds },
    })),
    affectedEntryCount: entries.length,
  };
  const operations = controls();
  const onResult = vi.fn();
  render(
    <FieldOperationModal
      initialPreview={initialPreview}
      fields={fields}
      targets={[]}
      operations={operations}
      onResult={onResult}
      onDismiss={vi.fn()}
    />,
  );
  const dialog = within(screen.getByRole('dialog', { name: 'Create assets' }));
  expect(
    dialog.getByText('1000/1000 fields assigned · 1000 entries · 1000 assets to create'),
  ).toBeTruthy();
  expect(dialog.queryAllByRole('textbox', { name: 'Asset name' })).toHaveLength(0);
  expect(dialog.getAllByRole('button', { name: /^Edit Entry/ })).toHaveLength(20);
  expect(dialog.queryByRole('button', { name: 'Edit Entry 20 · Source' })).toBeNull();
  fireEvent.click(dialog.getByRole('button', { name: 'Show more entries and groups' }));
  expect(dialog.getAllByRole('button', { name: /^Edit Entry/ })).toHaveLength(40);
  expect(dialog.getByRole('button', { name: 'Edit Entry 20 · Source' })).toBeTruthy();
  fireEvent.click(dialog.getByRole('button', { name: 'Create 1000 assets' }));
  expect(operations.commit).toHaveBeenCalledWith(initialPreview);
  expect(onResult).toHaveBeenCalledWith(updated);
});

it('renames inline with an explicit save and preserves the existing name on Escape', () => {
  const rename = vi.fn(() => true);
  function Queue() {
    const [asset, setAsset] = useState(origin);
    return (
      <AssetReviewQueue
        assets={[asset]}
        preservation={{
          coverage,
          noteSources: [],
          onRenameAsset: (item, name) => {
            rename(item, name);
            setAsset({ ...item, name });
            return true;
          },
        }}
      />
    );
  }
  render(<Queue />);
  const edit = () => {
    fireEvent.click(screen.getByRole('button', { name: 'Edit asset name' }));
    return screen.getByRole('textbox', { name: 'Asset name' });
  };
  const first = edit();
  expect(document.activeElement).toBe(first);
  fireEvent.change(first, { target: { value: '  ' } });
  fireEvent.keyDown(first, { key: 'Enter' });
  expect(screen.getByRole('alert').textContent).toBe('Enter an asset name.');
  fireEvent.change(first, { target: { value: 'Discard this' } });
  fireEvent.keyDown(first, { key: 'Escape' });
  expect(rename).not.toHaveBeenCalled();
  expect(screen.getByRole('status').textContent).toBe('');
  expect(screen.getByRole('button', { name: 'Inspect Primary account' })).toBeTruthy();
  const second = edit();
  fireEvent.change(second, { target: { value: '  Service account  ' } });
  fireEvent.keyDown(second, { key: 'Enter' });
  expect(rename).toHaveBeenCalledWith(origin, 'Service account');
  expect(screen.getByRole('status').textContent).toBe('Asset renamed');
  expect(screen.getByRole('button', { name: 'Inspect Service account' })).toBeTruthy();

  const third = edit();
  fireEvent.change(third, { target: { value: '  Production account  ' } });
  fireEvent.blur(third, {
    relatedTarget: screen.getByRole('button', { name: 'View asset issues' }),
  });
  expect(rename).toHaveBeenCalledTimes(2);
  expect(screen.getByRole('button', { name: 'Inspect Production account' })).toBeTruthy();

  const fourth = edit();
  fireEvent.change(fourth, { target: { value: '   ' } });
  fireEvent.blur(fourth);
  expect(screen.queryByRole('textbox', { name: 'Asset name' })).toBeNull();
  expect(screen.getByRole('button', { name: 'Inspect Production account' })).toBeTruthy();

  const fifth = edit();
  fireEvent.change(fifth, { target: { value: 'Cancel this' } });
  const cancel = screen.getByRole('button', { name: 'Cancel asset name edit' });
  fireEvent.blur(fifth, { relatedTarget: cancel });
  fireEvent.click(cancel);
  expect(rename).toHaveBeenCalledTimes(2);
  expect(screen.getByRole('button', { name: 'Inspect Production account' })).toBeTruthy();
});

it('returns to asset issues with the selection intact when a field operation is cancelled', () => {
  render(
    <AssetReviewQueue
      assets={[origin]}
      preservation={{
        coverage: {
          ...coverage,
          diagnostics: [
            {
              sourceId: 'file',
              entryId: 'entry',
              code: 'settings',
              kind: 'skipped',
              message: 'Source presentation settings were skipped.',
              count: 2,
            },
          ],
        },
        noteSources: [],
        fieldOperations: controls(),
      }}
    />,
  );
  expect(screen.getAllByRole('button', { name: 'View asset issues' })).toHaveLength(1);
  expect(screen.queryByRole('button', { name: 'Source fields' })).toBeNull();
  const fields = openFields();
  fireEvent.click(fields.getByRole('checkbox', { name: 'Select Device' }));
  expect(fields.queryByText('Source presentation settings were skipped.')).toBeNull();
  expect(fields.queryByRole('button', { name: /Warnings/ })).toBeNull();
  expect(fields.getByText('1 selected')).toBeTruthy();
  fireEvent.click(fields.getByRole('button', { name: 'Create assets' }));
  const preview = screen.getByRole('dialog', { name: 'Create assets' });
  expect(screen.getAllByRole('dialog')).toEqual([preview]);
  fireEvent.click(within(preview).getByRole('button', { name: 'Cancel' }));
  const issues = screen.getByRole('dialog', { name: 'Primary account — Issues' });
  expect(screen.getAllByRole('dialog')).toEqual([issues]);
  expect(within(issues).getByText('1 selected')).toBeTruthy();
  expect(within(issues).getByRole('checkbox', { name: 'Select Device' })).toHaveProperty('checked', true);
});

it('edits preview groups for the selected entry and cancels without committing', () => {
  const fieldOperations = controls();
  render(
    <AssetReviewQueue
      assets={[origin]}
      preservation={{ coverage, noteSources: [], fieldOperations }}
    />,
  );
  const fields = openFields();
  fireEvent.click(fields.getByRole('checkbox', { name: 'Select all 3 fields' }));
  fireEvent.click(fields.getByRole('button', { name: 'Create assets' }));
  const dialog = within(screen.getByRole('dialog', { name: 'Create assets' }));
  expect(dialog.getByText('3/3 fields assigned')).toBeTruthy();

  fireEvent.click(dialog.getByRole('button', { name: 'Add asset group' }));
  const groups = dialog.getAllByRole('group');
  expect(groups).toHaveLength(2);
  expect(fieldOperations.preview.mock.lastCall?.[0].groups?.[1]?.automaticName).toBe(true);
  expect(dialog.getByRole('alert').textContent).toMatch(/Complete each destination/);
  expect(dialog.getByRole('button', { name: 'Confirm' }).hasAttribute('disabled')).toBe(true);
  const firstGroup = within(groups[0]!);
  const secondGroup = within(groups[1]!);
  fireEvent.click(secondGroup.getByRole('button', { name: 'Choose fields' }));
  expect(secondGroup.getByText('No fields available for this group.')).toBeTruthy();

  fireEvent.keyDown(firstGroup.getByRole('button', { name: 'Remove Device from protected text' }), {
    key: 'Enter',
  });
  expect(document.activeElement).toBe(firstGroup.getByRole('button', { name: 'Choose fields' }));
  expect(dialog.getByText('2/3 fields assigned')).toBeTruthy();
  expect(dialog.getByText('1 field stays in the original entry.')).toBeTruthy();
  expect(
    secondGroup.queryByRole('button', { name: 'Include Recovery in protected text' }),
  ).toBeNull();
  const search = secondGroup.getByRole('textbox', { name: 'Search fields' });
  fireEvent.change(search, { target: { value: 'missing' } });
  expect(secondGroup.getByText('No fields match your search.')).toBeTruthy();
  fireEvent.change(search, { target: { value: 'devi' } });
  const deviceChoice = secondGroup.getByRole('button', {
    name: 'Include Device in protected text',
  });
  fireEvent.click(deviceChoice);
  expect(deviceChoice.getAttribute('aria-pressed')).toBe('true');
  fireEvent.keyDown(search, { key: 'Escape' });
  expect(secondGroup.queryByRole('textbox', { name: 'Search fields' })).toBeNull();
  expect(document.activeElement).toBe(secondGroup.getByRole('button', { name: 'Choose fields' }));
  expect(
    secondGroup.getByRole('button', { name: 'Remove Device from protected text' }),
  ).toBeTruthy();
  expect(dialog.getByText('3/3 fields assigned')).toBeTruthy();
  fireEvent.change(within(groups[1]).getByRole('textbox', { name: 'Asset name' }), {
    target: { value: 'Device group' },
  });
  const last = fieldOperations.preview.mock.lastCall?.[0];
  expect(last?.operationId).toBe('operation');
  expect(last?.action).toBe('create');
  expect(last?.groups?.map(({ id, type, fieldBindings }) => [id, type, fieldBindings])).toEqual([
    ['entry:ASSET-operation-0', 'PLAIN-TEXT', { 'secret.text': ['r1', 'r2'] }],
    ['entry:ASSET-operation-extra-1', 'PLAIN-TEXT', { 'secret.text': ['device'] }],
  ]);
  expect(dialog.queryByRole('heading', { name: 'Where this applies' })).toBeNull();
  expect(dialog.queryByRole('checkbox', { name: /Apply to .*compatible entries/ })).toBeNull();
  expect(last?.repeatCompatible).toBeUndefined();
  fireEvent.click(secondGroup.getByRole('button', { name: 'Remove asset group' }));
  expect(dialog.getAllByRole('group')).toHaveLength(1);
  expect(dialog.getByText('2/3 fields assigned')).toBeTruthy();
  fireEvent.click(dialog.getByRole('button', { name: 'Group as Plain Text' }));
  expect(dialog.getByText('3/3 fields assigned')).toBeTruthy();
  fireEvent.click(dialog.getByRole('button', { name: 'Cancel' }));
  expect(fieldOperations.commit).not.toHaveBeenCalled();
  expect(within(screen.getByRole('dialog', { name: /— Issues$/ })).getByText('3 selected')).toBeTruthy();
});

it('bounds large field lists, expands selected chips, and confirms the edited selection', () => {
  const fieldOperations = controls();
  const extraFields = Array.from({ length: 30 }, (_, index) => ({
    id: `extra-${index}`,
    name: `Field ${index}`,
    status: 'pending' as const,
    sourceId: 'file',
    nodeId: 'entry',
    destinations: [],
  }));
  render(
    <AssetReviewQueue
      assets={[
        {
          ...origin,
          unmappedSourceFieldIds: extraFields.map(({ id }) => id),
          unmapped: extraFields.map(({ name }) => name),
        },
      ]}
      preservation={{
        coverage: { ...coverage, fields: extraFields },
        noteSources: [],
        fieldOperations,
      }}
    />,
  );
  const issues = openFields();
  fireEvent.click(issues.getByRole('checkbox', { name: 'Select all 30 fields' }));
  fireEvent.click(issues.getByRole('button', { name: 'Create assets' }));
  const editor = within(screen.getByRole('dialog', { name: 'Create assets' }));
  expect(editor.getByText('30/30 fields assigned')).toBeTruthy();
  expect(editor.getAllByRole('button', { name: /^Remove Field/ })).toHaveLength(3);
  fireEvent.click(editor.getByRole('button', { name: 'Show 27 more selected fields' }));
  expect(editor.getAllByRole('button', { name: /^Remove Field/ })).toHaveLength(25);
  fireEvent.click(editor.getByRole('button', { name: 'Next selected fields' }));
  expect(editor.getAllByRole('button', { name: /^Remove Field/ })).toHaveLength(5);
  fireEvent.click(editor.getByRole('button', { name: 'Show fewer selected fields' }));
  expect(editor.getAllByRole('button', { name: /^Remove Field/ })).toHaveLength(3);

  fireEvent.click(editor.getByRole('button', { name: 'Choose fields' }));
  expect(editor.getAllByRole('button', { name: /^Include Field/ })).toHaveLength(25);
  fireEvent.click(editor.getByRole('button', { name: 'Next fields' }));
  expect(editor.getAllByRole('button', { name: /^Include Field/ })).toHaveLength(5);
  const search = editor.getByRole('textbox', { name: 'Search fields' });
  fireEvent.change(search, { target: { value: 'field 2' } });
  expect(editor.getAllByRole('button', { name: /^Include Field/ })).toHaveLength(11);
  fireEvent.click(editor.getByRole('button', { name: 'Include Field 29 in protected text' }));
  expect(editor.getByText('29/30 fields assigned')).toBeTruthy();
  fireEvent.click(editor.getByRole('button', { name: 'Confirm' }));
  expect(fieldOperations.commit).toHaveBeenCalledWith(
    expect.objectContaining({
      groups: [
        expect.objectContaining({
          fieldBindings: { 'secret.text': extraFields.slice(0, -1).map(({ id }) => id) },
        }),
      ],
    }),
  );
});

it('keeps the next issue in view and can open or undo a newly created Tree asset', () => {
  const fieldOperations = controls();
  const first = { ...origin, folderPath: ['First folder'] };
  const other = {
    ...origin,
    id: 'other',
    name: 'Other account',
    folderPath: ['Other folder'],
    sourceNodeId: 'other-entry',
    unmapped: ['Recovery'],
    unmappedSourceFieldIds: ['foreign'],
  };
  const resolved = {
    ...first,
    schemaFields: [{ key: 'secret.username', label: 'Username', sourceFieldId: 'user' }],
    unmapped: [],
    unmappedSourceFieldIds: [],
  };
  const draft = {
    ...created,
    folderPath: first.folderPath,
    schemaFields: [{ key: 'secret.text', label: 'Plain text', sourceFieldId: 'device' }],
    unmapped: [],
    unmappedSourceFieldIds: [],
  };
  const preparedCoverage = {
    ...coverage,
    fields: coverage.fields.map((field) =>
      field.id === 'foreign' ? { ...field, sourceId: 'file', nodeId: 'other-entry' } : field,
    ),
  };

  function Workspace() {
    const [committed, setCommitted] = useState(false);
    return (
      <AssetReviewQueue
        assets={committed ? [resolved, draft, other] : [first, other]}
        preservation={{
          coverage: preparedCoverage,
          noteSources: [],
          fieldOperations: {
            ...fieldOperations,
            canUndo: committed,
            commit: (preview) => {
              setCommitted(true);
              return fieldOperations.commit(preview);
            },
            undo: () => {
              setCommitted(false);
              return fieldOperations.undo();
            },
          },
        }}
      />
    );
  }

  render(<Workspace />);
  const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
  click('Tree');
  const filter = screen.getByRole<HTMLSelectElement>('combobox', { name: 'Filter assets' });
  fireEvent.change(filter, { target: { value: 'issues' } });
  expect(screen.getByRole('heading', { name: 'Assets with issues (2)' })).toBeTruthy();
  const fields = openFields();
  fireEvent.click(fields.getByRole('checkbox', { name: 'Select Device' }));
  fireEvent.click(fields.getByRole('button', { name: 'Create assets' }));
  click('Confirm');

  expect(filter.value).toBe('issues');
  expect(screen.getByRole('heading', { name: 'Assets with issues (1)' })).toBeTruthy();
  expect(screen.getByRole('button', { name: 'To review 3' }).getAttribute('aria-pressed')).toBe(
    'true',
  );
  expect(screen.queryByRole('button', { name: 'Inspect New protected asset' })).toBeNull();
  expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Inspect Other account' }));
  expect(screen.getByRole('status').textContent).toContain('All issues resolved for Primary account.');

  click('View asset');
  expect(filter.value).toBe('');
  expect(screen.getByRole('button', { name: 'To review 3' }).getAttribute('aria-pressed')).toBe(
    'true',
  );
  expect(document.activeElement).toBe(
    screen.getByRole('button', { name: 'Inspect New protected asset' }),
  );
  expect(screen.queryByRole('button', { name: 'View asset', exact: true })).toBeNull();

  click('Undo field changes');
  expect(fieldOperations.undo).toHaveBeenCalledOnce();
  expect(screen.queryByRole('button', { name: 'Inspect New protected asset' })).toBeNull();
  expect(screen.getByRole('button', { name: 'Inspect Primary account' })).toBeTruthy();
});

it('offers whole-value copy only for edited Plain Text and restores the selected row after undo', () => {
  const fieldOperations = controls();
  const resolveSourceValue = vi.fn();
  const sensitive = new SensitiveValue('sample-literal-value');
  const onSelect = vi.fn();
  function Workspace() {
    const [committed, setCommitted] = useState(false);
    return (
      <AssetReviewQueue
        assets={[
          {
            ...origin,
            type: 'PLAIN-TEXT',
            plainTextValue: sensitive,
            schemaFields: [],
            unmapped: [],
            unmappedSourceFieldIds: [],
          },
          ...(committed ? [created] : []),
        ]}
        onSelect={onSelect}
        resolveSourceValue={resolveSourceValue}
        preservation={{
          coverage,
          noteSources: [],
          fieldOperations: {
            ...fieldOperations,
            canUndo: committed,
            commit: (preview) => {
              setCommitted(true);
              return fieldOperations.commit(preview);
            },
            undo: () => {
              setCommitted(false);
              return fieldOperations.undo();
            },
          },
        }}
      />
    );
  }
  render(<Workspace />);
  const fields = openFields();
  expect(fields.queryByRole('checkbox')).toBeNull();
  expect(fields.getByText(/no longer has individual field links/)).toBeTruthy();
  fireEvent.click(fields.getByRole('button', { name: 'Create a Plain Text copy' }));
  expect(fieldOperations.preview).toHaveBeenLastCalledWith(
    expect.objectContaining({ action: 'duplicate-text', fieldIds: [] }),
  );
  expect(document.body.textContent).not.toContain('sample-literal-value');
  expect(resolveSourceValue).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));
  expect(onSelect).toHaveBeenLastCalledWith(created);
  expect(document.activeElement).toBe(
    screen.getByRole('button', { name: 'Inspect New protected asset' }),
  );
  expect(screen.queryByText('Fields organized.')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Undo field changes' }));
  expect(fieldOperations.undo).toHaveBeenCalledOnce();
  expect(document.activeElement).toBe(
    screen.getByRole('button', { name: 'Inspect Primary account' }),
  );
  expect(screen.getByRole('status').textContent).toBe('Fields restored.');
});

it('only shows pending fields when typed siblings cover the other source fields', () => {
  const session = createEmptyImportSession('sibling-review');
  session.sources = [
    {
      id: 'file',
      kind: 'dotenv',
      name: 'Fixture',
      fileName: 'Fixture',
      importedAt: '',
      warnings: [],
    },
  ];
  session.rootNodeIds = ['entry'];
  const names = ['username', 'password', 'first_api_key', 'second_api_key', 'recovery_hint'];
  session.nodesById.entry = {
    id: 'entry',
    name: 'Integration',
    kind: 'entry',
    sourceId: 'file',
    parentNodeId: null,
    path: [],
    childNodeIds: [],
    fieldIds: names,
  };
  for (const name of names) {
    session.fieldsById[name] = {
      id: name,
      name,
      sourceId: 'file',
      parentNodeId: 'entry',
      sourcePath: [],
      metadata: {},
      value: new SensitiveValue(`synthetic-${name}`),
    };
  }
  function Workspace() {
    const [state, setState] = useState(createEmptyWorkspace);
    const workspace = useImporterWorkspace(session, state, setState);
    const account = workspace.assets.find(({ type }) => type === 'USER-PSWD')!;
    return (
      <AssetReviewQueue
        assets={workspace.assets}
        selectedId={account.id}
        readyToSelect={workspace.fieldOperations.canUndo}
        preservation={{
          coverage: workspace.coverage,
          noteSources: workspace.noteSources,
          fieldOperations: workspace.fieldOperations,
          onExcludeFields: workspace.excludeFields,
        }}
      />
    );
  }
  render(<Workspace />);
  expect(screen.queryByRole('button', { name: /Inspect .*additional fields/i })).toBeNull();
  const fields = openFields();
  expect(fields.queryByText(/Proposed in .* · API Key/i)).toBeNull();
  expect(fields.queryByText('username')).toBeNull();
  expect(fields.queryByRole('checkbox', { name: 'Select first_api_key' })).toBeNull();
  expect(fields.queryByRole('checkbox', { name: 'Select second_api_key' })).toBeNull();
  expect(fields.getByRole('checkbox', { name: 'Select recovery_hint' })).toBeTruthy();
  expect(fields.getByText('Unassigned field')).toBeTruthy();
  fireEvent.click(fields.getByRole('checkbox', { name: 'Select recovery_hint' }));
  fireEvent.click(fields.getByRole('button', { name: 'Create assets' }));
  expect(screen.getByRole('button', { name: 'Confirm' }).hasAttribute('disabled')).toBe(false);
  const single = within(screen.getByRole('dialog', { name: 'Create assets' }));
  expect((single.getByRole('textbox', { name: 'Asset name' }) as HTMLInputElement).value).toBe(
    'Integration — Additional 1',
  );
  fireEvent.click(single.getByRole('button', { name: 'Cancel' }));
  const reopenedFields = within(screen.getByRole('dialog', { name: /— Issues$/ }));
  expect(reopenedFields.getByText('1 selected')).toBeTruthy();
  fireEvent.click(reopenedFields.getByRole('button', { name: 'Create assets' }));
  const several = within(screen.getByRole('dialog', { name: 'Create assets' }));
  expect(several.getByText('1/1 field assigned')).toBeTruthy();
  expect(several.queryByRole('alert')).toBeNull();
  fireEvent.click(several.getByRole('button', { name: 'Add asset group' }));
  expect(
    several
      .getAllByRole<HTMLInputElement>('textbox', { name: 'Asset name' })
      .map(({ value }) => value),
  ).toEqual(['Integration — Additional 1', 'Integration — Additional 2']);

  fireEvent.click(several.getByRole('button', { name: 'Cancel' }));
  const issues = within(screen.getByRole('dialog', { name: /— Issues$/ }));
  expect(issues.getByText('1 selected')).toBeTruthy();
  fireEvent.click(issues.getByRole('button', { name: 'Exclude fields' }));
  fireEvent.click(screen.getByRole('button', { name: 'Confirm exclusion' }));
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(screen.queryByText('1 excluded · 0 skipped')).toBeNull();
  const undo = screen.getByRole('button', { name: 'Undo field changes' });
  expect(undo.closest('.importer-snackbar')).toBeTruthy();
  expect(undo.textContent).toBe('Undo');
  expect(undo.getAttribute('title')).toBe('Undo field changes');
  const guide = screen.getByRole('button', { name: 'Select all pending assets' });
  expect(guide.closest('.importer-snackbar--onboarding')).toBe(undo.closest('.importer-snackbar'));
  expect(screen.getByRole('status').textContent).toMatch(/^Almost there!/);
  expect(document.querySelectorAll('.importer-snackbar')).toHaveLength(1);
  expect(screen.getAllByRole('button', { name: 'Inspect Integration' })).toHaveLength(3);
  expect(screen.queryByRole('button', { name: 'View source field details' })).toBeNull();
  fireEvent.click(undo);
  expect(screen.queryByRole('button', { name: 'Select all pending assets' })).toBeNull();
  expect(openFields().getByRole('checkbox', { name: 'Select recovery_hint' })).toBeTruthy();
});

it('reserves assigned source IDs within a group without treating equal labels as equal fields', () => {
  const fieldOperations = controls();
  fieldOperations.schemaFields = () => [
    { key: 'secret.username', label: 'Username', required: true },
    { key: 'secret.password', label: 'Password', required: true },
  ];
  render(
    <AssetReviewQueue
      assets={[origin]}
      preservation={{ coverage, noteSources: [], fieldOperations }}
    />,
  );
  const issues = openFields();
  for (const checkbox of issues.getAllByRole('checkbox', { name: 'Select Recovery' })) {
    fireEvent.click(checkbox);
  }
  fireEvent.click(issues.getByRole('button', { name: 'Create assets' }));
  const editor = within(screen.getByRole('dialog', { name: 'Create assets' }));
  fireEvent.change(editor.getByRole('combobox', { name: 'Asset type' }), {
    target: { value: 'API-KEY' },
  });
  fireEvent.click(editor.getByRole('button', { name: 'Choose Username source field' }));
  const userChoices = editor.getAllByRole('button', { name: 'Map Username to Recovery' });
  expect(userChoices).toHaveLength(2);
  fireEvent.click(userChoices[0]!);
  fireEvent.click(editor.getByRole('button', { name: 'Choose Password source field' }));
  const passwordChoice = editor.getByRole('button', { name: 'Map Password to Recovery' });
  fireEvent.click(passwordChoice);
  expect(fieldOperations.preview.mock.lastCall?.[0].groups?.[0]?.fieldBindings).toEqual({
    'secret.username': 'r1',
    'secret.password': 'r2',
  });
  fireEvent.click(editor.getByRole('button', { name: 'Exclude Username field from this Asset' }));
  fireEvent.click(editor.getByRole('button', { name: 'Change Password source field' }));
  expect(editor.getAllByRole('button', { name: 'Map Password to Recovery' })).toHaveLength(2);
});

it('keeps structured group identity stable through type, name, and source edits', () => {
  const fieldOperations = controls();
  const value = 'synthetic API key value';
  const resolveSourceValue = vi.fn((_sourceId: string) => new SensitiveValue(value));
  render(
    <AssetReviewQueue
      assets={[origin]}
      resolveSourceValue={resolveSourceValue}
      preservation={{ coverage, noteSources: [], fieldOperations }}
    />,
  );
  const fields = openFields();
  fireEvent.click(fields.getByRole('checkbox', { name: 'Select Device' }));
  fireEvent.click(fields.getByRole('button', { name: 'Create assets' }));
  const dialog = within(screen.getByRole('dialog', { name: 'Create assets' }));
  fireEvent.change(dialog.getByRole('combobox', { name: 'Asset type' }), {
    target: { value: 'API-KEY' },
  });
  expect(dialog.getByText('API key *')).toBeTruthy();
  expect(dialog.queryByRole('button', { name: /^Reveal/ })).toBeNull();
  expect(dialog.getByRole('button', { name: 'Confirm' }).hasAttribute('disabled')).toBe(true);
  fireEvent.change(dialog.getByRole('textbox', { name: 'Asset name' }), {
    target: { value: 'Manual key' },
  });
  fireEvent.click(dialog.getByRole('button', { name: 'Choose API key source field' }));
  fireEvent.click(dialog.getByRole('button', { name: 'Map API key to Device' }));
  expect(fieldOperations.preview.mock.lastCall?.[0].groups).toEqual([
    {
      id: 'entry:ASSET-operation-0',
      nodeId: 'entry',
      type: 'API-KEY',
      name: 'Manual key',
      automaticName: false,
      fieldBindings: { 'secret.apiKey': 'device' },
    },
  ]);
  expect(dialog.getByRole('button', { name: 'Confirm' }).hasAttribute('disabled')).toBe(false);
  expect(resolveSourceValue).not.toHaveBeenCalled();
  fireEvent.click(dialog.getByRole('button', { name: 'Reveal API key value' }));
  expect(dialog.getByText(value)).toBeTruthy();
  expect(resolveSourceValue).toHaveBeenCalledWith('device');
  fireEvent.click(dialog.getByRole('button', { name: 'Exclude API key field from this Asset' }));
  expect(dialog.queryByText(value)).toBeNull();
});

it('maps fields within the current asset without overriding existing mappings', () => {
  const sibling = { ...origin, id: 'sibling', name: 'Same-entry account' };
  const fieldOperations = controls();
  const value = 'synthetic mapped password';
  const resolveSourceValue = vi.fn((_sourceId: string) => new SensitiveValue(value));
  const mapped = {
    ...updated,
    createdAssetIds: [],
    mappedFields: [{ assetId: origin.id, fieldKeys: ['secret.password'] }],
  };
  fieldOperations.commit.mockReturnValue(mapped);
  fieldOperations.preview.mockImplementation((request) =>
    makePreview({
      ...request,
      groups: request.groups ?? [
        {
          id: origin.id,
          nodeId: origin.sourceNodeId!,
          type: origin.type,
          name: origin.name,
          fieldBindings: {},
        },
      ],
    }),
  );
  render(
    <AssetReviewQueue
      assets={[origin, sibling]}
      resolveSourceValue={resolveSourceValue}
      preservation={{ coverage, noteSources: [], fieldOperations }}
    />,
  );
  const fields = openFields();
  fireEvent.click(fields.getByRole('checkbox', { name: 'Select Device' }));
  fireEvent.click(fields.getByRole('button', { name: 'Map fields' }));
  const dialog = within(screen.getByRole('dialog', { name: 'Map fields' }));
  expect(dialog.getByText('Primary account')).toBeTruthy();
  expect(dialog.getByRole('heading', { name: 'Username and Password fields' })).toBeTruthy();
  expect(dialog.queryByText('Same-entry account')).toBeNull();
  expect(dialog.queryByRole('combobox', { name: 'Target asset' })).toBeNull();
  expect(dialog.queryByRole('heading', { name: 'Where this applies' })).toBeNull();
  expect(dialog.queryByText('Username')).toBeNull();
  expect(dialog.queryByText('Already mapped in this asset')).toBeNull();
  expect(dialog.getByText('0/1 field mapped')).toBeTruthy();
  expect(dialog.getByRole('button', { name: 'Save mappings' }).hasAttribute('disabled')).toBe(true);
  expect(dialog.queryByRole('button', { name: 'Choose Username source field' })).toBeNull();
  expect(fieldOperations.preview).toHaveBeenLastCalledWith({
    sourceAssetId: origin.id,
    fieldIds: ['device'],
    action: 'move',
    targetAssetId: origin.id,
  });
  fireEvent.click(dialog.getByRole('button', { name: 'Choose Password source field' }));
  fireEvent.click(dialog.getByRole('button', { name: 'Map Password to Device' }));
  expect(dialog.getByText('1/1 field mapped')).toBeTruthy();
  expect(dialog.getByRole('button', { name: 'Change Password source field' })).toBeTruthy();
  expect(dialog.queryByText(value)).toBeNull();
  expect(resolveSourceValue).not.toHaveBeenCalled();
  fireEvent.click(dialog.getByRole('button', { name: 'Reveal Password value' }));
  expect(dialog.getByText(value)).toBeTruthy();
  expect(resolveSourceValue).toHaveBeenCalledWith('device');
  expect(fieldOperations.commit).not.toHaveBeenCalled();
  fireEvent.click(dialog.getByRole('button', { name: 'Save mappings' }));
  expect(fieldOperations.commit).toHaveBeenCalledOnce();
  const password = screen.getByText('Password *').closest<HTMLElement>('[data-review-field]')!;
  expect(password.classList.contains('asset-review-field-highlight')).toBe(true);
  expect(document.activeElement).toBe(password);
});

it('reveals one issue field by source ID without changing the selection', () => {
  const value = 'https://example.test/recovery';
  const resolveSourceValue = vi.fn((_sourceId: string) => new SensitiveValue(value));
  render(
    <AssetReviewQueue
      assets={[origin]}
      resolveSourceValue={resolveSourceValue}
      preservation={{ coverage, noteSources: [], fieldOperations: controls() }}
    />,
  );
  const issues = openFields();
  const recoveryToggles = issues.getAllByRole('button', { name: 'Reveal Recovery value' });
  expect(issues.queryByText(value)).toBeNull();
  expect(resolveSourceValue).not.toHaveBeenCalled();

  fireEvent.click(recoveryToggles[1], { ctrlKey: true });
  expect(resolveSourceValue).toHaveBeenCalledWith('r2');
  expect(resolveSourceValue.mock.calls.every(([id]) => id === 'r2')).toBe(true);
  expect(issues.getByText(value)).toBeTruthy();
  expect(issues.getByText('0 selected')).toBeTruthy();
  fireEvent.click(issues.getByRole('button', { name: 'Hide Recovery value' }));
  expect(issues.queryByText(value)).toBeNull();

  fireEvent.click(issues.getByRole('button', { name: 'Reveal Device value' }));
  fireEvent.click(issues.getByRole('button', { name: 'Close Primary account — Issues' }));
  expect(openFields().queryByText(value)).toBeNull();
});

it('keeps included Plain Text fields out of Issues and Select all', () => {
  const fieldOperations = controls();
  const source = {
    ...created,
    name: 'Protected source',
    schemaFields: [],
    unmappedSourceFieldIds: ['r1', 'r2'],
    plainTextSources: [{ id: 'device', name: 'Device' }],
  };
  render(
    <AssetReviewQueue
      assets={[source, origin]}
      preservation={{ coverage, noteSources: [], fieldOperations }}
    />,
  );
  const issues = openFields();
  expect(issues.queryByRole('checkbox', { name: 'Select Device' })).toBeNull();
  expect(issues.getAllByText('Unassigned field')).toHaveLength(2);
  fireEvent.click(issues.getByRole('checkbox', { name: 'Select all 2 fields' }));
  expect((issues.getByRole('button', { name: 'Map fields' }) as HTMLButtonElement).disabled).toBe(
    true,
  );
  fireEvent.click(issues.getByRole('button', { name: 'Create assets' }));
  expect(fieldOperations.preview).toHaveBeenLastCalledWith(
    expect.objectContaining({ fieldIds: ['r1', 'r2'] }),
  );
});

it('reveals values on demand in the global Fields with issues dialog', () => {
  const value = 'https://example.test/device';
  const resolveSourceValue = vi.fn((_sourceId: string) => new SensitiveValue(value));
  render(
    <AssetReviewQueue
      assets={[origin]}
      resolveSourceValue={resolveSourceValue}
      preservation={{ coverage, noteSources: [], fieldOperations: controls() }}
    />,
  );
  const openGlobalIssues = () => {
    fireEvent.click(screen.getByRole('button', { name: 'View source field details' }));
    return within(screen.getByRole('dialog', { name: 'Fields with issues' }));
  };

  const issues = openGlobalIssues();
  expect(issues.queryByText(value)).toBeNull();
  expect(resolveSourceValue).not.toHaveBeenCalled();
  expect(issues.queryByRole('button', { name: 'Reveal Excluded value' })).toBeNull();
  fireEvent.click(issues.getByRole('button', { name: 'Reveal Device value' }), { ctrlKey: true });
  expect(issues.getByText(value)).toBeTruthy();
  expect(issues.getByText('0 selected')).toBeTruthy();
  expect(resolveSourceValue.mock.calls.every(([id]) => id === 'device')).toBe(true);

  fireEvent.click(issues.getByRole('button', { name: 'Close Fields with issues' }));
  expect(openGlobalIssues().queryByText(value)).toBeNull();
});

it.each(['asset', 'global'])('reveals the complete Plain Text preview in Create assets from %s Issues', (entry) => {
  const resolveSourceValue = vi.fn((id: string) => new SensitiveValue(`synthetic ${id} value`));
  const fieldOperations = controls();
  fieldOperations.preview.mockImplementation((request) => ({
    ...makePreview(request),
    assets: [{
      ...created,
      id: 'entry:ASSET-operation-0',
      plainTextSources: [
        { id: 'r1', name: 'Recovery' },
        { id: 'device', name: 'Device' },
      ],
    }],
    entries: request.entries?.map((item) => ({
      ...item,
      nodeId: 'entry',
      sourceId: 'file',
      name: origin.name,
    })),
  }));
  render(
    <AssetReviewQueue
      assets={[origin]}
      sourceFiles={[{ id: 'file', name: 'Alpha' }]}
      resolveSourceValue={resolveSourceValue}
      preservation={{ coverage, noteSources: [], fieldOperations }}
    />,
  );
  fireEvent.click(
    screen.getByRole('button', {
      name: entry === 'asset' ? 'View asset issues' : 'View source field details',
    }),
  );
  const issues = within(
    screen.getByRole('dialog', {
      name: entry === 'asset' ? 'Primary account — Issues' : 'Fields with issues',
    }),
  );
  fireEvent.click(issues.getByRole('checkbox', { name: /^(Select Device|Device from Alpha)$/ }));
  fireEvent.click(issues.getAllByRole('checkbox', { name: /^(Select Recovery|Recovery from Alpha)$/ })[0]);
  fireEvent.click(issues.getByRole('button', { name: 'Create assets' }));

  const draft = within(screen.getByRole('dialog', { name: 'Create assets' }));
  const preview = within(draft.getByText('Plain text secret').closest<HTMLElement>('.asset-schema-secret-region')!);
  expect(preview.getByText('•••••••')).toBeTruthy();
  expect(draft.queryByRole('button', { name: 'Reveal Device value' })).toBeNull();
  expect(resolveSourceValue).not.toHaveBeenCalled();
  const previewCalls = fieldOperations.preview.mock.calls.length;
  fireEvent.click(preview.getByRole('button', { name: 'Reveal Plain text secret value' }));
  expect(preview.getByText('Recovery: synthetic r1 value Device: synthetic device value')).toBeTruthy();
  expect(resolveSourceValue.mock.calls).toEqual([['r1'], ['device']]);
  expect(fieldOperations.preview).toHaveBeenCalledTimes(previewCalls);
  expect(fieldOperations.commit).not.toHaveBeenCalled();
  fireEvent.click(preview.getByRole('button', { name: 'Hide Plain text secret value' }));
  expect(preview.getByText('•••••••')).toBeTruthy();
});

it('keeps proposed fields out of the review organization and exclusion choices', () => {
  const fieldOperations = controls();
  const onExcludeFields = vi.fn(() => ({ changedIds: ['user'], skippedIds: [] }));
  render(
    <AssetReviewQueue
      assets={[origin]}
      sourceFiles={[{ id: 'file', name: 'Alpha' }]}
      preservation={{ coverage, noteSources: [], fieldOperations, onExcludeFields }}
    />,
  );
  fireEvent.click(screen.getByRole('button', { name: 'View source field details' }));
  const details = within(screen.getByRole('dialog', { name: 'Fields with issues' }));
  expect(details.queryByRole('checkbox', { name: 'Username from Alpha' })).toBeNull();
  fireEvent.click(details.getByRole('checkbox', { name: 'Device from Alpha' }));
  expect(
    (details.getByRole('button', { name: 'Exclude fields' }) as HTMLButtonElement).disabled,
  ).toBe(false);
  expect(fieldOperations.preview).not.toHaveBeenCalled();
  expect(
    (details.getByRole('button', { name: 'Create assets' }) as HTMLButtonElement).disabled,
  ).toBe(false);
  fireEvent.click(details.getByRole('button', { name: 'Create assets' }));
  expect(fieldOperations.preview).toHaveBeenLastCalledWith(
    expect.objectContaining({ fieldIds: ['device'] }),
  );
});

it('opens included fields directly for plain text assets with only parser warnings', () => {
  const asset: ReviewAsset = {
    ...origin,
    type: 'PLAIN-TEXT',
    status: 'suggested',
    unmapped: [],
    unmappedSourceFieldIds: [],
    schemaFields: [{ key: 'secret.text', label: 'Plain text secret', required: true }],
    plainTextSources: [
      { id: 'pin', name: 'Access: PIN' },
      { id: 'tag', name: 'Access: Asset tag' },
    ],
  };
  const included: SourceCoverage = {
    ready: true,
    diagnostics: [
      {
        sourceId: 'file',
        entryId: 'entry',
        code: 'settings',
        kind: 'skipped',
        message: 'Source settings were omitted.',
        count: 3,
      },
    ],
    fields: ['pin', 'tag'].map((id) => ({
      id,
      name: id === 'pin' ? 'Access: PIN' : 'Access: Asset tag',
      sourceId: 'file',
      nodeId: 'entry',
      status: 'protected',
      destinations: [{ assetId: asset.id, fieldId: 'secret.text', valid: true }],
    })),
  };
  render(
    <AssetReviewQueue
      assets={[asset]}
      preservation={{ coverage: included, noteSources: [], fieldOperations: controls() }}
    />,
  );
  fireEvent.click(screen.getByRole('button', { name: 'View included fields' }));
  const fields = within(screen.getByRole('dialog', { name: 'Primary account — Included fields' }));
  expect(fields.queryByText('Source settings were omitted.')).toBeNull();
  expect(fields.getByText(/These fields are already included in this asset/)).toBeTruthy();
  expect(fields.getByRole('checkbox', { name: 'Select Access: PIN' })).toBeTruthy();
  expect(fields.queryByText('Unassigned field')).toBeNull();
});

it('previews the protected text for the nested KeePass fixture from global Issues', async () => {
  const fileName = 'Northstar-Commerce-Nested-Vault-DEMO.kdbx';
  const bytes = await readFile(`tests/fixtures/sample-imports/realistic/${fileName}`);
  const parsed = await new VaultFileImportParser().parse({
    fileName,
    data: Uint8Array.from(bytes).buffer,
    secrets: { password: 'demo-password' },
  });
  const session = createEmptyImportSession('northstar');
  session.sources = [parsed.source];
  session.rootNodeIds = parsed.nodes.filter(({ parentNodeId }) => parentNodeId === null).map(({ id }) => id);
  session.nodesById = Object.fromEntries(parsed.nodes.map((node) => [node.id, node]));
  session.fieldsById = Object.fromEntries(parsed.fields.map((field) => [field.id, field]));
  function Workspace() {
    const [state, setState] = useState(createEmptyWorkspace);
    const workspace = useImporterWorkspace(session, state, setState);
    return (
      <AssetReviewQueue
        assets={workspace.assets}
        sourceFiles={[{ id: parsed.source.id, name: fileName }]}
        resolveSourceValue={workspace.resolveSourceValue}
        preservation={{
          coverage: workspace.coverage,
          noteSources: workspace.noteSources,
          fieldOperations: workspace.fieldOperations,
        }}
      />
    );
  }
  render(<Workspace />);
  fireEvent.click(screen.getByRole('button', { name: 'View source field details' }));
  const issues = within(screen.getByRole('dialog', { name: 'Fields with issues' }));
  fireEvent.click(issues.getByRole('checkbox', { name: /^Escalation queue from / }));
  fireEvent.click(issues.getByRole('checkbox', { name: /^Recovery contact from / }));
  fireEvent.click(issues.getByRole('button', { name: 'Create assets' }));

  const draft = within(screen.getByRole('dialog', { name: 'Create assets' }));
  expect(draft.getByRole('button', { name: 'Confirm' }).hasAttribute('disabled')).toBe(false);
  const previewCard = draft.getByText('Plain text secret').closest<HTMLElement>('.asset-schema-secret-region')!;
  const preview = within(previewCard);
  expect(preview.getByText('•••••••')).toBeTruthy();
  expect(draft.queryByRole('button', { name: 'Reveal Escalation queue value' })).toBeNull();
  const reveal = preview.getByRole('button', { name: 'Reveal Plain text secret value' });
  fireEvent.click(reveal);
  const entry = parsed.nodes.find(({ name }) => name === 'Gateway failover operator')!;
  const sourceFields = entry.fieldIds
    .map((id) => session.fieldsById[id])
    .filter(({ name }) => /^(extra:)?(Escalation queue|Recovery contact)$/i.test(name));
  expect(sourceFields).toHaveLength(2);
  const expected = sourceFields
    .map(({ name, value }) => `${name.replace(/^extra:/i, '')}: ${value.reveal()}`)
    .join('\n');
  expect(previewCard.textContent?.includes(expected)).toBe(true);
  fireEvent.click(preview.getByRole('button', { name: 'Hide Plain text secret value' }));
  expect(previewCard.textContent?.includes(expected)).toBe(false);
});
