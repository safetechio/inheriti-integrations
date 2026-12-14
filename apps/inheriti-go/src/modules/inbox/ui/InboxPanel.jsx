import { InboxSetup } from './components/InboxSetup.jsx';
import { InboxReadyPanel } from './components/InboxReadyPanel.jsx';
import { useInboxAccess } from './useInboxAccess.js';

export function InboxPanel({ confirmationNumber, onClose, identity, organizationId, targetConversation, onCreatePlanFromSecret, onCreatePlanFromFile }) {
  const access = useInboxAccess(identity.state?.status === 'ready' ? organizationId : undefined);
  if (organizationId && confirmationNumber && /^\d{6}$/.test(confirmationNumber)) return <InboxSetup onClose={onClose}
    organizationSelected mode="access" state={{ status: 'preparing', message:
      'Enter this number in SafeKey Mobile  ' + confirmationNumber.slice(0, 3) + ' ' + confirmationNumber.slice(3) }} />;
  if (!organizationId || identity.state?.status !== 'ready') return <InboxSetup onClose={onClose}
    onRetry={() => void identity.prepare()} organizationSelected={!!organizationId} state={identity.state} error={identity.error} />;
  if (access.status !== 'ready') return <InboxSetup onClose={onClose} onRetry={() => void access.retry()}
    organizationSelected state={{ status: access.status === 'error' ? 'error' : 'preparing', message: access.status === 'error' ? access.error : 'Checking access. Approve the request in SafeKey Mobile if prompted.' }}
    mode="access" />;
  return <InboxReadyPanel onClose={onClose} identity={identity.state} organizationId={organizationId} targetConversation={targetConversation} onCreatePlanFromSecret={onCreatePlanFromSecret} onCreatePlanFromFile={onCreatePlanFromFile} />;
}
