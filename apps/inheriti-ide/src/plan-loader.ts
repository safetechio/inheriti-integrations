import { businessAvailabilityCode } from '@safetech/inheriti-elements-core';
import type { NodeIntegrationCore } from '@safetech/inheriti-elements-core/node';
import type { PlanSummary } from '@safetech/inheriti-elements-core';
import type { PlanViewState } from './plan-view-model.js';
import { ExtensionConfigurationInvalid } from './configuration.js';

/**
 * The whole data path of the plans view, with no VS Code in it.
 *
 * Keeping it here means the states the tree can show are decided — and testable — without an editor,
 * and the tree adapter has nothing left to get wrong.
 */
export async function loadPlans(core: () => NodeIntegrationCore): Promise<PlanViewState> {
  let client: NodeIntegrationCore;
  try {
    client = core();
  } catch (error) {
    return { kind: 'ERROR', code: codeOf(error) };
  }
  try {
    if (!(await client.getAccessToken())) return { kind: 'SIGNED_OUT' };
    const plans = await listPlanSummaries(client);
    return plans.length === 0 ? { kind: 'EMPTY' } : { kind: 'PLANS', plans };
  } catch (error) {
    return { kind: 'ERROR', code: codeOf(error) };
  }
}

export async function listPlanSummaries(client: NodeIntegrationCore): Promise<PlanSummary[]> {
  const plans: PlanSummary[] = [];
  const seen = new Set<string>();
  let cursor: string | null = null;
  do {
    const page = await client.listPlans(cursor ? { cursor } : undefined);
    plans.push(...page.items);
    cursor = page.nextCursor;
    if (cursor && seen.has(cursor)) throw Object.assign(new Error('Repeated plan cursor'), { code: 'plan_request_failed' });
    if (cursor) seen.add(cursor);
  } while (cursor);
  return plans;
}

/**
 * Only our own stable codes reach the view. A runtime's own code is not one: `ERR_INVALID_URL` was
 * rendered to a real Extension Host before this guard existed, which told the operator nothing and
 * leaked an internal detail (D030).
 */
const STABLE_CODE = /^[a-z][a-z0-9_]{2,63}$/u;

export function codeOf(error: unknown): string {
  if (error instanceof ExtensionConfigurationInvalid) return error.code;
  const value = error as { status?: number; code?: unknown; details?: { error?: unknown } } | null;
  const detail = value?.details?.error ?? value?.code;
  const availability = businessAvailabilityCode(value?.status, typeof detail === 'string' ? detail : undefined);
  if (availability) return availability;
  if (value?.status === 401) return 'operator_reauthentication_required';
  if (typeof value?.code === 'string' && STABLE_CODE.test(value.code)) return value.code;
  const detailCode = value?.details?.error;
  return typeof detailCode === 'string' && STABLE_CODE.test(detailCode) ? detailCode : 'plan_request_failed';
}
