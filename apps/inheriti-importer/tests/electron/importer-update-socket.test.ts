import { EventEmitter } from 'node:events';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';

const require = createRequire(import.meta.url);
const Module = require('node:module');
const originalLoad = Module._load;
const socketPath = resolve(process.cwd(), 'electron/lib/business-socket.cjs');
const ipcPath = resolve(process.cwd(), 'electron/ipc/updates.cjs');

function harness(isPackaged = true, deployment = 'dev') {
  vi.stubEnv('INHERITI_API_ORIGIN', 'https://business.example');
  vi.stubEnv('INHERITI_ENV', deployment);
  const handlers = new Map<string, (event: { sender: typeof sender }) => unknown>();
  const makeSocket = (_origin: string, options: { auth: (callback: (data: unknown) => void) => Promise<void> }) => {
    const events = new EventEmitter();
    const socket = Object.assign(events, {
      connected: false,
      active: false,
      emit: vi.fn(),
      connect: vi.fn(() => { socket.active = true; }),
      disconnect: () => { socket.connected = false; socket.active = false; },
      serverDisconnect: () => {
        socket.disconnect();
        EventEmitter.prototype.emit.call(events, 'disconnect', 'io server disconnect');
      },
      rejected: () => {
        socket.disconnect();
        EventEmitter.prototype.emit.call(events, 'connect_error', new Error('test authentication rejection'));
      },
      authenticate: options.auth,
      connectedAgain: () => { socket.connected = true; EventEmitter.prototype.emit.call(events, 'connect'); },
      changed: () => EventEmitter.prototype.emit.call(events, 'importer_updates_changed', { ignored: true }),
    });
    return socket;
  };
  const io = vi.fn(makeSocket);
  const sender = Object.assign(new EventEmitter(), { send: vi.fn(), isDestroyed: () => false });
  let generation = 0;
  const runtime = {
    capture: () => ({ subject: 'operator', generation }),
    isCurrent: (capture: { generation: number }) => capture.generation === generation,
    getAccessToken: vi.fn(async () => 'operator-token'),
  };
  Module._load = function (id: string, parent: unknown, isMain: boolean) {
    if (id === 'socket.io-client') return { io };
    if (id === 'electron') return { app: { isPackaged } };
    if (id === '../lib/updates.cjs') return {};
    if (id === '../lib/ipc-guard.cjs') return { handle: (channel: string, handler: never) => handlers.set(channel, handler) };
    return originalLoad.call(this, id, parent, isMain);
  };
  const { disconnectBusinessSocket, subscribeBusinessSocket, reconnectBusinessSocket } = require(socketPath);
  require(ipcPath).register(Promise.resolve(), runtime);
  return {
    io, runtime, sender, disconnectBusinessSocket, subscribeBusinessSocket, reconnectBusinessSocket,
    changeAccount: () => { ++generation; },
    subscribe: () => handlers.get('update:subscribe')!({ sender }),
    unsubscribe: () => handlers.get('update:unsubscribe')!({ sender }),
  };
}

