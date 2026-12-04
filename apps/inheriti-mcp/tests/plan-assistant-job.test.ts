import { expect, it, vi } from 'vitest';

const mock = vi.hoisted(() => ({
  createContext: vi.fn(), acquireKey: vi.fn(), createMany: vi.fn(), runBrowser: vi.fn(),
  nativeClose: vi.fn(), nativeSession: { open: vi.fn(), close: vi.fn(), complete: vi.fn() },
}));
vi.mock('@safetech/inheriti-elements-core/node-base', async importOriginal => ({
  ...await importOriginal<typeof import('@safetech/inheriti-elements-core/node-base')>(),
  HOST_FEATURE_FLAGS: { local: { planCreation: true, automation: false }, dev: { planCreation: false, automation: false }, stg: { planCreation: false, automation: false }, prod: { planCreation: false, automation: false } },
  createQuickPlanOperations: () => ({
    teams: async () => ({ teams: [] }), createContext: mock.createContext,
    acquireKey: mock.acquireKey, createMany: mock.createMany, abandon: vi.fn(),
  }),
  runLocalPlanBrowser: mock.runBrowser,
  createNativeWindowSession: (onClose: (reason: 'closed' | 'unavailable') => void) => {
    mock.nativeClose.mockImplementation(onClose);
    return mock.nativeSession;
  },
  LlamaPlanModel: class { stop() {} },
}));
vi.mock('../src/plan-assistant.js', () => ({ ensureLocalAssistant: async () => ({ executablePath: '/runtime', modelPath: '/model' }) }));


vi.mock('../src/feature-flags.js', () => ({ MCP_FEATURE_FLAGS: Object.fromEntries(
  ['local', 'dev', 'stg', 'prod'].map(deployment => [deployment, { planCreation: true, planReveal: true }]),
) }));
import { MetadataTools } from '../src/server.js';

it('reuses the plan context and master key source when browser creation is retried', async () => {
  const tools = Object.assign(new MetadataTools(), { config: { deployment: 'local' } }) as any;
  tools.config = { apiUrl: 'https://example.test', environment: 'TEST', deployment: 'local' };
  tools.selected = async () => ({ organizationId: 'org', core: { getAccessToken: async () => 'token' } });
  const input = { title: 'Plan', assets: [{ type: 'PLAIN-TEXT', meta: { name: 'Note' }, secret: { text: 'private' } }] };
  mock.createContext.mockResolvedValue({ planId: 'plan', storage: { activeDataStorageLayerCount: 1 } });
  mock.acquireKey.mockImplementation(async (_signal, onRelaySession) => { onRelaySession(); return 'key'; });
  mock.createMany.mockImplementationOnce(async (_input, onProgress) => { onProgress?.('encrypting'); throw new Error('distribution failed'); })
    .mockImplementationOnce(async (_input, onProgress) => { onProgress?.('verifying'); return { planId: 'plan', status: 'READY' }; });
  const phases: string[] = [];
  mock.runBrowser.mockImplementation(async ({ create }: { create: (value: typeof input, onProgress?: (phase: string) => void) => Promise<{ planId: string; status: 'READY' | 'PENDING' }> }) => {
    await expect(create(input, phase => phases.push(phase))).rejects.toThrow('distribution failed');
    return create(input, phase => phases.push(phase));
  });
  const hints = { title: 'Plan', description: 'Recovery', assetTypes: ['PLAIN-TEXT'] };
  const { jobId } = await tools.createPlanWithAssistant(hints);
  await vi.waitFor(async () => expect((await tools.planCreationStatus(jobId)).status).toBe('CREATED'));
  expect(mock.createContext).toHaveBeenCalledOnce();
  expect(mock.runBrowser.mock.calls[0]![0].hints).toEqual(hints);
  expect(mock.acquireKey).toHaveBeenCalledOnce();
  expect(mock.createMany).toHaveBeenCalledTimes(2);
  expect(mock.createMany.mock.calls[0]![0].context).toBe(mock.createMany.mock.calls[1]![0].context);
  expect(mock.createMany.mock.calls[0]![0].masterKeySource).toBe(mock.createMany.mock.calls[1]![0].masterKeySource);
  expect(phases).toEqual(['preparing-key', 'awaiting-key', 'securing', 'encrypting', 'securing', 'verifying']);
  expect(await tools.planCreationStatus(jobId)).toEqual({ jobId, status: 'CREATED', phase: 'COMPLETE', planId: 'plan' });
});

