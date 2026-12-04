import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { BaseModal, Box, Button, Icon, IconAction, Text } from '@main-components';
import type { Folder, FolderWorkspaceProps } from '../../../../types';
import { FolderPermissionsModal } from '../FolderPermissionsModal';
import { FolderMoveModal } from '../FolderMoveModal';

export function FolderActionsMenu({ folder, workspace, draft = false, canCreatePlan, onCreatePlan, onNewSubfolder, onRename, moveDraftsOut, moveBlocker, deleteBlocker, editingPending = false, contextAnchor, onDismissContextMenu, branch }: {
  folder: Folder; workspace: FolderWorkspaceProps; canCreatePlan: boolean; onCreatePlan?: () => void;
  draft?: boolean;
  moveBlocker?: string;
  onNewSubfolder: () => void; onRename: () => void; deleteBlocker?: string; editingPending?: boolean;
  moveDraftsOut?: { count: number; destination: string; onMove?: () => void };
  contextAnchor?: { x: number; y: number };
  onDismissContextMenu?: () => void;
  branch?: { open: boolean; onToggle: () => void };
}) {
  const [openFromButton, setOpenFromButton] = useState(false);
  const open = openFromButton || Boolean(contextAnchor);
  const closeMenu = useCallback(() => {
    setOpenFromButton(false);
    if (contextAnchor) onDismissContextMenu?.();
  }, [contextAnchor, onDismissContextMenu]);
  const [dialog, setDialog] = useState<'permissions' | 'move' | 'move-drafts-out' | 'delete'>();
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);
  const deleting = useRef(false);
  const [position, setPosition] = useState<{ top: number; left: number; maxHeight: number }>();
  const anchor = useRef<HTMLElement | null>(null);
  const panel = useRef<HTMLElement | null>(null);
  const branchAction = useRef<HTMLButtonElement>(null);
  const restoreFocus = useCallback(() => {
    const control = contextAnchor
      ? anchor.current?.closest<HTMLElement>('[role="treeitem"]')
      : anchor.current?.querySelector<HTMLElement>('[role="button"]');
    control?.focus();
  }, [contextAnchor]);
  useEffect(() => {
    if (open) branchAction.current?.focus({ preventScroll: true });
  }, [open]);
  useLayoutEffect(() => {
    const trigger = anchor.current;
    const menu = panel.current;
    if (!open || !trigger || !menu) return;
    const update = () => {
      const margin = 8;
      const gap = 4;
      const rect = contextAnchor
        ? { top: contextAnchor.y, bottom: contextAnchor.y, right: contextAnchor.x }
        : trigger.getBoundingClientRect();
      const width = menu.getBoundingClientRect().width;
      const height = menu.scrollHeight + menu.offsetHeight - menu.clientHeight;
      const bottomEdge = Math.max(margin, window.innerHeight - margin);
      const belowTop = Math.min(bottomEdge, Math.max(margin, rect.bottom + gap));
      const aboveBottom = Math.min(bottomEdge, Math.max(margin, rect.top - gap));
      const below = bottomEdge - belowTop;
      const above = aboveBottom - margin;
      const opensAbove = height > below && above > below;
      const maxHeight = opensAbove ? above : below;
      setPosition({
        top: opensAbove ? aboveBottom - Math.min(height, maxHeight) : belowTop,
        left: Math.max(margin, Math.min(rect.right - (contextAnchor ? 0 : width), window.innerWidth - width - margin)),
        maxHeight,
      });
    };
    update();
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(update);
    observer?.observe(menu);
    window.addEventListener('resize', update);
    window.addEventListener('scroll', update, true);
    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', update);
      window.removeEventListener('scroll', update, true);
    };
  }, [open, contextAnchor]);
  useEffect(() => {
    if (!open) return;
    const close = (event: KeyboardEvent | MouseEvent) => {
      if (event instanceof KeyboardEvent) {
        if (event.key !== 'Escape') return;
        event.preventDefault();
        event.stopPropagation();
        restoreFocus();
        closeMenu();
      } else if (!anchor.current?.contains(event.target as Node) && !panel.current?.contains(event.target as Node)) closeMenu();
    };
    document.addEventListener('keydown', close, true); document.addEventListener('mousedown', close);
    return () => { document.removeEventListener('keydown', close, true); document.removeEventListener('mousedown', close); };
  }, [open, closeMenu, restoreFocus]);
  const item = (title: string, icon: string, enabled: boolean, action: () => void, danger = false, disabledReason?: string) =>
    <button aria-label={title} aria-description={disabledReason} title={disabledReason} className={`folder-menu-item${danger ? ' is-danger' : ''}`} disabled={!enabled} onClick={() => { closeMenu(); action(); }}><Icon name={icon} size={14} color="currentColor"/>{title}</button>;
  const dismissDelete = () => { if (!deleting.current) setDialog(undefined); };
  const deleteFolder = async () => {
    if (deleting.current || deleteBlocker || !canDelete) return;
    deleting.current = true;
    setPending(true); setError('');
    try { if (draft) await workspace.onDeleteImportFolders?.([folder]); else await workspace.onDeleteFolder?.(folder); setDialog(undefined); }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not delete folder.'); }
    finally { deleting.current = false; setPending(false); }
  };
  const canDelete = Boolean(draft ? workspace.onDeleteImportFolders : workspace.onDeleteFolder);
  const canMove = Boolean(draft ? workspace.onMoveImportFolders : workspace.onMoveFolder);
  const canEditPermissions = Boolean(draft ? workspace.onChangeImportFolderPolicy : workspace.onChangeFolderPolicy);
  return <>
    <Box ref={anchor} className="folder-menu">
      <IconAction name="ellipsis-vertical" label={`Actions for ${folder.name}`} onPress={() => { if (open) closeMenu(); else setOpenFromButton(true); }}/>
      {open ? createPortal(<Box ref={panel} className="folder-menu-popover" style={{ ...position, maxWidth: 'calc(100vw - 16px)', overflowY: 'auto' }}>
        {branch ? <>
          <button
            ref={branchAction}
            type="button"
            className="folder-menu-item"
            aria-label={branch.open ? 'Collapse branch' : 'Expand branch'}
            onClick={() => { closeMenu(); branch.onToggle(); restoreFocus(); }}
          >
            <Icon name={branch.open ? 'folder-closed' : 'folder-open'} size={14} color="currentColor" label="" />
            {branch.open ? 'Collapse branch' : 'Expand branch'}
          </button>
          <Box className="folder-menu-separator"/>
        </> : null}
        {item('New plan', 'file-lock', Boolean(onCreatePlan && canCreatePlan), () => onCreatePlan?.())}
        {item('New subfolder', 'folder-plus', Boolean(draft ? workspace.onCreateImportSubfolder : workspace.onCreateFolder) && !editingPending, onNewSubfolder)}
        <Box className="folder-menu-separator"/>
        {item('Rename', 'pen', Boolean(draft ? workspace.onRenameImportFolder : workspace.onRenameFolder) && !editingPending, onRename)}
        {draft || canMove ? item('Move to', 'folder-open', canMove && !moveBlocker, () => setDialog('move'), false, moveBlocker) : null}
        {moveDraftsOut?.count ? item('Move drafts out…', 'arrow-up', Boolean(moveDraftsOut.onMove), () => setDialog('move-drafts-out'), false,
          moveDraftsOut.onMove ? undefined : 'The parent folder must allow plans before drafts can be moved there.') : null}
        {folder.scope === 'SHARED' && (draft || canEditPermissions) ? item('Permissions', 'user-shield', canEditPermissions, () => setDialog('permissions')) : null}
        {draft || canDelete ? <><Box className="folder-menu-separator"/>{item('Delete', 'trash', canDelete && !deleteBlocker, () => { setError(''); setDialog('delete'); }, true, deleteBlocker)}</> : null}
      </Box>, document.body) : null}
    </Box>
    {dialog === 'permissions' && canEditPermissions ? <FolderPermissionsModal folder={folder} workspace={workspace} draft={draft} onDismiss={() => setDialog(undefined)}/> : null}
    {dialog === 'move' && canMove && !moveBlocker ? <FolderMoveModal folder={folder} workspace={workspace} draft={draft} onDismiss={() => setDialog(undefined)}/> : null}
    {dialog === 'move-drafts-out' && moveDraftsOut ? (
      <BaseModal
        visible
        title="Move drafts out?"
        titleIcon={<Icon name="arrow-up" size={20} color="primary"/>}
        onDismiss={() => setDialog(undefined)}
        footer={<>
          <Button title="Cancel" variant="outlined" color="gray" onPress={() => setDialog(undefined)}/>
          <Button title="Move" disabled={!moveDraftsOut.onMove} onPress={() => { moveDraftsOut.onMove?.(); setDialog(undefined); }}/>
        </>}
      >
        <Text>{moveDraftsOut.count
          ? `Move ${moveDraftsOut.count} ${moveDraftsOut.count === 1 ? 'draft' : 'drafts'} to ${moveDraftsOut.destination}.`
          : 'This folder has no drafts to move.'}</Text>
      </BaseModal>
    ) : null}
    {dialog === 'delete' ? <BaseModal visible title="Delete folder?" titleIcon={<Icon name="trash" size={20} color="danger120"/>} onDismiss={dismissDelete} footer={<><Button title="Cancel" variant="outlined" color="gray" disabled={pending} onPress={dismissDelete}/><Button title={pending ? 'Deleting folder…' : 'Delete folder'} color="danger" loading={pending} disabled={pending || Boolean(deleteBlocker)} onPress={() => void deleteFolder()}/></>}><Box gap="s" backgroundColor="gray5" borderRadius="s" padding="m" style={{ borderWidth: 1, borderColor: '#e5e7eb' }}><Text variant="bodySmall" semibold>Folder to delete</Text><Text variant="bodySmall">{folder.name}</Text><Text variant="bodySmall" color="gray">{draft ? 'Remove this folder from the import? You can undo this change.' : 'Delete this folder from the organisation? This cannot be undone.'}</Text>{deleteBlocker ? <Text color="danger120">{deleteBlocker}</Text> : null}{error ? <Text color="danger120" accessibilityRole="alert">{error}</Text> : null}</Box></BaseModal> : null}
  </>;
}
