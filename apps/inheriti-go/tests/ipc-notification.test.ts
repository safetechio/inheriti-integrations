import { expect, it, vi } from 'vitest';
import { shell } from 'electron';

const mock = vi.hoisted(() => ({ handlers: new Map<string, (...args: unknown[]) => Promise<unknown>>(), notify: vi.fn() }));

vi.mock('electron', () => ({
  app: { getVersion: () => '0.0.5' },
  ipcMain: { handle: (name: string, handler: (...args: unknown[]) => Promise<unknown>) => mock.handlers.set(name, handler) },
  shell: { openExternal: vi.fn() },
}));
vi.mock('../src/modules/quick-plan/main/quick-plan-input.js', () => ({ parseQuickPlanInput: (input: unknown) => input }));

import { registerTrayIpc } from '../src/modules/launcher/main/ipc.js';

it('shows the installed version only to the trusted Tray renderer', () => {
  const frame = {};
  const webContents = { mainFrame: frame };
  registerTrayIpc({} as never, () => ({ webContents }) as never, vi.fn());
  const version = mock.handlers.get('tray:version')!;
  expect(() => version({ sender: webContents, senderFrame: {} })).toThrow();
  expect(version({ sender: webContents, senderFrame: frame })).toBe('0.0.5');
});

it('retries a saved session only from the trusted Tray renderer', async () => {
  const frame = {};
  const webContents = { mainFrame: frame };
  let status = 'session-unavailable';
  const publish = vi.fn();
  const restore = vi.fn(async () => { status = 'signed-in'; });
  registerTrayIpc({ state: () => ({ status }), restore } as never, () => ({ webContents }) as never, publish);
  const retry = mock.handlers.get('tray:restore')!;

  expect(() => retry({ sender: webContents, senderFrame: {} })).toThrow();
  expect(restore).not.toHaveBeenCalled();
  expect(retry({ sender: webContents, senderFrame: frame })).toEqual({ status: 'signed-in' });
  await vi.waitFor(() => expect(publish).toHaveBeenCalledTimes(2));
  expect(restore).toHaveBeenCalledOnce();
  expect(retry({ sender: webContents, senderFrame: frame })).toEqual({ status: 'signed-in' });
  expect(restore).toHaveBeenCalledOnce();
});

it('publishes a neutral transition before completing a trusted account activation', async () => {
  const frame = {};
  const webContents = { mainFrame: frame };
  const event = { sender: webContents, senderFrame: frame };
  let status = 'signed-in';
  let finish!: () => void;
  const activation = new Promise<void>((resolve) => { finish = resolve; });
  const activateAccount = vi.fn(() => { status = 'restoring'; return activation; });
  const publish = vi.fn();
  const publishInbox = vi.fn();
  registerTrayIpc({ state: () => ({ status }), activateAccount } as never, () => ({ webContents }) as never,
    publish, undefined, undefined, publishInbox);
  const switchAccount = mock.handlers.get('tray:activate-account')!;
  await expect(switchAccount({ sender: webContents, senderFrame: {} }, 'subject-b')).rejects.toThrow('Untrusted renderer');
  await expect(switchAccount(event, '')).rejects.toThrow('invalid_account');
  expect(activateAccount).not.toHaveBeenCalled();
  const switching = switchAccount(event, 'subject-b');
  expect(activateAccount).toHaveBeenCalledWith('subject-b');
  expect(publish).toHaveBeenCalledTimes(1);
  expect(status).toBe('restoring');
  status = 'signed-in';
  finish();
  await expect(switching).resolves.toEqual({ status: 'signed-in' });
  expect(publish).toHaveBeenCalledTimes(2);
  expect(publishInbox).toHaveBeenCalledOnce();
});

it('cancels Add Account without signing out the current account', async () => {
  const frame = {};
  const webContents = { mainFrame: frame };
  const event = { sender: webContents, senderFrame: frame };
  let status = 'signed-in';
  let finish!: () => void;
  const pending = new Promise<void>((resolve) => { finish = resolve; });
  const signOut = vi.fn();
  const addAccount = vi.fn(() => { status = 'authorizing'; return pending; });
  const cancelAccountAuthorization = vi.fn(async () => { status = 'signed-in'; finish(); });
  registerTrayIpc({ state: () => ({ status, activeSubject: 'subject-a' }), addAccount, cancelAccountAuthorization, signOut } as never,
    () => ({ webContents }) as never, vi.fn());
  const add = mock.handlers.get('tray:add-account')!;
  const cancel = mock.handlers.get('tray:cancel-account-authorization')!;
  await expect(cancel({ sender: webContents, senderFrame: {} })).rejects.toThrow('Untrusted renderer');
  expect(cancelAccountAuthorization).not.toHaveBeenCalled();
  const adding = add(event);
  expect(status).toBe('authorizing');
  await expect(cancel(event)).resolves.toEqual({ status: 'signed-in', activeSubject: 'subject-a' });
  await expect(adding).resolves.toEqual({ status: 'signed-in', activeSubject: 'subject-a' });
  expect(signOut).not.toHaveBeenCalled();
});

