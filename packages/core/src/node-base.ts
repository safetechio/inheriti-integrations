export { nodeOrganizationAccess, readNodeEnrollment, installNodeEnrollment } from './node-enrollment.js';
export { enrollmentKey, enrollmentDigest } from './organization-access.js';
export type { EnrollmentScope, RelayDisplay, OrganizationAccess } from './organization-access.js';
import { trustedCustody, type OrganizationAccess } from './organization-access.js';
import * as sdkNode from '@safetech/inheriti-client-sdk/node-base';
export { TOTP_DEFAULTS, TOTP_MIN_PERIOD, TOTP_MAX_PERIOD, generateTotpCode, normalizeTotpAlgorithm, normalizeTotpSecret, normalizeTotpSettings } from '@safetech/inheriti-core-sdk/node';
import { MemoryKeyVault, createNodeElementsClient, HttpElementsApiPort, exportProtectedRevealAsset } from '@safetech/inheriti-client-sdk/node-base';
import { SocketIoSharedPlanEventListener } from '@safetech/inheriti-core-sdk/shared-configuration/vanilla';
import { io } from 'socket.io-client';
import type { DeclaredMasterKeySource, KeyVault, ListPlansInput, MasterKeyResolver, PlanDetail, PlanPage } from '@safetech/inheriti-client-sdk';
import { ElementsIntegrationCore } from './index.js';
import type { ElementsEnvironment, OperatorAuthFacade } from './index.js';
import { SdkPlanFacade } from './plans.js';
import { composeOperatorAuth } from './operator-auth.js';
import type { OperatorAuthOptions, OperatorAuthRuntime } from './operator-auth.js';
import { composeRevealWorkflows } from './workflows.js';
import { businessApiTransport } from './business-api-transport.js';

/**
 * The SDK's Node entry exports the operator-auth runtime, but its `node.d.ts` re-exports the module
 * as a directory, which `node16` resolution cannot follow — so the values are real at runtime and
 * invisible to the type checker. Types come from the barrel, values from here (D028).
 */
const nodeAuthRuntime = sdkNode as unknown as OperatorAuthRuntime;

export function createNodeProviderAuth(configuration: OperatorAuthOptions['configuration']): OperatorAuthFacade {
  return composeOperatorAuth(nodeAuthRuntime, { configuration });
}

export type NodeIntegrationCoreOptions = OperatorAuthOptions & {
  apiUrl: string;
  organizationAccess?: OrganizationAccess;
  environment: ElementsEnvironment;
  masterKeys?: MasterKeyResolver;
  keyVault?: KeyVault;
  auth?: OperatorAuthFacade;
  /**
   * What custody this host holds locally: a passphrase-derived key, key material it already has, or
   * nothing. The Client SDK composes acquisition around it — a host that can derive never asks
   * anyone, and one that cannot asks the device holding the key. A host never chooses between them.
   */
  masterKey?: { source?: DeclaredMasterKeySource };
  liveConfirmation?: string;
} & ({ applicationId: string; business?: never; organizationId?: never; businessAuthority?: never }
  | { business: true; organizationId?: string; applicationId?: never; businessAuthority?: 'business' | 'safeid-oidc' });

export type NodeIntegrationCore = ElementsIntegrationCore<ListPlansInput, PlanPage, PlanDetail>;

/**
 * One call from a Node host (CLI, VS Code extension host) to a composed core: real PKCE/device
 * login, real single-flight refresh, and real plan reads against Elements. The bearer token is
 * pulled from the auth client per request, so a refresh mid-session is invisible to the host.
 */
