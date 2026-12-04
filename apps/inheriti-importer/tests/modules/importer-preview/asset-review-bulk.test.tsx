import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { AssetReviewQueue, type ReviewAsset } from '@modules/importer-preview/AssetReviewQueue';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const asset = (id: string, overrides: Partial<ReviewAsset> = {}): ReviewAsset => ({
  id,
  name: id,
  type: 'USER-PSWD',
  status: 'suggested',
  rationale: 'Matched',
  mapped: ['Password'],
  unmapped: [],
  source: 'accounts.csv',
  sourceId: 'accounts',
  alternatives: [],
  ...overrides,
});
const stayed = { changedIds: [], skippedIds: [] };
const list = () => screen.getByRole('region', { name: 'Asset review list' });
const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
const check = (name: string) => screen.getByRole<HTMLInputElement>('checkbox', { name });

it('keeps an explicit undo shortcut without replaying an old batch notice on remount', () => {
  const onUndoReviewBatch = vi.fn(() => ({ changedIds: ['Alpha'], skippedIds: [] }));
  const props = {
    assets: [asset('Alpha', { status: 'accepted' })],
    canUndoReviewBatch: true,
    onUndoReviewBatch,
  };
  const view = render(<AssetReviewQueue {...props} />);
  expect(screen.getByRole('status').textContent).toBe('');
  view.unmount();
  render(<AssetReviewQueue {...props} />);
  expect(screen.getByRole('status').textContent).toBe('');
  expect(onUndoReviewBatch).not.toHaveBeenCalled();
  fireEvent.keyDown(list(), { key: 'z', ctrlKey: true });
  expect(onUndoReviewBatch).toHaveBeenCalledOnce();
  expect(screen.getByRole('status').textContent).toBe('1 asset restored');
});

it('keeps restore feedback and undo briefly across tab changes', () => {
  vi.useFakeTimers();
  const excluded = asset('Alpha', { status: 'excluded' });
  const pending = asset('Alpha');
  const onReviewAssets = vi.fn(() => ({ changedIds: [excluded.id], skippedIds: [] }));
  const onUndoReviewBatch = vi.fn(() => ({ changedIds: [excluded.id], skippedIds: [] }));
  const review = (item: ReviewAsset) => (
    <AssetReviewQueue
      assets={[item]}
      onReviewAssets={onReviewAssets}
      onUndoReviewBatch={onUndoReviewBatch}
    />
  );
  const view = render(review(excluded));
  click('Excluded 1');
  fireEvent.click(check('Select Alpha'));
  click('Restore selected');
  expect(screen.getByRole('status').textContent).toBe('1 asset restored to review');
  expect(document.querySelector('.asset-review-selection')).toBeNull();
  view.rerender(review(pending));
  act(() => vi.advanceTimersByTime(4000));
  click('To review 1');
  expect(screen.getByRole('status').textContent).toBe('1 asset restored to review');
  expect(screen.getByRole('button', { name: 'Undo', exact: true }).closest('.importer-snackbar')).toBeTruthy();
  act(() => vi.advanceTimersByTime(4000));
  expect(screen.queryByRole('button', { name: 'Undo', exact: true })).toBeNull();
});

it('announces an individual review action only after it succeeds', () => {
  const onAction = vi.fn().mockReturnValueOnce(false).mockReturnValueOnce(true);
  render(<AssetReviewQueue assets={[asset('Alpha')]} onAction={onAction} />);
  click('Accept');
  expect(screen.getByRole('status').textContent).toBe('');
  click('Accept');
  expect(screen.getByRole('status').textContent).toBe('Asset accepted');
  expect(screen.queryByRole('button', { name: 'Undo', exact: true })).toBeNull();
});

it('clears selection with Escape in an editor without moving focus or reviewing typed shortcuts', () => {
  const onAction = vi.fn();
  render(
    <AssetReviewQueue
      assets={[asset('Alpha')]}
      onAction={onAction}
      onReviewAssets={() => stayed}
    />,
  );
  fireEvent.click(check('Select Alpha'));
  click('Search assets');
  const input = screen.getByRole('textbox', { name: 'Search assets' });
  input.focus();
  fireEvent.keyDown(input, { key: 'Escape' });
  expect(document.activeElement).toBe(input);
  expect(check('Select Alpha').checked).toBe(false);
  fireEvent.keyDown(input, { key: 'x' });
  expect(onAction).not.toHaveBeenCalled();
});