it('signs out all accounts only from the trusted Tray renderer', async () => {
  const frame = {};
  const webContents = { mainFrame: frame };
  const signOutAll = vi.fn(async () => {});
  const publish = vi.fn();
  const publishInbox = vi.fn();
  registerTrayIpc({ state: () => ({ status: 'signed-out', accounts: [] }), signOutAll } as never,
    () => ({ webContents }) as never, publish, undefined, undefined, publishInbox);
  const all = mock.handlers.get('tray:sign-out-all')!;
  await expect(all({ sender: webContents, senderFrame: {} })).rejects.toThrow('Untrusted renderer');
  expect(signOutAll).not.toHaveBeenCalled();
  await expect(all({ sender: webContents, senderFrame: frame })).resolves.toEqual({ status: 'signed-out', accounts: [] });
  expect(signOutAll).toHaveBeenCalledOnce();
  expect(publish).toHaveBeenCalledOnce();
  expect(publishInbox).toHaveBeenCalledOnce();
});

it('notifies only after confirmed protection or update using generic text', async () => {
  const frame = {};
  const webContents = { mainFrame: frame };
  const event = { sender: webContents, senderFrame: frame };
  let creationStatus = 'error';
  let editStatus = 'recovery-required';
  const session = {
    state: () => ({ creation: { status: creationStatus }, edit: { status: editStatus } }),
    createQuickPlan: vi.fn(), addPlanAsset: vi.fn(), replacePlanAsset: vi.fn(), recoverPlanEdit: vi.fn(),
  };
  registerTrayIpc(session as never, () => ({ webContents }) as never, vi.fn(), undefined, mock.notify);
  const create = mock.handlers.get('tray:create-quick-plan')!;
  const add = mock.handlers.get('tray:add-plan-asset')!;
  const replace = mock.handlers.get('tray:replace-plan-asset')!;
  const recover = mock.handlers.get('tray:recover-plan-edit')!;
  await create(event, { title: 'Private', asset: { secret: 'do not notify' } });
  await add(event, 'plan-1', { secret: 'do not notify' });
  await replace(event, 'plan-1', 'asset-1', { secret: 'do not notify' });
  await recover(event);
  expect(mock.notify).not.toHaveBeenCalled();
  creationStatus = 'ready';
  editStatus = 'updated';
  await create(event, { title: 'Private', asset: { secret: 'do not notify' } });
  await add(event, 'plan-1', { secret: 'do not notify' });
  await replace(event, 'plan-1', 'asset-1', { secret: 'do not notify' });
  await recover(event);
  expect(mock.notify.mock.calls).toEqual([
    ['Plan protected'], ['Plan updated'], ['Plan updated'], ['Plan updated'],
  ]);
});

it('opens the completed backup plan in Business', async () => {
  const frame = {};
  const webContents = { mainFrame: frame };
  const event = { sender: webContents, senderFrame: frame };
  const session = { state: () => ({ creation: { status: 'ready', planId: 'plan-1' } }) };
  registerTrayIpc(session as never, () => ({ webContents }) as never, vi.fn(), 'https://business.example/');
  const open = mock.handlers.get('tray:open-app')!;
  await open(event, 'plan-1');
  expect(shell.openExternal).toHaveBeenCalledWith('https://business.example/organization/plans/backup/plan-1');
  expect(() => open(event, 'another-plan')).toThrow('Plan is no longer available.');
});

it('opens an updated backup plan in Business', async () => {
  const frame = {};
  const webContents = { mainFrame: frame };
  const event = { sender: webContents, senderFrame: frame };
  const session = { state: () => ({ edit: { status: 'updated', planId: 'edited-plan' } }) };
  registerTrayIpc(session as never, () => ({ webContents }) as never, vi.fn(), 'https://business.example/');
  await mock.handlers.get('tray:open-app')!(event, 'edited-plan');
  expect(shell.openExternal).toHaveBeenCalledWith('https://business.example/organization/plans/backup/edited-plan');
});

