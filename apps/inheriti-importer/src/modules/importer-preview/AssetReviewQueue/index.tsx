import {
  Box,
  Button,
  FilterChip,
  Icon,
  NoItemsPlaceholder,
  Stack,
  Text,
  Tooltip,
} from '@main-components';
import {
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent,
} from 'react';
import { Snackbar } from '@modules/_shared/ui/components/Base/Snackbar';
import { useNotify } from '@modules/_shared/ui/hooks/use-notify';
import { useMarqueeSelection } from '@modules/_shared/ui/hooks/use-marquee-selection';
import { AssetRow } from './components/AssetRow';
import { Inspector } from './components/Inspector';
import { ReviewGroupRow } from './components/ReviewGroupRow';
import { ReviewSelectionCard } from './components/ReviewSelectionCard';
import { ReviewSourceToolbar } from './components/ReviewSourceToolbar';
import { exceptionFilters, isPending, statusFilters, useReviewList } from './hooks/use-review-list';
import { useReviewSelection } from './hooks/use-review-selection';
import { flattenReviewTree, indexReviewTree, type ReviewRow } from './review-tree';
import {
  canReviewAsset,
  type AssetReviewQueueProps,
  type ReviewAsset,
  type ReviewBatchAction,
  type ReviewBatchResult,
} from './types';
import { ImportCoverage } from './components/ImportCoverage';
import { NotesDestination } from './components/NotesDestination';
import type { FieldOperationResult, MappedFieldFocus } from './field-operations';
import type { ImportReviewControls } from './import-review-controls';
import { getReviewBlockers, isNoteDestinationPending } from './review-blockers';
import { AssetViewPicker } from '../AssetViewPicker';
import './styles.css';

export type {
  AssetReviewQueueProps,
  AssetReviewStatus,
  ReviewAsset,
  ReviewAssetField,
  ReviewAssetSourceCandidate,
  ReviewBatchResult,
  ReviewRecoveryHandle,
} from './types';

const pageSize = 100;
const editable =
  'input:not([type="checkbox"]), textarea, select, [contenteditable="true"], [role="textbox"]';
const inspectorControls =
  'a, button, input, select, textarea, label, summary, [role="button"], [role="link"], [role="menu"], [contenteditable], .asset-schema-field-row, .asset-metadata-section';

function reviewMessage(count: number, label: string, skipped = 0) {
  const changed = count ? `${count} asset${count === 1 ? '' : 's'} ${label}` : '';
  return [changed, skipped ? `${skipped} skipped` : ''].filter(Boolean).join(' · ');
}

