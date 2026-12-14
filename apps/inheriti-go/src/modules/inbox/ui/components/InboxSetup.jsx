import { ChevronLeftIcon, LockIcon } from '../../../_shared/ui/components/Icons.jsx';

export function InboxSetup({ onClose, onRetry, organizationSelected, state, error, mode }) {
  const preparing = state?.status === 'preparing';
  const failed = state?.status === 'error' || state?.status === 'unavailable' || !!error;
  const replacementRequired = state?.status === 'replacement_required';
  const needsLink = replacementRequired || state?.status === 'unlinked';
  const message = !organizationSelected ? 'Select an organisation on the home screen to set up Secure Chat.'
    : needsLink ? 'Return to Home to verify this computer in Inheriti® Business.'
    : preparing ? state?.message || 'Setting up this computer…'
    : failed || replacementRequired ? error || state?.message || 'Secure Chat setup could not finish.'
    : 'Checking this computer…';

  return <main className="tray-screen inbox-panel">
    <header className="tray-screen-header tray-screen-heading inbox-header">
      <button className="tray-back" type="button" aria-label="Back to home" onClick={onClose}><ChevronLeftIcon /></button>
      <h1>Secure Chat</h1>
    </header>
    <div className="tray-scroll inbox-setup">
      <div className="inbox-setup-heading">
        <span className="inbox-setup-icon" aria-hidden="true"><LockIcon /></span>
        <h2>{mode === 'access' ? 'Unlock Secure Chat' : replacementRequired ? 'Change computers' : 'Set up Secure Chat'}</h2>
      </div>
      <div className="inbox-setup-status" role="status">{organizationSelected && !failed && !needsLink && <span className="inbox-setup-spinner" aria-hidden="true" />}<p>{message}</p></div>
      {organizationSelected && needsLink && <button type="button" onClick={onClose}>Back to home</button>}
      {organizationSelected && failed && !needsLink && <button type="button" onClick={onRetry}>{mode === 'access' ? 'Try again' : 'Try setup again'}</button>}
      {!organizationSelected && <button type="button" onClick={onClose}>Choose organisation</button>}
    </div>
  </main>;
}
