import { expect, it } from 'vitest';
import {
  changeImportFolderPolicy,
  copySourceStructure,
  createImportSubfolder,
  deleteImportFolders,
  moveImportFolders,
  renameImportFolder,
  usedImportFolderLocations,
} from '@modules/importer-preview/ImporterFlow/application/importer-workspace-folder-copy';
import { createEmptyWorkspace } from '@modules/plans/domain/workspace-model';
import { movePlansToFolder, removePlan, removePlans } from '@modules/plans/domain/workspace-commands';
import {
  createHistory,
  getFolderHistoryControls,
  pushHistory,
} from '@modules/plans/domain/workspace-history';
import type { PlanFolder } from '@modules/organization/domain/plan-folder';
import { prepareImportFolders } from '@modules/organization/application/prepare-import-folders';

const sourceA = { id: 'atlas', fileName: 'operations.kdbx' };
const sourceB = { id: 'beacon', fileName: 'operations.kdbx' };
const root = { scope: 'SHARED' as const, folderId: null };
const policy = { teams: { allow: ['approved-team'], deny: [] } };
const draftsOf = (workspace: ReturnType<typeof createEmptyWorkspace>) =>
  usedImportFolderLocations(workspace).drafts;

function selected(id: string, sourceId: string, folderPath: string[]) {
  return {
    id,
    sourceId,
    folderPath,
    accepted: true,
    draft: { id, type: 'USER-PSWD', name: id, fieldBindings: {} },
    matches: (asset: { id: string }) => asset.id === id,
  };
}

it('edits and moves selected import folders locally without changing their plan IDs', async () => {
  const business: PlanFolder = {
    id: 'business', name: 'Business', parentId: null, scope: 'SHARED', revision: 4, policy,
  };
  const result = copySourceStructure(createEmptyWorkspace(), [
    selected('first', 'atlas', ['Operations', 'North']),
    selected('second', 'atlas', ['Finance']),
  ], [sourceA], [business], true, root);
  if (result.status !== 'copied') throw new Error('Copy did not produce local drafts');

  const [operations, north, finance] = draftsOf(result.workspace);
  const renamed = renameImportFolder(result.workspace, [business], operations.id, 'Platform');
  expect(draftsOf(renamed)[0]).toMatchObject({ id: operations.id, name: 'Platform', sourcePath: ['Operations'] });
  expect(() => renameImportFolder(renamed, [business], operations.id, '  finance  ')).toThrow(/already exists/);

  const moved = moveImportFolders(renamed, [business], [operations.id, north.id, finance.id], business.id);
  const [platform, child, movedFinance] = draftsOf(moved);
  expect(platform).toMatchObject({ parentId: business.id, effectivePolicy: policy, usePlanPermissions: false });
  expect(child).toMatchObject({ parentId: operations.id, effectivePolicy: policy });
  expect(movedFinance.parentId).toBe(business.id);
  expect(moved.plansByClientId).toBe(result.workspace.plansByClientId);
  expect(usedImportFolderLocations(moved).anchors).toEqual([business]);
  expect(() => moveImportFolders(moved, [business], [platform.id], child.id)).toThrow(/different destination/);
  expect(() => moveImportFolders(moved, [business], [platform.id, business.id], null)).toThrow(/only import folders/);

  const withSubfolder = createImportSubfolder(moved, [business], child.id, 'Manual subfolder');
  const manual = draftsOf(withSubfolder).at(-1)!;
  expect(manual).toMatchObject({ parentId: child.id, effectivePolicy: policy });
  const override = changeImportFolderPolicy(withSubfolder, [business], platform.id, null, true);
  expect(draftsOf(override).find(({ id }) => id === manual.id)).toMatchObject({
    effectivePolicy: null, effectiveUsePlanPermissions: true,
  });
  const stagedFolders: string[] = [];
  const locations = usedImportFolderLocations(override);
  await prepareImportFolders(locations.drafts, [business], async ({ name }) => {
    stagedFolders.push(name);
  }, [child.id], undefined, locations.anchors);
  expect(stagedFolders).toEqual(['Platform', 'North', 'Finance', 'Manual subfolder']);
  expect(() => deleteImportFolders(override, [business], [child.id])).toThrow(/Move plans and subfolders/);
  const deleted = deleteImportFolders(override, [business], [manual.id]);
  expect(draftsOf(deleted).map(({ id }) => id)).not.toContain(manual.id);
  expect(draftsOf(override).map(({ id }) => id)).toContain(manual.id);
});

