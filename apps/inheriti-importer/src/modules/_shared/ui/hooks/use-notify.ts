import { useCallback, useEffect, useRef, useState } from 'react';

export type SnackbarNotification = {
  message: string;
  action?: { label: string; onPress: () => void };
  secondaryAction?: { label: string; shortLabel?: string; onPress: () => void };
};

export type SnackbarPauseReason = 'hover' | 'focus' | 'manual';

export function useNotify() {
  const [notification, setNotification] = useState<SnackbarNotification | null>(null);
  const timeout = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const deadline = useRef(0);
  const remaining = useRef(0);
  const pauseReasons = useRef(new Set<SnackbarPauseReason>());

  const stopTimer = useCallback(() => {
    clearTimeout(timeout.current);
    timeout.current = undefined;
  }, []);

  const dismiss = useCallback(() => {
    stopTimer();
    remaining.current = 0;
    pauseReasons.current.clear();
    setNotification(null);
  }, [stopTimer]);

  const startTimer = useCallback(() => {
    deadline.current = Date.now() + remaining.current;
    timeout.current = setTimeout(dismiss, remaining.current);
  }, [dismiss]);

  const notify = useCallback(
    (next: SnackbarNotification) => {
      stopTimer();
      remaining.current = next.action || next.secondaryAction ? 8000 : 3000;
      setNotification(next);
      if (!pauseReasons.current.size) startTimer();
    },
    [startTimer, stopTimer],
  );

  const pause = useCallback(
    (reason: SnackbarPauseReason = 'manual') => {
      if (remaining.current === 0) return;
      pauseReasons.current.add(reason);
      if (timeout.current !== undefined) {
        remaining.current = Math.max(0, deadline.current - Date.now());
        stopTimer();
      }
    },
    [stopTimer],
  );

  const resume = useCallback(
    (reason: SnackbarPauseReason = 'manual') => {
      if (!pauseReasons.current.delete(reason) || pauseReasons.current.size) return;
      startTimer();
    },
    [startTimer],
  );

  useEffect(() => stopTimer, [stopTimer]);

  return { notification, notify, dismiss, pause, resume };
}
