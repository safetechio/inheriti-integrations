import {
  canCreatePlanAtDestination,
  type FolderTeamsPolicy,
  type ImportFolderDraft,
  type PlanFolder,
} from '../domain/plan-folder';

function policyKey(policy?: FolderTeamsPolicy | null): string {
  return JSON.stringify(policy ? [[...policy.teams.allow].sort(), [...policy.teams.deny].sort()] : null);
}

function locationKey(folder: PlanFolder): string {
  return JSON.stringify([folder.scope, folder.parentId, folder.name.trim().toLowerCase()]);
}

export async function prepareImportFolders(
  drafts: readonly ImportFolderDraft[],
  existing: readonly PlanFolder[],
  create: (folder: ImportFolderDraft) => Promise<void>,
  destinationIds: readonly string[] = [],
  signal?: AbortSignal,
  expectedDestinations: readonly PlanFolder[] = [],
) {
  signal?.throwIfAborted();
  const proposed = new Map(drafts.map((folder) => [folder.id, folder]));
  if (proposed.size !== drafts.length) throw new Error('Copied folder IDs must be unique.');

  const catalog = new Map(existing.map((folder) => [folder.id, folder]));
  for (const expected of expectedDestinations) {
    const current = catalog.get(expected.id);
    if (
      !current ||
      current.name !== expected.name ||
      current.parentId !== expected.parentId ||
      current.scope !== expected.scope ||
      policyKey(current.effectivePolicy ?? current.policy) !==
        policyKey(expected.effectivePolicy ?? expected.policy) ||
      Boolean(current.effectiveUsePlanPermissions ?? current.usePlanPermissions) !==
        Boolean(expected.effectiveUsePlanPermissions ?? expected.usePlanPermissions)
    ) {
      throw new Error(`The destination “${expected.name}” changed in Business. Review the copied folders.`);
    }
  }
  const occupied = new Map<string, string | null>();
  for (const folder of existing) {
    const location = locationKey(folder);
    const occupant = occupied.get(location);
    occupied.set(location, occupant === undefined || occupant === folder.id ? folder.id : null);
  }
  const resolved = new Map<string, PlanFolder>();
  const visiting = new Set<string>();
  const missing: ImportFolderDraft[] = [];

  function resolve(id: string): PlanFolder {
    const ready = resolved.get(id);
    if (ready) return ready;
    const draft = proposed.get(id);
    const saved = catalog.get(id);
    if (!draft) {
      if (!saved || saved.scope !== 'SHARED')
        throw new Error('A destination folder is no longer available. Review the copied folders.');
      return saved;
    }
    if (draft.scope !== 'SHARED' || visiting.has(id))
      throw new Error('The copied folder structure is invalid. Review the copied folders.');
    visiting.add(id);
    const parent = draft.parentId ? resolve(draft.parentId) : undefined;
    visiting.delete(id);

    if (saved) {
      if (
        saved.parentId !== draft.parentId ||
        saved.name !== draft.name ||
        saved.scope !== draft.scope ||
        Boolean(saved.usePlanPermissions) !== Boolean(draft.usePlanPermissions) ||
        policyKey(saved.policy) !== policyKey(draft.policy)
      ) {
        throw new Error(`“${draft.name}” changed in Business. Review the copied folders.`);
      }
      if (occupied.get(locationKey(saved)) !== saved.id)
        throw new Error(`More than one folder named “${draft.name}” exists at the destination. Review the copied folders.`);
    } else {
      const location = locationKey(draft);
      if (occupied.has(location))
        throw new Error(`“${draft.name}” already exists at the destination. Review the copied folders.`);
      occupied.set(location, draft.id);
      missing.push(draft);
    }

    const ownAccess = draft.policy || draft.usePlanPermissions;
    const current = saved ?? {
      ...draft,
      effectivePolicy: ownAccess ? draft.policy : (parent?.effectivePolicy ?? parent?.policy),
      effectiveUsePlanPermissions: ownAccess
        ? Boolean(draft.usePlanPermissions)
        : (parent?.effectiveUsePlanPermissions ?? parent?.usePlanPermissions),
    };
    if (!canCreatePlanAtDestination(id, 'SHARED', [current])) {
      throw new Error(`Set access for “${draft.name}” before staging its plans.`);
    }
    if (
      (draft.effectivePolicy !== undefined &&
        policyKey(draft.effectivePolicy) !== policyKey(current.effectivePolicy ?? current.policy)) ||
      (draft.effectiveUsePlanPermissions !== undefined &&
        draft.effectiveUsePlanPermissions !== Boolean(current.effectiveUsePlanPermissions))
    ) {
      throw new Error(`Access to “${draft.name}” changed. Review the copied folders.`);
    }
    resolved.set(id, current);
    return current;
  }

  for (const folder of drafts) resolve(folder.id);
  for (const id of destinationIds) {
    const folder = resolve(id);
    if (!canCreatePlanAtDestination(id, 'SHARED', [folder]))
      throw new Error(`Set access for “${folder.name}” before staging its plans.`);
  }
  for (const folder of missing) {
    signal?.throwIfAborted();
    await create(folder);
    signal?.throwIfAborted();
  }
  return missing.length;
}
