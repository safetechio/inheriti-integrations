import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { PlanGroupingSurface } from '@modules/importer-preview/PlanGroupingSurface';
import { sourceStructureDragType } from '@modules/importer-preview/PlanGroupingSurface/types';
import type {
  CopySourceStructureOptions,
  CopySourceStructureResult,
  GroupingAsset,
} from '@modules/importer-preview/PlanGroupingSurface';
import type { ImportFolderDraft } from '@modules/organization/domain/plan-folder';

afterEach(cleanup);

const sendSelection = () =>
  screen.getByRole('button', { name: 'Move selected assets to destination' });
const unassignSelection = () => screen.getByRole('button', { name: 'Unassign selected assets' });
const sourceRoot = (...path: string[]) => ({ sourceId: 'export-1', path });

const asset: GroupingAsset = {
  id: 'asset-1',
  name: 'Example credential',
  type: 'USER-PSWD',
  valid: true,
  sourceId: 'export-1',
  source: 'vault.json',
  folderPath: ['Operations', 'North'],
};

function dataTransfer() {
  const data = new Map<string, string>();
  return {
    setData: (format: string, value: string) => data.set(format, value),
    getData: (format: string) => data.get(format) ?? '',
    get types() {
      return [...data.keys()];
    },
    setDragImage: vi.fn(),
    dropEffect: 'none',
    effectAllowed: 'all',
  };
}

it.each(['gap', 'checkbox'])('selects source assets while dragging from a %s without a visible rectangle', async (start) => {
  render(<PlanGroupingSurface
    unassigned={[asset, { ...asset, id: 'asset-2', name: 'Other credential' }]}
    plans={[]}
    folders={{ scope: 'SHARED', folders: [] }}
    onCreatePlansFromAssets={vi.fn()}
  />);
  const pane = screen.getByLabelText('Assets without a plan list');
  vi.spyOn(pane, 'getBoundingClientRect').mockReturnValue({ left: 0, top: 0, right: 200, bottom: 200 } as DOMRect);
  const rows = [...pane.querySelectorAll('[data-marquee-asset-id]')];
  rows.forEach((row, index) => {
    vi.spyOn(row, 'getBoundingClientRect').mockReturnValue({ left: 10, right: 190, top: 10 + index * 40, bottom: 40 + index * 40 } as DOMRect);
    vi.spyOn(row, 'getClientRects').mockReturnValue({ length: 1 } as DOMRectList);
  });

  const checkbox = start === 'checkbox';
  const target = checkbox ? within(pane).getAllByRole('checkbox')[0]! : pane;
  fireEvent.pointerDown(target, { pointerType: 'mouse', button: 0, ctrlKey: checkbox, clientX: 15, clientY: checkbox ? 15 : 5 });
  fireEvent.pointerMove(document, { clientX: 150, clientY: 75 });
  await waitFor(() => expect(within(pane).getAllByRole('checkbox', { checked: true })).toHaveLength(2));
  expect(pane.querySelector('.source-selection-marquee')).toBeNull();
  fireEvent.pointerUp(document);
  expect(pane.querySelector('.source-selection-marquee')).toBeNull();
  expect(within(pane).getAllByRole('checkbox', { checked: true })).toHaveLength(2);
});

