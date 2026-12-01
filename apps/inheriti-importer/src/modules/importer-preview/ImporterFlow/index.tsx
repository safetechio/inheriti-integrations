import { useMemo, useRef, useState, type ReactNode } from 'react';
import { Box, ProgressBar, Text } from '@main-components';
import type { SourceCoverage } from '@modules/mapping/application/source-coverage';
import type { ImportReviewControls } from '../AssetReviewQueue/import-review-controls';
import type { ReviewAsset } from '../AssetReviewQueue';
import { indexAssetReviewIssues } from '../AssetReviewQueue/asset-review-issues';
import { getReviewBlockers } from '../AssetReviewQueue/review-blockers';
import type { ReviewRecoveryHandle } from '../AssetReviewQueue/types';
import type { ChecklistItem, StagingState } from '../FinalStagingChecklist';
import type { GroupingAsset, PlanDraft } from '../PlanGroupingSurface';
import type { FolderWorkspaceProps } from '../PlanGroupingSurface/types';
import type { ImportFile } from '../SourceImportStatus';
import type { StagingBatchStatusProps } from '../StagingBatchStatus';
import type { ImporterFlowReadiness } from './application/flow-readiness';
import { FlowActions } from './components/FlowActions';
import { FlowHeader, CancelImportControl } from './components/FlowHeader';
import { FlowStepper } from './components/FlowStepper';
import { QuickGuide } from './components/QuickGuide';
import { StageContent } from './components/StageContent';
import { SourceOmissionsModal } from './components/SourceOmissionsModal';
import { useSourceOmissionConfirmation } from './hooks/use-source-omission-confirmation';
import { LocalOrganizationKeyReleaseModal } from './components/LocalOrganizationKeyReleaseModal';
import { ModalPortal } from '@modules/_shared/ui/components/Base/Portal';
import { StagingSuccess } from '../FinalStagingChecklist/components/StagingSuccess';
import {
  importerFlowStages,
  type ImporterFlowStage,
  useImporterFlow,
  type ImporterFlowCallbacks,
} from './hooks/use-importer-flow';
import './styles.css';

export type ImporterFlowProps = {
  folders?: FolderWorkspaceProps;
  headerActions?: ReactNode;
  files: ImportFile[];
  assets: ReviewAsset[];
  preservation?: ImportReviewControls;
  executionCoverage?: SourceCoverage;
  unassigned: GroupingAsset[];
  plans: PlanDraft[];
  checklist: ChecklistItem[];
  initialStage?: ImporterFlowStage;
  initialStagingState?: StagingState;
  autoAdvance?: boolean;
  quickGuide?: 'manual' | 'auto';
  callbacks?: ImporterFlowCallbacks;
  stagingState?: StagingState;
  stagingReady?: boolean;
  organizationKeyLoaded?: boolean;
  organizationKeyError?: string | null;
  canSimulateOrganizationKeyRelease?: boolean;
  stagingBatch?: Omit<StagingBatchStatusProps, 'plans'>;
};

