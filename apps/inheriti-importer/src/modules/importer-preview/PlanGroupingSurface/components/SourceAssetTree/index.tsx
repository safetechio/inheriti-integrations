import { useMemo, useState, type ReactNode } from 'react';
import { Box, Button, Checkbox, FileTypeIcon, Icon, IconAction, Text, Tooltip } from '@main-components';
import { TREE_ICON_NAMES } from '@/assets/file-type-icons/catalog';
import { sourceStructureDragType, type GroupingAsset } from '../../types';
import type { useAssetSelection } from '../../hooks/use-asset-selection';
import type { usePlanGrouping } from '../../hooks/use-plan-grouping';
import { BranchActionsMenu } from '../../../components/BranchActionsMenu';
import { branchShortcutHint, branchShortcutHoverDelay } from '../../../components/BranchActionsMenu/shortcut';
import { sourceStructureRoot, type SourceTreeNode } from './source-tree';
import { setItemDragImage } from '@modules/_shared/ui/drag/set-item-drag-image';

export function SourceAssetTree({
  roots,
  selection,
  grouping,
  renderAsset,
  copySourceStructure,
}: {
  roots: SourceTreeNode[];
  selection?: ReturnType<typeof useAssetSelection>;
  grouping: ReturnType<typeof usePlanGrouping>;
  renderAsset: (asset: GroupingAsset, visibleRows: GroupingAsset[]) => ReactNode;
  copySourceStructure?: boolean;
}) {
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const initialOpen = useMemo(() => {
    const open = new Set<string>();
    let first: SourceTreeNode | undefined = roots[0];
    while (first) {
      open.add(first.key);
      first = first.children[0];
    }
    return open;
  }, [roots]);
  const [limits, setLimits] = useState<Record<string, number>>({});
  const selected = selection?.selectedIdSet;
  const toggle = (key: string, open: boolean) =>
    setExpanded((current) => ({ ...current, [key]: !open }));
  const visibleRows = useMemo(() => {
    const rows: GroupingAsset[] = [];
    const collectVisibleRows = (node: SourceTreeNode) => {
      if (!(expanded[node.key] ?? initialOpen.has(node.key))) return;
      const limit = limits[node.key] ?? 100;
      node.children.slice(0, limit).forEach(collectVisibleRows);
      rows.push(...node.assets.slice(0, limit));
    };
    roots.forEach(collectVisibleRows);
    return rows;
  }, [roots, limits, expanded, initialOpen]);
  const isBranchOpen = (node: SourceTreeNode): boolean =>
    (expanded[node.key] ?? initialOpen.has(node.key)) && node.children.every(isBranchOpen);
  const toggleBranch = (node: SourceTreeNode, nextOpen: boolean) => {
    setExpanded((current) => {
      const next = { ...current };
      function visit(folder: SourceTreeNode) {
        next[folder.key] = nextOpen;
        folder.children.forEach(visit);
      }
      visit(node);
      return next;
    });
  };
  const row = (node: SourceTreeNode, depth: number, selectedAncestor = false): ReactNode => {
    const open = expanded[node.key] ?? initialOpen.has(node.key);
    const branchOpen = isBranchOpen(node);
    const toggleSubtree = () => toggleBranch(node, !branchOpen);
    const groupRoots = selection?.sourceGroupRoots;
    const included = selectedAncestor || groupRoots === 'all' || Boolean(groupRoots?.includes(node.key));
    const checked = included && node.descendants.every((asset) => selected?.has(asset.id));
    const partial = included && !checked && node.descendants.some((asset) => selected?.has(asset.id));
    const limit = limits[node.key] ?? 100;
    const draggable = !!selection && node.descendants.every((asset) => asset.valid !== false);
    return (
      <Box key={node.key}>
        <Box
          dataSet={{ marqueeSourceGroup: node.key }}
          className={`plan-source-group${checked ? ' is-selected' : ''}`}
          flexDirection="row"
          alignItems="center"
          gap="xs"
          style={{ paddingLeft: `calc(var(--plan-source-inset, 0px) + ${depth * 20}px)` }}
          draggable={draggable}
          onClick={(event: MouseEvent) => {
            if (node.source && !(event.ctrlKey || event.metaKey)) return;
            if ((event.target as HTMLElement).closest('button, input, [role="button"], [role="checkbox"]')) return;
            event.stopPropagation();
            selection?.selectGroup(node.key, node.descendants, { checked, ctrlKey: event.ctrlKey, metaKey: event.metaKey });
          }}
          onDragStart={(event: DragEvent) => {
            if (!draggable || !event.dataTransfer) return;
            const ids = node.descendants.map(({ id }) => id);
            selection.startDrag(
              node.descendants[0]!.id,
              ids,
              copySourceStructure ? sourceStructureRoot(node.key) : undefined,
            );
            grouping.startDrag(node.descendants[0]!.id);
            setItemDragImage(event.dataTransfer, event.currentTarget as HTMLElement, node.name, ids.length, `${ids.length} ${ids.length === 1 ? 'asset' : 'assets'}`, '[data-drag-icon]');
            if (copySourceStructure) {
              event.dataTransfer.setData(sourceStructureDragType, 'folder');
              event.dataTransfer.effectAllowed = 'copyMove';
            }
          }}
          onDragEnd={() => {
            selection?.endDrag();
            grouping.endDrag();
          }}
        >
          <Tooltip content={branchShortcutHint} focusable={false} hoverDelay={branchShortcutHoverDelay}><IconAction
            name={open ? TREE_ICON_NAMES.collapse : TREE_ICON_NAMES.expand}
            label={`${open ? 'Collapse' : 'Expand'} ${node.source ? 'source' : 'folder'} ${node.name}`}
            onPress={() => toggle(node.key, open)}
            onAltPress={toggleSubtree}
          /></Tooltip>
          {selection ? (
            <Checkbox
              aria-label={`Select ${node.source ? 'source' : 'folder'} ${node.name}`}
              data-marquee-row-control=""
              checked={checked}
              mixed={partial}
              readOnly
              onClick={(event) => {
                event.stopPropagation();
                selection.selectGroup(node.key, node.descendants, {
                  checked,
                  ctrlKey: event.ctrlKey,
                  metaKey: event.metaKey,
                });
              }}
            />
          ) : null}
          <Box dataSet={{ dragIcon: '' }}>{node.source ? (
            <FileTypeIcon extension={node.name} size={17} />
          ) : (
            <Icon name={TREE_ICON_NAMES.folder} size={16} color="gray" />
          )}</Box>
          <Text variant="bodySmall" style={{ flex: 1, minWidth: 0 }} numberOfLines={1}>
            {node.name}
          </Text>
          <Text variant="bodySmall" color="gray" numberOfLines={1} style={{ flexShrink: 0 }}>
            {node.descendants.length.toLocaleString()} {node.descendants.length === 1 ? 'asset' : 'assets'}
          </Text>
          <BranchActionsMenu label={node.name} expanded={branchOpen} onToggle={toggleSubtree} />
        </Box>
        {open ? (
          <>
            {node.children.slice(0, limit).map((child) => row(child, depth + 1, included))}
            <Box className="plan-source-leaves" style={{ paddingLeft: (depth + 2) * 20 }}>
              {node.assets.slice(0, limit).map((asset) => renderAsset(asset, visibleRows))}
            </Box>
            {Math.max(node.children.length, node.assets.length) > limit ? (
              <Button
                title={`Load more in ${node.name}`}
                size="sm"
                variant="plain"
                onPress={() => setLimits((current) => ({ ...current, [node.key]: limit + 100 }))}
              />
            ) : null}
          </>
        ) : null}
      </Box>
    );
  };
  return <Box>{roots.map((node) => row(node, 0))}</Box>;
}
