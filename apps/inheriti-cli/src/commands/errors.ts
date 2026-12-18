import { businessAvailabilityCode } from '@safetech/inheriti-elements-core';
import { CLI_COMMAND } from '../install-identity.js';
import { CliConfigurationInvalid } from '../configuration.js';
import { OrganizationChoiceRequired } from '../organizations.js';
import { UsePlanInvalid } from './use.js';

export function isExplicitAutomationDenial(error: unknown): boolean {
  const value = error as { code?: unknown; message?: unknown } | null;
  return ['governance_denied', 'reveal_denied'].includes(String(value?.code ?? value?.message ?? ''));
}

export function automationExitCode(error: unknown, portable: boolean): number {
  if (isExplicitAutomationDenial(error)) return 77;
  const failure = error as { code?: unknown; exitCode?: unknown } | null;
  const status = failure?.exitCode;
  if (portable && failure?.code === 'child_command_failed' && typeof status === 'number' &&
      Number.isInteger(status) && status > 0 && status < 256 && status !== 77) return status;
  return 1;
}

export function messageFor(error: unknown, business = false, automationCommand?: string): string {
  const message = withHttpDiagnostic(operatorMessageFor(error, business, automationCommand), error);
  const operation = (error as { automationOperation?: unknown })?.automationOperation;
  const stages = {
    start: 'Starting the reveal',
    lookup: 'Reading the newly created reveal',
    status: 'Checking reveal authorization',
    key: 'Checking the plan key reference',
    relay: 'Requesting the organisation key',
  };
  return typeof operation === 'string' && Object.hasOwn(stages, operation)
    ? `Inheriti®  ·  ${stages[operation as keyof typeof stages]} failed.\n${message}` : message;
}

function httpStatusFor(error: unknown): number | undefined {
  const status = (error as { status?: unknown })?.status;
  return typeof status === 'number' && Number.isInteger(status) && status >= 400 && status <= 599 ? status : undefined;
}

function withHttpDiagnostic(message: string, error: unknown): string {
  const status = httpStatusFor(error);
  const requestId = (error as { requestId?: unknown })?.requestId;
  const details = [];
  if (status !== undefined) details.push(`HTTP ${status}`);
  if (typeof requestId === 'string' && requestId.length >= 1 && requestId.length <= 128 && !/[^A-Za-z0-9._:-]/u.test(requestId)) {
    details.push(`request ID: ${requestId}`);
  }
  return details.length ? `${message} (${details.join('; ')})` : message;
}

function operatorMessageFor(error: unknown, business: boolean, automationCommand?: string): string {
  if (error instanceof OrganizationChoiceRequired) return error.message;
  if (error instanceof CliConfigurationInvalid) return error.message;
  if (error instanceof UsePlanInvalid) return error.message;
  const availability = availabilityCodeFor(error);
  if (availability) return MESSAGES[availability]!;
  if ((error as { status?: unknown })?.status === 401) return MESSAGES.operator_reauthentication_required!;
  const networkCode = (error as { cause?: { code?: unknown } })?.cause?.code;
  if (networkCode === 'ECONNREFUSED' || networkCode === 'ENOTFOUND' || networkCode === 'ETIMEDOUT' || networkCode === 'UND_ERR_CONNECT_TIMEOUT') {
    return 'Cannot connect to the Inheriti API.';
  }
  const name = (error as { name?: unknown })?.name;
  if (name === 'TypeError' && (error as { message?: unknown })?.message === 'fetch failed') {
    return 'Cannot connect to the Inheriti API.';
  }
  if (name === 'MasterKeyRequired') {
    const system = (error as { ref?: { system?: unknown } }).ref?.system;
    return system === 'INHERITI_BUSINESS'
      ? 'The Organisation key is not available from SafeKey Mobile for this account.'
      : 'The Application key is not available from SafeKey Mobile for this account.';
  }
  const httpStatus = httpStatusFor(error);
  const code = (error as { code?: unknown })?.code;
  if (code === 'plan_governance_reconfiguration_required' ||
    (error as { details?: { error?: unknown } })?.details?.error === 'plan_governance_reconfiguration_required') {
    return MESSAGES.plan_governance_reconfiguration_required!;
  }
  if (business && code === 'plan_not_found') return 'No such plan in this Organisation.';
  if (business && code === 'action_not_allowed') return 'This Organisation is not allowed to open that. Check the integration capabilities and the asset type.';
  const deviceError = (error as { message?: unknown })?.message;
  if (typeof deviceError === 'string' && deviceError.startsWith('SAFEKEY_')) return Object.hasOwn(MESSAGES, deviceError) ? MESSAGES[deviceError]! : 'SafeKey PRO could not complete the operation.';
  if (code === 'governance_denied') return httpStatus === undefined ? (error as Error).message : MESSAGES.reveal_denied!;
  const reason = (error as { reason?: unknown })?.reason;
  if (code === 'plan_share_reconstruction_failed' && typeof reason === 'string') {
    return Object.hasOwn(RECONSTRUCTION_MESSAGES, reason) ? RECONSTRUCTION_MESSAGES[reason]! : MESSAGES.plan_share_reconstruction_failed!;
  }
  if (typeof code === 'string' && Object.hasOwn(MESSAGES, code)) return MESSAGES[code]!;
  const detailCode = (error as { details?: { error?: unknown } })?.details?.error;
  if (httpStatus !== undefined && typeof detailCode === 'string' && Object.hasOwn(MESSAGES, detailCode)) return MESSAGES[detailCode]!;
  const message = (error as { message?: unknown })?.message;
  if (typeof message === 'string' && Object.hasOwn(MESSAGES, message)) return MESSAGES[message]!;
  if (httpStatus !== undefined) return 'The Inheriti API request failed. Check the command inputs or contact support.';
  if (typeof code === 'string') return automationCommand
    ? `Automations ${automationCommand} failed (unrecognized error code). Check the command inputs and provider access.` : 'The command failed.';
  if (automationCommand) {
    if (typeof message === 'string' && /^Docker (?:build|image|run|push) failed\. Check Docker access, the Dockerfile, and registry sign-in\.$/u.test(message)) return message;
    if (typeof message === 'string' && /^Could not add Inheriti CLI to the image\. Its final stage needs npm, Node\.js and a shell(?:; this CLI version must also be published on npm)?\.$/u.test(message)) return message;
    const known: Record<string, string> = {
      'Authentication required': 'Sign in again before managing automation.',
      'Invalid Business API response': 'Inheriti® Business returned an invalid automation response. Check the service status before retrying.',
      'Invalid CLI version': 'The CLI version is invalid. Install a published channel version and retry.',
      'Invalid verified GitHub release': 'Inheriti® Business returned invalid verified release metadata. Check the integration release.',
      'Invalid GitHub workflow input': 'The GitHub workflow reference or release input is invalid. Check the repository, file and branch.',
      'Docker CLI is required. Install Docker and start it before building the image.': 'Docker CLI is required. Install Docker and start it before building the image.',
    };
    return typeof message === 'string' && known[message] ? known[message]
      : `Automations ${automationCommand} failed unexpectedly. Check the selected organisation, provider access and workload status before retrying.`;
  }
  return typeof name === 'string' && name !== 'Error' ? MESSAGES[name] ?? name : 'The command failed.';
}

