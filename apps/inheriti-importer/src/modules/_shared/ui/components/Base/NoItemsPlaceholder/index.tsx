import type { ReactNode } from 'react';
import { Box, Text } from '@modules/_shared/ui/components/Primitives';
import { Icon } from '@modules/_shared/ui/components/Base/Icon';
import { useTheme } from '@modules/_shared/ui/theme/AppTheme';

interface NoItemsPlaceholderProps {
  description: string;
  iconName?: string;
  title?: string;
  action?: ReactNode;
}

/** Empty-state placeholder shared by Importer screens. */
export function NoItemsPlaceholder({
  description,
  iconName = 'box-archive',
  title,
  action,
}: NoItemsPlaceholderProps) {
  const uiTheme = useTheme();

  return (
    <Box alignItems="center" gap="m" paddingVertical="l">
      <Box
        aria-hidden={title ? true : undefined}
        width={48}
        height={48}
        borderRadius="pill"
        borderWidth={1}
        borderColor="gray30"
        backgroundColor="gray5"
        alignItems="center"
        justifyContent="center"
      >
        <Icon name={iconName} size={20} color={uiTheme.colors.gray} label="No items" />
      </Box>
      {title ? (
        <Text variant="bodyRegular" semibold align="center">
          {title}
        </Text>
      ) : null}
      <Text variant="bodySmall" color="gray" align="center" style={{ maxWidth: 360 }}>
        {description}
      </Text>
      {action}
    </Box>
  );
}

export default NoItemsPlaceholder;
