import type { ReviewAsset, ReviewAssetField, ReviewBatchResult } from './types';

export function canMapFields(asset: ReviewAsset): boolean {
  return (
    asset.status !== 'excluded' &&
    asset.type !== 'PLAIN-TEXT' &&
    !asset.plainTextValue &&
    Boolean(
      asset.schemaFields?.some(
        ({ key, sourceFieldId }) => key.startsWith('secret.') && !sourceFieldId,
      ),
    )
  );
}

export interface FieldOperationGroup {
  id: string;
  nodeId: string;
  type: string;
  name: string;
  automaticName?: boolean;
  rationale?: string;
  fieldBindings: Record<string, string | string[]>;
}

export interface FieldOperationEntry {
  sourceAssetId: string;
  fieldIds: string[];
  targetAssetId?: string;
}

export interface FieldOperationRequest extends FieldOperationEntry {
  entries?: FieldOperationEntry[];
  action: 'detect' | 'create' | 'suggest' | 'move' | 'plain-text' | 'duplicate-text';
  type?: string;
  repeatCompatible?: boolean;
  groups?: FieldOperationGroup[];
  operationId?: string;
}

export interface FieldOperationPreview {
  request: FieldOperationRequest;
  entries?: (FieldOperationEntry & { nodeId: string; sourceId: string; name: string })[];
  token: symbol;
  groups: FieldOperationGroup[];
  assets: ReviewAsset[];
  errors: string[];
  groupErrors?: Record<string, string>;
  canConfirm: boolean;
  affectedEntryCount: number;
  compatibleEntryCount: number;
  skippedEntryCount: number;
  movedFieldCount: number;
  remainingFieldCount: number;
}

export type MappedFieldFocus = { assetId: string; fieldKeys: string[] };

export interface FieldOperationResult {
  success: boolean;
  message: string;
  createdAssetIds: string[];
  changedAssetIds: string[];
  mappedFields?: MappedFieldFocus[];
  removedAssetIds?: string[];
  skippedNodeIds?: string[];
}

export interface FieldOperationControls {
  assetTypes?: string[];
  schemaFields?: (type: string) => ReviewAssetField[];
  preview(request: FieldOperationRequest): FieldOperationPreview;
  commit(preview: FieldOperationPreview): FieldOperationResult;
  remove?(assetIds: string[]): FieldOperationResult;
  undo(): FieldOperationResult;
  canUndo: boolean;
}

export function fieldExclusionResult({
  changedIds,
  skippedIds,
}: ReviewBatchResult): FieldOperationResult {
  const count = changedIds.length;
  const skipped = skippedIds.length ? ` · ${skippedIds.length} skipped` : '';
  return {
    success: count > 0,
    message: count
      ? `${count} field${count === 1 ? '' : 's'} excluded${skipped}`
      : 'The selected fields could not be excluded.',
    changedAssetIds: [],
    createdAssetIds: [],
  };
}