export function availabilityCodeFor(error: unknown) {
  const value = error as { status?: number; code?: unknown; details?: { error?: unknown } } | null;
  const detail = value?.details?.error ?? value?.code;
  return businessAvailabilityCode(value?.status, typeof detail === 'string' ? detail : undefined);
}

export function providerDiagnosticFor(error: unknown): string | undefined {
  const descriptor = error && typeof error === 'object'
    ? Object.getOwnPropertyDescriptor(error, 'providerDiagnostic') : undefined;
  const value = descriptor?.value;
  return descriptor?.enumerable === false && typeof value === 'string' && /^(?:AWS|gcloud) CLI: \S/u.test(value) ? value : undefined;
}

export function planCreationFailureMessage(stage: 'key' | 'context' | 'save', error: unknown): string {
  return withHttpDiagnostic(planCreationMessageFor(stage, error), error);
}

function planCreationMessageFor(stage: 'key' | 'context' | 'save', error: unknown): string {
  const availability = availabilityCodeFor(error);
  if (availability) return MESSAGES[availability]!;
  const status = (error as { status?: unknown })?.status;
  if (status === 401) return MESSAGES.operator_reauthentication_required!;
  if (status === 402) return 'The Organisation has reached its plan capacity.';
  const code = (error as { code?: unknown; message?: unknown })?.code
    ?? (error as { message?: unknown })?.message;
  if (code === 'plan_creation_input_changed') return MESSAGES.plan_creation_input_changed!;
  if (code === 'master_key_not_claimed') return MESSAGES.master_key_not_claimed!;
  if (code === 'plan_storage_context_changed') return MESSAGES.plan_storage_context_changed!;
  if (code === 'plan_share_count_invalid') return MESSAGES.plan_share_count_invalid!;
  if (code === 'reconciliation_required') return MESSAGES.reconciliation_required!;
  if (stage === 'key') return 'Could not obtain the Organisation key. Check SafeKey Mobile and retry.';
  if (stage === 'context') return 'Could not prepare the plan. Check your Organisation access and retry.';
  return 'Could not save the plan. Check your access and plan data before retrying.';
}

