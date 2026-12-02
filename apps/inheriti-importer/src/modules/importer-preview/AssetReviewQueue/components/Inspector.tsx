import { memo, useCallback, useEffect, useRef } from 'react';
import { Box, Card, Notice, Stack, Text } from '@main-components';
import { getAssetTypeDisplayName } from '@modules/_shared/domain/asset-type-display-name';
import { InspectorActions } from './InspectorActions';
import { InspectorFields } from './InspectorFields';
import type { FieldOperationResult } from '../field-operations';
import { AssetSourceFields } from './AssetSourceFields';
import { AssetReviewDetails } from './AssetReviewDetails';
import { AssetNameEditor } from './AssetNameEditor';
import { ReviewActionsMenu } from './ReviewActionsMenu';
import type { ReviewAsset } from '../types';
import type { SourceCoverage } from '@modules/mapping/application/source-coverage';
import { getAssetIssueContext } from '../asset-review-issues';
import type { ImportReviewControls } from '../import-review-controls';

type InspectorProps = {
  coverage?: SourceCoverage;
  assets?: ReviewAsset[];
  mappedFieldKeys?: string[];
  onMappedFieldsFocused?: () => void;
  onInspect?: (asset: ReviewAsset) => void;
  fieldOperations?: ImportReviewControls['fieldOperations'];
  onFieldResult?: (result: FieldOperationResult) => void;
  onPreserveFields?: ImportReviewControls['onPreserveFields'];
  onExcludeFields?: ImportReviewControls['onExcludeFields'];
  onSetNoteDestination?: ImportReviewControls['onSetAssetNoteDestination'];
  onRenameAsset?: ImportReviewControls['onRenameAsset'];
  asset?: ReviewAsset;
  onAction?: (action: string, asset: ReviewAsset) => void;
  resolveSourceValue?: (
    sourceFieldId: string,
  ) => import('@modules/import/domain/import-model').SensitiveValue | undefined;
  onMapField?: (asset: ReviewAsset, targetField: string, sourceFieldId?: string) => void;
  onEditPlainText?: (asset: ReviewAsset, value: string) => void;
};
export const Inspector = memo(function Inspector({
  asset,
  assets = [],
  mappedFieldKeys,
  onMappedFieldsFocused,
  onInspect,
  fieldOperations,
  onFieldResult,
  onAction,
  resolveSourceValue,
  onMapField,
  onEditPlainText,
  coverage,
  onPreserveFields,
  onExcludeFields,
  onSetNoteDestination,
  onRenameAsset,
}: InspectorProps) {
  const inspector = useRef<HTMLElement>(null);
  const clearFieldHighlight = useRef<(() => void) | undefined>(undefined);
  useEffect(() => () => clearFieldHighlight.current?.(), [asset?.id]);
  const goToFields = useCallback((fieldKeys: string[]) => {
    const targets = new Set(fieldKeys);
    const fields = Array.from(
      inspector.current?.querySelectorAll<HTMLElement>('[data-review-field]') ?? [],
    ).filter(({ dataset }) => targets.has(dataset.reviewField ?? ''));
    const [first] = fields;
    if (!first) return;
    clearFieldHighlight.current?.();
    const highlightClass = 'asset-review-field-highlight';
    for (const field of fields) field.classList.add(highlightClass);
    const removeHighlight = () => fields.forEach((field) => field.classList.remove(highlightClass));
    const timeout = window.setTimeout(removeHighlight, 2400);
    clearFieldHighlight.current = () => {
      window.clearTimeout(timeout);
      removeHighlight();
    };
    const control =
      first.querySelector<HTMLElement>('[data-review-source-toggle] [role="button"]') ??
      first.querySelector<HTMLElement>(
        'textarea:not([readonly]), input[type="radio"]:not([disabled])',
      );
    first.scrollIntoView?.({ block: 'nearest' });
    (control ?? first).focus({ preventScroll: true });
  }, []);
  useEffect(() => {
    if (!mappedFieldKeys?.length) return;
    goToFields(mappedFieldKeys);
    onMappedFieldsFocused?.();
  }, [mappedFieldKeys, goToFields, onMappedFieldsFocused]);
  if (!asset)
    return (
      <Card>
        <Text variant="bodySmall" color="gray">
          Select an Asset to inspect its suggestion and source binding.
        </Text>
      </Card>
    );
  const { sourceFields, siblings } = getAssetIssueContext(asset, coverage?.fields, assets);
  return (
    <Card tone="default" className="asset-inspector-card">
      <Stack ref={inspector} gap="m">
        <Box flexDirection="row" justifyContent="space-between" alignItems="flex-start">
          <Box gap="xxs" className="asset-inspector-heading">
            <AssetNameEditor
              key={asset.id}
              name={asset.name}
              type={asset.type}
              onRename={onRenameAsset ? (name) => onRenameAsset(asset, name) : undefined}
              status={
                <AssetReviewDetails
                  key={asset.id}
                  asset={asset}
                  coverage={coverage}
                  sourceFields={sourceFields}
                  siblings={siblings}
                  resolveSourceValue={resolveSourceValue}
                  operations={fieldOperations}
                  onFieldResult={onFieldResult}
                  onExcludeFields={onExcludeFields}
                  onMapField={onMapField}
                  onSetNoteDestination={onSetNoteDestination}
                />
              }
              actions={
                <ReviewActionsMenu
                  key={`actions:${asset.id}`}
                  label={`Actions for ${asset.name}`}
                  items={[
                    {
                      label: asset.status === 'excluded' ? 'Restore to review' : 'Exclude from import',
                      icon: asset.status === 'excluded' ? 'arrow-left' : 'ban',
                      description:
                        asset.status === 'excluded'
                          ? 'Return this asset to To review with its field choices.'
                          : 'This asset will not be imported. You can recover it from Excluded.',
                      disabled: !onAction,
                      onSelect: () => onAction?.(asset.status === 'excluded' ? 'restore' : 'exclude', asset),
                    },
                    ...(asset.canRemoveDraft && fieldOperations?.remove && onFieldResult
                      ? [
                          {
                            label: 'Remove draft asset',
                            icon: 'trash-can',
                            description:
                              'Remove this draft. Any fields that lose their destination must be resolved before you can continue. You can undo this.',
                            onSelect: () => onFieldResult(fieldOperations.remove!([asset.id])),
                          },
                        ]
                      : []),
                  ]}
                />
              }
            />
            <Text
              variant="importerSourceMeta"
              color="gray"
              className="asset-inspector-heading-text asset-inspector-source-text"
            >
              {asset.source}
            </Text>
          </Box>
        </Box>
        {!coverage && asset.type !== 'PLAIN-TEXT' && asset.unmapped.length > 0 ? (
          <Notice
            compact
            tone="info"
            icon="circle-info"
            title={`${asset.unmapped.length} ${asset.unmapped.length === 1 ? 'field needs' : 'fields need'} a destination`}
            description="Review the source mappings or choose Plain Text to keep the remaining fields."
          />
        ) : null}
        <Box gap="xs">
          <Text variant="importerFieldLabel">Asset type</Text>
          <select
            className="asset-type-select"
            aria-label="Asset type"
            value={asset.type}
            disabled={!onAction || asset.status === 'excluded' || asset.alternatives.length === 0}
            onChange={(event) => onAction?.(`alternate:${event.target.value}`, asset)}
          >
            <option value={asset.type}>{getAssetTypeDisplayName(asset.type)}</option>
            {asset.alternatives.map((type) => (
              <option key={type} value={type}>
                {getAssetTypeDisplayName(type)}
              </option>
            ))}
          </select>
        </Box>
        {!fieldOperations && coverage && sourceFields.length > 0 ? (
          <AssetSourceFields
            key={asset.id}
            asset={asset}
            fields={sourceFields}
            onPreserveFields={onPreserveFields}
          />
        ) : null}
        <InspectorFields
          asset={asset}
          assets={assets}
          onInspect={onInspect}
          resolveSourceValue={resolveSourceValue}
          onMapField={onMapField}
          onEditPlainText={onEditPlainText}
          onSetNoteDestination={onSetNoteDestination}
        />
        <InspectorActions asset={asset} onAction={onAction} onGoToField={(fieldKey) => goToFields([fieldKey])} />
      </Stack>
    </Card>
  );
});