it('returns Inbox plaintext only through a trusted explicit open', async () => {
  const frame = {};
  const webContents = { mainFrame: frame };
  const event = { sender: webContents, senderFrame: frame };
  const openInboxText = vi.fn(async () => ({ text: 'secret', leaseId: 'lease', leaseExpiresAt: 'later' }));
  const assertInboxAccess = vi.fn().mockImplementationOnce(() => { throw new Error('Access required'); });
  registerTrayIpc({ assertInboxAccess, openInboxText } as never, () => ({ webContents }) as never, vi.fn());
  const open = mock.handlers.get('tray:inbox-open-text')!;
  await expect(open({ sender: webContents, senderFrame: {} }, 'conversation', 'message')).rejects.toThrow();
  expect(assertInboxAccess).not.toHaveBeenCalled();
  await expect(open(event, 'conversation', 'message')).rejects.toThrow('Access required');
  expect(openInboxText).not.toHaveBeenCalled();
  expect(await open(event, 'conversation', 'message')).toEqual({ text: 'secret', leaseId: 'lease', leaseExpiresAt: 'later' });
  expect(openInboxText).toHaveBeenCalledWith('conversation', 'message');
});

it('refreshes unread state only after a successful Inbox read', async () => {
  const frame = {};
  const webContents = { mainFrame: frame };
  const event = { sender: webContents, senderFrame: frame };
  const refreshBadge = vi.fn();
  const listNormalInboxMessages = vi.fn(async () => ({ items: [], unreadCount: 0 }));
  registerTrayIpc({ assertInboxAccess: vi.fn(), listNormalInboxMessages } as never, () => ({ webContents }) as never,
    vi.fn(), undefined, undefined, undefined, refreshBadge);
  const read = mock.handlers.get('tray:inbox-normal-messages')!;
  await expect(read({ sender: webContents, senderFrame: {} }, 'conversation')).rejects.toThrow();
  expect(refreshBadge).not.toHaveBeenCalled();
  await read(event, 'conversation');
  expect(refreshBadge).toHaveBeenCalledOnce();
  listNormalInboxMessages.mockRejectedValueOnce(new Error('read failed'));
  await expect(read(event, 'conversation')).rejects.toThrow('read failed');
  expect(refreshBadge).toHaveBeenCalledOnce();
});

it('passes a bounded Inbox member search to the selected session', async () => {
  const frame = {};
  const webContents = { mainFrame: frame };
  const event = { sender: webContents, senderFrame: frame };
  const listInboxParticipants = vi.fn(async () => ({ items: [] }));
  registerTrayIpc({ assertInboxAccess: vi.fn(), listInboxParticipants } as never, () => ({ webContents }) as never, vi.fn());
  const search = mock.handlers.get('tray:inbox-participants')!;
  await search(event, 'Ada');
  expect(listInboxParticipants).toHaveBeenCalledWith({ q: 'Ada' });
  await expect(search(event, 'x'.repeat(101))).rejects.toThrow('Invalid Secure Chat search');
});

it('creates an Inbox conversation with a bounded, unique member selection', async () => {
  const frame = {};
  const webContents = { mainFrame: frame };
  const event = { sender: webContents, senderFrame: frame };
  const createInboxConversation = vi.fn(async () => ({ id: 'conversation' }));
  registerTrayIpc({ assertInboxAccess: vi.fn(), createInboxConversation } as never, () => ({ webContents }) as never, vi.fn());
  const create = mock.handlers.get('tray:inbox-create-conversation')!;
  await expect(create({ sender: webContents, senderFrame: {} }, 'Test', ['a'])).rejects.toThrow();
  await expect(create(event, '', ['a'])).rejects.toThrow('Invalid Secure Chat title');
  await expect(create(event, 'Test', [])).rejects.toThrow('Invalid Secure Chat participants');
  await expect(create(event, 'Test', ['a', 'a'])).rejects.toThrow('Invalid Secure Chat participants');
  await expect(create(event, 'Test', Array.from({ length: 50 }, (_, index) => String(index)))).rejects.toThrow('Invalid Secure Chat participants');
  await expect(create(event, 'Test', ['a', ''])).rejects.toThrow('Invalid Secure Chat identifier');
  await expect(create(event, ' Test ', ['a', 'b'])).resolves.toEqual({ id: 'conversation' });
  expect(createInboxConversation).toHaveBeenCalledWith('Test', ['a', 'b']);
});

