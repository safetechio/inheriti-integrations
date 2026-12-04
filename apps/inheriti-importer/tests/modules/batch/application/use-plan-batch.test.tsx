// @vitest-environment happy-dom
import { act, renderHook, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { usePlanBatch } from '@modules/batch/application/use-plan-batch';

describe('usePlanBatch', () => {
  it('stops all staging when destination preparation fails and retries it before staging a plan', async () => {
    const prepare = vi.fn()
      .mockRejectedValueOnce(new Error('Folder creation failed'))
      .mockResolvedValue(undefined);
    const create = vi.fn(async () => {});
    const configure = vi.fn(async () => {});
    const { result } = renderHook(() => usePlanBatch({ prepare, create, configure }));
    await act(async () => {
      await result.current.run([
        { planId: 'one', input: {} },
        { planId: 'two', input: {} },
      ]);
    });
    expect(prepare).toHaveBeenCalledTimes(1);
    expect(create).not.toHaveBeenCalled();
    expect(configure).not.toHaveBeenCalled();
    expect(result.current.result.failed).toHaveLength(2);

    await act(async () => {
      await result.current.retryCreate('one');
    });
    expect(prepare).toHaveBeenCalledTimes(2);
    expect(create).toHaveBeenCalledTimes(1);
    expect(configure).toHaveBeenCalledTimes(1);
    expect(result.current.result.complete.map(({ planId }) => planId)).toEqual(['one']);
  });

  it('drops a failed snapshot and its retry id when reset for a new import', async () => {
    const configure = vi
      .fn()
      .mockRejectedValueOnce(new Error('stage failed'))
      .mockResolvedValue(undefined);
    const { result } = renderHook(() => usePlanBatch({ create: async () => {}, configure }));
    await act(async () => {
      await result.current.run([{ planId: 'old', input: { secret: 'old' } }]);
    });
    expect(result.current.result.createdUnconfigured).toHaveLength(1);
    act(() => result.current.reset());
    expect(result.current.items).toEqual([]);
    await act(async () => {
      await result.current.retryConfigure('old');
    });
    expect(configure).toHaveBeenCalledTimes(1);
    await act(async () => {
      await result.current.run([{ planId: 'new', input: { secret: 'new' } }]);
    });
    expect(result.current.items.map((item) => item.planId)).toEqual(['new']);
  });

  it('does not restore a discarded snapshot after a delayed configure settles', async () => {
    let finish!: () => void;
    const configure = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          finish = resolve;
        }),
    );
    const { result } = renderHook(() => usePlanBatch({ create: async () => {}, configure }));
    act(() => {
      void result.current.run([{ planId: 'old', input: { secret: 'old' } }]);
    });
    await waitFor(() => expect(configure).toHaveBeenCalledTimes(1));
    act(() => result.current.reset());
    await act(async () => finish());
    expect(result.current.items).toEqual([]);
    expect(result.current.running).toBe(false);
  });
});