it('keeps downward Ctrl+drag in its branch and selects a parent only when dragging up to it', async () => {
  const copy = vi.fn(() => ({ status: 'copied' as const, planIds: [] }));
  const descendant = { ...asset, id: 'asset-2', name: 'Nested credential', folderPath: ['Operations', 'North', 'Database'] };
  const other = { ...asset, id: 'asset-3', name: 'Other credential', folderPath: ['Operations', 'South'] };
  const outside = { ...asset, id: 'asset-4', name: 'Outside credential', folderPath: ['Finance'] };
  render(<PlanGroupingSurface
    unassigned={[asset, descendant, other, outside]}
    plans={[]}
    folders={{ scope: 'SHARED', folders: [] }}
    onCopySourceStructure={copy}
  />);
  fireEvent.click(screen.getByRole('button', { name: 'Tree' }));
  fireEvent.click(screen.getByRole('button', { name: 'Collapse folder North' }));
  const pane = screen.getByLabelText('Assets without a plan tree');
  expect(pane.querySelector('[data-marquee-asset-id]')).toBeNull();
  vi.spyOn(pane, 'getBoundingClientRect').mockReturnValue({ left: 0, top: 0, right: 200, bottom: 200 } as DOMRect);
  const folders = within(pane).getAllByRole('checkbox', { name: /^Select folder / });
  folders.forEach((checkbox, index) => {
    const row = checkbox.closest('[data-marquee-source-group]')!;
    vi.spyOn(row, 'getBoundingClientRect').mockReturnValue({ left: 10, right: 190, top: 10 + index * 40, bottom: 40 + index * 40 } as DOMRect);
    vi.spyOn(row, 'getClientRects').mockReturnValue({ length: 1 } as DOMRectList);
  });

  const north = within(pane).getByRole('checkbox', { name: 'Select folder North' });
  fireEvent.click(screen.getByRole('button', { name: 'Select all', exact: true }));
  fireEvent.pointerDown(north, { pointerType: 'mouse', button: 0, ctrlKey: true, clientX: 15, clientY: 55 });
  fireEvent.pointerMove(document, { clientX: 15, clientY: 115 });
  await waitFor(() => expect(within(pane).queryByRole('checkbox', { name: 'Select folder South', checked: true })).toBeNull());
  expect(within(pane).getByRole('checkbox', { name: 'Select folder North', checked: true })).toBe(north);
  expect(within(pane).queryByRole('checkbox', { name: 'Select folder Operations', checked: true })).toBeNull();
  fireEvent.pointerUp(document);
  fireEvent.click(sendSelection());
  expect(copy).toHaveBeenCalledWith([asset, descendant], {
    folderId: null, scope: 'SHARED', sourceRoots: [sourceRoot('Operations', 'North')],
  });

  fireEvent.pointerDown(north, { pointerType: 'mouse', button: 0, ctrlKey: true, clientX: 15, clientY: 55 });
  fireEvent.pointerMove(document, { clientX: 15, clientY: 25 });
  await waitFor(() => expect(within(pane).getByRole('checkbox', { name: 'Select folder Operations', checked: true })).toBeTruthy());
  expect(within(pane).getByRole('checkbox', { name: 'Select folder South', checked: true })).toBeTruthy();
  expect(within(pane).queryByRole('checkbox', { name: 'Select folder Finance', checked: true })).toBeNull();
  fireEvent.pointerUp(document);
  fireEvent.click(screen.getByRole('button', { name: 'Add selected', exact: true }));
  expect(copy).toHaveBeenLastCalledWith([asset, descendant, other], {
    folderId: null, scope: 'SHARED', sourceRoots: [sourceRoot('Operations')],
  });
});

it('marks only the explicit subfolder even when its ancestors contain the same assets', () => {
  render(<PlanGroupingSurface
    unassigned={[asset]}
    plans={[]}
    folders={{ scope: 'SHARED', folders: [] }}
    onCopySourceStructure={vi.fn()}
  />);
  fireEvent.click(screen.getByRole('button', { name: 'Tree' }));
  const pane = within(screen.getByLabelText('Assets without a plan tree'));
  const source = pane.getByRole('checkbox', { name: 'Select source vault.json' });
  const parent = pane.getByRole('checkbox', { name: 'Select folder Operations' });
  const child = pane.getByRole('checkbox', { name: 'Select folder North' });

  fireEvent.click(child);
  expect(child).toBe(pane.getByRole('checkbox', { name: 'Select folder North', checked: true }));
  expect(parent).toBe(pane.getByRole('checkbox', { name: 'Select folder Operations', checked: false }));
  expect(source).toBe(pane.getByRole('checkbox', { name: 'Select source vault.json', checked: false }));
  expect(parent.getAttribute('aria-checked')).toBeNull();
  expect(source.getAttribute('aria-checked')).toBeNull();
  expect(pane.getByRole('checkbox', { name: `Select ${asset.name}`, checked: true })).toBeTruthy();
  expect(parent.closest('.plan-source-group')?.classList.contains('is-selected')).toBe(false);

  fireEvent.click(screen.getByRole('button', { name: 'Deselect all', exact: true }));
  expect(child).toBe(pane.getByRole('checkbox', { name: 'Select folder North', checked: false }));
  fireEvent.click(screen.getByRole('button', { name: 'Select all', exact: true }));
  expect(parent).toBe(pane.getByRole('checkbox', { name: 'Select folder Operations', checked: true }));
  fireEvent.click(child);
  expect(child).toBe(pane.getByRole('checkbox', { name: 'Select folder North', checked: true }));
  expect(parent).toBe(pane.getByRole('checkbox', { name: 'Select folder Operations', checked: false }));

  fireEvent.click(parent);
  expect(parent).toBe(pane.getByRole('checkbox', { name: 'Select folder Operations', checked: true }));
  expect(source).toBe(pane.getByRole('checkbox', { name: 'Select source vault.json', checked: false }));
});

