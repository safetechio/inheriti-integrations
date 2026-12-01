import { useMemo } from 'react';
import { Box, Checkbox, Icon, IconAction, Text, Tooltip, theme } from '@main-components';
import { reviewBranchKeys, type ReviewRow } from '../../review-tree';

export function ReviewGroupRow({
  row,
  openFolders,
  onToggleBranch,
  selection,
  onExpand,
  onToggle,
}: {
  row: Extract<ReviewRow, { group: unknown }>;
  openFolders: ReadonlySet<string>;
  onToggleBranch: (keys: ReadonlySet<string>, expand: boolean) => void;
  selection: ReadonlySet<string>;
  onExpand: () => void;
  onToggle?: () => void;
}) {
  const { label, assetIds } = row.group;
  const expanded = openFolders.has(row.key);
  const branchKeys = useMemo(() => reviewBranchKeys(row.group), [row.group]);
  const branchOpen = [...branchKeys].every((key) => openFolders.has(key));
  const action = `${branchOpen ? 'Collapse' : 'Expand'} all in ${label}`;
  const selectedCount = assetIds.reduce((count, id) => count + Number(selection.has(id)), 0);
  return (
    <Box
      className="asset-review-group"
      flexDirection="row"
      alignItems="center"
      gap="s"
      style={{ paddingLeft: row.depth * 16 }}
    >
      {onToggle ? (
        <Checkbox
          aria-label={`Select assets in ${label}`}
          checked={selectedCount === assetIds.length}
          mixed={selectedCount > 0 && selectedCount < assetIds.length}
          readOnly
          onClick={onToggle}
        />
      ) : null}
      <button
        type="button"
        className="asset-review-folder"
        aria-label={`${label} (${assetIds.length})`}
        aria-expanded={expanded}
        onClick={onExpand}
      >
        <Text className="asset-review-folder-chevron" color="gray50" aria-hidden="true">
          {expanded ? '⌄' : '›'}
        </Text>
        <Icon name="folder" type="font-awesome-6" size={18} color={theme.colors.gray} />
        <Text className="asset-review-folder-name" color="gray120" semibold>
          {label}
        </Text>
      </button>
      <Tooltip content={action}>
        <IconAction
          name={branchOpen ? 'angles-up' : 'angles-down'}
          label={action}
          onPress={() => onToggleBranch(branchKeys, !branchOpen)}
        />
      </Tooltip>
      <Text className="asset-review-folder-count" color="gray50">
        {assetIds.length} {assetIds.length === 1 ? 'asset' : 'assets'}
      </Text>
    </Box>
  );
}