it('renders only the first 100 rows but selects every matching asset from the list', () => {
  const assets = Array.from({ length: 1_000 }, (_, index) => asset(`Account ${index}`));
  assets.push(asset('Different source', { source: 'other.csv', sourceId: 'other' }));
  const onReviewAssets = vi.fn(() => stayed);
  const { container } = render(
    <AssetReviewQueue assets={assets} onReviewAssets={onReviewAssets} />,
  );
  fireEvent.change(screen.getByLabelText('Filter by source'), { target: { value: 'accounts' } });
  expect(within(list()).getAllByRole('checkbox')).toHaveLength(100);
  expect(screen.queryByLabelText('Inspect Account 999')).toBeNull();
  fireEvent.keyDown(window, { key: 'a', ctrlKey: true });
  expect(screen.queryByText('1000 selected')).toBeNull();
  click('Select all');
  expect(screen.getByText('1000 selected')).toBeTruthy();
  click('Deselect all');
  expect(screen.queryByText('1000 selected')).toBeNull();
  fireEvent.keyDown(list(), { key: 'a', ctrlKey: true });
  expect(screen.getByText('1000 selected')).toBeTruthy();
  const card = container.querySelector('.asset-review-selection')!;
  expect(card.previousElementSibling).toBe(list());
  click('Accept selected');
  expect(onReviewAssets).toHaveBeenCalledWith('accept', assets.slice(0, 1000));
  click('Show more assets');
  expect(within(list()).getAllByRole('checkbox')).toHaveLength(100);
  expect(screen.getByLabelText('Inspect Account 100')).toBeTruthy();
  expect(screen.queryByLabelText('Inspect Account 0')).toBeNull();
  click('Previous assets');
  expect(screen.getByLabelText('Inspect Account 0')).toBeTruthy();
});

it('inspects the latest asset and callback after the same rows are projected again', () => {
  const initial = asset('Alpha');
  const onSelect = vi.fn();
  const view = render(<AssetReviewQueue assets={[initial]} onSelect={onSelect} />);
  click('All 1');
  const updated: ReviewAsset = {
    ...initial,
    mapped: ['Username', 'Password'],
    schemaFields: [{ key: 'secret.password', label: 'Password', sourceFieldId: 'password-field' }],
    note: {
      sourceFieldId: 'note-field',
      destination: 'protected',
      explicit: true,
      inherited: false,
      publicAllowed: false,
    },
  };
  const onSelectUpdated = vi.fn();
  view.rerender(<AssetReviewQueue assets={[updated]} onSelect={onSelectUpdated} />);

  click('Inspect Alpha');
  expect(onSelectUpdated).toHaveBeenCalledOnce();
  expect(onSelectUpdated.mock.calls[0][0]).toBe(updated);
  expect(onSelect).not.toHaveBeenCalled();

  const renamed = { ...updated, name: 'Renamed Alpha' };
  view.rerender(<AssetReviewQueue assets={[renamed]} onSelect={onSelectUpdated} />);
  expect(within(list()).getByRole('button', { name: 'Inspect Renamed Alpha' })).toBeTruthy();

  const accepted: ReviewAsset = { ...renamed, status: 'accepted' };
  view.rerender(<AssetReviewQueue assets={[accepted]} onSelect={onSelectUpdated} />);
  const row = within(list()).getByRole('button', { name: 'Inspect Renamed Alpha' });
  expect(within(row).getByLabelText('Accepted')).toBeTruthy();
  fireEvent.keyDown(row, { key: 'Enter' });
  expect(onSelectUpdated).toHaveBeenLastCalledWith(accepted);
});

