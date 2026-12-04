import type { ReactNode } from 'react';
import OrganizationGate from './components/OrganizationGate';
import SessionProofGate from './components/SessionProofGate';
import { SignInGate } from './components/SignInGate';
import useAuthGate from './hooks/use-auth-gate';

export function AuthGate({ children }: { children: ReactNode }) {
  const { status, message, temporaryUnavailable, retrySession, loginInProgress, accounts, activateAccount, login, cancelLogin, logout } = useAuthGate();
  if (status !== 'signed-in') {
    return (
      <SignInGate
        status={status}
        message={message}
        temporaryUnavailable={temporaryUnavailable}
        onRetrySession={retrySession}
        loginInProgress={loginInProgress}
        accounts={accounts}
        onActivateAccount={activateAccount}
        onLogin={login}
        onCancel={cancelLogin}
      />
    );
  }
  return (
    <SessionProofGate onSignOut={logout}>
      <OrganizationGate onSignOut={logout}>{children}</OrganizationGate>
    </SessionProofGate>
  );
}
