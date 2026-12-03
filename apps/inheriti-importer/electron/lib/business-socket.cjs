const { io } = require('socket.io-client');

const API_ORIGIN = process.env.INHERITI_API_ORIGIN || '';
const SOCKET_EVENTS = new Set(['tenant_changed', 'master_key_delivered']);
const UPDATES_CHANGED = 'importer_updates_changed';

let businessSocket = null;
let socketCapture = null;
const socketSubscriptions = new Map();
let updateSubscription = null;

function disconnectBusinessSocket() {
  if (businessSocket) businessSocket.disconnect();
  businessSocket = null;
  socketCapture = null;
  socketSubscriptions.clear();
  unsubscribeImporterUpdates(updateSubscription?.sender);
}

function ensureBusinessSocket(runtime) {
  if (businessSocket && runtime.isCurrent(socketCapture)) return businessSocket;
  if (businessSocket) disconnectBusinessSocket();
  if (!API_ORIGIN) throw new Error('INHERITI_API_ORIGIN is not configured');
  const capture = runtime.capture();
  if (!capture.subject) throw new Error('AUTH_SIGNED_OUT');
  socketCapture = capture;
  const socket = io(API_ORIGIN, {
    autoConnect: false,
    reconnection: true,
    path: '/socket.io',
    transports: ['polling', 'websocket'],
    auth: async (callback) => {
      try {
        const refreshed = await runtime.getAccessToken(capture);
        if (!refreshed || socket !== businessSocket || !runtime.isCurrent(capture)) {
          throw new Error('AUTH_CONTEXT_CHANGED');
        }
        callback({ token: refreshed });
      } catch {
        callback({});
      }
    },
  });
  businessSocket = socket;
  let reconnectAttempts = 0;
  let reconnectTimer;
  const retryServerDisconnect = () => {
    if (reconnectTimer || reconnectAttempts >= 3) return;
    const delay = 1000 * 2 ** reconnectAttempts;
    reconnectTimer = setTimeout(() => {
      reconnectTimer = undefined;
      if (socket === businessSocket && !socket.active && updateSubscription && runtime.isCurrent(capture)) {
        ++reconnectAttempts;
        socket.connect();
      }
    }, delay).unref();
  };
  // A forced server disconnect (including token expiry) disables Socket.IO's automatic reconnect.
  socket.on('disconnect', (reason) => {
    if (reason === 'io server disconnect' && updateSubscription) retryServerDisconnect();
  });
  socket.on('connect', () => {
    if (socket !== businessSocket) return;
    if (!runtime.isCurrent(capture)) { disconnectBusinessSocket(); return; }
    clearTimeout(reconnectTimer);
    reconnectTimer = undefined;
    reconnectAttempts = 0;
    for (const { eventName, handler, subscribe, payload } of socketSubscriptions.values()) {
      socket.off(eventName, handler);
      socket.on(eventName, handler);
      socket.emit(subscribe, payload);
    }
    joinImporterUpdates(socket);
  });
  socket.on(UPDATES_CHANGED, () => {
    if (socket === businessSocket) notifyImporterUpdates(updateSubscription);
  });
  socket.on('connect_error', (error) => {
    console.warn('[socket] connect_error:', error?.message || 'unknown error');
    if (!socket.active && updateSubscription) retryServerDisconnect();
  });
  socket.connect();
  return socket;
}

function notifyImporterUpdates(subscription) {
  if (subscription && updateSubscription === subscription && businessSocket?.connected &&
      subscription.runtime.isCurrent(subscription.capture) && !subscription.sender.isDestroyed()) {
    subscription.sender.send('update:changed');
  }
}

function joinImporterUpdates(socket) {
  const subscription = updateSubscription;
  if (!subscription || !subscription.runtime.isCurrent(subscription.capture)) return;
  subscription.socket = socket;
  socket.emit('subscribe_to_importer_updates', (joined) => {
    if (joined === true && socket === businessSocket) notifyImporterUpdates(subscription);
  });
}