const RECONSTRUCTION_MESSAGES: Readonly<Record<string, string>> = {
  insufficient_valid_data_shards: 'The reveal did not receive enough data shares for this plan.',
  insufficient_valid_key_shards: 'The reveal did not receive enough key shares for this plan.',
  mixed_share_sets: 'The released shares belong to different plan generations.',
  threshold_metadata_mismatch: 'The released shares do not match this plan\'s recovery threshold.',
  duplicate_data_shard: 'The reveal received the same data share more than once.',
  duplicate_key_shard: 'The reveal received the same key share more than once.',
  plan_binding_mismatch: 'A released share belongs to a different plan.',
  ciphertext_digest_mismatch: 'The released data shares could not recover the protected data.',
  v2_authentication_failed: 'The released key shares could not open the protected data.',
  shard_kind_mismatch: 'A released custodian share has the wrong type.',
  invalid_envelope_magic: 'A released share is not valid SSDP+ v2 material.',
  invalid_base64url: 'A released share has an invalid encoding.',
  envelope_truncated: 'A released share is incomplete.',
  crc32c_mismatch: 'A released share failed its integrity check.',
  insufficient_shards: 'The reveal did not receive enough data shares for this plan.',
  insufficient_key_shards: 'The reveal did not receive enough key shares for this plan.',
  conflicting_key_shards: 'The released key shares do not belong together.',
  duplicate_shard: 'The reveal received the same data share more than once.',
  invalid_shard_kind: 'A released share has the wrong type.',
  unsupported_envelope_version: 'A released share uses an unsupported SSDP+ version.',
  unsupported_v2_suite: 'A released share uses an unsupported SSDP+ suite.',
  ssdp_v2_worker_failed: 'The local SSDP+ reconstruction worker failed.',
  ssdp_v2_worker_not_configured: 'The local SSDP+ reconstruction worker is unavailable.',
  unexpected_ssdp_v2_worker_response: 'The local SSDP+ reconstruction worker returned an invalid response.',
};