it('keeps emptied import folders after moving a subfolder or its plans', async () => {
  const result = copySourceStructure(createEmptyWorkspace(), [
    selected('asset', 'atlas', ['Operations', 'North']),
  ], [sourceA], [], true, root);
  if (result.status !== 'copied') throw new Error('Copy did not produce local drafts');
  const [operations, north] = draftsOf(result.workspace);

  const movedFolder = moveImportFolders(result.workspace, [], [north.id], null);
  expect(draftsOf(movedFolder).map(({ id, parentId }) => [id, parentId]))
    .toEqual([[operations.id, null], [north.id, null]]);

  const movedPlans = movePlansToFolder(movedFolder, {
    clientIds: result.planIds,
    folderId: null,
    scope: 'SHARED',
  });
  expect(movedPlans.plansByClientId[result.planIds[0]!].folderId).toBeNull();
  expect(draftsOf(movedPlans)).toEqual(draftsOf(movedFolder));
  const preparedFolders: string[] = [];
  await prepareImportFolders(draftsOf(movedPlans), [], async ({ name }) => {
    preparedFolders.push(name);
  });
  expect(preparedFolders).toEqual(['Operations', 'North']);
  expect(draftsOf(deleteImportFolders(movedPlans, [], [operations.id]))).toEqual([draftsOf(movedPlans)[1]]);
});

it('keeps the original empty folder structure after removing copied draft plans', () => {
  const copied = copySourceStructure(createEmptyWorkspace(), [
    selected('first', 'atlas', ['Operations', 'Cloud']),
    selected('second', 'atlas', ['Operations', 'Support']),
  ], [sourceA], [], true, root);
  if (copied.status !== 'copied') throw new Error('Copy failed');
  const [first, second] = copied.planIds;
  const single = removePlan(copied.workspace, { clientId: first! });
  const bulk = removePlans(copied.workspace, { clientIds: [first!, second!] });
  expect(single.planOrder).toEqual([second]);
  expect(bulk.planOrder).toEqual([]);
  expect(draftsOf(single)).toEqual(draftsOf(copied.workspace));
  expect(draftsOf(bulk)).toEqual(draftsOf(copied.workspace));
});

it('copies distinct file roots, exact deep paths, and plan capacity in a single undoable change', () => {
  const initial = createEmptyWorkspace();
  const leaf = ['Operations', 'Cloud', 'Europe', 'Production', 'Databases', 'Read replicas'];
  const result = copySourceStructure(
    initial,
    [
      ...Array.from({ length: 12 }, (_, index) => {
        const asset = selected(`atlas-${index}`, 'atlas', leaf);
        return { ...asset, draft: { ...asset.draft, name: index % 2 ? 'billing-api-key' : 'billing-db-password' } };
      }),
      selected('atlas-literal', 'atlas', ['Operations', 'Support / Internal tools']),
      selected('beacon-leaf', 'beacon', leaf),
      selected('beacon-root', 'beacon', []),
    ],
    [sourceA, sourceB],
    [],
    true,
    root,
  );
  if (result.status !== 'copied') throw new Error('Copy did not produce local drafts');

  const folders = draftsOf(result.workspace);
  const roots = folders.filter(({ parentId }) => parentId === null);
  expect(roots.map(({ name }) => name)).toEqual(['operations.kdbx', 'operations.kdbx (2)']);
  expect(roots.every(({ usePlanPermissions }) => usePlanPermissions)).toBe(true);
  const replicas = folders.filter(({ name }) => name === 'Read replicas');
  expect(replicas.map(({ sourcePath }) => sourcePath)).toEqual([leaf, leaf]);
  expect(folders.some(({ name }) => name === 'Support / Internal tools')).toBe(true);
  const plans = Object.values(result.workspace.plansByClientId);
  expect(
    plans.filter(({ folderId }) => folderId === replicas[0].id).map(({ name, assets }) => [name, assets.length]),
  ).toEqual([['billing 1', 10], ['billing 2', 2]]);
  expect(plans.find(({ assets }) => assets[0].id === 'beacon-root')?.folderId).toBe(roots[1].id);
  const history = pushHistory(createHistory(initial), result.workspace);
  const catalog = { hasLoaded: true, scope: 'SHARED' as const, folders: [] };
  const undone = getFolderHistoryControls(history, catalog).undo(history);
  expect(draftsOf(undone.present)).toEqual([]);
  expect(getFolderHistoryControls(undone, catalog).redo(undone).present).toBe(result.workspace);
});

