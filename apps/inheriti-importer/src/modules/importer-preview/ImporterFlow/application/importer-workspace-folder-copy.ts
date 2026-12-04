import {
  canCreatePlanAtDestination,
  type FolderTeamsPolicy,
  type ImportFolderDraft,
  type PlanFolder,
} from '@modules/organization/domain/plan-folder';
import {
  createSuggestedPlanBatch,
  MAX_ASSETS_PER_DRAFT_PLAN,
  type BulkAssetSelection,
  type SuggestedPlanBatch,
} from '@modules/plans/domain/workspace-bulk-commands';
import type { WorkspaceState } from '@modules/plans/domain/workspace-model';
import {
  moveRoots,
  validFolderDestination,
} from '../../PlanGroupingSurface/components/OrganizationFolderTree/hooks/folder-drag-move';
import type {
  CopySourceStructureOptions,
  CopySourceStructureResult,
} from '../../PlanGroupingSurface/types';
import { fitSuggestedPlanName, suggestFolderPlans } from '../domain/suggest-folder-plans';

type Source = { id: string; fileName: string };
type SourceSelection = BulkAssetSelection & { sourceId: string; folderPath: string[] };
type CopyResult =
  | Exclude<CopySourceStructureResult, { status: 'copied' }>
  | { status: 'copied'; workspace: WorkspaceState; planIds: string[] };

const folderNameLimit = 120;
const nameKey = (name: string) => name.trim().toLowerCase();

function suggestPlansAtDestination(
  assets: readonly SourceSelection[],
  folderId: string | null,
): SuggestedPlanBatch[] | undefined {
  const available = new Map(assets.map((asset) => [asset.id, asset]));
  if (available.size !== assets.length) return undefined;
  const suggestions = suggestFolderPlans(assets.map(({ id, draft }) => ({ id, name: draft.name })));
  const plans: SuggestedPlanBatch[] = [];
  for (const { name, assetIds } of suggestions) {
    if (!name.trim() || !assetIds.length) return undefined;
    const members: SourceSelection[] = [];
    for (const id of assetIds) {
      const asset = available.get(id);
      if (!asset) return undefined;
      members.push(asset);
      available.delete(id);
    }
    const count = Math.ceil(members.length / MAX_ASSETS_PER_DRAFT_PLAN);
    for (let index = 0; index < count; index++) {
      const offset = index * MAX_ASSETS_PER_DRAFT_PLAN;
      const suffix = count === 1 ? '' : ` ${index + 1}`;
      const title = fitSuggestedPlanName(name, suffix.length);
      plans.push({
        id: crypto.randomUUID(),
        name: title + suffix,
        folderId,
        assets: members.slice(offset, offset + MAX_ASSETS_PER_DRAFT_PLAN),
      });
    }
  }
  return available.size ? undefined : plans;
}

function availableName(name: string, occupied: ReadonlySet<string>): string {
  for (let number = 2; ; number++) {
    const suffix = ` (${number})`;
    const candidate = name.slice(0, folderNameLimit - suffix.length).trimEnd() + suffix;
    if (!occupied.has(nameKey(candidate))) return candidate;
  }
}

export function usedImportFolderLocations(workspace: WorkspaceState) {
  const drafts = workspace.importFolderDrafts ?? [];
  const anchors = workspace.importFolderAnchors ?? [];
  const byId = new Map([...drafts, ...anchors].map((folder) => [folder.id, folder]));
  const used = new Set<string>();
  const destinations = [
    ...Object.values(workspace.plansByClientId).map(({ folderId }) => folderId),
    ...drafts.map(({ id }) => id),
  ];
  for (let id of destinations) {
    while (id && byId.has(id) && !used.has(id)) {
      used.add(id);
      id = byId.get(id)!.parentId;
    }
  }
  return {
    drafts,
    anchors: anchors.filter(({ id }) => used.has(id)),
  };
}

function validateDraftFolderName(
  input: string,
  siblings: readonly PlanFolder[],
): string {
  const name = input.trim();
  if (!name || name.length > folderNameLimit)
    throw new Error('Folder names must contain between 1 and 120 characters.');
  if (siblings.some((sibling) => nameKey(sibling.name) === nameKey(name)))
    throw new Error('A folder with this name already exists at the destination.');
  return name;
}

