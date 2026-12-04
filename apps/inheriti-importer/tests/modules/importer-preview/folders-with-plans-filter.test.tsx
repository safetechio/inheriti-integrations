// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { OrganizationFolderTree } from '@modules/importer-preview/PlanGroupingSurface/components/OrganizationFolderTree';
import type { PlanDraft } from '@modules/importer-preview/PlanGroupingSurface/types';

afterEach(cleanup);

const folders = [
  { id: 'parent', name: 'Engineering', parentId: null },
  { id: 'child', name: 'Production', parentId: 'parent' },
  { id: 'empty-child', name: 'In progress', parentId: 'parent' },
  { id: 'empty-root', name: 'Archive', parentId: null },
].map((folder) => ({ ...folder, scope: 'SHARED' as const, revision: 1 }));

const plans: PlanDraft[] = [
  {
    id: 'deep',
    folderId: 'child',
    name: 'Deployment credentials',
    assets: 1,
    capacity: '5',
    valid: true,
  },
  { id: 'root', folderId: null, name: 'Shared root plan', assets: 1, capacity: '5', valid: true },
  {
    id: 'private',
    folderId: 'empty-root',
    name: 'Private draft',
    assets: 1,
    capacity: '5',
    valid: true,
    sharingModel: 'PRIVATE',
  },
];

const workspace = { folders, scope: 'SHARED' as const };
const toggle = () => screen.getByRole('button', { name: 'With plans' });
const search = (value: string) =>
  fireEvent.change(screen.getByRole('textbox', { name: 'Search folders or plans' }), {
    target: { value },
  });

it('shows the empty drop zone while With plans hides folders with no drafts', () => {
  render(<OrganizationFolderTree workspace={workspace} plans={[]} dragAssets={[]} />);
  expect(screen.getByText('Archive')).toBeTruthy();
  expect(screen.getByRole('region', { name: 'Destination selection' })).toBeTruthy();

  fireEvent.click(toggle());
  const tree = screen.getByRole('tree', { name: 'Organisation folders' });
  expect(within(tree).queryByRole('treeitem')).toBeNull();
  expect(within(tree).getByText('Nothing added yet')).toBeTruthy();
  expect(screen.queryByRole('region', { name: 'Destination selection' })).toBeNull();

  fireEvent.click(toggle());
  expect(screen.getByText('Archive')).toBeTruthy();
  expect(within(tree).queryByText('Nothing added yet')).toBeNull();
});

it('filters empty folders while retaining matching plans, their ancestors, and root plans', () => {
  render(<OrganizationFolderTree workspace={workspace} plans={plans} dragAssets={[]} />);
  expect(toggle().getAttribute('aria-pressed')).toBe('false');
  expect(screen.getByText('Archive')).toBeTruthy();

  fireEvent.click(toggle());
  expect(toggle().getAttribute('aria-pressed')).toBe('true');
  expect(screen.queryByText('Archive')).toBeNull();
  expect(screen.getByText('Shared root plan')).toBeTruthy();

  search('engineering');
  expect(screen.getByText('Engineering')).toBeTruthy();
  expect(screen.getByText('Production')).toBeTruthy();
  expect(screen.getByText('Deployment credentials')).toBeTruthy();
  expect(screen.queryByText('In progress')).toBeNull();
  expect(screen.queryByText('Shared root plan')).toBeNull();

  search('In progress');
  expect(screen.getByText('No draft plans match this search.')).toBeTruthy();
  expect(screen.queryByText('Engineering')).toBeNull();

  fireEvent.click(toggle());
  expect(screen.getByText('In progress')).toBeTruthy();
  expect(screen.getByText('Engineering')).toBeTruthy();
});

