import type { OrganizationAccess } from './organization-access.js';
import { createMasterKeyResolver, createNodeQuickPlanCreator, HttpElementsApiPort, HttpQuickPlanPort } from '@safetech/inheriti-client-sdk/node-base';
import { DataAssetDefinitionService } from '@safetech/inheriti-core-sdk/node';
import type { QuickPlanCreateContext, QuickPlanInput } from '@safetech/inheriti-client-sdk/node-base';

export const quickPlanAssetCatalog = (new DataAssetDefinitionService().getCoreDefinitions() as { id: string; category: string; iconName: string; fields: string[] }[])
  .map(({ id, category, iconName, fields }) => ({ id, category, iconName, fields }));

export function createQuickPlanOperations(options: {
  apiUrl: string;
  organizationAccess?: OrganizationAccess;
  environment: 'TEST' | 'LIVE';
  organizationId: string;
  getBearerToken: () => Promise<string | undefined>;
  acquireKey?: (signal: AbortSignal, onRelaySession: () => void) => Promise<string>;
  fetchImpl?: typeof fetch;
}) {
  const transport = options.fetchImpl ?? globalThis.fetch.bind(globalThis);
  const bearer = async () => (await options.getBearerToken()) ?? null;
  const port = new HttpQuickPlanPort(options.apiUrl, options.environment, bearer, transport);
  const access = options.organizationAccess;
  if (access && (!options.organizationId || access.organizationId !== options.organizationId)) throw new Error('invalid_organization_access');
  const keyResolver = access ? undefined : createMasterKeyResolver({
    api: new HttpElementsApiPort(options.apiUrl, options.environment, bearer, transport, { organizationId: options.organizationId }),
    organizationId: options.organizationId,
  });
  const creator = createNodeQuickPlanCreator({
    apiUrl: options.apiUrl,
    environment: options.environment,
    getBearerToken: bearer,
    transport,
  });
  const checked = new WeakMap<NonNullable<QuickPlanInput['masterKeySource']>, NonNullable<QuickPlanInput['masterKeySource']>>();
  async function source(original: NonNullable<QuickPlanInput['masterKeySource']>) {
    if (!access) return original;
    // Reject a retired device before creating a draft, including retries with an existing checkpoint.
    await access.verifyLocal(await original.resolve());
    // Retries must retain the same source identity for SDK reconciliation.
    const existing = checked.get(original);
    if (existing) return existing;
    const guarded = { resolve: async () => {
      const key = await original.resolve();
      await access.verifyLocal(key);
      return key;
    } };
    checked.set(original, guarded);
    return guarded;
  }
  return {
    createContext: () => port.createContext(options.organizationId),
    teams: () => port.teams(options.organizationId),
    async acquireKey(signal: AbortSignal, onRelaySession: () => void) {
      const ref = { system: 'INHERITI_BUSINESS' as const, contextId: options.organizationId };
      if (!access) return options.acquireKey ? options.acquireKey(signal, onRelaySession) :
        keyResolver!.resolve(ref, signal, onRelaySession);
      if (!access.resolveCreation) throw new Error('confirmed_relay_unavailable');
      const key = await access.resolveCreation(ref, signal, onRelaySession);
      signal.throwIfAborted();
      if (key) await access.verifyLocal(key);
      signal.throwIfAborted();
      return key;
    },
    create: async (input: { context: QuickPlanCreateContext; title: string; asset: QuickPlanInput['asset']; teamId?: string; masterKeySource: NonNullable<QuickPlanInput['masterKeySource']> }, onProgress?: Parameters<typeof creator.createQuickPlan>[1]) => creator.createQuickPlan({
      organizationId: options.organizationId,
      planId: input.context.planId,
      title: input.title,
      asset: input.asset,
      totalShares: input.context.storage.activeDataStorageLayerCount,
      masterKeySource: await source(input.masterKeySource),
      ...(input.teamId ? { audience: { teamId: input.teamId } } : {}),
    }, onProgress),
    createMany: async (input: { context: QuickPlanCreateContext; title: string; description?: string; assets: [QuickPlanInput['asset'], ...QuickPlanInput['asset'][]]; teamId?: string; masterKeySource: NonNullable<QuickPlanInput['masterKeySource']> }, onProgress?: Parameters<typeof creator.createQuickPlan>[1]) => creator.createPlan({
      organizationId: options.organizationId,
      planId: input.context.planId,
      title: input.title,
      ...(input.description ? { description: input.description } : {}),
      assets: input.assets,
      totalShares: input.context.storage.activeDataStorageLayerCount,
      masterKeySource: await source(input.masterKeySource),
      ...(input.teamId ? { audience: { teamId: input.teamId } } : {}),
    }, onProgress),
    abandon: (planId: string) => creator.abandon(planId),
  };
}