export function renameImportFolder(
  workspace: WorkspaceState,
  existingFolders: readonly PlanFolder[],
  folderId: string,
  input: string,
): WorkspaceState {
  const { drafts } = usedImportFolderLocations(workspace);
  const folder = drafts.find(({ id }) => id === folderId);
  if (!folder || existingFolders.some(({ id }) => id === folderId))
    throw new Error('This folder is no longer an import draft. Refresh the folder list and try again.');

  const name = validateDraftFolderName(input, [...existingFolders, ...drafts].filter((sibling) =>
    sibling.id !== folderId && sibling.scope === folder.scope && sibling.parentId === folder.parentId,
  ));
  if (name === folder.name) return workspace;

  return {
    ...workspace,
    importFolderDrafts: workspace.importFolderDrafts?.map((draft) =>
      draft.id === folderId ? { ...draft, name, revision: draft.revision + 1 } : draft,
    ),
  };
}

function applyImportFolderParent(folder: ImportFolderDraft, parent?: PlanFolder): ImportFolderDraft {
  const usePlanPermissions = folder.customPermissions ? Boolean(folder.usePlanPermissions) : !parent;
  const inherits = !folder.policy && !usePlanPermissions;
  return {
    ...folder,
    parentId: parent?.id ?? null,
    revision: folder.revision + 1,
    usePlanPermissions,
    effectivePolicy: inherits ? (parent?.effectivePolicy ?? parent?.policy ?? null) : (folder.policy ?? null),
    effectiveUsePlanPermissions: usePlanPermissions ||
      (inherits && (parent?.effectiveUsePlanPermissions ?? parent?.usePlanPermissions ?? false)),
  };
}

function updateImportFolderBranches(
  workspace: WorkspaceState,
  drafts: readonly ImportFolderDraft[],
  persistedIds: ReadonlySet<string>,
  roots: ImportFolderDraft[],
  parent?: PlanFolder,
): WorkspaceState {
  const children = new Map<string, ImportFolderDraft[]>();
  for (const folder of drafts) {
    if (!folder.parentId) continue;
    const siblings = children.get(folder.parentId) ?? [];
    siblings.push(folder);
    children.set(folder.parentId, siblings);
  }
  const updated = new Map<string, ImportFolderDraft>();
  const visit = (folder: ImportFolderDraft, destination?: PlanFolder) => {
    if (persistedIds.has(folder.id))
      throw new Error('This branch contains folders that were already created in Business.');
    const next = applyImportFolderParent(folder, destination);
    updated.set(folder.id, next);
    for (const child of children.get(folder.id) ?? []) visit(child, next);
  };
  for (const root of roots) visit(root, parent);
  return {
    ...workspace,
    importFolderDrafts: workspace.importFolderDrafts?.map((folder) => updated.get(folder.id) ?? folder),
  };
}

export function moveImportFolders(
  workspace: WorkspaceState,
  existingFolders: readonly PlanFolder[],
  folderIds: readonly string[],
  parentId: string | null,
): WorkspaceState {
  const { drafts, anchors } = usedImportFolderLocations(workspace);
  const draftById = new Map(drafts.map((folder) => [folder.id, folder]));
  const savedById = new Map(existingFolders.map((folder) => [folder.id, folder]));
  const ids = [...new Set(folderIds)];
  if (ids.some((id) => !draftById.has(id) || savedById.has(id)))
    throw new Error('Select only import folders to move them together.');
  const folders = [...drafts.filter(({ id }) => !savedById.has(id)), ...existingFolders];
  const roots = moveRoots(folders, ids);
  if (!validFolderDestination(folders, roots, parentId, 'SHARED') ||
      !canCreatePlanAtDestination(parentId, 'SHARED', folders))
    throw new Error('Choose a different destination that allows plans.');

  const moving = new Set(roots.map(({ id }) => id));
  const names = new Set(folders.filter((folder) =>
    folder.parentId === parentId && folder.scope === 'SHARED' && !moving.has(folder.id),
  ).map(({ name }) => nameKey(name)));
  for (const folder of roots) {
    const name = nameKey(folder.name);
    if (names.has(name)) throw new Error(`“${folder.name}” already exists at the destination.`);
    names.add(name);
  }

  const anchorById = new Map(anchors.map((folder) => [folder.id, folder]));
  const byId = new Map(folders.map((folder) => [folder.id, folder]));
  const visited = new Set<string>();
  for (let id = parentId; id !== null;) {
    const folder = byId.get(id);
    if (!folder || visited.has(id)) throw new Error('The destination path is no longer available.');
    visited.add(id);
    if (savedById.has(id) && !anchorById.has(id)) anchorById.set(id, folder);
    id = folder.parentId;
  }

  const parent = parentId ? byId.get(parentId) : undefined;
  return {
    ...updateImportFolderBranches(workspace, drafts, new Set(savedById.keys()),
      roots.map(({ id }) => draftById.get(id)!), parent),
    importFolderAnchors: [...anchorById.values()],
  };
}