async function subscribeImporterUpdates(runtime, sender) {
  if (sender.isDestroyed()) return;
  if (socketCapture && !runtime.isCurrent(socketCapture)) disconnectBusinessSocket();
  const capture = runtime.capture();
  if (!capture.subject) return;
  if (updateSubscription?.sender === sender && runtime.isCurrent(updateSubscription.capture)) return;

  unsubscribeImporterUpdates(updateSubscription?.sender);
  const stop = () => unsubscribeImporterUpdates(sender);
  const onNavigation = ({ isSameDocument, isMainFrame }) => {
    if (isMainFrame && !isSameDocument) stop();
  };
  const subscription = { sender, runtime, capture, stop, onNavigation, socket: null };
  updateSubscription = subscription;
  sender.once('destroyed', stop);
  sender.once('render-process-gone', stop);
  sender.on('did-start-navigation', onNavigation);

  try {
    const socket = ensureBusinessSocket(runtime);
    if (socket.connected && subscription.socket !== socket) joinImporterUpdates(socket);
    else if (!socket.active) socket.connect();
  } catch (error) {
    if (updateSubscription === subscription) stop();
    throw error;
  }
}

function unsubscribeImporterUpdates(sender) {
  const subscription = updateSubscription;
  if (!subscription || subscription.sender !== sender) return;
  updateSubscription = null;
  sender.removeListener('destroyed', subscription.stop);
  sender.removeListener('render-process-gone', subscription.stop);
  sender.removeListener('did-start-navigation', subscription.onNavigation);
  if (businessSocket?.connected && subscription.socket === businessSocket) {
    businessSocket.emit('unsubscribe_from_importer_updates');
  }
}

async function reconnectBusinessSocket(runtime) {
  if (socketCapture && !runtime.isCurrent(socketCapture)) disconnectBusinessSocket();
  if (businessSocket) businessSocket.disconnect();
  businessSocket = null;
  socketCapture = null;
  await ensureBusinessSocket(runtime);
}

function socketSubscriptionKey(event, payload) {
  return `${event}:${JSON.stringify(payload || {})}`;
}

async function subscribeBusinessSocket(runtime, sender, request) {
  const eventName = String(request?.event || '');
  const payload = request?.payload;
  if (!SOCKET_EVENTS.has(eventName) || !payload || typeof payload !== 'object') {
    throw new Error('Unsupported socket subscription');
  }
  const socket = await ensureBusinessSocket(runtime);
  if (socket !== businessSocket || !runtime.isCurrent(socketCapture)) throw new Error('AUTH_CONTEXT_CHANGED');
  const key = socketSubscriptionKey(eventName, payload);
  if (socketSubscriptions.has(key)) return;
  const capture = socketCapture;
  const handler = (data) => {
    if (runtime.isCurrent(capture)) sender.send('socket:event', { event: eventName, data });
  };
  const subscribe =
    eventName === 'tenant_changed' ? 'subscribe_to_tenant' : 'subscribe_to_master_key_session';
  socketSubscriptions.set(key, { eventName, payload, handler, subscribe });
  socket.on(eventName, handler);
  if (socket.connected) socket.emit(subscribe, payload);
}

function unsubscribeBusinessSocket(request) {
  const eventName = String(request?.event || '');
  const payload = request?.payload;
  const key = socketSubscriptionKey(eventName, payload);
  const subscription = socketSubscriptions.get(key);
  if (!subscription || !businessSocket) return;
  businessSocket.off(subscription.eventName, subscription.handler);
  if (eventName === 'tenant_changed') businessSocket.emit('unsubscribe_to_tenant', payload);
  if (eventName === 'master_key_delivered')
    businessSocket.emit('unsubscribe_from_master_key_session', payload);
  socketSubscriptions.delete(key);
}

module.exports = {
  subscribeImporterUpdates,
  unsubscribeImporterUpdates,
  subscribeBusinessSocket,
  unsubscribeBusinessSocket,
  reconnectBusinessSocket,
  disconnectBusinessSocket,
};
