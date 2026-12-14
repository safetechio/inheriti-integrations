import type { Ref } from 'react';
import type { ReviewRecoveryHandle } from '../../../AssetReviewQueue/types';
import { ImportCoverage } from '../../../AssetReviewQueue/components/ImportCoverage';
import { AssetReviewQueue } from '../../../AssetReviewQueue';
import { FinalStagingChecklist, type ChecklistItem } from '../../../FinalStagingChecklist';
import { PlanGroupingSurface, type PlanDraft } from '../../../PlanGroupingSurface';
import type {
  FolderWorkspaceProps,
  PlanGroupingSurfaceProps,
} from '../../../PlanGroupingSurface/types';
import { SourceImportStatus } from '../../../SourceImportStatus';
import { StagingBatchStatus, type StagingBatchStatusProps } from '../../../StagingBatchStatus';
import { Button, Stack } from '@main-components';
import type { ImporterFlowReadiness } from '../../application/flow-readiness';
import { type ImporterFlowStage, useImporterFlow } from '../../hooks/use-importer-flow';

type ImporterFlowState = ReturnType<typeof useImporterFlow>;
type StageContentProps = {
  folders?: FolderWorkspaceProps;
  stage: ImporterFlowStage;
  description: string;
  checklist: ChecklistItem[];
  flow: ImporterFlowState;
  recoveryRef?: Ref<ReviewRecoveryHandle>;
  readyToSelect: boolean;
  onReviewNoticeVisibleChange: (visible: boolean) => void;
  selectedPlanId?: string;
  onSelectPlan: (id: string) => void;
  onCreatePlan: NonNullable<PlanGroupingSurfaceProps['onCreatePlan']>;
  onDeletePlan: (plan: PlanDraft) => void;
  onDeletePlans: (plans: PlanDraft[]) => void;
  onAddFiles?: () => void;
  onViewWarnings?: (file: import('../../../SourceImportStatus').ImportFile) => void;
  confirmationNumber?: string;
  organizationKeyLoaded: boolean;
  organizationKeyError?: string | null;
  canSimulateOrganizationKeyRelease?: boolean;
  onOpenLocalReleaseSimulator?: () => void;
  readiness: ImporterFlowReadiness;
  blockerCount: number;
  stagingBatch?: Omit<StagingBatchStatusProps, 'plans'>;
};

