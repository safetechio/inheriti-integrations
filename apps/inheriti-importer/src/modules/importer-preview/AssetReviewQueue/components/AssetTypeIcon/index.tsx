import { Box, Icon } from '@main-components';
import { getPlanAssetIconName } from '@modules/plans/domain/asset-metadata';

export function AssetTypeIcon({ type, size = 16 }: { type: string; size?: number }) {
  return (
    <Box aria-hidden={true} style={{ flexShrink: 0 }}>
      <Icon name={getPlanAssetIconName(type) ?? 'key'} size={size} color="gray" />
    </Box>
  );
}