export function createNodeIntegrationCore(options: NodeIntegrationCoreOptions): NodeIntegrationCore {
  if (options.organizationAccess && (!options.business || options.organizationAccess.organizationId !== options.organizationId))
    throw new Error('invalid_organization_access');
  const auth = options.auth ?? composeOperatorAuth(nodeAuthRuntime, options);
  const bearer = async () => (await auth.getAccessToken()) ?? null;
  const transport = options.business && options.businessAuthority !== 'safeid-oidc'
    ? businessApiTransport(options.apiUrl, auth, options.fetchImpl ?? globalThis.fetch.bind(globalThis)) : options.fetchImpl;
  const elements = createNodeElementsClient({
    apiUrl: options.apiUrl,
    environment: options.environment,
    getBearerToken: bearer,
    ...(options.business ? { business: true as const, ...(options.organizationId !== undefined ? { organizationId: options.organizationId } : {}) }
      : { applicationId: options.applicationId }),
    ...(options.masterKeys ? { masterKeys: options.masterKeys } : {}),
    ...(options.keyVault ? { keyVault: options.keyVault } : {}),
    ...(options.masterKey ? { masterKey: options.masterKey } : {}),
    ...(options.organizationAccess ? trustedCustody(options.organizationAccess, options.keyVault ?? new MemoryKeyVault()) : {}),
    ...(transport ? { transport } : {}),
  });
  const fileAccessApi = options.business ? new HttpElementsApiPort(options.apiUrl,
    options.environment, bearer, transport ?? globalThis.fetch.bind(globalThis),
    options.organizationId !== undefined ? { organizationId: options.organizationId } : {}) : undefined;
  return new ElementsIntegrationCore<ListPlansInput, PlanPage, PlanDetail>({
    environment: options.environment,
    ...(options.liveConfirmation === undefined ? {} : { liveConfirmation: options.liveConfirmation }),
    auth,
    elements: new SdkPlanFacade(elements),
    scopedReveals: elements,
    ...(fileAccessApi ? { protectedRevealAssets: {
      exportProtectedRevealAsset: (input) => exportProtectedRevealAsset({ ...input, api: fileAccessApi }),
    } } : {}),
    masterKeys: { forgetMasterKey: (ref) => elements.forgetMasterKey(ref),
      hasMasterKey: async (ref) => (await elements.keyVault.load(ref)) !== undefined,
      cancelMasterKeyRelaySession: (sessionId) => elements.cancelMasterKeyRelaySession(sessionId) },
    ...(fileAccessApi ? { organizations: { listOrganizations: () => fileAccessApi.listBusinessOrganizations() } } : {}),
    ...(fileAccessApi ? { internalBuilds: fileAccessApi } : {}),
    ...composeRevealWorkflows(elements),
  });
}

