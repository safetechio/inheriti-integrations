import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { sourceRootContainsAsset, sourceStructureRoot } from '../components/SourceAssetTree/source-tree';
import type { GroupingAsset, PlanDraft, SourceStructureRoot } from '../types';

const emptyDrag: { ids: string[]; sourceRoot?: SourceStructureRoot; carriesSourceSelection?: boolean } = { ids: [] };
type SourceGroupRoots = 'all' | readonly string[];
const emptySourceGroups: readonly string[] = [];

export function useAssetSelection(unassigned: GroupingAsset[], plans: PlanDraft[]) {
  const [ids, setIds] = useState<string[]>([]);
  const [sourceGroups, setSourceGroups] = useState<SourceGroupRoots>(emptySourceGroups);
  const [anchor, setAnchor] = useState<string>();
  const [pane, setPane] = useState<string>();
  const [drag, setDrag] = useState(emptyDrag);
  const endDrag = useCallback(() => setDrag(emptyDrag), []);
  useEffect(() => {
    window.addEventListener('drop', endDrag);
    window.addEventListener('dragend', endDrag);
    window.addEventListener('blur', endDrag);
    return () => {
      window.removeEventListener('drop', endDrag);
      window.removeEventListener('dragend', endDrag);
      window.removeEventListener('blur', endDrag);
    };
  }, [endDrag]);
  const visibleUnassigned = useRef<{ assets: GroupingAsset[]; preserveStructure: boolean }>({
    assets: [],
    preserveStructure: false,
  });
  const assigned = useMemo(() => plans.flatMap((plan) => plan.assignedAssets ?? []), [plans]);
  const all = useMemo(() => [...unassigned, ...assigned], [unassigned, assigned]);
  const allById = useMemo(() => new Map(all.map((asset) => [asset.id, asset])), [all]);
  const selectedIds = useMemo(() => ids.filter((id) => allById.has(id)), [ids, allById]);
  const selectedIdSet = useMemo(() => new Set(selectedIds), [selectedIds]);
  useEffect(() => {
    setIds((current) =>
      current.every((id) => allById.has(id)) ? current : current.filter((id) => allById.has(id)),
    );
  }, [allById]);
  const clearSourceGroupSelection = useCallback(() => setSourceGroups(emptySourceGroups), []);
  const clear = useCallback(() => {
    setIds((current) => current.length ? [] : current);
    setAnchor(undefined);
    clearSourceGroupSelection();
  }, [clearSourceGroupSelection]);
  const select = (
    id: string,
    rows: GroupingAsset[],
    nextPane: string,
    event: { shiftKey?: boolean; ctrlKey?: boolean; metaKey?: boolean; toggle?: boolean },
  ) => {
    setPane(nextPane);
    const start = event.shiftKey && pane === nextPane && anchor
      ? rows.findIndex((asset) => asset.id === anchor)
      : -1;
    if (pane !== nextPane || nextPane !== 'unassigned' ||
        (start < 0 && !event.ctrlKey && !event.metaKey && !event.toggle))
      clearSourceGroupSelection();
    if (start >= 0) {
      const end = rows.findIndex((asset) => asset.id === id);
      setIds((current) => [
        ...new Set([...current, ...rows.slice(Math.min(start, end), Math.max(start, end) + 1).map((asset) => asset.id)]),
      ]);
    } else if (event.ctrlKey || event.metaKey || event.toggle) {
      setIds((current) =>
        pane === nextPane
          ? current.includes(id)
            ? current.filter((item) => item !== id)
            : [...current, id]
          : [id],
      );
      setAnchor(id);
    } else {
      setIds([id]);
      setAnchor(id);
    }
  };
  const replaceSelection = (nextIds: string[], nextPane: string, sourceRoots?: SourceGroupRoots) => {
    setSourceGroups(sourceRoots ?? emptySourceGroups);
    setPane(nextPane);
    setIds(nextIds);
    setAnchor(nextIds[0]);
  };
  const selectAll = (rows: GroupingAsset[], nextPane: string, preserveStructure = false) => {
    replaceSelection(rows.map((asset) => asset.id), nextPane, preserveStructure ? 'all' : undefined);
  };
  const selectGroup = (key: string, rows: GroupingAsset[], event: { ctrlKey?: boolean; metaKey?: boolean; checked: boolean }) => {
    const group = rows.map((asset) => asset.id);
    if (!event.ctrlKey && !event.metaKey) {
      const roots = sourceGroups;
      const alreadyOnlyGroup = pane === 'unassigned' && event.checked &&
        roots !== 'all' && roots.length === 1 && roots[0] === key && group.length === selectedIds.length;
      replaceSelection(alreadyOnlyGroup ? [] : group, 'unassigned', alreadyOnlyGroup ? undefined : [key]);
      return;
    }
    setSourceGroups((current) => {
      const previous = pane === 'unassigned' ? current : emptySourceGroups;
      if (previous === 'all') return previous;
      return event.checked ? previous.filter((root) => root !== key) : [...new Set([...previous, key])];
    });
    setPane('unassigned');
    setIds((current) => {
      const previous = pane === 'unassigned' ? current : [];
      const groupSet = new Set(group);
      return event.checked
        ? previous.filter((id) => !groupSet.has(id))
        : [...new Set([...previous, ...group])];
    });
    setAnchor(group[0]);
  };
  const startDrag = (id: string, groupIds?: string[], sourceRoot?: SourceStructureRoot, carriesSourceSelection?: boolean) =>
    setDrag({ ids: groupIds ?? (selectedIdSet.has(id) ? selectedIds : [id]), sourceRoot, carriesSourceSelection });
  const focusPane = (nextPane: string) => {
    if (pane !== nextPane) {
      clear();
      setPane(nextPane);
    }
  };
  const assets = useMemo(
    () => selectedIds.length ? all.filter((asset) => selectedIdSet.has(asset.id)) : [],
    [all, selectedIds, selectedIdSet],
  );
  const sourceGroupRoots = useMemo(() => {
    if (pane !== 'unassigned' || !assets.length) return emptySourceGroups;
    if (sourceGroups === 'all') return sourceGroups;
    return sourceGroups.filter((key) => {
      const root = sourceStructureRoot(key);
      return assets.some((asset) => sourceRootContainsAsset(root, asset));
    });
  }, [assets, pane, sourceGroups]);
  return {
    selectedIds,
    selectedIdSet,
    pane,
    dragIds: drag.ids,
    draggedSourceRoot: drag.sourceRoot,
    sourceGroupRoots,
    draggedSourceSelection: drag.carriesSourceSelection,
    clearSourceGroupSelection,
    visibleUnassigned,
    assigned,
    allById,
    focusPane,
    select,
    selectAll,
    replaceSelection,
    selectGroup,
    clear,
    startDrag,
    endDrag,
    assets,
  };
}