export const MESSAGES: Readonly<Record<string, string>> = {
  automation_cli_tarball_business_download: 'This Inheriti® Business download installs a local operator CLI. For automation, use the canonical @safetech/inheriti-cli tarball built without --side-by-side.',
  automation_cli_tarball_invalid: 'Use a readable @safetech/inheriti-cli automation .tgz file of at most 32 MiB, built for the selected deployment with the inheriti executable.',
  automation_cli_tarball_version_mismatch: 'The automation tarball version does not match the expected CLI version. Rebuild the canonical @safetech/inheriti-cli tarball for that exact version.',
  github_dev_artifact_tarball_invalid: 'The GitHub DEV profile requires the canonical @safetech/inheriti-cli DEV automation tarball with the inheriti executable.',
  integration_tester_required: 'You are not an integration tester. Contact developer support.',
  operator_not_signed_in: `Not signed in. Run \`${CLI_COMMAND} login\` first.`,
  business_context_required: 'Set business: true in the CLI configuration to use organizations.',
  automation_aws_publication_outcome_unknown: 'AWS publication was interrupted. An in-flight write may have completed; inspect target versions before retrying.',
  automation_aws_publication_value_invalid: 'A selected plan field could not be serialized for AWS publication.',
  google_secret_project_invalid: 'Enter the exact Google Cloud project ID.',
  google_secret_name_invalid: 'The Google Cloud secret name is invalid. Check the prefix and mapped key.',
  google_secret_not_managed: 'This Google Cloud secret was not created by Inheriti. Choose another prefix.',
  google_secret_input_invalid: 'Check the Google Cloud project, secret prefix, and field mappings.',
  google_secret_provider_failed: 'Google Cloud Secret Manager rejected this request. Check credentials and IAM permissions.',
  google_secret_value_invalid: 'A selected plan field could not be serialized for Google Cloud publication.',
  google_secret_publication_outcome_unknown: 'Google Cloud publication was interrupted. Inspect target versions before retrying; an in-flight write may have completed.',
  automation_setup_authentication_required: 'Sign in again to manage automation.',
  automation_setup_permission_denied: 'You cannot manage automation for this organisation or plan.',
  automation_setup_request_failed: 'Inheriti® Business did not accept this automation request. Check your access and entries.',
  automation_job_denied: 'Inheriti® Business did not authorize the workload. Check the runner identity and active connection in Inheriti® Business before restarting.',
  automation_job_response_invalid: 'Inheriti® Business returned an invalid workload session. Check the service status before restarting.',
  automation_job_unreachable: 'Cannot reach Inheriti® Business. Check the runner network and retry startup. No cached secret was used.',
  merge_process_already_active: 'A reveal is already active for this plan. Review it in Inheriti® Business and wait for it to finish or expire before retrying.',
  automation_reveal_denied: 'Inheriti® Business did not release the secret. Review plan access and required approvals before restarting.',
  automation_portable_key_missing: 'Runner signing key unavailable. Restore the original key and its restricted mount or approve a replacement in Inheriti® Business.',
  automation_portable_key_permissions_invalid: 'Use a private key file owned by the service user with mode 600 and no extra links.',
  automation_portable_key_invalid: 'Restore the original Ed25519 runner key or approve a replacement in Inheriti® Business.',
  'Agent reveal custody belongs to another Job.': 'Business returned a release for a different job. Access stopped. Review the job in Business.',
  automation_portable_public_key_invalid: 'Portable --public-key must be a canonical Ed25519 PEM public key. Pass only the public key, including its BEGIN/END lines.',
  automation_safekey_agent_sdk_update_required: 'This Inheriti CLI build lacks Client SDK support for SafeKey Agent custody. Install a compatible CLI build.',
  automation_connection_verification_required: `Inheriti® Business cannot activate this grant until its connection is verified. Run the appropriate \`${CLI_COMMAND} automations pair\` command, then retry. See \`${CLI_COMMAND} help automations pair\`.`,
  automation_grant_already_exists: `Inheriti® Business already has a grant for this plan and connection. Run \`${CLI_COMMAND} automations grants PLAN_ID\` to check its ID and status. If pending, verify the connection and activate the existing grant.`,
  automation_grant_already_active: 'This grant is already active in Inheriti® Business. No activation is needed.',
  automation_grant_revoked: 'This grant was revoked in Inheriti® Business and cannot be activated. Create a new grant if access is still needed.',
  automation_connection_changed: 'The automation connection changed in Inheriti® Business. Check its current status and retry.',
  automation_grant_changed: `The automation grant changed in Inheriti® Business. Run \`${CLI_COMMAND} automations grants PLAN_ID\` to check its current status before retrying.`,
  automation_cloud_target_invalid: 'The cloud workload or its configuration could not be read. Check the region, project or cluster, workload name and access.',
  automation_cloud_container_ambiguous: 'The workload has multiple containers. Select the application container with --container.',
  automation_cloud_identity_invalid: 'The workload identity is missing or invalid. Check its service account or ECS task role.',
  automation_cloud_inspection_failed: 'The cloud CLI could not inspect the workload. Check local provider access and the target identifiers.',
  automation_cloud_preview_invalid: 'The runtime preview is invalid. Check the launcher path and environment variable names.',
  automation_cloud_apply_target_changed: 'The Cloud Run workload changed since preview. Inspect it and preview again.',
  automation_cloud_apply_input_invalid: 'The Cloud Run deployment inputs are invalid. Check the image, service and launcher.',
  automation_cloud_apply_environment_conflict: 'A Cloud Run environment variable conflicts with an existing value. Review the mappings before applying.',
  automation_cloud_apply_existing_wrapper_conflict: 'Cloud Run already has a different startup wrapper. Review its command before applying.',
  automation_ecs_input_invalid: 'The ECS deployment inputs are invalid. Check the service, image, launcher and mappings.',
  automation_ecs_response_invalid: 'AWS returned an unexpected ECS response. Inspect the service before retrying.',
  automation_ecs_service_invalid: 'The ECS service is unavailable or is not using the expected task definition. Check the cluster, service and region.',
  automation_ecs_identity_changed: 'The ECS task role changed since verification. Inspect the connection and service before retrying.',
  automation_ecs_revision_changed: 'The ECS task definition changed since preview. Preview the current revision before applying.',
  automation_ecs_container_ambiguous: 'The ECS task has multiple containers. Select the application container with --container.',
  automation_ecs_registration_invalid: 'AWS did not return a usable ECS task definition revision. Inspect the service before retrying.',
  automation_ecs_environment_conflict: 'An ECS environment variable conflicts with an existing value. Review the mappings before applying.',
  automation_ecs_existing_setup_conflict: 'The ECS task already has a different automation launcher. Review its entry point before applying.',
  automation_ecs_deployment_unstable: 'The ECS deployment did not become stable. Inspect the service events and task health before retrying.',
  automation_ecs_provider_failed: 'AWS CLI could not complete the ECS operation. Check local AWS access, ECS permissions and service events.',
  automation_ecs_pair_source_invalid: 'The ECS task definition cannot be copied for pairing. Check its task role and container configuration.',
  automation_ec2_pair_invocation_pending: 'The EC2 pairing command is still running in Systems Manager. Check its command status before retrying.',
  automation_provider_invalid: 'Choose a supported automation provider.',
  automation_provider_trust_invalid: 'The provider trust details are invalid. Check the workload identity and connection settings.',
  automation_runtime_provider_invalid: 'The runtime provider does not match the selected connection.',
  automation_runtime_provider_unsupported: 'This automation provider does not support runtime setup.',
  automation_runtime_trust_invalid: 'The runtime identity does not match the verified connection.',
  automation_runtime_input_invalid: 'The runtime setup inputs are invalid. Check the plan, image and target.',
  automation_mapping_selection_invalid: 'Choose valid plan fields and unique environment variable names for the mapping.',
  automation_aws_account_mismatch: 'The AWS account does not match the selected publication target. Check your AWS CLI identity and account ID.',
  automation_aws_parameter_key_unknown: 'An AWS parameter key is not part of the selected field mapping. Preview the mappings again.',
  automation_aws_parameter_type_invalid: 'The AWS parameter type is unsupported for this publication. Check the destination.',
  automation_aws_provider_failed: 'AWS CLI could not publish the values. Check local AWS access and target permissions.',
  automation_aws_publication_canceled: 'AWS publication was canceled before completion. Inspect the destination before retrying.',
  automation_aws_publisher_input_invalid: 'The AWS publication inputs are invalid. Check the target, account and field mappings.',
  automation_aws_secret_format_invalid: 'The existing AWS secret has an incompatible format. Choose a compatible target.',
  automation_aws_secret_promotion_failed: 'AWS could not promote the new secret version. Inspect versions before retrying.',
  automation_aws_secret_replica: 'The selected AWS secret is a replica. Publish to its primary secret.',
  automation_aws_secret_rotation_enabled: 'The selected AWS secret has rotation enabled. Review its rotation policy before publishing.',
  automation_aws_secret_service_managed: 'The selected AWS secret is managed by another service. Choose a secret you control.',
  automation_aws_secret_version_changed: 'The AWS secret version changed since preview. Preview again before publishing.',
  automation_aws_secret_version_unknown: 'The AWS secret version could not be confirmed. Inspect versions before retrying.',
  aws_cli_required: 'AWS CLI is required for this command. Install it and make sure aws is on your PATH.',
  aws_authentication_required: 'AWS CLI has no valid credentials. Authenticate locally, then retry this command.',
  gcloud_cli_required: 'Google Cloud CLI is required for this command. Install it and make sure gcloud is on your PATH.',
  gcloud_authentication_required: 'Google Cloud CLI has no valid active account. Run gcloud auth login, then retry this command.',
  automation_cloud_startup_unknown: 'The workload has no explicit startup command. Set the container command or entry point before preparing automation.',
  automation_cloud_apply_startup_unknown: 'The Cloud Run service has no explicit startup command. Set its container command before applying automation.',
  automation_cloud_apply_failed: 'Cloud Run could not apply the update. Check the service deployment and try again.',
  automation_cloud_apply_unconfirmed: 'Cloud Run did not confirm the update. Inspect the service revision before retrying.',
  automation_cloud_apply_rollback_unconfirmed: 'Cloud Run could not confirm rollback. Inspect the service revision before retrying.',
  automation_ecs_startup_unknown: 'The ECS container has no explicit startup command. Set its entry point before preparing automation.',
  automation_ecs_deployment_failed: 'ECS could not deploy the update. Inspect the service before retrying.',
  automation_ecs_deployment_update_failed: 'ECS rejected the service update. Inspect the service and task definition before retrying.',
  automation_ecs_deployment_wait_failed: 'ECS did not report a stable service before the wait ended. Inspect service events and task health before retrying.',
  automation_ecs_rollback_failed: 'ECS could not restore the previous task definition. Inspect the service before retrying.',
  automation_ecs_rollback_unconfirmed: 'ECS could not confirm rollback. Inspect the service task definition before retrying.',
  automation_ec2_input_invalid: 'Check the EC2 instance, service name, application command and service user.',
  automation_ec2_identity_invalid: 'The EC2 instance needs exactly one attached instance profile role. Check its IAM configuration.',
  automation_ec2_pair_input_invalid: 'Check the EC2 region, instance ID and connection ID.',
  automation_ec2_pair_target_unavailable: 'This EC2 instance is not an online SSM managed Linux instance. Check the SSM agent, IAM permissions and network access.',
  automation_ec2_pair_cli_missing: `Inheriti CLI is missing from the SSM command PATH on this EC2 instance. From your computer, run ${CLI_COMMAND} automations runtime install ec2 --region REGION --instance INSTANCE_ID, then retry pairing.`,
  automation_ec2_pair_provider_failed: 'AWS CLI could not run the EC2 pairing command. Check local AWS credentials and Systems Manager permissions.',
  automation_ec2_pair_response_invalid: 'AWS returned an unexpected Systems Manager response. Inspect the instance before retrying.',
  automation_ec2_pair_failed: 'The remote EC2 pairing command failed. Check that Inheriti CLI is executable on the SSM command PATH, the instance role and Inheriti® Business connectivity. Remote output is withheld.',
  automation_ec2_pair_wait_failed: 'EC2 pairing did not finish within nine minutes. Check the Systems Manager command status before retrying.',
  automation_ec2_cli_install_input_invalid: 'Use a valid AWS region and EC2 instance ID.',
  automation_ec2_cli_install_provider_failed: 'AWS CLI could not install the CLI on EC2. Check local AWS credentials and Systems Manager permissions.',
  automation_ec2_cli_install_response_invalid: 'AWS returned an unexpected Systems Manager installation response. Check the command status before retrying.',
  automation_ec2_cli_install_npm_missing: 'EC2 could not prepare Node.js and npm automatically. Check that it runs Amazon Linux 2023 and can install packages from its DNF repositories.',
  automation_ec2_cli_install_curl_missing: 'curl is unavailable on the EC2 instance. Install it, then retry.',
  automation_ec2_cli_install_npm_failed: 'EC2 could not install this CLI version from npm. Check that the version is published and the instance can reach npm, then retry.',
  automation_ec2_cli_install_artifact_failed: 'EC2 could not download or install the CLI tarball. Check artifact access and the SSM command status.',
  automation_ec2_cli_install_artifact_upload_failed: 'Could not upload the CLI tarball to the local TEST API. Check that the Inheriti® Business harness is running.',
  automation_ec2_cli_install_artifact_token_invalid: 'Local CLI upload token is unavailable. Start the Inheriti® Business harness and retry.',
  automation_ec2_cli_install_artifact_config_invalid: 'Local tarball install requires a dev Inheriti® Business connection, a local HTTP artifact API, and an HTTPS tunnel reachable from EC2.',
  automation_ec2_cli_install_artifact_response_invalid: 'The TEST API returned an invalid CLI artifact response.',
  automation_ec2_cli_install_checksum_mismatch: 'The CLI tarball checksum did not match on EC2. Retry with a stable local tarball.',
  automation_ec2_cli_install_artifact_cleanup_failed: 'EC2 installation finished, but the temporary TEST API artifact could not be removed. Remove the reported artifact ID manually.',
  automation_ec2_cli_install_version_mismatch: 'EC2 installed the CLI but its version does not match this computer. Check the SSM command status before pairing.',
  automation_ec2_cli_install_failed: 'EC2 CLI installation failed. Check the SSM command status before retrying. Remote output is withheld.',
  automation_ec2_cli_install_wait_failed: 'EC2 CLI installation did not finish within five minutes. Check the SSM command status before retrying.',
  automation_ec2_install_cli_missing: 'Inheriti CLI is missing from the SSM command PATH or is not executable by the service user at its resolved absolute path. Install the matching CLI and make it available to that user, then retry setup --install.',
  automation_ec2_install_user_missing: 'The selected Linux run-as user does not exist on the EC2 instance.',
  automation_ec2_install_provider_failed: 'AWS CLI could not install the EC2 files. Check local AWS credentials and Systems Manager permissions.',
  automation_ec2_install_files_exist: 'The EC2 launcher, run script or systemd unit is missing or already exists. Review the target files. Use setup --install --replace only for a stopped, matching installation.',
  automation_ec2_install_service_active: 'Stop the EC2 service before updating its installation.',
  automation_ec2_install_files_changed: 'The installed launcher or systemd unit differs from this setup. Review the instance before replacing any files.',
  automation_ec2_install_application_missing: 'The application executable or script does not exist on this EC2 instance. Replace the sample command after -- with the real application startup command.',
  automation_ec2_install_response_invalid: 'AWS returned an unexpected Systems Manager installation response. Inspect the instance before retrying.',
  automation_ec2_install_failed: 'EC2 installation failed. Check the Systems Manager command status and the target files before retrying. Remote output is withheld.',
  automation_ec2_install_wait_failed: 'EC2 installation did not finish in time. Check the Systems Manager command status before retrying.',
  automation_aws_metadata_timeout: 'AWS role metadata timed out. Run this on the EC2 instance or ECS task with its IAM role. On EC2, check that IMDSv2 is reachable and 169.254.169.254 bypasses any HTTP proxy.',
  automation_ecs_pair_input_invalid: 'Check the ECS pairing image digest, service and task role.',
  automation_image_digest_required: 'Pass a published private ECR or Artifact Registry image tag, or an IMAGE@sha256:DIGEST reference.',
  automation_image_ecr_target_invalid: 'The image tag must use private ECR. Otherwise pass IMAGE@sha256:DIGEST.',
  automation_image_artifact_target_invalid: 'The image tag must use Artifact Registry. Otherwise pass IMAGE@sha256:DIGEST.',
  automation_image_lookup_invalid: 'The registry did not return a valid image digest. Check the published tag or pass IMAGE@sha256:DIGEST.',
  automation_image_lookup_failed: 'The registry image lookup failed. Check local cloud access and image permissions, or pass IMAGE@sha256:DIGEST.',
  automation_ecs_running_image_unavailable: 'No matching running ECS task has a single confirmed image digest. Wait for the service deployment to finish, or pass --image IMAGE@sha256:DIGEST.',
  automation_ecs_pair_service_invalid: 'The ECS service is unavailable or its task definition changed. Inspect it again.',
  automation_ecs_pair_identity_changed: 'The ECS task role changed. Inspect the service and connection before retrying.',
  automation_ecs_task_role_missing: 'The ECS task definition has no task role (taskRoleArn). Add a task role and update the service; the execution role alone is not enough.',
  automation_ecs_pair_placement_unknown: 'The ECS service launch type or capacity provider could not be copied safely.',
  automation_ecs_pair_network_unknown: 'The ECS service network settings could not be copied safely.',
  automation_ecs_pair_container_ambiguous: 'Select the ECS application container with --container.',
  automation_ecs_pair_provider_failed: 'AWS could not run the temporary pairing task. Check local AWS access and ECS permissions.',
  automation_ecs_pair_registration_invalid: 'AWS did not return a usable temporary task definition.',
  automation_ecs_pair_response_invalid: 'AWS returned an unexpected ECS response. Inspect the service before retrying.',
  automation_ecs_pair_window_failed: 'Inheriti® Business could not open the pairing window. No temporary task was started.',
  automation_ecs_pair_start_failed: 'ECS could not start the temporary pairing task.',
  automation_ecs_pair_wait_failed: 'The temporary ECS task did not finish in time. Inspect its status before retrying.',
  automation_ecs_pair_stop_failed: 'The temporary ECS task could not be stopped. Inspect it in AWS before retrying.',
  automation_ecs_pair_failed: 'The temporary ECS task did not verify the connection. Check its exit status and workload connectivity.',
  automation_cloud_run_pair_input_invalid: 'Check the Cloud Run workload, connection and expected generation.',
  automation_cloud_run_pair_response_invalid: 'Google Cloud returned an unexpected Cloud Run response.',
  automation_cloud_run_pair_provider_failed: 'Google Cloud could not run the temporary pairing job. Check local gcloud access and Cloud Run permissions.',
  automation_cloud_run_pair_source_invalid: 'The Cloud Run workload has an unsupported container configuration.',
  automation_cloud_run_pair_source_changed: 'The Cloud Run workload changed. Inspect it again before pairing.',
  automation_cloud_run_pair_identity_changed: 'The Cloud Run service account changed or does not match the connection.',
  automation_cloud_run_pair_network_unsupported: 'This Cloud Run workload uses network or volume settings the temporary pairing job cannot safely copy.',
  automation_cloud_run_pair_image_unpinned: 'The workload image has no immutable digest. Deploy a pinned image before pairing.',
  automation_cloud_run_pair_window_failed: 'Inheriti® Business could not open the pairing window. The temporary job was removed.',
  automation_verified_release_unavailable: 'A verified GitHub Action and CLI release is not available yet. No workflow was generated.',
  automation_github_workflow_ref_invalid: 'The verified GitHub connection has an invalid or mismatched workflow file or branch. Correct its ' +
    'trust settings and verify again.',
  organization_preference_invalid: 'The saved organisation preference is unreadable. Check organizations.json.',
  organization_command_invalid: `Usage: ${CLI_COMMAND} organizations list | organizations use [id]`,
  plan_id_required: 'Which plan? Pass a plan id, or run this in a terminal to pick one.',
  PlanIdRequired: 'Which plan? Pass a plan id, or run this in a terminal to pick one.',
  operator_reauthentication_required: `The session expired. Run \`${CLI_COMMAND} login\` again.`,
  operator_token_expired: `The session expired. Run \`${CLI_COMMAND} login\` again.`,
  operator_token_malformed: `The sign-in token is malformed. Run \`${CLI_COMMAND} login\` again.`,
  operator_token_issuer_mismatch: 'The sign-in token belongs to a different issuer. Verify the selected environment before signing in again.',
  operator_token_issuer_unreachable: 'Could not reach the sign-in service. Check network access and service availability.',
  operator_token_signature_invalid: 'The sign-in token could not be verified. Sign in again from the expected environment.',
  operator_token_signing_key_unknown: 'The sign-in service returned an unknown signing key. Check the service status before signing in again.',
  operator_token_signing_keys_unavailable: 'The sign-in service signing keys are unavailable. Check the service status.',
  operator_session_changed: 'The signed-in session changed during this command. Retry with the current account.',
  plan_not_found: 'No such plan in this Application.',
  member_id_required: 'Pass a member ID.',
  member_logs_unavailable: 'No logs are available for that member.',
  organization_permission_required: 'You do not have permission to view the requested Organisation information.',
  organization_query_unavailable: 'The requested Organisation information is unavailable.',
  plan_request_rate_limited: 'Too many requests. Try again shortly.',
  service_maintenance: 'Inheriti® Business is temporarily unavailable for maintenance. Check the service status before retrying; verify any interrupted operation first.',
  elements_api_unavailable: 'The plan service is unavailable. Try again shortly.',
  plan_request_failed: 'Could not reach the plan service.',
  plan_governance_reconfiguration_required: 'This plan needs more independent moderators or a valid approval threshold. Update Moderators in Inheriti Business plan settings, or ask a plan editor to do it.',
  session_file_corrupt: 'The stored session was unreadable and has been cleared. Sign in again.',
  session_file_unreadable: 'The stored session could not be read. Check access to the CLI state folder, then retry.',
  session_permissions_widened: 'The stored session was readable by others and has been cleared. Sign in again.',
  session_lock_timed_out: 'Timed out waiting for exclusive access to the stored session. Wait for the other CLI command to finish before retrying.',
  InteractiveTerminalRequired: 'Signing in needs an interactive terminal.',
  BrowserUnavailable: 'Could not open a browser. Open the sign-in URL printed in the terminal.',
  local_window_unavailable: 'Could not open the plan window. Check the CLI installation and try again.',
  local_plan_canceled: 'Plan creation canceled.',
  local_plan_expired: 'The plan window expired. Start again when ready.',
  plan_creation_input_changed: 'The plan details changed during creation. Close the window and start plan creation again.',
  master_key_not_claimed: 'Claim the Organisation key in SafeKey Mobile before creating a plan.',
  plan_storage_context_changed: 'The plan storage settings changed. Start plan creation again.',
  plan_share_count_invalid: 'The plan storage settings cannot protect this plan. Review the storage configuration.',
  reconciliation_required: 'This Organisation is being reconciled. Try again shortly.',
  login_could_not_open_a_browser: 'Could not open a browser. Open the sign-in URL printed in the terminal.',
  OperatorNotSignedIn: `Not signed in. Run \`${CLI_COMMAND} login\` first.`,
  AbortError: 'Reveal canceled.',
  use_canceled: 'Secret delivery canceled.',
  reveal_cancellation_failed: `The local reveal stopped, but server cancellation could not be confirmed. Run \`${CLI_COMMAND} plans abort ` +
    'PLAN_ID` with this plan ID before revealing again, or wait for the request to expire.',
  master_key_relay_cancellation_failed: 'Could not confirm cancellation in SafeKey Mobile. The release request may still be pending; wait for ' +
    'it to expire before trying again.',
  master_key_required: 'The plan key is not available from SafeKey Mobile for this account.',
  master_key_cache_clear_failed: 'Could not clear the cached plan keys. Unlock the OS credential store and retry.',
  MasterKeyRelayTimedOut: 'Nobody released the organisation key in SafeKey Mobile in time.',
  master_key_relay_timed_out: 'Nobody released the organisation key in SafeKey Mobile in time.',
  MasterKeyRelayExpired: 'The key release request expired before it was answered. Start the reveal again.',
  master_key_relay_expired: 'The key release request expired before it was answered. Start the reveal again.',
  master_key_relay_unavailable: 'No device holds the organisation key for this operator, so it cannot be released to this host.',
  reveal_stopped_by_dms: 'The dead man\'s switch subject stopped this reveal. Nothing was released.',
  reveal_authorization_ended: 'This reveal ended before it was authorized. Nothing was released.',
  reveal_expired: 'This reveal expired. Start it again.',
  reveal_denied: 'A participant denied this reveal. Nothing was released.',
  reveal_participant_revoked: 'A participant on this plan was revoked, so it cannot be opened.',
  reveal_reconciliation_required: 'This plan is being reconciled with its source. Try again shortly.',
  reveal_restart_required: `An earlier reveal of this plan cannot continue. Run \`${CLI_COMMAND} plans abort PLAN_ID\` with this plan ` +
    'ID, then retry your reveal command.',
  custodian_share_timed_out: 'Nobody approved the custodian request on SafeKey Mobile in time.',
  custodian_share_unavailable: 'The custodian share is unavailable or does not match this plan and device.',
  safekey_pro_local_device_required: 'This plan uses SafeKey PRO. Open it locally with a connected SafeKey PRO device; this runner cannot release that share.',
  SAFEKEY_INTERACTIVE_REQUIRED: 'SafeKey PRO needs an interactive terminal to enter its PIN.',
  SAFEKEY_ABORTED: 'SafeKey PRO operation canceled.',
  SAFEKEY_TIMEOUT: 'SafeKey PRO did not respond in time. Try again.',
  SAFEKEY_TOUCH_REQUIRED: 'SafeKey PRO did not confirm the touch. Try again.',
  SAFEKEY_INVALID_PIN: 'SafeKey PRO rejected the PIN.',
  SAFEKEY_NOT_FOUND: 'The plan share was not found on this SafeKey PRO.',
  SAFEKEY_SHARE_MISMATCH: 'This SafeKey PRO share does not belong to the requested plan.',
  SAFEKEY_DEVICE_FAILED: 'Could not communicate with SafeKey PRO. Check the device and try again.',
  plan_key_unwrap_failed: 'The Organisation key released by SafeKey Mobile could not open this plan.',
  plan_share_decryption_failed: 'One of the released plan shares could not be decrypted.',
  plan_share_reconstruction_failed: 'The released shares could not reconstruct this plan.',
  plan_reconstruction_failed: 'The plan could not be reconstructed from the released shares.',
  plaintext_acknowledgment_required: 'Plaintext output requires --allow-plaintext-output.',
  plaintext_github_actions_rejected: 'Plaintext resolution is unavailable in GitHub Actions. Use secrets exec or plans use.',
  plaintext_terminal_rejected: 'Plaintext output requires non-terminal stdout.',
  clipboard_ttl_invalid: 'Invalid clipboard duration.',
  clipboard_unavailable: 'The reveal succeeded, but this terminal could not access the desktop clipboard. Nothing was printed.',
  asset_selector_invalid: 'Use an asset code or ID followed by a field name, for example prod-db.password.',
  asset_not_found: 'The requested asset is not in this plan. List the plan assets and check its code or ID.',
  asset_field_not_found: 'The requested field is not declared for this asset. List the available fields and choose one of them.',
  asset_value_invalid: 'The protected asset could not be decoded or is missing required data. Check the asset in the ' +
    'application where it was created before retrying.',
  asset_decoder_required: 'This integration cannot decode the protected asset. Update the CLI and try again.',
  EEXIST: 'The output file already exists. Choose a new path; downloads never overwrite files.',
  ENOENT: 'The output directory does not exist.',
  EACCES: 'The output file cannot be created at that path.',
  child_process_start_failed: 'The approved executable could not be started. No secret was printed.',
  child_command_failed: 'The executable exited unsuccessfully. No secret was printed by Inheriti.',
  child_command_signaled: 'The executable was terminated by a signal. No secret was printed by Inheriti.',
  secret_delivery_failed: 'The secret could not be delivered to the approved process.',
  secret_delivery_incomplete: 'The approved process exited before receiving every mapped secret.',
  consumed_field_missing: 'A requested field was not available for the approved operation. Check the selected asset fields.',
  use_ttl_expired: 'The approved use lifetime expired. The child process was stopped and the reveal was closed.',
  action_not_allowed: 'This Application is not allowed to open that. Check the registration\'s capabilities and the asset type.',
  operator_scope_denied: 'This login is missing a scope this command needs. Sign in again.',
  credential_scope_denied: 'This login is missing a scope this command needs. Sign in again.',
  step_up_approval_required: 'This needs a step-up approval before it can continue.',
  ElementsApiRequestFailed: 'The plan service refused the request without a reason. Try again, or check the API log.',
};
