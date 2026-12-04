import {
  act,
  cleanup,
  fireEvent,
  render,
  renderHook,
  screen,
  within,
} from '@testing-library/react';
import { createRef } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import {
  AssetReviewQueue,
  type ReviewAsset,
  type ReviewRecoveryHandle,
} from '@modules/importer-preview/AssetReviewQueue';
import { useReviewList } from '@modules/importer-preview/AssetReviewQueue/hooks/use-review-list';
import { ImporterFlow } from '@modules/importer-preview/ImporterFlow';
import { getReviewBlockers } from '@modules/importer-preview/AssetReviewQueue/review-blockers';
import type { ImportReviewControls } from '@modules/importer-preview/AssetReviewQueue/import-review-controls';
import type {
  ImportCoverage,
  SourceCoverageField,
} from '@modules/importer-preview/AssetReviewQueue/types';

afterEach(cleanup);

const asset = (id: string, props: Partial<ReviewAsset> = {}): ReviewAsset => ({
  id,
  name: id,
  source: 'Alpha',
  sourceId: 'alpha',
  sourceNodeId: id,
  status: 'accepted',
  type: 'USER-PSWD',
  rationale: '',
  alternatives: [],
  mapped: [],
  unmapped: [],
  ...props,
});
const note: NonNullable<ReviewAsset['note']> = {
  sourceFieldId: 'native-note',
  destination: 'protected',
  explicit: false,
  inherited: false,
  publicAllowed: true,
};
const field = (
  id: string,
  nodeId: string,
  status: SourceCoverageField['status'] = 'pending',
): SourceCoverageField => ({
  id,
  sourceId: 'alpha',
  nodeId,
  name: id,
  status,
  destinations: [],
});
const coverage = (...fields: SourceCoverageField[]): ImportCoverage => ({
  fields,
  diagnostics: [],
  ready: fields.every(({ status }) => status !== 'pending' && status !== 'invalid'),
});
const result = { changedIds: [], skippedIds: [] };
const button = (name: string) => screen.getByRole('button', { name });
const click = (name: string) => fireEvent.click(button(name));

it('counts unique unchosen notes and real destination gaps across all assets', () => {
  const assets = [
    asset('Alpha', { note }),
    asset('Alpha-copy', { note }),
    asset('Hidden', { status: 'excluded', note: { ...note, sourceFieldId: 'excluded-asset' } }),
    asset('Explicit-public', {
      note: { ...note, sourceFieldId: 'public', explicit: true, destination: 'asset-notes' },
    }),
    asset('Explicit-private', { note: { ...note, sourceFieldId: 'private', explicit: true } }),
    asset('Excluded-field', { note: { ...note, sourceFieldId: 'excluded-field' } }),
    asset('Proposed', {
      status: 'suggested',
      schemaFields: [{ key: 'secret.password', label: 'Password', sourceFieldId: 'proposed' }],
    }),
  ];
  expect(
    getReviewBlockers(
      assets,
      coverage(
        field('native-note', 'Alpha'),
        field('token', 'Alpha'),
        field('bad', 'Alpha', 'invalid'),
        field('excluded-field', 'Excluded-field', 'excluded'),
        field('excluded-asset', 'Hidden', 'excluded'),
        field('proposed', 'Proposed'),
      ),
    ),
  ).toEqual({ pendingFieldCount: 1, invalidFieldCount: 1, pendingNoteCount: 1, undecidedCount: 1 });
});