it('copies only a real left-hand folder drag and shows the proposed destination without server actions', () => {
  const copy = vi.fn();
  const createFolder = vi.fn();
  const createFlatPlans = vi.fn();
  function Workspace() {
    const [drafts, setDrafts] = useState<ImportFolderDraft[]>([]);
    return (
      <PlanGroupingSurface
        unassigned={[asset]}
        plans={[]}
        folders={{
          scope: 'SHARED',
          folders: [],
          importFolderDrafts: drafts,
          onCreateFolder: createFolder,
        }}
        onCreatePlansFromAssets={createFlatPlans}
        onCopySourceStructure={(assets, options) => {
          copy(assets, options);
          setDrafts([
            {
              id: 'new-operations',
              name: 'Operations',
              parentId: options.folderId,
              scope: options.scope,
              revision: 0,
              usePlanPermissions: true,
              effectiveUsePlanPermissions: true,
              sourceId: 'export-1',
              sourcePath: ['Operations'],
            },
          ]);
          return { status: 'copied', planIds: [] };
        }}
      />
    );
  }
  render(<Workspace />);
  expect(screen.getByRole('heading', { name: 'Pick assets' })).toBeTruthy();
  expect(screen.getByRole('heading', { name: 'Your organisation' })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Tree' }));
  const target = screen.getByRole('tree', { name: 'Organisation folders' });
  expect(within(target).getByText('Nothing added yet')).toBeTruthy();
  expect(screen.queryByRole('region', { name: 'Destination selection' })).toBeNull();
  const external = dataTransfer();
  external.setData(sourceStructureDragType, 'folder');
  fireEvent.drop(target, { dataTransfer: external });
  expect(copy).not.toHaveBeenCalled();

  const transfer = dataTransfer();
  fireEvent.dragStart(
    screen
      .getByRole('checkbox', { name: 'Select folder Operations' })
      .closest('.plan-source-group')!,
    { dataTransfer: transfer },
  );
  fireEvent.dragOver(target, { dataTransfer: transfer });
  expect(transfer.dropEffect).toBe('copy');
  fireEvent.drop(target, { dataTransfer: transfer });
  expect(copy).toHaveBeenCalledWith([asset], {
    folderId: null, scope: 'SHARED', sourceRoots: [sourceRoot('Operations')],
  });
  expect(createFlatPlans).not.toHaveBeenCalled();
  expect(createFolder).not.toHaveBeenCalled();
  expect(within(target).queryByText('Nothing added yet')).toBeNull();
  expect(screen.getByRole('region', { name: 'Destination selection' })).toBeTruthy();
  const draft = within(target).getByRole('treeitem');
  expect(within(draft).getByText('Operations')).toBeTruthy();
  expect(within(draft).queryByText('New', { exact: true })).toBeNull();
  expect(draft.getAttribute('draggable')).not.toBe('true');
  expect(within(draft).getByRole('button', { name: 'Actions for Operations' })).toBeTruthy();
});

it('drops list assets into the chosen destination without copying source folders', () => {
  const copy = vi.fn();
  const createFlatPlans = vi.fn();
  render(
    <PlanGroupingSurface
      unassigned={[asset]}
      plans={[]}
      folders={{ scope: 'SHARED', folders: [] }}
      onCreatePlansFromAssets={createFlatPlans}
      onCopySourceStructure={copy}
    />,
  );
  const transfer = dataTransfer();
  fireEvent.dragStart(screen.getByText(asset.name).closest('[data-marquee-asset-id]')!, {
    dataTransfer: transfer,
  });
  const target = screen.getByRole('tree', { name: 'Organisation folders' });
  fireEvent.dragOver(target, { dataTransfer: transfer });
  fireEvent.drop(target, { dataTransfer: transfer });
  expect(transfer.types).not.toContain(sourceStructureDragType);
  expect(createFlatPlans).toHaveBeenCalledWith([asset], {
    folderId: null,
    scope: 'SHARED',
    name: asset.name,
  });
  expect(copy).not.toHaveBeenCalled();
});

it('retains each explicit choice across successive folder conflicts', () => {
  const copy = vi.fn(
    (_: GroupingAsset[], options: CopySourceStructureOptions): CopySourceStructureResult => {
      if (!options.collisions?.operations) {
        return {
          status: 'conflict',
          conflictKey: 'operations',
          paths: ['Operations'],
          canCreate: true,
        };
      }
      if (!options.collisions.north) {
        return {
          status: 'conflict',
          conflictKey: 'north',
          paths: ['Operations / North'],
          canCreate: true,
        };
      }
      return { status: 'copied', planIds: [] };
    },
  );
  render(
    <PlanGroupingSurface
      unassigned={[asset]}
      plans={[]}
      folders={{ scope: 'SHARED', folders: [] }}
      onCopySourceStructure={copy}
    />,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Tree' }));
  fireEvent.click(screen.getByRole('checkbox', { name: 'Select folder Operations' }));
  fireEvent.keyDown(sendSelection(), { key: 'Enter' });
  const conflict = () => screen.getByRole('dialog', { name: 'Folder name already exists' });
  fireEvent.click(within(conflict()).getByRole('button', { name: 'Reuse existing folder' }));
  expect(within(conflict()).getByText('Operations / North')).toBeTruthy();
  expect(within(conflict()).getByRole('button', { name: 'Reuse existing folder' })).toBeTruthy();
  fireEvent.click(within(conflict()).getByRole('button', { name: 'Create with a new name' }));
  expect(copy).toHaveBeenLastCalledWith([asset], {
    folderId: null,
    scope: 'SHARED',
    sourceRoots: [sourceRoot('Operations')],
    collisions: { operations: 'reuse', north: 'rename' },
  });
  expect(screen.queryByRole('dialog')).toBeNull();
});

it.each([{ hasLoaded: false }, { loading: true }, { error: 'Unable to load folders' }])(
  'blocks a structural drop and copy action until the catalog is ready (%j)',
  (catalogState) => {
    const copy = vi.fn();
    const createFlatPlans = vi.fn();
    render(
      <PlanGroupingSurface
        unassigned={[asset]}
        plans={[]}
        folders={{ scope: 'SHARED', folders: [], ...catalogState }}
        onCopySourceStructure={copy}
        onCreatePlansFromAssets={createFlatPlans}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Tree' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select folder Operations' }));
    const copyButton = sendSelection();
    expect(copyButton.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(copyButton);
    const transfer = dataTransfer();
    fireEvent.dragStart(
      screen
        .getByRole('checkbox', { name: 'Select folder Operations' })
        .closest('.plan-source-group')!,
      { dataTransfer: transfer },
    );
    const target = screen.getByRole('tree', { name: 'Organisation folders' });
    fireEvent.dragOver(target, { dataTransfer: transfer });
    expect(transfer.dropEffect).toBe('none');
    fireEvent.drop(target, { dataTransfer: transfer });
    expect(copy).not.toHaveBeenCalled();
    expect(createFlatPlans).not.toHaveBeenCalled();
  },
);

it.each(['list', 'tree asset', 'tree folder then list'])(
  'sends a flat %s selection to the current folder',
  (mode) => {
    const copy = vi.fn();
    const createFlatPlans = vi.fn();
    render(
      <PlanGroupingSurface
        unassigned={[asset]}
        plans={[]}
        folders={{
          scope: 'SHARED',
          folders: [
            {
              id: 'finance',
              name: 'Finance',
              parentId: null,
              scope: 'SHARED',
              revision: 1,
              effectiveUsePlanPermissions: true,
            },
          ],
        }}
        onCopySourceStructure={copy}
        onCreatePlansFromAssets={createFlatPlans}
      />,
    );
    expect(sendSelection().getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(within(screen.getByRole('tree')).getByText('Finance'));
    if (mode !== 'list') fireEvent.click(screen.getByRole('button', { name: 'Tree' }));
    if (mode === 'tree folder then list') {
      fireEvent.click(screen.getByRole('checkbox', { name: 'Select folder Operations' }));
      fireEvent.click(screen.getByRole('button', { name: 'List' }));
    } else {
      fireEvent.click(screen.getByRole('checkbox', { name: `Select ${asset.name}` }));
    }
    fireEvent.click(sendSelection());
    expect(createFlatPlans).toHaveBeenCalledWith([asset], {
      name: 'North',
      folderId: 'finance',
      scope: 'SHARED',
    });
    expect(copy).not.toHaveBeenCalled();
  },
);

it.each(['List', 'Tree'])('toggles all matching source assets in %s view', (view) => {
  render(<PlanGroupingSurface
    unassigned={[
      asset,
      { ...asset, id: 'asset-2', name: 'Another credential' },
      { ...asset, id: 'asset-3', name: 'Backup' },
    ]}
    plans={[]}
    folders={{ scope: 'SHARED', folders: [] }}
    onAssignMany={vi.fn()}
  />);
  fireEvent.click(screen.getByRole('button', { name: view, exact: true }));
  fireEvent.change(screen.getByRole('textbox', { name: 'Search assets' }), { target: { value: 'credential' } });
  fireEvent.click(screen.getByRole('checkbox', { name: 'Select Example credential' }));
  fireEvent.click(screen.getByRole('button', { name: 'Select all', exact: true }));
  const footer = within(screen.getByRole('region', { name: 'Source selection' }));
  expect(footer.getByText('2 selected')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Deselect all', exact: true }));
  expect(footer.getByText('Select assets to see available actions.')).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Select all', exact: true })).toBeTruthy();
});

it.each(['button', 'keyboard'])('preserves source folders when Select all in Tree uses the %s', (method) => {
  const copy = vi.fn(() => ({ status: 'copied' as const, planIds: [] }));
  const createFlatPlans = vi.fn();
  const other = { ...asset, id: 'asset-2', folderPath: [], sourceId: 'export-2' };
  render(<PlanGroupingSurface
    unassigned={[asset, other]}
    plans={[]}
    folders={{
      scope: 'SHARED',
      folders: [{ id: 'finance', name: 'Finance', parentId: null, scope: 'SHARED', revision: 1, effectiveUsePlanPermissions: true }],
    }}
    onCopySourceStructure={copy}
    onCreatePlansFromAssets={createFlatPlans}
  />);
  const sourceFooter = within(screen.getByRole('region', { name: 'Source selection' }));
  expect(sourceFooter.getByText('Select assets to see available actions.')).toBeTruthy();
  fireEvent.click(within(screen.getByRole('tree')).getByText('Finance'));
  fireEvent.click(screen.getByRole('button', { name: 'Tree' }));
  if (method === 'button') {
    fireEvent.click(screen.getByRole('button', { name: 'Select all', exact: true }));
  } else {
    fireEvent.keyDown(screen.getByLabelText('Assets without a plan tree'), { key: 'a', ctrlKey: true });
  }
  expect(sourceFooter.getByText('2 selected')).toBeTruthy();
  const add = sourceFooter.getByRole('button', { name: 'Add selected', exact: true });
  const actions = within(add.closest('.asset-selection-actions')!);
  expect(actions.getAllByRole('button')[0]).toBe(actions.getByRole('button', { name: 'Clear' }));
  expect(actions.getByRole('button', { name: 'New plan', exact: true })).toBeTruthy();
  expect(add.querySelector('[data-testid="font-awesome-6"]')?.previousElementSibling?.textContent).toBe('Add selected');
  fireEvent.click(method === 'button' ? add : sendSelection());
  expect(copy).toHaveBeenCalledWith([asset, other], { folderId: 'finance', scope: 'SHARED' });
  expect(createFlatPlans).not.toHaveBeenCalled();

  fireEvent.click(screen.getByRole('button', { name: 'List' }));
  fireEvent.click(screen.getByRole('button', { name: 'Select all', exact: true }));
  fireEvent.click(sourceFooter.getByRole('button', { name: 'Add selected', exact: true }));
  expect(createFlatPlans).toHaveBeenCalledWith([asset, other], {
    name: '2 imported assets', folderId: 'finance', scope: 'SHARED',
  });
  expect(copy).toHaveBeenCalledTimes(1);
});

it('unassigns selected right-hand assets without removing plans or folders', () => {
  const unassign = vi.fn();
  const deleteFolder = vi.fn();
  const removePlan = vi.fn();
  const assigned = { ...asset, id: 'assigned', name: 'Assigned credential' };
  render(
    <PlanGroupingSurface
      unassigned={[asset]}
      plans={[
        {
          id: 'plan',
          name: 'Finance plan',
          assets: 1,
          capacity: '1 / 10 Assets',
          valid: true,
          assignedAssets: [assigned],
        },
      ]}
      folders={{ scope: 'SHARED', folders: [], onDeleteFolder: deleteFolder }}
      onDeletePlan={removePlan}
      onUnassignMany={unassign}
    />,
  );
  const destinationFooter = within(screen.getByRole('region', { name: 'Destination selection' }));
  expect(destinationFooter.getByText('Select folders, plans, or assets to see available actions.')).toBeTruthy();
  expect(unassignSelection().getAttribute('aria-disabled')).toBe('true');
  fireEvent.focus(unassignSelection().closest('.importer-tooltip-anchor')!);
  expect(screen.getByRole('tooltip').textContent).toBe('Remove selected assets from their plans.');
  fireEvent.blur(unassignSelection().closest('.importer-tooltip-anchor')!);
  fireEvent.click(screen.getByRole('button', { name: 'Expand Finance plan' }));
  fireEvent.click(screen.getByRole('checkbox', { name: 'Select Assigned credential' }));
  expect(destinationFooter.getByText('1 selected')).toBeTruthy();
  expect(sendSelection().getAttribute('aria-disabled')).toBe('true');
  expect(unassignSelection().getAttribute('aria-disabled')).not.toBe('true');
  fireEvent.click(unassignSelection());
  expect(unassign).toHaveBeenCalledWith([assigned]);
  expect(unassignSelection().getAttribute('aria-disabled')).toBe('true');
  expect(removePlan).not.toHaveBeenCalled();
  expect(deleteFolder).not.toHaveBeenCalled();
});

it('drags only the chosen subfolder and adds multiple branches when explicitly selected', () => {
  const copy = vi.fn(() => ({ status: 'copied' as const, planIds: [] }));
  const other = { ...asset, id: 'asset-2', name: 'Other credential', folderPath: ['Finance'] };
  const standalone = { ...asset, id: 'asset-3', name: 'Root credential', folderPath: [] };
  render(
    <PlanGroupingSurface
      unassigned={[asset, other, standalone]}
      plans={[]}
      folders={{ scope: 'SHARED', folders: [] }}
      onCopySourceStructure={copy}
    />,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Tree' }));
  const north = () => screen.getByRole('checkbox', { name: 'Select folder North' });
  const finance = () => screen.getByRole('checkbox', { name: 'Select folder Finance' });
  const row = north().closest('.plan-source-group')!;
  expect(row.firstElementChild?.contains(within(row).getByRole('button', { name: /^(Collapse|Expand) folder North$/ }))).toBe(true);
  expect(row.firstElementChild?.nextElementSibling).toBe(north());
  expect(within(row).queryByLabelText('grip-dots-vertical')).toBeNull();
  expect(within(row).getByText('1 asset', { exact: true })).toBeTruthy();
  const sourceRow = screen.getByRole('checkbox', { name: 'Select source vault.json' }).closest('.plan-source-group')!;
  expect(within(sourceRow).getByText('3 assets', { exact: true })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Select all', exact: true }));
  const transfer = dataTransfer();
  fireEvent.dragStart(row, { dataTransfer: transfer });
  const target = screen.getByRole('tree', { name: 'Organisation folders' });
  fireEvent.dragOver(target, { dataTransfer: transfer });
  fireEvent.drop(target, { dataTransfer: transfer });
  const northDestination = { folderId: null, scope: 'SHARED', sourceRoots: [sourceRoot('Operations', 'North')] };
  expect(copy).toHaveBeenLastCalledWith([asset], northDestination);

  const add = () => screen.getByRole('button', { name: 'Add selected', exact: true });
  fireEvent.click(screen.getByRole('button', { name: 'Select all', exact: true }));
  fireEvent.click(north());
  fireEvent.click(add());
  expect(copy).toHaveBeenLastCalledWith([asset], northDestination);

  fireEvent.click(screen.getByRole('button', { name: 'Select all', exact: true }));
  fireEvent.click(within(row).getByText('North', { exact: true }));
  expect(row.classList.contains('is-selected')).toBe(true);
  expect(finance().closest('.plan-source-group')?.classList.contains('is-selected')).toBe(false);
  fireEvent.click(add());
  expect(copy).toHaveBeenNthCalledWith(3, [asset], northDestination);

  fireEvent.click(screen.getByRole('button', { name: 'Select all', exact: true }));
  fireEvent.click(within(row).getByText('North', { exact: true }));
  fireEvent.click(sendSelection());
  expect(copy).toHaveBeenNthCalledWith(4, [asset], northDestination);

  fireEvent.click(north());
  fireEvent.click(finance(), { ctrlKey: true });
  fireEvent.click(add());
  expect(copy).toHaveBeenLastCalledWith([asset, other], {
    folderId: null, scope: 'SHARED', sourceRoots: [sourceRoot('Operations', 'North'), sourceRoot('Finance')],
  });
});

const draftFolder = (id: string, name: string): ImportFolderDraft => ({
  id,
  name,
  parentId: null,
  revision: 0,
  scope: 'SHARED',
  usePlanPermissions: true,
  effectiveUsePlanPermissions: true,
  sourceId: 'export-1',
  sourcePath: [name],
});

it('moves a selected group of pending folders together and rejects a mixed group', () => {
  const first = draftFolder('first', 'First');
  const second = draftFolder('second', 'Second');
  const target = draftFolder('target', 'Target');
  const move = vi.fn().mockResolvedValue(undefined);
  const moveSaved = vi.fn();
  render(<PlanGroupingSurface unassigned={[]} plans={[]} folders={{
    scope: 'SHARED', folders: [target], importFolderDrafts: [first, second],
    onMoveImportFolders: move, onMoveFolder: moveSaved,
  }}/>);
  const row = (name: string) => within(screen.getByRole("tree", { name: "Organisation folders" })).getByText(name, { exact: true }).closest('[role="treeitem"]')!;
  fireEvent.click(row('First'), { ctrlKey: true });
  fireEvent.click(row('Second'), { metaKey: true });
  expect(screen.getByText('2 folders selected')).toBeTruthy();
  const transfer = dataTransfer();
  fireEvent.pointerDown(row('First'), { button: 0, pointerType: 'mouse' });
  fireEvent.dragStart(row('First'), { dataTransfer: transfer });
  fireEvent.dragOver(row('Target'), { dataTransfer: transfer });
  expect(transfer.dropEffect).toBe('move');
  fireEvent.drop(row('Target'), { dataTransfer: transfer });
  expect(move).toHaveBeenCalledWith([first, second], 'target');
  expect(moveSaved).not.toHaveBeenCalled();

  fireEvent.click(row('Target'), { shiftKey: true });
  expect(screen.getByText('3 folders selected')).toBeTruthy();
  expect(row('First').getAttribute('draggable')).not.toBe('true');
  const mixedTransfer = dataTransfer();
  fireEvent.dragStart(row('Target'), { dataTransfer: mixedTransfer });
  expect(mixedTransfer.types).toEqual([]);
});

it('uses local draft folder handlers for subfolders, rename, permissions and delete', async () => {
  const folder = draftFolder('operations', 'Operations');
  const create = vi.fn().mockResolvedValue(undefined);
  const rename = vi.fn().mockResolvedValue(undefined);
  const changePolicy = vi.fn().mockResolvedValue(undefined);
  const move = vi.fn().mockResolvedValue(undefined);
  const remove = vi.fn().mockResolvedValue(undefined);
  const server = vi.fn();
  render(<PlanGroupingSurface unassigned={[]} plans={[]} folders={{
    scope: 'SHARED', folders: [], importFolderDrafts: [folder],
    onCreateImportSubfolder: create, onRenameImportFolder: rename, onChangeImportFolderPolicy: changePolicy,
    onMoveImportFolders: move, onDeleteImportFolders: remove,
    onCreateFolder: server, onRenameFolder: server, onChangeFolderPolicy: server, onPreviewFolderChange: server,
    onMoveFolder: server, onDeleteFolder: server,
  }}/>);
  const openActions = () => fireEvent.click(screen.getByRole('button', { name: 'Actions for Operations' }));
  const click = (name: string) => fireEvent.click(screen.getByRole('button', { name, exact: true }));
  fireEvent.contextMenu(within(screen.getByRole('tree', { name: 'Organisation folders' })).getByText('Operations'));
  click('New subfolder');
  const subfolder = screen.getByRole('textbox', { name: 'New folder name' });
  fireEvent.change(subfolder, { target: { value: 'Security' } });
  fireEvent.keyDown(subfolder, { key: 'Enter' });
  await waitFor(() => expect(create).toHaveBeenCalledWith({ name: 'Security', parentId: folder.id, scope: 'SHARED', policy: null }));
  await waitFor(() => expect(screen.queryByRole('textbox', { name: 'New folder name' })).toBeNull());

  openActions();
  click('Rename');
  const renameInput = screen.getByRole('textbox', { name: 'Rename Operations' });
  fireEvent.change(renameInput, { target: { value: 'Platform' } });
  fireEvent.keyDown(renameInput, { key: 'Enter' });
  await waitFor(() => expect(rename).toHaveBeenCalledWith(folder, 'Platform'));
  await waitFor(() => expect(screen.queryByRole('textbox', { name: 'Rename Operations' })).toBeNull());

  openActions();
  click('Permissions');
  click('Save permissions');
  await waitFor(() => expect(changePolicy).toHaveBeenCalledWith(folder, null, true));
  await waitFor(() => expect(screen.queryByRole('button', { name: 'Save permissions' })).toBeNull());

  openActions();
  click('Move to');
  expect(screen.getByText('Move Operations')).toBeTruthy();
  click('Cancel');
  openActions();
  click('Delete');
  expect(screen.getByText('Remove this folder from the import? You can undo this change.')).toBeTruthy();
  click('Delete folder');
  await waitFor(() => expect(remove).toHaveBeenCalledWith([folder]));
  expect(server).not.toHaveBeenCalled();
});

it('returns the selected destination subbranch to its source using the left arrow', () => {
  const selectedChild = { ...asset, id: 'child-asset', name: 'Nested credential' };
  const outside = { ...asset, id: 'outside-asset', name: 'Other credential', folderPath: ['Other'] };
  const folders = [
    { id: 'root', name: 'Import', parentId: null },
    { id: 'selected', name: 'North', parentId: 'root' },
    { id: 'child', name: 'Nested', parentId: 'selected' },
  ].map((folder) => ({ ...folder, scope: 'SHARED' as const, revision: 1, policy: null }));
  const initial = [
    { id: 'a', name: 'North draft', folderId: 'selected', assignedAssets: [asset] },
    { id: 'b', name: 'Nested draft', folderId: 'child', assignedAssets: [selectedChild] },
    { id: 'c', name: 'Outside draft', folderId: 'root', assignedAssets: [outside] },
  ].map((plan) => ({ ...plan, assets: 1, capacity: '1 / 10 Assets', valid: true }));
  const returned = vi.fn();

  function Workspace() {
    const [plans, setPlans] = useState(initial);
    const [unassigned, setUnassigned] = useState<GroupingAsset[]>([]);
    return (
      <PlanGroupingSurface
        unassigned={unassigned}
        plans={plans}
        folders={{ scope: 'SHARED', folders }}
        onCreatePlansFromAssets={vi.fn()}
        onUnassignMany={(assets) => {
          returned(assets);
          setUnassigned(assets);
          setPlans(plans.map((plan) => ({
            ...plan,
            assignedAssets: plan.assignedAssets.filter((item) => !assets.includes(item)),
          })));
        }}
      />
    );
  }

  render(<Workspace />);
  const tree = within(screen.getByRole('tree', { name: 'Organisation folders' }));
  fireEvent.click(tree.getByRole('button', { name: 'Expand', exact: true }));
  const branch = tree.getByRole('checkbox', { name: 'Select folder North' });
  const branchAction = within(branch.closest('[role="treeitem"]')!).getByRole('button', { name: 'Expand', exact: true });
  expect(branchAction.compareDocumentPosition(branch) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  fireEvent.click(branch);
  expect(sendSelection().getAttribute('aria-disabled')).toBe('true');
  expect(unassignSelection().getAttribute('aria-disabled')).not.toBe('true');
  fireEvent.click(unassignSelection());
  expect(returned).toHaveBeenCalledExactlyOnceWith([asset, selectedChild]);
  expect(unassignSelection().getAttribute('aria-disabled')).toBe('true');
  expect(tree.getByRole('checkbox', { name: 'Select folder North' })).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Not added · 2' })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Tree' }));
  expect(within(screen.getByLabelText('Assets without a plan tree')).getByRole('checkbox', { name: 'Select folder North' })).toBeTruthy();
});

it.each(['Add selected', 'Move selected assets to destination', 'drag'])(
  'transfers a selected branch and an individually selected outside asset with %s',
  (method) => {
    const outside = { ...asset, id: 'outside', name: 'Outside credential', folderPath: ['Operations', 'Outside'] };
    const copy = vi.fn(() => ({ status: 'copied' as const, planIds: [] }));
    const createFlat = vi.fn();
    render(
      <PlanGroupingSurface
        unassigned={[asset, outside]}
        plans={[]}
        folders={{ scope: 'SHARED', folders: [] }}
        onCopySourceStructure={copy}
        onCreatePlansFromAssets={createFlat}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Tree' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select folder North' }));
    fireEvent.click(screen.getByRole('button', { name: 'Expand folder Outside' }));
    const outsideCheckbox = screen.getByRole('checkbox', { name: 'Select Outside credential' });
    fireEvent.click(outsideCheckbox);
    expect(screen.getByRole('checkbox', { name: 'Select folder North', checked: true })).toBeTruthy();
    if (method === 'drag') {
      const transfer = dataTransfer();
      const target = screen.getByRole('tree', { name: 'Organisation folders' });
      fireEvent.dragStart(outsideCheckbox.closest('.plan-asset-row')!, { dataTransfer: transfer });
      fireEvent.dragOver(target, { dataTransfer: transfer });
      expect(transfer.dropEffect).toBe('copy');
      fireEvent.drop(target, { dataTransfer: transfer });
    } else {
      fireEvent.click(screen.getByRole('button', { name: method, exact: true }));
    }
    expect(copy).toHaveBeenCalledExactlyOnceWith([asset, outside], {
      folderId: null,
      scope: 'SHARED',
      sourceRoots: [sourceRoot('Operations', 'North')],
      standaloneAssetIds: [outside.id],
    });
    expect(createFlat).not.toHaveBeenCalled();
  },
);
