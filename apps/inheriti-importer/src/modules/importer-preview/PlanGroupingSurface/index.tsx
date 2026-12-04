import { useMemo, useState, type KeyboardEvent } from 'react';
import { BaseModal, Box, Button, Checkbox, Icon, IconAction, PanelHeader, Stack, Text, Tooltip, theme } from '@main-components';
import { UnassignedAssets } from './components/UnassignedAssets';
import { PlanDraftList } from './components/PlanDraftList';
import { usePlanGrouping } from './hooks/use-plan-grouping';
import { PlanMetadataModal, type PlanMetadataValues } from './components/PlanMetadataModal';
import { BulkSelectionBar } from './components/BulkSelectionBar';
import { AssetSelectionToolbar, folderTarget } from './components/AssetSelectionToolbar';
import { OrganizationFolderTree } from './components/OrganizationFolderTree';
import { PlanAssetsModal } from './components/PlanAssetsModal';
import { PlanAvatar } from './components/OrganizationFolderTree/components/PlanAvatar';
import { useAssetSelection } from './hooks/use-asset-selection';
import { sourceRootContainsAsset, sourceStructureRoot } from './components/SourceAssetTree/source-tree';
import { canCreatePlanAtDestination } from '@modules/organization/domain/plan-folder';
import { suggestNewPlanName } from '../ImporterFlow/domain/suggest-folder-plans';
import { isFolderCatalogReady } from './types';
import type {
  CopySourceStructureOptions,
  CopySourceStructureResult,
  FolderWorkspaceProps,
  GroupingAsset,
  PlanGroupingSurfaceProps,
  PlanRevealRequest,
} from './types';
import { CopySourceStructureModal } from './components/CopySourceStructureModal';
import './styles.css';

export type {
  GroupingAsset,
  PlanDraft,
  PlanGroupingSurfaceProps,
  PlanMetadataValues,
  Folder,
  FolderWorkspaceProps,
  CopySourceStructureOptions,
  CopySourceStructureResult,
} from './types';