it('opens global notes across source filters and waits for an explicit choice', () => {
  const recoveryRef = createRef<ReviewRecoveryHandle>();
  const onSetSourceNoteDestination = vi.fn(() => result);
  const preservation: ImportReviewControls = {
    coverage: coverage(field('native-note', 'Alpha')),
    noteSources: [
      { sourceId: 'alpha', sourceName: 'Alpha', fieldCount: 1, destination: 'protected' },
      { sourceId: 'beta', sourceName: 'Beta', fieldCount: 1, destination: 'protected' },
    ],
    onSetSourceNoteDestination,
  };
  render(
    <AssetReviewQueue
      assets={[
        asset('Alpha', { note, status: 'excluded' }),
        asset('Beta', { sourceId: 'beta', source: 'Beta' }),
      ]}
      preservation={preservation}
      recoveryRef={recoveryRef}
    />,
  );
  fireEvent.change(screen.getByLabelText('Source'), { target: { value: 'beta' } });
  act(() => recoveryRef.current?.resolve());
  const dialog = screen.getByRole('dialog', { name: 'Choose notes destination' });
  expect(
    within(dialog).getByRole('radiogroup', { name: 'Notes destination · All sources · 2 fields' }),
  ).toBeTruthy();
  expect(onSetSourceNoteDestination).not.toHaveBeenCalled();
  fireEvent.click(within(dialog).getByRole('radio', { name: 'As secret' }));
  expect(onSetSourceNoteDestination).toHaveBeenCalledWith(null, 'protected');
  fireEvent.change(screen.getByLabelText('Source'), { target: { value: 'beta' } });
  fireEvent.change(screen.getByLabelText('Source'), { target: { value: 'all' } });
  expect(screen.queryByRole('dialog', { name: 'Choose notes destination' })).toBeNull();
});

it('reveals undecided assets globally, then opens the unresolved fields', () => {
  const recoveryRef = createRef<ReviewRecoveryHandle>();
  const accepted = asset('Alpha');
  const undecided = asset('Beta', { status: 'suggested', sourceId: 'beta', source: 'Beta' });
  const onSelect = vi.fn();
  const pending = field('orphan', 'no-asset');
  const invalid = field('bad', 'no-asset', 'invalid');
  const props = { recoveryRef, onSelect, onReviewAssets: () => result };
  const view = render(
    <AssetReviewQueue
      {...props}
      assets={[accepted, undecided]}
      preservation={{ coverage: coverage(), noteSources: [] }}
    />,
  );
  fireEvent.change(screen.getByLabelText('Source'), { target: { value: 'alpha' } });
  act(() => recoveryRef.current?.resolve());
  expect(onSelect).toHaveBeenLastCalledWith(undecided);
  expect(screen.queryByRole('dialog')).toBeNull();

  click('All 2');
  fireEvent.click(screen.getByRole('checkbox', { name: 'Select Beta' }));
  expect(screen.getByText('1 selected')).toBeTruthy();
  act(() => recoveryRef.current?.resolve());
  expect(button('To review 1').getAttribute('aria-pressed')).toBe('true');
  expect(screen.queryByText('1 selected')).toBeNull();

  click('Select all');
  act(() => recoveryRef.current?.resolve());
  expect(screen.getByText('1 selected')).toBeTruthy();

  for (const fields of [[pending, invalid], [pending]]) {
    view.rerender(
      <AssetReviewQueue
        {...props}
        assets={[accepted]}
        preservation={{ coverage: coverage(...fields), noteSources: [] }}
      />,
    );
    act(() => recoveryRef.current?.resolve());
    const dialog = within(screen.getByRole('dialog', { name: 'Fields with issues' }));
    for (const { name } of fields) expect(dialog.getByText(name)).toBeTruthy();
    expect(Boolean(dialog.queryByText('bad'))).toBe(fields.includes(invalid));
    click('Close Fields with issues');
  }
});

