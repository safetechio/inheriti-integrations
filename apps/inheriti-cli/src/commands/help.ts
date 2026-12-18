import { CLI_COMMAND } from '../install-identity.js';
import { BUILD_DEPLOYMENT } from '../configuration.js';
import { CLI_FEATURE_FLAGS } from '../feature-flags.js';
import { noColorFromEnvironment, terminalWordmark } from '@safetech/inheriti-elements-brand';
import { quickPlanAssetCatalog, localPlanAssetLimit, PROTECTED_FILE_FLAGS } from '@safetech/inheriti-elements-core/node-base';

export function usage(environmentVariables: Readonly<Record<string, string | undefined>>): string {
  const configuration = BUILD_DEPLOYMENT
    ? `Configuration: this artifact is locked to the ${BUILD_DEPLOYMENT} Inheriti® Business deployment. Sign in, then select an organisation.`
    : `Configuration: config.json in the existing CLI configuration directory.
             apiUrl, issuer and clientId are required; applicationId is required for
             standalone plans. For Inheriti® Business set business: true and deployment to
             local, dev or stg; prod requires a production build.
             Environment defaults to TEST. Existing environment overrides still work.`;
  const planCreationEnabled = Boolean(BUILD_DEPLOYMENT && CLI_FEATURE_FLAGS[BUILD_DEPLOYMENT].planCreation);
  const protectedEnabled = Boolean(BUILD_DEPLOYMENT && PROTECTED_FILE_FLAGS[BUILD_DEPLOYMENT]);
  return `${terminalWordmark({ noColor: noColorFromEnvironment(environmentVariables) })}

${CLI_COMMAND} <command>

  login              Sign in using the browser
  logout             Sign out and clear the local session
  organizations list List Inheriti® Business organisations and the selected one
  organizations use [id] Select an Inheriti® Business organisation
  automations list   List safe connection metadata
  automations examples list|show|init Discover and generate automation starters
  automations grants PLAN_ID List safe grant metadata for one plan
  automations status  Show setup and execution progress
  automations finish-setup  Finish an automation approved in Inheriti® Business
  automations create|verify|trust|disable|usage|runtime Manage connections and runtime guidance
  automations pair start|redeem|aws|google Verify a workload without copying its proof
  secrets publish aws|google Copy approved plan fields to cloud secret stores (optional)
  automations grant create|activate|member|revoke Manage a plan grant
  plans list [--limit n] [--all] [--cursor c] [--organization id]
                     List plans in the selected context
  ${planCreationEnabled ? 'plans create [--title NAME] [--description TEXT] [--asset TYPE ...]\n                     Prefill the desktop assistant with plan metadata and likely asset types' : ''}
  plans show [id]    Show one plan, its assets and its participants
  plans abort [id]   Abandon the current access request for a plan
  plans logs [id] [--limit n] [--offset n] [--json|--table]
                     Show the plan activity log
  members logs MEMBER_ID [--source MEMBER|AUTOMATION] [--from DATE] [--to DATE] [--limit n] [--offset n] [--json|--table]
                     Show unified member activity in Inheriti® Business
  plans reveal [id] [--field asset.field ...]
                     Copy one or more selected fields without printing their values.
                     Whether approval is needed is read from the plan.
  plans download [id] --asset code-or-id --output path${protectedEnabled ? ' [--open-limit n]' : ''}
                     Save one authorized media asset.
  ${protectedEnabled ? 'plans open path    Open a saved .inheriti file in Inheriti Workspace.' : ''}
  ${'plans use [id] [--stdin asset.field] [--env NAME=asset.field ...] [--fd N=asset.field ...] ' +
    '[--temp-file NAME=asset.field ...] [--socket NAME=asset.field ...] [--ttl 30s] ' +
    '[--output suppress|inherit] -- command [args]'}
                     Run an exact executable with destination-bound secrets. No shell.
  secrets exec [id] [--env NAME=asset.field ...] [--output inherit] -- command [args]
                     Run a process with reveal-authorized environment variables.
  secrets resolve [id] --field asset.field --allow-plaintext-output
                     Resolve one field for a machine wrapper. Raw output is intended for a pipe.
  automation setup CODE_OR_ID [--organization ID] [--on-runner|--prepare-deployment] [--details]  Review an approved automation
  setup CODE_OR_ID   Review an approved automation from Inheriti® Business
  setup [--yes|--no-completion] [--shell bash|zsh|fish]
                     Enable shell autocomplete (Yes is the default)
  completion <shell> Print the tab-completion script for bash, zsh or fish
  safekey-agent init|setup|enroll|install|plan|status|policy Manage a SafeKey Agent
  skill install      Choose Codex, Claude Code, both, or another skills folder
  update [--install] Check for a newer CLI build; install after confirmation
  version            Print the CLI version
  help [command]    Show detailed usage without signing in

An id or a --field left out is asked for in a terminal, and refused in a pipe.

Output:      a table by default; --json prints the raw response, and is the only
             form that returns the pagination cursor

${configuration}`;
}

