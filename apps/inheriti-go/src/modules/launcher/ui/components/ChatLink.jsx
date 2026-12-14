import { useEffect, useState } from 'react';
import { ComputerIcon, ExternalLinkIcon } from '../../../_shared/ui/components/Icons.jsx';
import { AccountActionDialog } from './AccountActionDialog.jsx';

export function ChatLink({ scope, organization, name, status, idle }) {
  const existing = status === 'ready';
  const replacement = status === 'replacement_required';
  const [open, setOpen] = useState(() => {
    try { return !replacement && !localStorage.getItem(scope); } catch { return !replacement; }
  });
  const [deadline, setDeadline] = useState(() => {
    try { return Number(sessionStorage.getItem(scope)); } catch { return 0; }
  });
  const waiting = deadline > Date.now();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  function dismiss() {
    setOpen(false);
    try { localStorage.setItem(scope, 'later'); } catch { /* The current window still remembers dismissal. */ }
  }
  useEffect(() => {
    if (!waiting) return;
    let stopped = false;
    let timer;
    async function check() {
      const linked = await window.inheritiTray.inboxCheckLink().catch(() => false);
      if (stopped || linked) return;
      if (Date.now() >= deadline) setDeadline(0);
      else timer = setTimeout(check, document.hidden ? 5000 : 2500);
    }
    void check();
    return () => { stopped = true; clearTimeout(timer); };
  }, [waiting, deadline]);
  async function verify() {
    setBusy(true);
    setError('');
    try {
      await window.inheritiTray.inboxLink();
      const until = Date.now() + 300000;
      setDeadline(until);
      try { sessionStorage.setItem(scope, String(until)); } catch { /* Keep checking while Home is visible. */ }
      dismiss();
    } catch { setError('Couldn’t open Inheriti® Business. Please try again.'); }
    finally { setBusy(false); }
  }
  const title = replacement ? 'Change computers' : existing ? 'Welcome back' : 'Welcome to Inheriti® Go';
  return <>
    <button type="button" className="tray-chat-link" onClick={() => setOpen(true)}>
      <span className="tray-action-icon"><ComputerIcon /></span>
      <span><strong>{replacement ? title : 'Complete setup'}</strong><small>{waiting ? 'Waiting for confirmation in Inheriti® Business' : 'Continue in Inheriti® Business'}</small></span>
      <span className="tray-external-arrow"><ExternalLinkIcon /></span>
    </button>
    {open && idle && <AccountActionDialog title={title} cancelLabel="Maybe later" busy={busy}
      progressLabel="Opening Inheriti® Business…" onCancel={dismiss} onConfirm={verify}
      confirmLabel={<>{waiting ? 'Open again' : replacement ? 'Continue' : 'Complete setup'} <ExternalLinkIcon /></>}>
      <p>{replacement ? 'Confirm this computer in Inheriti® Business to use it instead of your previous one.' :
        'Open Inheriti® Business to link this computer to your organisation.'}</p>
      <div className="tray-account-confirmation-card">
        <div className="tray-account-confirmation-person">
          <span className="inbox-setup-icon"><ComputerIcon /></span>
          <div><strong>{organization}</strong><span>{name}</span></div>
        </div>
      </div>
      {error ? <p role="alert">{error}</p> : <p>{replacement ? 'Your previous computer will lose access. Earlier messages may be unavailable here.' :
          'You can finish setup later from Home.'}</p>}
    </AccountActionDialog>}
  </>;
}
