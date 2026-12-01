import { importDiagnosticCategory } from '@modules/import/domain/import-diagnostic';
import {
  useCallback,
  useEffect,
  useId,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
  type Ref,
} from 'react';
import {
  Badge,
  BaseModal,
  Box,
  Button,
  Card,
  Checkbox,
  ScrollableTabs,
  Icon,
  Text,
  Tooltip,
  theme,
} from '@main-components';
import { getAssetFieldDisplayName } from '@modules/_shared/domain/asset-field-display-name';
import type { ReviewAsset, ReviewBatchResult } from '../../types';
import {
  canMapFields,
  type FieldOperationControls,
  type FieldOperationPreview,
  type FieldOperationRequest,
} from '../../field-operations';
import { FieldOperationModal } from '../FieldOperationModal';
import { FieldSelectionActions } from '../FieldSelectionActions';
import { FieldIssueBadge, unassignedFieldIssue } from '../FieldIssueBadge';
import { SourceFilter } from './components/SourceFilter';
import type { SourceCoverage as Coverage } from '@modules/mapping/application/source-coverage';
import { useMarqueeSelection } from '@modules/_shared/ui/hooks/use-marquee-selection';
import { useModalSelectionShortcuts } from '../../hooks/use-modal-selection-shortcuts';
import { useReviewSelection } from '../../hooks/use-review-selection';
import {
  assetSourceFieldRows,
  selectableSourceFields,
  sourceFieldDisplayName,
  unassignedFieldsExplanation,
} from '../../source-field-coverage';
import { isNoteDestinationPending } from '../../review-blockers';
import './styles.css';

const fieldStatuses = {
  pending: 'Pending',
  invalid: 'Invalid',
  excluded: 'Excluded',
  mapped: 'Mapped',
};
const diagnosticStatuses = {
  unsupported: 'Unsupported',
  skipped: 'Skipped by parser',
  transformed: 'Transformed',
  metadata: 'Source metadata',
};
const fieldTones = {
  mapped: 'success',
  excluded: 'neutral',
  pending: 'warning',
  invalid: 'danger',
} as const;
const diagnosticTones = {
  unsupported: 'warning',
  skipped: 'warning',
  transformed: 'info',
  metadata: 'neutral',
} as const;
const pageSize = 20;

function displayStatus(status: Coverage['fields'][number]['status']): keyof typeof fieldStatuses {
  return status === 'protected' ? 'mapped' : status;
}

const originFor = (assets: ReviewAsset[]) => {
  const available = (asset: ReviewAsset) => asset.status !== 'excluded' && !asset.plainTextValue;
  return (
    assets.find((asset) => asset.ownsSourceDiagnostics && available(asset)) ??
    assets.find((asset) => asset.type !== 'PLAIN-TEXT' && available(asset)) ??
    assets.find(available)
  );
};

const entryKey = (sourceId?: string, nodeId?: string) => JSON.stringify([sourceId, nodeId]);

function countFields(fields: Coverage['fields']) {
  const counts = { pending: 0, invalid: 0, excluded: 0, mapped: 0 };
  for (const field of fields) counts[displayStatus(field.status)]++;
  return counts;
}

