import { businessAvailabilityCode } from '@safetech/inheriti-elements-core';
import { ipcMain } from 'electron';
import type { TraySession } from '../../launcher/main/state.js';

export function registerInboxIpc(session: TraySession, trusted: (event: Electron.IpcMainInvokeEvent) => void, publishInbox?: () => void, publish?: () => void, refreshBadge?: () => void): void {
  const handle = (channel: string, listener: Parameters<typeof ipcMain.handle>[1]) => ipcMain.handle(channel, async (...args) => {
    try { return await listener(...args); }
    catch (error) {
      const status = error && typeof error === 'object' && 'status' in error ? error.status : undefined;
      const code = error && typeof error === 'object' && 'code' in error ? error.code : undefined;
      const message = error instanceof Error ? error.message : undefined;
      const availability = businessAvailabilityCode(typeof status === 'number' ? status : undefined, typeof code === 'string' ? code : undefined);
      if (availability) throw new Error(availability);
      if (status === 401 || code === 'operator_token_expired' || code === 'operator_reauthentication_required' || code === 'reauthentication_required' ||
        message === 'operator_token_expired' || message === 'operator_reauthentication_required' || message === 'reauthentication_required' || message === 'inbox_identity_http_401') {
        await session.signOut();
        publish?.();
        publishInbox?.();
      }
      throw error;
    }
  });
  handle('tray:inbox-state', (event) => { trusted(event); return session.inboxState(); });
  const accessRequestId = (value: unknown) => {
    if (!Number.isSafeInteger(value) || (value as number) < 1) throw new Error('Invalid Secure Chat access request');
    return value as number;
  };
  handle('tray:inbox-access', (event, requestId) => { trusted(event); return session.prepareInboxAccess(accessRequestId(requestId)); });
  handle('tray:inbox-cancel-access', (event, requestId) => { trusted(event); session.cancelInboxAccess(accessRequestId(requestId)); });
  handle('tray:inbox-prepare', async (event) => {
    trusted(event);
    const pending = session.prepareInbox();
    publishInbox?.();
    const result = await pending;
    publishInbox?.();
    return result;
  });
  handle('tray:inbox-check-link', async (event) => {
    trusted(event);
    const linked = await session.checkInboxLink();
    if (linked) publishInbox?.();
    return linked;
  });
  handle('tray:inbox-cancel-preparation', (event) => { trusted(event); session.cancelInboxPreparation(); publishInbox?.(); });
  const inboxId = (value: unknown) => {
    if (typeof value !== 'string' || !value || value.length > 200) throw new Error('Invalid Secure Chat identifier');
    return value;
  };
  const requireChat = (event: Electron.IpcMainInvokeEvent) => {
    trusted(event);
    session.assertInboxAccess();
  };
  handle('tray:inbox-participants', (event, query: unknown) => {
    requireChat(event);
    if (query !== undefined && (typeof query !== 'string' || query.length > 100)) throw new Error('Invalid Secure Chat search');
    return session.listInboxParticipants(query ? { q: query } : undefined);
  });
  handle('tray:inbox-members', (event, query: unknown, offset: unknown) => {
    requireChat(event);
    if (query !== undefined && (typeof query !== 'string' || query.length > 100)) throw new Error('Invalid Secure Chat search');
    if (offset !== undefined && (!Number.isSafeInteger(offset) || (offset as number) < 0)) throw new Error('Invalid Secure Chat offset');
    return session.listInboxMembers({ ...(query ? { q: query } : {}), limit: 100, offset: (offset as number | undefined) ?? 0 });
  });
  handle('tray:inbox-create-conversation', (event, title: unknown, memberIds: unknown) => {
    requireChat(event);
    if (typeof title !== 'string' || !title.trim() || title.trim().length > 80) throw new Error('Invalid Secure Chat title');
    if (!Array.isArray(memberIds) || memberIds.length < 1 || memberIds.length > 49 ||
      new Set(memberIds).size !== memberIds.length) throw new Error('Invalid Secure Chat participants');
    return session.createInboxConversation(title.trim(), memberIds.map(inboxId));
  });
  handle('tray:inbox-change-participants', (event, conversationId: unknown, action: unknown, memberId: unknown, expectedRevision: unknown) => {
    requireChat(event);
    if (action !== 'ADD' && action !== 'REMOVE') throw new Error('Invalid Secure Chat action');
    if (!Number.isSafeInteger(expectedRevision) || (expectedRevision as number) < 1) throw new Error('Invalid Secure Chat revision');
    const conversation = inboxId(conversationId);
    const member = inboxId(memberId);
    const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    if (!uuid.test(conversation) || !uuid.test(member)) throw new Error('Invalid Secure Chat identifier');
    return session.changeInboxParticipants(conversation, { action, memberId: member, expectedRevision: expectedRevision as number });
  });
  handle('tray:inbox-conversations', async (event) => { requireChat(event); const page = await session.listInboxConversations(); refreshBadge?.(); return page; });
  handle('tray:inbox-clear-history', async (event, conversationId: unknown) => {
    requireChat(event);
    const result = await session.clearInboxHistory(inboxId(conversationId));
    refreshBadge?.();
    return result;
  });
  handle('tray:inbox-normal-preparation', (event, conversationId: unknown) => {
    requireChat(event); return session.prepareNormalInbox(inboxId(conversationId));
  });
  handle('tray:inbox-normal-messages', async (event, conversationId: unknown) => {
    requireChat(event); const result = await session.listNormalInboxMessages(inboxId(conversationId)); refreshBadge?.(); return result;
  });
  handle('tray:inbox-send-normal', (event, conversationId: unknown, parentId: unknown, content: unknown) => {
    requireChat(event);
    if (typeof content !== 'string' || !content.trim() || content.length > 65536) throw new Error('Invalid Secure Chat message');
    return session.sendNormalInboxText(inboxId(conversationId), inboxId(parentId), content);
  });
  handle('tray:inbox-messages', (event, conversationId: unknown) => {
    requireChat(event);
    return session.listInboxMessages(inboxId(conversationId));
  });
  handle('tray:inbox-parents', async (event, conversationId: unknown) => {
    requireChat(event);
    const result = await session.listInboxParents(inboxId(conversationId));
    refreshBadge?.();
    return result;
  });
  handle('tray:inbox-send-parent', (event, conversationId: unknown, parentId: unknown, segments: unknown) => {
    requireChat(event);
    const conversation = inboxId(conversationId);
    const parent = inboxId(parentId);
    if (!Array.isArray(segments) || !segments.length || segments.length > 9) throw new Error('Invalid Secure Chat segments');
    let protectedCount = 0;
    let length = 0;
    const validated = segments.map((segment: unknown) => {
      if (!segment || typeof segment !== 'object' || Array.isArray(segment)) throw new Error('Invalid Secure Chat segment');
      if ('text' in segment && !('protectedText' in segment) && typeof segment.text === 'string' && segment.text.length) {
        length += segment.text.length;
        return { text: segment.text };
      }
      if ('protectedText' in segment && !('text' in segment) && typeof segment.protectedText === 'string' && segment.protectedText.length
        && 'expiresAt' in segment && typeof segment.expiresAt === 'string' && Number.isFinite(Date.parse(segment.expiresAt))) {
        protectedCount += 1;
        length += segment.protectedText.length;
        return { protectedText: segment.protectedText, expiresAt: segment.expiresAt };
      }
      throw new Error('Invalid Secure Chat segment');
    });
    if (protectedCount > 4 || length > 10000 || !length) throw new Error('Invalid Secure Chat segments');
    return session.sendInboxParent(conversation, parent, validated,
      (completed, total) => { if (!event.sender.isDestroyed()) event.sender.send('tray:inbox-parent-send-progress', { parentId: parent, completed, total }); });
  });
  handle('tray:inbox-reveal-unit', (event, conversationId: unknown, parentId: unknown, unitId: unknown) => {
    requireChat(event);
    return session.revealInboxUnit(inboxId(conversationId), inboxId(parentId), inboxId(unitId));
  });
  handle('tray:inbox-send-text', (event, conversationId: unknown, content: unknown, expiresAt: unknown) => {
    requireChat(event);
    if (typeof content !== 'string' || !content.trim() || content.length > 10000 || typeof expiresAt !== 'string' || !Number.isFinite(Date.parse(expiresAt))) throw new Error('Invalid Secure Chat message');
    return session.sendInboxText(inboxId(conversationId), content, expiresAt);
  });
  handle('tray:inbox-send-file', async (event, conversationId: unknown, expiresAt: unknown) => {
    requireChat(event);
    if (typeof expiresAt !== 'string' || !Number.isFinite(Date.parse(expiresAt))) throw new Error('Invalid Secure Chat expiry');
    const conversation = inboxId(conversationId);
    try {
      return await session.sendInboxFile(conversation, expiresAt,
        (completed, total, stage) => { if (!event.sender.isDestroyed()) event.sender.send('tray:inbox-transfer-progress', { completed, total, stage }); });
    } catch (error) {
      const failure = error && typeof error === 'object' ? error as { status?: unknown; code?: unknown; requestId?: unknown } : {};
      const status = typeof failure.status === 'number' && Number.isInteger(failure.status) && failure.status >= 100 && failure.status <= 599 ? failure.status : undefined;
      const known = ['operator_token_expired', 'operator_reauthentication_required', 'reauthentication_required',
        'inbox_identity_http_401', 'master_key_required', 'MasterKeyRequired', 'INBOX_UNAVAILABLE', 'inbox_file_too_large',
        'service_maintenance', 'elements_api_unavailable', 'invalid_contract_address', 'inbox_share_conflict', 'inbox_file_share_too_large', 'inbox_share_upload_failed'];
      const code = businessAvailabilityCode(status, typeof failure.code === 'string' ? failure.code : undefined) ?? (typeof failure.code === 'string' && known.includes(failure.code) ? failure.code : undefined);
      const requestId = typeof failure.requestId === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(failure.requestId) ? failure.requestId : undefined;
      console.error('Secure Chat file send failed', { status, code, requestId });
      const original = error instanceof Error ? error.message : '';
      const reason = known.find(value => code === value || original.includes(value)) ?? 'Secure Chat file send failed';
      const safeError = new Error(reason);
      if (error instanceof Error && error.name === 'AbortError') safeError.name = 'AbortError';
      if (status !== undefined) Object.assign(safeError, { status });
      if (code !== undefined) Object.assign(safeError, { code });
      if (requestId !== undefined) Object.assign(safeError, { requestId });
      throw safeError;
    }
  });
  handle('tray:inbox-open-text', (event, conversationId: unknown, messageId: unknown) => {
    requireChat(event);
    return session.openInboxText(inboxId(conversationId), inboxId(messageId));
  });
  handle('tray:inbox-open-file', (event, conversationId: unknown, messageId: unknown) => {
    requireChat(event);
    return session.openInboxFile(inboxId(conversationId), inboxId(messageId),
      (completed, total, stage) => { if (!event.sender.isDestroyed()) event.sender.send('tray:inbox-transfer-progress', { completed, total, stage }); });
  });
  handle('tray:inbox-protected-plans', (event) => { requireChat(event); return session.listInboxProtectedFilePlans(); });
  handle('tray:inbox-open-protected-file', (event, input: unknown) => {
    requireChat(event);
    if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('Invalid protected file request');
    const selected = input as Record<string, unknown>;
    const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    if (!['conversationId', 'messageId', 'planId', 'copyId', 'envelopeId'].every(key =>
      typeof selected[key] === 'string' && uuid.test(selected[key] as string)) ||
      (selected.openLimit !== null && (!Number.isSafeInteger(selected.openLimit) || (selected.openLimit as number) < 1 ||
        (selected.openLimit as number) > 4294967295))) throw new Error('Invalid protected file request');
    return session.openInboxProtectedFile(selected as { conversationId: string; messageId: string; planId: string;
      copyId: string; envelopeId: string; openLimit: number | null },
    (completed, total, stage) => { if (!event.sender.isDestroyed()) event.sender.send('tray:inbox-transfer-progress', { completed, total, stage }); });
  });
  handle('tray:inbox-open-file-for-plan', async (event, conversationId: unknown, messageId: unknown) => {
    requireChat(event);
    const conversation = inboxId(conversationId);
    const message = inboxId(messageId);
    const destroyed = () => session.cancelInboxTransfer();
    event.sender.once('destroyed', destroyed);
    try {
      return await session.openInboxFileForPlan(conversation, message,
        (file) => { if (event.sender.isDestroyed()) throw new Error('inbox_renderer_unavailable');
          event.sender.send('tray:inbox-file-for-plan', { conversationId: conversation, messageId: message,
            name: file.name, mimeType: file.mimeType, bytes: file.bytes }); },
        (completed, total, stage) => { if (!event.sender.isDestroyed()) event.sender.send('tray:inbox-transfer-progress', { completed, total, stage }); });
    } finally { event.sender.removeListener('destroyed', destroyed); }
  });
  handle('tray:inbox-accept-file-for-plan', (event, conversationId: unknown, messageId: unknown) => {
    requireChat(event);
    session.acceptInboxFileForPlan(inboxId(conversationId), inboxId(messageId));
  });
  handle('tray:inbox-cancel-transfer', (event) => { trusted(event); session.cancelInboxTransfer(); });
  handle('tray:inbox-retry-ack', (event, conversationId: unknown, messageId: unknown) => {
    requireChat(event);
    return session.retryInboxAck(inboxId(conversationId), inboxId(messageId));
  });
  handle('tray:inbox-hide-text', (event) => { trusted(event); session.hideInboxText(); });
}
