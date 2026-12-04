import { useCallback, useEffect, useState, useRef } from 'react';
import { availabilityMessage } from '@modules/_shared/domain/api-status-error';
import { useAuthProvider, useAuthState } from '@shared/infrastructure/importer-api';
import type { ElectronAuthProvider, SavedAccount } from '@modules/auth/infrastructure/electron-auth-provider';

function signInError(error: unknown, fallback: string): string {
  const unavailable = availabilityMessage(error);
  if (unavailable) return unavailable;
  const message = error instanceof Error ? error.message : '';
  if (message.includes('AUTH_SESSION_EXPIRED')) return 'Your saved session expired. Sign in with SafeID to continue.';
  return message && !message.includes('Error invoking remote method') && !/\bAUTH_[A-Z_]+\b/u.test(message)
    ? message : fallback;
}

export type GateStatus = 'checking' | 'switching' | 'signed-out' | 'signed-in' | 'error';

export default function useAuthGate() {
  const authState = useAuthState(
    (state) => state as { authInitialized?: boolean; isLoggedIn?: boolean; isSwitching?: boolean; notice?: string | null; accountsRevision?: number } | undefined,
  );
  const authProvider = useAuthProvider() as ElectronAuthProvider | null;
  const [status, setStatus] = useState<GateStatus>('checking');
  const [message, setMessage] = useState<string | null>(null);
  const [loginInProgress, setLoginInProgress] = useState(false);
  const [accounts, setAccounts] = useState<SavedAccount[]>([]);
  const [temporaryUnavailable, setTemporaryUnavailable] = useState(false);
  const retryPending = useRef(false);

  const retrySession = useCallback(async (initial = false) => {
    if (retryPending.current) return;
    retryPending.current = true;
    if (!initial) {
      setStatus('checking');
      setMessage(null);
    }
    try {
      await authProvider?.restoreSession?.();
      setTemporaryUnavailable(false);
    } catch (caught) {
      setTemporaryUnavailable(current => current || Boolean(availabilityMessage(caught)));
      setStatus('error');
      setMessage(signInError(caught, 'Could not check the session.'));
    } finally {
      retryPending.current = false;
    }
  }, [authProvider]);

  useEffect(() => { void retrySession(true); }, [retrySession]);

  useEffect(() => {
    if (!authState?.authInitialized || temporaryUnavailable) return;
    setStatus(authState.isSwitching ? 'switching' : authState.isLoggedIn ? 'signed-in' : 'signed-out');
  }, [authState?.authInitialized, authState?.isLoggedIn, authState?.isSwitching, temporaryUnavailable]);

  useEffect(() => {
    if (!authState?.authInitialized || authState.isLoggedIn || authState.isSwitching) return;
    let current = true;
    void authProvider?.accounts?.().then((saved) => {
      if (current) setAccounts(saved.filter((account) => !account.active));
    }).catch(() => { if (current) setAccounts([]); });
    return () => { current = false; };
  }, [authProvider, authState?.authInitialized, authState?.isLoggedIn, authState?.isSwitching, authState?.accountsRevision]);

  useEffect(() => {
    if (authState?.notice && !/(?:^|\W)AUTH_CANCELLED(?:$|\W)/u.test(authState.notice))
      setMessage(signInError(new Error(authState.notice), 'Could not check the session.'));
  }, [authState?.notice]);

  async function login() {
    setLoginInProgress(true);
    setStatus('checking');
    setMessage(null);
    try {
      await authProvider?.login?.();
      setStatus('signed-in');
    } catch (caught) {
      const errorMessage = caught instanceof Error ? caught.message : 'Could not sign in.';
      const cancelled = /(?:^|\W)AUTH_CANCELLED(?:$|\W)/u.test(errorMessage);
      setTemporaryUnavailable(Boolean(availabilityMessage(caught)));
      setStatus(cancelled ? 'signed-out' : 'error');
      setMessage(cancelled ? null : signInError(caught, 'Could not sign in.'));
    } finally {
      setLoginInProgress(false);
    }
  }

  async function cancelLogin() {
    await authProvider?.cancelLogin?.();
    setLoginInProgress(false);
    setMessage(null);
    setStatus('signed-out');
  }

  async function activateAccount(key: string) {
    setStatus('checking');
    setMessage(null);
    try {
      await authProvider?.activateAccount(key);
      setStatus('signed-in');
    } catch (caught) {
      setTemporaryUnavailable(Boolean(availabilityMessage(caught)));
      setStatus('error');
      setMessage(signInError(caught, 'Could not switch accounts.'));
    }
  }

  return {
    status: authState?.isSwitching ? 'switching' as GateStatus : status,
    message,
    temporaryUnavailable,
    retrySession,
    loginInProgress,
    accounts,
    activateAccount,
    login,
    cancelLogin,
    logout: () => {
      void authProvider?.logout?.();
    },
  };
}