it('keeps inspection separate from checkboxes, command-click and shift range, and clears on Escape', () => {
  const assets = ['Alpha', 'Bravo', 'Charlie', 'Delta'].map((id) => asset(id));
  const onSelect = vi.fn();
  const onReviewAssets = vi.fn(() => stayed);
  render(<AssetReviewQueue assets={assets} onSelect={onSelect} onReviewAssets={onReviewAssets} />);

  click('Inspect Bravo');
  expect(onSelect).toHaveBeenLastCalledWith(assets[1]);
  expect(check('Select Bravo').checked).toBe(false);
  fireEvent.click(screen.getByRole('button', { name: 'Inspect Alpha' }), { metaKey: true });
  expect(check('Select Alpha').checked).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: 'Inspect Charlie' }), { shiftKey: true });
  expect(check('Select Bravo').checked).toBe(true);
  expect(check('Select Charlie').checked).toBe(true);
  expect(check('Select Delta').checked).toBe(false);
  expect(onSelect).toHaveBeenCalledTimes(1);
  fireEvent.click(check('Select Bravo'));
  expect(check('Select Bravo').checked).toBe(false);
  fireEvent.keyDown(list(), { key: 'Escape' });
  expect(check('Select Alpha').checked).toBe(false);
  expect(screen.queryByText('2 selected')).toBeNull();
});

it('uses the current search results for shift selection and review auto-advance', () => {
  const assets = ['Account Alpha', 'Other', 'Account Bravo'].map((id) => asset(id));
  const onAction = vi.fn();
  const onSelect = vi.fn();
  const onReviewAssets = vi.fn(() => stayed);
  render(
    <AssetReviewQueue
      assets={assets}
      onAction={onAction}
      onSelect={onSelect}
      onReviewAssets={onReviewAssets}
    />,
  );

  click('Search assets');
  fireEvent.change(screen.getByRole('textbox', { name: 'Search assets' }), {
    target: { value: 'account' },
  });
  fireEvent.click(check('Select Account Alpha'));
  fireEvent.click(check('Select Account Bravo'), { shiftKey: true });
  click('Accept selected');
  expect(onReviewAssets).toHaveBeenCalledWith('accept', [assets[0], assets[2]]);

  fireEvent.click(screen.getByRole('button', { name: /^Actions for / }));
  fireEvent.click(screen.getByRole('menuitem', { name: 'Exclude from import' }));
  expect(onAction).toHaveBeenCalledWith('exclude', assets[0]);
  expect(onSelect).toHaveBeenLastCalledWith(assets[2]);
});

it.each(['Escape', 'Clear'])(
  'returns focus to the inspected row after %s clears selection',
  (action) => {
    const assets = ['Alpha', 'Bravo'].map((id) => asset(id));
    render(<AssetReviewQueue assets={assets} onReviewAssets={() => stayed} />);
    const alpha = screen.getByRole('button', { name: 'Inspect Alpha' });
    const bravo = screen.getByRole('button', { name: 'Inspect Bravo' });
    fireEvent.click(alpha);
    bravo.focus();
    fireEvent.click(bravo, { ctrlKey: true });
    expect(check('Select Bravo').checked).toBe(true);
    expect(document.activeElement).toBe(bravo);

    if (action === 'Escape') fireEvent.keyDown(bravo, { key: 'Escape' });
    else click('Clear');

    expect(check('Select Bravo').checked).toBe(false);
    expect(document.activeElement).toBe(alpha);
  },
);