export function ImportCoverage({
  coverage,
  sourceNames,
  assetNames,
  reviewAssets,
  fieldOperations,
  onExcludeFields,
  onReviewMapping,
  recoveryRef,
}: {
  coverage: Coverage;
  recoveryRef?: Ref<(status: 'pending' | 'invalid') => void>;
  sourceNames: ReadonlyMap<string, string>;
  assetNames: ReadonlyMap<string, string>;
  reviewAssets?: ReviewAsset[];
  onReviewMapping?: (asset: ReviewAsset) => void;
  fieldOperations?: FieldOperationControls;
  onExcludeFields?: (ids: string[]) => ReviewBatchResult;
}) {
  const [expanded, setExpanded] = useState(false);
  const [hasOpenedIssues, setHasOpenedIssues] = useState(false);
  const [source, setSource] = useState('');
  const [requestedFilter, setFilter] = useState<'pending' | 'invalid' | ''>('');
  const hasAssetContext = reviewAssets !== undefined;
  const issueCountId = useId();
  const modalTitle = hasAssetContext ? 'Fields with issues' : 'Source field details';
  const [page, setPage] = useState(0);
  const [exclude, setExclude] = useState<string[]>([]);
  const [preview, setPreview] = useState<FieldOperationPreview>();
  const [operationError, setOperationError] = useState<string>();
  const openIssues = useCallback(() => {
    if (hasAssetContext) setHasOpenedIssues(true);
    setExpanded(true);
  }, [hasAssetContext]);
  useImperativeHandle(
    recoveryRef,
    () => (status) => {
      setSource('');
      setFilter(hasAssetContext ? '' : status);
      setPage(0);
      openIssues();
    },
    [hasAssetContext, openIssues],
  );
  const [result, setResult] = useState<string>();
  const sources = useMemo(() => {
    const names = new Map(sourceNames);
    for (const { sourceId } of coverage.fields) {
      if (sourceId && !names.has(sourceId)) names.set(sourceId, 'Source');
    }
    for (const { sourceId } of coverage.diagnostics) {
      if (sourceId && !names.has(sourceId)) names.set(sourceId, 'Source');
    }
    const occurrences = new Map<string, number>();
    return new Map(
      [...names].map(([id, name]) => {
        const occurrence = (occurrences.get(name) ?? 0) + 1;
        occurrences.set(name, occurrence);
        return [id, occurrence === 1 ? name : `${name} (${occurrence})`];
      }),
    );
  }, [coverage.fields, coverage.diagnostics, sourceNames]);
  const sourceFields = useMemo(
    () => (source ? coverage.fields.filter((field) => field.sourceId === source) : coverage.fields),
    [coverage.fields, source],
  );
  const sourceDiagnostics = useMemo(
    () =>
      source
        ? coverage.diagnostics.filter(({ sourceId }) => sourceId === source || !sourceId)
        : coverage.diagnostics,
    [coverage.diagnostics, source],
  );
  const counts = useMemo(() => countFields(coverage.fields), [coverage.fields]);
  const sourceCounts = useMemo(() => countFields(sourceFields), [sourceFields]);
  const reviewing = Boolean(fieldOperations || onExcludeFields);
  const { entryAssets, proposed, invalidMappings, pendingNotes } = useMemo(() => {
    const entryAssets = new Map<string, ReviewAsset[]>();
    const proposed = new Set<string>();
    const invalidMappings = new Map<string, Set<string>>();
    const pendingNotes = new Map<string, string>();
    const excludedFieldIds = new Set(
      coverage.fields.filter(({ status }) => status === 'excluded').map(({ id }) => id),
    );
    for (const asset of reviewAssets ?? []) {
      const key = entryKey(asset.sourceId, asset.sourceNodeId);
      const assets = entryAssets.get(key) ?? [];
      assets.push(asset);
      entryAssets.set(key, assets);
      if (asset.status === 'excluded') continue;
      if (isNoteDestinationPending(asset, excludedFieldIds)) {
        pendingNotes.set(asset.note.sourceFieldId, asset.note.reason ?? '');
      } else if (asset.note?.destination === 'asset-notes') {
        proposed.add(asset.note.sourceFieldId);
      }
      for (const { sourceFieldId, label, validationError } of asset.schemaFields ?? []) {
        if (!sourceFieldId) continue;
        if (validationError) {
          const reasons = invalidMappings.get(sourceFieldId) ?? new Set<string>();
          reasons.add(`${asset.name} · ${label}. ${validationError}`);
          invalidMappings.set(sourceFieldId, reasons);
        } else {
          proposed.add(sourceFieldId);
        }
      }
      if (!asset.schemaFields?.some(({ validationError }) => validationError)) {
        for (const { id } of asset.plainTextSources ?? []) proposed.add(id);
      }
    }
    return { entryAssets, proposed, invalidMappings, pendingNotes };
  }, [coverage.fields, reviewAssets]);

  const eligible = useMemo(
    () =>
      sourceFields.filter(
        ({ status, id }) => status === 'invalid' || (status === 'pending' && !proposed.has(id)),
      ),
    [sourceFields, proposed],
  );
  const visibleTabs = (
    [
      ['', 'All', sourceFields.length + sourceDiagnostics.length],
      ['pending', 'Pending', sourceCounts.pending],
      ['invalid', 'Invalid', sourceCounts.invalid],
    ] as const
  )
    .filter(([value, , count]) => !value || count > 0)
    .map(([value, label, count]) => ({
      value,
      label,
      count,
      accessibilityLabel: `Show ${label} fields`,
    }));
  const filter =
    !hasAssetContext && visibleTabs.some(({ value }) => value === requestedFilter)
      ? requestedFilter
      : '';
  useEffect(() => {
    if (filter === requestedFilter) return;
    setFilter('');
    setPage(0);
  }, [filter, requestedFilter]);
  const filteredEligible = useMemo(() => {
    if (!filter) return eligible;
    return eligible.filter((field) => field.status === filter);
  }, [eligible, filter]);
  const selection = useReviewSelection(eligible, filteredEligible);
  const { replace: replaceSelection } = selection;
  useEffect(() => {
    if (!source || sources.has(source)) return;
    setSource('');
    setPage(0);
    setResult(undefined);
    setOperationError(undefined);
    replaceSelection([]);
  }, [source, sources, replaceSelection]);
  const eligibility = useRef(eligible);
  useEffect(() => {
    if (eligibility.current === eligible) return;
    const stillEligible = new Set(eligible.map(({ id }) => id));
    if (eligibility.current.some(({ id }) => !stillEligible.has(id))) {
      selection.replace(selection.selectedIds);
    }
    eligibility.current = eligible;
  });
  const filteredIds = filteredEligible.map(({ id }) => id);
  const selectedInFilter = filteredIds.filter((id) => selection.selectedIdsSet.has(id)).length;
  const selectAllLabel =
    filteredIds.length === 1 ? 'Select field' : `Select all ${filteredIds.length} fields`;
  const allSelected = filteredIds.length > 0 && selectedInFilter === filteredIds.length;
  const marquee = useMarqueeSelection({
    selectedIds: selection.selectedIds,
    onSelect: selection.replace,
    resetKey: JSON.stringify([source, filter, page]),
    rowSelector: '[data-coverage-field-id]',
    getRowIds: (row) => (row.dataset.coverageFieldId ? [row.dataset.coverageFieldId] : []),
  });
  useModalSelectionShortcuts({
    enabled: expanded && reviewing && !exclude.length && !preview,
    title: modalTitle,
    canSelectAll: filteredIds.length > 0,
    canClear: selection.selectedIds.length > 0 || marquee.rectangle !== null,
    onSelectAll: () => selection.replace([...new Set([...selection.selectedIds, ...filteredIds])]),
    onClear: () => {
      marquee.cancel();
      selection.replace([]);
    },
  });
  const details = useMemo(() => {
    if (!expanded) return [];
    const matching = hasAssetContext
      ? eligible
      : sourceFields.filter((field) => !filter || displayStatus(field.status) === filter);
    const fields = matching.map((field) => ({
      reviewTargets: (entryAssets.get(entryKey(field.sourceId, field.nodeId)) ?? []).filter(
        (asset) =>
          asset.status !== 'excluded' &&
          (asset.schemaFields?.some(({ sourceFieldId }) => sourceFieldId === field.id) ||
            asset.plainTextSources?.some(({ id }) => id === field.id) ||
            field.destinations.some(
              ({ assetId }) => assetId === asset.id || asset.destinationAssetIds?.includes(assetId),
            ) ||
            (asset.note?.sourceFieldId === field.id &&
              !isNoteDestinationPending(asset, new Set()))),
      ),
      id: field.id,
      actionable: field.status === 'pending' || field.status === 'invalid',
      name: sourceFieldDisplayName(field.name),
      entry:
        field.nodeName ||
        originFor(entryAssets.get(entryKey(field.sourceId, field.nodeId)) ?? [])?.name ||
        entryAssets.get(entryKey(field.sourceId, field.nodeId))?.[0]?.name ||
        'Entry unavailable',
      source: sources.get(field.sourceId) ?? 'Source',
      status: fieldStatuses[displayStatus(field.status)],
      issue: !hasAssetContext
        ? undefined
        : field.status === 'invalid' || invalidMappings.has(field.id)
          ? {
              label: 'Invalid mapping',
              reason: invalidMappings.get(field.id)
                ? [...invalidMappings.get(field.id)!].join(' ')
                : 'This field is assigned to a destination with an invalid mapping. Review the destination or exclude the field.',
            }
          : pendingNotes.has(field.id)
            ? {
                label: 'Notes destination needed',
                reason: [
                  pendingNotes.get(field.id),
                  'Choose a destination for the imported notes or exclude the field.',
                ].filter(Boolean).join(' '),
              }
            : unassignedFieldIssue,
      tone: hasAssetContext ? ('danger' as const) : fieldTones[displayStatus(field.status)],
      destinations: [
        ...new Set(
          field.destinations.map(({ assetId, fieldId }) => {
            const asset = assetNames.get(assetId);
            const field = getAssetFieldDisplayName(fieldId);
            return asset ? `${asset} · ${field}` : field;
          }),
        ),
      ],
    }));
    return hasAssetContext || filter
      ? fields
      : [
          ...sourceDiagnostics.map((diagnostic, index) => ({
            id: `diagnostic:${diagnostic.sourceId}:${index}`,
            name: diagnostic.message,
            source: sources.get(diagnostic.sourceId) ?? 'Source',
            status: diagnosticStatuses[importDiagnosticCategory(diagnostic)],
            tone: diagnosticTones[importDiagnosticCategory(diagnostic)],
            count: diagnostic.count,
          })),
          ...fields,
        ];
  }, [
    expanded,
    sourceFields,
    eligible,
    hasAssetContext,
    sourceDiagnostics,
    filter,
    sources,
    assetNames,
    entryAssets,
    invalidMappings,
    pendingNotes,
  ]);
  const currentPage = Math.min(page, Math.max(0, Math.ceil(details.length / pageSize) - 1));
  const summarizedDiagnostics = coverage.diagnostics.reduce(
    (summary, diagnostic) => {
      summary[importDiagnosticCategory(diagnostic)] += diagnostic.count;
      return summary;
    },
    { unsupported: 0, skipped: 0, transformed: 0, metadata: 0 },
  );
  const selectedFields = eligible.filter(({ id }) => selection.selectedIdsSet.has(id));
  const selectedByEntry = new Map<string, Coverage['fields']>();
  for (const field of selectedFields) {
    const key = entryKey(field.sourceId, field.nodeId);
    const fields = selectedByEntry.get(key) ?? [];
    fields.push(field);
    selectedByEntry.set(key, fields);
  }
  const selectedEntries = [...selectedByEntry].map(([key, fields]) => {
    const assets = entryAssets.get(key) ?? [];
    const origin = originFor(assets);
    return { fields, origin, assets };
  });
  const unavailableEntry = selectedEntries.find(({ fields, origin, assets }) => {
    if (!origin) return true;
    const availableIds = new Set(
      selectableSourceFields(origin, assetSourceFieldRows(origin, fields, assets), assets).map(
        ({ id }) => id,
      ),
    );
    return fields.some(({ id, status }) => status !== 'pending' || !availableIds.has(id));
  });
  const canOrganize = !unavailableEntry;
  const organizeUnavailable = unavailableEntry?.origin
    ? 'Some selected fields already have a destination or are unavailable. Select fields without a destination to create an asset or map the fields.'
    : 'A selected entry has no available asset. Clear it from the selection to continue.';
  const canMove = selectedEntries.every(({ origin }) => origin && canMapFields(origin));
  const startOperation = (action: FieldOperationRequest['action']) => {
    if (
      !fieldOperations ||
      !selectedFields.length ||
      !canOrganize ||
      (action === 'move' && !canMove)
    )
      return;
    setOperationError(undefined);
    setResult(undefined);
    const entries = [];
    for (const { fields, origin } of selectedEntries) {
      if (!origin) {
        const { sourceId, name, nodeName } = fields[0];
        setOperationError(
          `No available asset for ${nodeName || `the entry containing “${sourceFieldDisplayName(name)}”`} · ${sources.get(sourceId) ?? 'Source'}.`,
        );
        return;
      }
      entries.push({
        sourceAssetId: origin.id,
        fieldIds: fields.map(({ id }) => id),
        targetAssetId: action === 'move' ? origin.id : undefined,
      });
    }
    setExpanded(false);
    marquee.cancel();
    setPreview(
      fieldOperations.preview({
        action,
        sourceAssetId: entries[0].sourceAssetId,
        fieldIds: selectedFields.map(({ id }) => id),
        entries,
      }),
    );
  };
  const dismissDetails = () => {
    setExpanded(false);
    setSource('');
    setPage(0);
    setExclude([]);
    setOperationError(undefined);
    marquee.cancel();
    selection.replace([]);
  };
  const confirmExclusion = () => {
    if (!onExcludeFields) return;
    const { changedIds } = onExcludeFields(exclude);
    setResult(undefined);
    if (changedIds.length) dismissDetails();
    else {
      setExclude([]);
      setOperationError('The selected fields could not be excluded.');
    }
  };

  const fieldIssueCount = eligible.length;
  if (hasAssetContext) {
    if (!fieldIssueCount && !result && !operationError && !expanded && !preview) return null;
  } else if (!coverage.fields.length && !coverage.diagnostics.length) {
    return null;
  }
  const invalidIssueCount = eligible.filter(({ id, status }) =>
    status === 'invalid' || invalidMappings.has(id),
  ).length;
  const issueExplanation = eligible.some(({ id }) => pendingNotes.has(id))
    ? 'Use each field’s badge to see what happened and how to resolve it before you continue.'
    : invalidIssueCount
    ? invalidIssueCount === fieldIssueCount
      ? 'These fields have invalid mappings. Fix the mappings or exclude the fields before you can continue.'
      : 'Map fields within their assets or create assets for them, and fix invalid mappings. You can also exclude fields before you continue.'
    : unassignedFieldsExplanation;
  const undoFieldChanges = () => {
    if (!fieldOperations) return;
    const outcome = fieldOperations.undo();
    if (outcome.success) {
      setResult(outcome.message);
      setOperationError(undefined);
    } else {
      setOperationError(outcome.message);
    }
  };
  const summary = [
    ...(Object.keys(counts) as (keyof typeof fieldStatuses)[])
      .filter(
        (status) => counts[status] || (!reviewing && status !== 'pending' && status !== 'invalid'),
      )
      .map((status) => ({
        label: `${counts[status]} ${fieldStatuses[status].toLowerCase()}`,
        tone: fieldTones[status],
      })),
    ...(Object.keys(summarizedDiagnostics) as (keyof typeof diagnosticStatuses)[])
      .filter((kind) => summarizedDiagnostics[kind] && (!reviewing || kind !== 'transformed'))
      .map((kind) => ({
        label: `${summarizedDiagnostics[kind]} ${diagnosticStatuses[kind].toLowerCase()}`,
        tone: diagnosticTones[kind],
      })),
  ];
  const Wrapper = hasAssetContext ? Box : Card;
  return (
    <Wrapper
      {...(!hasAssetContext && { paddingHorizontal: 's', paddingVertical: 'xs' })}
      gap="xs"
      className={hasAssetContext ? 'importer-field-issues' : 'importer-coverage-card'}
    >
      {hasAssetContext ? (
        fieldIssueCount ? (
          <Box flexDirection="row" justifyContent="flex-end">
            <button
              type="button"
              className="asset-review-issues-trigger"
              aria-label="View source field details"
              aria-describedby={issueCountId}
              aria-haspopup="dialog"
              aria-expanded={expanded}
              onClick={openIssues}
            >
              <Badge id={issueCountId} tone="danger">
                {`${fieldIssueCount} field ${fieldIssueCount === 1 ? 'issue' : 'issues'}`}
                {!hasOpenedIssues ? (
                  <Text
                    className="asset-review-issues-cue"
                    aria-hidden={true}
                    style={{ display: 'inline-block', marginInlineStart: theme.spacing.xs }}
                  >
                    <Icon name="arrow-right" size={12} color={theme.colors.danger120} label="" />
                  </Text>
                ) : null}
              </Badge>
            </button>
          </Box>
        ) : null
      ) : (
        <Box flexDirection="row" alignItems="flex-start" gap="xs">
          <Box
            className="importer-coverage-summary"
            flexDirection="row"
            alignItems="center"
            flexWrap="wrap"
            gap="xs"
          >
            <Text variant="bodySmall" semibold className="importer-coverage-caption">
              {reviewing ? 'Source field coverage' : 'Planned source field coverage'}
            </Text>
            {summary.map(({ label, tone }) => (
              <Badge key={label} tone={tone} size="sm">
                {label}
              </Badge>
            ))}
            {!summary.length ? (
              <Text variant="bodySmall" color="gray">
                View source transformations.
              </Text>
            ) : null}
          </Box>
          <Box style={{ flexShrink: 0 }}>
            <Button
              title="Details"
              accessibilityLabel="View source field details"
              variant="plain"
              size="sm"
              minHeight={24}
              onPress={() => {
                setFilter('');
                setPage(0);
                setExpanded(true);
              }}
            />
          </Box>
        </Box>
      )}
      {(result || (hasAssetContext && operationError)) && !expanded ? (
        <Box role="status" flexDirection="row" alignItems="center" flexWrap="wrap" gap="xs">
          {result ? (
            <Text variant="bodySmall" className="importer-coverage-feedback">
              {result}
            </Text>
          ) : null}
          {hasAssetContext && operationError ? (
            <Text variant="bodySmall" color="danger120" role="alert">
              {operationError}
            </Text>
          ) : null}
        </Box>
      ) : null}
      {preview && fieldOperations ? (
        <FieldOperationModal
          initialPreview={preview}
          fields={selectedFields}
          targets={reviewAssets ?? []}
          sourceNames={sources}
          operations={fieldOperations}
          onDismiss={() => {
            setPreview(undefined);
            setSource('');
            setPage(0);
            selection.replace([]);
          }}
          onResult={({ message }) => {
            setPreview(undefined);
            setSource('');
            setPage(0);
            setResult(message.startsWith('Fields organized.') ? undefined : message);
            selection.replace([]);
          }}
        />
      ) : (
        <BaseModal
          scrollBody={false}
          visible={expanded}
          title={
            exclude.length
              ? `Exclude ${exclude.length} unresolved ${exclude.length === 1 ? 'field' : 'fields'}?`
              : modalTitle
          }
          titleIcon={<Icon name={exclude.length ? 'ban' : 'list'} size={20} label="" />}
          onDismiss={dismissDetails}
          footer={
            exclude.length ? (
              <Box flexDirection="row" gap="s">
                <Button title="Cancel" variant="plain" onPress={() => setExclude([])} />
                <Button title="Confirm exclusion" color="danger" onPress={confirmExclusion} />
              </Box>
            ) : reviewing ? (
              <FieldSelectionActions
                count={selectedFields.length}
                canMove={canMove}
                canOrganize={canOrganize}
                organizeUnavailable={organizeUnavailable}
                canExclude={selectedFields.length > 0}
                moveUnavailable="Each selected asset needs an available field to map"
                onClear={() => {
                  setOperationError(undefined);
                  selection.replace([]);
                }}
                onStart={fieldOperations ? startOperation : undefined}
                onExclude={
                  onExcludeFields ? () => setExclude(selectedFields.map(({ id }) => id)) : undefined
                }
              />
            ) : undefined
          }
        >
          {exclude.length ? (
            <Text variant="bodyRegular" color="gray">
              These fields will be left out of the staged plans.
            </Text>
          ) : (
            <Box gap="s" className="importer-coverage-body">
              {hasAssetContext ? (
                fieldIssueCount ? (
                  <Text variant="bodySmall" color="gray" style={{ marginBottom: theme.spacing.s }}>
                    {issueExplanation}
                  </Text>
                ) : null
              ) : (
                <>
                  <SourceFilter
                    sources={sources}
                    value={source}
                    onChange={(value) => {
                      setSource(value);
                      setPage(0);
                      setResult(undefined);
                      setOperationError(undefined);
                      marquee.cancel();
                      selection.replace([]);
                    }}
                  />
                  <ScrollableTabs
                    label="Filter source fields"
                    tabs={visibleTabs}
                    value={filter}
                    onChange={(value) => {
                      setFilter(value);
                      setPage(0);
                    }}
                  />
                </>
              )}
              {eligible.length && reviewing ? (
                <Box flexDirection="row" justifyContent="space-between" alignItems="center" gap="s">
                  {filteredIds.length ? (
                    <Box flexDirection="row" alignItems="center" gap="s">
                      <Checkbox
                        aria-label={
                          hasAssetContext ? selectAllLabel : `${selectAllLabel} in this filter`
                        }
                        checked={allSelected}
                        mixed={!allSelected && selectedInFilter > 0}
                        readOnly
                        onClick={() => selection.toggleGroup(filteredIds)}
                      />
                      <Text variant="bodySmall">{selectAllLabel}</Text>
                    </Box>
                  ) : null}
                  <Tooltip content="Drag from the list margin to select fields. Ctrl/Cmd+drag adds fields. Ctrl/Cmd+click toggles individual fields, Shift+click selects a range, and Ctrl/Cmd+A selects all visible fields. Escape clears the selection.">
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
              {operationError ? (
                <Text variant="bodySmall" color="danger120" role="alert">
                  {operationError}
                </Text>
              ) : null}
              {result || fieldOperations?.canUndo ? (
                <Box flexDirection="row" alignItems="center" flexWrap="wrap" gap="xs">
                  {result ? (
                    <Text variant="bodySmall" role="status">
                      {result}
                    </Text>
                  ) : null}
                  {fieldOperations?.canUndo ? (
                    <Button
                      title="Undo field changes"
                      size="sm"
                      variant="plain"
                      onPress={undoFieldChanges}
                    />
                  ) : null}
                </Box>
              ) : null}
              <Box
                ref={marquee.setContainerRef}
                className="importer-coverage-details"
                gap="xs"
                tabIndex={0}
                role="region"
                aria-label={modalTitle}
              >
                {details
                  .slice(currentPage * pageSize, (currentPage + 1) * pageSize)
                  .map((detail) => (
                    <Box
                      key={detail.id}
                      flexDirection="row"
                      alignItems="flex-start"
                      gap="s"
                      padding="s"
                      borderWidth={1}
                      borderRadius="s"
                      borderColor="gray10"
                      backgroundColor={
                        selection.selectedIdsSet.has(detail.id) ? 'gray5' : undefined
                      }
                      dataSet={
                        reviewing && 'actionable' in detail && detail.actionable
                          ? { coverageFieldId: detail.id }
                          : undefined
                      }
                      onClick={(event: React.MouseEvent) => {
                        if (
                          reviewing &&
                          'actionable' in detail &&
                          detail.actionable &&
                          (event.ctrlKey || event.metaKey || event.shiftKey)
                        )
                          selection.toggle(detail.id, event.shiftKey);
                      }}
                    >
                      {reviewing ? (
                        <Box width={18} style={{ flexShrink: 0, paddingTop: 1 }}>
                          {'actionable' in detail && detail.actionable ? (
                            <Checkbox
                              aria-label={`${detail.name} from ${detail.source}`}
                              checked={selection.selectedIdsSet.has(detail.id)}
                              readOnly
                              onClick={(event) => selection.toggle(detail.id, event.shiftKey)}
                            />
                          ) : null}
                        </Box>
                      ) : null}
                      <Box flex={1} minWidth={0} gap="xxs">
                        <Text variant="bodySmall" semibold>
                          {detail.name}
                        </Text>
                        <Box
                          ref={(element) =>
                            element?.setAttribute('title', element.textContent ?? '')
                          }
                        >
                          <Text
                            variant="bodySmall"
                            color="gray"
                            className="importer-coverage-metadata"
                          >
                            {'entry' in detail ? `${detail.entry} · ` : ''}
                            {detail.source}
                            {'count' in detail && detail.count > 1
                              ? ` · ${detail.count} found`
                              : ''}
                          </Text>
                        </Box>
                        {'destinations' in detail && detail.destinations.length ? (
                          <Text variant="xSmall" color="gray">
                            {detail.destinations.join(' · ')}
                          </Text>
                        ) : null}
                      </Box>
                      <Box alignItems="flex-end" gap="xs" style={{ flexShrink: 0 }}>
                        {'issue' in detail && detail.issue ? (
                          <FieldIssueBadge {...detail.issue} />
                        ) : (
                          <Badge tone={detail.tone} size="sm">
                            {detail.status}
                          </Badge>
                        )}
                        {onReviewMapping && 'reviewTargets' in detail
                          ? detail.reviewTargets.map((asset) => (
                              <Button
                                key={asset.id}
                                title={
                                  detail.reviewTargets.length > 1
                                    ? `Review ${asset.name}`
                                    : 'Review mapping'
                                }
                                size="sm"
                                variant="plain"
                                onPress={() => {
                                  setExpanded(false);
                                  marquee.cancel();
                                  selection.replace([]);
                                  onReviewMapping(asset);
                                }}
                              />
                            ))
                          : null}
                      </Box>
                    </Box>
                  ))}
                {!details.length ? (
                  <Text variant="bodySmall" color="gray">
                    {hasAssetContext
                      ? 'No field issues remain.'
                      : 'No source fields match this filter.'}
                  </Text>
                ) : null}
              </Box>
              {!hasAssetContext || details.length > pageSize ? (
                <Box flexDirection="row" gap="s">
                  <Button
                    title="Previous fields"
                    variant="plain"
                    size="sm"
                    disabled={currentPage === 0}
                    onPress={() => setPage(currentPage - 1)}
                  />
                  <Button
                    title="More fields"
                    variant="plain"
                    size="sm"
                    disabled={(currentPage + 1) * pageSize >= details.length}
                    onPress={() => setPage(currentPage + 1)}
                  />
                </Box>
              ) : null}
            </Box>
          )}
        </BaseModal>
      )}
    </Wrapper>
  );
}