it('retries a pending Inbox ACK only for a trusted renderer', async () => {
  const frame = {};
  const webContents = { mainFrame: frame };
  const event = { sender: webContents, senderFrame: frame };
  const retryInboxAck = vi.fn(async () => ({ acknowledgement: 'PENDING' }));
  const hideInboxText = vi.fn();
  registerTrayIpc({ assertInboxAccess: vi.fn(), retryInboxAck, hideInboxText } as never, () => ({ webContents }) as never, vi.fn());
  const retry = mock.handlers.get('tray:inbox-retry-ack')!;
  await expect(retry({ sender: webContents, senderFrame: {} }, 'conversation', 'message')).rejects.toThrow();
  await expect(retry(event, 'conversation', 'message')).resolves.toEqual({ acknowledgement: 'PENDING' });
  expect(retryInboxAck).toHaveBeenCalledWith('conversation', 'message');
  await expect(retry(event, '', 'message')).rejects.toThrow('Invalid Secure Chat identifier');
  await mock.handlers.get('tray:inbox-hide-text')!(event);
  expect(hideInboxText).toHaveBeenCalledOnce();
});

it('clears only the selected conversation for a trusted renderer', async () => {
  const frame = {};
  const webContents = { mainFrame: frame };
  const event = { sender: webContents, senderFrame: frame };
  const clearInboxHistory = vi.fn(async () => ({ clearedThroughSequence: 7 }));
  registerTrayIpc({ assertInboxAccess: vi.fn(), clearInboxHistory } as never, () => ({ webContents }) as never, vi.fn());
  const clear = mock.handlers.get('tray:inbox-clear-history')!;
  await expect(clear({ sender: webContents, senderFrame: {} }, 'conversation')).rejects.toThrow();
  await expect(clear(event, '')).rejects.toThrow('Invalid Secure Chat identifier');
  await expect(clear(event, 'conversation')).resolves.toEqual({ clearedThroughSequence: 7 });
  expect(clearInboxHistory).toHaveBeenCalledWith('conversation');
});


it('requires the trusted renderer for explicit Secure Chat device replacement', async () => {
  const frame = {};
  const webContents = { mainFrame: frame };
  const requestInboxLink = vi.fn(async () => ({ organizationId: 'org', requestId: 'request', purpose: 'REPLACE' }));
  registerTrayIpc({ requestInboxLink } as never, () => ({ webContents }) as never, vi.fn(), 'https://business.test');
  const link = mock.handlers.get('tray:inbox-link')!;
  await expect(link({ sender: webContents, senderFrame: {} })).rejects.toThrow('Untrusted renderer');
  expect(requestInboxLink).not.toHaveBeenCalled();
  await link({ sender: webContents, senderFrame: frame });
  expect(shell.openExternal).toHaveBeenCalledWith('https://business.test/#goLink=request&organization=org&purpose=REPLACE');
});

it('validates ordered parent segments and unit reveal at the trusted IPC boundary', async () => {
  const frame = {};
  const webContents = { mainFrame: frame };
  const event = { sender: webContents, senderFrame: frame };
  const sendInboxParent = vi.fn();
  const revealInboxUnit = vi.fn();
  registerTrayIpc({ assertInboxAccess: vi.fn(), sendInboxParent, revealInboxUnit } as never, () => ({ webContents }) as never, vi.fn());
  const send = mock.handlers.get('tray:inbox-send-parent')!;
  const reveal = mock.handlers.get('tray:inbox-reveal-unit')!;
  const segments = [{ text: 'Hello ' }, { protectedText: 'secret', expiresAt: '2030-01-01T00:00:00.000Z' }];
  await expect(send({ sender: webContents, senderFrame: {} }, 'conversation', 'parent', segments)).rejects.toThrow('Untrusted renderer');
  await expect(send(event, 'conversation', 'parent', [{ text: 'plain', protectedText: 'secret', expiresAt: '2030-01-01T00:00:00.000Z' }])).rejects.toThrow('Invalid Secure Chat segment');
  await expect(send(event, 'conversation', 'parent', Array(5).fill(segments[1]))).rejects.toThrow('Invalid Secure Chat segments');
  await send(event, 'conversation', 'parent', segments);
  expect(sendInboxParent).toHaveBeenCalledWith('conversation', 'parent', segments, expect.any(Function));
  await expect(reveal({ sender: webContents, senderFrame: {} }, 'conversation', 'parent', 'unit')).rejects.toThrow('Untrusted renderer');
  await reveal(event, 'conversation', 'parent', 'unit');
  expect(revealInboxUnit).toHaveBeenCalledWith('conversation', 'parent', 'unit');
});