it('starts each selected branch at its chosen folder and keeps its original path for reuse', () => {
  const north = ['Operations', 'North'];
  const vault = [...north, 'Vault'];
  const options = { ...root, sourceRoots: [
    { sourceId: 'atlas', path: vault },
    { sourceId: 'atlas', path: north },
    { sourceId: 'atlas', path: ['Operations', 'South'] },
  ] };
  const assets = [selected('north', 'atlas', vault), selected('south', 'atlas', ['Operations', 'South'])];
  const result = copySourceStructure(createEmptyWorkspace(), assets, [sourceA, sourceB], [], true, options);
  if (result.status !== 'copied') throw new Error('Branch copy failed');

  const [northDraft, vaultDraft, southDraft] = draftsOf(result.workspace);
  expect([northDraft, vaultDraft, southDraft]).toMatchObject([
    { name: 'North', parentId: null, sourcePath: north },
    { name: 'Vault', parentId: northDraft.id, sourcePath: vault },
    { name: 'South', parentId: null, sourcePath: ['Operations', 'South'] },
  ]);
  const repeated = copySourceStructure(result.workspace, [selected('second-north', 'atlas', vault)],
    [sourceA, sourceB], [], true, { ...options, folderId: northDraft.id });
  if (repeated.status !== 'copied') throw new Error('Drop onto copied branch failed');
  expect(draftsOf(repeated.workspace)).toEqual(draftsOf(result.workspace));
  expect(copySourceStructure(createEmptyWorkspace(), [selected('outside', 'atlas', ['Operations'])],
    [sourceA, sourceB], [], true, options).status).toBe('invalid');
});

it('keeps source wrappers when selected branches span multiple source files', () => {
  const path = ['Operations', 'Vault'];
  const result = copySourceStructure(createEmptyWorkspace(), [
    selected('atlas-vault', 'atlas', path), selected('beacon-vault', 'beacon', path),
  ], [sourceA, sourceB], [], true, { ...root, sourceRoots: [
    { sourceId: 'atlas', path }, { sourceId: 'beacon', path },
  ] });
  if (result.status !== 'copied') throw new Error('Branch copy failed');
  expect(draftsOf(result.workspace).map(({ name }) => name)).toEqual([
    'operations.kdbx', 'Vault', 'operations.kdbx (2)', 'Vault',
  ]);
});

