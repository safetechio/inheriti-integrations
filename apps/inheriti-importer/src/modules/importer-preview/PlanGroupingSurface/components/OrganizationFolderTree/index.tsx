import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Box, Button, Checkbox, Icon, IconAction, Text, Tooltip, theme } from '@main-components';
import { useMarqueeSelection } from '@modules/_shared/ui/hooks/use-marquee-selection';
import { setItemDragImage } from '@shared/ui/drag/set-item-drag-image';
import { TREE_ICON_NAMES } from '@/assets/file-type-icons/catalog';
import {
  isFolderCatalogReady,
  sourceStructureDragType,
  type CopySourceStructureOptions,
  type Folder,
  type FolderWorkspaceProps,
  type GroupingAsset,
  type PlanDraft,
  type PlanRevealRequest,
} from '../../types';
import { PlanRow } from './components/PlanRow';
import { FolderActionsMenu } from './components/FolderActionsMenu';
import { FolderTreeSkeleton } from './components/FolderTreeSkeleton';
import { InlineFolderEditor } from './components/InlineFolderEditor';
import { FolderTreeHeader, type FolderTreeSearch } from './components/FolderTreeHeader';
import { FolderSelectionToolbar } from './components/FolderSelectionToolbar';
import { FolderMoveModal } from './components/FolderMoveModal';
import { MovePlansModal } from './components/MovePlansModal';
import { moveRoots, validFolderDestination } from './hooks/folder-drag-move';
import { PlanAssetTreeRow } from './components/PlanAssetTreeRow';
import { AssetActionsMenu } from './components/AssetActionsMenu';
import { AssetSelectionToolbar, folderTarget } from '../AssetSelectionToolbar';
import type { useAssetSelection } from '../../hooks/use-asset-selection';
import { useFolderTreeIndex } from './hooks/use-folder-tree-index';
import { branchShortcutHint, branchShortcutHoverDelay } from '../../../components/BranchActionsMenu/shortcut';
import { suggestNewPlanName } from '../../../ImporterFlow/domain/suggest-folder-plans';

type Props = {
  workspace: FolderWorkspaceProps;
  toolbar?: React.ReactNode;
  targetFolderId?: string | null;
  onTargetFolderChange?: (folderId: string | null) => void;
  plans: PlanDraft[];
  dragAssets: GroupingAsset[];
  isSourceStructureDrag?: boolean;
  onCopySourceStructure?: (assets: GroupingAsset[], options: CopySourceStructureOptions) => void;
  onCreatePlan?: (options?: {
    name?: string;
    folderId?: string | null;
    scope?: 'SHARED' | 'PERSONAL';
  }) => string | void;
  onCreatePlansFromAssets?: (
    assets: GroupingAsset[],
    options: { name: string; folderId: string | null; scope: 'SHARED' | 'PERSONAL' },
  ) => string[] | void;
  revealRequest?: PlanRevealRequest;
  onRenamePlan?: (plan: PlanDraft, name: string) => void;
  onSelectPlan?: (plan: PlanDraft) => void;
  onEditPlan?: (plan: PlanDraft) => void;
  onDeletePlan?: (plan: PlanDraft) => void;
  onDeletePlans?: (plans: PlanDraft[]) => void;
  onMovePlan?: (plan: PlanDraft, folderId: string | null, scope: 'SHARED' | 'PERSONAL') => void;
  onMovePlans?: (plans: PlanDraft[], folderId: string | null, scope: 'SHARED' | 'PERSONAL') => void;
  onAssign?: (asset: GroupingAsset, plan: PlanDraft) => void;
  onAssignMany?: (assets: GroupingAsset[], plan: PlanDraft) => void;
  assetSelection?: ReturnType<typeof useAssetSelection>;
  onAssetDragStart?: (asset: GroupingAsset) => void;
  onAssetDragEnd?: () => void;
  onUnassignMany?: (assets: GroupingAsset[]) => void;
  onFolderAssetsSelected?: (assets: GroupingAsset[]) => void;
};

