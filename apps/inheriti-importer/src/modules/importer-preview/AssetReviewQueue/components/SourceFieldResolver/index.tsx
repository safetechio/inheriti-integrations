import { useState, type ReactNode } from 'react';
import { BaseModal, Box, Button, Checkbox, Icon, Text, Tooltip, theme } from '@main-components';
import { useMarqueeSelection } from '@modules/_shared/ui/hooks/use-marquee-selection';
import type { SourceCoverageField } from '@modules/mapping/application/source-coverage';
import type { AssetReviewQueueProps, ReviewAsset } from '../../types';
import type { ImportReviewControls } from '../../import-review-controls';
import {
  canMapFields,
  type FieldOperationControls,
  type FieldOperationPreview,
  type FieldOperationRequest,
  type FieldOperationResult,
  fieldExclusionResult,
} from '../../field-operations';
import {
  assetSourceFieldRows,
  selectableSourceFields,
  sourceFieldDisplayName,
  unassignedFieldsExplanation,
} from '../../source-field-coverage';
import { useModalSelectionShortcuts } from '../../hooks/use-modal-selection-shortcuts';
import { useReviewSelection } from '../../hooks/use-review-selection';
import { FieldOperationModal } from '../FieldOperationModal';
import { FieldSelectionActions } from '../FieldSelectionActions';
import { ProtectedSourceValue } from '../ProtectedSourceValue';
import { FieldIssueBadge, unassignedFieldIssue } from '../FieldIssueBadge';