export function PlanGroupingSurface({
  unassigned,
  plans,
  selectedPlanId,
  onAssign,
  onSelectPlan,
  onCreatePlan,
  onDeletePlan,
  onDeletePlans,
  onUpdatePlan,
  onMovePlans,
  onUnassign,
  onAssignMany,
  onUnassignMany,
  onUndo,
  onRedo,
  canUndo,
  canRedo,
  onAutoGroup,
  folders: folderWorkspace,
  onCreatePlansFromAssets,
  onCopySourceStructure,
}: PlanGroupingSurfaceProps) {
  const grouping = usePlanGrouping();
  const selection = useAssetSelection(unassigned, plans);
  const folders = useMemo(() => {
    if (!folderWorkspace?.importFolderDrafts?.length) return folderWorkspace;
    const incoming = new Set(folderWorkspace.folders.map(({ id }) => id));
    const importFolderDrafts = folderWorkspace.importFolderDrafts.filter(({ id }) => !incoming.has(id));
    return {
      ...folderWorkspace,
      importFolderDrafts,
      folders: [...folderWorkspace.folders, ...importFolderDrafts],
    };
  }, [folderWorkspace]);
  const [selectedFolderAssets, setSelectedFolderAssets] = useState<GroupingAsset[]>([]);
  const [targetId, setTargetId] = useState('');
  const [preserveStructure, setPreserveStructure] = useState(true);
  const undoHint = `Undo the last change to import folders, draft plans, or asset assignments. Saved organisation folder changes cannot be undone here.${canUndo && onUndo ? '' : ' No draft changes to undo.'}`;
  const redoHint = `Reapply the last draft change you undid.${canRedo && onRedo ? '' : ' No draft changes to redo.'}`;
  const groupHint = unassigned.some((asset) => asset.valid !== false)
    ? `Create draft plans from all eligible assets without a plan, grouped by ${preserveStructure ? 'source and source folder' : 'source'}.${folders ? ' New plans are created at the organisation root.' : ''}`
    : 'No assets without a plan are eligible for grouping.';
  const [destination, setDestination] = useState<{ id: string; scope: FolderWorkspaceProps['scope'] }>();
  const targetFolderId = destination && folders && destination.scope === folders.scope &&
    folders.folders.some((folder) => folder.id === destination.id && folder.scope === folders.scope)
    ? destination.id : null;
  if (destination && !targetFolderId) setDestination(undefined);
  const chooseDestination = (id: string | null) => {
    setDestination(id && folders ? { id, scope: folders.scope } : undefined);
  };
  const [revealRequest, setRevealRequest] = useState<PlanRevealRequest>();
  const revealPlan = (id: string, rename = false) => {
    setRevealRequest((previous) => ({ id, rename, sequence: (previous?.sequence ?? 0) + 1 }));
  };
  const [copyDialog, setCopyDialog] = useState<{
    assets: GroupingAsset[];
    options: CopySourceStructureOptions;
    result: Exclude<CopySourceStructureResult, { status: 'copied' }>;
  }>();
  const canCopyStructure = Boolean(folders && isFolderCatalogReady(folders));
  const copyStructure = (assets: GroupingAsset[], options: CopySourceStructureOptions) => {
    if (!canCopyStructure) return;
    const result = onCopySourceStructure?.(assets, options);
    if (!result) return;
    if (result.status === 'copied') {
      setCopyDialog(undefined);
      if (result.planIds[0]) revealPlan(result.planIds[0]);
      selection.clear();
      selection.endDrag();
      grouping.endDrag();
      return;
    }
    setCopyDialog({ assets, options, result });
  };
  const createPlansFromAssets: PlanGroupingSurfaceProps['onCreatePlansFromAssets'] =
    onCreatePlansFromAssets && ((assets, options) => {
      const result = onCreatePlansFromAssets(assets, options);
      if (result?.[0]) {
        revealPlan(result[0], true);
        selection.clear();
        selection.endDrag();
        grouping.endDrag();
      }
      return result;
    });
  const assignMany: PlanGroupingSurfaceProps['onAssignMany'] =
    onAssignMany && ((assets, plan) => {
      onAssignMany(assets, plan);
      revealPlan(plan.id);
      selection.clear();
      selection.endDrag();
      grouping.endDrag();
    });
  const selectedPlan = plans.find((plan) => plan.id === selectedPlanId) ?? plans[0];
  const [editingPlanId, setEditingPlanId] = useState<string>();
  const [detailsPlanId, setDetailsPlanId] = useState<string>();
  const [deletingPlanId, setDeletingPlanId] = useState<string>();
  const [deletingPlanIds, setDeletingPlanIds] = useState<string[]>([]);
  const editingPlan = plans.find((plan) => plan.id === editingPlanId);
  const deletingPlan = plans.find((plan) => plan.id === deletingPlanId);
  const deletingPlans = deletingPlanIds.map((id) => plans.find((plan) => plan.id === id));
  const deletingAssetCount = deletingPlans.reduce((sum, plan) => sum + (plan?.assignedAssets?.length ?? 0), 0);
  const canDeleteSelected = deletingPlanIds.length > 0 && deletingPlans.every(Boolean);
  const detailsPlan = plans.find((plan) => plan.id === detailsPlanId);
  const selectedUnassigned = selection.assets.length ? unassigned.filter((asset) => selection.selectedIdSet.has(asset.id)) : [];
  const selectedAssigned = selection.assets.length ? selection.assigned.filter((asset) => selection.selectedIdSet.has(asset.id)) : [];
  const canUseDestination = Boolean(folders && canCreatePlanAtDestination(targetFolderId, folders.scope, folders.folders));
  const canSelectSource = Boolean(onAssignMany || onCopySourceStructure || (folders && onCreatePlansFromAssets));
  const preserveSelectionStructure = selection.sourceGroupRoots.length > 0 && Boolean(onCopySourceStructure);
  const canSendSelection = canCopyStructure && canUseDestination && selection.pane === 'unassigned' &&
    (preserveSelectionStructure || Boolean(createPlansFromAssets)) &&
    selection.assets.length > 0 && selection.assets.every((asset) => asset.valid !== false);
  const returnAssets = selection.assets.length
    ? selection.pane === 'organization' ? selectedAssigned : []
    : selectedFolderAssets;
  const canUnassignSelection = Boolean(onUnassignMany) && returnAssets.length > 0;
  const createFlatPlansAtTarget = (assets: GroupingAsset[], suggestedName?: string) => {
    if (!folders || !canUseDestination || !assets.length) return;
    const first = assets[0]!;
    const sameFolder = assets.every((asset) => asset.sourceId === first.sourceId &&
      JSON.stringify(asset.folderPath ?? []) === JSON.stringify(first.folderPath ?? []));
    const defaultName = sameFolder && first.folderPath?.length
      ? first.folderPath[first.folderPath.length - 1]!
      : assets.length === 1 ? first.name : `${assets.length} imported assets`;
    createPlansFromAssets?.(assets, { name: suggestedName ?? defaultName, folderId: targetFolderId, scope: folders.scope });
  };
  const selectedSourceStructure = (assets: GroupingAsset[]) => {
    if (selection.sourceGroupRoots === 'all') return {};
    const sourceRoots = selection.sourceGroupRoots.map(sourceStructureRoot);
    const standaloneAssetIds = assets
      .filter((asset) => !sourceRoots.some((root) => sourceRootContainsAsset(root, asset)))
      .map(({ id }) => id);
    return { sourceRoots, ...(standaloneAssetIds.length ? { standaloneAssetIds } : {}) };
  };
  const sendSelection = () => {
    if (!folders || !canSendSelection) return;
    if (preserveSelectionStructure) {
      copyStructure(selection.assets, {
        folderId: targetFolderId,
        scope: folders.scope,
        ...selectedSourceStructure(selection.assets),
      });
    } else {
      createFlatPlansAtTarget(selection.assets);
    }
  };
  const { allById, dragIds: selectedDragIds } = selection;
  const { draggedId } = grouping;
  const dragAssets = useMemo(() => {
    const dragIds = selectedDragIds.length ? selectedDragIds : draggedId ? [draggedId] : [];
    return dragIds.every((id) => allById.has(id))
      ? [...new Set(dragIds)].map((id) => allById.get(id)!)
      : [];
  }, [selectedDragIds, draggedId, allById]);
  return (
    <Stack
      gap="l"
      className={`plan-grouping-surface ${folders ? 'has-folder-workspace' : ''}`}
      onKeyDown={(event: KeyboardEvent) => {
        const target = event.target as HTMLElement;
        if (
          target.closest(
            'textarea, select, [contenteditable="true"], [role="dialog"], .asset-selection-popover, input:not([type="checkbox"])',
          ) ||
          event.nativeEvent.isComposing ||
          event.repeat ||
          event.altKey
        )
          return;
        if (event.key === 'Escape') {
          selection.clear();
          selection.endDrag();
          grouping.endDrag();
        }
        if (event.key.toLowerCase() === 'a' && (event.ctrlKey || event.metaKey) && !event.shiftKey) {
          const pane = folders
            ? (canSelectSource && target.closest('.plan-grouping-unassigned') ? 'unassigned' : undefined)
            : selection.pane;
          if (pane) {
            event.preventDefault();
            if (pane === 'unassigned') {
              const { assets, preserveStructure } = selection.visibleUnassigned.current;
              selection.selectAll(assets, pane, preserveStructure);
            } else {
              selection.selectAll(plans.find((plan) => plan.id === pane)?.assignedAssets ?? [], pane);
            }
          }
        }
        if (
          (event.ctrlKey || event.metaKey) &&
          (event.key.toLowerCase() === 'z' || event.key.toLowerCase() === 'y')
        ) {
          const redo = event.key.toLowerCase() === 'y' || event.shiftKey;
          if (redo && canRedo && onRedo) {
            event.preventDefault();
            onRedo();
          } else if (!redo && canUndo && onUndo) {
            event.preventDefault();
            onUndo();
          }
        }
      }}
    >
      <Box
        className="plan-grouping-columns"
        flexDirection="row"
        gap={folders ? 'm' : 'l'}
        style={{ flexWrap: 'wrap' }}
      >
        <UnassignedAssets
          assets={unassigned}
          assigned={folders ? selection.assigned : undefined}
          selectedPlan={selectedPlan}
          grouping={grouping}
          onAssign={onAssign}
          selection={canSelectSource ? selection : undefined}
          folderMode={Boolean(folders)}
          copySourceStructure={Boolean(onCopySourceStructure && folders)}
          footer={
            folders && selection.pane === 'unassigned' && selection.assets.length ? (
              <AssetSelectionToolbar
                assets={selection.assets}
                plans={plans}
                onTarget={setTargetId}
                onClear={selection.clear}
                onMove={assignMany}
                createDestination={createPlansFromAssets || onCopySourceStructure
                  ? folderTarget(folders, targetFolderId, chooseDestination)
                  : undefined}
                onUnassign={
                  selectedAssigned.length && onUnassignMany
                    ? () => {
                        onUnassignMany(selectedAssigned);
                        selection.clear();
                      }
                    : undefined
                }
                onCreate={createPlansFromAssets
                  ? () => createFlatPlansAtTarget(selection.assets, suggestNewPlanName(selection.assets))
                  : undefined}
                addSelected={createPlansFromAssets || onCopySourceStructure
                  ? { onPress: sendSelection, disabled: !canSendSelection }
                  : undefined}
              />
            ) : undefined
          }
        />
        {folders ? (
          <Box className="plan-grouping-direction-slot">
            <Box className="plan-grouping-direction" gap="xs" accessibilityRole="group" accessibilityLabel="Move assets between panels">
              <Tooltip content="Move selected assets to the chosen destination.">
                <Box borderRadius="pill" borderWidth={1} borderColor={canSendSelection ? 'primary' : 'primary30'} backgroundColor={canSendSelection ? 'primary' : 'white'}>
                  <IconAction name="arrow-right" label="Move selected assets to destination" disabled={!canSendSelection} color={canSendSelection ? theme.colors.white : undefined} onPress={sendSelection} />
                </Box>
              </Tooltip>
              <Tooltip content={selectedFolderAssets.length && returnAssets === selectedFolderAssets
                ? 'Return assets in the selected folders and their subfolders to their sources.'
                : 'Remove selected assets from their plans.'}>
                <Box borderRadius="pill" borderWidth={1} borderColor={canUnassignSelection ? 'primary' : 'primary30'} backgroundColor={canUnassignSelection ? 'primary' : 'white'}>
                  <IconAction name="arrow-left" label="Unassign selected assets" disabled={!canUnassignSelection} color={canUnassignSelection ? theme.colors.white : undefined} onPress={() => {
                    if (!canUnassignSelection) return;
                    onUnassignMany?.(returnAssets);
                    selection.clear();
                  }} />
                </Box>
              </Tooltip>
            </Box>
          </Box>
        ) : null}
        <Stack gap="m" className="plan-draft-column" style={{ flex: '1 1 440px', minWidth: 0 }}>
          {!folders ? (
            <PanelHeader
              title="Draft plans"
              actions={
                <Box flexDirection="row" gap="s" alignItems="center" style={{ flexWrap: 'wrap' }}>
                  {onUndo || onRedo ? (
                    <>
                      <Tooltip content={undoHint}><Button
                        title="Undo"
                        size="sm"
                        variant="plain"
                        startIcon={<Icon name="rotate-left" size={12} color={theme.colors.primary120} label="" />}
                        disabled={!canUndo || !onUndo}
                        onPress={() => onUndo?.()}
                      /></Tooltip>
                      <Tooltip content={redoHint}><Button
                        title="Redo"
                        size="sm"
                        variant="plain"
                        startIcon={<Icon name="rotate-right" size={12} color={theme.colors.primary120} label="" />}
                        disabled={!canRedo || !onRedo}
                        onPress={() => onRedo?.()}
                      /></Tooltip>
                    </>
                  ) : null}
                  <Button
                    title="New plan"
                    startIcon={<Icon name="plus" size={12} color={theme.colors.gray} />}
                    variant="outlined"
                    color="gray"
                    disabled={!onCreatePlan}
                    onPress={() => onCreatePlan?.()}
                  />
                </Box>
              }
            />
          ) : null}
          {onAutoGroup && !folders ? (
            <Box flexDirection="row" gap="s" alignItems="center" style={{ flexWrap: 'wrap' }}>
              <Tooltip content={groupHint}><Button
                title={`Group remaining assets (${unassigned.filter((asset) => asset.valid !== false).length})`}
                size="sm"
                variant="outlined"
                disabled={!unassigned.some((asset) => asset.valid !== false)}
                onPress={() => onAutoGroup(preserveStructure)}
              /></Tooltip>
              <label className="plan-auto-group-option">
                <Checkbox
                  checked={preserveStructure}
                  onChange={(event) => setPreserveStructure(event.target.checked)}
                />{' '}
                Group by source folders
              </label>
            </Box>
          ) : null}
          {!folders && (onAssignMany || onUnassignMany) ? (
            <BulkSelectionBar
              assets={selectedUnassigned.length ? selectedUnassigned : selectedAssigned}
              plans={plans}
              targetId={targetId}
              onTarget={setTargetId}
              onClear={selection.clear}
              onMove={
                onAssignMany
                  ? (assets, plan) => {
                      onAssignMany(assets, plan);
                      selection.clear();
                    }
                  : undefined
              }
              onUnassign={
                selectedAssigned.length && onUnassignMany
                  ? (assets) => {
                      onUnassignMany(assets);
                      selection.clear();
                    }
                  : undefined
              }
            />
          ) : null}
          {folders ? (
            <OrganizationFolderTree
              workspace={folders}
              plans={plans}
              dragAssets={dragAssets}
              isSourceStructureDrag={Boolean(selection.draggedSourceRoot || selection.draggedSourceSelection)}
              onCopySourceStructure={onCopySourceStructure && ((assets, options) => {
                if (selection.draggedSourceRoot)
                  copyStructure(assets, { ...options, sourceRoots: [selection.draggedSourceRoot] });
                else if (selection.draggedSourceSelection)
                  copyStructure(assets, { ...options, ...selectedSourceStructure(assets) });
              })}
              assetSelection={onAssignMany || onUnassignMany ? selection : undefined}
              onAssetDragStart={(asset) => { selection.startDrag(asset.id, selection.pane === 'organization' ? undefined : [asset.id]); grouping.startDrag(asset.id); }}
              onAssetDragEnd={() => { selection.endDrag(); grouping.endDrag(); }}
              onUnassignMany={onUnassignMany}
              onFolderAssetsSelected={onUnassignMany ? setSelectedFolderAssets : undefined}
              onCreatePlan={onCreatePlan && ((options) => {
                const id = onCreatePlan(options);
                if (id) revealPlan(id, true);
                return id;
              })}
              onCreatePlansFromAssets={createPlansFromAssets}
              revealRequest={revealRequest}
              onRenamePlan={onUpdatePlan && ((plan, name) =>
                onUpdatePlan(plan, { name, description: plan.description ?? '' }))}
              targetFolderId={targetFolderId}
              onTargetFolderChange={chooseDestination}
              toolbar={
                onUndo || onRedo || onAutoGroup ? (
                  <Box flexDirection="row" gap="s" alignItems="center">
                    {onUndo ? (
                      <Tooltip content={undoHint}><Button
                        title="Undo"
                        size="sm"
                        variant="plain"
                        disabled={!canUndo}
                        onPress={() => onUndo()}
                      /></Tooltip>
                    ) : null}
                    {onRedo ? (
                      <Tooltip content={redoHint}><Button
                        title="Redo"
                        size="sm"
                        variant="plain"
                        disabled={!canRedo}
                        onPress={() => onRedo()}
                      /></Tooltip>
                    ) : null}
                    {onAutoGroup ? (
                      <Tooltip content={groupHint}><Button
                        title={`Group remaining assets (${unassigned.filter((asset) => asset.valid !== false).length})`}
                        size="sm"
                        variant="outlined"
                        startIcon={<Icon name="layer-group" size={12} color={theme.colors.primary120} label="" />}
                        disabled={!unassigned.some((asset) => asset.valid !== false)}
                        onPress={() => {
                          const id = onAutoGroup(preserveStructure);
                          if (id) revealPlan(id);
                        }}
                      /></Tooltip>
                    ) : null}
                  </Box>
                ) : undefined
              }
              onAssign={onAssign ? (asset, plan) => {
                onAssign(asset, plan);
                revealPlan(plan.id);
                selection.clear();
                selection.endDrag();
                grouping.endDrag();
              } : undefined}
              onAssignMany={assignMany}
              onMovePlans={onMovePlans}
              onSelectPlan={(plan) => {
                setDetailsPlanId(plan.id);
                onSelectPlan?.(plan);
              }}
              onEditPlan={onUpdatePlan ? (plan) => setDetailsPlanId(plan.id) : undefined}
              onDeletePlan={onDeletePlan ? (plan) => setDeletingPlanId(plan.id) : undefined}
              onDeletePlans={onDeletePlans ? (selected) => setDeletingPlanIds(selected.map((plan) => plan.id)) : undefined}
              onMovePlan={
                onUpdatePlan
                  ? (plan, folderId, scope) => {
                      if (
                        scope !== (plan.sharingModel === 'PRIVATE' ? 'PERSONAL' : 'SHARED') ||
                        !canCreatePlanAtDestination(folderId, scope, folders.folders)
                      )
                        return;
                      onUpdatePlan(plan, {
                        name: plan.name,
                        description: plan.description ?? '',
                        folderId,
                        scope,
                      });
                    }
                  : undefined
              }
            />
          ) : (
            <PlanDraftList
              plans={plans}
              selectedPlan={selectedPlan}
              unassigned={unassigned}
              grouping={grouping}
              onAssign={onAssign}
              onAssignMany={onAssignMany}
              selection={onAssignMany || onUnassignMany ? selection : undefined}
              onEditPlan={onUpdatePlan ? (plan) => setEditingPlanId(plan.id) : undefined}
              onDeletePlan={
                onDeletePlan
                  ? (plan) => {
                      if (plans.length === 1 || plan.assignedAssets?.length) setDeletingPlanId(plan.id);
                      else onDeletePlan(plan);
                    }
                  : undefined
              }
              onSelectPlan={onSelectPlan}
              onUnassign={onUnassign}
            />
          )}
        </Stack>
      </Box>
      {copyDialog && canCopyStructure ? (
        <CopySourceStructureModal
          key={copyDialog.result.status === 'conflict' ? copyDialog.result.conflictKey : copyDialog.result.status}
          result={copyDialog.result}
          onDismiss={() => setCopyDialog(undefined)}
          onChoose={(choice) => {
            if (copyDialog.result.status !== 'conflict') return;
            copyStructure(copyDialog.assets, {
              ...copyDialog.options,
              collisions: { ...copyDialog.options.collisions, [copyDialog.result.conflictKey]: choice },
            });
          }}
        />
      ) : null}
      {folders ? <PlanAssetsModal
        plan={detailsPlan}
        folders={folders.folders}
        onDismiss={() => setDetailsPlanId(undefined)}
        onSave={onUpdatePlan}
        onRemove={onUnassign}
        onDelete={onDeletePlan ? (plan) => {
          setDetailsPlanId(undefined);
          setDeletingPlanId(plan.id);
        } : undefined}
      /> : null}
      <PlanMetadataModal
        plan={editingPlan}
        visible={Boolean(editingPlan)}
        onDismiss={() => setEditingPlanId(undefined)}
        onSave={(values: PlanMetadataValues) => {
          if (!editingPlan) return;
          onUpdatePlan?.(editingPlan, values);
          setEditingPlanId(undefined);
        }}
      />
      <BaseModal
        visible={Boolean(deletingPlan)}
        title="Delete plan?"
        titleIcon={<Icon name="trash" size={20} color="danger" />}
        onDismiss={() => setDeletingPlanId(undefined)}
        footer={
          <>
            <Button title="Cancel" variant="outlined" color="gray" onPress={() => setDeletingPlanId(undefined)} />
            <Button
              title="Delete plan"
              disabled={!deletingPlan}
              color="danger"
              onPress={() => {
                if (deletingPlan) onDeletePlan?.(deletingPlan);
                setDeletingPlanId(undefined);
              }}
            />
          </>
        }
      >
        {deletingPlan ? <Box gap="m">
          <Box flexDirection="row" alignItems="center" gap="s" padding="m" backgroundColor="gray5" borderColor="gray10" borderWidth={1} borderRadius="s">
            <PlanAvatar id={deletingPlan.id} />
            <Text variant="bodyRegular" semibold>{deletingPlan.name}</Text>
          </Box>
          <Text variant="bodySmall" color="gray">{deletingPlan.assignedAssets?.length
            ? `The ${deletingPlan.assignedAssets.length} ${deletingPlan.assignedAssets.length === 1 ? 'asset' : 'assets'} in this plan will stay in the import without a plan.`
            : 'This empty plan will be deleted.'}</Text>
        </Box> : null}
      </BaseModal>
      <BaseModal
        visible={deletingPlanIds.length > 0}
        title={deletingPlanIds.length === 1 ? 'Delete plan?' : 'Delete plans?'}
        titleIcon={<Icon name="trash" size={20} color="danger" />}
        onDismiss={() => setDeletingPlanIds([])}
        footer={<>
          <Button title="Cancel" variant="outlined" color="gray" onPress={() => setDeletingPlanIds([])} />
          <Button title={deletingPlanIds.length === 1 ? 'Delete plan' : 'Delete selected'} color="danger" disabled={!canDeleteSelected} onPress={() => {
            if (canDeleteSelected) {
              const selected = deletingPlans as NonNullable<typeof deletingPlans[number]>[];
              if (selected.length === 1 && onDeletePlan) onDeletePlan(selected[0]);
              else onDeletePlans?.(selected);
            }
            setDeletingPlanIds([]);
          }} />
        </>}
      >
        <Box gap="m">
          {deletingPlans.filter((plan) => plan !== undefined).map((plan) => <Box key={plan.id} flexDirection="row" alignItems="center" gap="s" padding="m" backgroundColor="gray5" borderColor="gray10" borderWidth={1} borderRadius="s"><PlanAvatar id={plan.id} /><Text variant="bodyRegular" semibold>{plan.name}</Text></Box>)}
          <Text variant="bodySmall" color="gray">{deletingPlanIds.length} {deletingPlanIds.length === 1 ? 'plan' : 'plans'} will be deleted. {deletingAssetCount} {deletingAssetCount === 1 ? 'asset' : 'assets'} will stay in the import without a plan.</Text>
        </Box>
      </BaseModal>
    </Stack>
  );
}

export default PlanGroupingSurface;
