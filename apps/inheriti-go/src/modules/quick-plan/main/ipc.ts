import { businessAvailabilityCode } from '@safetech/inheriti-elements-core';
import { ipcMain } from 'electron';
import type { TraySession } from '../../launcher/main/state.js';
import { trayMessages as messages } from '../../../messages.js';
import { parseQuickPlanInput } from './quick-plan-input.js';

export function registerQuickPlanIpc(session: TraySession, trusted: (event: Electron.IpcMainInvokeEvent) => void, publish: () => void, notify?: (body: string) => void): void {
  const handle = (channel: string, listener: Parameters<typeof ipcMain.handle>[1]) => ipcMain.handle(channel, async (...args) => {
    try { return await listener(...args); }
    catch (error) {
      const failure = error as { status?: number; code?: string } | undefined;
      const code = businessAvailabilityCode(failure?.status, failure?.code);
      if (code) throw new Error(code);
      throw error;
    }
  });
  handle('tray:create-quick-plan', async (event, input: unknown) => {
    trusted(event);
    await session.createQuickPlan(parseQuickPlanInput(input), publish);
    const state = session.state();
    if (state.creation?.status === 'ready') notify?.(messages.planProtectedNotification);
    return state;
  });
  handle('tray:abandon-creation', (event) => {
    trusted(event);
    session.abandonCreation();
    publish();
    return session.state();
  });
  handle('tray:cancel-key-request', (event) => {
    trusted(event);
    session.cancelKeyRequest();
    return session.state();
  });
  handle('tray:editable-plans', async (event) => {
    trusted(event);
    await session.loadEditablePlans(publish);
    return session.state();
  });
  handle('tray:add-plan-asset', async (event, planId: unknown, input: unknown) => {
    trusted(event);
    if (typeof planId !== 'string' || !planId || planId.length > 200) throw new Error('Invalid plan');
    const asset = parseQuickPlanInput({ title: 'Added asset', asset: input }).asset;
    await session.addPlanAsset(planId, asset, publish);
    const state = session.state();
    if (state.edit.status === 'updated') notify?.(messages.planUpdatedNotification);
    return state;
  });
  handle('tray:list-plan-assets', async (event, planId: unknown) => {
    trusted(event);
    if (typeof planId !== 'string' || !planId || planId.length > 200) throw new Error('Invalid plan');
    await session.listPlanAssets(planId, publish);
    return session.state();
  });
  handle('tray:get-plan-asset', async (event, planId: unknown, assetId: unknown) => {
    trusted(event);
    if (typeof planId !== 'string' || !planId || planId.length > 200 || typeof assetId !== 'string' || !assetId || assetId.length > 200) throw new Error(messages.invalidAsset);
    return session.getPlanAsset(planId, assetId);
  });
  handle('tray:replace-plan-asset', async (event, planId: unknown, assetId: unknown, input: unknown) => {
    trusted(event);
    if (typeof planId !== 'string' || !planId || planId.length > 200 || typeof assetId !== 'string' || !assetId || assetId.length > 200) throw new Error(messages.invalidAsset);
    const asset = parseQuickPlanInput({ title: 'Edited asset', asset: input }).asset;
    await session.replacePlanAsset(planId, assetId, asset, publish);
    const state = session.state();
    if (state.edit.status === 'updated') notify?.(messages.planUpdatedNotification);
    return state;
  });
  handle('tray:discard-plan-edit', async (event) => {
    trusted(event);
    await session.discardPlanEdit();
    publish();
    return session.state();
  });
  handle('tray:cancel-plan-edit', async (event) => {
    trusted(event);
    await session.cancelPlanEdit();
    publish();
    return session.state();
  });
  handle('tray:recover-plan-edit', async (event) => {
    trusted(event);
    await session.recoverPlanEdit(publish);
    const state = session.state();
    if (state.edit.status === 'updated') notify?.(messages.planUpdatedNotification);
    return state;
  });
}