export function ImporterFlow({
  folders,
  headerActions,
  files,
  assets,
  preservation,
  executionCoverage,
  unassigned,
  plans,
  checklist,
  initialStage,
  initialStagingState,
  autoAdvance = true,
  quickGuide,
  callbacks,
  stagingState,
  stagingReady = true,
  organizationKeyLoaded,
  organizationKeyError,
  canSimulateOrganizationKeyRelease = false,
  stagingBatch,
}: ImporterFlowProps) {
  const controlled =
    callbacks || stagingState ? { callbacks: callbacks ?? {}, stagingState } : undefined;
  const flow = useImporterFlow(
    {
      files,
      assets,
      preservation,
      executionCoverage,
      unassigned,
      plans,
      initialStage,
      initialStagingState,
      autoAdvance,
    },
    controlled,
  );
  const [selectedPlanId, setSelectedPlanId] = useState<string | undefined>(plans[0]?.id);
  const [localReleaseSimulatorVisible, setLocalReleaseSimulatorVisible] = useState(false);
  const stage = flow.stage;
  const assignedCount = flow.plans.reduce((sum, plan) => sum + plan.assets, 0);
  const assignmentTotal = flow.unassigned.length + assignedCount;
  const assignmentPercent = Math.round((100 * assignedCount) / Math.max(1, assignmentTotal));
  const recoveryRef = useRef<ReviewRecoveryHandle>(null);
  const flowLocked = ['releasing', 'encrypting', 'retry', 'failed-stage', 'staged'].includes(
    flow.stagingState,
  );
  const keyLoaded =
    organizationKeyLoaded ??
    [
      'configured',
      'verified',
      'encrypted',
      'encrypting',
      'staged',
      'failed-stage',
      'retry',
    ].includes(flow.stagingState);
  const undecided = flow.assets.filter(
    (item) => !['accepted', 'excluded'].includes(item.status),
  ).length;
  const allAssetsExcluded =
    flow.assets.length > 0 && flow.assets.every(({ status }) => status === 'excluded');
  const showExcludedRecovery = stage === 'assets' && allAssetsExcluded;
  const reviewBlockers =
    stage === 'assets' && !flow.canGoNext
      ? getReviewBlockers(flow.assets, flow.preservation?.coverage)
      : undefined;
  const onlyDecisionsRemain = Boolean(
    reviewBlockers?.undecidedCount &&
      !reviewBlockers.pendingNoteCount &&
      !reviewBlockers.invalidFieldCount &&
      !reviewBlockers.pendingFieldCount,
  );
  const hasRemainingAssetIssues = useMemo(() => {
    if (!onlyDecisionsRemain) return false;
    const issuesFor = indexAssetReviewIssues(flow.assets, flow.preservation?.coverage);
    return flow.assets.some(
      (asset) => asset.status !== 'excluded' && issuesFor(asset).issueCount > 0,
    );
  }, [onlyDecisionsRemain, flow.assets, flow.preservation?.coverage]);
  const readyToSelect = onlyDecisionsRemain && !hasRemainingAssetIssues && Boolean(flow.reviewAssets);
  const selectionGuidance =
    undecided < flow.assets.length ? (
      <>
        {undecided} {undecided === 1 ? 'asset' : 'assets'} left to review.{' '}
        <strong>Accept or exclude</strong> {undecided === 1 ? 'it' : 'them'} to continue.
      </>
    ) : (
      <>
        Almost there. <strong>Select the assets you want to import</strong>, then click{' '}
        <strong>Accept selected</strong>. Exclude the rest to continue.
      </>
    );
  const reviewIssues = reviewBlockers
    ? [
        {
          count: reviewBlockers.pendingNoteCount,
          summary: `${reviewBlockers.pendingNoteCount} ${reviewBlockers.pendingNoteCount === 1 ? 'note needs' : 'notes need'} a destination`,
          action: 'Resolve notes',
        },
        {
          count: reviewBlockers.undecidedCount,
          summary: `Accept or exclude ${reviewBlockers.undecidedCount} ${reviewBlockers.undecidedCount === 1 ? 'asset' : 'assets'} to continue`,
          action: readyToSelect
            ? 'Select all pending assets'
            : hasRemainingAssetIssues || reviewBlockers.invalidFieldCount || reviewBlockers.pendingFieldCount
              ? 'Review issues'
              : 'Review assets',
        },
        {
          count: reviewBlockers.invalidFieldCount,
          summary: `${reviewBlockers.invalidFieldCount} ${reviewBlockers.invalidFieldCount === 1 ? 'field has an invalid mapping' : 'fields have invalid mappings'}`,
          action: 'Fix mappings',
        },
        {
          count: reviewBlockers.pendingFieldCount,
          summary: `${reviewBlockers.pendingFieldCount} field ${reviewBlockers.pendingFieldCount === 1 ? 'issue' : 'issues'}`,
          action: 'Resolve fields',
        },
      ].filter(({ count }) => count > 0)
    : [];
  const firstReviewIssue = reviewIssues[0];
  const sourceIssueGroups =
    Number(flow.files.length === 0) +
    Number(
      flow.files.some((file) => file.status === 'unlock-required' || file.status === 'unlocking'),
    ) +
    Number(flow.files.some((file) => file.status === 'failed' || file.status === 'retrying'));
  const planIssueGroups = Number(flow.unassigned.length > 0) + Number(!flow.readiness.plans);
  const assetIssueGroups = Number(
    !flow.assets.length || allAssetsExcluded || undecided > 0 || preservation?.coverage.ready === false,
  );
  const blockerCount =
    sourceIssueGroups +
    assetIssueGroups +
    planIssueGroups +
    Number(
      stage === 'staging' &&
        executionCoverage?.ready === false &&
        preservation?.coverage.ready !== false,
    );
  const readiness: ImporterFlowReadiness = {
    sources: flow.readiness.sources,
    assets: flow.readiness.assets,
    plans: flow.readiness.plans,
    staging: flow.readiness.staging && stagingReady,
  };
  const sourceConfirmation = useSourceOmissionConfirmation(
    flow.files,
    readiness.sources && !flowLocked,
    flow.goTo,
  );
  function selectStage(destination: ImporterFlowStage) {
    if (stage === 'sources' && destination !== 'sources') {
      sourceConfirmation.continueTo(destination);
    } else {
      flow.goTo(destination);
    }
  }

  const stageDescription = getStageDescription({
    stage,
    stagingState: flow.stagingState,
    sourceIssueGroups,
    planIssueGroups,
    blockerCount,
    keyLoaded,
  });
  const stageHelper =
    stage === 'assets' && flow.assets.length > 0 && undecided === 0
      ? allAssetsExcluded
        ? 'All assets are excluded.'
        : flow.canGoNext
          ? 'Asset review is complete.'
          : 'Resolve the remaining import decisions before continuing.'
      : stageHelpers[stage];

  if (stage === 'staging' && flow.stagingState === 'staged') {
    return (
      <ModalPortal visible>
        <Box
          position="fixed"
          top={0}
          right={0}
          bottom={0}
          left={0}
          alignItems="center"
          justifyContent="center"
          backgroundColor="gray5"
          padding="l"
        >
          <Box
            accessibilityRole="dialog"
            accessibilityLabel="Import staged"
            aria-modal="true"
            width="100%"
            maxWidth={640}
          >
            <StagingSuccess onStartAgain={flow.startAgain} />
          </Box>
        </Box>
      </ModalPortal>
    );
  }

  return (
    <Box className={`importer-flow-page${stage === 'plans' ? ' is-plan-grouping' : ''}`}>
      <FlowHeader actions={headerActions} />
      <Box className="importer-flow-workspace">
        <FlowStepper
          stage={stage}
          onSelect={selectStage}
          files={flow.files}
          assets={flow.assets}
          unassigned={flow.unassigned}
          plans={flow.plans}
          readiness={readiness}
          organizationKeyLoaded={keyLoaded}
          locked={flowLocked}
        />
        <Box className="importer-flow-center">
          <Box
            className="importer-flow-stage-header"
            flexDirection="row"
            alignItems="flex-start"
            justifyContent="space-between"
            flexWrap="wrap"
            gap="m"
          >
            <Box gap="xxs" style={{ flex: '1 1 360px', minWidth: 0 }}>
              <Box gap="xxs">
                <Text variant="importerEyebrow" color="gray">
                  Step {flow.index + 1} of {importerFlowStages.length}
                </Text>
                <Text className="stage-headline" variant="importerStageHeadline">
                  {stage === 'staging' && flow.stagingState === 'staged'
                    ? 'Import staged'
                    : stageHeadline(stage)}
                </Text>
              </Box>
              <Text variant="importerFooterNote" color="gray">
                {stageHelper}
              </Text>
            </Box>
            {flow.stagingState !== 'staged' ? (
              <Box flexDirection="row" alignItems="center" gap="s">
                {/* Keep the guide available in its dedicated previews while it is hidden in the app. */}
                {quickGuide && (stage === 'assets' || stage === 'plans') ? (
                  <QuickGuide
                    key={`${stage}-${flowLocked}`}
                    stage={stage}
                    disabled={flowLocked}
                    autoOpen={quickGuide === 'auto'}
                  />
                ) : null}
                <CancelImportControl
                  fileCount={flow.files.length}
                  planCount={flow.plans.length}
                  onCancel={flow.cancel}
                />
              </Box>
            ) : null}
          </Box>
          {stage === 'plans' ? (
            <Box className="importer-assignment-progress" gap="xs">
              <Box flexDirection="row" justifyContent="space-between">
                <Text variant="bodySmall" color="gray">
                  {assignedCount} of {assignmentTotal} {assignmentTotal === 1 ? 'asset' : 'assets'} assigned
                </Text>
                <Text variant="bodySmall" color="gray">
                  {assignmentPercent}%
                </Text>
              </Box>
              <ProgressBar
                value={assignedCount}
                max={assignmentTotal}
                tone="primary"
                label="Asset assignment progress"
              />
            </Box>
          ) : null}
          <Box
            className={`importer-flow-scroll${stage === 'assets' ? ' is-asset-review' : stage === 'plans' ? ' is-plan-grouping' : ''}`}
          >
            <StageContent
              folders={folders}
              stage={stage}
              description={stageDescription}
              checklist={checklist}
              flow={flow}
              recoveryRef={recoveryRef}
              selectedPlanId={selectedPlanId}
              onSelectPlan={setSelectedPlanId}
              onCreatePlan={(options) => {
                const id = flow.createPlan(options);
                if (id) setSelectedPlanId(id);
                return id;
              }}
              onDeletePlan={(plan) => {
                flow.deletePlan(plan);
                if (selectedPlanId === plan.id)
                  setSelectedPlanId(flow.plans.find((item) => item.id !== plan.id)?.id);
              }}
              onDeletePlans={(selected) => {
                flow.deletePlans(selected);
                if (selected.some((plan) => plan.id === selectedPlanId))
                  setSelectedPlanId(
                    flow.plans.find((plan) => !selected.some((item) => item.id === plan.id))?.id,
                  );
              }}
              onAddFiles={flow.onAddFiles}
              onViewWarnings={flow.onViewWarnings}
              organizationKeyLoaded={keyLoaded}
              organizationKeyError={organizationKeyError}
              canSimulateOrganizationKeyRelease={canSimulateOrganizationKeyRelease}
              onOpenLocalReleaseSimulator={() => setLocalReleaseSimulatorVisible(true)}
              readiness={readiness}
              blockerCount={blockerCount}
              stagingBatch={stagingBatch}
            />
          </Box>
          <FlowActions
            canGoBack={flow.canGoBack && !flowLocked}
            canGoNext={flow.canGoNext && (stage !== 'sources' || !flowLocked)}
            onBack={flow.goBack}
            onNext={stage === 'sources' ? () => selectStage('assets') : flow.goNext}
            showComplete={stage !== 'staging'}
            nextLabel={nextAction[stage]}
            summary={
              stage === 'plans'
                ? `${flow.plans.length} draft ${flow.plans.length === 1 ? 'plan' : 'plans'} · ${flow.unassigned.length ? `${flow.unassigned.length} ${flow.unassigned.length === 1 ? 'asset' : 'assets'} without a plan` : 'All assets assigned'}`
                : showExcludedRecovery
                  ? 'Restore and accept at least one asset to continue.'
                  : readyToSelect
                    ? selectionGuidance
                    : firstReviewIssue
                      ? reviewIssues.map(({ summary }) => summary).join(' · ')
                      : undefined
            }
            recovery={
              showExcludedRecovery
                ? { label: 'View excluded assets', onPress: () => recoveryRef.current?.showExcluded() }
                : firstReviewIssue && {
                    label: firstReviewIssue.action,
                    highlight: readyToSelect,
                    onPress: () => recoveryRef.current?.resolve(readyToSelect),
                  }
            }
          />
        </Box>
      </Box>
      {stage === 'sources' && sourceConfirmation.visible && (
        <SourceOmissionsModal
          sources={sourceConfirmation.sources}
          onDismiss={sourceConfirmation.dismiss}
          onConfirm={sourceConfirmation.confirm}
        />
      )}
      <LocalOrganizationKeyReleaseModal
        visible={localReleaseSimulatorVisible}
        onDismiss={() => setLocalReleaseSimulatorVisible(false)}
        onRelease={async (recoveryCode) => {
          await flow.simulateOrganizationKeyRelease(recoveryCode);
          setLocalReleaseSimulatorVisible(false);
        }}
      />
    </Box>
  );
}