it('cancels plan creation when the native window closes', async () => {
  mock.runBrowser.mockReset().mockImplementation(({ signal }: { signal: AbortSignal }) => new Promise((_resolve, reject) => {
    signal.addEventListener('abort', () => reject(new Error('local_plan_canceled')), { once: true });
  }));
  mock.nativeSession.close.mockClear();
  const tools = Object.assign(new MetadataTools(), { config: { deployment: 'local' } }) as any;
  tools.config = { apiUrl: 'https://example.test', environment: 'TEST', deployment: 'local' };
  tools.selected = async () => ({ organizationId: 'org', core: { getAccessToken: async () => 'token' } });
  const { jobId } = await tools.createPlanWithAssistant();
  await vi.waitFor(() => expect(mock.runBrowser).toHaveBeenCalledOnce());
  mock.nativeClose('closed');
  await vi.waitFor(async () => expect((await tools.planCreationStatus(jobId)).status).toBe('CANCELED'));
  expect(mock.nativeSession.close).toHaveBeenCalledOnce();
});

it('waits for an in-flight create before reporting cancellation', async () => {
  mock.createContext.mockReset().mockResolvedValue({ planId: 'plan-2', storage: { activeDataStorageLayerCount: 1 } });
  mock.acquireKey.mockReset().mockResolvedValue('key');
  let finishCreate!: (value: { planId: string; status: 'READY' }) => void;
  mock.createMany.mockReset().mockImplementation(() => new Promise(resolve => { finishCreate = resolve; }));
  mock.runBrowser.mockReset().mockImplementation(({ create, signal }: { create: (value: unknown) => Promise<{ planId: string; status: 'READY' | 'PENDING' }>; signal: AbortSignal }) => new Promise((resolve, reject) => {
    void create({ title: 'Plan', assets: [{ type: 'PLAIN-TEXT', meta: { name: 'Note' }, secret: { text: 'private' } }] }).then(resolve, reject);
    signal.addEventListener('abort', () => reject(new Error('local_plan_canceled')), { once: true });
  }));
  const tools = Object.assign(new MetadataTools(), { config: { deployment: 'local' } }) as any;
  tools.config = { apiUrl: 'https://example.test', environment: 'TEST', deployment: 'local' };
  tools.selected = async () => ({ organizationId: 'org', core: { getAccessToken: async () => 'token' } });
  const { jobId } = await tools.createPlanWithAssistant();
  await vi.waitFor(() => expect(mock.createMany).toHaveBeenCalledOnce());
  const cancellation = tools.planCreationStatus(jobId, true);
  finishCreate({ planId: 'plan-2', status: 'READY' });
  expect(await cancellation).toEqual({ jobId, status: 'CREATED', phase: 'COMPLETE', planId: 'plan-2' });
});

it('reports temporary maintenance from asynchronous plan creation', async () => {
  mock.runBrowser.mockReset().mockRejectedValue(Object.assign(new Error('private diagnostic'), {
    status: 503, code: 'SERVICE_MAINTENANCE',
  }));
  const tools = Object.assign(new MetadataTools(), { config: { deployment: 'local' } }) as any;
  tools.config = { apiUrl: 'https://example.test', environment: 'TEST', deployment: 'local' };
  tools.selected = async () => ({ organizationId: 'org', core: { getAccessToken: async () => 'token' } });
  const { jobId } = await tools.createPlanWithAssistant();
  await vi.waitFor(async () => expect(await tools.planCreationStatus(jobId)).toMatchObject({
    jobId, status: 'FAILED', code: 'service_maintenance', message: expect.stringContaining('temporarily unavailable'),
  }));
  expect(mock.runBrowser).toHaveBeenCalledOnce();
});