export function AssetReviewQueue({
  assets,
  recoveryRef,
  readyToSelect,
  onContinue,
  onNoticeVisibleChange,
  sourceFiles,
  selectedId,
  onSelect,
  onAction,
  onAcceptAllEligible,
  onUndoAcceptAll,
  onReviewAssets,
  onUndoReviewBatch,
  canUndoReviewBatch,
  autoAdvance = true,
  resolveSourceValue,
  onMapField,
  onEditPlainText,
  preservation,
}: AssetReviewQueueProps & {
  preservation?: ImportReviewControls;
  readyToSelect?: boolean;
  onContinue?: () => void;
  onNoticeVisibleChange?: (visible: boolean) => void;
}) {
  const {
    source,
    setSource,
    search,
    setSearch,
    filter,
    setFilter,
    exception,
    setException,
    sources,
    counts,
    canShowTree,
    visible,
    exceptionCounts,
    issueAssetIds,
  } = useReviewList(assets, sourceFiles, preservation?.coverage);
  const assetListTitle =
    exception === 'issues'
      ? 'Assets with issues'
      : (exceptionFilters.find(([value]) => value === exception)?.[1] ?? 'Assets');
  const reviewComplete = filter === 'review' && counts.review === 0 && counts.accepted > 0;
  const availableExceptionFilters = exceptionFilters.filter(
    ([value]) => exceptionCounts[value] > 0,
  );
  const coverage = preservation?.coverage;
  const allNoteSources = preservation?.noteSources;
  const setSourceNoteDestination = preservation?.onSetSourceNoteDestination;
  const {
    noteSources,
    noteCount,
    noteDestination,
    effectiveNoteDestination,
    needsNoteDestination,
    hasMixedDestinations,
  } = useMemo(() => {
    const noteSources =
      allNoteSources?.filter((entry) => source === 'all' || entry.sourceId === source) ?? [];
    const noteCount = noteSources.reduce((count, entry) => count + entry.fieldCount, 0);
    const noteDestination = noteSources.every(
      (entry) => entry.destination === noteSources[0]?.destination,
    )
      ? (noteSources[0]?.destination ?? null)
      : null;
    const excludedSourceFields = new Set(
      coverage?.fields.filter(({ status }) => status === 'excluded').map(({ id }) => id),
    );
    const activeNotes = assets.flatMap((asset) =>
      (source === 'all' || asset.sourceId === source) &&
      asset.note &&
      !excludedSourceFields.has(asset.note.sourceFieldId)
        ? [asset.note]
        : [],
    );
    const needsNoteDestination = assets.some(
      (asset) =>
        (source === 'all' || asset.sourceId === source) &&
        isNoteDestinationPending(asset, excludedSourceFields),
    );
    const effectiveDestinations = new Set(activeNotes.map(({ destination }) => destination));
    const resolvedNoteIds = new Set(activeNotes.map(({ sourceFieldId }) => sourceFieldId));
    const nativeNoteIds = new Set(noteSources.flatMap(({ fieldIds }) => fieldIds ?? []));
    const isUnresolvedNote = (id: string) =>
      nativeNoteIds.has(id) && !resolvedNoteIds.has(id) && !excludedSourceFields.has(id);
    const addDestination = (key: string) => {
      if (key === 'meta.notes') effectiveDestinations.add('asset-notes');
      else if (key.startsWith('secret.')) effectiveDestinations.add('protected');
      else return false;
      return true;
    };
    for (const field of coverage?.fields ?? []) {
      if (!isUnresolvedNote(field.id)) continue;
      for (const { fieldId, valid } of field.destinations) {
        if (valid !== false && addDestination(fieldId)) resolvedNoteIds.add(field.id);
      }
    }
    if ([...nativeNoteIds].some(isUnresolvedNote)) {
      for (const asset of assets) {
        if (asset.status === 'excluded') continue;
        for (const field of asset.schemaFields ?? []) {
          if (field.validationError) continue;
          if (field.sourceFieldId && isUnresolvedNote(field.sourceFieldId))
            addDestination(field.key);
          if (
            field.key === 'secret.text' &&
            asset.plainTextSources?.some(({ id }) => isUnresolvedNote(id))
          )
            addDestination(field.key);
        }
      }
    }
    return {
      noteSources,
      noteCount,
      noteDestination,
      effectiveNoteDestination: effectiveDestinations.values().next().value ?? noteDestination,
      needsNoteDestination,
      hasMixedDestinations: effectiveDestinations.size > 1,
    };
  }, [allNoteSources, assets, coverage, source]);
  const assetNames = useMemo(
    () => new Map(assets.map((asset) => [asset.id, asset.name])),
    [assets],
  );
  const openCoverage = useRef<(status: 'pending' | 'invalid') => void>(null);
  const openNotes = useRef<() => void>(null);
  const [openGlobalNotes, setOpenGlobalNotes] = useState(false);
  const [view, setView] = useState<'list' | 'tree'>('list');
  const [page, setPage] = useState(0);
  const [openFolders, setOpenFolders] = useState<Set<string>>(() => new Set());
  const [localInspectedId, setLocalInspectedId] = useState<string>();
  const [revealId, setRevealId] = useState<string>();
  const { notification, notify, dismiss, pause, resume } = useNotify();
  const guidanceKind = onContinue ? 'continue' : readyToSelect ? 'select' : undefined;
  const [dismissedGuidance, setDismissedGuidance] = useState<typeof guidanceKind>();
  useEffect(() => setDismissedGuidance(undefined), [guidanceKind]);
  const [fieldError, setFieldError] = useState<string>();
  const [noticeAssetId, setNoticeAssetId] = useState<string>();
  const fieldOperations = preservation?.fieldOperations;
  const undoCommands = useRef({ fieldOperations, onUndoReviewBatch, onUndoAcceptAll, exception });
  useLayoutEffect(() => {
    undoCommands.current = { fieldOperations, onUndoReviewBatch, onUndoAcceptAll, exception };
  });
  const hasBatchUndo = useRef(Boolean(canUndoReviewBatch));
  const undoReviewBatch = useCallback(() => {
    const result: ReviewBatchResult | void = undoCommands.current.onUndoReviewBatch?.();
    hasBatchUndo.current = false;
    const message = result
      ? reviewMessage(result.changedIds.length, 'restored', result.skippedIds.length)
      : 'Review changes undone.';
    notify({ message: message || 'No review changes to undo.' });
  }, [notify]);
  const [pendingInspection, setPendingInspection] = useState<{
    ids: string[];
    focus?: 'selection';
    preserveFilters?: boolean;
    fromFieldNotice?: boolean;
    mappedFields?: MappedFieldFocus[];
  }>();
  const [focusRevealedRow, setFocusRevealedRow] = useState<'inspect' | 'selection'>();
  const [mappedFieldFocus, setMappedFieldFocus] = useState<MappedFieldFocus>();
  const clearMappedFieldFocus = useCallback(() => setMappedFieldFocus(undefined), []);

  const treeActive = view === 'tree' && canShowTree;
  const tree = useMemo(
    () => (treeActive ? indexReviewTree(visible, source === 'all', sources) : undefined),
    [treeActive, visible, source, sources],
  );
  const rows = useMemo<ReviewRow[]>(
    () =>
      tree
        ? flattenReviewTree(tree.root, openFolders)
        : visible.map((asset) => ({ key: asset.id, asset, depth: 0 })),
    [tree, openFolders, visible],
  );
  const lastPage = Math.max(0, Math.ceil(rows.length / pageSize) - 1);
  const currentPage = Math.min(page, lastPage);
  const firstRow = currentPage * pageSize;
  const endRow = Math.min(firstRow + pageSize, rows.length);
  const navigableAssets = useMemo(
    () =>
      tree
        ? flattenReviewTree(tree.root, new Set([...tree.paths.values()].flat())).flatMap((row) =>
            'asset' in row ? [row.asset] : [],
          )
        : visible,
    [tree, visible],
  );
  const rangeAssets = useMemo(
    () => (tree ? rows.flatMap((row) => ('asset' in row ? [row.asset] : [])) : visible),
    [rows, tree, visible],
  );
  const selection = useReviewSelection(navigableAssets, rangeAssets);
  const bulkEnabled = Boolean(onReviewAssets);
  const selected =
    visible.find((asset) => asset.id === (selectedId ?? localInspectedId)) ?? navigableAssets[0];
  useLayoutEffect(() => {
    if (!openGlobalNotes) return;
    setOpenGlobalNotes(false);
    if (source === 'all') openNotes.current?.();
  }, [openGlobalNotes, source]);
  const recovery = {
    showExcluded() {
      changeFilter(() => {
        setFilter('excluded');
        setSource('all');
        setSearch('');
        setException(undefined);
      });
      marquee.containerRef.current?.focus({ preventScroll: true });
    },
    resolve(selectAllPending = false) {
      const blockers = getReviewBlockers(assets, preservation?.coverage);
      if (
        blockers.pendingNoteCount &&
        setSourceNoteDestination &&
        preservation?.noteSources.length
      ) {
        setSource('all');
        setOpenGlobalNotes(true);
      } else if (blockers.undecidedCount) {
        const withIssues = assets.find(({ id }) => issueAssetIds.has(id));
        if (withIssues) {
          changeFilter(() => {
            setSearch('');
            setFilter('all');
            setException('issues');
            setSource('all');
          });
          setPendingInspection({ ids: [withIssues.id] });
          return;
        }
        if (blockers.invalidFieldCount || blockers.pendingFieldCount) {
          openCoverage.current?.(blockers.invalidFieldCount ? 'invalid' : 'pending');
          return;
        }
        const next = assets.find(isPending);
        if (!next) return;
        setSearch('');
        if (selectAllPending && bulkEnabled) {
          selection.replace(assets.filter(isPending).map(({ id }) => id));
        } else if (filter !== 'review') {
          selection.replace([]);
        }
        setFilter('review');
        setException(undefined);
        setSource('all');
        setPendingInspection({ ids: [next.id], focus: bulkEnabled ? 'selection' : undefined });
      } else if (blockers.invalidFieldCount || blockers.pendingFieldCount) {
        openCoverage.current?.(blockers.invalidFieldCount ? 'invalid' : 'pending');
      }
    },
  };
  useImperativeHandle(recoveryRef, () => recovery);
  const selectedAssets = useMemo(
    () => navigableAssets.filter((asset) => selection.selectedIdsSet.has(asset.id)),
    [navigableAssets, selection.selectedIdsSet],
  );
  const selectionGuideVisible =
    guidanceKind === 'select' && guidanceKind !== dismissedGuidance && !selectedAssets.length;
  const onboarding = selectionGuideVisible
    ? {
        message: 'Almost there! Accept what you want to import and exclude the rest.',
        action: {
          label: 'Select all pending assets',
          onPress: () => recovery.resolve(true),
        },
      }
    : guidanceKind === 'continue' && guidanceKind !== dismissedGuidance && onContinue
      ? {
          message: 'Your assets are ready to import. Continue to organise them into draft plans.',
          action: { label: 'Continue to create plans', onPress: onContinue },
        }
      : null;
  useLayoutEffect(() => {
    if (readyToSelect && exception === 'invalid' && exceptionCounts.invalid === 0)
      setException(undefined);
  }, [readyToSelect, exception, exceptionCounts.invalid, setException]);
  const guidanceVisible = Boolean(onboarding);
  const [supersededFeedback, setSupersededFeedback] = useState<typeof notification>(null);
  useLayoutEffect(() => {
    if (guidanceVisible || !notification) setSupersededFeedback(notification);
  }, [guidanceVisible, notification]);
  const feedback = notification === supersededFeedback ? null : notification;
  const noticeVisible = Boolean(feedback || onboarding);
  useLayoutEffect(() => onNoticeVisibleChange?.(noticeVisible), [noticeVisible, onNoticeVisibleChange]);
  const selectedReviewActions = {
    accept: selectedAssets.some((asset) => canReviewAsset('accept', asset)),
    exclude: selectedAssets.some((asset) => canReviewAsset('exclude', asset)),
    restore: selectedAssets.some((asset) => canReviewAsset('restore', asset)),
  };
  const allMatchingSelected = selectedAssets.length === navigableAssets.length;
  const selectAll = () => selection.replace(navigableAssets.map(({ id }) => id));
  const marquee = useMarqueeSelection({
    selectedIds: selection.selectedIds,
    onSelect: bulkEnabled ? selection.replace : () => {},
    resetKey: JSON.stringify([view, source, search, filter, exception]),
    rowSelector: '[data-review-asset-id]',
    getRowIds: (row) => (row.dataset.reviewAssetId ? [row.dataset.reviewAssetId] : []),
    excludeSelector: bulkEnabled ? undefined : '*',
  });
  const assetsById = useMemo(() => new Map(assets.map((asset) => [asset.id, asset])), [assets]);
  const previousIssueInspection = useRef<{
    assetId?: string;
    notification: typeof notification;
  } | null>(null);
  useLayoutEffect(() => {
    const previous = previousIssueInspection.current;
    previousIssueInspection.current = {
      assetId: selected && issueAssetIds.has(selected.id) ? selected.id : undefined,
      notification,
    };
    if (!previous?.assetId || issueAssetIds.has(previous.assetId)) return;
    const resolved = assetsById.get(previous.assetId);
    if (!resolved || resolved.status === 'excluded') return;
    const recent = previous.notification !== notification ? notification : undefined;
    const message = `All issues resolved for ${resolved.name}.`;
    notify({
      ...recent,
      message: recent ? `${recent.message} · ${message}` : message,
    });
  }, [assetsById, issueAssetIds, notification, notify, selected]);
  const inspection = useRef({ assetsById, onSelect });
  useLayoutEffect(() => {
    inspection.current = { assetsById, onSelect };
  }, [assetsById, onSelect]);
  const inspectRow = useCallback((assetId: string) => {
    const { assetsById, onSelect } = inspection.current;
    const asset = assetsById.get(assetId);
    if (!asset) return;
    setLocalInspectedId(assetId);
    onSelect?.(asset);
  }, []);
  const revealAsset = useCallback(
    (assetId: string) => {
      const path = tree?.paths.get(assetId);
      if (path?.length) {
        setOpenFolders((current) =>
          path.every((key) => current.has(key)) ? current : new Set([...current, ...path]),
        );
      }
      setRevealId(assetId);
    },
    [tree],
  );
  const inspectedId = selected?.id;
  const revealFromInspector = (event: MouseEvent<HTMLElement>) => {
    const target = event.target;
    if (
      !inspectedId ||
      event.defaultPrevented ||
      !(target instanceof Element) ||
      !event.currentTarget.contains(target) ||
      target.closest(inspectorControls) ||
      window.getSelection()?.isCollapsed === false
    )
      return;
    revealAsset(inspectedId);
  };
  useLayoutEffect(() => {
    if (tree && inspectedId) revealAsset(inspectedId);
  }, [tree, inspectedId, revealAsset]);
  const inspect = (asset: ReviewAsset) => {
    inspectRow(asset.id);
    revealAsset(asset.id);
  };
  useLayoutEffect(() => {
    if (!revealId) return;
    const index = rows.findIndex((row) => 'asset' in row && row.asset.id === revealId);
    const targetPage = Math.floor(index / pageSize);
    if (targetPage >= 0 && targetPage !== currentPage) {
      setPage(targetPage);
      return;
    }
    const list = marquee.containerRef.current;
    const row =
      list &&
      Array.from(list.querySelectorAll<HTMLElement>('[data-review-asset-id]')).find(
        (element) => element.dataset.reviewAssetId === revealId,
      );
    if (list && row) {
      const viewport = list.getBoundingClientRect();
      const item = row.getBoundingClientRect();
      if (item.top < viewport.top) list.scrollTop += item.top - viewport.top;
      else if (item.bottom > viewport.bottom) list.scrollTop += item.bottom - viewport.bottom;
      if (focusRevealedRow) {
        const checkbox =
          focusRevealedRow === 'selection'
            ? row.querySelector<HTMLInputElement>('input[type="checkbox"]')
            : null;
        (checkbox ?? row.querySelector<HTMLElement>('[data-marquee-row-control]'))?.focus({
          preventScroll: true,
        });
      }
    }
    setFocusRevealedRow(undefined);
    setRevealId(undefined);
  }, [revealId, rows, currentPage, marquee.containerRef, focusRevealedRow]);

  useLayoutEffect(() => {
    if (!pendingInspection) return;
    const { ids, preserveFilters, mappedFields } = pendingInspection;
    // Let the issue filter clear first after the final issue is resolved.
    if (preserveFilters && exception === 'issues' && !issueAssetIds.size) return;
    const byId = preserveFilters ? new Map(visible.map((asset) => [asset.id, asset])) : assetsById;
    const currentMappedId =
      mappedFields && selected && ids.includes(selected.id) ? selected.id : undefined;
    const readyId = currentMappedId ?? ids.find((id) => byId.has(id));
    const asset =
      (readyId ? byId.get(readyId) : undefined) ?? (preserveFilters ? selected : undefined);
    if (!asset) {
      setPendingInspection(undefined);
      return;
    }
    if (!visible.some(({ id }) => id === asset.id)) {
      setSearch('');
      const assetTab = isPending(asset) ? 'review' : asset.status;
      if (filter !== 'all' && (!pendingInspection.fromFieldNotice || filter !== assetTab)) {
        selection.replace([]);
        setFilter('all');
      }
      setException(undefined);
      if (source !== asset.sourceId) setSource('all');
      return;
    }
    setPendingInspection(undefined);
    const fieldFocus = mappedFields?.find(({ assetId }) => assetId === asset.id);
    setMappedFieldFocus(fieldFocus);
    setFocusRevealedRow(fieldFocus ? undefined : (pendingInspection.focus ?? 'inspect'));
    if (fieldFocus && asset.id === selected?.id) revealAsset(asset.id);
    else inspect(asset);
  });

  const undoField = useCallback(() => {
    const operations = undoCommands.current.fieldOperations;
    if (!operations?.canUndo) return;
    const outcome = operations.undo();
    setFieldError(outcome.success ? undefined : outcome.message);
    if (outcome.success) {
      notify({ message: outcome.message });
      setPendingInspection({
        ids: [...outcome.createdAssetIds, ...outcome.changedAssetIds],
        preserveFilters: undoCommands.current.exception === 'issues',
      });
    }
  }, [notify]);
  const notifyFieldResult = useCallback(
    (result: FieldOperationResult) => {
      setFieldError(result.success ? undefined : result.message);
      if (!result.success || !result.message) return;
      const removed = result.removedAssetIds?.length ?? 0;
      const created = result.createdAssetIds.length;
      const targetAssetId = result.createdAssetIds[0] ?? result.mappedFields?.[0]?.assetId;
      const offerViewAsset = targetAssetId && undoCommands.current.exception === 'issues';
      if (offerViewAsset) setNoticeAssetId(targetAssetId);
      const message = removed
        ? `${removed} draft${removed === 1 ? '' : 's'} removed`
        : created
          ? reviewMessage(created, 'created')
          : result.message.startsWith('Fields organized.')
            ? 'Fields mapped'
            : result.message;
      const skipped = result.skippedNodeIds?.length ?? 0;
      notify({
        message: skipped ? `${message} · ${skipped} entries skipped` : message,
        action: undoCommands.current.fieldOperations
          ? { label: 'Undo field changes', onPress: undoField }
          : undefined,
        secondaryAction:
          offerViewAsset
            ? {
                label: result.mappedFields?.length
                  ? 'View mapped fields'
                  : created === 1
                    ? 'View asset'
                    : 'View first asset',
                onPress: () => {
                  setException(undefined);
                  selection.replace([]);
                  setPendingInspection({
                    ids: [targetAssetId],
                    fromFieldNotice: true,
                    mappedFields: result.mappedFields,
                  });
                },
              }
            : undefined,
      });
    },
    [notify, undoField, setException, selection.replace],
  );
  const handleFieldResult = useCallback(
    (result: FieldOperationResult) => {
      if (result.success) {
        if (result.removedAssetIds?.length) selection.replace([]);
        setPendingInspection({
          ids: result.mappedFields?.map(({ assetId }) => assetId) ?? [
            ...result.createdAssetIds,
            ...result.changedAssetIds,
          ],
          mappedFields: result.mappedFields,
          preserveFilters: undoCommands.current.exception === 'issues',
        });
      }
      notifyFieldResult(result);
    },
    [notifyFieldResult, selection.replace],
  );
  const handleCoverageFieldResult = (result: FieldOperationResult) => {
    if (result.mappedFields?.length || (result.createdAssetIds.length && exception === 'issues'))
      handleFieldResult(result);
    else notifyFieldResult(result);
  };
  const inspectRelatedAsset = useCallback(
    (asset: ReviewAsset) => setPendingInspection({ ids: [asset.id] }),
    [],
  );
  const clearSelection = () => {
    selection.replace([]);
    const list = marquee.containerRef.current;
    if (!list) return;
    const rows = Array.from(list.querySelectorAll<HTMLElement>('[data-review-asset-id]'));
    const row = rows.find((element) => element.dataset.reviewAssetId === selected?.id) ?? rows[0];
    const focusTarget = row?.querySelector<HTMLElement>('[data-marquee-row-control]') ?? list;
    focusTarget.focus({ preventScroll: true });
  };
  const changePage = (next: number) => {
    setPage(next);
    if (marquee.containerRef.current) marquee.containerRef.current.scrollTop = 0;
  };
  const changeFilter = (change: () => void) => {
    change();
    setOpenGlobalNotes(false);
    selection.replace([]);
    changePage(0);
  };
  const nextPending = (activeId: string, changed: ReadonlySet<string>) => {
    const index = navigableAssets.findIndex((asset) => asset.id === activeId);
    const after = navigableAssets.find(
      (asset, position) => position > index && isPending(asset) && !changed.has(asset.id),
    );
    const next =
      after ?? navigableAssets.find((asset) => isPending(asset) && !changed.has(asset.id));
    if (next) inspect(next);
  };
  const singleReview = (action: string, asset: ReviewAsset) => {
    if (onAction?.(action, asset)) {
      const message =
        action === 'accept'
          ? 'Asset accepted'
          : action === 'exclude'
            ? 'Asset excluded'
            : action === 'restore'
              ? 'Asset restored to review'
              : undefined;
      if (message) notify({ message });
    }
    if (autoAdvance && (action === 'accept' || action === 'exclude'))
      nextPending(asset.id, new Set([asset.id]));
  };
  // Memoized children dispatch against the current filtered view and selection.
  const commands = useRef({ toggle: selection.toggle, singleReview });
  useLayoutEffect(() => {
    commands.current = { toggle: selection.toggle, singleReview };
  });
  const toggleRow = useCallback(
    (id: string, range: boolean) => commands.current.toggle(id, range),
    [],
  );
  const reviewInspected = useCallback(
    (action: string, asset: ReviewAsset) => commands.current.singleReview(action, asset),
    [],
  );
  const acceptAll = () => {
    const accepted = onAcceptAllEligible?.() ?? 0;
    if (!accepted) return;
    hasBatchUndo.current = false;
    notify({
      message: reviewMessage(accepted, 'accepted'),
      action: onUndoAcceptAll
        ? {
            label: 'Undo',
            onPress: () => {
              const count = undoCommands.current.onUndoAcceptAll?.();
              if (count !== undefined)
                notify({
                  message: reviewMessage(count, 'restored') || 'No review changes to undo.',
                });
            },
          }
        : undefined,
    });
    selection.replace([]);
  };
  const reviewSelected = (action: ReviewBatchAction) => {
    if (!onReviewAssets || !selectedReviewActions[action]) return;
    const result = onReviewAssets(action, selectedAssets);
    if (result.changedIds.length) hasBatchUndo.current = true;
    const label =
      action === 'restore' ? 'restored to review' : action === 'accept' ? 'accepted' : 'excluded';
    const message = reviewMessage(result.changedIds.length, label, result.skippedIds.length);
    if (message) {
      notify({
        message,
        action:
          onUndoReviewBatch &&
          (result.changedIds.length || (canUndoReviewBatch ?? hasBatchUndo.current))
            ? { label: 'Undo', onPress: undoReviewBatch }
            : undefined,
      });
    }
    selection.replace([]);
    const changed = new Set(result.changedIds);
    if (action !== 'restore' && autoAdvance && selected && changed.has(selected.id))
      nextPending(selected.id, changed);
  };

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || document.querySelector('[role="dialog"][aria-modal="true"]'))
        return;
      const target = event.target instanceof Element ? event.target : null;
      if (
        target?.closest(
          '.importer-field-issues, .importer-review-note-control, .importer-review-preservation, .asset-review-actions-menu, .importer-snackbar, [role="dialog"]',
        )
      )
        return;
      const editing = Boolean(target?.closest(editable));
      if (event.key === 'Escape' && selection.selectedIds.length) {
        if (editing) selection.replace([]);
        else clearSelection();
      }
      if (editing || event.altKey || event.isComposing || event.repeat) return;
      const key = event.key.toLowerCase();
      const command = event.ctrlKey || event.metaKey;
      if (key === 'a' && command) {
        if (event.shiftKey && onAcceptAllEligible) {
          event.preventDefault();
          acceptAll();
        } else if (
          !event.shiftKey &&
          bulkEnabled &&
          event.target instanceof Node &&
          marquee.containerRef.current?.contains(event.target)
        ) {
          event.preventDefault();
          selectAll();
        }
        return;
      }
      if (
        key === 'z' && command && !event.shiftKey &&
        onUndoReviewBatch && (canUndoReviewBatch ?? hasBatchUndo.current) &&
        target && marquee.containerRef.current?.contains(target)
      ) {
        event.preventDefault();
        undoReviewBatch();
        return;
      }
      if (command || event.shiftKey || !selected) return;
      if (key === 'a' || key === 'x') {
        const action = key === 'a' ? 'accept' : 'exclude';
        if (selectedAssets.length && bulkEnabled) {
          if (selectedReviewActions[action]) {
            event.preventDefault();
            reviewSelected(action);
          }
        } else if (onAction && canReviewAsset(action, selected)) {
          event.preventDefault();
          singleReview(action, selected);
        }
        return;
      }
      if (key !== 'arrowup' && key !== 'arrowdown') return;
      event.preventDefault();
      const index = navigableAssets.findIndex((asset) => asset.id === selected.id);
      const next = navigableAssets[index + (key === 'arrowup' ? -1 : 1)];
      if (next) inspect(next);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  const undoAction =
    (notification?.action?.onPress === undoField && !fieldOperations?.canUndo) ||
    (notification?.action?.onPress === undoReviewBatch && canUndoReviewBatch === false)
      ? undefined
      : notification?.action;

  return (
    <Stack gap="m" className="asset-review-surface" style={{ gap: 12 }}>
      <Box flexDirection="row" alignItems="center" gap="s" flexWrap="wrap">
        <Box flexDirection="row" gap="s" flexWrap="wrap" maxWidth="100%">
          {statusFilters.map(([value, label, description]) => (
            <Tooltip key={value} content={description}>
              <FilterChip
                variant="tab"
                count={counts[value]}
                selected={filter === value}
                onPress={() => changeFilter(() => setFilter(value))}
              >
                {label}
              </FilterChip>
            </Tooltip>
          ))}
        </Box>
        {preservation ? (
          <Box className="importer-review-preservation">
            {noteCount && setSourceNoteDestination ? (
              <NotesDestination
                key={source}
                recoveryRef={openNotes}
                scope={source === 'all' ? 'All sources' : (noteSources[0]?.sourceName ?? 'Source')}
                count={noteCount}
                destination={noteDestination}
                effectiveDestination={effectiveNoteDestination}
                hasUnchosen={needsNoteDestination}
                hasMixedDestinations={hasMixedDestinations}
                onChange={(destination) => {
                  const result = setSourceNoteDestination(
                    source === 'all' ? null : source,
                    destination,
                  );
                  if (result.changedIds.length) notify({ message: 'Notes destination updated' });
                  return result;
                }}
              />
            ) : null}
            {fieldError ? (
              <Text variant="bodySmall" color="danger120" role="alert">
                {fieldError}
              </Text>
            ) : null}
            <ImportCoverage
              coverage={preservation.coverage}
              recoveryRef={openCoverage}
              sourceNames={sources}
              assetNames={assetNames}
              reviewAssets={assets}
              resolveSourceValue={resolveSourceValue}
              onReviewMapping={inspectRelatedAsset}
              onFieldResult={handleCoverageFieldResult}
              fieldOperations={preservation.fieldOperations}
              onExcludeFields={preservation.onExcludeFields}
            />
          </Box>
        ) : null}
      </Box>
      <Box
        flexDirection="row"
        gap="m"
        className={`asset-review-columns${reviewComplete ? ' is-review-complete' : ''}`}
      >
        <Box className="asset-review-list-pane">
          <ReviewSourceToolbar
            source={source}
            sources={sources}
            search={search}
            onSourceChange={(next) => changeFilter(() => setSource(next))}
            onSearchChange={(next) => changeFilter(() => setSearch(next))}
          />
          <Box
            className="asset-review-list-controls"
            flexDirection="row"
            alignItems="center"
            gap="s"
            flexWrap="wrap"
          >
            {canShowTree ? (
              <AssetViewPicker
                view={view}
                onChange={(next) => {
                  setView(next);
                  changePage(0);
                }}
              />
            ) : null}
            {exception || availableExceptionFilters.length ? (
              <select
                className="asset-review-filter"
                aria-label="Filter assets"
                data-active={exception !== undefined || undefined}
                value={exception ?? ''}
                onChange={(event) => {
                  const next = exceptionFilters.find(([value]) => value === event.target.value);
                  changeFilter(() => setException(next?.[0]));
                }}
              >
                <option value="">All assets</option>
                {exception && !exceptionCounts[exception] ? (
                  <option value={exception} hidden>
                    {assetListTitle} (0)
                  </option>
                ) : null}
                {availableExceptionFilters.map(([value, label]) => (
                  <option key={value} value={value}>
                    {label} ({exceptionCounts[value]})
                  </option>
                ))}
              </select>
            ) : null}
          </Box>
          <Box
            className="asset-review-list-heading"
            flexDirection="row"
            alignItems="center"
            justifyContent="space-between"
            flexWrap="wrap"
            gap="xs"
          >
            <Text variant="bodySmall" semibold accessibilityRole="heading">
              {assetListTitle} ({visible.length})
            </Text>
            {bulkEnabled ? (
              <Button
                title={
                  navigableAssets.length && allMatchingSelected ? 'Deselect all' : 'Select all'
                }
                size="sm"
                variant="plain"
                disabled={!navigableAssets.length}
                onPress={() => (allMatchingSelected ? selection.replace([]) : selectAll())}
              />
            ) : null}
          </Box>
          <Stack
            gap="s"
            className="asset-review-queue"
            ref={marquee.setContainerRef}
            tabIndex={0}
            role="region"
            aria-label="Asset review list"
          >
            {reviewComplete ? (
              <Box className="asset-review-complete">
                <NoItemsPlaceholder
                  iconName="circle-check"
                  title="Asset review complete"
                  description={`${counts.accepted} ${counts.accepted === 1 ? 'asset' : 'assets'} accepted for import.`}
                  action={
                    <Button
                      title="View accepted"
                      variant="plain"
                      size="sm"
                      endIcon={<Icon name="arrow-right" size={12} label="" />}
                      onPress={() => {
                        changeFilter(() => {
                          setFilter('accepted');
                          setException(undefined);
                          setSource('all');
                          setSearch('');
                        });
                        marquee.containerRef.current?.focus({ preventScroll: true });
                      }}
                    />
                  }
                />
              </Box>
            ) : !assets.length ? (
              <NoItemsPlaceholder description="No Assets were detected. Add another source containing value-bearing entries." />
            ) : !visible.length ? (
              <NoItemsPlaceholder
                description={
                  filter === 'review' && counts.review === 0
                    ? 'All Assets have been reviewed.'
                    : 'No Assets match this filter.'
                }
                action={
                  <Button
                    title={<Text style={{ textDecorationLine: 'underline' }}>Show all assets</Text>}
                    size="sm"
                    variant="plain"
                    onPress={() => {
                      changeFilter(() => {
                        setFilter('all');
                        setException(undefined);
                        setSource('all');
                        setSearch('');
                      });
                      marquee.containerRef.current?.focus({ preventScroll: true });
                    }}
                  />
                }
              />
            ) : null}
            {rows.slice(firstRow, endRow).map((row) =>
              'asset' in row ? (
                <AssetRow
                  key={row.key}
                  asset={row.asset}
                  hasIssues={issueAssetIds.has(row.asset.id)}
                  depth={row.depth}
                  inspected={row.asset.id === selected?.id}
                  selected={selection.selectedIdsSet.has(row.asset.id)}
                  onSelect={inspectRow}
                  onToggle={bulkEnabled ? toggleRow : undefined}
                />
              ) : (
                <ReviewGroupRow
                  key={row.key}
                  row={row}
                  openFolders={openFolders}
                  selection={selection.selectedIdsSet}
                  onToggleBranch={(keys, expand) =>
                    setOpenFolders((current) => {
                      const next = new Set(current);
                      for (const key of keys) {
                        if (expand) next.add(key);
                        else next.delete(key);
                      }
                      return next;
                    })
                  }
                  onExpand={() =>
                    setOpenFolders((current) => {
                      const next = new Set(current);
                      if (next.has(row.key)) next.delete(row.key);
                      else next.add(row.key);
                      return next;
                    })
                  }
                  onToggle={
                    bulkEnabled ? () => selection.toggleGroup(row.group.assetIds) : undefined
                  }
                />
              ),
            )}
            {lastPage > 0 ? (
              <Box flexDirection="row" alignItems="center" gap="s" flexWrap="wrap">
                <Text variant="bodySmall" color="gray">
                  Showing {firstRow + 1}–{endRow} of {rows.length} rows
                </Text>
                <Button
                  title="Previous assets"
                  variant="plain"
                  size="sm"
                  disabled={currentPage === 0}
                  onPress={() => changePage(currentPage - 1)}
                />
                <Button
                  title="Show more assets"
                  variant="plain"
                  size="sm"
                  disabled={currentPage === lastPage}
                  onPress={() => changePage(currentPage + 1)}
                />
              </Box>
            ) : null}
          </Stack>
          <ReviewSelectionCard
            count={selectedAssets.length}
            reviewActions={selectedReviewActions}
            removal={
              selectedReviewActions.exclude &&
              preservation?.fieldOperations?.remove &&
              selectedAssets.some((asset) => asset.canRemoveDraft)
                ? {
                    canRemove: selectedAssets.every((asset) => asset.canRemoveDraft),
                    onRemove: () =>
                      handleFieldResult(
                        preservation.fieldOperations!.remove!(selectedAssets.map(({ id }) => id)),
                      ),
                  }
                : undefined
            }
            onReview={reviewSelected}
            onClear={clearSelection}
          />
        </Box>
        <Box className="asset-review-inspector" onClick={revealFromInspector}>
          <Inspector
            asset={selected}
            assets={assets}
            mappedFieldKeys={
              mappedFieldFocus?.assetId === selected?.id ? mappedFieldFocus?.fieldKeys : undefined
            }
            onMappedFieldsFocused={clearMappedFieldFocus}
            onInspect={inspectRelatedAsset}
            fieldOperations={preservation?.fieldOperations}
            onFieldResult={handleFieldResult}
            onAction={onAction ? reviewInspected : undefined}
            resolveSourceValue={resolveSourceValue}
            onMapField={
              onMapField &&
              ((asset, field, sourceId) => {
                if (onMapField(asset, field, sourceId) && !sourceId)
                  notify({ message: 'Field mapping removed' });
              })
            }
            onEditPlainText={
              onEditPlainText &&
              ((asset, value) => {
                if (onEditPlainText(asset, value)) notify({ message: 'Plain Text updated' });
              })
            }
            onRenameAsset={
              preservation?.onRenameAsset &&
              ((asset, name) => {
                const renamed = preservation.onRenameAsset!(asset, name);
                if (renamed && name.trim() !== asset.name) notify({ message: 'Asset renamed' });
                return renamed;
              })
            }
            onSetNoteDestination={
              preservation?.onSetAssetNoteDestination &&
              ((asset, destination) => {
                const result = preservation.onSetAssetNoteDestination!(asset, destination);
                if (result.changedIds.length) notify({ message: 'Notes destination updated' });
                return result;
              })
            }
            coverage={preservation?.coverage}
            onPreserveFields={preservation?.onPreserveFields}
            onExcludeFields={preservation?.onExcludeFields}
          />
        </Box>
      </Box>
      <Snackbar
        notification={
          onboarding
            ? {
                ...onboarding,
                secondaryAction: undoAction && { ...undoAction, shortLabel: 'Undo' },
              }
            : feedback && {
                ...feedback,
                action: undoAction,
                secondaryAction:
                  noticeAssetId &&
                  assetsById.has(noticeAssetId) &&
                  !visible.some(({ id }) => id === noticeAssetId)
                    ? feedback.secondaryAction
                    : undefined,
              }
        }
        onboarding={Boolean(onboarding)}
        onDismiss={onboarding ? () => setDismissedGuidance(guidanceKind) : dismiss}
        onPause={pause}
        onResume={resume}
      />
    </Stack>
  );
}

export default AssetReviewQueue;