export function OrganizationFolderTree({
  workspace,
  toolbar,
  targetFolderId: controlledTargetFolderId,
  onTargetFolderChange,
  plans,
  dragAssets,
  isSourceStructureDrag,
  onCopySourceStructure,
  onCreatePlan,
  onCreatePlansFromAssets,
  revealRequest,
  onRenamePlan,
  onSelectPlan,
  onEditPlan,
  onDeletePlan,
  onDeletePlans,
  onMovePlan,
  onMovePlans,
  onAssign,
  onAssignMany,
  assetSelection,
  onAssetDragStart,
  onAssetDragEnd,
  onUnassignMany,
  onFolderAssetsSelected,
}: Props) {
  const draftedFolderIds = useMemo(
    () => new Set(workspace.importFolderDrafts?.map(({ id }) => id)),
    [workspace.importFolderDrafts],
  );
  const copiedFolderIds = useMemo(
    () => workspace.importFolderDrafts?.filter(({ sourceId }) => sourceId !== undefined).map(({ id }) => id) ?? [],
    [workspace.importFolderDrafts],
  );
  const persistedWorkspace = useMemo(() => draftedFolderIds.size ? {
    ...workspace,
    folders: workspace.folders.filter(({ id }) => !draftedFolderIds.has(id)),
  } : workspace, [workspace, draftedFolderIds]);
  const [expanded, setExpanded] = useState<string[]>([]);
  const [expandedPlans, setExpandedPlans] = useState<string[]>([]);
  const [collapsedSearchIds, setCollapsedSearchIds] = useState<string[]>([]);
  const [searchPlanExpansion, setSearchPlanExpansion] = useState(new Map<string, boolean>());
  const [selectedPlanIds, setSelectedPlanIds] = useState<string[]>([]);
  const [selectedFolderIds, setSelectedFolderIds] = useState<string[]>([]);
  const [folderContextMenu, setFolderContextMenu] = useState<{ id: string; x: number; y: number }>();
  const closeFolderContextMenu = useCallback(() => setFolderContextMenu(undefined), []);
  const livePlanIds = useMemo(() => plans.map((plan) => plan.id).join('\0'), [plans]);
  useEffect(() => {
    const live = new Set(plans.map((plan) => plan.id));
    setSelectedPlanIds((current) => current.every((id) => live.has(id)) ? current : current.filter((id) => live.has(id)));
  }, [livePlanIds]);
  const selectedAssetIds = assetSelection?.selectedIds.join(',');
  useEffect(() => {
    if (selectedAssetIds) {
      setSelectedPlanIds((current) => current.length ? [] : current);
      setSelectedFolderIds((current) => current.length ? [] : current);
    }
  }, [selectedAssetIds]);
  const selectionAnchor = useRef<string | undefined>(undefined);
  const searchRef = useRef<FolderTreeSearch>(null);
  const latestQuery = useRef('');
  const [query, setQuery] = useState('');
  const [withPlans, setWithPlans] = useState(false);
  const changeQuery = (value: string) => {
    latestQuery.current = value;
    setQuery(value);
  };
  const clearQuery = () => {
    searchRef.current?.clear();
    changeQuery('');
  };
  useEffect(() => {
    setCollapsedSearchIds((current) => current.length ? [] : current);
    setSearchPlanExpansion((current) => current.size ? new Map() : current);
  }, [query, workspace.scope]);
  const [editing, setEditing] = useState<{ folder?: Folder; parentId: string | null }>();
  // Restore the draft if collapsing or filtering unmounts the input.
  const draftName = useRef('');
  const [pending, setPending] = useState(false);
  const saving = useRef(false);
  const cancelled = useRef(false);
  const [error, setError] = useState('');
  const [localTargetFolderId, setLocalTargetFolderId] = useState<string | null>(null);
  const targetFolderId = controlledTargetFolderId === undefined ? localTargetFolderId : controlledTargetFolderId;
  const [assetDestinationOverride, setAssetDestinationOverride] = useState<{
    assets: GroupingAsset[];
    folderId: string | null;
  }>();
  const [dropId, setDropId] = useState<string | null>();
  const [dropValid, setDropValid] = useState(false);
  const [draggedFolderIds, setDraggedFolderIds] = useState<string[]>([]);
  const [draggedPlanIds, setDraggedPlanIds] = useState<string[]>([]);
  const [folderMove, setFolderMove] = useState<{ folders: Folder[]; destination: string | null }>();
  const [folderMoveError, setFolderMoveError] = useState('');
  const [moveSelectedIds, setMoveSelectedIds] = useState<string[]>();
  const expandTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const hoveredFolder = useRef<string | null | undefined>(undefined);
  const clearFolderDrag = () => {
    setDraggedFolderIds((current) => current.length ? [] : current);
    clearTimeout(expandTimer.current);
    hoveredFolder.current = undefined;
  };
  const isDraftMove = (ids: string[]) => ids.every((id) => draftedFolderIds.has(id));
  const moveCatalog = (ids: string[]) => isDraftMove(ids) ? workspace.folders : persistedWorkspace.folders;
  const folderRoots = (ids: string[]) => moveRoots(moveCatalog(ids), ids);
  const validFolderDrop = (ids: string[], id: string | null) =>
    canMoveFolders(ids) &&
    (!isDraftMove(ids) || destinationReady(id)) &&
    validFolderDestination(moveCatalog(ids), folderRoots(ids), id, workspace.scope);
  const hoverFolder = (ids: string[], id: string | null) => {
    const valid = validFolderDrop(ids, id);
    setDropId(id); setDropValid(valid);
    if (hoveredFolder.current !== id) {
      clearTimeout(expandTimer.current);
      hoveredFolder.current = id;
      if (valid && id && !expanded.includes(id)) expandTimer.current = setTimeout(() => setExpanded((current) => [...new Set([...current, id])]), 600);
    }
    return valid;
  };
  const dropFolders = (event: DragEvent, id: string | null) => {
    const raw = event.dataTransfer?.getData('text/folder-ids');
    let ids: string[] = [];
    try { ids = JSON.parse(raw ?? '[]'); } catch { /* malformed drag payload */ }
    if (Array.isArray(ids) && ids.every((item) => typeof item === 'string') && validFolderDrop(ids, id) && ids.join(',') === draggedFolderIds.join(',')) {
      if (id) setExpanded((current) => [...new Set([...current, id])]);
      const folders = folderRoots(ids).filter((folder) => folder.parentId !== id);
      setFolderMoveError('');
      if (isDraftMove(ids)) {
        void workspace.onMoveImportFolders?.(folders, id).catch((cause: unknown) => {
          setFolderMoveError(cause instanceof Error ? cause.message : 'Could not move import folders.');
        });
      } else {
        setFolderMove({ folders, destination: id });
      }
    }
    clearFolderDrag(); setDropId(undefined);
  };
  useEffect(() => {
    const clearDropTarget = () => {
      setDropId(undefined);
      clearFolderDrag();
      setDraggedPlanIds((current) => current.length ? [] : current);
    };
    window.addEventListener('drop', clearDropTarget);
    window.addEventListener('dragend', clearDropTarget);
    window.addEventListener('blur', clearDropTarget);
    window.addEventListener('mouseup', clearDropTarget);
    return () => {
      window.removeEventListener('drop', clearDropTarget);
      window.removeEventListener('dragend', clearDropTarget);
      window.removeEventListener('blur', clearDropTarget);
      window.removeEventListener('mouseup', clearDropTarget);
      clearTimeout(expandTimer.current);
    };
  }, []);
  const {
    visibleFolders, visiblePlans, folderById, pathById, roots, childrenById, readyDestinations,
    draftIndexesByFolderId, plansByFolderId, searchFolderIds, searchPlans, searchPlansByFolderId, matchesPlanSearch,
  } = useFolderTreeIndex(workspace.folders, plans, workspace.scope, query, withPlans, copiedFolderIds);
  const draftAncestorIds = useMemo(() => {
    const ancestors = new Set<string>();
    for (const id of draftedFolderIds) {
      for (const ancestor of pathById.get(id) ?? []) {
        if (ancestor.id !== id) ancestors.add(ancestor.id);
      }
    }
    return ancestors;
  }, [draftedFolderIds, pathById]);
  const canMoveFolders = (ids: string[]) =>
    ids.length > 0 && (isDraftMove(ids)
      ? Boolean(workspace.onMoveImportFolders)
      : Boolean(workspace.onMoveFolder && workspace.onPreviewFolderChange) &&
        ids.every((id) => !draftedFolderIds.has(id) && !draftAncestorIds.has(id)));
  const assignedFolderIds = useMemo(
    () => new Set(workspace.assignments?.map(({ folderId }) => folderId)),
    [workspace.assignments],
  );
  useLayoutEffect(() => {
    if (!onFolderAssetsSelected) return;
    const indexes = new Set(selectedFolderIds.flatMap((id) => draftIndexesByFolderId.get(id) ?? []));
    const assetsById = new Map<string, GroupingAsset>();
    for (const index of indexes) {
      const plan = plans[index];
      if (plan && (plan.sharingModel === 'PRIVATE' ? 'PERSONAL' : 'SHARED') === workspace.scope) {
        for (const asset of plan.assignedAssets ?? []) assetsById.set(asset.id, asset);
      }
    }
    onFolderAssetsSelected([...assetsById.values()]);
  }, [draftIndexesByFolderId, onFolderAssetsSelected, plans, selectedFolderIds, workspace.scope]);
  const selectedFolders = visibleFolders.filter((folder) => selectedFolderIds.includes(folder.id));
  const selectedDraftsOnly = isDraftMove(selectedFolders.map(({ id }) => id));
  const selectedFolderSet = new Set(selectedFolders.map(({ id }) => id));

  function deleteBlocker(ids: ReadonlySet<string>, draftCount: number) {
    const folderIds = [...ids];
    if (folderIds.some((id) => draftedFolderIds.has(id)) && !isDraftMove(folderIds)) {
      return 'Select pending import folders or organisation folders to delete together.';
    }
    if (draftCount > 0) {
      return `Move ${draftCount} local draft ${draftCount === 1 ? 'plan' : 'plans'} out before deleting.`;
    }
    for (const id of ids) {
      if (assignedFolderIds.has(id)) return 'Move existing plans out before deleting.';
    }
    for (const id of ids) {
      if (childrenById.get(id)?.length) return 'Move or delete the subfolders first.';
    }
    return undefined;
  }
  const expandedFolderIds = new Set(expanded);
  const expandedPlanIds = new Set(expandedPlans);
  const isPlanOpen = (id: string) => (query ? searchPlanExpansion.get(id) : undefined) ?? expandedPlanIds.has(id);
  const clearSearchPlanExpansion = (id: string) => setSearchPlanExpansion((current) => {
    if (!current.has(id)) return current;
    const next = new Map(current);
    next.delete(id);
    return next;
  });
  const collapsedFolderIds = new Set(collapsedSearchIds);
  const isFolderVisible = (id: string) => (!query && !withPlans) || searchFolderIds.has(id);
  useEffect(() => {
    if (!withPlans) return;
    setSelectedFolderIds((current) =>
      current.every((id) => searchFolderIds.has(id))
        ? current
        : current.filter((id) => searchFolderIds.has(id)),
    );
  }, [withPlans, searchFolderIds]);
  const isFolderOpen = (id: string) => query ? !collapsedFolderIds.has(id) : expandedFolderIds.has(id);
  const [visibleReveal, setVisibleReveal] = useState<PlanRevealRequest>();
  const [renamingPlanId, setRenamingPlanId] = useState<string>();
  const handledReveal = useRef(0);
  useLayoutEffect(() => {
    if (!revealRequest || handledReveal.current === revealRequest.sequence || workspace.loading || query !== latestQuery.current) return;
    const plan = visiblePlans.find((item) => item.id === revealRequest.id);
    if (!plan || (workspace.error && !workspace.hasLoaded && !visibleFolders.length)) return;
    handledReveal.current = revealRequest.sequence;

    const path = pathById.get(plan.folderId ?? '') ?? [];
    const ancestorIds = new Set(path.map((folder) => folder.id));
    setExpanded((current) => [...new Set([...current, ...ancestorIds])]);
    setExpandedPlans((current) => current.includes(plan.id) ? current : [...current, plan.id]);

    if (query) {
      clearSearchPlanExpansion(plan.id);
      if (!searchPlans.some((item) => item.id === plan.id))
        clearQuery();
      else
        setCollapsedSearchIds((current) => current.filter((id) => !ancestorIds.has(id)));
    }
    if (revealRequest.rename && onRenamePlan) setRenamingPlanId(plan.id);
    setVisibleReveal(revealRequest);
  }, [revealRequest, plans, workspace.folders, workspace.scope, workspace.loading, workspace.error, workspace.hasLoaded, query, onRenamePlan]);
  useEffect(() => {
    if (renamingPlanId && !visiblePlans.some((plan) => plan.id === renamingPlanId))
      setRenamingPlanId(undefined);
  }, [renamingPlanId, plans, workspace.scope]);
  const renderedAssets = () => {
    const visibleAssets = searchPlans.flatMap((plan) => isPlanOpen(plan.id) ? plan.assignedAssets ?? [] : []);
    const assetsById = new Map(visibleAssets.map((asset) => [asset.id, asset]));
    return Array.from(marquee.containerRef.current?.querySelectorAll<HTMLElement>('[data-assigned-asset-id]') ?? []).flatMap((row) => {
      const asset = assetsById.get(row.dataset.assignedAssetId!);
      return asset ? [asset] : [];
    });
  };
  useEffect(() => {
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      const target = event.target;
      const tree = marquee.containerRef.current;
      if (target instanceof Element && target.closest('input:not([type="checkbox"]), textarea, select, [contenteditable="true"], [role="dialog"], .folder-menu-popover, .asset-selection-popover')) return;
      if (event.key === 'Escape') {
        if (document.querySelector('[role="dialog"][aria-modal="true"]')) return;
        setSelectedPlanIds([]);
        setSelectedFolderIds([]);
        assetSelection?.clear();
        setDropId(undefined); clearFolderDrag();
      } else if (
        !event.defaultPrevented && !event.isComposing && !event.repeat && !event.altKey && !event.shiftKey &&
        (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'a' &&
        target instanceof Element && tree?.contains(target)
      ) {
        event.preventDefault();
        if (assetSelection && target.closest('[data-assigned-asset-id]')) {
          setSelectedPlanIds([]);
          setSelectedFolderIds([]);
          assetSelection.selectAll(renderedAssets(), 'organization');
        } else {
          setSelectedFolderIds([]);
          assetSelection?.clear();
          setSelectedPlanIds(Array.from(tree.querySelectorAll<HTMLElement>('[data-plan-row-id]')).map((row) => row.dataset.planRowId!).slice(0, 100));
        }
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  });
  const destinationReady = (folderId: string | null) =>
    readyDestinations.has(folderId);
  const canCreateFromAssets = (assets: GroupingAsset[], folderId: string | null) =>
    Boolean(onCreatePlansFromAssets && destinationReady(folderId) && assets.length && assets.every((asset) => asset.valid !== false));
  const hasStructureType = (event: DragEvent) =>
    event.dataTransfer?.types?.includes(sourceStructureDragType);
  const canCopyStructure = (event: DragEvent, folderId: string | null) =>
    Boolean(
      isSourceStructureDrag && hasStructureType(event) && onCopySourceStructure &&
      isFolderCatalogReady(workspace) &&
      destinationReady(folderId) && dragAssets.length && dragAssets.every((asset) => asset.valid !== false),
    );
  const plansBeingDragged = () => draggedPlanIds.map((id) => plans.find((plan) => plan.id === id));
  const canDropPlans = (folderId: string | null) => draggedPlanIds.length > 0 &&
    plansBeingDragged().every((plan) => plan && (plan.sharingModel === 'PRIVATE' ? 'PERSONAL' : 'SHARED') === workspace.scope) &&
    plansBeingDragged().some((plan) => plan?.folderId !== folderId) && destinationReady(folderId) &&
    Boolean(onMovePlans || (draggedPlanIds.length === 1 && onMovePlan));
  const hoverContent = (event: DragEvent, folderId: string | null) => {
    const structure = isSourceStructureDrag || hasStructureType(event);
    const valid = structure ? canCopyStructure(event, folderId)
      : draggedPlanIds.length || event.dataTransfer?.types?.includes('text/plan-id')
        ? canDropPlans(folderId)
        : canCreateFromAssets(dragAssets, folderId);
    setDropId(folderId); setDropValid(valid);
    if (valid) {
      event.preventDefault();
      if (structure && event.dataTransfer) event.dataTransfer.dropEffect = 'copy';
    }
    else if (event.dataTransfer) event.dataTransfer.dropEffect = 'none';
  };
  useEffect(() => {
    setEditing(undefined); clearFolderDrag(); setDraggedPlanIds([]); setDropId(undefined);
    setSelectedPlanIds([]);
    setSelectedFolderIds([]);
    assetSelection?.clear();
    if (controlledTargetFolderId === undefined) {
      setLocalTargetFolderId(null);
      onTargetFolderChange?.(null);
    }
  }, [workspace.scope]);
  useEffect(() => {
    if (localTargetFolderId && !folderById.has(localTargetFolderId)) {
      setLocalTargetFolderId(null);
      onTargetFolderChange?.(null);
    }
  }, [localTargetFolderId, workspace.folders, workspace.scope]);
  useEffect(() => {
    const ancestors = (pathById.get(targetFolderId ?? '') ?? []).slice(0, -1).map((folder) => folder.id);
    if (!ancestors.length) return;
    if (!query) setExpanded((current) => [...new Set([...current, ...ancestors])]);
    setCollapsedSearchIds((current) => current.filter((id) => !ancestors.includes(id)));
  }, [targetFolderId, workspace.scope, workspace.folders]);
  useEffect(() => {
    setSelectedPlanIds((current) => current.length ? [] : current);
    setSelectedFolderIds((current) => current.length ? [] : current);
    assetSelection?.clear();
  }, [query]);
  const selectPlan = (plan: PlanDraft, event: { shiftKey?: boolean; ctrlKey?: boolean; metaKey?: boolean; toggle?: boolean }) => {
    const ids = Array.from(marquee.containerRef.current?.querySelectorAll<HTMLElement>('[data-plan-row-id]') ?? []).map((row) => row.dataset.planRowId!);
    setSelectedFolderIds([]);
    assetSelection?.clear();
    if (event.shiftKey && selectionAnchor.current) {
      const start = ids.indexOf(selectionAnchor.current), end = ids.indexOf(plan.id);
      if (start >= 0 && end >= 0) setSelectedPlanIds(ids.slice(Math.min(start, end), Math.max(start, end) + 1).slice(0, 100));
    } else if (event.ctrlKey || event.metaKey || event.toggle) {
      setSelectedPlanIds((current) => current.includes(plan.id) ? current.filter((id) => id !== plan.id) : [...current, plan.id].slice(0, 100));
      selectionAnchor.current = plan.id;
    }
  };
  const selectFolder = (folder: Folder, event: { shiftKey?: boolean; ctrlKey?: boolean; metaKey?: boolean; toggle?: boolean }) => {
    if (!(event.ctrlKey || event.metaKey || event.shiftKey || event.toggle)) return;
    setSelectedPlanIds([]);
    assetSelection?.clear();
    setSelectedFolderIds((current) => current.includes(folder.id) ? current.filter((id) => id !== folder.id) : [...current, folder.id].slice(0, 100));
  };
  const marquee = useMarqueeSelection({ selectedIds: selectedPlanIds, onSelect: (ids) => { setSelectedFolderIds([]); assetSelection?.clear(); setSelectedPlanIds(ids.slice(0, 100)); }, resetKey: `${workspace.scope}:${query}:${withPlans}`, rowSelector: '[data-plan-row-id]', getRowIds: (element) => [element.dataset.planRowId!], onStart: () => setSelectedFolderIds([]), excludeSelector: '[data-assigned-asset-id], [data-organization-folder-id]' });
  const assetMarquee = useMarqueeSelection({ selectedIds: assetSelection?.pane === 'organization' ? assetSelection.selectedIds : [], onSelect: (ids) => { setSelectedPlanIds([]); setSelectedFolderIds([]); assetSelection?.replaceSelection(ids, 'organization'); }, resetKey: `${workspace.scope}:${query}:${withPlans}`, rowSelector: '[data-assigned-asset-id]', startSelector: '[data-assigned-asset-id]', getRowIds: (element) => [element.dataset.assignedAssetId!], onStart: () => { setSelectedPlanIds([]); setSelectedFolderIds([]); } });
  const folderMarquee = useMarqueeSelection({
    selectedIds: selectedFolderIds,
    onSelect: (ids) => {
      setSelectedPlanIds([]);
      assetSelection?.clear();
      setSelectedFolderIds(ids.slice(0, 100));
    },
    resetKey: `${workspace.scope}:${query}:${withPlans}`,
    rowSelector: '[data-organization-folder-id]',
    startSelector: '[data-organization-folder-id]',
    getRowIds: (element) => [element.dataset.organizationFolderId!],
  });
  const { setContainerRef: setPlanMarqueeRef } = marquee;
  const { setContainerRef: setAssetMarqueeRef } = assetMarquee;
  const { setContainerRef: setFolderMarqueeRef } = folderMarquee;
  const setMarqueeRef = useCallback((element: HTMLElement | null) => {
    setPlanMarqueeRef(element);
    setAssetMarqueeRef(element);
    setFolderMarqueeRef(element);
  }, [setPlanMarqueeRef, setAssetMarqueeRef, setFolderMarqueeRef]);
  const movePlans = (plansToMove: PlanDraft[], folderId: string | null) => {
    setDropId(undefined);
    if (!plansToMove.length || !destinationReady(folderId) || plansToMove.some((plan) => (plan.sharingModel === 'PRIVATE' ? 'PERSONAL' : 'SHARED') !== workspace.scope)) return;
    if (plansToMove.length > 1 && !onMovePlans) return;
    if (plansToMove.length === 1) { if (onMovePlans) onMovePlans(plansToMove, folderId, workspace.scope); else onMovePlan?.(plansToMove[0]!, folderId, workspace.scope); }
    else onMovePlans?.(plansToMove, folderId, workspace.scope);
    if (folderId) setExpanded((current) => [...new Set([...current, folderId])]);
    setSelectedPlanIds([]);
  };
  const chooseTarget = (folderId: string | null) => {
    if (controlledTargetFolderId === undefined) setLocalTargetFolderId(folderId);
    onTargetFolderChange?.(folderId);
  };

  const renameFolder = (id: string) =>
    draftedFolderIds.has(id) ? workspace.onRenameImportFolder : workspace.onRenameFolder;
  const createFolder = (parentId: string | null) =>
    parentId && draftedFolderIds.has(parentId) ? workspace.onCreateImportSubfolder : workspace.onCreateFolder;
  const begin = (parentId: string | null, folder?: Folder) => {
    if (saving.current || (!folder && !createFolder(parentId))) return;
    if (parentId) {
      setExpanded((current) => current.includes(parentId) ? current : [...current, parentId]);
      setCollapsedSearchIds((current) =>
        current.includes(parentId) ? current.filter((id) => id !== parentId) : current,
      );
    }
    if (editing?.parentId === parentId && editing.folder?.id === folder?.id) return;
    if (!folder) setWithPlans(false);
    cancelled.current = false;
    draftName.current = folder?.name ?? '';
    setEditing({ parentId, folder });
    setError('');
  };
  const save = async (name: string) => {
    if (
      !editing ||
      saving.current ||
      cancelled.current ||
      (!editing.folder && !createFolder(editing.parentId)) ||
      (editing.folder && !renameFolder(editing.folder.id))
    )
      return;
    const next = name.trim();
    if (!next) {
      setError('Folder name is required.');
      return;
    }
    try {
      saving.current = true;
      setPending(true);
      if (editing.folder) await renameFolder(editing.folder.id)?.(editing.folder, next);
      else
        await createFolder(editing.parentId)?.({
          name: next,
          parentId: editing.parentId,
          scope: workspace.scope,
          policy: null,
        });
      setEditing(undefined);
      setError('');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not save folder.');
    } finally {
      saving.current = false;
      setPending(false);
    }
  };
  const editor = (parentId: string | null, folder?: Folder, depth = 0) =>
    editing?.parentId === parentId && editing?.folder?.id === folder?.id ? (
      <InlineFolderEditor
        key={folder ? `rename-${folder.id}` : `create-${parentId ?? ''}`}
        folder={folder}
        depth={depth}
        initialName={draftName.current}
        onDraftChange={(value) => { draftName.current = value; }}
        pending={pending}
        error={error}
        onSave={(nextName) => void save(nextName)}
        onCancel={() => {
          if (saving.current) return;
          cancelled.current = true;
          draftName.current = '';
          setEditing(undefined);
        }}
      />
    ) : null;
  const createFromAssets = (assets: GroupingAsset[], folderId: string | null, suggestedName?: string) => {
    if (!canCreateFromAssets(assets, folderId)) return;
    onCreatePlansFromAssets?.(assets, {
      name: suggestedName ?? (assets.length === 1 ? assets[0]!.name : `${assets.length} imported assets`),
      folderId,
      scope: workspace.scope,
    });
    if (folderId) setExpanded((current) => [...new Set([...current, folderId])]);
  };
  const drop = (event: DragEvent, folderId: string | null) => {
    if (isSourceStructureDrag || hasStructureType(event)) {
      if (canCopyStructure(event, folderId) && event.dataTransfer?.getData(sourceStructureDragType) === 'folder')
        onCopySourceStructure?.(dragAssets, { folderId, scope: workspace.scope });
    } else {
      createFromAssets(dragAssets, folderId);
    }
    setDropId(undefined);
  };
  const getBranch = (id: string, visibleOnly = false) => {
    const folderIds = new Set([id]);
    const planIds = new Set<string>();
    const branchPlans = visibleOnly ? searchPlansByFolderId : plansByFolderId;
    for (const folderId of folderIds) {
      for (const child of childrenById.get(folderId) ?? []) {
        if (!visibleOnly || isFolderVisible(child.id)) folderIds.add(child.id);
      }
      for (const plan of branchPlans.get(folderId) ?? []) planIds.add(plan.id);
    }
    return { folderIds, planIds };
  };
  const branchOpenById = new Map<string, boolean>();
  const isBranchOpen = (id: string): boolean => {
    const cached = branchOpenById.get(id);
    if (cached !== undefined) return cached;
    branchOpenById.set(id, false);
    const open = isFolderOpen(id) &&
      (searchPlansByFolderId.get(id) ?? []).every((plan) => isPlanOpen(plan.id)) &&
      (childrenById.get(id) ?? []).every((child) => !isFolderVisible(child.id) || isBranchOpen(child.id));
    branchOpenById.set(id, open);
    return open;
  };
  const toggleBranch = (id: string, open: boolean) => {
    const { folderIds, planIds } = getBranch(id, true);
    if (query) {
      setCollapsedSearchIds((current) => open
        ? [...new Set([...current, ...folderIds])]
        : current.filter((id) => !folderIds.has(id)));
      setSearchPlanExpansion((current) => {
        const next = new Map(current);
        for (const id of planIds) next.set(id, !open);
        return next;
      });
    } else {
      setExpanded((current) => open
        ? current.filter((id) => !folderIds.has(id))
        : [...new Set([...current, ...folderIds])]);
      setExpandedPlans((current) => open
        ? current.filter((id) => !planIds.has(id))
        : [...new Set([...current, ...planIds])]);
    }
  };
  const clearClosedSelection = (folderIds: Set<string>, planIds: Set<string>) => {
    setSelectedFolderIds((current) => current.filter((id) => !folderIds.has(id)));
    setSelectedPlanIds((current) => current.filter((id) => !planIds.has(id)));
    if (assetSelection?.pane !== 'organization') return;
    const assetIds = new Set(plans.filter((plan) => planIds.has(plan.id)).flatMap((plan) => plan.assignedAssets?.map((asset) => asset.id) ?? []));
    const remaining = assetSelection.selectedIds.filter((id) => !assetIds.has(id));
    if (remaining.length !== assetSelection.selectedIds.length) {
      if (remaining.length) assetSelection.replaceSelection(remaining, 'organization');
      else assetSelection.clear();
    }
  };
  const toggleFolder = (id: string, open: boolean) => {
    if (open) {
      const { folderIds, planIds } = getBranch(id);
      clearClosedSelection(folderIds, planIds);
    }
    if (query) setCollapsedSearchIds((current) => open ? [...new Set([...current, id])] : current.filter((item) => item !== id));
    else setExpanded((current) => open ? current.filter((item) => item !== id) : [...new Set([...current, id])]);
  };
  const row = (folder: Folder, depth: number): React.ReactNode => {
    if (!isFolderVisible(folder.id)) return null;
    const draft = draftedFolderIds.has(folder.id);
    const dragSelection = selectedFolderIds.includes(folder.id) ? selectedFolderIds : [folder.id];
    const canDragFolder = canMoveFolders(dragSelection);
    const children = childrenById.get(folder.id) ?? [];
    const folderPlans = searchPlansByFolderId.get(folder.id) ?? [];
    const directDrafts = plansByFolderId.get(folder.id) ?? [];
    const moveDraftDestination = folder.parentId;
    const planCount = draftIndexesByFolderId.get(folder.id)?.length ?? 0;
    const canCreatePlan = destinationReady(folder.id);
    const open = isFolderOpen(folder.id);
    const branchOpen = isBranchOpen(folder.id);
    const onToggleBranch = () => toggleBranch(folder.id, branchOpen);
    return (
      <Box key={folder.id}>
        <Box
          className={`folder-tree-row ${dropId === folder.id ? dropValid ? 'over-valid' : 'over-invalid' : ''} ${targetFolderId === folder.id && open ? 'is-target' : ''} ${selectedFolderIds.includes(folder.id) ? 'is-selected' : ''}`}
          dataSet={{ organizationFolderId: folder.id }}
          role="treeitem" tabIndex={0} aria-expanded={open} aria-selected={selectedFolderIds.includes(folder.id)}
          onContextMenu={(event: MouseEvent) => {
            const row = event.currentTarget;
            if (!(row instanceof HTMLElement) || !(event.target instanceof Node) || !row.contains(event.target)) return;
            event.preventDefault();
            event.stopPropagation();
            row.focus();
            setFolderContextMenu({ id: folder.id, x: event.clientX, y: event.clientY });
          }}
          onClick={(event: MouseEvent) => { if ((event.target as HTMLElement).closest('button, input, [role="button"], [role="dialog"]')) return; if (event.ctrlKey || event.metaKey || event.shiftKey) selectFolder(folder, event); else { chooseTarget(folder.id); toggleFolder(folder.id, open); } }}
          onKeyDown={(event: KeyboardEvent) => { if (event.target !== event.currentTarget || !['Enter', ' '].includes(event.key)) return; event.preventDefault(); if (event.ctrlKey || event.metaKey || event.shiftKey) selectFolder(folder, event); else { chooseTarget(folder.id); toggleFolder(folder.id, open); } }}
          flexDirection="row"
          alignItems="center"
          gap="xs"
          style={{ paddingLeft: depth * 28 + 16 }}
          draggable={canDragFolder}
          onDragStart={(event: DragEvent) => {
            if (!canDragFolder || !event.dataTransfer) {
              event.preventDefault();
              return;
            }
            const ids = folderRoots(dragSelection).map((item) => item.id);
            event.dataTransfer.setData('text/folder-ids', JSON.stringify(ids));
            event.dataTransfer.effectAllowed = 'move';
            setDraggedFolderIds(ids);
            setItemDragImage(event.dataTransfer, event.currentTarget as HTMLElement, folder.name, ids.length, `${ids.length} ${ids.length === 1 ? 'folder' : 'folders'}`, '.folder-tree-icon');
          }}
          onDragEnd={clearFolderDrag}
          onDragOver={(event: DragEvent) => {
            if (draggedFolderIds.length) {
              event.stopPropagation();
              event.dataTransfer!.dropEffect = hoverFolder(draggedFolderIds, folder.id) ? 'move' : 'none';
              if (validFolderDrop(draggedFolderIds, folder.id)) event.preventDefault();
              return;
            }
            event.stopPropagation(); hoverContent(event, folder.id);
          }}
          onDragLeave={(event: DragEvent) => {
            if ((event.currentTarget as HTMLElement).contains(event.relatedTarget as Node | null)) return;
            setDropId(undefined); clearTimeout(expandTimer.current); hoveredFolder.current = undefined;
          }}
          onDrop={(event: DragEvent) => {
            if (draggedFolderIds.length || event.dataTransfer?.types?.includes('text/folder-ids')) { event.stopPropagation(); event.preventDefault(); dropFolders(event, folder.id); return; }
            event.preventDefault();
            const plan = plans.find(
              (item) => item.id === event.dataTransfer?.getData('text/plan-id'),
            );
            if (plan && canDropPlans(folder.id)) {
              movePlans(selectedPlanIds.includes(plan.id) ? visiblePlans.filter((item) => selectedPlanIds.includes(item.id)) : [plan], folder.id);
            } else if (!event.dataTransfer?.types?.includes('text/plan-id')) drop(event, folder.id);
            setDraggedPlanIds([]);
          }}
        >
          <Tooltip content={branchShortcutHint} focusable={false} hoverDelay={branchShortcutHoverDelay}><IconAction
            name={open ? TREE_ICON_NAMES.collapse : TREE_ICON_NAMES.expand}
            label={open ? 'Collapse' : 'Expand'}
            onPress={() => toggleFolder(folder.id, open)}
            onAltPress={onToggleBranch}
          /></Tooltip>
          {onFolderAssetsSelected ? (
            <Checkbox
              aria-label={`Select folder ${folder.name}`}
              data-marquee-row-control=""
              checked={selectedFolderIds.includes(folder.id)}
              readOnly
              onClick={(event) => {
                event.stopPropagation();
                selectFolder(folder, { toggle: true });
              }}
            />
          ) : null}
          <Box className="folder-tree-icon"><Icon
            name={open ? TREE_ICON_NAMES.folderOpen : TREE_ICON_NAMES.folder}
            size={20}
            color={dropId === folder.id && !dropValid ? 'warning' : 'primary'}
          /></Box>
          <Box
            flex={1}

            onDoubleClick={() => renameFolder(folder.id) && begin(folder.parentId, folder)}
          >
            <Text className="folder-tree-name" variant="bodySmall">{folder.name}</Text>
          </Box>
          {targetFolderId === folder.id ? <Tooltip content="New plans will be created here"><Box alignItems="center" justifyContent="center" width={18} height={18}><Icon name="bullseye" size={12} color="primary" label="New plan destination" /></Box></Tooltip> : null}
          {!canCreatePlan ? (
            <Text
              variant="bodySmall"
              color="warning120"
              title="Set folder permissions before creating plans here."
            >
              Permissions needed
            </Text>
          ) : null}
          <Text className="folder-tree-count" color="gray" variant="bodySmall">
            {planCount} {planCount === 1 ? 'draft plan' : 'draft plans'}
          </Text>
          <FolderActionsMenu
            folder={folder}
            workspace={draft ? workspace : persistedWorkspace}
            draft={draft}
            moveBlocker={draftAncestorIds.has(folder.id) ? 'This folder contains pending import folders.' : undefined}
            moveDraftsOut={onMovePlans || (directDrafts.length === 1 && onMovePlan) ? {
              count: directDrafts.length,
              destination: moveDraftDestination ? folderById.get(moveDraftDestination)?.name ?? 'Parent folder' : 'Organisation root',
              onMove: directDrafts.length && destinationReady(moveDraftDestination)
                ? () => movePlans(directDrafts, moveDraftDestination)
                : undefined,
            } : undefined}
            deleteBlocker={deleteBlocker(new Set([folder.id]), planCount)}
            contextAnchor={folderContextMenu?.id === folder.id ? folderContextMenu : undefined}
            onDismissContextMenu={closeFolderContextMenu}
            branch={{ open: branchOpen, onToggle: onToggleBranch }}
            canCreatePlan={canCreatePlan}
            onCreatePlan={
              onCreatePlan
                ? () => onCreatePlan({ folderId: folder.id, scope: workspace.scope })
                : undefined
            }
            editingPending={pending}
            onNewSubfolder={() => begin(folder.id)}
            onRename={() => begin(folder.parentId, folder)}
          />
        </Box>
        {editor(folder.parentId, folder, depth)}
        {open ? (
          <Box>
            {editor(folder.id, undefined, depth + 1)}
            {children.map((child) => row(child, depth + 1))}
            {folderPlans.map((plan) => planRow(plan, depth + 1))}
            {!query && !children.length && !folderPlans.length && editing?.parentId !== folder.id ? (
              <Box className="folder-tree-empty" padding="s" style={{ paddingLeft: (depth + 1) * 28 + 20 }}>
                <Text variant="bodySmall" color="gray50">No plans in this folder.</Text>
              </Box>
            ) : null}
          </Box>
        ) : null}
      </Box>
    );
  };
  const planRow = (plan: PlanDraft, depth: number) => (
    <PlanRow
      key={plan.id}
      plan={plan}
      depth={depth}
      active={dropId === plan.id}
      dropValid={dropValid}
      selected={selectedPlanIds.includes(plan.id)}
      open={isPlanOpen(plan.id)}
      revealSequence={visibleReveal?.id === plan.id ? visibleReveal.sequence : undefined}
      onRevealComplete={() => setVisibleReveal(undefined)}
      onRename={renamingPlanId === plan.id && onRenamePlan ? (name) => {
        if (name !== undefined && name !== plan.name) {
          if (!matchesPlanSearch({ ...plan, name }, latestQuery.current)) clearQuery();
          onRenamePlan(plan, name);
        }
        setRenamingPlanId(undefined);
      } : undefined}
      onToggle={() => {
        const open = isPlanOpen(plan.id);
        if (open) clearClosedSelection(new Set(), new Set([plan.id]));
        if (query) clearSearchPlanExpansion(plan.id);
        setExpandedPlans((current) => open
          ? current.filter((id) => id !== plan.id)
          : [...new Set([...current, plan.id])]);
      }}
      onToggleSelection={(event) => selectPlan(plan, event)}
      onDragStart={(event) => { if (!event.dataTransfer) return; const ids = selectedPlanIds.includes(plan.id) ? selectedPlanIds : [plan.id]; const count = ids.length; setDraggedPlanIds(ids); event.dataTransfer.setData('text/plan-id', plan.id); setItemDragImage(event.dataTransfer, event.currentTarget as HTMLElement, plan.name, count, `${count} ${count === 1 ? 'plan' : 'plans'}`, '.plan-mosaic'); }}
      dragAssets={isSourceStructureDrag ? [] : dragAssets}
      onSelect={onSelectPlan}
      onEdit={onEditPlan}
      onDelete={onDeletePlan}
      onAssign={onAssign}
      onAssignMany={onAssignMany}
      onDropEnd={setDropId}
      onDropValidity={setDropValid}
      renderAsset={(asset, assetDepth) => <PlanAssetTreeRow key={asset.id} asset={asset} depth={assetDepth}
        selected={assetSelection?.pane === 'organization' && assetSelection.selectedIdSet.has(asset.id)}
        onSelect={(event) => { setSelectedPlanIds([]); setSelectedFolderIds([]); assetSelection?.select(asset.id, renderedAssets(), 'organization', event); }}
        onDragStart={(event) => { onAssetDragStart?.(asset); if (event.dataTransfer) { const count = assetSelection?.pane === 'organization' && assetSelection.selectedIdSet.has(asset.id) ? assetSelection.selectedIds.length : 1; setItemDragImage(event.dataTransfer, event.currentTarget as HTMLElement, asset.name, count, `${count} ${count === 1 ? 'asset' : 'assets'}`, '.folder-plan-asset-icon'); } }}
        onDragEnd={onAssetDragEnd}
        actions={<AssetActionsMenu asset={asset} assets={assetSelection?.pane === 'organization' && assetSelection.selectedIdSet.has(asset.id) ? assetSelection.assets : [asset]} plans={visiblePlans}
          onMove={onAssignMany} onUnassign={onUnassignMany ? (assets) => { onUnassignMany(assets); assetSelection?.clear(); } : undefined} />}
      />}
    />
  );

  const footerMode = assetSelection?.pane === 'organization' && assetSelection.assets.length
    ? 'assets'
    : selectedPlanIds.length ? 'plans' : selectedFolders.length ? 'folders' : 'idle';
  const assetOriginFolders = footerMode === 'assets' && assetSelection
    ? new Set(visiblePlans
        .filter((plan) => plan.assignedAssets?.some(({ id }) => assetSelection.selectedIdSet.has(id)))
        .map((plan) => plan.folderId ?? null))
    : undefined;
  const defaultAssetDestination = assetOriginFolders?.size === 1
    ? [...assetOriginFolders][0]!
    : targetFolderId;
  const assetDestination = assetDestinationOverride && assetDestinationOverride.assets === assetSelection?.assets
    ? assetDestinationOverride.folderId
    : defaultAssetDestination;
  const hasShownFolders = query || withPlans ? searchFolderIds.size > 0 : visibleFolders.length > 0;
  const emptyDestination = isFolderCatalogReady(workspace) && !hasShownFolders && !searchPlans.length;
  const showEmptyDestination = emptyDestination && !editing;

  return (
    <Box className={`organization-folder-tree${emptyDestination ? ' is-empty-destination' : ''}`} gap="s">
      <FolderTreeHeader
        searchRef={searchRef}
        onNewFolder={() => begin(null)}
        canNewFolder={!!workspace.onCreateFolder && !pending}
        refreshing={workspace.refreshing}
        onQueryChange={changeQuery}
        withPlans={withPlans}
        onWithPlansChange={setWithPlans}
        onRootTarget={() => chooseTarget(null)}
        targetPath={pathById.get(targetFolderId ?? '')?.map((folder) => folder.name).join(' / ') || 'Your organisation'}
        destinationWarning={!destinationReady(targetFolderId)}
      />
      {folderMoveError ? <Text color="danger120" accessibilityRole="alert">{folderMoveError}</Text> : null}
      {emptyDestination && toolbar ? <Box className="plan-grouping-idle-actions">{toolbar}</Box> : null}
      {!showEmptyDestination ? <Box className="folder-tree-columns" flexDirection="row" alignItems="center">
        <Text variant="bodySmall" color="gray">Folder</Text>
        <Text variant="bodySmall" color="gray">Assets</Text>
        <Box width={40} />
      </Box> : null}
      <Box className={`organization-folder-scroll ${showEmptyDestination ? 'is-empty-destination' : ''} ${dropId === null ? (dropValid ? 'over-valid' : 'over-invalid') : ''}`} role="tree" tabIndex={0} aria-label="Organisation folders" ref={setMarqueeRef}
        onDragOver={(event: DragEvent) => {
          if ((event.target as HTMLElement).closest('[role="treeitem"]')) return;
          if (draggedFolderIds.length) {
            event.dataTransfer!.dropEffect = hoverFolder(draggedFolderIds, null) ? 'move' : 'none';
            if (validFolderDrop(draggedFolderIds, null)) event.preventDefault();
            return;
          }
          hoverContent(event, null);
        }}
        onDrop={(event: DragEvent) => {
          if ((event.target as HTMLElement).closest('[role="treeitem"]')) return;
          if (draggedFolderIds.length || event.dataTransfer?.types?.includes('text/folder-ids')) { event.stopPropagation(); event.preventDefault(); dropFolders(event, null); return; }
          event.preventDefault();
          const plan = plans.find((item) => item.id === event.dataTransfer?.getData('text/plan-id'));
          if (plan && canDropPlans(null)) movePlans(selectedPlanIds.includes(plan.id) ? visiblePlans.filter((item) => selectedPlanIds.includes(item.id)) : [plan], null);
          else if (!event.dataTransfer?.types?.includes('text/plan-id')) drop(event, null);
          setDraggedPlanIds([]);
        }}
      >
        {workspace.loading ? (
          <FolderTreeSkeleton />
        ) : null}
        {!workspace.loading && workspace.error ? (
          <Box gap="s">
            <Text color="danger120" accessibilityRole="alert">{workspace.error}</Text>
            <Button
              title="Retry"
              size="sm"
              disabled={!workspace.onRetry}
              onPress={() => workspace.onRetry?.()}
            />
          </Box>
        ) : null}
        {!workspace.loading && (!workspace.error || workspace.hasLoaded || visibleFolders.length > 0) ? (
          <>
            {editor(null)}
            {roots.map((folder) => row(folder, 0))}
            {searchPlansByFolderId.get(null)?.map((plan) => planRow(plan, 0))}
            {showEmptyDestination ? (
              <Box className="folder-tree-empty-dropzone" flex={1} alignItems="center" justifyContent="center" gap="s" padding="m">
                <Icon name={TREE_ICON_NAMES.folder} size={24} color="gray" label="" />
                <Text variant="bodyRegular" semibold align="center">
                  {query ? (withPlans ? 'No draft plans match this search.' : 'No folders or plans match this search.') : 'Nothing added yet'}
                </Text>
                <Text variant="bodySmall" color="gray" align="center" style={{ maxWidth: 280 }}>
                  {query ? 'Try a different search.' : 'Select assets or folders on the left and click the right arrow, or drag them here.'}
                </Text>
              </Box>
            ) : null}
          </>
        ) : null}
      </Box>
      {!emptyDestination ? <Box className="plan-grouping-panel-footer" role="region" aria-label="Destination selection">
        <Box className="plan-grouping-footer-content" key={footerMode}>
          {footerMode === 'idle' ? (
            <Box className="plan-grouping-idle-actions" flexDirection="row" alignItems="center" gap="s">
              <Text variant="bodySmall" color="gray">Select folders, plans, or assets to see available actions.</Text>
              {toolbar}
            </Box>
          ) : null}
          {footerMode === 'plans' ? (
            <Box className="folder-tree-selection" flexDirection="row" alignItems="center" gap="s">
              <Text variant="bodySmall">{selectedPlanIds.length} {selectedPlanIds.length === 1 ? 'plan' : 'plans'} selected</Text>
              <Tooltip content="Deselect all plans.">
                <Button title="Clear selection" size="sm" variant="plain" onPress={() => setSelectedPlanIds([])} startIcon={<Icon name="xmark" size={12} color={theme.colors.primary120} label="" />} />
              </Tooltip>
              <Tooltip content="Choose a destination folder for the selected plans.">
                <Button title="Move to folder" size="sm" disabled={!onMovePlans || !visiblePlans.some((plan) => selectedPlanIds.includes(plan.id))} onPress={() => setMoveSelectedIds(selectedPlanIds)} startIcon={<Icon name="folder-open" size={12} color={theme.colors.white} label="" />} />
              </Tooltip>
              {onDeletePlans ? (
                <Tooltip content="Review and confirm deleting the selected draft plans. Their assets stay in the import without a plan.">
                  <Button title="Delete selected" size="sm" color="danger" variant="plain" disabled={!visiblePlans.some((plan) => selectedPlanIds.includes(plan.id))} onPress={() => onDeletePlans(visiblePlans.filter((plan) => selectedPlanIds.includes(plan.id)))} startIcon={<Icon name="trash" size={12} color={theme.colors.danger120} label="" />} />
                </Tooltip>
              ) : null}
            </Box>
          ) : null}
          {footerMode === 'folders' ? (
            <Box className="folder-tree-selection">
              <FolderSelectionToolbar
                folders={selectedFolders}
                onDeleteFolders={selectedDraftsOnly ? workspace.onDeleteImportFolders : workspace.onDeleteFolders}
                draft={selectedDraftsOnly}
                deleteBlocker={deleteBlocker(
                  selectedFolderSet,
                  new Set(selectedFolders.flatMap(({ id }) => draftIndexesByFolderId.get(id) ?? [])).size,
                )}
                onClear={() => setSelectedFolderIds([])}
              />
            </Box>
          ) : null}
          {footerMode === 'assets' && assetSelection ? (
            <AssetSelectionToolbar
              assets={assetSelection.assets}
              plans={visiblePlans}
              onClear={assetSelection.clear}
              onMove={onAssignMany}
              fromOrganisation
              createDestination={onCreatePlansFromAssets ? folderTarget(workspace, assetDestination, (folderId) =>
                setAssetDestinationOverride({ assets: assetSelection.assets, folderId })) : undefined}
              onCreate={onCreatePlansFromAssets ? () => createFromAssets(
                assetSelection.assets, assetDestination, suggestNewPlanName(assetSelection.assets),
              ) : undefined}
              onUnassign={onUnassignMany ? (assets) => {
                onUnassignMany(assets);
                assetSelection.clear();
              } : undefined}
            />
          ) : null}
        </Box>
      </Box> : null}
      {folderMove && canMoveFolders(folderMove.folders.map(({ id }) => id)) ? <FolderMoveModal folder={folderMove.folders[0]!} folders={folderMove.folders} workspace={persistedWorkspace} initialParentId={folderMove.destination} onDismiss={() => setFolderMove(undefined)} /> : null}
      {moveSelectedIds ? <MovePlansModal planIds={moveSelectedIds} plans={plans} workspace={workspace} initialFolderId={targetFolderId} canMove={Boolean(onMovePlans)} onDismiss={() => setMoveSelectedIds(undefined)} onConfirm={(selected, folderId) => { movePlans(selected, folderId); setMoveSelectedIds(undefined); }} /> : null}
    </Box>
  );
}
