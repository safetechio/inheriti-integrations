import { afterEach, expect, it, vi } from 'vitest';
import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';

const require = createRequire(import.meta.url);
const Module = require('node:module');
const originalLoad = Module._load;
const updatesPath = path.resolve(process.cwd(), 'electron/lib/updates.cjs');
const originalAppImage = process.env.APPIMAGE;
const originalEnvironment = process.env.INHERITI_ENV;
const originalPlatform = process.platform;

type Runtime = {
  capture: () => { subject: string; generation: number };
  getAccessToken: (capture: { subject: string; generation: number }) => Promise<string>;
  isCurrent: (capture: { subject: string; generation: number }) => boolean;
  environment: string;
};

function runtime(): Runtime {
  return {
    capture: () => ({ subject: 'operator-1', generation: 1 }),
    getAccessToken: async () => 'operator-token',
    isCurrent: () => true,
    environment: 'TEST',
  };
}

function loadUpdates(isPackaged: boolean) {
  const app = { isPackaged, getVersion: () => '0.1.1', quit: vi.fn(), relaunch: vi.fn() };
  const shell = { openPath: vi.fn(async () => ''), showItemInFolder: vi.fn() };
  const bearerApiFetch = vi.fn();
  const launcher = Object.assign(new EventEmitter(), { unref: vi.fn() });
  const spawn = vi.fn((_command: string, _args: string[], _options: import('node:child_process').SpawnOptions) => {
    queueMicrotask(() => launcher.emit('spawn'));
    return launcher;
  });
  Module._load = function (id: string, parent: unknown, isMain: boolean) {
    if (id === 'electron') return { app, shell };
    if (id === 'node:child_process') return { spawn };
    if (id === './api-transport.cjs' || id.endsWith('/electron/lib/api-transport.cjs'))
      return { bearerApiFetch };
    return originalLoad.call(this, id, parent, isMain);
  };
  delete require.cache[updatesPath];
  const updates = require(updatesPath);
  Module._load = originalLoad;
  return { app, shell, bearerApiFetch, launcher, spawn, updates };
}

afterEach(() => {
  Module._load = originalLoad;
  delete require.cache[updatesPath];
  if (originalAppImage === undefined) delete process.env.APPIMAGE;
  else process.env.APPIMAGE = originalAppImage;
  if (originalEnvironment === undefined) delete process.env.INHERITI_ENV;
  else process.env.INHERITI_ENV = originalEnvironment;
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  Object.defineProperty(process, 'platform', { value: originalPlatform });
});

it('reports update checking as unsupported in the unpackaged app', async () => {
  const { updates, bearerApiFetch } = loadUpdates(false);
  await expect(updates.availableUpdate(runtime())).resolves.toMatchObject({ update: null, supported: false });
  expect(bearerApiFetch).not.toHaveBeenCalled();
});

it('allows reopening only after a packaged, verified macOS installer handoff', async () => {
  Object.defineProperty(process, 'platform', { value: 'darwin', configurable: true });
  process.env.INHERITI_ENV = 'dev';
  const unpackaged = loadUpdates(false);
  expect(() => unpackaged.updates.reopenUpdate()).toThrow('verified installer');
  const harness = loadUpdates(true);
  expect(() => harness.updates.reopenUpdate()).toThrow('verified installer');
  const payload = 'verified-dmg';
  const item = {
    id: 'build-mac',
    integration: 'importer',
    platform: `darwin-${process.arch}`,
    version: '0.1.2-dev.0',
    fileName: 'Importer.dmg',
    size: payload.length,
    checksum: createHash('sha256').update(payload).digest('hex'),
  };
  harness.bearerApiFetch
    .mockResolvedValueOnce({ status: 200, body: { result: { items: [item] } } })
    .mockResolvedValueOnce({
      status: 201,
      body: { ok: true, result: { url: 'https://storage.inheriti.test/update' } },
    });
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => {
      const response = new Response(payload);
      Object.defineProperty(response, 'url', { value: 'https://storage.inheriti.test/update' });
      return response;
    }),
  );
  expect(await harness.updates.installUpdate(item.id, runtime())).toEqual({
    installed: false,
    openedInstaller: true,
  });
  expect(harness.shell.openPath).toHaveBeenCalledOnce();
  expect(harness.updates.reopenUpdate()).toEqual({ relaunching: true });
  expect(harness.app.relaunch).toHaveBeenCalledWith({ execPath: process.execPath, args: [] });
  expect(harness.app.quit).toHaveBeenCalledOnce();
});

it('rejects a corrupt catalog download before opening or replacing it', async () => {
  process.env.INHERITI_ENV = 'dev';
  process.env.APPIMAGE = '';
  const harness = loadUpdates(true);
  const platform = `${process.platform}-${process.arch}`;
  harness.bearerApiFetch
    .mockResolvedValueOnce({
      status: 200,
      body: {
        result: {
          items: [
            {
              id: 'build-1',
              integration: 'importer',
              platform,
              version: '0.1.2-dev.0',
              fileName: 'Inheriti-Importer-dev-0.1.2-dev.0-linux-x64.AppImage',
              size: 7,
              checksum: 'a'.repeat(64),
            },
          ],
        },
      },
    })
    .mockResolvedValueOnce({
      status: 201,
      body: { ok: true, result: { url: 'https://storage.inheriti.test/update' } },
    });
  const response = new Response('corrupt');
  Object.defineProperty(response, 'url', { value: 'https://storage.inheriti.test/update' });
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => response),
  );

  await expect(harness.updates.installUpdate('build-1', runtime())).rejects.toThrow(
    'checksum mismatch',
  );
  expect(
    harness.bearerApiFetch.mock.calls.map(([request]: [{ path: string }]) => request.path),
  ).toEqual([
    '/integrations/v1/internal-builds',
    '/integrations/v1/internal-builds/build-1/download',
  ]);
  expect(harness.bearerApiFetch.mock.calls[0][0]).toMatchObject({
    token: 'operator-token',
    environment: 'TEST',
    method: 'GET',
  });
  expect(harness.shell.openPath).not.toHaveBeenCalled();
});