it('requires an intentional collision choice and preserves preloaded folders and root entries', () => {
  const initial = createEmptyWorkspace();
  const operations: PlanFolder = {
    id: 'business-operations',
    name: 'Operations',
    parentId: null,
    scope: 'SHARED',
    revision: 4,
    policy,
    effectivePolicy: policy,
  };
  const assets = [
    selected('root-asset', 'atlas', []),
    selected('nested-asset', 'atlas', ['Operations']),
  ];
  const conflict = copySourceStructure(initial, assets, [sourceA], [operations], true, root);
  if (conflict.status !== 'conflict') throw new Error('Existing destination collision was missed');
  expect(conflict).toMatchObject({ paths: ['Operations'], canCreate: true });
  const reused = copySourceStructure(initial, assets, [sourceA], [operations], false, {
    ...root,
    collisions: { [conflict.conflictKey]: 'reuse' },
  });
  if (reused.status !== 'copied') throw new Error('Existing folder was not reused');
  expect(usedImportFolderLocations(reused.workspace)).toEqual({
    drafts: [],
    anchors: [operations],
  });
  expect(Object.values(reused.workspace.plansByClientId).map(({ folderId }) => folderId)).toEqual([
    null,
    operations.id,
  ]);
  const renamed = copySourceStructure(initial, assets, [sourceA], [operations], true, {
    ...root,
    collisions: { [conflict.conflictKey]: 'rename' },
  });
  if (renamed.status !== 'copied') throw new Error('Renamed folder was not proposed');
  expect(draftsOf(renamed.workspace)).toMatchObject([
    { name: 'Operations (2)', usePlanPermissions: true },
  ]);
  const ambiguousFolders = [operations, { ...operations, id: 'another-operations' }];
  const automatic = copySourceStructure(initial, assets, [sourceA], ambiguousFolders, true, root);
  if (automatic.status !== 'copied') throw new Error('Ambiguous folder should be renamed');
  expect(draftsOf(automatic.workspace)).toMatchObject([{ name: 'Operations (2)' }]);
  expect(copySourceStructure(initial, assets, [sourceA], ambiguousFolders, false, root))
    .toMatchObject({ status: 'invalid', message: 'You do not have permission to create folders here.' });
  expect(copySourceStructure(initial, assets, [sourceA], [operations], false, root))
    .toMatchObject({ status: 'conflict', paths: ['Operations'], canCreate: false });

  const vault = { ...operations, id: 'business-vault', name: 'Vault' };
  const nextConflict = copySourceStructure(
    initial,
    [...assets, selected('vault-asset', 'atlas', ['Vault'])],
    [sourceA],
    [operations, vault],
    true,
    { ...root, collisions: { [conflict.conflictKey]: 'reuse' } },
  );
  expect(nextConflict).toMatchObject({ status: 'conflict', paths: ['Vault'], canCreate: true });
});

it('reuses a proposed branch on a later drop and keeps the destination policy', () => {
  const base: PlanFolder = {
    id: 'destination',
    name: 'Development',
    parentId: null,
    scope: 'SHARED',
    revision: 1,
    policy,
    effectivePolicy: policy,
  };
  const options = { ...root, folderId: base.id };
  const path = ['Team', 'Vault'];
  const first = copySourceStructure(
    createEmptyWorkspace(),
    [selected('first', 'atlas', path)],
    [sourceA],
    [base],
    true,
    options,
  );
  if (first.status !== 'copied') throw new Error('First drop failed');
  const second = copySourceStructure(
    first.workspace,
    [selected('second', 'atlas', path)],
    [sourceA],
    [base],
    true,
    options,
  );
  if (second.status !== 'copied') throw new Error('Second drop failed');
  expect(draftsOf(second.workspace)).toEqual(draftsOf(first.workspace));
  expect(
    draftsOf(second.workspace).every(({ effectivePolicy }) => effectivePolicy === policy),
  ).toBe(true);
  const team = draftsOf(first.workspace).find(({ name }) => name === 'Team')!;
  const third = copySourceStructure(
    second.workspace,
    [selected('third', 'atlas', path)],
    [sourceA],
    [base],
    true,
    { ...options, folderId: team.id },
  );
  if (third.status !== 'copied') throw new Error('Drop onto existing draft failed');
  expect(draftsOf(third.workspace)).toEqual(draftsOf(first.workspace));
});

it('copies the selected branch and puts individually added assets directly under the destination', () => {
  const branch = ['Operations', 'Cloud'];
  const destination: PlanFolder = {
    id: 'destination', name: 'Destination', parentId: null, scope: 'SHARED', revision: 1, policy,
  };
  const result = copySourceStructure(createEmptyWorkspace(), [
    selected('dashboard', 'atlas', branch),
    selected('replica', 'atlas', [...branch, 'Databases']),
    selected('loose', 'beacon', ['Support', 'Internal tools']),
  ], [sourceA, sourceB], [destination], true, {
    ...root,
    folderId: destination.id,
    sourceRoots: [{ sourceId: 'atlas', path: branch }],
    standaloneAssetIds: ['loose'],
  });
  if (result.status !== 'copied') throw new Error('Mixed copy failed');
  const [cloud, databases] = draftsOf(result.workspace);
  expect(draftsOf(result.workspace)).toEqual([
    expect.objectContaining({ name: 'Cloud', parentId: destination.id }),
    expect.objectContaining({ name: 'Databases', parentId: cloud.id }),
  ]);
  const plansByAsset = Object.fromEntries(Object.values(result.workspace.plansByClientId).map((plan) => [
    plan.assets[0]!.id, [plan.name, plan.folderId],
  ]));
  expect(plansByAsset).toEqual({
    dashboard: ['dashboard', cloud.id],
    replica: ['replica', databases.id],
    loose: ['loose', destination.id],
  });
});

