import { createContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { Box, Icon, Text, theme } from '@modules/_shared/ui/components';
import Button from '@modules/_shared/ui/components/Base/Button';
import { ModalPortal } from '@modules/_shared/ui/components/Base/Portal';

type UpdateBridge = NonNullable<Window['inheriti']>['updates'];
type Update = { id: string; version: string };
export type UpdatePhase = 'checking' | 'required' | 'installing' | 'error' | 'finishing';

export const VersionContext = createContext('');
type ManualCheckStatus = 'checking' | 'current' | 'complete' | 'error';

export const UpdateControlsContext = createContext<{
  available: { open: () => void } | null;
  check: () => void;
  manualStatus: ManualCheckStatus | null;
} | null>(null);

const focusCheckCooldownMs = 30 * 1000;

export function UpdateRequiredScreen({
  phase,
  version,
  message,
  onRetry,
  onInstall,
  onCancel,
  onReopen,
  reopening = false,
  reopenError,
}: {
  phase: UpdatePhase;
  version?: string;
  message?: string;
  onRetry?: () => void;
  onInstall?: () => void;
  onCancel?: () => void;
  onReopen?: () => void;
  reopening?: boolean;
  reopenError?: string;
}) {
  const busy = phase === 'checking' || phase === 'installing';
  const title =
    phase === 'checking'
      ? 'Checking for updates'
      : phase === 'installing'
        ? 'Installing update'
        : phase === 'finishing'
          ? 'Finishing update'
          : onCancel
            ? phase === 'error' ? 'Update failed' : 'Update available'
            : 'Update required';
  const detail =
    phase === 'checking'
      ? 'Checking the latest Importer version before continuing.'
      : phase === 'required'
        ? onCancel
          ? `Importer v${version} is available. Installing restarts Importer and clears any unfinished import.`
          : `Importer ${version ? `v${version} ` : ''}must be installed before you can continue.`
        : phase === 'installing'
          ? 'Downloading and verifying the update. Keep Importer open.'
          : phase === 'finishing'
            ? 'Finish installing the update from the opened installer, then reopen Importer.'
            : message || 'The update could not be completed. Retry to continue.';
  return (
    <ModalPortal visible onRequestClose={onCancel}>
      <Box
        accessibilityRole="dialog"
        aria-modal="true"
        aria-label={title}
        style={{
          position: 'fixed',
          inset: 0,
          zIndex: 10000,
          backgroundColor: theme.colors.gray10,
          alignItems: 'center',
          justifyContent: 'center',
          padding: theme.spacing.l,
        }}
      >
        <Box
          backgroundColor="white"
          padding="l"
          borderRadius="m"
          gap="m"
          style={{ width: '100%', maxWidth: 480, boxShadow: '0 16px 48px rgba(0,0,0,.16)' }}
        >
          <Box flexDirection="row" alignItems="center" gap="m">
            {busy ? <Icon name="spinner" size={20} spin label="Update in progress" /> : null}
            <Text variant="heading2" color="gray120">
              {title}
            </Text>
          </Box>
          <Text variant="bodyRegular" color="gray">
            {detail}
          </Text>
          {onCancel ? <Button title="Keep working" variant="plain" onPress={onCancel} /> : null}
          {phase === 'required' && onInstall ? (
            <Button title="Install and relaunch" onPress={onInstall} />
          ) : null}
          {phase === 'error' && onRetry ? <Button title="Retry update" onPress={onRetry} /> : null}
          {phase === 'finishing' && reopenError ? (
            <Text variant="bodyRegular" color="danger120">
              {reopenError}
            </Text>
          ) : null}
          {phase === 'finishing' && onReopen ? (
            <Button
              title={reopening ? 'Reopening Importer…' : 'Reopen Importer'}
              onPress={onReopen}
              disabled={reopening}
              loading={reopening}
            />
          ) : null}
        </Box>
      </Box>
    </ModalPortal>
  );
}

export function UpdateGate({
  children,
  updates = window.inheriti?.updates,
}: {
  children: ReactNode;
  updates?: UpdateBridge;
}) {
  const [phase, setPhase] = useState<UpdatePhase>('checking');
  const [update, setUpdate] = useState<Update | null>(null);
  const [version, setVersion] = useState('');
  const [message, setMessage] = useState('');
  const [ready, setReady] = useState(false);
  const [showUpdate, setShowUpdate] = useState(false);
  const [reopening, setReopening] = useState(false);
  const [reopenError, setReopenError] = useState('');
  const requestRevision = useRef(0);
  const lastCheck = useRef(0);
  const requestManualCheck = useRef<(() => void) | null>(null);
  const [manualStatus, setManualStatus] = useState<ManualCheckStatus | null>(null);

  async function check() {
    const revision = ++requestRevision.current;
    setReady(false);
    setShowUpdate(false);
    setUpdate(null);
    setManualStatus(null);
    lastCheck.current = Date.now();
    if (!updates) {
      setPhase('error');
      setMessage('Update service unavailable. Restart Importer and retry.');
      return;
    }
    setPhase('checking');
    try {
      const result = await updates.check();
      if (revision !== requestRevision.current) return;
      setVersion(result.version);
      if (result.error) throw new Error(result.error);
      setUpdate(result.update);
      if (result.update) setPhase('required');
      else setReady(true);
    } catch {
      if (revision !== requestRevision.current) return;
      setPhase('error');
      setMessage('Could not check for updates. Check your connection and retry.');
    }
  }
  useEffect(() => {
    void check();
    return () => {
      requestRevision.current += 1;
    };
  }, [updates]);

  useEffect(() => {
    if (!ready || !updates || showUpdate) return;
    let active = true;
    let checking = false;
    let catalogChangedDuringCheck = false;
    let manualCheck = false;

    async function refresh() {
      if (checking || !updates) return;
      const revision = requestRevision.current;
      checking = true;
      lastCheck.current = Date.now();
      try {
        const result = await updates.check();
        if (!active || revision !== requestRevision.current) return;
        if (result.error) throw new Error(result.error);
        setUpdate(result.update);
        if (!catalogChangedDuringCheck) {
          const status = result.update ? null : result.supported === false ? 'complete' : 'current';
          if (manualCheck) setManualStatus(status);
          else setManualStatus((previous) => previous === status ? previous : null);
        }
      } catch {
        if (active && revision === requestRevision.current && manualCheck && !catalogChangedDuringCheck)
          setManualStatus('error');
      } finally {
        checking = false;
        if (active && catalogChangedDuringCheck) {
          catalogChangedDuringCheck = false;
          void refresh();
        } else {
          manualCheck = false;
        }
      }
    }

    function refreshOnFocus() {
      if (Date.now() - lastCheck.current >= focusCheckCooldownMs) void refresh();
    }

    requestManualCheck.current = () => {
      manualCheck = true;
      setManualStatus('checking');
      void refresh();
    };
    const stopListening = updates.onChanged?.(() => {
      if (checking) catalogChangedDuringCheck = true;
      else void refresh();
    });
    window.addEventListener('focus', refreshOnFocus);
    return () => {
      active = false;
      stopListening?.();
      requestManualCheck.current = null;
      window.removeEventListener('focus', refreshOnFocus);
    };
  }, [ready, updates, showUpdate]);

  useEffect(() => {
    if (manualStatus !== 'current' && manualStatus !== 'complete') return;
    const timer = window.setTimeout(() => setManualStatus(null), 1800);
    return () => window.clearTimeout(timer);
  }, [manualStatus]);

  async function install() {
    if (!updates || !update) return;
    const revision = requestRevision.current;
    setPhase('installing');
    try {
      const result = await updates.install(update.id);
      if (revision !== requestRevision.current) return;
      if (!result.installed && !result.openedInstaller) throw new Error('Installation unavailable');
      setReopenError('');
      setPhase('finishing');
    } catch {
      if (revision !== requestRevision.current) return;
      setMessage('Could not install or verify the update.');
      setPhase('error');
    }
  }

  async function reopen() {
    if (!updates || reopening) return;
    const revision = requestRevision.current;
    setReopening(true);
    setReopenError('');
    try {
      await updates.reopen();
    } catch {
      if (revision !== requestRevision.current) return;
      setReopenError('Could not reopen Importer. Finish installing the update, then try again.');
      setReopening(false);
    }
  }

  const dismiss = ready && (phase === 'required' || phase === 'error')
    ? () => setShowUpdate(false)
    : undefined;
  const updateScreen = !ready || showUpdate ? (
    <UpdateRequiredScreen
      phase={phase}
      version={update?.version}
      message={message}
      onInstall={() => void install()}
      onCancel={dismiss}
      onRetry={() => (update ? void install() : void check())}
      onReopen={phase === 'finishing' ? () => void reopen() : undefined}
      reopening={reopening}
      reopenError={reopenError}
    />
  ) : null;
  return (
    <VersionContext.Provider value={version}>
      <UpdateControlsContext.Provider
        value={ready ? {
          available: update ? {
            open: () => {
              requestRevision.current += 1;
              setManualStatus(null);
              setPhase('required');
              setShowUpdate(true);
            },
          } : null,
          check: () => requestManualCheck.current?.(),
          manualStatus,
        } : null}
      >
        {ready ? children : null}
        {updateScreen}
      </UpdateControlsContext.Provider>
    </VersionContext.Provider>
  );
}