export { selectBusinessOrganization, BusinessOrganizationSelectionError } from '@safetech/inheriti-client-sdk/node-base';
export type { BusinessOrganization } from '@safetech/inheriti-client-sdk/node-base';
export type { InternalBuild, InternalBuildDownload } from '@safetech/inheriti-client-sdk/node-base';
export { latestIntegrationBuild } from './node-update.js';
export { suggestInboxTextAsset } from './inbox-text-asset-suggestion.js';
export type { InboxTextAssetSuggestion } from './inbox-text-asset-suggestion.js';
export { createQuickPlanOperations, quickPlanAssetCatalog } from './quick-plan.js';
export { localPlanAssetLimit } from './asset-metadata.js';
export { LocalPlanAssistant } from './local-plan-assistant.js';
export { LocalPlanSource, LocalPlanSources, localPlanInputLimits } from './local-plan-source.js';
export { LocalPlanDraftValue, localPlanQuestions, localPlanFieldMaxLength } from './local-plan-draft.js';
export { runLocalPlanBrowser } from './local-plan-browser.js';
export type { LocalPlanCreationPhase } from './local-plan-browser.js';
export { renderLocalPlanCreationProgressPage } from './local-plan-page.js';
export { createNativeWindowSession } from './node-native-window.js';
export { chooseInheritiFile, chooseSaveInheritiFile, openInheritiFile } from './node-workspace-launch.js';
export { saveProtectedFile } from './node-protected-file.js';
export { LlamaPlanModel } from './llama-plan-model.js';
export { localAssistantPaths, getLocalAssistantInstallStatus, installLocalAssistant } from './local-assistant-install.js';
export type { LocalAssistantInstallStatus, LocalAssistantInstallProgress } from './local-assistant-install.js';
export type { LocalPlanModel, LocalPlanModelRequest, LocalPlanDraft, LocalPlanClarification, LocalPlanHints, LocalSource, SourceReference } from './local-plan-assistant.js';
export { createPlanEditOperations } from './plan-edit.js';
export function createNodePlanEventListener(apiUrl: string, getBearerToken: () => Promise<string | null>) {
  const { socket, close } = createAuthorizedSocket(apiUrl, getBearerToken);
  const listener = new SocketIoSharedPlanEventListener(socket);
  return { listener, close: () => { close(); listener.destroy(); } };
}
export function createNodeInboxEventListener(apiUrl: string, getBearerToken: () => Promise<string | null>,
  onChange: (signal: { tenantId: string; conversationId: string; messageId: string; status: string; recipientStatus?: string; senderMemberId?: string; memberId?: string; memberName?: string } | { tenantId: string; kind: 'PARTICIPANTS' } | { tenantId: string; kind: 'CONVERSATIONS'; conversationId?: string; action?: 'CREATED' | 'ADD' | 'REMOVE'; memberId?: string; memberName?: string; participantRevision?: number }) => void,
  onConnect: () => void, tenantId: string,
  onPresence: (snapshot: { tenantId: string; memberIds: string[]; checkedAt: string } | null) => void) {
  const { socket, close } = createAuthorizedSocket(apiUrl, getBearerToken);
  socket.on('inbox:changed', onChange);
  const heartbeat = () => socket.emit('inbox:presence:heartbeat', { tenantId });
  let interval: ReturnType<typeof setInterval> | undefined;
  socket.on('connect', () => {
    onConnect();
    heartbeat();
    interval = setInterval(heartbeat, 20_000);
  });
  socket.on('inbox:presence', (snapshot: { tenantId: string; memberIds: string[]; checkedAt: string }) => {
    if (snapshot?.tenantId === tenantId && Array.isArray(snapshot.memberIds) && !Number.isNaN(Date.parse(snapshot.checkedAt))) onPresence(snapshot);
  });
  socket.on('disconnect', () => { clearInterval(interval); interval = undefined; onPresence(null); });
  socket.connect();
  return () => { clearInterval(interval); close(); socket.removeAllListeners(); };
}

function createAuthorizedSocket(apiUrl: string, getBearerToken: () => Promise<string | null>) {
  let closed = false;
  let lastToken: string | null = null;
  const socket = io(new URL(apiUrl).origin, {
    autoConnect: false,
    auth: (callback) => {
      Promise.resolve().then(getBearerToken).then((token) => {
        if (closed) return callback({ token: '' });
        lastToken = token;
        callback({ token: token ?? '' });
      }).catch(() => callback({ token: '' }));
    },
  });
  socket.on('disconnect', (reason) => {
    if (closed || reason !== 'io server disconnect') return;
    const disconnectedToken = lastToken;
    Promise.resolve().then(getBearerToken).then((token) => {
      if (!closed && token && token !== disconnectedToken) socket.connect();
    }).catch(() => undefined);
  });
  return { socket, close: () => { closed = true; socket.disconnect(); } };
}
export { createOrganizationKeys } from './organization-keys.js';
export type { EditRecoveryRecord, EditRecoveryStore } from '@safetech/inheriti-client-sdk/node-base';
export type { QuickPlanInput } from '@safetech/inheriti-client-sdk/node-base';
export type { QuickPlanEditPhase, QuickPlanEditApprovalProgress } from '@safetech/inheriti-client-sdk/node-base';