it('guides asset selection once only the import decisions remain', () => {
  const keep = asset('Keep', { status: 'suggested' });
  const leaveOut = asset('Leave out', { status: 'suggested' });
  render(
    <ImporterFlow
      initialStage="assets"
      files={[{ id: 'alpha', name: 'Alpha', format: 'JSON', entries: 2, status: 'imported' }]}
      assets={[keep, leaveOut]}
      unassigned={[]}
      plans={[]}
      checklist={[]}
    />,
  );

  const snackbar = () => document.querySelector('.importer-snackbar');
  expect(snackbar()?.textContent).toContain('Almost there!');
  expect(snackbar()?.querySelector('.importer-snackbar-action-arrow')).toBeTruthy();
  expect(screen.queryByText('Accept or exclude 2 assets to continue')).toBeNull();
  expect(button('Continue').getAttribute('aria-disabled')).toBe('true');
  expect(button('To review 2').getAttribute('aria-pressed')).toBe('true');
  fireEvent.click(within(snackbar()!).getByRole('button', { name: 'Select all pending assets' }));
  expect(snackbar()).toBeNull();
  const checkbox = screen.getByRole<HTMLInputElement>('checkbox', { name: 'Select Keep' });
  const leaveOutCheckbox = screen.getByRole<HTMLInputElement>('checkbox', { name: 'Select Leave out' });
  expect(document.activeElement).toBe(checkbox);
  expect(checkbox.checked).toBe(true);
  expect(leaveOutCheckbox.checked).toBe(true);
  expect(button('Accepted 0')).toBeTruthy();
  fireEvent.click(leaveOutCheckbox);
  click('Accept selected');
  expect(button('Accepted 1')).toBeTruthy();
  click('Accepted 1');
  expect(screen.queryByText('Accept or exclude 1 asset to continue')).toBeNull();
  click('Dismiss notification');
  expect(screen.getByText('Accept or exclude 1 asset to continue')).toBeTruthy();
  expect(button('Continue').getAttribute('aria-disabled')).toBe('true');
  click('Select all pending assets');
  expect(button('To review 1').getAttribute('aria-pressed')).toBe('true');
  expect(
    screen.getByRole<HTMLInputElement>('checkbox', { name: 'Select Leave out' }).checked,
  ).toBe(true);
  click('Exclude selected');
  expect(screen.queryByText(/Almost there!/)).toBeNull();
  expect(button('Continue').getAttribute('aria-disabled')).not.toBe('true');
  expect(screen.getByText('Asset review complete')).toBeTruthy();
  expect(screen.getByText('1 asset accepted for import.')).toBeTruthy();
  expect(snackbar()?.textContent).toContain('Your assets are ready to import');
  expect(button('Undo').closest('.importer-snackbar')).toBe(snackbar());
  expect(document.querySelectorAll('.importer-snackbar')).toHaveLength(1);
  click('View accepted');
  expect(button('Accepted 1').getAttribute('aria-pressed')).toBe('true');
  expect(button('Inspect Keep')).toBeTruthy();
  expect(snackbar()?.querySelector('.importer-snackbar-action-arrow')).toBeTruthy();
  click('Continue to create plans');
  expect(screen.getByText('Step 3 of 4')).toBeTruthy();
});

it('blocks Continue when all assets are excluded until one is restored and accepted', () => {
  render(
    <ImporterFlow
      initialStage="assets"
      files={[{ id: 'alpha', name: 'Alpha', format: 'JSON', entries: 2, status: 'imported' }]}
      assets={[
        asset('Restore me', { status: 'excluded' }),
        asset('Leave out', { status: 'excluded' }),
      ]}
      unassigned={[]}
      plans={[]}
      checklist={[]}
    />,
  );

  click('Accepted 0');
  expect(button('Continue').getAttribute('aria-disabled')).toBe('true');
  click('Continue');
  expect(screen.getByText('Step 2 of 4')).toBeTruthy();
  expect(screen.getByText('Restore and accept at least one asset to continue.')).toBeTruthy();
  click('View excluded assets');
  expect(button('Excluded 2').getAttribute('aria-pressed')).toBe('true');
  fireEvent.click(screen.getByRole('checkbox', { name: 'Select Restore me' }));
  click('Restore selected');
  expect(button('Continue').getAttribute('aria-disabled')).toBe('true');
  click('To review 1');
  fireEvent.click(screen.getByRole('checkbox', { name: 'Select Restore me' }));
  click('Accept selected');
  expect(button('Excluded 1')).toBeTruthy();
  expect(button('Continue').getAttribute('aria-disabled')).not.toBe('true');
  click('Continue');
  expect(screen.getByText('Step 3 of 4')).toBeTruthy();
});