export function createImportSubfolder(
  workspace: WorkspaceState,
  existingFolders: readonly PlanFolder[],
  parentId: string | null,
  input: string,
): WorkspaceState {
  const { drafts } = usedImportFolderLocations(workspace);
  const parent = drafts.find(({ id }) => id === parentId);
  if (!parent || existingFolders.some(({ id }) => id === parentId))
    throw new Error('This parent folder is no longer an import draft.');
  const name = validateDraftFolderName(input, [...existingFolders, ...drafts].filter((sibling) =>
    sibling.scope === parent.scope && sibling.parentId === parentId,
  ));
  const draft = applyImportFolderParent({
    id: crypto.randomUUID(), name, parentId, scope: parent.scope, revision: -1,
    sourcePath: [], policy: null,
  }, parent);
  return { ...workspace, importFolderDrafts: [...(workspace.importFolderDrafts ?? []), draft] };
}

export function changeImportFolderPolicy(
  workspace: WorkspaceState,
  existingFolders: readonly PlanFolder[],
  folderId: string,
  policy: FolderTeamsPolicy | null,
  usePlanPermissions = false,
): WorkspaceState {
  const { drafts } = usedImportFolderLocations(workspace);
  const folder = drafts.find(({ id }) => id === folderId);
  const savedIds = new Set(existingFolders.map(({ id }) => id));
  if (!folder || savedIds.has(folderId))
    throw new Error('This folder is no longer an import draft.');
  const parent = [...existingFolders, ...drafts].find(({ id }) => id === folder.parentId);
  if (folder.parentId && !parent)
    throw new Error('The parent folder is no longer available.');
  if (policy && usePlanPermissions)
    throw new Error('Choose one permission policy for this folder.');
  if (!policy && !usePlanPermissions && !parent)
    throw new Error('Choose a permission policy for this folder.');
  return updateImportFolderBranches(workspace, drafts, savedIds, [{
    ...folder,
    policy,
    usePlanPermissions,
    customPermissions: policy || usePlanPermissions ? true : undefined,
  }], parent);
}

export function deleteImportFolders(
  workspace: WorkspaceState,
  existingFolders: readonly PlanFolder[],
  folderIds: readonly string[],
): WorkspaceState {
  const { drafts } = usedImportFolderLocations(workspace);
  const ids = new Set(folderIds);
  const draftIds = new Set(drafts.map(({ id }) => id));
  if (folderIds.some((id) => !draftIds.has(id)) || existingFolders.some(({ id }) => ids.has(id)))
    throw new Error('Select only import folders to delete them together.');
  if (
    Object.values(workspace.plansByClientId).some(({ folderId }) => folderId && ids.has(folderId)) ||
    [...existingFolders, ...drafts].some(({ parentId }) => parentId && ids.has(parentId))
  ) throw new Error('Move plans and subfolders out before deleting this folder.');
  return {
    ...workspace,
    importFolderDrafts: workspace.importFolderDrafts?.filter(({ id }) => !ids.has(id)),
  };
}

