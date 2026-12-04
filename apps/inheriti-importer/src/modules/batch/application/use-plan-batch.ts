import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

export type PlanBatchStatus =
  | 'PENDING'
  | 'VALIDATING'
  | 'CREATING'
  | 'CREATED'
  | 'CONFIGURING'
  | 'COMPLETE'
  | 'FAILED_CREATE'
  | 'FAILED_CONFIGURE'
  | 'CANCELLED';

interface PlanBatchItem<T> {
  readonly planId: string;
  readonly input: T;
  status: PlanBatchStatus;
  error?: unknown;
}

interface PlanBatchCallbacks<T> {
  prepare?: (items: readonly PlanBatchItem<T>[], signal: AbortSignal) => Promise<void>;
  validate?: (item: PlanBatchItem<T>) => Promise<void> | void;
  create: (item: PlanBatchItem<T>) => Promise<void>;
  reconcileCreate?: (item: PlanBatchItem<T>) => Promise<boolean>;
  configure: (item: PlanBatchItem<T>, signal: AbortSignal) => Promise<void>;
  onItemChange?: () => void;
}

const terminal = new Set<PlanBatchStatus>([
  'COMPLETE',
  'FAILED_CREATE',
  'FAILED_CONFIGURE',
  'CANCELLED',
]);

function result<T>(items: readonly PlanBatchItem<T>[]) {
  return {
    complete: items.filter((item) => item.status === 'COMPLETE'),
    createdUnconfigured: items.filter(
      (item) => item.status === 'CREATED' || item.status === 'FAILED_CONFIGURE',
    ),
    failed: items.filter((item) => item.status === 'FAILED_CREATE'),
    cancelled: items.filter((item) => item.status === 'CANCELLED'),
  };
}

async function pool<T>(
  items: PlanBatchItem<T>[],
  concurrency: number,
  signal: AbortSignal,
  worker: (item: PlanBatchItem<T>) => Promise<void>,
) {
  const queue = [...items];
  const lane = async () => {
    for (;;) {
      if (signal.aborted) return;
      const item = queue.shift();
      if (!item) return;
      await worker(item);
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, concurrency) }, lane));
}

async function executeBatch<T>(
  items: PlanBatchItem<T>[],
  callbacks: PlanBatchCallbacks<T>,
  signal: AbortSignal,
) {
  const set = (item: PlanBatchItem<T>, status: PlanBatchStatus, error?: unknown) => {
    item.status = status;
    item.error = error;
    callbacks.onItemChange?.();
  };
  const cancelPending = () => {
    for (const item of items) {
      if (item.status === 'CONFIGURING') {
        set(item, 'CREATED');
        continue;
      }
      if (!terminal.has(item.status) && item.status !== 'CREATED') set(item, 'CANCELLED');
    }
  };
  if (signal.aborted) {
    cancelPending();
    return result(items);
  }
  if (callbacks.prepare) {
    const preparing = items.filter(({ status }) =>
      status === 'PENDING' || status === 'FAILED_CREATE' ||
      status === 'CREATED' || status === 'FAILED_CONFIGURE',
    );
    try {
      if (preparing.length) await callbacks.prepare(preparing, signal);
    } catch (error) {
      if (signal.aborted) cancelPending();
      else {
        for (const item of preparing) {
          const retryingConfiguration = item.status === 'CREATED' || item.status === 'FAILED_CONFIGURE';
          set(item, retryingConfiguration ? 'FAILED_CONFIGURE' : 'FAILED_CREATE', error);
        }
      }
      return result(items);
    }
  }
  await pool(
    items.filter((item) => item.status === 'PENDING' || item.status === 'FAILED_CREATE'),
    3,
    signal,
    async (item) => {
      if (signal.aborted) return set(item, 'CANCELLED');
      const retry = item.status === 'FAILED_CREATE';
      try {
        set(item, 'VALIDATING');
        await callbacks.validate?.(item);
        if (retry && callbacks.reconcileCreate && (await callbacks.reconcileCreate(item))) {
          set(item, 'CREATED');
          return;
        }
        set(item, 'CREATING');
        await callbacks.create(item);
        set(item, 'CREATED');
      } catch (error) {
        set(item, 'FAILED_CREATE', error);
      }
    },
  );
  if (signal.aborted) {
    cancelPending();
    return result(items);
  }
  await pool(
    items.filter((item) => item.status === 'CREATED' || item.status === 'FAILED_CONFIGURE'),
    1,
    signal,
    async (item) => {
      if (signal.aborted) return;
      try {
        set(item, 'CONFIGURING');
        await callbacks.configure(item, signal);
        set(item, signal.aborted ? 'CREATED' : 'COMPLETE');
      } catch (error) {
        set(
          item,
          signal.aborted ? 'CREATED' : 'FAILED_CONFIGURE',
          signal.aborted ? undefined : error,
        );
      }
    },
  );
  if (signal.aborted) cancelPending();
  return result(items);
}

export function usePlanBatch<T>(callbacks: Omit<PlanBatchCallbacks<T>, 'onItemChange'>) {
  const [items, setItems] = useState<PlanBatchItem<T>[]>([]);
  const [running, setRunning] = useState(false);
  const itemsRef = useRef<PlanBatchItem<T>[]>([]);
  const abortRef = useRef<AbortController | null>(null);
  const generationRef = useRef(0);
  useEffect(
    () => () => {
      abortRef.current?.abort();
      generationRef.current++;
      itemsRef.current = [];
    },
    [],
  );
  const commit = useCallback(() => setItems(itemsRef.current.map((item) => ({ ...item }))), []);
  const resolvedCallbacks = useMemo(
    () => ({ ...callbacks, onItemChange: commit }),
    [callbacks, commit],
  );
  const execute = useCallback(
    async (planIds?: ReadonlySet<string>) => {
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;
      const generation = generationRef.current;
      setRunning(true);
      try {
        await executeBatch(
          planIds ? itemsRef.current.filter((item) => planIds.has(item.planId)) : itemsRef.current,
          {
            ...resolvedCallbacks,
            onItemChange: () => {
              if (generation === generationRef.current) commit();
            },
          },
          controller.signal,
        );
        return generation === generationRef.current ? result(itemsRef.current) : result([]);
      } finally {
        if (generation === generationRef.current) {
          setRunning(false);
          commit();
        }
      }
    },
    [commit, resolvedCallbacks],
  );
  const run = useCallback(
    (entries: readonly { planId: string; input: T }[]) => {
      abortRef.current?.abort();
      generationRef.current++;
      itemsRef.current = entries.map((entry) => ({
        planId: entry.planId,
        input: entry.input,
        status: 'PENDING',
      }));
      commit();
      return execute();
    },
    [commit, execute],
  );
  const retry = useCallback(
    async (planId: string, statuses: PlanBatchStatus[]) => {
      const item = itemsRef.current.find((candidate) => candidate.planId === planId);
      if (item && statuses.includes(item.status)) await execute(new Set([planId]));
    },
    [execute],
  );
  return {
    items,
    result: useMemo(() => result(items), [items]),
    running,
    run,
    retryCreate: (planId: string) => retry(planId, ['FAILED_CREATE']),
    retryConfigure: (planId: string) => retry(planId, ['FAILED_CONFIGURE', 'CREATED']),
    cancel: () => abortRef.current?.abort(),
    reset: () => {
      abortRef.current?.abort();
      generationRef.current++;
      itemsRef.current = [];
      abortRef.current = null;
      setRunning(false);
      setItems([]);
    },
  };
}