it('creates related plans in the same leaf and keeps uncertain and cross-folder assets separate', () => {
  const production = ['Archive', 'Production'];
  const databases = [...production, 'Databases'];
  const asset = (id: string, name: string, path: string[]) => {
    const entry = selected(id, 'atlas', path);
    return { ...entry, draft: { ...entry.draft, name } };
  };
  const result = copySourceStructure(createEmptyWorkspace(), [
    asset('billing-db', 'Billing-db-password', databases),
    asset('billing-api', 'billing-api-key', databases),
    asset('grafana-admin', 'Grafana-admin', databases),
    asset('grafana-key', 'grafana-api-key', databases),
    asset('vpn', 'VPN', databases),
    asset('billing-parent', 'Billing-admin', production),
  ], [sourceA], [], true, {
    ...root,
    sourceRoots: [{ sourceId: 'atlas', path: production }],
  });
  if (result.status !== 'copied') throw new Error('Copy did not produce local drafts');
  const [parentFolder, leafFolder] = draftsOf(result.workspace);
  expect(parentFolder).toMatchObject({ name: 'Production', parentId: null });
  expect(leafFolder).toMatchObject({ name: 'Databases', parentId: parentFolder.id });
  expect(result.planIds.map((id) => {
    const plan = result.workspace.plansByClientId[id]!;
    return [plan.name, plan.folderId, plan.assets.map(({ id }) => id)];
  })).toEqual([
    ['Billing', leafFolder.id, ['billing-db', 'billing-api']],
    ['Grafana', leafFolder.id, ['grafana-admin', 'grafana-key']],
    ['VPN', leafFolder.id, ['vpn']],
    ['Billing-admin', parentFolder.id, ['billing-parent']],
  ]);
});

it('uses the next available suffix for distinct branches of the same source', () => {
  const sourceRoots = ['Production', 'Staging', 'Recovery'].map((environment) => ({
    sourceId: sourceA.id,
    path: [environment, 'Databases'],
  }));
  const assets = sourceRoots.map(({ sourceId, path }, index) => selected(String(index), sourceId, path));
  const copied = copySourceStructure(createEmptyWorkspace(), assets, [sourceA], [], true, {
    ...root,
    sourceRoots,
  });
  if (copied.status !== 'copied') throw new Error('Draft folder collisions should be renamed automatically');
  expect(draftsOf(copied.workspace).map(({ name, parentId }) => [name, parentId])).toEqual([
    ['Databases', null],
    ['Databases (2)', null],
    ['Databases (3)', null],
  ]);
});

it('fits generated plan names and suffixes within the plan name limit', () => {
  const service = 'Billing'.repeat(24);
  const title = `${service}-password`;
  const result = copySourceStructure(createEmptyWorkspace(), Array.from({ length: 11 }, (_, index) => {
    const asset = selected(`billing-${index}`, 'atlas', ['Databases']);
    return { ...asset, draft: { ...asset.draft, name: title } };
  }), [sourceA], [], true, root);
  if (result.status !== 'copied') throw new Error('Copy did not produce local drafts');
  const plans = result.planIds.map((id) => result.workspace.plansByClientId[id]!);
  expect(plans.map(({ name }) => name)).toEqual([service.slice(0, 158) + ' 1', service.slice(0, 158) + ' 2']);
  expect(plans.flatMap(({ assets }) => assets).every(({ name }) => name === title)).toBe(true);
});