export function commandUsage(topic: readonly string[], environmentVariables: Readonly<Record<string, string | undefined>>): string {
  const help = rawCommandUsage(topic, environmentVariables);
  return help.replace(/(?<![\w./-])inheriti(?= (?:safekey-agent|skill|login|logout|organizations|automation|automations|plans|members|secrets|setup|completion|update|help)\b)/gu, CLI_COMMAND);
}

function rawCommandUsage(topic: readonly string[], environmentVariables: Readonly<Record<string, string | undefined>>): string {
  const command = topic.join(' ').replace(/^safekey-agent plan grant-access$/, 'safekey-agent plan');
  if (command === 'plans' && !Boolean(BUILD_DEPLOYMENT && CLI_FEATURE_FLAGS[BUILD_DEPLOYMENT].planCreation))
    return 'Usage: inheriti plans <list|show|logs|reveal|download|use|abort>';
  if (command === 'plans download' && !Boolean(BUILD_DEPLOYMENT && PROTECTED_FILE_FLAGS[BUILD_DEPLOYMENT]))
    return 'Usage: inheriti plans download [PLAN_ID] --asset CODE_OR_ID --output PATH\n\nAuthorize and save one media asset to a new file with owner-only permissions. Existing files are never overwritten.';
  const details: Readonly<Record<string, string>> = {
    'safekey-agent': `Usage: inheriti safekey-agent <init|setup|enroll|install|link|plan|status|policy>

Configure a SafeKey Agent, link it to your Inheriti® Business organisation, and manage its plan access.`,
    'safekey-agent init': `Usage: inheriti safekey-agent init DIRECTORY

Create a starter with the pinned SafeKey Agent SDK in a new directory. Read the generated README.md for setup.`,
    'safekey-agent setup': `Usage: inheriti safekey-agent setup DIRECTORY

Prepare the configuration of a generated starter. This does not verify runtime readiness or complete provisioning. Existing files are never overwritten.`,
    'safekey-agent enroll': `Usage: inheriti safekey-agent enroll DIRECTORY --url LOOPBACK_URL --label LABEL [--organization ID] [--replace MEMBER_ID] [--operator-token-file FILE] [--wrapping-key-file FILE] [--data-dir DIRECTORY]

Sign in as an authorised Inheriti® Business administrator. Run on the host with the Agent running, verify the displayed comparison code, and save the linked installation configuration to the Agent's data directory.`,
    'safekey-agent install': `Usage: inheriti safekey-agent install DIRECTORY --member MEMBER_ID [--organization ID] [--wrapping-key-file FILE] [--data-dir DIRECTORY]

Recover the installation configuration for a linked Agent or refresh it after a revision change.`,
    'safekey-agent plan': `Usage: inheriti safekey-agent plan grant-access --plan PLAN_ID --member MEMBER_ID [--organization ID]

Grant direct access to an existing Inheriti® Business plan for a linked SafeKey Agent. The plan's edit approval requirements apply.`,
    'safekey-agent link': `Usage: inheriti safekey-agent link --url LOOPBACK_URL --enrollment-id ID --label LABEL --operator-token-file FILE

Send an existing invitation to the local Agent. The token is read from standard input. For new installations, use inheriti safekey-agent enroll.`,
    'safekey-agent status': `Usage: inheriti safekey-agent status --url LOOPBACK_URL

Read readiness from a running starter at an HTTP loopback origin, for example http://127.0.0.1:8080.`,
    'safekey-agent policy': `Usage: inheriti safekey-agent policy init [FILE] [--mode basic|advanced]
       inheriti safekey-agent policy <edit|validate> [FILE]

Basic is the default and accepts every request authorised by Inheriti® Business. Advanced lets you set conditions such as a schedule. The default file is SAFEKEY_AGENT_POLICY_FILE or policy.json in the Agent data directory.`,
    skill: `Usage: inheriti skill install [--target codex|claude|all | --directory ABSOLUTE_PATH]\n\nChoose where to install the bundled agent skill. Regular commands never ask you to install a skill. Run skill install again to choose a target. Scripts must specify a target or directory.`,
    login: `Usage: inheriti login\n\nSign in using the system browser. Requires an interactive terminal.`,
    logout: `Usage: inheriti logout\n\nSign out and clear the locally stored operator session. This does not delete plans or plan data.`,
    organizations: `Usage: inheriti organizations <list|use [ID]>\n\nList eligible Inheriti® Business organisations or select one for this account.`,
    automations: `Usage: inheriti automations <examples|list|grants PLAN_ID|status|create|verify|trust|disable|usage|runtime install-instructions|runtime install ec2|runtime image|setup|pair|grant ` +
      `create|activate|member|revoke>\n\nManage Inheriti® Business automation connections and grants. ` +
      `Run inheriti help automations create, usage or grant for flags. Requires sign-in and a selected ` +
      `Organisation.`,
    'automations examples': `Usage: inheriti automations examples <list|show|init>\n\nRead the public Integrations example catalog without signing in. Init writes a local starter for review.`,
    'automations examples list': `Usage: inheriti automations examples list [--json]\n\nDiscover examples and targets from the current Integrations main revision.`,
    'automations examples show': `Usage: inheriti automations examples show EXAMPLE [--json]\n\nRead requirements and setup guidance. Use the revision with init to generate the exact example reviewed.`,
    'automations examples init': `Usage: inheriti automations examples init EXAMPLE --target TARGET [--ref COMMIT] DIRECTORY [--json]\n\nCopy the shared starter and files for the selected target into a new directory. Use the commit printed by show to pin the source revision.`,
    'automations finish-setup': `Usage: inheriti automations finish-setup --setup CODE_OR_ID [--organization ID] [--on-runner|--prepare-deployment] [--details] [--project ID] [--region REGION] [--cluster NAME] [--service NAME] [--job NAME] [--instance ID] [--expect-revision REVISION] [--expect-role IAM_ROLE_ARN]\n\n` +
      `Finish an automation the customer approved in Inheriti® Business. Reads the approved destination, plan, responsible member, values and workload details, then creates the connection with its reserved ID, verifies the workload identity, gives it access to the plan and prepares its configuration. A terminal asks for missing details and confirms provider changes separately. EC2 scripts pass --run-as-user USER -- /path/to/app ARGS... for a systemd preview. Container previews do not deploy an image. GitHub runs inside a clone of the approved repository. Interactive setup offers an optional delivery check for generated workflows after access is active. For portable setups, pass --on-runner only on the trusted Linux or macOS runner. This registers a local signing key and writes inheriti-start.sh in the current directory without overwriting existing files. Rerunning skips finished steps. No credential value is shown.`,
    'automations status': `Usage: inheriti automations status [--organization ID] [--plan ID] [--connection ID] [--job ID] [--watch] [--json]\n\nRead setup and recent execution progress for any automation provider. A terminal can select a missing plan or connection; scripts must pass both. --job narrows to one known attempt. --watch polls every five seconds until Ctrl+C; combined with --json it emits one JSON object per line. It never starts an action or verifies the external provider run.`,
    'automations list': `Usage: inheriti automations list [--all]\n\nPrint safe operational connection metadata for the selected Inheriti® Business Organisation. Includes the managing team ID when supplied by Inheriti® Business. Use --all to include disabled connections.`,
    'automations grants': `Usage: inheriti automations grants PLAN_ID [--all]\n\nPrint safe operational grant metadata for one plan in the selected Inheriti® Business Organisation. Use --all to include revoked grants and grants linked to inactive connections.`,
    'automations create': `GitHub: inheriti automations create github [--organization ID] [--repository OWNER/REPO] [--environment GH_ENV] [--workflow FILE.yml] [--managing-team ID]\nRun inside the intended repository with gh installed and authenticated. Classic OAuth tokens need the workflow scope; use gh auth refresh -h github.com -s workflow if prompted. With --managing-team, GitHub reuses only an active match assigned to that team. A disabled match stays disabled and a fresh connection is created. Setup and plan grant are separate.\n\nUsage: inheriti automations create [--organization ID] --name NAME --provider GITHUB|GOOGLE_CLOUD|AWS|PORTABLE ` +
      `--deployment-environment TEST|LIVE [--id ID] [--managing-team ID] PROVIDER_FIELDS\n\nFor either create form, --managing-team takes an Inheriti® Business team UUID. Pass it when a team has been selected or Inheriti® Business requires a choice among eligible teams. Inheriti® Business validates eligibility.\n\nGITHUB: --repository OWNER/REPO ` +
      `from the repository URL; --environment NAME from Settings > Environments and the job; ` +
      `--workflow 'OWNER/REPO/.github/workflows/FILE.yml@refs/heads/BRANCH' for the file and branch ` +
      `that run it. GOOGLE_CLOUD: --audience-base URI is a stable nonsecret value you choose; ` +
      `--project PROJECT --region REGION (--job JOB | --service SERVICE) reads the attached service account numeric ID ` +
      `automatically using the installed Google Cloud CLI. Alternatively pass --subject NUMERIC_ID. ` +
      `AWS: --region REGION --cluster CLUSTER --service SERVICE reads taskRoleArn automatically ` +
      `using the installed AWS CLI; --task-definition ARN can replace --service. Alternatively ` +
      `--region REGION --instance INSTANCE_ID reads the attached EC2 instance profile role, or ` +
      `pass --role-arn TASK_ROLE_ARN, never executionRoleArn. For multi-container workloads, ` +
      `also pass --container NAME. PORTABLE: --key-id ID ` +
      `--public-key 'MULTILINE_PEM_PUBLIC_KEY' --subject NAME --environment NAME must match the runner ` +
      `configuration. The command prints the exact audience for GitHub and Google Cloud. No private ` +
      `key or proof arguments. See the automation setup guide in the CLI README.`,
    'automations verify': `Usage: inheriti automations verify [--connection ID]\n\nOpen a native window for a fresh proof ` +
      `from the running workload. You must already have a secure way to transfer that proof: this command ` +
      `opens the window but does not collect proof from Cloud Run or ECS. Never pass proof on the command line or ` +
      `print it in logs.`,
    'automations pair': `Usage: inheriti automations pair <start|redeem|aws|ec2|google>\n\nOpen a short-lived pairing window as an authenticated organisation owner. Verify from inside the configured workload; the proof travels directly to Inheriti® Business.`,
    'automations pair start': `Usage: inheriti automations pair start [--organization ID] [--connection ID]\n\nOpen a ten-minute pairing window for the selected connection. No ticket or proof is printed. Run pair redeem inside that workload before expiry.`,
    'automations pair redeem': `Usage: inheriti automations pair redeem\n\nRun inside the configured workload during its pairing window with the usual provider identity settings. Obtains a fresh native proof and verifies the connection directly; no operator login is needed inside the workload.`,
    'automations pair aws': `Usage: inheriti automations pair aws --connection ID --region REGION --cluster CLUSTER --service SERVICE [--image IMAGE_TAG_OR_DIGEST] [--container NAME] [--cli-path ABSOLUTE_PATH] [--expect-revision TASK_DEFINITION_ARN]\n\nRun one temporary ECS task with the service task role to verify the connection. By default, use the selected container image digest from a running service task; --image overrides it. A private ECR tag override is resolved to its immutable digest. The image must include Inheriti CLI. The service is not changed. Review the task revision before noninteractive use.`,
    'automations pair ec2': `Usage: inheriti automations pair ec2 --connection ID --region REGION --instance INSTANCE_ID [--expect-role IAM_ROLE_ARN]\n\nFrom your computer, use AWS CLI and Systems Manager to run pair redeem on an SSM managed Linux EC2 instance. The instance must already have an executable Inheriti CLI on the SSM command's PATH. Review the role before running; noninteractive use requires --expect-role. Remote proof and command output are never printed.`,
    'automations pair google': `Usage: inheriti automations pair google --connection ID --project PROJECT --region REGION (--service SERVICE | --job JOB) [--expect-revision GENERATION]\n\nRun one temporary Cloud Run job with the source workload identity to verify the connection. Its immutable image must include Inheriti CLI at /usr/local/bin/inheriti. The source workload is not changed. Review its generation before noninteractive use.`,
    'automations trust': `Usage: inheriti automations trust [--connection ID] --provider GITHUB|GOOGLE_CLOUD|AWS|PORTABLE ` +
      `PROVIDER_FIELDS\n\nReplace nonsecret trust fields using the same provider fields as create. ` +
      `Reverification may be required.`,
    'automations disable': `Usage: inheriti automations disable [--connection ID]`,
    'automations usage': `Usage: inheriti automations usage [--plan PLAN_ID] [--connection CONNECTION_ID] --field ` +
      `ASSET.FIELD\n\nPrint copyable GitHub Actions YAML for an active plan grant and verified GitHub ` +
      `connection. Find ASSET.FIELD in the plan Data tab. The generated command only checks that the ` +
      `injected value is present. The Action reference and CLI version come from the verified Inheriti® Business ` +
      `release; if unavailable, no workflow is printed.`,
    'automations runtime': `Usage: inheriti automations runtime <install-instructions|install ec2|image>\n\nPrint installation guidance, install the CLI on EC2, or prepare a container image.`,
    'automations runtime install-instructions': `Usage: inheriti automations runtime install-instructions [--container [--cli-tarball PATH]]\n\nUse --container to print the Dockerfile instruction for ECS or Cloud Run directly. For local or dev CLI tests, add --cli-tarball PATH while in your app's Docker build context; the CLI copies it there as inheriti-cli.tgz without using the npm registry. Without --container, choose interactively; a noninteractive terminal prints both.`,
    'automations runtime install': `Usage: inheriti automations runtime install ec2 --region REGION --instance INSTANCE_ID\n\nRun on your computer. AWS CLI uses SSM to install this exact published CLI version on the Linux instance and confirms the executable version.`,
    'automations runtime image': `Usage: inheriti automations runtime image --image ECR_OR_ARTIFACT_REGISTRY_TAG [--context DIRECTORY] [--dockerfile FILE] [--build | --publish]\n\nPreview by default. --build builds the application Dockerfile, adds this exact Inheriti CLI version to the final image, and verifies it. --publish also pushes the image and prints its immutable digest. The final image needs npm, Node.js and a shell. Docker and registry sign-in are required. Deploy a ready Cloud Run revision before pairing. Updating an ECS or Cloud Run workload remains an explicit automations setup --apply action.`,
    'secrets publish': `Usage: inheriti secrets publish <aws|google> [OPTIONS]\n\nOptional one-time copy for existing cloud-store consumers; use secrets exec for direct Inheriti runtime access. After publication, reads use provider IAM. Plan changes or revocation do not update or delete the copy; there is no automatic synchronization or rotation. Preview cloud destinations by default. ` +
      `Use inheriti help secrets publish aws or inheriti help secrets publish google for provider options.`,
    'secrets publish aws': `Usage: inheriti secrets publish aws --plan PLAN_ID --region AWS_REGION --account-id 12_DIGITS ` +
      `(--secret NAME | --parameter-prefix /PATH) (--map KEY=ASSET.FIELD ... | --map-all [--except ASSET.FIELD ...] | ` +
      `--only ASSET.FIELD ...) [--apply]\n\nPreview target metadata by default. --apply reveals selected text fields and ` +
      `publishes one JSON secret or one SecureString parameter per field. Requires a selected Inheriti® Business Organisation, ` +
      `AWS credentials and IAM permissions. Subsequent reads use AWS IAM; plan changes or revocation do not update or delete this copy. No automatic synchronization or rotation. Confirm the account ID and mappings before applying. Values never belong in flags.`,
    'secrets publish google': `Usage: inheriti secrets publish google --plan PLAN_ID --project PROJECT_ID --secret-prefix PREFIX ` +
      `(--map KEY=ASSET.FIELD ... | --map-all [--except ASSET.FIELD ...] | --only ASSET.FIELD ...) [--apply]\n\n` +
      `Preview one Google Cloud Secret Manager target per selected field. --apply publishes new versions only to new ` +
      `or Inheriti-managed secrets. Requires Application Default Credentials and Secret Manager permissions. Subsequent reads use Google Cloud IAM; plan changes or revocation do not update or delete these copies. No automatic synchronization or rotation.`,
    'automations setup': `GitHub: inheriti automations setup github --organization ID [--connection ID] [--plan ID] [--map-all | --only ASSET.FIELD ... | --map NAME=ASSET.FIELD ...] [--apply] [--retry]\n\n` +
      `Run inheriti automations setup github interactively to choose a connection or connect a new or existing workflow. Review the diff before creating a pull request, saving locally or committing directly. After a merge, rerun setup on the same machine. Complex workflows get manual or AI agent instructions. Use an authenticated gh session. Classic OAuth tokens need the workflow scope; use gh auth refresh -h github.com -s workflow if prompted. Environment, workflow, and branch come from its trust.\n` +
      `Preview by default. Interactive setup can select missing safe inputs and confirm applying; noninteractive setup requires explicit connection, plan and values. The workflow exposes each value under its own environment variable. --apply commits a dedicated workflow on the default branch; its narrow push trigger registers it in Actions but runs no pairing or protected job. Pairing starts through a separate manual dispatch. The commit may trigger other repository push workflows. --retry starts a new pairing attempt after a failed or expired one. A protected local DEV artifact profile can supply the CLI package without npm publication; setup uploads it and stores its short-lived URL as a GitHub Actions secret. Grant plan access separately; protected usage is not run.\n\n` +
      `Usage: inheriti automations setup [--organization ID] --plan PLAN_ID [--connection CONNECTION_ID] ` +
      `(--map-all [--except ASSET.FIELD ...] | --only ASSET.FIELD ... | --map NAME=ASSET.FIELD ... | --field ASSET.FIELD --env-name NAME) ` +
      `[--project PROJECT --region REGION (--job JOB | --service SERVICE) | --region REGION --cluster CLUSTER ` +
      `(--service SERVICE | --task-definition ARN) | --region REGION --instance INSTANCE_ID ` +
      `--service-name NAME --run-as-user USER [--install [--replace]] -- APP_COMMAND [ARGS...]] [--container NAME] [--script-path ABSOLUTE_PATH] ` +
      `[--cli-path ABSOLUTE_PATH] [--save RELATIVE_PATH] [--apply --image IMAGE_TAG_OR_DIGEST [--expect-revision REVISION]]\n\n` +
      `Prepare a Cloud Run, ECS, EC2, or custom runner launch script for a verified connection and active plan grant. ` +
      `Use --map-all or repeatable --only for generated names; --except omits fields from --map-all. ` +
      `Repeat --map to rename a generated variable or map fields explicitly. Review mappings before applying. ` +
      `Without a managed target, choose Print or Save as. Enter accepts the default inheriti-start.sh filename; an existing folder saves that file inside it. --save writes a new executable launcher in the current Docker build context and prints matching Dockerfile COPY and ENTRYPOINT lines. ` +
      `Managed cloud targets require an exact target. The CLI path inside the image defaults to /usr/local/bin/inheriti; ` +
      `use --cli-path for a different absolute path. ` +
      `By default this prints a safe preview and script. For EC2, --install writes the launcher and systemd unit via SSM after confirmation, without starting the service. Use --install --replace to update a stopped, matching installation; it also upgrades the previous generated unit. To update an existing Cloud Run job, service, or ECS service, ` +
      `first build and publish an image containing the CLI, then use --apply with its ECR or Artifact Registry tag or immutable digest ` +
      `and the revision from the preview. In an interactive terminal, review the safe preview and confirm ` +
      `instead of passing a revision. It does not build or publish images. Mount any private key only on ` +
      `the custom runner. Never pass secret values as flags.`,
    'automations grant': `Usage: inheriti automations grant create|activate|member|revoke [--organization ID] [--plan PLAN_ID] [--id GRANT_ID] [--grant ` +
      `GRANT_ID] [--connection CONNECTION_ID] [--member MEMBER_ID]\n\nCreate accepts --id and requires connection and ` +
      `responsible member; activate/revoke require grant; member also requires a new responsible ` +
      `member. Missing IDs can be selected in a terminal.`,
    plans: `Usage: inheriti plans <create|list|show|logs|reveal|download|use|abort>\n\nCreate a plan or ` +
      `inspect plan metadata and activity. Inheriti® Business commands accept --organization ID to select an ` +
      `eligible organisation for that command. Run inheriti help plans <command> for details.`,
    'plans create': `Usage: inheriti plans create [--title NAME] [--description TEXT] [--asset TYPE ...]\n\nPrefill ` +
      `editable, non-secret plan metadata and likely asset types in the desktop window. Repeat --asset ` +
      `for up to ${localPlanAssetLimit} catalog types. Types: ` +
      `${quickPlanAssetCatalog.map(({ id }) => id).join(', ')}. Enter secret values only in the window. ` +
      `Requires an interactive terminal, a ` +
      `selected Organisation, and sign-in. First use offers a model and runtime download of about 1.1 ` +
      `GB.`,
    'plans list': `Usage: inheriti plans list [--limit N] [--all] [--cursor CURSOR] [--json|--table] ` +
      `[--organization ID]\n\nList non-sensitive plan metadata. --all fetches up to 50 pages; use the ` +
      `next cursor to continue. --json never includes reconstructed secret values.`,
    'plans show': `Usage: inheriti plans show [PLAN_ID] [--json|--table]\n\nShow one plan's non-sensitive assets, ` +
      `fields, participants, governance, and reveal policy. An interactive terminal can prompt for ` +
      `PLAN_ID.`,
    'plans logs': `Usage: inheriti plans logs [PLAN_ID] [--limit N] [--offset N] [--json|--table]\n\nShow ` +
      `authorized plan activity. The table summarizes events; --json includes all safe log fields and ` +
      `total count. An interactive terminal can prompt for PLAN_ID.`,
    members: `Usage: inheriti members logs MEMBER_ID [--source MEMBER|AUTOMATION] [--from DATE] [--to DATE] ` +
      `[--limit N] [--offset N] [--json|--table]\n\nShow authorized member activity in the selected ` +
      `Inheriti® Business Organisation.`,
    'members logs': `Usage: inheriti members logs MEMBER_ID [--source MEMBER|AUTOMATION] [--from YYYY-MM-DD] [--to ` +
      `YYYY-MM-DD] [--limit N] [--offset N] [--json|--table]\n\nRead the same member activity shown in ` +
      `Inheriti® Business, including automation events when authorized. --json returns only safe event fields ` +
      `and the total count.`,
    'plans reveal': `Usage: inheriti plans reveal [PLAN_ID] [--field ASSET.FIELD ...] [--clipboard-ttl ` +
      `DURATION]\n\nRun the plan's authorization flow and copy selected fields to the local clipboard. ` +
      `Values are never printed. In a terminal, omit --field to select fields with Space or choose ` +
      `ALL. Each field copy is authorized and audited independently. --clipboard-ttl waits in the ` +
      `foreground and conditionally clears unchanged clipboard content. Cleanup is best effort; ` +
      `clipboard history, synchronization, shutdown and SIGKILL remain outside its control.`,
    'plans open': `Usage: inheriti plans open PATH\n\nOpen a local .inheriti file in the installed Inheriti Workspace. The file path stays on this computer.`,
    'plans download': `Usage: inheriti plans download [PLAN_ID] --asset CODE_OR_ID --output PATH ` +
      `[--open-limit N]\n\nAuthorize and save one media asset to a new file with owner-only ` +
      `permissions. The Inheriti® Business deployment determines whether this is a protected .inheriti copy; ` +
      `when enabled, --output must end in .inheriti and its opening limit defaults to one. ` +
      `Existing files are never overwritten.`,
    'plans use': `Usage: inheriti plans use [PLAN_ID] [--stdin ASSET.FIELD] [--env NAME=ASSET.FIELD ...] [--fd ` +
      `N=ASSET.FIELD ...] [--temp-file NAME=ASSET.FIELD ...] [--socket NAME=ASSET.FIELD ...] [--ttl ` +
      `DURATION] [--output suppress|inherit] -- EXECUTABLE [ARGUMENT ...]\n\nAuthorize and deliver ` +
      `secrets directly to one trusted child process without printing them or placing them in ` +
      `arguments. --stdin maps one field to stdin. Repeat --env for child-only environment variables, ` +
      `--fd for descriptors 3-255, --temp-file to pass a restricted temporary path through NAME, and ` +
      `--socket to pass a one-connection local socket endpoint through NAME. DURATION accepts ms, s, ` +
      `m, or h, up to 2147483647ms. --ttl bounds the whole command; authorization expiry may end ` +
      `delivery sooner. Child environment variables may be inspectable by same-user processes. ` +
      `Temporary files and socket endpoints are removed on handled completion; unlinking is not secure ` +
      `deletion. A socket trusts the local account, not the identity of its first peer. Sockets and ` +
      `descriptors are unsupported on Windows. Child stdout and stderr are suppressed because a ` +
      `generic executable could echo its credential; only Inheriti metadata/status is returned. ` +
      `--output inherit explicitly exposes child logs, which may contain credentials, and is unavailable in GitHub Actions. Approve the ` +
      `exact command before an agent runs it.`,
    secrets: `Usage: inheriti secrets <exec|resolve|publish>\n\nDirect Inheriti runtime delivery uses exec and the same ` +
      `reveal and use flows as plans commands. Publish is an optional one-time cloud-store copy. Inheriti® Business commands accept --organization ID to select an ` +
      `eligible organisation for that command.`,
    'secrets exec': `Usage: inheriti secrets exec [PLAN_ID] [--env NAME=ASSET.FIELD ...] [--automation] [--reason TEXT] [--commit SHA] [--workflow REF] [--pipeline URL] [--target TEXT] [--image TEXT] [--version TEXT] [--output inherit] -- ` +
      `EXECUTABLE [ARGUMENT ...]\n\nRun a child process with reveal-authorized environment variables. ` +
      `The reveal flow, approvals and field auditing are unchanged. Output is suppressed by default; ` +
      `--output inherit keeps the child's logs visible and may expose credentials; it is unavailable in GitHub Actions. Context flags require --automation and must precede --. GitHub automation can supply commit, workflow, and pipeline context from its allowlisted environment.`,
    'secrets resolve': `Usage: inheriti secrets resolve [PLAN_ID] --field ASSET.FIELD ` +
      `--allow-plaintext-output\n\nResolve one field through the full reveal flow and write only its ` +
      `value to stdout for a trusted wrapper. Do not use this command in a terminal or redirect its ` +
      `output to logs. This command is unavailable in GitHub Actions.`,
    'plans abort': `Usage: inheriti plans abort PLAN_ID\n\nAbandon the current access request for this operator. The next reveal starts a new access flow.`,
    automation: 'Usage: inheriti automation setup CODE_OR_ID | --enroll',
    'automation setup': `Usage: inheriti automation setup CODE_OR_ID [--organization ID] [--on-runner|--prepare-deployment] [--details]\n\nUsage: inheriti automation setup --enroll\n\nKeep the widget open. If the widget includes --terminal, the widget detects your terminal automatically. Approve the CLI session in SafeKey Mobile only if the code matches your terminal. Otherwise a fresh profile opens SafeID. The approved runner location determines where setup runs. On a workstation, --prepare-deployment writes inheriti-runner.json. Deploy this file and run inheriti automation setup --enroll on the target using the same CLI version. Compare fingerprints in both terminals before confirming. For Docker Compose, run in the folder with one Compose file. Choose a service and review compose.inheriti.yaml before applying the printed command. For a fixed service image with Node.js 22+ and /bin/sh, choose Add the runtime automatically. Existing builds or pull policies require the matching CLI in the image. Add --details to see IDs. Use --on-runner only on the intended custom runner. See inheriti automations finish-setup --help for scripts.`,
    setup: `Usage: inheriti setup CODE_OR_ID [--details]\n\nReview an approved automation in an interactive terminal. Press Tab at the review prompt to see IDs and field mappings. Use the exact command from Inheriti® Business for terminal approval.\n\nUsage: inheriti setup [--yes|--no-completion] [--shell bash|zsh|fish]\n\nOffer to enable shell ` +
      `autocomplete, with Yes selected by default. --yes installs without prompting; --no-completion ` +
      `skips. No configuration or sign-in is required.`,
    completion: `Usage: inheriti completion <bash|zsh|fish>\n\nPrint a shell-completion script. This command does not require configuration or sign-in.`,
    update: `Usage: inheriti update [--install]\n\nCheck for an update in this build's channel. --install confirms and installs it with npm. A newer Inheriti® Business CLI build is required after sign-in and before authenticated commands.`,
    help: `Usage: inheriti help [COMMAND [SUBCOMMAND]]\n\nExamples:\n  inheriti help plans reveal\n  inheriti plans reveal --help`,
  };
  return details[command] ?? usage(environmentVariables);
}

export function helpTopic(argv: readonly string[]): readonly string[] | undefined {
  const [command, ...rest] = argv;
  if (command === 'help') return rest.length === 0 ? ['help'] : rest;
  const helpAt = argv.indexOf('--help');
  if (helpAt >= 0) return argv.slice(0, helpAt);
  return undefined;
}