export function StageContent({
  folders,
  stage,
  description,
  checklist,
  flow,
  recoveryRef,
  readyToSelect,
  onReviewNoticeVisibleChange,
  selectedPlanId,
  onSelectPlan,
  onCreatePlan,
  onDeletePlan,
  onDeletePlans,
  onAddFiles,
  onViewWarnings,
  confirmationNumber,
  organizationKeyLoaded,
  organizationKeyError,
  canSimulateOrganizationKeyRelease,
  onOpenLocalReleaseSimulator,
  readiness,
  blockerCount,
  stagingBatch,
}: StageContentProps) {
  if (stage === 'sources')
    return (
      <SourceImportStatus
        files={flow.files}
        description={description}
        onAddFiles={onAddFiles ?? flow.onAddFiles}
        onRetry={flow.retrySource}
        onUnlock={flow.unlockSource}
        onViewWarnings={onViewWarnings ?? flow.onViewWarnings}
        onRemove={flow.removeSource}
      />
    );
  if (stage === 'assets')
    return (
      <AssetReviewQueue
        assets={flow.assets}
        sourceFiles={flow.files}
        recoveryRef={recoveryRef}
        readyToSelect={readyToSelect}
        onContinue={flow.canGoNext ? flow.goNext : undefined}
        onNoticeVisibleChange={onReviewNoticeVisibleChange}
        selectedId={flow.selectedAssetId}
        onSelect={flow.selectAsset}
        onAction={flow.reviewAsset}
        onReviewAssets={flow.reviewAssets}
        onUndoReviewBatch={flow.undoReviewBatch}
        canUndoReviewBatch={flow.canUndoReviewBatch}
        onAcceptAllEligible={flow.acceptAllEligible}
        onUndoAcceptAll={flow.undoAcceptAll}
        autoAdvance={flow.reviewAutoAdvance}
        resolveSourceValue={flow.resolveSourceValue}
        onMapField={flow.mapField}
        onEditPlainText={flow.editPlainText}
        preservation={flow.preservation}
      />
    );
  if (stage === 'plans')
    return (
      <PlanGroupingSurface
        folders={folders}
        unassigned={flow.unassigned}
        plans={flow.plans}
        description={description}
        selectedPlanId={selectedPlanId}
        onSelectPlan={(plan) => onSelectPlan(plan.id)}
        onAssign={flow.assignAsset}
        onUnassign={flow.unassignAsset}
        onAssignMany={flow.assignAssets}
        onUnassignMany={flow.unassignAssets}
        onAutoGroup={flow.autoGroupUnassigned}
        onUndo={flow.undoPlans}
        onRedo={flow.redoPlans}
        canUndo={flow.canUndoPlans}
        canRedo={flow.canRedoPlans}
        onCreatePlan={onCreatePlan}
        onCreatePlansFromAssets={flow.createPlansFromAssets}
        onCopySourceStructure={flow.copySourceStructure}
        onDeletePlan={onDeletePlan}
        onDeletePlans={onDeletePlans}
        onUpdatePlan={flow.updatePlan}
        onMovePlans={flow.movePlans}
      />
    );

  const keyReady = organizationKeyLoaded;
  const keyError =
    organizationKeyError === 'master_key_not_claimed'
      ? 'The Organization Key has not been claimed yet. Claim it on your SafeKey device, then retry the release.'
      : organizationKeyError;
  const encryptionReady = ['encrypted', 'staged'].includes(flow.stagingState);
  const batchRunning = Boolean(stagingBatch?.running && stagingBatch.items.length);
  const items = checklist.map((item) => {
    if (item.label === 'Imported sources reviewed')
      return {
        ...item,
        complete: readiness.sources,
        detail: readiness.sources
          ? 'Every source is imported; warnings remain visible.'
          : 'Unlock or retry every blocked source.',
        fixLabel: 'Review sources',
        onFix: () => flow.goTo('sources'),
      };
    if (item.label === 'Suggestions reviewed')
      return {
        ...item,
        complete: readiness.assets,
        detail: readiness.assets
          ? 'Asset decisions and source field coverage are complete.'
          : 'Resolve pending asset decisions, fields, and notes destinations.',
        fixLabel: 'Review Assets',
        onFix: () => flow.goTo('assets'),
      };
    if (item.label === 'Plan assignment')
      return {
        ...item,
        complete: readiness.plans,
        detail: flow.unassigned.length
          ? `${flow.unassigned.length} Assets still need a Plan assignment.`
          : readiness.plans
            ? 'Every accepted Asset has a valid Plan draft.'
            : 'Resolve the invalid Plan draft.',
        fixLabel: 'Review Plans',
        onFix: () => flow.goTo('plans'),
      };
    if (item.label === 'Organization Key' || item.label === 'Load Organisation Key')
      return {
        ...item,
        label: confirmationNumber ? 'Confirm access' : 'Load Organisation Key',
        confirmationNumber,
        complete: keyReady,
        loading: flow.stagingState === 'releasing',
        error: keyReady ? undefined : (keyError ?? undefined),
        detail: confirmationNumber ? 'Enter this number in SafeKey Mobile' : keyReady
          ? 'Key securely loaded.'
          : keyError
            ? 'The Organization Key could not be loaded from SafeKey Mobile.'
            : flow.stagingState === 'releasing'
              ? 'Waiting for SafeKey Mobile to release the key.'
              : 'Send a key release request to SafeKey Mobile.',
        fixLabel:
          flow.stagingState === 'releasing'
            ? 'Cancel request'
            : keyError
              ? 'Retry release'
              : 'Send request to SafeKey Mobile',
        onFix:
          flow.stagingState === 'releasing'
            ? flow.cancelStage
            : !keyReady
              ? flow.requestOrganizationKey
              : undefined,
        fixDisabled: flow.stagingState !== 'releasing' && !readiness.staging,
        secondaryFixLabel: 'Simulate locally',
        onSecondaryFix:
          flow.stagingState === 'releasing' && canSimulateOrganizationKeyRelease
            ? onOpenLocalReleaseSimulator
            : undefined,
      };
    if (item.label === 'Encryption' || item.label === 'Secure staging')
      return {
        ...item,
        label: 'Secure staging',
        complete: encryptionReady,
        loading: flow.stagingState === 'encrypting',
        error:
          flow.stagingState === 'retry' || flow.stagingState === 'failed-stage'
            ? 'Some Plans were not staged. Retry only the affected Plans below.'
            : undefined,
        detail:
          flow.stagingState === 'encrypting'
            ? 'Encrypting data & transmitting to Inheriti® Business for staging.'
            : encryptionReady
              ? 'Protected fields were encrypted locally with the Organization Key.'
              : 'Encrypt protected fields locally before sending the draft plans to Inheriti® Business.',
      };
    return item;
  });

  return (
    <Stack gap="m">
      {flow.executionCoverage ? (
        <ImportCoverage
          coverage={flow.executionCoverage}
          sourceNames={new Map(flow.files.map((file) => [file.id ?? file.name, file.name]))}
          assetNames={new Map(flow.assets.map((asset) => [asset.id, asset.name]))}
        />
      ) : null}
      <FinalStagingChecklist
        state={flow.stagingState}
        items={items}
        description={description}
        canStage={readiness.staging && keyReady}
        onStage={flow.markStaged}
        onStartAgain={flow.startAgain}
        showActions={true}
        planProgress={batchRunning}
        secureHeaderAction={
          batchRunning ? (
            <Button
              title="Cancel staging"
              variant="outlined"
              color="gray"
              size="sm"
              onPress={() => stagingBatch?.onCancel()}
            />
          ) : null
        }
        blockerCount={blockerCount}
        progress={
          stagingBatch ? (
            <StagingBatchStatus
              items={stagingBatch.items}
              plans={flow.plans}
              running={stagingBatch.running}
              onRetryCreate={stagingBatch.onRetryCreate}
              onRetryConfigure={stagingBatch.onRetryConfigure}
              onCancel={stagingBatch.onCancel}
              embedded
            />
          ) : null
        }
      />
    </Stack>
  );
}

export default StageContent;