it('filters exceptions with counts, clears selected assets on query and tab changes, and opens asset issues', () => {
  const invalid = asset('Missing', {
    schemaFields: [{ key: 'secret.password', label: 'Password', validationError: 'Required' }],
  });
  const omitted = asset('Omitted', { unmapped: ['token', 'region'] });
  const onSelect = vi.fn();
  render(
    <AssetReviewQueue
      assets={[asset('Ready'), invalid, omitted]}
      onSelect={onSelect}
      onReviewAssets={() => stayed}
    />,
  );

  fireEvent.keyDown(list(), { key: 'a', ctrlKey: true });
  expect(screen.getByText('3 selected')).toBeTruthy();
  const assetFilter = screen.getByRole<HTMLSelectElement>('combobox', { name: 'Filter assets' });
  expect(assetFilter.hasAttribute('data-active')).toBe(false);
  const chooseAssetFilter = (value: string) =>
    fireEvent.change(assetFilter, { target: { value } });
  expect(within(assetFilter).getAllByRole('option').map((item) => item.textContent)).toEqual([
    'All assets',
    'With issues (2)',
    'Invalid assets (1)',
  ]);
  chooseAssetFilter('issues');
  expect(assetFilter.getAttribute('data-active')).toBe('true');
  expect(screen.getByRole('heading', { name: 'Assets with issues (2)' })).toBeTruthy();
  expect(screen.queryByText('3 selected')).toBeNull();
  expect(screen.queryByLabelText('Inspect Ready')).toBeNull();
  expect(screen.getByLabelText('Inspect Missing')).toBeTruthy();
  expect(screen.getByLabelText('Inspect Omitted')).toBeTruthy();
  expect(assetFilter.value).toBe('issues');
  chooseAssetFilter('invalid');
  expect(screen.getByRole('heading', { name: 'Invalid assets (1)' })).toBeTruthy();
  expect(screen.queryByLabelText('Inspect Omitted')).toBeNull();
  chooseAssetFilter('');
  expect(assetFilter.hasAttribute('data-active')).toBe(false);
  expect(screen.getByRole('heading', { name: 'Assets (3)' })).toBeTruthy();
  click('Inspect Missing');
  expect(onSelect).toHaveBeenLastCalledWith(invalid);
  click('View asset issues');
  expect(screen.getByRole('dialog', { name: 'Missing — Issues' })).toBeTruthy();
  click('Close Missing — Issues');
  click('Inspect Omitted');
  expect(onSelect).toHaveBeenLastCalledWith(omitted);
  click('View asset issues');
  expect(screen.getByRole('dialog', { name: 'Omitted — Issues' })).toBeTruthy();
  click('Close Omitted — Issues');
  chooseAssetFilter('issues');
  fireEvent.click(check('Select Omitted'));
  click('Search assets');
  const search = screen.getByRole('textbox', { name: 'Search assets' });
  fireEvent.change(search, { target: { value: 'no matches' } });
  expect(screen.queryByText('1 selected')).toBeNull();
  expect(within(assetFilter).getAllByRole('option').map((item) => item.textContent)).toEqual([
    'All assets',
  ]);
  expect(assetFilter.value).toBe('issues');
  click('Show all assets');
  expect(assetFilter.value).toBe('');
  expect(screen.getByRole('heading', { name: 'Assets (3)' })).toBeTruthy();
  expect((search as HTMLInputElement).value).toBe('');
  expect(document.activeElement).toBe(list());
  chooseAssetFilter('issues');
  fireEvent.click(check('Select Omitted'));
  click('All 3');
  expect(check('Select Omitted').checked).toBe(false);
  chooseAssetFilter('');
  click('Accepted 0');
  expect(screen.queryByRole('combobox', { name: 'Filter assets' })).toBeNull();
});

it('clears an empty Invalid assets filter when the pending assets become reviewable', () => {
  const pending = asset('Pending');
  const invalid = asset('Pending', {
    schemaFields: [{ key: 'secret.password', label: 'Password', validationError: 'Required' }],
  });
  const onReviewAssets = vi.fn(() => stayed);
  const view = render(<AssetReviewQueue assets={[invalid]} onReviewAssets={onReviewAssets} />);
  fireEvent.change(screen.getByRole('combobox', { name: 'Filter assets' }), { target: { value: 'invalid' } });
  expect(screen.getByRole('heading', { name: 'Invalid assets (1)' })).toBeTruthy();

  view.rerender(<AssetReviewQueue assets={[pending]} onReviewAssets={onReviewAssets} readyToSelect />);
  expect(screen.queryByRole('heading', { name: 'Invalid assets (0)' })).toBeNull();
  expect(screen.getByRole('heading', { name: 'Assets (1)' })).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Select all pending assets' })).toBeTruthy();
});

it('clears With issues after the last issue is resolved and keeps the current view', () => {
  const pending = asset('Account Alpha', { unmapped: ['token'] });
  const resolved = { ...pending, unmapped: [] };
  const ready = asset('Account Bravo');
  const other = asset('Account Other', { source: 'other.csv', sourceId: 'other' });
  const view = render(<AssetReviewQueue assets={[pending, ready, other]} />);
  const source = screen.getByRole<HTMLSelectElement>('combobox', { name: 'Filter by source' });
  fireEvent.change(source, { target: { value: 'accounts' } });
  click('Search assets');
  const search = screen.getByRole<HTMLInputElement>('textbox', { name: 'Search assets' });
  fireEvent.change(search, { target: { value: 'Account' } });
  fireEvent.change(screen.getByRole('combobox', { name: 'Filter assets' }), {
    target: { value: 'issues' },
  });
  expect(screen.getByRole('heading', { name: 'Assets with issues (1)' })).toBeTruthy();

  view.rerender(<AssetReviewQueue assets={[resolved, ready, other]} />);
  expect(screen.getByRole('heading', { name: 'Assets (2)' })).toBeTruthy();
  expect(screen.getByRole('button', { name: 'To review 3' }).getAttribute('aria-pressed')).toBe(
    'true',
  );
  expect(source.value).toBe('accounts');
  expect(search.value).toBe('Account');
  expect(screen.queryByRole('combobox', { name: 'Filter assets' })).toBeNull();

  view.rerender(<AssetReviewQueue assets={[pending, ready, other]} />);
  expect(screen.getByRole<HTMLSelectElement>('combobox', { name: 'Filter assets' }).value).toBe('');
  expect(screen.getByRole('button', { name: 'Inspect Account Bravo' })).toBeTruthy();
});

