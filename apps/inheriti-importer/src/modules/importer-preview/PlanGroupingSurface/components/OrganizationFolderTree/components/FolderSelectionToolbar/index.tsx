import { useRef, useState } from 'react';
import { BaseModal, Box, Button, Icon, Text, Tooltip, theme } from '@main-components';
import type { Folder, FolderWorkspaceProps } from '../../../../types';

export function FolderSelectionToolbar({ folders, onDeleteFolders, draft, deleteBlocker, onClear }: {
  folders: Folder[]; onDeleteFolders?: FolderWorkspaceProps['onDeleteFolders']; draft: boolean; deleteBlocker?: string; onClear: () => void;
}) {
  const [confirm, setConfirm] = useState(false);
  const [pending, setPending] = useState(false);
  const deleting = useRef(false);
  const [error, setError] = useState('');
  const dismiss = () => { if (!deleting.current) setConfirm(false); };
  const remove = async () => {
    if (deleting.current || deleteBlocker || !onDeleteFolders) return;
    deleting.current = true;
    setPending(true); setError('');
    try { await onDeleteFolders(folders); setConfirm(false); onClear(); }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not delete folders.'); }
    finally { deleting.current = false; setPending(false); }
  };
  return <>
    <Box flexDirection="row" alignItems="center" gap="s">
      <Text variant="bodySmall">{folders.length} {folders.length === 1 ? 'folder' : 'folders'} selected</Text>
      <Tooltip content="Deselect all folders.">
        <Button title="Clear" size="sm" variant="plain" onPress={onClear} startIcon={<Icon name="xmark" size={12} color={theme.colors.primary120} label="" />} />
      </Tooltip>
      {onDeleteFolders ? (
        <Tooltip content={deleteBlocker ?? (draft ? 'Review and remove the selected folders from this import.' : 'Review and confirm deleting the selected folders from the organisation.')}>
          <Button title="Delete selected" size="sm" color="danger" variant="plain" disabled={Boolean(deleteBlocker)} onPress={() => { setError(''); setConfirm(true); }} startIcon={<Icon name="trash" size={12} color={theme.colors.danger120} label="" />} />
        </Tooltip>
      ) : null}
    </Box>
    {confirm ? <BaseModal visible title="Delete folders?" titleIcon={<Icon name="trash" size={20} color="danger120"/>} onDismiss={dismiss} footer={<><Button title="Cancel" variant="outlined" color="gray" disabled={pending} onPress={dismiss}/><Button title={pending ? 'Deleting folders…' : 'Delete folders'} color="danger" loading={pending} disabled={pending || Boolean(deleteBlocker)} onPress={() => void remove()}/></>}><Box gap="s" backgroundColor="gray5" borderRadius="s" padding="m" style={{ borderWidth: 1, borderColor: '#e5e7eb' }}><Text variant="bodySmall" semibold>Folders to delete</Text><Text variant="bodySmall">{folders.length} {folders.length === 1 ? 'folder' : 'folders'} selected</Text><Text variant="bodySmall" color="gray">{draft ? 'Remove the selected folders from this import? You can undo this change.' : 'Delete the selected folders from the organisation? This cannot be undone.'}</Text>{deleteBlocker ? <Text color="danger120">{deleteBlocker}</Text> : null}{error ? <Text color="danger120" accessibilityRole="alert">{error}</Text> : null}</Box></BaseModal> : null}
  </>;
}
