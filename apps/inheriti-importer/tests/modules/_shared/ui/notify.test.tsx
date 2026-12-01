import { act, cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { Snackbar } from '@modules/_shared/ui/components/Base/Snackbar';
import { useNotify } from '@modules/_shared/ui/hooks/use-notify';

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const advance = (milliseconds: number) => act(() => vi.advanceTimersByTime(milliseconds));

it('replaces the current notification and starts a fresh timeout', () => {
  const { result, unmount } = renderHook(useNotify);
  act(() => result.current.notify({ message: 'First' }));
  advance(2500);
  act(() =>
    result.current.notify({ message: 'Second', action: { label: 'Undo', onPress: vi.fn() } }),
  );
  advance(7999);
  expect(result.current.notification?.message).toBe('Second');
  advance(1);
  expect(result.current.notification).toBeNull();

  act(() => result.current.notify({ message: 'Third' }));
  unmount();
  expect(vi.getTimerCount()).toBe(0);
});

it('pauses for overlapping hover and keyboard focus and resumes with the time left', () => {
  function Example() {
    const { notification, notify, dismiss, pause, resume } = useNotify();
    return (
      <>
        <button onClick={() => notify({ message: 'Changes saved' })}>Save</button>
        <Snackbar
          notification={notification}
          onDismiss={dismiss}
          onPause={pause}
          onResume={resume}
        />
      </>
    );
  }

  render(<Example />);
  const save = screen.getByRole('button', { name: 'Save' });
  save.focus();
  fireEvent.click(save);
  expect(document.activeElement).toBe(save);
  expect(screen.getByRole('status').textContent).toBe('Changes saved');
  advance(2000);

  const close = screen.getByRole('button', { name: 'Dismiss notification' });
  fireEvent.mouseEnter(close);
  advance(8000);
  expect(screen.getByRole('status').textContent).toBe('Changes saved');

  act(() => close.focus());
  fireEvent.mouseLeave(close);
  advance(8000);
  expect(screen.getByRole('status').textContent).toBe('Changes saved');

  act(() => save.focus());
  advance(999);
  expect(screen.getByRole('status').textContent).toBe('Changes saved');
  advance(1);
  expect(screen.getByRole('status').textContent).toBe('');
});

it('runs the action once and preserves a notification it opens', () => {
  const onUndo = vi.fn();
  function Example() {
    const { notification, notify, dismiss, pause, resume } = useNotify();
    return (
      <>
        <button
          onClick={() =>
            notify({
              message: 'Changes saved',
              action: {
                label: 'Undo',
                onPress: () => {
                  onUndo();
                  notify({ message: 'Changes undone' });
                },
              },
            })
          }
        >
          Save
        </button>
        <Snackbar
          notification={notification}
          onDismiss={dismiss}
          onPause={pause}
          onResume={resume}
        />
      </>
    );
  }

  render(<Example />);
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
  expect(onUndo).toHaveBeenCalledTimes(1);
  expect(screen.getByRole('status').textContent).toBe('Changes undone');

  fireEvent.click(screen.getByRole('button', { name: 'Dismiss notification' }));
  expect(screen.getByRole('status').textContent).toBe('');
  expect(vi.getTimerCount()).toBe(0);
});

it('keeps Undo available with its original timeout after opening the secondary action', () => {
  const onView = vi.fn();
  const onUndo = vi.fn();
  function Example() {
    const { notification, notify, dismiss, pause, resume } = useNotify();
    return (
      <>
        <button
          onClick={() =>
            notify({
              message: 'Asset created',
              action: { label: 'Undo', onPress: onUndo },
              secondaryAction: { label: 'View asset', onPress: onView },
            })
          }
        >
          Save
        </button>
        <Snackbar
          notification={notification}
          onDismiss={dismiss}
          onPause={pause}
          onResume={resume}
        />
      </>
    );
  }

  render(<Example />);
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  advance(7000);
  fireEvent.click(screen.getByRole('button', { name: 'View asset' }));
  expect(onView).toHaveBeenCalledOnce();
  expect(onUndo).not.toHaveBeenCalled();
  expect(screen.getByRole('status').textContent).toBe('Asset created');
  advance(999);
  expect(screen.getByRole('button', { name: 'Undo' })).toBeTruthy();
  advance(1);
  expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull();
});