it('replaces a writable AppImage and retains the previous executable', async () => {
  const harness = loadUpdates(false);
  const directory = await mkdtemp(path.join(os.tmpdir(), 'importer-update-test-'));
  try {
    process.env.APPIMAGE = path.join(directory, 'Importer.AppImage');
    const downloaded = path.join(directory, 'downloaded.AppImage');
    await writeFile(process.env.APPIMAGE, 'previous');
    await writeFile(downloaded, 'verified-update');

    expect(await harness.updates.replaceAppImage(downloaded)).toBe(true);
    expect(await readFile(process.env.APPIMAGE, 'utf8')).toBe('verified-update');
    const staging = (await readdir(directory)).find((name) => name.startsWith('.inheriti-update-'));
    expect(staging).toBeDefined();
    expect(await readFile(path.join(directory, staging!, 'previous.AppImage'), 'utf8')).toBe(
      'previous',
    );
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

it('starts the verified Windows installer with explicit post-update relaunch before quitting', async () => {
  const harness = loadUpdates(false);
  const installer = Object.assign(new EventEmitter(), { unref: vi.fn() });
  const start = vi.fn(() => {
    queueMicrotask(() => installer.emit('spawn'));
    return installer;
  });

  await harness.updates.runWindowsInstaller('C:\\Verified Update\\Importer.exe', start);

  expect(start).toHaveBeenCalledWith(
    'C:\\Verified Update\\Importer.exe',
    ['/S', '--force-run', '--updated'],
    {
      detached: true,
      stdio: 'ignore',
      windowsHide: true,
    },
  );
  expect(installer.unref).toHaveBeenCalledOnce();
  expect(harness.app.quit).toHaveBeenCalledOnce();
});

it('relaunches the verified replacement AppImage without the old mount environment', async () => {
  if (process.platform !== 'linux') return;
  process.env.INHERITI_ENV = 'dev';
  const harness = loadUpdates(true);
  const directory = await mkdtemp(path.join(os.tmpdir(), 'importer-update-install-'));
  const current = path.join(directory, 'Importer.AppImage');
  const payload = 'verified-update';
  const item = {
    id: 'build-1',
    integration: 'importer',
    platform: `${process.platform}-${process.arch}`,
    version: '0.1.2-dev.0',
    fileName: 'Importer.AppImage',
    size: payload.length,
    checksum: createHash('sha256').update(payload).digest('hex'),
  };
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => {
      const response = new Response(payload);
      Object.defineProperty(response, 'url', { value: 'https://storage.inheriti.test/update' });
      return response;
    }),
  );
  const catalog = { status: 200, body: { result: { items: [item] } } };
  const link = {
    status: 201,
    body: { ok: true, result: { url: 'https://storage.inheriti.test/update' } },
  };
  try {
    await writeFile(current, 'previous');
    process.env.APPIMAGE = current;
    vi.stubEnv('APPDIR', '/tmp/.mount_previous');
    vi.stubEnv('LD_LIBRARY_PATH', '/tmp/.mount_previous/usr/lib');
    harness.bearerApiFetch.mockResolvedValueOnce(catalog).mockResolvedValueOnce(link);
    await expect(harness.updates.installUpdate(item.id, runtime())).resolves.toMatchObject({
      installed: true,
      relaunching: true,
    });
    expect(await readFile(current, 'utf8')).toBe(payload);
    const [[command, args, options]] = harness.spawn.mock.calls;
    expect(command).toBe('/bin/sh');
    expect(args[1]).toContain('kill -0 "$1"');
    expect(args.slice(3)).toEqual([String(process.pid), current, ...process.argv.slice(1)]);
    expect(options.cwd).toBe(directory);
    expect(options.detached).toBe(true);
    for (const key of ['APPDIR', 'APPIMAGE', 'LD_LIBRARY_PATH']) {
      expect(Object.hasOwn(options.env!, key)).toBe(false);
    }
    expect(process.env.APPDIR).toBe('/tmp/.mount_previous');
    expect(harness.launcher.unref).toHaveBeenCalledOnce();
    expect(harness.app.relaunch).not.toHaveBeenCalled();
    expect(harness.app.quit).toHaveBeenCalledOnce();

    process.env.APPIMAGE = path.join(directory, 'missing.AppImage');
    harness.bearerApiFetch.mockResolvedValueOnce(catalog).mockResolvedValueOnce(link);
    await expect(harness.updates.installUpdate(item.id, runtime())).rejects.toThrow(
      'writable AppImage',
    );
    expect(harness.spawn).toHaveBeenCalledOnce();
    expect(harness.app.quit).toHaveBeenCalledOnce();
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