export function SourceFieldResolver({
  asset,
  fields,
  siblings,
  resolveSourceValue,
  operations,
  title,
  issueFieldIds,
  onDismiss,
  onExcludeFields,
  renderIssues,
  bodyHeader,
  onResult,
}: {
  asset: ReviewAsset;
  fields: SourceCoverageField[];
  siblings: ReviewAsset[];
  resolveSourceValue?: AssetReviewQueueProps['resolveSourceValue'];
  operations: FieldOperationControls;
  title: string;
  issueFieldIds?: ReadonlySet<string>;
  onDismiss: () => void;
  onExcludeFields?: ImportReviewControls['onExcludeFields'];
  renderIssues: (selectableIds: ReadonlySet<string>, hasFieldActions: boolean) => ReactNode;
  bodyHeader?: ReactNode;
  onResult: (result: FieldOperationResult) => void;
}) {
  const [preview, setPreview] = useState<FieldOperationPreview>();
  const [exclude, setExclude] = useState<string[]>([]);
  const cancelExclusion = () => setExclude([]);
  const [exclusionFailed, setExclusionFailed] = useState(false);
  const rows = assetSourceFieldRows(asset, fields, siblings).sort(
    (a, b) => Number(b.pending) - Number(a.pending),
  );
  const literal = !issueFieldIds && asset.type === 'PLAIN-TEXT' && Boolean(asset.plainTextValue);
  const selectable = selectableSourceFields(asset, rows, siblings).filter(
    ({ id }) => !issueFieldIds || issueFieldIds.has(id),
  );
  const selection = useReviewSelection(selectable, selectable);
  const excludableIds = new Set(
    selectable.filter(({ status }) => status === 'pending').map(({ id }) => id),
  );
  const selectedForExclusion = selection.selectedIds.filter((id) => excludableIds.has(id));
  const marquee = useMarqueeSelection({
    selectedIds: selection.selectedIds,
    onSelect: selection.replace,
    resetKey: asset.id,
    rowSelector: '[data-source-field-id]',
    startSelector: '.asset-source-fields-list',
    getRowIds: (row) => (row.dataset.sourceFieldId ? [row.dataset.sourceFieldId] : []),
  });
  const confirmExclusion = () => {
    if (!onExcludeFields) return;
    const eligible = exclude.filter((id) => excludableIds.has(id));
    const result = eligible.length ? fieldExclusionResult(onExcludeFields(eligible)) : undefined;
    setExclude([]);
    if (result?.success) {
      marquee.cancel();
      selection.replace([]);
      onResult(result);
    } else {
      setExclusionFailed(true);
    }
  };
  useModalSelectionShortcuts({
    enabled: !preview && !exclude.length,
    title,
    canSelectAll: selectable.length > 0,
    canClear: selection.selectedIds.length > 0 || marquee.rectangle !== null,
    onSelectAll: () => selection.replace(selectable.map(({ id }) => id)),
    onClear: () => {
      marquee.cancel();
      selection.replace([]);
    },
  });
  const selectableIds = new Set(selectable.map(({ id }) => id));
  const selectAllLabel =
    selectable.length === 1 ? 'Select field' : `Select all ${selectable.length} fields`;
  const allSelected = selectable.length > 0 && selection.selectedIds.length === selectable.length;
  const canMap = canMapFields(asset);
  const visibleRows = rows.filter(({ field }) => selectableIds.has(field.id));

  const start = (action: FieldOperationRequest['action']) => {
    if (action === 'move' && !canMap) return;
    setPreview(
      operations.preview({
        sourceAssetId: asset.id,
        fieldIds: action === 'duplicate-text' ? [] : selection.selectedIds,
        action,
        targetAssetId: action === 'move' ? asset.id : undefined,
      }),
    );
  };

  if (preview)
    return (
      <FieldOperationModal
        initialPreview={preview}
        fields={fields.filter(({ id }) => preview.request.fieldIds.includes(id))}
        targets={[asset]}
        resolveSourceValue={resolveSourceValue}
        operations={operations}
        onDismiss={() => setPreview(undefined)}
        onResult={onResult}
      />
    );
  const canOrganize = asset.status !== 'excluded' && (literal || selectable.length > 0);
  return (
    <BaseModal
      visible
      title={
        exclude.length
          ? `Exclude ${exclude.length} unresolved ${exclude.length === 1 ? 'field' : 'fields'}?`
          : title
      }
      titleIcon={<Icon name={exclude.length ? 'ban' : 'circle-exclamation'} size={20} label="" />}
      onDismiss={exclude.length ? cancelExclusion : onDismiss}
      bodyHeader={exclude.length ? undefined : bodyHeader}
      bodyPaneKey={exclude.length ? 'exclude' : 'fields'}
      bodyScrollRef={exclude.length ? undefined : marquee.setContainerRef}
      footer={
        exclude.length ? (
          <Box flexDirection="row" gap="s">
            <Button title="Cancel" color="gray" variant="plain" onPress={cancelExclusion} />
            <Button title="Confirm exclusion" color="danger" onPress={confirmExclusion} />
          </Box>
        ) : canOrganize ? (
          <Box flex={1} gap="xs">
            {literal ? (
              <Button
                title="Create a Plain Text copy"
                size="sm"
                variant="outlined"
                onPress={() => start('duplicate-text')}
              />
            ) : (
              <FieldSelectionActions
                count={selection.selectedIds.length}
                canMove={canMap}
                canExclude={selectedForExclusion.length > 0}
                onClear={() => selection.replace([])}
                onStart={start}
                onExclude={onExcludeFields ? () => setExclude(selectedForExclusion) : undefined}
              />
            )}
          </Box>
        ) : undefined
      }
    >
      {exclude.length ? (
        <Text variant="bodyRegular" color="gray">
          These fields will be left out of the staged plans.
        </Text>
      ) : (
        renderIssues(selectableIds, canOrganize)
      )}
      {exclusionFailed && !exclude.length ? (
        <Text variant="bodySmall" color="danger120" role="alert">
          The selected fields could not be excluded.
        </Text>
      ) : null}
      {canOrganize && !exclude.length ? (
        <Box gap="s">
          {literal || !visibleRows.some(({ pending }) => pending) ? (
            <Text variant="bodySmall" semibold accessibilityRole="heading">
              Fields in this asset
            </Text>
          ) : null}
          {!literal &&
          visibleRows.some(
            ({ field, proposed, proposedElsewhere }) =>
              field.status === 'pending' && !proposed.length && !proposedElsewhere.length,
          ) ? (
            <Text variant="bodySmall" color="gray" style={{ marginBottom: theme.spacing.s }}>
              {unassignedFieldsExplanation}
            </Text>
          ) : null}
          <Box className="asset-source-fields-list" gap="s">
            {literal ? (
              <Text variant="bodySmall" color="gray">
                Edited Plain Text no longer has individual field links. You can copy the entire
                protected value.
              </Text>
            ) : null}
            {selectable.length ? (
              <Box flexDirection="row" alignItems="center" gap="s" paddingHorizontal="s">
                <Checkbox
                  aria-label={selectAllLabel}
                  checked={allSelected}
                  mixed={!allSelected && selection.selectedIds.length > 0}
                  readOnly
                  onClick={() =>
                    selection.replace(allSelected ? [] : selectable.map(({ id }) => id))
                  }
                />
                <Text variant="bodySmall" style={{ flex: 1 }}>
                  {selectAllLabel}
                </Text>
                <Tooltip content="Drag from the list margin to select fields. Ctrl/Cmd+drag adds fields and Ctrl/Cmd+click toggles them. Shift+click extends the selection. Ctrl/Cmd+A selects all; Escape clears.">
                  <button
                    type="button"
                    className="selection-help-trigger"
                    aria-label="Field selection help"
                  >
                    <Icon
                      name="circle-question"
                      type="font-awesome-6"
                      size={15}
                      color="gray"
                      label=""
                    />
                  </button>
                </Tooltip>
              </Box>
            ) : null}
            {visibleRows.map((row) => (
              <Box
                key={row.field.id}
                backgroundColor={selection.selectedIdsSet.has(row.field.id) ? 'gray5' : undefined}
                dataSet={{ sourceFieldId: row.field.id }}
                flexDirection="row"
                alignItems="center"
                gap="s"
                padding="s"
                borderWidth={1}
                borderColor="gray10"
                borderRadius="s"
                onClick={(event: React.MouseEvent) => {
                  if (
                    (event.shiftKey || event.ctrlKey || event.metaKey) &&
                    !(event.target as Element).closest('[role="button"]')
                  )
                    selection.toggle(row.field.id, event.shiftKey);
                }}
              >
                <Box style={{ width: 18, flexShrink: 0 }}>
                  <Checkbox
                    aria-label={`Select ${sourceFieldDisplayName(row.field.name)}`}
                    checked={selection.selectedIdsSet.has(row.field.id)}
                    readOnly
                    onClick={(event) => selection.toggle(row.field.id, event.shiftKey)}
                  />
                </Box>
                <Box flex={1} minWidth={0}>
                  <ProtectedSourceValue
                    fieldLabel={sourceFieldDisplayName(row.field.name)}
                    sourceFieldId={issueFieldIds && row.field.id}
                    resolveSourceValue={resolveSourceValue}
                  >
                    <Text
                      variant="bodySmall"
                      semibold
                      className="asset-source-field-label"
                      style={{ flexShrink: 1 }}
                    >
                      {sourceFieldDisplayName(row.field.name)}
                    </Text>
                  </ProtectedSourceValue>
                </Box>
                {row.pending ? <FieldIssueBadge {...unassignedFieldIssue} /> : null}
              </Box>
            ))}
          </Box>
        </Box>
      ) : null}
    </BaseModal>
  );
}