export function copySourceStructure(
  workspace: WorkspaceState,
  selected: SourceSelection[],
  sources: readonly Source[],
  existingFolders: readonly PlanFolder[],
  mayCreateFolders: boolean,
  options: CopySourceStructureOptions,
): CopyResult {
  const { scope, folderId } = options;
  const invalid = (message: string): CopyResult => ({ status: 'invalid', message });
  if (!selected.length || selected.some(({ accepted }) => !accepted))
    return invalid('Only accepted assets can be copied.');

  const used = usedImportFolderLocations(workspace);
  const drafts = [...used.drafts];
  const anchors = new Map(used.anchors.map((folder) => [folder.id, folder]));
  const byId = new Map([...drafts, ...existingFolders].map((folder) => [folder.id, folder]));
  const draftById = new Map(drafts.map((folder) => [folder.id, folder]));
  const siblingsByParent = new Map<string | null, PlanFolder[]>();
  for (const folder of byId.values()) {
    if (folder.scope !== scope) continue;
    const siblings = siblingsByParent.get(folder.parentId) ?? [];
    siblings.push(folder);
    siblingsByParent.set(folder.parentId, siblings);
  }
  const base = folderId === null ? null : byId.get(folderId);
  if (folderId !== null && !canCreatePlanAtDestination(folderId, scope, base ? [base] : []))
    return invalid('Choose a destination with a valid folder policy.');

  const sourceNames = new Map<string, string>();
  const occupiedSourceNames = new Set<string>();
  for (const source of sources) {
    const baseName = (source.fileName.trim() || 'Source').slice(0, folderNameLimit).trimEnd();
    const name = occupiedSourceNames.has(nameKey(baseName))
      ? availableName(baseName, occupiedSourceNames)
      : baseName;
    occupiedSourceNames.add(nameKey(name));
    sourceNames.set(source.id, name);
  }

  const sourceRoots = options.sourceRoots?.slice().sort((a, b) => a.path.length - b.path.length);
  const standaloneIds = new Set(options.standaloneAssetIds);
  const selectedSourceCount = new Set(
    selected.filter(({ id }) => !standaloneIds.has(id)).map(({ sourceId }) => sourceId),
  ).size;
  const groups = new Map<string, { sourceId: string; path: string[]; assets: SourceSelection[] }>();
  for (const asset of selected) {
    if (!sourceNames.has(asset.sourceId))
      return invalid('The source changed. Select the assets again.');
    const key = standaloneIds.has(asset.id)
      ? JSON.stringify([asset.id])
      : JSON.stringify([asset.sourceId, asset.folderPath]);
    const group = groups.get(key) ?? {
      sourceId: asset.sourceId,
      path: asset.folderPath,
      assets: [],
    };
    group.assets.push(asset);
    groups.set(key, group);
  }

  // Include the destination parent in the key, so repeated drops reuse the same branch.
  const resolved = new Map<string, PlanFolder>();
  const plans: SuggestedPlanBatch[] = [];
  for (const { sourceId, path, assets } of groups.values()) {
    const sourceName = sourceNames.get(sourceId)!;
    const standalone = standaloneIds.has(assets[0]!.id);
    const sourceRoot = sourceRoots?.find((root) =>
      root.sourceId === sourceId && root.path.every((segment, index) => path[index] === segment),
    );
    if (sourceRoots && !sourceRoot && !standalone)
      return invalid('The selected assets are outside the copied source folders. Select them again.');

    const draftBase = base ? draftById.get(base.id) : undefined;
    const matchingBase =
      draftBase?.sourceId === sourceId &&
      draftBase.sourcePath.every((segment, index) => path[index] === segment)
        ? draftBase
        : undefined;
    const offset = Math.max((sourceRoot?.path.length ?? 0) - 1, matchingBase?.sourcePath.length ?? 0);
    const segments = standalone ? [] : path.slice(offset).map((name, index) => ({ name, sourcePath: path.slice(0, offset + index + 1) }));
    const wrapSource = sourceRoot?.path.length ? selectedSourceCount > 1 : sources.length > 1;
    if (!standalone && wrapSource && !matchingBase) segments.unshift({ name: sourceName, sourcePath: [] });
    let parent = base;
    const destinationPath: string[] = [];
    for (const { name: segment, sourcePath } of segments) {
      const name = segment.trim();
      if (!name || name.length > folderNameLimit)
        return invalid('Source folder names must contain between 1 and 120 characters.');
      destinationPath.push(name);
      const key = JSON.stringify([parent?.id ?? null, sourceId, sourcePath]);
      const known = resolved.get(key);
      if (known) {
        parent = known;
        continue;
      }

      const parentId = parent?.id ?? null;
      const siblings = siblingsByParent.get(parentId) ?? [];
      const own = siblings.find(({ id }) => {
        const draft = draftById.get(id);
        return (
          draft?.sourceId === sourceId &&
          JSON.stringify(draft.sourcePath) === JSON.stringify(sourcePath)
        );
      });
      const matches = siblings.filter((folder) => nameKey(folder.name) === nameKey(name));
      const onlyMatch = matches.length === 1 ? matches[0] : undefined;
      const canReuse =
        !!onlyMatch &&
        !draftById.has(onlyMatch.id) &&
        canCreatePlanAtDestination(onlyMatch.id, scope, [onlyMatch]);
      const conflictKey = JSON.stringify([
        scope,
        folderId,
        sourceId,
        sourcePath,
        matches
          .map((folder) => {
            const draft = draftById.get(folder.id);
            return draft
              ? JSON.stringify([draft.sourceId, draft.sourcePath, draft.name])
              : folder.id;
          })
          .sort(),
      ]);
      const choice = options.collisions?.[conflictKey];
      const reused = own ?? (choice === 'reuse' && canReuse ? onlyMatch : undefined);
      if (reused) {
        if (!canCreatePlanAtDestination(reused.id, scope, [reused]))
          return invalid('The matching folder no longer has a valid policy.');
        resolved.set(key, reused);
        parent = reused;
        continue;
      }
      if (choice === 'reuse') return invalid('The matching folder can no longer be reused.');
      if (canReuse && choice !== 'rename') {
        return {
          status: 'conflict',
          conflictKey,
          paths: [destinationPath.join(' › ')],
          canCreate: mayCreateFolders,
        };
      }
      if (!mayCreateFolders) return invalid('You do not have permission to create folders here.');
      const usePlanPermissions = scope === 'SHARED' && parentId === null;

      const draft: ImportFolderDraft = {
        id: crypto.randomUUID(),
        parentId,
        scope,
        name: matches.length
          ? availableName(name, new Set(siblings.map((item) => nameKey(item.name))))
          : name,
        revision: 0,
        policy: null,
        usePlanPermissions,
        effectivePolicy: parent?.effectivePolicy ?? parent?.policy ?? null,
        effectiveUsePlanPermissions:
          usePlanPermissions ||
          (parent?.effectiveUsePlanPermissions ?? parent?.usePlanPermissions ?? false),
        sourceId,
        sourcePath,
      };
      drafts.push(draft);
      draftById.set(draft.id, draft);
      byId.set(draft.id, draft);
      siblingsByParent.set(parentId, [...siblings, draft]);
      resolved.set(key, draft);
      parent = draft;
    }
    const ancestors = new Set<string>();
    for (let id = parent?.id ?? null; id !== null;) {
      const folder = byId.get(id);
      if (!folder || ancestors.has(id))
        return invalid('The destination path changed. Reload the folders and try again.');
      ancestors.add(id);
      if (!draftById.has(id) && !anchors.has(id)) anchors.set(id, folder);
      id = folder.parentId;
    }
    const suggested = suggestPlansAtDestination(assets, parent?.id ?? null);
    if (!suggested) return invalid('Could not group the selected assets. Select them again.');
    for (const plan of suggested) plans.push(plan);
  }

  const next = createSuggestedPlanBatch(workspace, plans, scope);
  if (next === workspace) return invalid('The asset selection changed. Select the assets again.');
  const planIds = plans.map(({ id }) => id);
  const plansByClientId = { ...next.plansByClientId };
  for (const id of planIds) {
    plansByClientId[id] = { ...plansByClientId[id], copiedSourceStructure: true };
  }
  return {
    status: 'copied',
    planIds,
    workspace: {
      ...next,
      plansByClientId,
      importFolderDrafts: drafts,
      importFolderAnchors: [...anchors.values()],
    },
  };
}
