import { SensitiveValue } from '@modules/import/domain/import-model';
import { getPlanAssetFormFields } from '@modules/plans/domain/asset-metadata';
import type { ReviewAsset } from '../../AssetReviewQueue/types';
import type { ImporterWorkspaceContext } from './use-importer-workspace';
import { nativeNotes } from './importer-workspace-notes';
import { reconcileEditedBindings } from './importer-workspace-companion';
import { mappedFieldIds, statusKey } from './importer-workspace-suggestions';

export function createMappingActions(context: ImporterWorkspaceContext) {
  const {
    session,
    setPlainTextOverrides,
    setMappingOverrides,
    setDecisions,
    updateWorkspace,
    byId,
  } = context;
  // Multiple edits can run against the same rendered callbacks before React commits.
  let edits = {
    mappingOverrides: context.mappingOverrides,
    plainTextOverrides: context.plainTextOverrides,
    organization: context.organization,
  };

  function mapAssetField(asset: ReviewAsset, targetField: string, sourceFieldId?: string) {
    const suggestion = byId(asset.id);
    if (
      !suggestion ||
      suggestion.variant === 'rescued-fields' ||
      !getPlanAssetFormFields(suggestion.type).some((field) => field.source === targetField) ||
      (!targetField.startsWith('secret.') && targetField !== 'meta.notes')
    )
      return;
    if (
      targetField === 'meta.notes' &&
      sourceFieldId &&
      nativeNotes(session, suggestion.fromNodeId)?.id === sourceFieldId
    )
      return;
    if (sourceFieldId) {
      const projectedField = context.projection.assets
        .find((candidate) => candidate.id === asset.id)
        ?.schemaFields?.find(({ key }) => key === targetField);
      if (!projectedField?.candidates?.some(({ id }) => id === sourceFieldId)) return;
    }

    const previous = edits;
    const { mappingOverrides, plainTextOverrides, organization } = previous;
    const nextOrganization =
      organization.assets[asset.id] && sourceFieldId
        ? {
            ...organization,
            owners: { ...organization.owners, [sourceFieldId]: asset.id },
          }
        : organization;
    if (nextOrganization !== organization) {
      if (
        nativeNotes(session, suggestion.fromNodeId)?.id === sourceFieldId ||
        context.projection.suggestions.some(
          (other) =>
            statusKey(other) !== asset.id &&
            other.fromNodeId === suggestion.fromNodeId &&
            other.type !== 'PLAIN-TEXT' &&
            mappedFieldIds(other).has(sourceFieldId!),
        )
      )
        return;
      context.setOrganization(nextOrganization);
    }

    const isPlainTextValue = suggestion.type === 'PLAIN-TEXT' && targetField === 'secret.text';
    const bindings = { ...mappingOverrides[asset.id], [targetField]: sourceFieldId };
    if (isPlainTextValue && !sourceFieldId) delete bindings[targetField];
    const nextMappings = { ...mappingOverrides, [asset.id]: bindings };
    const nextPlainText = isPlainTextValue ? { ...plainTextOverrides } : plainTextOverrides;
    if (isPlainTextValue) {
      plainTextOverrides[asset.id]?.clear();
      delete nextPlainText[asset.id];
      setPlainTextOverrides(nextPlainText);
    }
    if (!Object.keys(bindings).length) delete nextMappings[asset.id];
    const next = {
      mappingOverrides: nextMappings,
      plainTextOverrides: nextPlainText,
      organization: nextOrganization,
    };
    edits = next;
    setMappingOverrides(nextMappings);
    setDecisions((current) =>
      current[asset.id] === 'excluded' ? current : { ...current, [asset.id]: 'needs-review' },
    );
    updateWorkspace((current) =>
      reconcileEditedBindings(
        context,
        current,
        suggestion.fromNodeId,
        asset.id,
        targetField,
        next,
        previous,
      ),
    );
    return true;
  }

  function editPlainText(asset: ReviewAsset, value: string) {
    const suggestion = byId(asset.id);
    if (!suggestion || suggestion.type !== 'PLAIN-TEXT' || suggestion.variant === 'rescued-fields')
      return;
    const previous = edits;
    const { plainTextOverrides } = previous;
    plainTextOverrides[asset.id]?.clear();
    const nextPlainText = { ...plainTextOverrides, [asset.id]: new SensitiveValue(value) };
    const next = { ...previous, plainTextOverrides: nextPlainText };
    edits = next;
    setPlainTextOverrides(nextPlainText);
    setDecisions((current) =>
      current[asset.id] === 'excluded' ? current : { ...current, [asset.id]: 'needs-review' },
    );
    updateWorkspace((current) =>
      reconcileEditedBindings(
        context,
        current,
        suggestion.fromNodeId,
        asset.id,
        'secret.text',
        next,
        previous,
      ),
    );
    return true;
  }

  return { mapAssetField, editPlainText };
}
