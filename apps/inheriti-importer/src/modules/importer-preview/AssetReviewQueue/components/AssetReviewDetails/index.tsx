import { useEffect, useState } from 'react';
import {
  Badge,
  BaseModal,
  Box,
  ChoiceGroup,
  Icon,
  Text,
  Tooltip,
  theme,
} from '@main-components';
import type { SourceCoverage } from '@modules/mapping/application/source-coverage';
import type { AssetReviewQueueProps, ReviewAsset } from '../../types';
import {
  assetSourceFieldRows,
  selectableSourceFields,
  sourceFieldDisplayName,
} from '../../source-field-coverage';
import { getAssetReviewIssues } from '../../asset-review-issues';
import { ProtectedSourceValue } from '../ProtectedSourceValue';
import { SourceFieldResolver } from '../SourceFieldResolver';
import { SourceFieldPicker } from '../SourceFieldPicker';
import { FieldIssueBadge, unassignedFieldIssue } from '../FieldIssueBadge';
import { noteOptions } from '../NotesDestination';
import type { FieldOperationControls, FieldOperationResult } from '../../field-operations';
import type { ImportReviewControls } from '../../import-review-controls';
import { getReviewStatusBadge } from '../status';

export function AssetReviewDetails({
  asset,
  coverage,
  sourceFields,
  siblings,
  resolveSourceValue,
  operations,
  onFieldResult,
  onExcludeFields,
  onMapField,
  onSetNoteDestination,
}: {
  asset: ReviewAsset;
  coverage?: SourceCoverage;
  sourceFields: SourceCoverage['fields'];
  siblings: ReviewAsset[];
  resolveSourceValue?: AssetReviewQueueProps['resolveSourceValue'];
  operations?: FieldOperationControls;
  onFieldResult?: (result: FieldOperationResult) => void;
  onExcludeFields?: ImportReviewControls['onExcludeFields'];
  onMapField?: (asset: ReviewAsset, targetField: string, sourceFieldId?: string) => void;
  onSetNoteDestination?: ImportReviewControls['onSetAssetNoteDestination'];
}) {
  const [openView, setOpenView] = useState<'issues' | 'included'>();
  const dismiss = () => setOpenView(undefined);
  const { schema, bindingIssues, note, notesPending, unresolved, issueCount } =
    getAssetReviewIssues(asset, sourceFields, siblings, coverage?.diagnostics);
  const mappingIssues = [...bindingIssues].filter(([key]) => key !== 'missing');
  const badgeStatus = getReviewStatusBadge(asset.status, issueCount > 0);
  const hasFieldActions = Boolean(
    operations &&
    onFieldResult &&
    asset.status !== 'excluded' &&
    ((asset.type === 'PLAIN-TEXT' && asset.plainTextValue) ||
      selectableSourceFields(asset, assetSourceFieldRows(asset, sourceFields, siblings), siblings)
        .length),
  );
  const canOpen = issueCount > 0 || hasFieldActions;
  const view = issueCount ? 'issues' : 'included';
  const open = canOpen && openView === view;
  useEffect(() => {
    if (!open) setOpenView(undefined);
  }, [open]);
  const title = `${asset.name} — ${issueCount ? 'Issues' : 'Included fields'}`;
  const acceptedWithIssues = asset.status === 'accepted' && issueCount > 0;
  const bodyHeader =
    acceptedWithIssues ? (
      <Box paddingHorizontal="m" borderBottomWidth={1} borderColor="gray10">
        <Text variant="bodySmall" color="gray" style={{ paddingBlock: theme.spacing.s }}>
          This asset is accepted.
        </Text>
      </Box>
    ) : undefined;
  const renderIssues = (selectableIds: ReadonlySet<string>, hasFieldActions = false) => {
    const remaining = unresolved.filter(({ id }) => !selectableIds.has(id));
    if (!bindingIssues.size && !notesPending && !remaining.length && hasFieldActions) {
      if (unresolved.length) return null;
      return (
        <Text variant="bodySmall" color="gray">
          These fields are already included in this asset. Select them only to split or reorganize
          them.
        </Text>
      );
    }
    return (
      <Box gap="m" className="asset-review-details-content">
        {bindingIssues.has('missing') && !unresolved.length ? (
          <Text variant="bodySmall" color="gray">
            Map a field to keep this asset, or exclude the asset.
          </Text>
        ) : null}
        {mappingIssues.length ? (
          <Box gap="xs">
            <Text variant="bodySmall" semibold accessibilityRole="heading">
              Fix field mappings
            </Text>
            {mappingIssues.map(([key, { message, sourceId }]) => {
              const source = sourceFields.find(({ id }) => id === sourceId);
              const field = schema.find(({ key: target }) => target === key);
              const label = source ? sourceFieldDisplayName(source.name) : (field?.label ?? 'Asset fields');
              const missing =
                !sourceId &&
                (field?.required ||
                  field?.validationError?.startsWith('Please fill in') ||
                  field?.validationError === 'Please select a file');

              return (
                <Box
                  key={key}
                  padding="s"
                  gap="xxs"
                  borderWidth={1}
                  borderColor="gray10"
                  borderRadius="s"
                >
                  <Box
                    flexDirection="row"
                    alignItems="center"
                    justifyContent="space-between"
                    gap="s"
                    flexWrap="wrap"
                  >
                    <Box flex={1} minWidth={0}>
                      <ProtectedSourceValue
                        key={source?.id}
                        fieldLabel={label}
                        sourceFieldId={source?.id}
                        resolveSourceValue={resolveSourceValue}
                      >
                        <Text variant="bodySmall" semibold style={{ flexShrink: 1 }}>
                          {label}
                        </Text>
                      </ProtectedSourceValue>
                    </Box>
                    <FieldIssueBadge
                      label={missing ? 'Missing field' : 'Invalid mapping'}
                      reason={message}
                    />
                  </Box>
                  <Text variant="bodySmall" color="danger120">
                    {message}
                  </Text>
                  {field && onMapField && field.candidates?.length ? (
                    <SourceFieldPicker
                      field={field}
                      compactWhenUnmapped
                      onChange={(sourceId) => onMapField(asset, key, sourceId)}
                    />
                  ) : null}
                </Box>
              );
            })}
          </Box>
        ) : null}
        {notesPending && note ? (
          <Box gap="xs">
            <Box
              flexDirection="row"
              alignItems="center"
              justifyContent="space-between"
              gap="s"
              flexWrap="wrap"
            >
              <Text variant="bodySmall" semibold accessibilityRole="heading">
                Imported notes
              </Text>
              <FieldIssueBadge
                label="Notes destination needed"
                reason={note.reason ?? 'Choose where to store the imported notes before continuing.'}
              />
            </Box>
            <Text variant="bodySmall">
              Choose a destination for the imported notes before you can continue.
            </Text>
            {onSetNoteDestination ? (
              <ChoiceGroup
                label="Notes destination for this asset"
                value={null}
                options={noteOptions.filter(
                  ({ value }) => note.publicAllowed || value === 'protected',
                )}
                onChange={(value) => onSetNoteDestination(asset, value)}
              />
            ) : null}
            {note.reason ? (
              <Text variant="bodySmall" color="gray">
                {note.reason}
              </Text>
            ) : null}
          </Box>
        ) : null}
        {remaining.length > 0 ? (
          <Box gap="s">
            <Text variant="bodySmall" semibold accessibilityRole="heading">
              Fields to review
            </Text>
            {remaining.map(({ id, name, reason }) => (
              <Box
                key={id}
                padding="s"
                gap="xxs"
                borderWidth={1}
                borderColor="gray10"
                borderRadius="s"
              >
                <Box
                  flexDirection="row"
                  alignItems="center"
                  justifyContent="space-between"
                  gap="s"
                  flexWrap="wrap"
                >
                  <Box flex={1} minWidth={0}>
                    <ProtectedSourceValue
                      fieldLabel={name}
                      sourceFieldId={sourceFields.find((field) => field.id === id)?.id}
                      resolveSourceValue={resolveSourceValue}
                    >
                      <Text variant="bodySmall" semibold style={{ flexShrink: 1 }}>
                        {name}
                      </Text>
                    </ProtectedSourceValue>
                  </Box>
                  <FieldIssueBadge {...unassignedFieldIssue} />
                </Box>
                <Text variant="bodySmall" color="gray">
                  {reason}
                </Text>
              </Box>
            ))}
          </Box>
        ) : null}
      </Box>
    );
  };
  const badge = (
    <Badge tone={badgeStatus.tone} icon={badgeStatus.icon}>
      {badgeStatus.label}
      {issueCount > 0 ? ` (${issueCount})` : null}
    </Badge>
  );
  if (!canOpen) return badge;

  return (
    <>
      <Tooltip
        content={
          issueCount > 0
            ? `${issueCount} ${issueCount === 1 ? 'issue' : 'issues'} to resolve`
            : 'View fields included in this asset'
        }
      >
        <button
          type="button"
          className="asset-review-issues-trigger"
          aria-label={issueCount ? 'View asset issues' : 'View included fields'}
          aria-haspopup="dialog"
          aria-expanded={open}
          onClick={() => setOpenView(view)}
        >
          {badge}
        </button>
      </Tooltip>
      {open ? (
        operations && onFieldResult ? (
          <SourceFieldResolver
            asset={asset}
            fields={sourceFields}
            siblings={siblings}
            resolveSourceValue={resolveSourceValue}
            operations={operations}
            title={title}
            issueFieldIds={issueCount ? new Set(unresolved.map(({ id }) => id)) : undefined}
            onDismiss={dismiss}
            onExcludeFields={onExcludeFields}
            renderIssues={renderIssues}
            bodyHeader={bodyHeader}
            onResult={(result) => {
              dismiss();
              onFieldResult(result);
            }}
          />
        ) : (
          <BaseModal
            visible
            title={title}
            titleIcon={<Icon name="circle-exclamation" size={20} label="" />}
            onDismiss={dismiss}
            bodyHeader={bodyHeader}
          >
            {renderIssues(new Set())}
          </BaseModal>
        )
      ) : null}
    </>
  );
}
