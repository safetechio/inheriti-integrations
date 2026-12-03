import { useContext, useState } from 'react';
import { Box, Button, Icon, Text, theme } from '@modules/_shared/ui/components';
import { UpdateControlsContext, VersionContext } from './UpdateGate';

export { UpdateGate, UpdateRequiredScreen } from './UpdateGate';

export function UpdateStatus({ className }: { className?: string } = {}) {
  const version = useContext(VersionContext);
  if (!version) return null;
  return (
    <Box className={className} alignItems="flex-end">
      {version ? (
        <Text variant="bodySmall" color="gray" style={{ fontSize: 12, opacity: 0.8 }}>
          Importer · v{version}
        </Text>
      ) : null}
    </Box>
  );
}

export function UpdateButton({ disabled }: { disabled?: boolean }) {
  const update = useContext(UpdateControlsContext);
  const [openedUpdateId, setOpenedUpdateId] = useState<string | null>(null);
  if (!update) return null;

  return (
    <Box
      aria-live="polite"
      className={openedUpdateId !== update.id ? 'importer-update-notice' : undefined}
    >
      <Button
        title="New update available"
        variant="outlined"
        color="warning"
        size="sm"
        disabled={disabled}
        startIcon={<Icon name="circle-arrow-up" color={theme.colors.warning120} size={14} />}
        onPress={() => {
          setOpenedUpdateId(update.id);
          update.open();
        }}
      />
    </Box>
  );
}