it('searches folder paths in List and Tree and combines the result with With issues', () => {
  const alpha = asset('Alpha', { folderPath: ['1Password'] });
  const bravo = asset('Bravo', { folderPath: ['1Password', 'Support'], unmapped: ['token'] });
  const charlie = asset('Charlie', { folderPath: ['Other'], unmapped: ['token'] });
  render(<AssetReviewQueue assets={[alpha, bravo, charlie]} />);
  click('Search assets');
  const search = screen.getByRole('textbox', { name: 'Search assets' });
  fireEvent.change(search, { target: { value: '1pAsSwOrD' } });

  expect(screen.getByRole('heading', { name: 'Assets (2)' })).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Inspect Alpha' })).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Inspect Bravo' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Inspect Charlie' })).toBeNull();

  click('Tree');
  expect(screen.getByRole('button', { name: '1Password (2)' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Other (1)' })).toBeNull();

  fireEvent.change(screen.getByRole('combobox', { name: 'Filter assets' }), {
    target: { value: 'issues' },
  });
  expect(screen.getByRole('heading', { name: 'Assets with issues (1)' })).toBeTruthy();
  expect(screen.getByRole('button', { name: '1Password (1)' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Other (1)' })).toBeNull();
});

it('opens the inspected asset’s ancestors when switching to Tree and allows collapsing them', () => {
  const alpha = asset('Alpha', { folderPath: ['Other'] });
  const bravo = asset('Bravo', { folderPath: ['Team', 'Nested'] });
  const onSelect = vi.fn();
  const { container } = render(<AssetReviewQueue assets={[alpha, bravo]} onSelect={onSelect} />);

  click('Inspect Bravo');
  click('Tree');

  expect(screen.getByRole('button', { name: 'Team (1)' }).getAttribute('aria-expanded')).toBe('true');
  expect(screen.getByRole('button', { name: 'Nested (1)' }).getAttribute('aria-expanded')).toBe('true');
  expect(screen.getByRole('button', { name: 'Other (1)' }).getAttribute('aria-expanded')).toBe('false');
  expect(screen.getByRole('button', { name: 'Inspect Bravo' })).toBeTruthy();
  expect(onSelect).toHaveBeenCalledOnce();

  click('Team (1)');
  expect(screen.queryByRole('button', { name: 'Inspect Bravo' })).toBeNull();
  const inspector = within(container.querySelector<HTMLElement>('.asset-review-inspector')!);
  fireEvent.click(inspector.getByRole('combobox', { name: 'Asset type' }));
  expect(screen.queryByRole('button', { name: 'Inspect Bravo' })).toBeNull();

  fireEvent.click(inspector.getByText('Bravo', { exact: true }));
  expect(screen.getByRole('button', { name: 'Inspect Bravo' })).toBeTruthy();
  expect(document.activeElement).not.toBe(screen.getByRole('button', { name: 'Inspect Bravo' }));
  expect(onSelect).toHaveBeenCalledOnce();
});

it('toggles folders individually and recursively without changing asset selection', () => {
  const alpha = asset('Alpha', { folderPath: ['Engineering', 'Checkout'] });
  const bravo = asset('Bravo', { folderPath: ['Finance', 'Treasury'] });
  render(<AssetReviewQueue assets={[alpha, bravo]} onReviewAssets={() => stayed} />);
  click('Tree');
  expect(screen.queryByRole('button', { name: /^(Expand|Collapse) all in / })).toBeNull();

  fireEvent.click(check('Select Alpha'));
  click('Finance (1)');
  expect(screen.queryByRole('button', { name: 'Inspect Bravo' })).toBeNull();
  click('Treasury (1)');

  click('Engineering (1)');
  expect(screen.queryByRole('button', { name: 'Inspect Alpha' })).toBeNull();
  expect(screen.getByRole('button', { name: 'Inspect Bravo' })).toBeTruthy();
  expect(screen.getByText('1 selected')).toBeTruthy();

  click('Engineering (1)');
  expect(check('Select Alpha').checked).toBe(true);

  const branchActions = screen.getByRole('button', { name: 'Branch actions for Engineering' });
  fireEvent.click(branchActions);
  fireEvent.keyDown(screen.getByRole('button', { name: 'Collapse branch' }), { key: 'Escape' });
  expect(screen.queryByRole('button', { name: 'Collapse branch' })).toBeNull();
  expect(document.activeElement).toBe(branchActions);
  expect(check('Select Alpha').checked).toBe(true);

  fireEvent.click(branchActions);
  click('Collapse branch');
  expect(screen.queryByRole('button', { name: 'Inspect Alpha' })).toBeNull();
  expect(screen.getByRole('button', { name: 'Inspect Bravo' })).toBeTruthy();
  expect(screen.getByText('1 selected')).toBeTruthy();

  click('Engineering (1)');
  expect(screen.queryByRole('button', { name: 'Inspect Alpha' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Engineering (1)' }), { altKey: true });
  expect(check('Select Alpha').checked).toBe(true);
  expect(check('Select Bravo').checked).toBe(false);
});

it('shows mixed subtree selection, scopes to filtered members, and uses expansion independently', () => {
  const onReviewAssets = vi.fn(() => stayed);
  const alpha = asset('Alpha', { folderPath: ['Team'] });
  const bravo = asset('Bravo', { folderPath: ['Team', 'Nested'] });
  const hidden = asset('Excluded', { folderPath: ['Team'], status: 'excluded' });
  const other = asset('Other', { source: 'other.csv', sourceId: 'other', folderPath: ['Team'] });
  render(
    <AssetReviewQueue assets={[alpha, bravo, hidden, other]} onReviewAssets={onReviewAssets} />,
  );
  click('Tree');
  const source = check('Select assets in accounts.csv');
  const sourceChevron = within(source.closest('.asset-review-group')!).getByRole('button', {
    name: /^accounts\.csv \(\d+\)$/,
  });
  expect(sourceChevron.compareDocumentPosition(source) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(source.checked).toBe(false);
  fireEvent.click(check('Select Alpha'));
  const team = check('Select assets in Team');
  expect(team.indeterminate).toBe(true);
  expect(source.indeterminate).toBe(true);
  fireEvent.click(team);
  expect(source.checked).toBe(true);
  expect(screen.queryByLabelText('Inspect Bravo')).toBeNull();
  click('Exclude selected');
  expect(onReviewAssets).toHaveBeenCalledWith('exclude', [alpha, bravo]);

  click('Select all');
  expect(screen.getByText('3 selected')).toBeTruthy();
  expect(screen.queryByLabelText('Inspect Bravo')).toBeNull();
  click('Exclude selected');
  expect(onReviewAssets).toHaveBeenLastCalledWith('exclude', [alpha, bravo, other]);
});

it('uses batch shortcuts and retains Undo after a subsequent skipped action', () => {
  const alpha = asset('Alpha');
  const invalid = asset('Invalid', {
    schemaFields: [{ key: 'secret.password', label: 'Password', validationError: 'Required' }],
  });
  const onReviewAssets = vi
    .fn()
    .mockReturnValueOnce({ changedIds: ['Alpha'], skippedIds: ['Invalid'] })
    .mockReturnValueOnce({ changedIds: [], skippedIds: ['Invalid'] });
  const onUndo = vi.fn();
  render(
    <AssetReviewQueue
      assets={[alpha, invalid]}
      onReviewAssets={onReviewAssets}
      onUndoReviewBatch={onUndo}
      canUndoReviewBatch
    />,
  );
  fireEvent.keyDown(list(), { key: 'a', ctrlKey: true });
  click('Search assets');
  const input = screen.getByRole('textbox', { name: 'Search assets' });
  fireEvent.keyDown(input, { key: 'a' });
  fireEvent.keyDown(input, { key: 'a', metaKey: true });
  expect(onReviewAssets).not.toHaveBeenCalled();
  fireEvent.keyDown(list(), { key: 'a' });
  expect(onReviewAssets).toHaveBeenLastCalledWith('accept', [alpha, invalid]);
  expect(screen.getByRole('status').textContent).toBe('1 asset accepted · 1 skipped');
  fireEvent.click(check('Select Invalid'));
  fireEvent.keyDown(check('Select Invalid'), { key: 'x' });
  expect(onReviewAssets).toHaveBeenLastCalledWith('exclude', [invalid]);
  expect(screen.getByRole('status').textContent).toBe('1 skipped');
  click('Undo');
  expect(onUndo).toHaveBeenCalledOnce();
});

it('opens tree rows on keyboard navigation and advances to the next pending asset after deciding', () => {
  const alpha = asset('Alpha', { folderPath: ['Team'] });
  const bravo = asset('Bravo', { folderPath: ['Support'] });
  const done = asset('Done', { status: 'accepted' });
  const action = vi.fn();
  const onSelect = vi.fn();
  const { rerender } = render(
    <AssetReviewQueue assets={[alpha, done, bravo]} onAction={action} onSelect={onSelect} />,
  );
  click('Tree');
  expect(screen.queryByLabelText('Inspect Bravo')).toBeNull();
  fireEvent.keyDown(list(), { key: 'ArrowDown' });
  expect(onSelect).toHaveBeenLastCalledWith(bravo);
  expect(screen.getByLabelText('Inspect Bravo')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: /^Actions for / }));
  fireEvent.click(screen.getByRole('menuitem', { name: 'Exclude from import' }));
  expect(action).toHaveBeenLastCalledWith('exclude', bravo);
  expect(onSelect).toHaveBeenLastCalledWith(alpha);
  rerender(
    <AssetReviewQueue
      assets={[alpha, done, bravo]}
      onAction={action}
      onSelect={onSelect}
      autoAdvance={false}
    />,
  );
  onSelect.mockClear();
  click('Accept');
  expect(action).toHaveBeenLastCalledWith('accept', alpha);
  expect(onSelect).not.toHaveBeenCalled();
});

it('marquee selects visible mounted rows without rendering a rectangle', () => {
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    callback(0);
    return 1;
  });
  vi.stubGlobal('cancelAnimationFrame', () => {});
  const { container } = render(
    <AssetReviewQueue assets={[asset('Alpha'), asset('Bravo')]} onReviewAssets={() => stayed} />,
  );
  const queue = list();
  const bounds = (top: number, bottom: number) => ({ left: 0, right: 100, top, bottom }) as DOMRect;
  vi.spyOn(queue, 'getBoundingClientRect').mockReturnValue(bounds(0, 100));
  const rows = container.querySelectorAll<HTMLElement>('[data-review-asset-id]');
  rows.forEach((row, index) => {
    vi.spyOn(row, 'getClientRects').mockReturnValue({ length: 1 } as DOMRectList);
    vi.spyOn(row, 'getBoundingClientRect').mockReturnValue(
      bounds(10 + index * 110, 30 + index * 110),
    );
  });
  fireEvent.pointerDown(queue, { pointerType: 'mouse', button: 0, clientX: 5, clientY: 0 });
  fireEvent.pointerMove(document, { clientX: 95, clientY: 160 });
  expect(check('Select Alpha').checked).toBe(true);
  expect(check('Select Bravo').checked).toBe(false);
  expect(container.querySelector('[class*="marquee"]')).toBeNull();
  fireEvent.pointerUp(document);
});

it.each(['ctrlKey', 'metaKey'] as const)(
  'adds intersecting rows when dragging an inspection row with %s',
  (modifier) => {
    const assets = ['Alpha', 'Bravo', 'Charlie'].map((id) => asset(id));
    const onSelect = vi.fn();
    render(<AssetReviewQueue assets={assets} onSelect={onSelect} onReviewAssets={() => stayed} />);
    const queue = list();
    const bounds = (top: number, bottom: number) =>
      ({ left: 0, right: 100, top, bottom }) as DOMRect;
    vi.spyOn(queue, 'getBoundingClientRect').mockReturnValue(bounds(0, 100));
    queue.querySelectorAll('[data-review-asset-id]').forEach((row, index) => {
      vi.spyOn(row, 'getClientRects').mockReturnValue({ length: 1 } as DOMRectList);
      vi.spyOn(row, 'getBoundingClientRect').mockReturnValue(
        bounds(10 + index * 30, 30 + index * 30),
      );
    });
    const alpha = screen.getByRole('button', { name: 'Inspect Alpha' });
    fireEvent.click(check('Select Charlie'));
    fireEvent.pointerDown(alpha, {
      pointerType: 'mouse',
      button: 0,
      [modifier]: true,
      clientX: 10,
      clientY: 20,
    });
    fireEvent.pointerMove(document, { clientX: 10, clientY: 50 });
    fireEvent.pointerUp(document);
    fireEvent.click(alpha, { [modifier]: true });

    expect(check('Select Alpha').checked).toBe(true);
    expect(check('Select Bravo').checked).toBe(true);
    expect(check('Select Charlie').checked).toBe(true);
    expect(onSelect).not.toHaveBeenCalled();
  },
);

it('preserves an independent two-pane scroll and reserves list space for the in-flow card', () => {
  const css = readFileSync(
    resolve(process.cwd(), 'src/modules/importer-preview/AssetReviewQueue/styles.css'),
    'utf8',
  );
  expect(css).toMatch(/\.asset-review-queue\s*\{[^}]*min-height:\s*120px/);
  expect(css).toMatch(
    /@media \(min-width:\s*760px\)[\s\S]*\.asset-review-queue,\s*\.asset-review-inspector\s*\{\s*overflow-y:\s*auto/,
  );
  expect(css).toMatch(/\.asset-review-selection\s*\{[^}]*flex:\s*0 0 auto/);
  expect(css).not.toMatch(/\.asset-review-selection\s*\{[^}]*position:/);
});

it('omits the mapping action when a compatible asset is selected', () => {
  const fields = (id: string, match: string) => [
    {
      key: 'secret.password',
      label: 'Password',
      sourceFieldId: `${id}-${match}`,
      candidates: [
        { id: `${id}-first`, name: 'Primary password' },
        { id: `${id}-second`, name: 'Backup password' },
      ],
    },
  ];
  const template = asset('Inspected template', { schemaFields: fields('template', 'second') });
  const target = asset('Compatible target', { schemaFields: fields('target', 'first') });
  render(<AssetReviewQueue assets={[template, target]} onReviewAssets={() => stayed} />);

  fireEvent.click(check('Select Compatible target'));

  expect(screen.getByText('1 selected')).toBeTruthy();
  expect(screen.queryByRole('button', { name: /apply this mapping/i })).toBeNull();
});

it('offers eligible review actions across tabs and clears selection on each tab switch', () => {
  const assets = [
    asset('Pending'),
    asset('Approved', { status: 'accepted' }),
    asset('Skipped', { status: 'excluded' }),
  ];
  const onReviewAssets = vi.fn(() => stayed);
  const onAction = vi.fn();
  render(<AssetReviewQueue assets={assets} onReviewAssets={onReviewAssets} onAction={onAction} />);

  click('Select all');
  expect(screen.getByText('1 selected')).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Accept selected' })).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Exclude selected' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Restore selected' })).toBeNull();

  click('Accepted 1');
  expect(screen.queryByText('1 selected')).toBeNull();
  expect(screen.queryByRole('button', { name: 'Accept', exact: true })).toBeNull();
  click('Select all');
  expect(screen.queryByRole('button', { name: 'Accept selected' })).toBeNull();
  expect(screen.getByRole('button', { name: 'Exclude selected' })).toBeTruthy();

  click('Excluded 1');
  expect(screen.queryByText('1 selected')).toBeNull();
  click('Select all');
  expect(screen.queryByRole('button', { name: 'Accept selected' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Exclude selected' })).toBeNull();
  expect(screen.getByRole('button', { name: 'Clear', exact: true })).toBeTruthy();
  fireEvent.keyDown(list(), { key: 'a' });
  fireEvent.keyDown(list(), { key: 'x' });
  expect(onReviewAssets).not.toHaveBeenCalled();
  click('Restore selected');
  expect(onReviewAssets).toHaveBeenLastCalledWith('restore', [assets[2]]);

  click('All 3');
  click('Select all');
  expect(screen.getByText('3 selected')).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Accept selected' })).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Exclude selected' })).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Restore selected' })).toBeTruthy();
});
