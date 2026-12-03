import { useContext, useEffect, useState } from 'react';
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

const showLoadingAfterMs = 180;
const minimumLoadingMs = 300;

export function UpdateButton({ disabled }: { disabled?: boolean }) {
  const controls = useContext(UpdateControlsContext);
  const [loadingSince, setLoadingSince] = useState<number | null>(null);
  const checking = controls?.manualStatus === 'checking';
  const loading = loadingSince !== null;

  useEffect(() => {
    if (checking && loadingSince === null) {
      const timer = window.setTimeout(() => setLoadingSince(Date.now()), showLoadingAfterMs);
      return () => window.clearTimeout(timer);
    }
    if (!checking && loadingSince !== null) {
      const remaining = Math.max(0, minimumLoadingMs - (Date.now() - loadingSince));
      const timer = window.setTimeout(() => setLoadingSince(null), remaining);
      return () => window.clearTimeout(timer);
    }
  }, [checking, loadingSince]);

  if (!controls) return null;
  const { available, manualStatus } = controls;
  const title = loading
    ? 'Checking for updates…'
    : available
      ? 'New update available'
      : manualStatus === 'current'
        ? 'Up to date'
        : manualStatus === 'complete'
          ? 'Check complete'
          : 'Check for updates';
  const status = !loading && manualStatus === 'error'
    ? 'Could not check for updates. Try again.'
    : null;

  return (
    <Box alignItems="flex-start" gap="xxs">
      <Box aria-live="polite" className="importer-update-button">
        <Button
          title={title}
          variant="outlined"
          color={!loading && available ? 'warning' : 'gray'}
          size="sm"
          disabled={disabled}
          loading={loading}
          block
          startIcon={available ? (
            <Icon name="circle-arrow-up" color={theme.colors.warning120} size={14} />
          ) : undefined}
          onPress={available?.open ?? controls.check}
        />
      </Box>
      {status ? (
        <Text accessibilityRole="status" aria-live="polite" variant="bodySmall" color="gray">
          {status}
        </Text>
      ) : null}
    </Box>
  );
}
