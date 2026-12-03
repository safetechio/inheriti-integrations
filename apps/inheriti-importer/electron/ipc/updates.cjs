const { app } = require('electron');
const { handle } = require('../lib/ipc-guard.cjs');
const { availableUpdate, installUpdate, reopenUpdate } = require('../lib/updates.cjs');
const { subscribeImporterUpdates, unsubscribeImporterUpdates } = require('../lib/business-socket.cjs');

function register(runtimeReady, runtime) {
  handle('update:subscribe', async (event) => {
    if (!app.isPackaged || (process.env.INHERITI_ENV || 'local') === 'local') return;
    await runtimeReady;
    return subscribeImporterUpdates(runtime, event.sender);
  });
  handle('update:unsubscribe', (event) => unsubscribeImporterUpdates(event.sender));
  handle('update:check', async () => {
    await runtimeReady;
    return availableUpdate(runtime);
  });
  handle('update:install', async (_event, id) => {
    await runtimeReady;
    return installUpdate(id, runtime);
  });
  handle('update:reopen', async () => {
    await runtimeReady;
    return reopenUpdate();
  });
}

module.exports = { register };
