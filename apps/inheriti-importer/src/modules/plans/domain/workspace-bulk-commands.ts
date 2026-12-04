import {
  makePlanDraft,
  type AssetDraft,
  type PlanDraft,
  type WorkspaceState,
} from './workspace-model';

export interface BulkAssetSelection {
  id: string;
  accepted: boolean;
  draft: AssetDraft;
  matches: (asset: AssetDraft) => boolean;
}

export const MAX_ASSETS_PER_DRAFT_PLAN = 10;

export interface SuggestedPlanBatch {
  id: string;
  name: string;
  folderId: string | null;
  assets: readonly BulkAssetSelection[];
}

/** Create a destination for each group of ten accepted assets. */
export function createPlansFromAssets(
  state: WorkspaceState,
  selections: BulkAssetSelection[],
  ids: string[],
  options: { name: string; folderId: string | null; scope: 'SHARED' | 'PERSONAL' },
): WorkspaceState {
  const name = options.name.trim();
  if (!name || ids.length !== Math.ceil(selections.length / MAX_ASSETS_PER_DRAFT_PLAN))
    return state;

  return createSuggestedPlanBatch(
    state,
    ids.map((id, index) => ({
      id,
      name: ids.length === 1 ? name : `${name} ${index + 1}`,
      folderId: options.folderId,
      assets: selections.slice(
        index * MAX_ASSETS_PER_DRAFT_PLAN,
        (index + 1) * MAX_ASSETS_PER_DRAFT_PLAN,
      ),
    })),
    options.scope,
  );
}

/** Resolve all selections against the same snapshot before replacing any assignments. */
export function createSuggestedPlanBatch(
  state: WorkspaceState,
  plans: readonly SuggestedPlanBatch[],
  scope: 'SHARED' | 'PERSONAL',
): WorkspaceState {
  if (!plans.length) return state;
  const planIds = new Set(state.planOrder);
  const selectionIds = new Set<string>();
  const draftIds = new Set<string>();
  const resolvedIds = new Set<string>();
  const movedIds = new Set<string>();
  const previousPlans = Object.entries(state.plansByClientId);
  const existingAssets = previousPlans.flatMap(([, plan]) => plan.assets);
  const existingAssetCounts = new Map<string, number>();
  for (const asset of existingAssets) {
    existingAssetCounts.set(asset.id, (existingAssetCounts.get(asset.id) ?? 0) + 1);
  }

  const created: PlanDraft[] = [];
  for (const { id, name, folderId, assets } of plans) {
    const trimmedName = name.trim();
    if (
      !id ||
      !trimmedName ||
      planIds.has(id) ||
      state.plansByClientId[id] ||
      !assets.length ||
      assets.length > MAX_ASSETS_PER_DRAFT_PLAN
    )
      return state;
    planIds.add(id);

    const assigned: AssetDraft[] = [];
    for (const selection of assets) {
      const { accepted, draft, matches } = selection;
      if (
        !accepted ||
        !selection.id ||
        !draft.id ||
        selectionIds.has(selection.id) ||
        draftIds.has(draft.id)
      )
        return state;
      selectionIds.add(selection.id);
      draftIds.add(draft.id);

      let existing: AssetDraft | undefined;
      for (const asset of existingAssets) {
        if (!matches(asset)) continue;
        if (existing) return state;
        existing = asset;
      }
      const resolved = existing ?? draft;
      if (
        resolvedIds.has(resolved.id) ||
        (existingAssetCounts.get(resolved.id) ?? 0) !== (existing ? 1 : 0) ||
        (resolved.id !== draft.id && existingAssetCounts.has(draft.id))
      )
        return state;
      resolvedIds.add(resolved.id);
      if (existing) movedIds.add(existing.id);
      assigned.push(resolved);
    }
    created.push({ ...makePlanDraft(id, trimmedName, folderId, scope), assets: assigned });
  }

  const plansByClientId = { ...state.plansByClientId };
  for (const [id, plan] of previousPlans) {
    if (plan.assets.some((asset) => movedIds.has(asset.id))) {
      plansByClientId[id] = {
        ...plan,
        assets: plan.assets.filter((asset) => !movedIds.has(asset.id)),
      };
    }
  }
  let previousOrder = state.planOrder;
  const initial = previousOrder.length === 1 ? state.plansByClientId[previousOrder[0]] : undefined;
  if (initial?.placeholder && !initial.assets.length) {
    delete plansByClientId[initial.clientId];
    previousOrder = [];
  }
  for (const plan of created) plansByClientId[plan.clientId] = plan;

  return {
    ...state,
    plansByClientId,
    planOrder: [...created.map((plan) => plan.clientId), ...previousOrder],
    revision: state.revision + 1,
  };
}

/** Apply the whole selection against one current workspace snapshot. */
export function assignAssetsToPlan(
  state: WorkspaceState,
  targetId: string,
  selections: BulkAssetSelection[],
  capacity: number,
): WorkspaceState {
  const target = state.plansByClientId[targetId];
  if (!target || !selections.length || selections.some((item) => !item.accepted)) return state;
  const unique = [...new Map(selections.map((item) => [item.id, item])).values()];
  const resolved = unique.map((item) => {
    const matches = Object.entries(state.plansByClientId).flatMap(([planId, plan]) =>
      plan.assets.filter(item.matches).map((asset) => ({ planId, asset })),
    );
    return { item, matches, asset: matches[0]?.asset ?? item.draft };
  });
  if (
    resolved.some(({ matches }) => matches.length > 1) ||
    new Set(resolved.map(({ asset }) => asset.id)).size !== resolved.length
  )
    return state;
  const moving = resolved.filter(({ matches }) => matches[0]?.planId !== targetId);
  if (!moving.length || target.assets.length + moving.length > capacity) return state;
  const movedIds = new Set(moving.flatMap(({ matches }) => matches.map(({ asset }) => asset.id)));
  const plansByClientId = { ...state.plansByClientId };
  for (const [planId, plan] of Object.entries(plansByClientId)) {
    if (planId !== targetId && plan.assets.some((asset) => movedIds.has(asset.id)))
      plansByClientId[planId] = {
        ...plan,
        assets: plan.assets.filter((asset) => !movedIds.has(asset.id)),
      };
  }
  plansByClientId[targetId] = {
    ...target,
    placeholder: undefined,
    assets: [...target.assets, ...moving.map(({ asset }) => asset)],
  };
  return { ...state, plansByClientId, revision: state.revision + 1 };
}

export function unassignAssetsFromPlans(
  state: WorkspaceState,
  selections: Pick<BulkAssetSelection, 'id' | 'matches'>[],
): WorkspaceState {
  if (!selections.length) return state;
  const unique = [...new Map(selections.map((item) => [item.id, item])).values()];
  const matches = unique.map((item) =>
    Object.values(state.plansByClientId).flatMap((plan) => plan.assets.filter(item.matches)),
  );
  if (matches.some((items) => items.length !== 1)) return state;
  const ids = new Set(matches.flat().map((asset) => asset.id));
  const plansByClientId = { ...state.plansByClientId };
  for (const [planId, plan] of Object.entries(plansByClientId)) {
    if (plan.assets.some((asset) => ids.has(asset.id)))
      plansByClientId[planId] = {
        ...plan,
        assets: plan.assets.filter((asset) => !ids.has(asset.id)),
      };
  }
  return { ...state, plansByClientId, revision: state.revision + 1 };
}
