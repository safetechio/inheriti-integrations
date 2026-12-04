import {
  Box,
  Button,
  Card,
  FilterChip,
  Icon,
  NoItemsPlaceholder,
  Stack,
  Text,
  Tooltip,
} from '@main-components';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { AssetRow } from '../AssetRow';
import { SourceAssetTree } from '../SourceAssetTree';
import { buildSourceTree } from '../SourceAssetTree/source-tree';
import { SelectionHelpPopover } from '../SelectionHelpPopover';
import { AssetViewPicker } from '../../../AssetViewPicker';
import './styles.css';
import { sourceStructureDragType, type GroupingAsset, type PlanDraft } from '../../types';
import type { usePlanGrouping } from '../../hooks/use-plan-grouping';
import { hasPlanCapacity } from '../../capacity';
import type { useAssetSelection } from '../../hooks/use-asset-selection';
import { useMarqueeSelection } from '@modules/_shared/ui/hooks/use-marquee-selection';
import { setItemDragImage } from '@modules/_shared/ui/drag/set-item-drag-image';

const emptyAssets: GroupingAsset[] = [];
const emptyIds: string[] = [];
const emptyIdSet = new Set<string>();
const sourceGroupRow = '[data-marquee-source-group]';

type UnassignedAssetsProps = {
  assets: GroupingAsset[];
  assigned?: GroupingAsset[];
  footer?: ReactNode;
  selectedPlan?: PlanDraft;
  grouping: ReturnType<typeof usePlanGrouping>;
  onAssign?: (asset: GroupingAsset, plan: PlanDraft) => void;
  selection?: ReturnType<typeof useAssetSelection>;
  folderMode?: boolean;
  copySourceStructure?: boolean;
};
export function UnassignedAssets({
  assets,
  assigned = emptyAssets,
  footer,
  selectedPlan,
  grouping,
  onAssign,
  selection,
  folderMode = false,
  copySourceStructure,
}: UnassignedAssetsProps) {
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<'unassigned' | 'assigned' | 'all'>('unassigned');
  const allAssets = useMemo(() => [...assets, ...assigned], [assets, assigned]);
  const candidates = filter === 'all' ? allAssets : filter === 'assigned' ? assigned : assets;
  const heading = filter === 'all' ? 'All assets' : filter === 'assigned' ? 'Assigned assets' : 'Assets without a plan';
  const [searchOpen, setSearchOpen] = useState(false);
  const [source, setSource] = useState('all');
  const [limit, setLimit] = useState(100);
  const [view, setView] = useState<'tree' | 'list'>('list');
  const sources = useMemo(() => [...new Map(allAssets.map((asset) => [asset.sourceId ?? asset.source ?? 'Unknown source', asset.source ?? 'Unknown source'])).entries()], [allAssets]);
  const searchEntries = useMemo(() => candidates.map((asset) => ({
    asset,
    sourceId: asset.sourceId ?? asset.source ?? 'Unknown source',
    text: [asset.name, asset.source, ...(asset.folderPath ?? [])].join(' ').toLocaleLowerCase(),
  })), [candidates]);
  const selectedSource = source === 'all' || sources.some(([id]) => id === source) ? source : 'all';
  const sourceSelection = selection?.pane === 'unassigned' ? selection : undefined;
  useEffect(() => {
    if (selectedSource !== source) setSource('all');
  }, [selectedSource, source]);
  const needle = query.trim().toLocaleLowerCase();
  const visible = useMemo(() => searchEntries
    .filter(({ sourceId, text }) => (selectedSource === 'all' || sourceId === selectedSource) && text.includes(needle))
    .map(({ asset }) => asset), [searchEntries, selectedSource, needle]);
  const allVisibleSelected = visible.length > 0 &&
    sourceSelection !== undefined && visible.every(({ id }) => sourceSelection.selectedIdSet.has(id));
  const filterKey = `${selectedSource}\u0000${query}\u0000${filter}`;
  const preserveStructure = view === 'tree';
  const sourceTree = useMemo(() => buildSourceTree(view === 'tree' ? visible : emptyAssets), [visible, view]);
  const resetKey = `${view}\u0000${filterKey}`;
  const selectedIds = sourceSelection?.selectedIds ?? emptyIds;
  const assetMarquee = useMarqueeSelection({
    selectedIds,
    onSelect: (ids) => selection?.replaceSelection(ids, 'unassigned'),
    resetKey,
    rowSelector: '[data-marquee-asset-id]',
    getRowIds: (row) => [row.dataset.marqueeAssetId!],
    excludeSelector: sourceGroupRow,
  });
  const sourceGroupMarquee = useMarqueeSelection({
    selectedIds: emptyIds,
    onSelect: (keys) => {
      const branch = sourceTree.nodes.get(keys[0] ?? '');
      selection?.replaceSelection(branch?.descendants.map(({ id }) => id) ?? [], 'unassigned', branch && [branch.key]);
    },
    resetKey,
    rowSelector: sourceGroupRow,
    startSelector: sourceGroupRow,
    getRows: (startRow, upwards) => {
      if (!upwards) return startRow.parentElement?.querySelectorAll<HTMLElement>(sourceGroupRow) ?? [];
      const rows: HTMLElement[] = [];
      for (let branch = startRow.parentElement; branch; branch = branch.parentElement) {
        const row = branch.querySelector<HTMLElement>(`:scope > ${sourceGroupRow}`);
        if (!row) break;
        rows.unshift(row);
      }
      return rows;
    },
    getRowIds: (row) => [row.dataset.marqueeSourceGroup!],
  });
  const { setContainerRef: setAssetMarqueeRef } = assetMarquee;
  const { setContainerRef: setSourceGroupMarqueeRef } = sourceGroupMarquee;
  const setMarqueeRef = useCallback((element: HTMLElement | null) => {
    setAssetMarqueeRef(element);
    setSourceGroupMarqueeRef(element);
  }, [setAssetMarqueeRef, setSourceGroupMarqueeRef]);
  const clearSelection = selection?.clear;
  useEffect(() => {
    clearSelection?.();
    setLimit(100);
  }, [filterKey, clearSelection]);
  const visibleUnassigned = selection?.visibleUnassigned;
  useLayoutEffect(() => {
    if (visibleUnassigned) visibleUnassigned.current = { assets: visible, preserveStructure };
  }, [visibleUnassigned, visible, preserveStructure]);

  const commands = useRef({ selection, grouping, selectedPlan, onAssign, visible, copySourceStructure });
  useLayoutEffect(() => {
    commands.current = { selection, grouping, selectedPlan, onAssign, visible, copySourceStructure };
  }, [selection, grouping, selectedPlan, onAssign, visible, copySourceStructure]);
  const selectAsset = useCallback<NonNullable<React.ComponentProps<typeof AssetRow>['onSelect']>>((id, rows, event) => {
    const { selection, visible } = commands.current;
    selection?.select(id, rows ?? visible, 'unassigned', event);
  }, []);
  const focusSelection = useCallback(() => commands.current.selection?.focusPane('unassigned'), []);
  const startDrag = useCallback((asset: GroupingAsset, event: DragEvent) => {
    const { grouping, selection, copySourceStructure } = commands.current;
    grouping.startDrag(asset.id);
    const carriesSelection = selection?.pane === 'unassigned' && selection.selectedIdSet.has(asset.id);
    const carriesSourceSelection = Boolean(carriesSelection && copySourceStructure && selection.sourceGroupRoots.length);
    selection?.startDrag(asset.id, carriesSelection ? undefined : [asset.id], undefined, carriesSourceSelection);
    const count = carriesSelection ? selection.selectedIds.length : 1;
    if (event.dataTransfer) setItemDragImage(event.dataTransfer, event.currentTarget as HTMLElement, asset.name, count, `${count} ${count === 1 ? 'asset' : 'assets'}`, '[data-drag-icon]');
    if (carriesSourceSelection && event.dataTransfer) {
      event.dataTransfer.setData(sourceStructureDragType, 'folder');
      event.dataTransfer.effectAllowed = 'copyMove';
    }
  }, []);
  const endDrag = useCallback(() => {
    commands.current.grouping.endDrag();
    commands.current.selection?.endDrag();
  }, []);
  const assignAsset = useCallback((asset: GroupingAsset) => {
    const { grouping, selectedPlan, onAssign } = commands.current;
    if (selectedPlan) grouping.assign(asset, selectedPlan, onAssign);
  }, []);

  const canAssign = selectedPlan && hasPlanCapacity(selectedPlan);
  const assetRow = (asset: GroupingAsset, selectionRows?: GroupingAsset[]) => (
    <AssetRow
      key={asset.id}
      asset={asset}
      showTypeIcon={folderMode}
      showAssign={false}
      selected={sourceSelection?.selectedIdSet.has(asset.id)}
      selectionRows={selectionRows}
      onSelect={selection ? selectAsset : undefined}
      onFocusSelect={selection ? focusSelection : undefined}
      dragged={grouping.draggedId === asset.id}
      onStart={startDrag}
      onEnd={endDrag}
      assignDisabled={!asset.valid || !canAssign}
      onAssign={asset.valid && canAssign && onAssign ? assignAsset : undefined}
    />
  );
  const sourcePicker = (
    <select
      aria-label="Filter assets by source"
      value={selectedSource}
      onChange={(event) => setSource(event.target.value)}
    >
      <option value="all">All sources</option>
      {sources.map(([sourceId, sourceName]) => (
        <option key={sourceId} value={sourceId}>
          {sourceName}
        </option>
      ))}
    </select>
  );
  return (
    <Card className="plan-grouping-unassigned" padding={folderMode ? 0 : 'm'} style={{ flex: '1 1 260px', minWidth: 0 }}>
      <Stack className="plan-source-content" gap={folderMode ? 'm' : 's'}>
        <Box flexDirection="row" alignItems={folderMode ? 'flex-start' : 'center'} gap="s">
          {folderMode ? <Text className="plan-grouping-step-number" variant="importerStepNumber" color="white" aria-hidden>1</Text> : null}
          <Box className="plan-grouping-step-labels">
            <Box flexDirection="row" alignItems="center" gap="xs">
              <Text variant="heading3" role="heading" aria-level={3}>{folderMode ? 'Pick assets' : heading}</Text>
              <SelectionHelpPopover kind="assets" />
            </Box>
            {folderMode ? (
              <Text variant="bodySmall" color="gray">Select assets or folders, then click Add selected or drag them to the right.</Text>
            ) : null}
          </Box>
        </Box>
        {allAssets.length || folderMode ? (
          <Box flexDirection="row" alignItems="center" gap="s" className="plan-asset-filters">
            {folderMode ? (
              <Box flexDirection="row" className="source-status-filters" role="group" aria-label="Asset status">
                {(['unassigned', 'assigned', 'all'] as const).map((status) => <FilterChip
                  key={status}
                  className="source-status-chip"
                  selected={filter === status}
                  onPress={() => setFilter(status)}
                >{`${status === 'unassigned' ? 'Not added' : status === 'assigned' ? 'Added' : 'All'} · ${status === 'unassigned' ? assets.length : status === 'assigned' ? assigned.length : allAssets.length}`}</FilterChip>)}
              </Box>
            ) : sourcePicker}
            {allAssets.length ? (searchOpen || folderMode ? (
              <Box flexDirection="row" alignItems="center" className="plan-asset-search">
                <Icon name="magnifying-glass" size={14} color="gray" />
                <input
                  autoFocus={!folderMode}
                  aria-label="Search assets"
                  placeholder="Search assets"
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                />
                {query ? (
                  <button
                    type="button"
                    aria-label="Clear asset search"
                    onClick={() => setQuery('')}
                  >
                    ×
                  </button>
                ) : null}
                {!folderMode ? (
                  <button
                    type="button"
                    aria-label="Close asset search"
                    onClick={() => {
                      setSearchOpen(false);
                      setQuery('');
                    }}
                  >
                    Close
                  </button>
                ) : null}
              </Box>
            ) : (
              <button
                type="button"
                className="plan-asset-search-toggle"
                aria-label="Search assets"
                onClick={() => setSearchOpen(true)}
              >
                <Icon name="magnifying-glass" size={16} color="gray" />
              </button>
            )) : null}
          </Box>
        ) : null}
        <Box className={folderMode ? 'plan-source-toolbar' : undefined} flexDirection="row" gap="s" alignItems="center" flexWrap="wrap">
          <AssetViewPicker view={view} onChange={(nextView) => {
            if (nextView === 'list') selection?.clearSourceGroupSelection();
            setView(nextView);
          }} />
          {folderMode && allAssets.length ? sourcePicker : null}
          <Text variant="bodySmall" color="gray">
            {visible.length} {visible.length === 1 ? 'asset' : 'assets'} · {sources.length} {sources.length === 1 ? 'source' : 'sources'}
          </Text>
          {selection ? (
            <Box className={folderMode ? 'plan-source-select-all' : undefined}><Tooltip content={allVisibleSelected ? 'Clear the source selection. Plan assignments are kept.' : 'Select all assets matching the current filters.'}>
              <Button
                title={allVisibleSelected ? 'Deselect all' : 'Select all'}
                size="sm"
                variant="plain"
                disabled={!visible.length}
                onPress={() => {
                  if (allVisibleSelected) selection.clear();
                  else selection.selectAll(visible, 'unassigned', preserveStructure);
                }}
              />
            </Tooltip></Box>
          ) : null}
        </Box>
        <Box className="plan-source-scroll" tabIndex={0} aria-label={`${heading} ${view}`} ref={setMarqueeRef}>
          {visible.length ? (
            view === 'list' ? (
              visible.slice(0, limit).map((asset) => assetRow(asset))
            ) : (
              <SourceAssetTree roots={sourceTree.roots} selection={sourceSelection ?? (selection && { ...selection, selectedIdSet: emptyIdSet })} grouping={grouping} renderAsset={assetRow} copySourceStructure={copySourceStructure} />
            )
          ) : (
            <NoItemsPlaceholder
              description={filter === 'assigned' && !assigned.length ? 'No assets have been assigned yet.' : candidates.length ? 'No matching assets.' : 'All assets have been assigned.'}
            />
          )}
        </Box>
        {view === 'list' && visible.length > limit ? (
          <Box gap="s">
            <Text color="gray">
              Showing {limit} of {visible.length} matching assets
            </Text>
            <Button
              title="Show more assets"
              variant="plain"
              onPress={() => setLimit((current) => current + 100)}
            />
          </Box>
        ) : null}
        {!folderMode ? footer : null}
      </Stack>
      {folderMode ? (
        <Box className="plan-grouping-panel-footer" role="region" aria-label="Source selection">
          <Box className="plan-grouping-footer-content" key={footer ? 'selected' : 'idle'}>
            {footer ?? <Text variant="bodySmall" color="gray">Select assets to see available actions.</Text>}
          </Box>
        </Box>
      ) : null}
    </Card>
  );
}