it('opens the global With issues filter from the review footer', () => {
  const acceptedWithIssue = asset('Needs a field', { unmappedSourceFieldIds: ['token'] });
  const readyToReview = asset('Ready', { status: 'suggested', sourceId: 'beta', source: 'Beta' });
  render(
    <ImporterFlow
      initialStage="assets"
      files={[]}
      assets={[acceptedWithIssue, readyToReview]}
      unassigned={[]}
      plans={[]}
      checklist={[]}
      preservation={{ coverage: coverage(field('token', acceptedWithIssue.id)), noteSources: [] }}
    />,
  );
  fireEvent.change(screen.getByLabelText('Source'), { target: { value: 'beta' } });
  expect(screen.getByText(/Accept or exclude 1 asset to continue/)).toBeTruthy();
  expect(screen.queryByText(/Almost there!/)).toBeNull();
  expect(button('Review issues').closest('.importer-flow-recovery.is-highlighted')).toBeNull();
  click('Review issues');
  expect(screen.getByRole('heading', { name: 'Assets with issues (1)' })).toBeTruthy();
  expect(button('Inspect Needs a field')).toBeTruthy();
  expect(
    within(button('Inspect Needs a field')).getByLabelText('Issues').classList.contains('is-danger'),
  ).toBe(true);
  expect(button('View asset issues').textContent).toContain('Issues (1)');
  expect(button('View asset issues').textContent).not.toContain('Accepted');
  expect(screen.queryByRole('button', { name: 'Inspect Ready' })).toBeNull();
  expect(screen.getByRole<HTMLSelectElement>('combobox', { name: 'Filter assets' }).value).toBe(
    'issues',
  );
  click('View asset issues');
  const dialog = within(screen.getByRole('dialog', { name: 'Needs a field — Issues' }));
  expect(dialog.getByText('This asset is accepted.')).toBeTruthy();
});

it('opens actual issues on accepted assets without changing the bulk selection', () => {
  const warningOnly = asset('Warning only', { unmapped: ['old hint'] });
  const real = asset('Needs a field', { unmappedSourceFieldIds: ['token'] });
  const ignored = asset('Ignored', { status: 'excluded', unmapped: ['skipped hint'] });
  const onSelect = vi.fn();
  const sourceCoverage = {
    ...coverage(field('token', real.id)),
    diagnostics: [
      {
        sourceId: 'alpha',
        entryId: warningOnly.id,
        kind: 'unsupported' as const,
        code: 'attachment',
        message: 'Attachment unsupported',
        count: 1,
      },
    ],
  };
  render(
    <AssetReviewQueue
      onSelect={onSelect}
      onReviewAssets={() => result}
      assets={[warningOnly, real, ignored]}
      preservation={{ coverage: sourceCoverage, noteSources: [] }}
    />,
  );
  const selected = screen.getByRole<HTMLInputElement>('checkbox', { name: 'Select Warning only' });
  const target = screen.getByRole<HTMLInputElement>('checkbox', { name: 'Select Needs a field' });
  fireEvent.click(selected);
  click('Inspect Needs a field');
  expect(onSelect).toHaveBeenLastCalledWith(real);
  click('View asset issues');
  const dialog = within(screen.getByRole('dialog', { name: 'Needs a field — Issues' }));
  expect(dialog.getByText('token')).toBeTruthy();
  expect(selected.checked).toBe(true);
  expect(target.checked).toBe(false);
  click('Close Needs a field — Issues');
});

it('finds accepted assets with pending fields in a thousand-entry source', () => {
  const assets = Array.from({ length: 1000 }, (_, index) =>
    asset(`entry-${index}`, {
      unmappedSourceFieldIds: [`field-${index}`],
    }),
  );
  const fields = assets.map(({ id }, index) =>
    field(`field-${index}`, id, index === 999 ? 'pending' : 'mapped'),
  );
  const preserved = coverage(...fields);
  const { result } = renderHook(() => useReviewList(assets, [], preserved));
  expect(result.current.exceptionCounts.issues).toBe(1);
  act(() => result.current.setException('issues'));
  expect(result.current.visible.map(({ id }) => id)).toEqual(['entry-999']);
});
