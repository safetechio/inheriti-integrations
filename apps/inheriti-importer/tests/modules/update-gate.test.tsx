import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { UpdateButton, UpdateGate } from '../../src/modules/_shared/ui/components/UpdateStatus';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

it('keeps importer content unmounted while update is required and after installation failure', async () => {
  const updates = {
    check: vi.fn(async () => ({ version: '0.1.1', update: { id: 'build-1', version: '0.1.2' } })),
    install: vi.fn(async () => {
      throw new Error('download failed');
    }),
    reopen: vi.fn(),
  };
  render(
    <UpdateGate updates={updates}>
      <button>Importer content</button>
    </UpdateGate>,
  );
  expect(screen.queryByRole('button', { name: 'Importer content' })).toBeNull();
  const install = await screen.findByRole('button', { name: 'Install and relaunch' });
  fireEvent.click(install);
  await screen.findByRole('button', { name: 'Retry update' });
  expect(screen.queryByRole('button', { name: 'Importer content' })).toBeNull();
  fireEvent.keyDown(document, { key: 'Escape' });
  expect(screen.queryByRole('button', { name: 'Importer content' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Retry update' }));
  await waitFor(() => expect(updates.install).toHaveBeenCalledTimes(2));
  expect(screen.queryByRole('button', { name: 'Importer content' })).toBeNull();
});

it('mounts importer content only after a successful no-update check', async () => {
  const updates = {
    check: vi.fn(async () => ({ version: '0.1.1', update: null })),
    install: vi.fn(),
    reopen: vi.fn(),
  };
  render(
    <UpdateGate updates={updates}>
      <button>Importer content</button>
    </UpdateGate>,
  );
  expect(await screen.findByRole('button', { name: 'Importer content' })).toBeTruthy();
});

it('ignores a stale check when the update bridge changes', async () => {
  let resolveOld!: (result: {
    version: string;
    update: { id: string; version: string } | null;
  }) => void;
  const oldUpdates = {
    check: vi.fn(
      () =>
        new Promise<{ version: string; update: { id: string; version: string } }>((resolve) => {
          resolveOld = resolve;
        }),
    ),
    install: vi.fn(),
    reopen: vi.fn(),
  };
  const currentUpdates = {
    check: vi.fn(async () => ({ version: '0.1.3', update: null })),
    install: vi.fn(),
    reopen: vi.fn(),
  };
  const { rerender } = render(
    <UpdateGate updates={oldUpdates}>
      <button>Importer content</button>
    </UpdateGate>,
  );
  await waitFor(() => expect(oldUpdates.check).toHaveBeenCalledTimes(1));
  expect(screen.queryByRole('button', { name: 'Importer content' })).toBeNull();

  rerender(
    <UpdateGate updates={currentUpdates}>
      <button>Importer content</button>
    </UpdateGate>,
  );
  expect(await screen.findByRole('button', { name: 'Importer content' })).toBeTruthy();

  resolveOld({ version: '0.1.1', update: { id: 'old-build', version: '0.1.2' } });
  await waitFor(() =>
    expect(screen.getByRole('button', { name: 'Importer content' })).toBeTruthy(),
  );
  expect(screen.queryByRole('button', { name: 'Install and relaunch' })).toBeNull();
  expect(currentUpdates.check).toHaveBeenCalledTimes(1);
});

it('reopens after installer handoff and retries a failed reopen without reinstalling', async () => {
  const updates = {
    check: vi.fn(async () => ({ version: '0.1.1', update: { id: 'build-1', version: '0.1.2' } })),
    install: vi.fn(async () => ({ installed: false, openedInstaller: true })),
    reopen: vi
      .fn()
      .mockRejectedValueOnce(new Error('relaunch failed'))
      .mockResolvedValueOnce({ relaunching: true }),
  };
  render(
    <UpdateGate updates={updates}>
      <button>Importer content</button>
    </UpdateGate>,
  );
  fireEvent.click(await screen.findByRole('button', { name: 'Install and relaunch' }));
  const reopen = await screen.findByRole('button', { name: 'Reopen Importer' });
  expect(screen.queryByRole('button', { name: 'Importer content' })).toBeNull();
  fireEvent.click(reopen);
  await screen.findByText(/Could not reopen Importer/);
  fireEvent.click(screen.getByRole('button', { name: 'Reopen Importer' }));
  await waitFor(() => expect(updates.reopen).toHaveBeenCalledTimes(2));
  expect(updates.install).toHaveBeenCalledTimes(1);
  expect(screen.queryByText(/Could not reopen Importer/)).toBeNull();
});

it('shows an update on focus without interrupting the workspace and waits for confirmation', async () => {
  vi.useFakeTimers();
  const update = { id: 'build-2', version: '0.1.2' };
  const updates = {
    check: vi.fn<NonNullable<Window['inheriti']>['updates']['check']>()
      .mockResolvedValueOnce({ version: '0.1.1', update: null })
      .mockResolvedValue({ version: '0.1.1', update }),
    install: vi.fn().mockRejectedValue(new Error('download failed')),
    reopen: vi.fn(),
  };
  await act(async () => {
    render(
      <UpdateGate updates={updates}>
        <UpdateButton />
        <input aria-label="Workspace" defaultValue="Draft import" />
      </UpdateGate>,
    );
  });
  const workspace = screen.getByRole('textbox', { name: 'Workspace' });
  expect(screen.queryByRole('button', { name: 'New update available' })).toBeNull();

  await act(async () => { await vi.advanceTimersByTimeAsync(120_000); });
  expect(updates.check).toHaveBeenCalledTimes(1);
  await act(async () => { fireEvent.focus(window); });
  const notice = screen.getByRole('button', { name: 'New update available' });
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(screen.getByRole('textbox', { name: 'Workspace' })).toBe(workspace);

  fireEvent.click(notice);
  expect(screen.getByRole('dialog', { name: 'Update available' })).toBeTruthy();
  expect(updates.install).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Keep working' }));
  expect(screen.queryByRole('dialog')).toBeNull();

  fireEvent.click(notice);
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Install and relaunch' })); });
  expect(updates.install).toHaveBeenCalledWith('build-2');
  expect(screen.getByRole('dialog', { name: 'Update failed' })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Keep working' }));
  expect(screen.getByRole('textbox', { name: 'Workspace' })).toBe(workspace);
});

it('refreshes on focus and leaves the workspace available if the catalog fails', async () => {
  vi.useFakeTimers();
  const updates = {
    check: vi.fn<NonNullable<Window['inheriti']>['updates']['check']>()
      .mockResolvedValueOnce({ version: '0.1.1', update: null })
      .mockResolvedValue({ version: '0.1.1', update: null, error: 'catalog unavailable' }),
    install: vi.fn(),
    reopen: vi.fn(),
  };
  await act(async () => {
    render(
      <UpdateGate updates={updates}>
        <UpdateButton />
        <button>Importer content</button>
      </UpdateGate>,
    );
  });
  fireEvent.focus(window);
  expect(updates.check).toHaveBeenCalledTimes(1);
  await act(async () => {
    await vi.advanceTimersByTimeAsync(30_000);
    fireEvent.focus(window);
  });
  expect(updates.check).toHaveBeenCalledTimes(2);
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(screen.getByRole('button', { name: 'Importer content' })).toBeTruthy();
});

it('refreshes on a catalog notification while the workspace stays mounted', async () => {
  let sendChange!: () => void;
  const unsubscribe = vi.fn();
  const updates = {
    check: vi.fn<NonNullable<Window['inheriti']>['updates']['check']>()
      .mockResolvedValueOnce({ version: '0.1.1', update: null })
      .mockResolvedValueOnce({ version: '0.1.1', update: null })
      .mockResolvedValueOnce({ version: '0.1.1', update: { id: 'build-2', version: '0.1.2' } }),
    install: vi.fn(),
    reopen: vi.fn(),
    onChanged: vi.fn((listener: () => void) => {
      sendChange = listener;
      return unsubscribe;
    }),
  };
  let unmount!: () => void;
  await act(async () => {
    ({ unmount } = render(
      <UpdateGate updates={updates}>
        <UpdateButton />
        <button>Importer content</button>
      </UpdateGate>,
    ));
  });
  const workspace = screen.getByRole('button', { name: 'Importer content' });
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Check for updates' })); });
  expect(screen.getByRole('button', { name: 'Up to date' })).toBeTruthy();
  await act(async () => { sendChange(); });
  expect(screen.queryByText('Up to date')).toBeNull();
  expect(screen.queryByRole('button', { name: 'Check for updates' })).toBeNull();
  const notice = screen.getByRole('button', { name: 'New update available' });
  expect(within(notice).getByTestId('font-awesome-6')).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Importer content' })).toBe(workspace);
  unmount();
  expect(unsubscribe).toHaveBeenCalledOnce();
});

it('rechecks after a catalog notification arrives during an in-flight check', async () => {
  vi.useFakeTimers();
  let sendChange!: () => void;
  let finishCheck!: () => void;
  const updates = {
    check: vi.fn<NonNullable<Window['inheriti']>['updates']['check']>()
      .mockResolvedValueOnce({ version: '0.1.1', update: null })
      .mockImplementationOnce(() => new Promise((resolve) => {
        finishCheck = () => resolve({ version: '0.1.1', update: null });
      }))
      .mockResolvedValueOnce({ version: '0.1.1', update: { id: 'build-2', version: '0.1.2' } }),
    install: vi.fn(),
    reopen: vi.fn(),
    onChanged: vi.fn((listener: () => void) => {
      sendChange = listener;
      return vi.fn();
    }),
  };
  await act(async () => {
    render(
      <UpdateGate updates={updates}>
        <UpdateButton />
      </UpdateGate>,
    );
  });
  fireEvent.click(screen.getByRole('button', { name: 'Check for updates' }));
  await act(async () => { await vi.advanceTimersByTimeAsync(179); });
  expect(screen.getByRole('button', { name: 'Check for updates' })).toBeTruthy();
  expect(screen.queryByRole('progressbar')).toBeNull();
  await act(async () => { await vi.advanceTimersByTimeAsync(1); });
  const checking = screen.getByRole('button', { name: 'Checking for updates…' });
  expect(checking.getAttribute('aria-disabled')).toBe('true');
  expect(within(checking).getByRole('progressbar')).toBeTruthy();
  expect(screen.queryByRole('status')).toBeNull();
  sendChange();
  expect(updates.check).toHaveBeenCalledTimes(2);
  await act(async () => { finishCheck(); });
  expect(updates.check).toHaveBeenCalledTimes(3);
  await act(async () => { await vi.advanceTimersByTimeAsync(299); });
  expect(screen.getByRole('button', { name: 'Checking for updates…' })).toBeTruthy();
  await act(async () => { await vi.advanceTimersByTimeAsync(1); });
  const notice = screen.getByRole('button', { name: 'New update available' });
  expect(within(notice).getByTestId('font-awesome-6')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Check for updates' })).toBeNull();
});

it.each([
  [{ version: '0.1.1', update: null }, 'Up to date'],
  [{ version: '0.1.1', update: null, error: 'unavailable' }, 'Could not check for updates. Try again.'],
  [{ version: '0.1.1', update: { id: 'build-2', version: '0.1.2' } }, 'New update available'],
])('reports the manual catalog result %j', async (result, message) => {
  const updates = {
    check: vi.fn<NonNullable<Window['inheriti']>['updates']['check']>()
      .mockResolvedValueOnce({ version: '0.1.1', update: null })
      .mockResolvedValueOnce(result),
    install: vi.fn(),
    reopen: vi.fn(),
  };
  render(<UpdateGate updates={updates}><UpdateButton /></UpdateGate>);
  fireEvent.click(await screen.findByRole('button', { name: 'Check for updates' }));
  expect(await screen.findByText(message)).toBeTruthy();
  expect(updates.check).toHaveBeenCalledTimes(2);
  expect(updates.install).not.toHaveBeenCalled();
  expect(screen.queryByRole('dialog')).toBeNull();
});

it('briefly confirms the local check without claiming the installed catalog is up to date', async () => {
  vi.useFakeTimers();
  const updates = {
    check: vi.fn(async () => ({ version: '0.1.1-local.0', update: null, supported: false })),
    install: vi.fn(),
    reopen: vi.fn(),
  };
  await act(async () => {
    render(<UpdateGate updates={updates}><UpdateButton /></UpdateGate>);
  });
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Check for updates' })); });
  expect(screen.getByRole('button', { name: 'Check complete' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Up to date' })).toBeNull();
  expect(screen.queryByRole('progressbar')).toBeNull();
  expect(screen.queryByRole('status')).toBeNull();

  await act(async () => { await vi.advanceTimersByTimeAsync(1800); });
  expect(screen.getByRole('button', { name: 'Check for updates' })).toBeTruthy();
  expect(updates.check).toHaveBeenCalledTimes(2);
});

it('briefly replaces the button label for a fast successful check without a spinner', async () => {
  vi.useFakeTimers();
  const updates = {
    check: vi.fn(async () => ({ version: '0.1.1', update: null })),
    install: vi.fn(),
    reopen: vi.fn(),
  };
  await act(async () => {
    render(<UpdateGate updates={updates}><UpdateButton /></UpdateGate>);
  });
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Check for updates' })); });
  expect(screen.getByRole('button', { name: 'Up to date' })).toBeTruthy();
  expect(screen.queryByRole('progressbar')).toBeNull();
  expect(screen.queryByRole('status')).toBeNull();

  await act(async () => { await vi.advanceTimersByTimeAsync(1800); });
  expect(screen.getByRole('button', { name: 'Check for updates' })).toBeTruthy();
  expect(updates.check).toHaveBeenCalledTimes(2);
});
