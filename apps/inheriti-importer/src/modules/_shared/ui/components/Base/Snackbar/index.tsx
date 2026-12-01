import { useLayoutEffect, useRef, type FocusEvent } from 'react';
import { createPortal } from 'react-dom';
import { Icon } from '@modules/_shared/ui/components/Base/Icon';
import { Box, Text, theme } from '@modules/_shared/ui/components/Primitives';
import type {
  SnackbarNotification,
  SnackbarPauseReason,
} from '@modules/_shared/ui/hooks/use-notify';
import './styles.css';

type SnackbarProps = {
  notification: SnackbarNotification | null;
  onDismiss: () => void;
  onPause: (reason: SnackbarPauseReason) => void;
  onResume: (reason: SnackbarPauseReason) => void;
};

export function Snackbar({ notification, onDismiss, onPause, onResume }: SnackbarProps) {
  const panel = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    if (!panel.current?.contains(document.activeElement)) onResume('focus');
  }, [notification, onResume]);

  if (typeof document === 'undefined') return null;

  return createPortal(
    <>
      <Box role="status" aria-live="polite" aria-atomic="true" className="importer-snackbar-status">
        <Text>{notification?.message}</Text>
      </Box>
      {notification && (
        <Box
          ref={panel}
          className="importer-snackbar"
          backgroundColor="primary150"
          borderRadius="m"
          paddingHorizontal="m"
          paddingVertical={10}
          flexDirection="row"
          gap="s"
          alignItems="center"
          onMouseEnter={() => onPause('hover')}
          onMouseLeave={() => onResume('hover')}
          onFocus={() => onPause('focus')}
          onBlur={(event: FocusEvent<HTMLElement>) => {
            if (!event.currentTarget.contains(event.relatedTarget)) onResume('focus');
          }}
        >
          <Text className="importer-snackbar-message" color="white" variant="bodySmall">
            {notification.message}
          </Text>
          {notification.secondaryAction && (
            <button
              type="button"
              className="importer-snackbar-action importer-snackbar-action--secondary"
              onClick={notification.secondaryAction.onPress}
            >
              {notification.secondaryAction.label}
            </button>
          )}
          {notification.action && (
            <button
              type="button"
              className="importer-snackbar-action"
              onClick={() => {
                onDismiss();
                notification.action?.onPress();
              }}
            >
              {notification.action.label}
            </button>
          )}
          <button
            type="button"
            className="importer-snackbar-dismiss"
            aria-label="Dismiss notification"
            onClick={onDismiss}
          >
            <Icon name="xmark" size={14} color={theme.colors.white} label="" />
          </button>
        </Box>
      )}
    </>,
    document.body,
  );
}