const nextAction = {
  sources: 'Continue',
  assets: 'Continue',
  plans: 'Continue',
  staging: 'Encrypt and stage',
};

const stageDescriptions = {
  sources: 'Confirm imported sources',
  assets: 'Review detected assets',
  plans: 'Draft plan creation',
  staging: 'Authorise plan staging',
};

const stageHelpers = {
  sources: 'Add or remove sources from the list below.',
  assets: 'Review each asset’s assigned type and data, then accept or exclude it from the import.',
  plans:
    'Drag assets or source folders onto your organisation’s folders to create plans, or onto a draft plan to add them.',
  staging: 'Secure your draft plans and data for transmission to Inheriti® Business.',
};

function stageHeadline(stage: keyof typeof stageDescriptions) {
  return stageDescriptions[stage];
}

function getStageDescription({
  stage,
  stagingState,
  sourceIssueGroups,
  planIssueGroups,
  blockerCount,
  keyLoaded,
}: {
  stage: ImporterFlowStage;
  stagingState: StagingState;
  sourceIssueGroups: number;
  planIssueGroups: number;
  blockerCount: number;
  keyLoaded: boolean;
}) {
  if (stage === 'sources' && sourceIssueGroups)
    return 'Unlock or retry affected files, or remove them before continuing.';
  if (stage === 'plans' && planIssueGroups)
    return 'Create valid Plans and assign every accepted Asset before continuing.';
  if (stage !== 'staging') return 'This step is clear.';
  if (stagingState === 'staged')
    return 'Import complete. Continue in Inheriti® Business to review it.';
  if (stagingState === 'releasing') return 'Waiting for release from SafeKey Mobile.';
  if (stagingState === 'retry' || stagingState === 'failed-stage')
    return 'Retry failed Plans below; staged Plans will not run again.';
  if (blockerCount)
    return `${blockerCount} blocker${blockerCount === 1 ? '' : 's'} left — review the previous steps.`;
  if (stagingState === 'waiting-release')
    return 'Request the Organization Key from SafeKey Mobile to continue.';
  if (!keyLoaded) return 'Request the Organization Key from SafeKey Mobile to continue.';
  return 'Nothing blocking. Encryption runs locally before transmission.';
}

export default ImporterFlow;