it.each(['', 'Production'])('retains a copied folder after its last plan is deleted with With plans and search %j', (query) => {
  const copied = { ...folders[1]!, sourceId: 'source', sourcePath: ['Production'] };
  const importedWorkspace = { ...workspace, importFolderDrafts: [copied] };
  const tree = (currentPlans: PlanDraft[]) => (
    <OrganizationFolderTree workspace={importedWorkspace} plans={currentPlans} dragAssets={[]} />
  );
  const view = render(tree(plans));
  fireEvent.click(toggle());
  if (query) search(query);
  else {
    const parent = screen.getByRole('treeitem', { name: /Engineering/ });
    fireEvent.click(within(parent).getByRole('button', { name: 'Expand' }));
    const folder = screen.getByRole('treeitem', { name: /Production/ });
    fireEvent.click(within(folder).getByRole('button', { name: 'Expand' }));
  }
  expect(screen.getByText('Deployment credentials')).toBeTruthy();

  view.rerender(tree(plans.filter(({ id }) => id !== 'deep')));
  expect(screen.queryByText('Deployment credentials')).toBeNull();
  const folder = screen.getByRole('treeitem', { name: /Production/ });
  expect(within(folder).getByText('0 draft plans')).toBeTruthy();
  expect(toggle().getAttribute('aria-pressed')).toBe('true');
  expect(screen.getByRole<HTMLInputElement>('textbox', { name: 'Search folders or plans' }).value).toBe(query);
  expect(screen.queryByText('Archive')).toBeNull();
});

it('reveals a nested plan and keeps the filter enabled after clearing an unrelated search', () => {
  const tree = (revealRequest?: { id: string; rename: boolean; sequence: number }) => (
    <OrganizationFolderTree
      workspace={workspace}
      plans={plans}
      dragAssets={[]}
      revealRequest={revealRequest}
    />
  );
  const view = render(tree());
  fireEvent.click(toggle());
  search('Archive');
  expect(screen.queryByText('Deployment credentials')).toBeNull();

  view.rerender(tree({ id: 'deep', rename: false, sequence: 1 }));
  expect(toggle().getAttribute('aria-pressed')).toBe('true');
  expect(screen.getByText('Deployment credentials')).toBeTruthy();
  expect(screen.queryByText('Archive')).toBeNull();
});

it('retains the selected destination and opens the folder editor when filtering', () => {
  const onCreateFolder = vi.fn(async () => {});
  const onTargetFolderChange = vi.fn();
  render(
    <OrganizationFolderTree
      workspace={{ ...workspace, onCreateFolder }}
      plans={plans}
      dragAssets={[]}
      targetFolderId="empty-root"
      onTargetFolderChange={onTargetFolderChange}
    />,
  );
  fireEvent.click(toggle());
  expect(screen.getByRole('button', { name: 'Use organisation root' }).textContent).toContain(
    'Archive',
  );
  expect(onTargetFolderChange).not.toHaveBeenCalled();

  fireEvent.click(screen.getByRole('button', { name: 'New folder' }));
  expect(toggle().getAttribute('aria-pressed')).toBe('false');
  expect(screen.getByRole('textbox', { name: 'New folder name' })).toBeTruthy();
});

it('opens the subfolder editor inside a collapsed search match with With plans enabled', () => {
  render(
    <OrganizationFolderTree
      workspace={{ ...workspace, onCreateFolder: vi.fn(async () => {}) }}
      plans={plans}
      dragAssets={[]}
    />,
  );
  fireEvent.click(toggle());
  search('engineering');
  const parent = screen.getByRole('treeitem', { name: /Engineering/ });
  fireEvent.click(within(parent).getByRole('button', { name: 'Collapse' }));
  expect(screen.queryByText('Production')).toBeNull();

  fireEvent.click(within(parent).getByRole('button', { name: 'Actions for Engineering' }));
  fireEvent.click(screen.getByRole('button', { name: 'New subfolder' }));
  expect(toggle().getAttribute('aria-pressed')).toBe('false');
  expect(screen.getByRole('textbox', { name: 'New folder name' })).toBeTruthy();
  expect(screen.getByText('Production')).toBeTruthy();
});
