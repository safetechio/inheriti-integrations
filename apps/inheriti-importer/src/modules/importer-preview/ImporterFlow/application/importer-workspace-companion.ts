import { suggestedAssetToDraft } from '@modules/mapping/application/suggestion-engine';
import { bindField, unbindField } from '@modules/plans/domain/workspace-commands';
import { listPlanDrafts } from '@modules/plans/domain/workspace-selectors';
import type { WorkspaceState } from '@modules/plans/domain/workspace-model';
import type { ImporterWorkspaceContext } from './use-importer-workspace';
import {
  assetMatchesSuggestion,
  sourceSuggestions,
  statusKey,
} from './importer-workspace-suggestions';
import { projectSuggestions } from './importer-workspace-projection';

type BindingEdits = Pick<
  ImporterWorkspaceContext,
  'mappingOverrides' | 'plainTextOverrides' | 'organization'
>;

export function reconcileEditedBindings(
  context: ImporterWorkspaceContext,
  workspace: WorkspaceState,
  nodeId: string,
  targetAssetId: string,
  targetField: string,
  edits: BindingEdits,
  previousEdits: BindingEdits,
): WorkspaceState {
  const { session, projection, typeOverrides, plainTextAssetIds, preservation } = context;
  const project = ({ mappingOverrides, plainTextOverrides, organization }: BindingEdits) =>
    projectSuggestions(
      session,
      (context.sourceOriginals ?? sourceSuggestions(session)).filter(
        (asset) => asset.fromNodeId === nodeId,
      ),
      mappingOverrides,
      plainTextOverrides,
      plainTextAssetIds,
      typeOverrides,
      preservation,
      {
        ...organization,
        assets: Object.fromEntries(
          Object.entries(organization.assets).filter(([, asset]) => asset.fromNodeId === nodeId),
        ),
      },
      workspace,
    );
  const previous =
    context.mappingOverrides === previousEdits.mappingOverrides &&
    context.plainTextOverrides === previousEdits.plainTextOverrides &&
    context.organization === previousEdits.organization
      ? projection.suggestions.filter((asset) => asset.fromNodeId === nodeId)
      : project(previousEdits);
  const projected = project(edits);
  const nextById = new Map(projected.map((asset) => [statusKey(asset), asset]));
  let next = workspace;
  for (const plan of listPlanDrafts(workspace)) {
    for (const draft of plan.assets) {
      const original = previous.find((asset) => assetMatchesSuggestion(session, draft, asset));
      if (!original) continue;
      const reviewId = statusKey(original);
      const revised = nextById.get(reviewId);
      const bindings = revised?.fieldBindings ?? {};
      const keys = new Set([...Object.keys(original.fieldBindings), ...Object.keys(bindings)]);
      const changed = [...keys].filter(
        (key) =>
          (reviewId === targetAssetId && key === targetField) ||
          JSON.stringify(
            original.fieldBindings[key]?.kind === 'literal'
              ? { kind: 'literal' }
              : original.fieldBindings[key],
          ) !==
            JSON.stringify(bindings[key]?.kind === 'literal' ? { kind: 'literal' } : bindings[key]),
      );
      if (!changed.length) continue;
      const copied = revised ? suggestedAssetToDraft(revised, draft.id).fieldBindings : {};
      for (const assetFieldSource of changed) {
        const location = { planClientId: plan.clientId, assetId: draft.id, assetFieldSource };
        const binding = copied[assetFieldSource];
        const oldBinding = draft.fieldBindings[assetFieldSource];
        if (oldBinding?.kind === 'literal') oldBinding.value.clear();
        if (binding) next = bindField(next, { ...location, binding });
        else next = unbindField(next, location);
      }
      for (const [key, binding] of Object.entries(copied)) {
        if (!changed.includes(key) && binding.kind === 'literal') binding.value.clear();
      }
    }
  }
  return next;
}