afterEach(() => {
  Module._load = originalLoad;
  delete require.cache[socketPath];
  delete require.cache[ipcPath];
  vi.unstubAllEnvs();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

it('reuses the Business socket and requests a refresh after joining, changes, and reconnects', async () => {
  const h = harness();
  await h.subscribeBusinessSocket(h.runtime, h.sender, { event: 'tenant_changed', payload: {} });
  await h.subscribe();
  expect(h.io).toHaveBeenCalledTimes(1);
  const { value: socket } = h.io.mock.results[0]!;
  socket.connectedAgain();
  const [subscribe, acknowledge] = socket.emit.mock.lastCall!;
  expect(socket.emit.mock.lastCall).toHaveLength(2);
  expect(subscribe).toBe('subscribe_to_importer_updates');
  acknowledge(false);
  expect(h.sender.send).not.toHaveBeenCalled();
  acknowledge(true);
  socket.changed();
  socket.connectedAgain();
  socket.emit.mock.lastCall![1](true);
  expect(h.sender.send.mock.calls).toEqual([['update:changed'], ['update:changed'], ['update:changed']]);

  await h.reconnectBusinessSocket(h.runtime);
  const replacement = h.io.mock.results[1]!.value;
  replacement.connectedAgain();
  replacement.emit.mock.lastCall![1](true);
  expect(h.sender.send).toHaveBeenCalledTimes(4);
});

it('ignores stale acknowledgements and signals across unmount, navigation, and account change', async () => {
  const h = harness();
  await h.subscribe();
  const { value: socket } = h.io.mock.results[0]!;
  socket.connectedAgain();
  const acknowledge = socket.emit.mock.lastCall![1];
  h.unsubscribe();
  expect(socket.emit.mock.lastCall).toEqual(['unsubscribe_from_importer_updates']);
  acknowledge(true);
  socket.changed();
  expect(h.sender.send).not.toHaveBeenCalled();

  await h.subscribe();
  const nextAck = socket.emit.mock.lastCall![1];
  h.sender.emit('did-start-navigation', { isMainFrame: true, isSameDocument: true });
  nextAck(true);
  expect(h.sender.send).toHaveBeenCalledExactlyOnceWith('update:changed');
  h.sender.emit('did-start-navigation', { isMainFrame: true, isSameDocument: false });
  expect(socket.emit.mock.lastCall).toEqual(['unsubscribe_from_importer_updates']);
  await h.subscribe();
  const previousAccountAck = socket.emit.mock.lastCall![1];
  h.changeAccount();
  previousAccountAck(true);
  socket.changed();
  h.disconnectBusinessSocket();
  expect(h.sender.send).toHaveBeenCalledTimes(1);
  expect(h.sender.listenerCount('destroyed')).toBe(0);
});

it('opens the new account socket while the previous token request is still pending', async () => {
  const h = harness();
  let grantPreviousToken!: (value: string) => void;
  h.runtime.getAccessToken.mockImplementationOnce(() => new Promise((resolve) => { grantPreviousToken = resolve; }));
  await h.subscribe();
  const previousAccess = vi.fn();
  const previous = h.io.mock.results[0]!.value.authenticate(previousAccess);
  h.disconnectBusinessSocket();
  h.changeAccount();
  await h.subscribe();
  const { value: socket } = h.io.mock.results[1]!;
  socket.connectedAgain();
  grantPreviousToken('previous-token');
  await previous;
  expect(previousAccess).toHaveBeenCalledExactlyOnceWith({});
  expect(h.io).toHaveBeenCalledTimes(2);
  socket.emit.mock.lastCall![1](true);
  expect(h.sender.send).toHaveBeenCalledExactlyOnceWith('update:changed');
});

it('retries the first connection when fetching its authentication token fails temporarily', async () => {
  vi.useFakeTimers();
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  const h = harness();
  h.runtime.getAccessToken.mockRejectedValueOnce(new Error('refresh temporarily unavailable'));
  await h.subscribe();
  const { value: socket } = h.io.mock.results[0]!;
  const access = vi.fn();
  await socket.authenticate(access);
  expect(access).toHaveBeenCalledExactlyOnceWith({});
  socket.rejected();
  await vi.advanceTimersByTimeAsync(1000);
  expect(socket.connect).toHaveBeenCalledTimes(2);
  await socket.authenticate(access);
  expect(access).toHaveBeenLastCalledWith({ token: 'operator-token' });
  socket.connectedAgain();
  socket.emit.mock.lastCall![1](true);
  expect(h.sender.send).toHaveBeenCalledExactlyOnceWith('update:changed');
});

it('reconnects after server token expiry with fresh authentication and restores both subscriptions', async () => {
  vi.useFakeTimers();
  const h = harness();
  await h.subscribeBusinessSocket(h.runtime, h.sender, { event: 'tenant_changed', payload: {} });
  await h.subscribe();
  const { value: socket } = h.io.mock.results[0]!;
  socket.connectedAgain();
  socket.serverDisconnect();
  h.runtime.getAccessToken.mockResolvedValueOnce('refreshed-token');
  await vi.advanceTimersByTimeAsync(1000);
  expect(socket.connect).toHaveBeenCalledTimes(2);
  const access = vi.fn();
  await socket.authenticate(access);
  expect(access).toHaveBeenCalledExactlyOnceWith({ token: 'refreshed-token' });
  socket.connectedAgain();
  expect(socket.emit.mock.calls.at(-2)).toEqual(['subscribe_to_tenant', {}]);
  socket.emit.mock.lastCall![1](true);
  expect(h.sender.send).toHaveBeenCalledExactlyOnceWith('update:changed');

  socket.serverDisconnect();
  h.disconnectBusinessSocket();
  await vi.runAllTimersAsync();
  expect(socket.connect).toHaveBeenCalledTimes(2);
});

it('bounds reconnect attempts when the server continues to reject authentication', async () => {
  vi.useFakeTimers();
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  const h = harness();
  await h.subscribe();
  const { value: socket } = h.io.mock.results[0]!;
  socket.connectedAgain();
  socket.serverDisconnect();
  for (const delay of [1000, 2000, 4000]) {
    await vi.advanceTimersByTimeAsync(delay);
    socket.rejected();
  }
  await vi.runAllTimersAsync();
  expect(socket.connect).toHaveBeenCalledTimes(4);
});

it.each([[false, 'dev'], [true, 'local']] as const)(
  'avoids socket authentication with packaging %s and deployment %s',
  async (isPackaged, deployment) => {
    const h = harness(isPackaged, deployment);
    await h.subscribe();
    expect(h.runtime.getAccessToken).not.toHaveBeenCalled();
    expect(h.io).not.toHaveBeenCalled();
  },
);
