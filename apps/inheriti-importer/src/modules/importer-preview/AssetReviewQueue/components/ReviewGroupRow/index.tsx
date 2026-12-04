import { TREE_ICON_NAMES } from '@/assets/file-type-icons/catalog';
import { Box, Checkbox, Icon, Text, Tooltip, theme } from '@main-components';
import { useMemo } from 'react';
import { BranchActionsMenu } from '../../../components/BranchActionsMenu';
import { branchShortcutHint, branchShortcutHoverDelay } from '../../../components/BranchActionsMenu/shortcut';
import { reviewBranchKeys, type ReviewRow } from '../../review-tree';

export function ReviewGroupRow({
  row,
  openFolders,
  selection,
  onExpand,
  onToggleBranch,
  onToggle,
}: {
  row: Extract<ReviewRow, { group: unknown }>;
  openFolders: ReadonlySet<string>;
  selection: ReadonlySet<string>;
  onExpand: () => void;
  onToggleBranch: (keys: ReadonlySet<string>, expand: boolean) => void;
  onToggle?: () => void;
}) {
  const { label, assetIds } = row.group;
  const expanded = openFolders.has(row.key);
  const branchKeys = useMemo(() => reviewBranchKeys(row.group), [row.group]);
  const branchOpen = [...branchKeys].every((key) => openFolders.has(key));
  const toggleBranch = () => onToggleBranch(branchKeys, !branchOpen);
  const selectedCount = assetIds.reduce((count, id) => count + Number(selection.has(id)), 0);
  return (
    <Box
      className="asset-review-group"
      flexDirection="row"
      alignItems="center"
      gap="xs"
      style={{ paddingLeft: row.depth * 20 }}
    >
      <Tooltip content={branchShortcutHint} focusable={false} hoverDelay={branchShortcutHoverDelay}><button
        type="button"
        className="asset-review-folder"
        aria-label={`${label} (${assetIds.length})`}
        aria-expanded={expanded}
        onClick={(event) => (event.altKey ? toggleBranch() : onExpand())}
      >
        <Icon
          name={expanded ? TREE_ICON_NAMES.collapse : TREE_ICON_NAMES.expand}
          type="font-awesome-6"
          size={14}
          color="gray"
          label=""
        />
      </button></Tooltip>
      {onToggle ? (
        <Checkbox
          aria-label={`Select assets in ${label}`}
          checked={selectedCount === assetIds.length}
          mixed={selectedCount > 0 && selectedCount < assetIds.length}
          readOnly
          onClick={onToggle}
        />
      ) : null}
      <Box
        className="asset-review-folder-label"
        flexDirection="row"
        alignItems="center"
        gap="s"
        onClick={onExpand}
      >
        <Icon name="folder" type="font-awesome-6" size={18} color={theme.colors.gray} />
        <Text className="asset-review-folder-name" color="gray120" semibold>
          {label}
        </Text>
      </Box>
      <Text className="asset-review-folder-count" color="gray50">
        {assetIds.length} {assetIds.length === 1 ? 'asset' : 'assets'}
      </Text>
      <BranchActionsMenu label={label} expanded={branchOpen} onToggle={toggleBranch} />
    </Box>
  );
}