export type { ListPlanLogsInput, OperatorSession, OperatorSessionStore, PlanDetail, PlanLog, PlanLogPage, PlanSummary } from './index.js';
export type { ListPlansInput, ListOrganizationMembersInput, ListOrganizationAuditTrailInput, OrganizationInsightsInput } from './index.js';
export { revealModeOf } from './plans.js';
export { custodianShareCopy } from './custodian-copy.js';
export { createSafeKeyProPinSession, findSafeKeyProDevice, waitForSafeKeyProDevice } from './node-safekey-pro.js';
export { createNodeSafeKeyProDevice } from '@safetech/inheriti-core-sdk/node';
export { revealProgressMessage } from './reveal-progress.js';
export { INTEGRATION_AUTHORITY, BUSINESS_DEPLOYMENTS, PROTECTED_FILE_FLAGS, HOST_FEATURE_FLAGS, BUSINESS_DEVICE_CLIENT_ID, BUSINESS_INTERACTIVE_CLIENT_ID, businessDeployment, businessUiRpId } from './deployment.js';

export type { OperatorAuthFacade } from './index.js';
export { MemoryOperatorSessionStore } from './operator-auth.js';
export { createNodeAutomationRevealClient } from '@safetech/inheriti-client-sdk/node-base';
export { readOrganizationPreferences, saveOrganizationPreferences } from './node-organization-preferences.js';
export { createAutomationSetupOperations, automationRuntimeInstallInstructions, githubAutomationWorkflowLocation, isGithubAutomationSelector } from './automation-setup.js';
export { githubAutomationDevWorkflow, isManagedGithubDevWorkflow, githubDevArtifactSecretName } from './github-dev-workflow.js';
export type { AutomationSetupOperations, AutomationConnection, AutomationGrant, AutomationTrust, AutomationProvider, AutomationPlan, AutomationMember, AutomationWorkflowValue, ApprovedAutomationSetup, ApprovedAutomationField, VerifiedGithubRelease } from './automation-setup.js';
export { AUTOMATION_PROVIDERS, AutomationProviderValue } from './automation-provider.js';
export { generateAutomationRuntimeBundle } from './automation-runtime-setup.js';
export type { AutomationRuntimeInput, AutomationRuntimeBundle } from './automation-runtime-setup.js';
export { resolveAutomationFieldMappings } from './automation-field-mappings.js';
export { resolveAutomationImage } from './automation-image.js';
export type { AutomationMappingSelection } from './automation-field-mappings.js';
export { inspectCloudIdentity, inspectCloudTarget, inspectCloudTargetForPairing, previewCloudTarget, runningEcsServiceImage } from './automation-cloud-target.js';
export type { CloudTarget, CloudTargetPreview, CloudTargetInspection } from './automation-cloud-target.js';
export { inspectEc2AutomationInstance, prepareEc2AutomationService } from './automation-ec2-service.js';
export { installEc2AutomationService } from './automation-ec2-install.js';
export { installEc2Cli } from './automation-ec2-cli-install.js';
export { pairEc2Automation } from './automation-ec2-pair.js';
export type { Ec2Instance, Ec2ServiceInput, Ec2ServicePreparation } from './automation-ec2-service.js';
export { applyEcsAutomation } from './automation-ecs-apply.js';
export { pairEcsAutomation } from './automation-ecs-pair.js';
export { pairCloudRunAutomation } from './automation-cloud-run-pair.js';
export { createAwsSecretPublisher } from './automation-aws-publisher.js';
export type { EcsApplyInput, EcsApplyResult } from './automation-ecs-apply.js';
export type { EcsPairInput, EcsPairResult } from './automation-ecs-pair.js';
export { applyCloudRunAutomation, applyCloudRunServiceAutomation } from './automation-cloud-run-apply.js';
export type { CloudRunAutomationInput, CloudRunAutomationResult } from './automation-cloud-run-apply.js';
export { runLocalAutomationSetupBrowser, runLocalAutomationProofBrowser } from './local-automation-setup-browser.js';
export type { AutomationSetupResult, LocalAutomationSetupBrowserOptions } from './local-automation-setup-browser.js';

export { createAutomationStatusReader, parseAutomationStatus } from './automation-status.js';
export type { AutomationStatusSnapshot, AutomationStatusAction } from './automation-status.js';

export { businessAvailabilityCode, businessAvailabilityError } from './business-availability.js';
