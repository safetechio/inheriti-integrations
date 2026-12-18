import type { WorkflowTarget } from './github-workflow-choice.js';
import { prepareRunnerDeployment } from './runner-deployment.js';
import { hostname } from 'node:os';
import { guidedDeployment, nextDeploymentStep } from './guided-deployment.js';
import { previewRunnerStart } from './runner-compose.js';
import { portableRunnerSetup, runnerKeyPath as targetKeyPath } from './portable-runner-setup.js';
import { pairAutomationIdentity } from '../automation-secrets.js';
import { parseArgs } from 'node:util';
import { createAutomationSetupOperations, resolveAutomationFieldMappings } from '@safetech/inheriti-elements-core/node-base';
import type {
  ApprovedAutomationField, ApprovedAutomationSetup, AutomationSetupOperations,
} from '@safetech/inheriti-elements-core/node-base';
import { CLI_COMMAND } from '../install-identity.js';
import type { CliConfiguration } from '../configuration.js';
import type { CliContext } from '../session.js';
import type { Terminal } from '../output.js';
import { promptSelect, promptText } from '../render/select.js';
import { chooseGithubRepository, githubAutomationCreate, githubAutomationSetup, preflightGithub } from './github-automation-setup.js';
import { automationManage } from './automations.js';
import { automationSetup } from './automation-setup.js';
import { pairAwsAutomationService } from './automation-pair-aws.js';
import { pairEc2AutomationInstance } from './automation-pair-ec2.js';
import { pairGoogleAutomationWorkload } from './automation-pair-google.js';
import { MESSAGES } from './errors.js';

const usage = `Usage: ${CLI_COMMAND} automations finish-setup --setup CODE_OR_ID [--details] [--on-runner|--prepare-deployment] [--project ID] [--region REGION] [--cluster NAME] ` +
  '[--service NAME] [--job NAME] [--instance ID] [--expect-revision REVISION] [--expect-role IAM_ROLE_ARN] [--run-as-user USER -- /path/to/app ARGS...]';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const WORKLOAD_VALUE = /^[A-Za-z0-9][A-Za-z0-9._:/@-]{0,511}$/;

type WorkloadDetail = 'project' | 'region' | 'cluster' | 'service' | 'job' | 'instance';
type Workload = Partial<Record<WorkloadDetail, string>>;
type Options = Workload & { 'prepare-deployment'?: boolean; details?: boolean; 'run-as-user'?: string; setup?: string; 'on-runner'?: boolean; 'expect-revision'?: string; 'expect-role'?: string };

const WORKLOAD_DETAILS: Record<ApprovedAutomationSetup['destination'], readonly WorkloadDetail[]> = {
  'github-actions': [],
  'portable-runner': [],
  'aws-ecs': ['region', 'cluster', 'service'],
  'aws-ec2': ['region', 'instance'],
  'google-cloud-run-service': ['project', 'region', 'service'],
  'google-cloud-run-job': ['project', 'region', 'job'],
};
const WORKLOAD_LABELS: Record<WorkloadDetail, string> = {
  project: 'Google Cloud project', region: 'Region', cluster: 'ECS cluster', service: 'Service', job: 'Cloud Run job', instance: 'EC2 instance ID',
};

class StepFailed extends Error {}

/**
 * Finishes an automation the customer approved in Inheriti® Business. Every step reuses the matching CLI command and
 * is safe to rerun: the connection and plan access keep the IDs Inheriti® Business reserved for this setup.
 */
export async function automationFinishSetup(
  context: CliContext, configuration: CliConfiguration, terminal: Terminal, argv: readonly string[], signal: AbortSignal,
  dependencies: { operations?: AutomationSetupOperations } = {},
): Promise<number> {
  const separator = argv.indexOf('--');
  const command = separator < 0 ? [] : argv.slice(separator + 1);
  let options: Options;
  try {
    options = parseArgs({ args: argv.slice(0, separator < 0 ? argv.length : separator), strict: true, options: {
      'prepare-deployment': { type: 'boolean' }, details: { type: 'boolean' }, 'run-as-user': { type: 'string' }, setup: { type: 'string' }, 'on-runner': { type: 'boolean' }, project: { type: 'string' }, region: { type: 'string' }, cluster: { type: 'string' },
      service: { type: 'string' }, job: { type: 'string' }, instance: { type: 'string' },
      'expect-revision': { type: 'string' }, 'expect-role': { type: 'string' },
    } }).values as Options;
  } catch { terminal.writeError(usage); return 1; }
  const code = /^([a-f0-9]{4})-([a-f0-9]{8})$/.exec(options.setup?.toLowerCase() ?? '');
  if (!options.setup || (!UUID.test(options.setup) && !code)) { terminal.writeError(usage); return 1; }
  if (!context.terminalSetup && !(await context.core.getAccessToken())) { terminal.writeError('Sign in with inheriti login before finishing the setup.'); return 1; }
  if (code && (!terminal.interactive || !context.organization!.id.toLowerCase().startsWith(code[1]!))) {
    terminal.writeError('Use the widget code in an interactive terminal for the approved organisation.');
    return 1;
  }
  const operations = context.terminalSetup?.operations ?? dependencies.operations ?? createAutomationSetupOperations({ apiUrl: configuration.apiUrl,
    organizationId: context.organization!.id, environment: configuration.environment, getBearerToken: () => context.core.getAccessToken() });

  let setup: ApprovedAutomationSetup;
  try { setup = await operations.getApprovedSetup(options.setup.toLowerCase()); }
  catch {
    terminal.writeError(code ? 'Setup code unavailable or expired. Resume setup in the widget and copy the current command.' : 'This setup was not found for your account in the selected organisation. Pass --organization ID, ' +
      'or approve the setup in Inheriti® Business first.');
    return 1;
  }
  try {
    const id = setup.setupId.toLowerCase();
    if (!UUID.test(id) || setup.connectionId.toLowerCase() !== id ||
        (code ? !id.startsWith(code[2]!) : id !== options.setup.toLowerCase())) throw new Error('The returned setup does not match the requested setup.');
    const remote = options['prepare-deployment'] || (!!code && setup.runnerMode === 'DEPLOYMENT');
    if (setup.runnerMode && Boolean(remote) !== (setup.runnerMode === 'DEPLOYMENT'))
      throw new Error('This command does not match the approved runner location. Copy the setup command from the widget again.');
    if (remote && (!terminal.interactive || options['on-runner'] || setup.destination !== 'portable-runner' || setup.provider !== 'PORTABLE'))
      throw new Error('Use --prepare-deployment only in an interactive custom runner setup without --on-runner.');
    if (setup.destination === 'portable-runner' && !remote && !code && !options['on-runner'])
      throw new Error('Run finish-setup on the intended runner with --on-runner. It creates a restricted signing key there if needed.');
    if (options['on-runner'] && setup.destination !== 'portable-runner') throw new Error('--on-runner requires a portable runner setup.');
    if (setup.destination === 'github-actions' && terminal.interactive && !await preflightGithub(undefined, signal)) return 0;
    const workload = await completeWorkload(setup, options, terminal);
    const { values, planName } = await planValues(context, setup);
    const deployment = await guidedDeployment(setup, terminal.interactive, signal, options['run-as-user'], command);
    if (!deployment || signal.aborted) return 0;
    const guided = terminal.interactive && !options.details && !remote;
    const github = setup.destination === 'github-actions';
    let responsible = setup.responsibleMemberType === 'SERVICE' ? 'SafeKey Agent' : 'Organisation member';
    if (setup.responsibleMemberId) {
      const members = await operations.listMembers().catch(() => []);
      const member = members.find(item => item.id === setup.responsibleMemberId);
      const name = [member?.firstName, member?.lastName].filter(Boolean).join(' ');
      if (name) responsible += ` (${name})`;
    }
    const details = [
      `Organisation  ${context.organization!.id}`, `Plan          ${setup.planId}`,
      `Connection    ${setup.connectionId}`, `Responsible   ${setup.responsibleMemberId ?? setup.responsibleMemberType}`,
      ...values.map(value => `${value.envName} ← ${value.selector}`),
    ].join('\n');
    if (guided) {
      if (github) terminal.write(`\nInheriti®  ·  GitHub Actions`);
      terminal.write(`\nReview setup  ·  ${setup.serviceName}  ·  ${configuration.deployment?.toUpperCase() ?? configuration.environment}`);
      terminal.write(`Organisation  ${context.organization!.name}\nPlan          ${planName}\nResponsible   ${responsible}`);
    }
    summarize(terminal, setup, workload, values, remote, guided);
    if (!guided) terminal.write(`Organisation: ${context.organization!.name}. Plan: ${planName}. Responsible: ${responsible}.`);
    if (options.details) terminal.write(`Organisation: ${context.organization!.id}. Plan: ${setup.planId}. Responsible: ${setup.responsibleMemberId ?? setup.responsibleMemberType}.`);
    if (!['github-actions', 'portable-runner'].includes(setup.destination) &&
        !deployment.includes('--apply') && !deployment.includes('--install'))
      terminal.write('Preview applies to deployment only. Confirming will still connect the identity and grant plan access.');
    const startup = !remote && terminal.interactive && setup.destination === 'portable-runner'
      ? await previewRunnerStart(terminal, values.map(value => value.envName), targetKeyPath(setup.connectionId), signal) : undefined;
    if (startup === null || signal.aborted) return 0;
    const compose = startup?.compose;
    if (!remote && terminal.interactive && await promptSelect(setup.destination === 'portable-runner'
      ? `Register this machine as the runner for ${setup.serviceName} in ${context.organization!.name}?`
      : github && guided ? 'Continue to GitHub setup?' : 'Finish this setup?', [
      { value: 'yes', label: github ? 'Continue (Recommended)' : 'Continue', description: github && guided ? 'Connect GitHub and review the workflow' : 'Connect the workload and give it access to the plan' },
      { value: 'no', label: 'Cancel', description: 'Stop here' },
    ], signal, guided ? details : undefined) !== 'yes') return 0;

    if (terminal.interactive && !options.details) {
      const original = terminal;
      terminal = Object.create(original) as Terminal;
      terminal.write = line => {
        if (!/^(Connection created|Grant (created|activated|already active|already exists)): /.test(line)) original.write(line);
      };
    }
    const run = async (step: string, command: Promise<number>) => {
      terminal.write(guided ? `  › ${step}…` : `\n${step}…`);
      if (await command !== 0) throw new StepFailed(step);
    };
    if (remote) {
      if (!await prepareRunnerDeployment(setup, values, configuration, operations, terminal, signal)) return 0;
      await ensurePlanAccess(operations, setup, run, context, configuration, terminal, signal);
      terminal.write('Plan access active. Use the startup command shown on the target. Check first use in Inheriti® Business.');
      return 0;
    }
    let verifyDelivery: ((signal: AbortSignal) => Promise<void>) | undefined;
    let runnerKeyPath: string | undefined;
    const connection = (await operations.listConnections()).find(item => item.id === setup.connectionId);
    if (connection && (connection.provider !== setup.provider || connection.environment !== configuration.environment ||
        !['VERIFIED', 'PENDING_VERIFICATION'].includes(connection.status)))
      throw new Error('The reserved connection is unavailable or does not match this deployment. Review it in Inheriti® Business.');
    if (setup.destination === 'portable-runner') {
      const keyPath = process.env.INHERITI_AUTOMATION_PRIVATE_KEY_FILE;
      if (signal.aborted) return 0;
      const runner = await portableRunnerSetup(setup, configuration.environment, connection, keyPath);
      if (!connection) await run('Registering this runner', automationManage(context, configuration, terminal, signal,
        ['create', '--id', setup.connectionId, '--name', setup.serviceName, '--provider', 'PORTABLE',
          '--deployment-environment', configuration.environment, ...runner.flags]));
      if (connection?.status !== 'VERIFIED') {
        await operations.startPairing(setup.connectionId);
        await pairAutomationIdentity(configuration.apiUrl, runner.identity);
        terminal.write('Runner identity verified.');
      }
      runnerKeyPath = runner.identity.INHERITI_AUTOMATION_PRIVATE_KEY_FILE;
    } else if (setup.destination === 'github-actions') {
      const presentation = { guided: terminal.interactive, details: !!options.details };
      const linked = connection?.trust.method === 'GITHUB_ACTIONS_OIDC' ? connection.trust.repositoryName : setup.repository;
      if (linked && setup.repository && linked.toLowerCase() !== setup.repository.toLowerCase())
        throw new Error('The linked repository differs from the approved repository. Review this setup in Inheriti® Business.');
      const repository = terminal.interactive ? await chooseGithubRepository(linked, signal) : setup.repository;
      if (terminal.interactive && (!repository || signal.aborted)) return 0;
      let target: WorkflowTarget | undefined;
      let cancelled = false;
      const allowChoice = terminal.interactive && (!context.terminalSetup || setup.allowGithubWorkflowSelection === true);
      if (!connection) await run(allowChoice ? 'Reviewing GitHub workflows' : 'Creating the GitHub connection', githubAutomationCreate(context, configuration, terminal,
        ['--id', setup.connectionId, ...(repository ? ['--repository', repository] : [])],
        { ...presentation, ...(allowChoice && { choose: { fields: values, onTarget: item => { target = item; cancelled = !item; } } }) }));
      if (cancelled) return 0;
      let preview = false;
      if (!guided) terminal.write('\nPreparing the GitHub Actions workflow…');
      const result = await githubAutomationSetup(context, configuration, terminal,
        ['--connection', setup.connectionId, '--plan', setup.planId, ...values.flatMap(value => ['--map', `${value.envName}=${value.selector}`]), ...(terminal.interactive ? [] : ['--apply'])],
        { ...presentation, ...(target && { target }), onPreview: () => { preview = true; },
          onDeliveryCheck: check => { verifyDelivery = check; }, ...(repository && { selectedRepository: repository }) });
      if (result !== 0) return result;
      if (preview) {
        terminal.write(context.terminalSetup ? 'Setup paused. Resume from the widget.' : 'Pairing and plan access were not changed. Resume setup after reviewing the workflow.');
        return 0;
      }
    } else {
      if (!connection) await run('Creating the connection', automationManage(context, configuration, terminal, signal,
        ['create', '--id', setup.connectionId, '--name', setup.serviceName, '--provider', setup.provider,
          '--deployment-environment', configuration.environment, ...(setup.provider === 'GOOGLE_CLOUD' ? ['--audience-base', new URL('v1/automation-connections', configuration.apiUrl).href] : []),
          ...createTarget(setup, workload)]));
      if (connection?.status !== 'VERIFIED') await run('Verifying the workload identity', pair(context, configuration, terminal, signal, setup, workload, options));
    }
    await ensurePlanAccess(operations, setup, run, context, configuration, terminal, signal);
    if (setup.destination !== 'github-actions') await run('Preparing the workload configuration', automationSetup(context, configuration, terminal,
      ['--plan', setup.planId, '--connection', setup.connectionId, ...values.flatMap(value => ['--map', `${value.envName}=${value.selector}`]),
        ...workloadFlags(setup, workload), ...deployment], runnerKeyPath, compose));
    if (github && terminal.interactive) {
      terminal.write(`\n✓ ${setup.serviceName}  ·  Plan access active`);
      if (signal.aborted) return 0;
      if (!verifyDelivery) {
        terminal.write('Delivery was not tested. Run your workflow in GitHub Actions with pairing off, then check the widget.');
        return 0;
      }
      const choice = await promptSelect(
        `Run use-secret for ${setup.serviceName} in GitHub Actions with real secrets?`, [
          { value: 'run', label: 'Run with real secrets (Recommended)', description: 'Verify delivery now' },
          { value: 'later', label: 'Later', description: 'The widget will wait for the first delivery' },
        ], signal, { requireSelection: true });
      if (choice !== 'run' || signal.aborted) {
        terminal.write('Plan access remains active. The widget is waiting for the first delivery.');
        terminal.write('To finish, select Run workflow in GitHub Actions and leave pair_inheriti unchecked.');
        return 0;
      }
      try { await verifyDelivery(signal); }
      catch {
        if (!signal.aborted) terminal.writeError('Could not confirm delivery. Check GitHub Actions before retrying. Plan access remains active.');
      }
      return 0;
    }
    terminal.write(`Plan access active for ${setup.serviceName}.`);
    if (!compose) terminal.write(startup?.start ?? nextDeploymentStep(setup.destination, deployment));
    terminal.write('Check delivery in the widget, then test an authenticated request from the application.');
    return 0;
  } catch (error) {
    if (error instanceof StepFailed) {
      terminal.writeError(context.terminalSetup ? 'Resume with a new command from the widget.' : `\n${error.message} did not finish. Fix the problem above and repeat the setup command from the widget. Finished connection and grant steps are skipped.`);
      return 1;
    }
    const message = error instanceof Error ? error.message : 'Setup failed.';
    terminal.writeError(MESSAGES[message] ?? message);
    return 1;
  }
}

async function completeWorkload(setup: ApprovedAutomationSetup, options: Options, terminal: Terminal): Promise<Workload> {
  const workload: Workload = {};
  for (const detail of WORKLOAD_DETAILS[setup.destination]) {
    if (setup.workload[detail] && options[detail] && setup.workload[detail] !== options[detail])
      throw new Error(`${WORKLOAD_LABELS[detail]} differs from the approved setup. Review the destination in Inheriti® Business.`);
    let value = setup.workload[detail] || options[detail];
    if (!value && terminal.interactive) value = (await promptText(WORKLOAD_LABELS[detail], 'Type the value · Esc cancels'))?.trim();
    if (!value) throw new Error(`${WORKLOAD_LABELS[detail]} is missing. Pass --${detail} VALUE.`);
    if (!WORKLOAD_VALUE.test(value)) throw new Error(`${WORKLOAD_LABELS[detail]} is not valid.`);
    workload[detail] = value;
  }
  return workload;
}

async function planValues(context: CliContext, setup: ApprovedAutomationSetup) {
  const plan = context.terminalSetup?.plan ?? await context.core.getPlan(setup.planId);
  return approvedPlanValues(plan, setup);
}

export function approvedPlanValues(plan: { name: string; assets: Parameters<typeof resolveAutomationFieldMappings>[0] }, setup: ApprovedAutomationSetup) {
  const selectors: string[] = [];
  const overrides = setup.fields.flatMap(field => {
    const own = selectorsFor(plan.assets, field);
    if (!own.length) throw new Error('The values approved for this setup are no longer in the plan. Approve the setup again in Inheriti® Business.');
    selectors.push(...own);
    return field.envName && own.length === 1 ? [{ selector: own[0]!, envName: field.envName }] : [];
  });
  try {
    return { planName: plan.name, values: resolveAutomationFieldMappings(plan.assets, setup.fields.length
      ? { onlyFields: [...new Set(selectors)], mappings: overrides }
      : { mapAll: true }) };
  } catch {
    throw new Error('The values approved for this setup are no longer in the plan. Approve the setup again in Inheriti® Business.');
  }
}

function selectorsFor(assets: ReadonlyArray<{ id: string; code?: string; isBinary?: boolean; fieldNames?: readonly string[] }>, field: ApprovedAutomationField) {
  const asset = assets.find(item => !item.isBinary && (item.id.toLowerCase() === field.asset.toLowerCase() || item.code === field.asset));
  if (!asset) return [];
  const names = field.field ? (asset.fieldNames ?? []).filter(name => name === field.field) : asset.fieldNames ?? [];
  return names.map(name => `${asset.code ?? asset.id}.${name}`);
}

function summarize(terminal: Terminal, setup: ApprovedAutomationSetup, workload: Workload, values: { selector: string; envName: string }[], remote = false, guided = false) {
  if (guided && setup.destination !== 'github-actions') terminal.write(`Destination   ${setup.destination}`);
  else if (!guided) terminal.write(`Approved setup: ${setup.serviceName} (${setup.destination}).`);
  const where = Object.entries(workload).map(([key, value]) => `${key} ${value}`).join(', ');
  if (where) terminal.write(`Workload: ${where}.`);
  if (!remote && setup.destination === 'portable-runner') {
    terminal.write(`Runner: ${JSON.stringify(hostname())}. App folder: ${JSON.stringify(process.cwd())}.`);
    terminal.write('Setup uses a local signing key, registers only its public key and saves inheriti-start.sh here.');
  }
  if (setup.repository && setup.destination === 'github-actions') terminal.write(guided ? `Repository    ${setup.repository}` : `Repository: ${setup.repository}.`);
  if (guided) {
    if (typeof setup.credentialLabel === 'string' && setup.credentialLabel) terminal.write(`Credential    ${setup.credentialLabel.replace(/[\x00-\x1f\x7f]/g, ' ')}`);
    terminal.write(`Variables     ${values.map(value => value.envName).join(', ')}`);
    if (setup.destination !== 'github-actions') terminal.write('Setup verifies the workload and grants plan access without displaying protected values.');
    return;
  }
  terminal.write(`Values: ${values.map(value => `${value.envName} ← ${value.selector}`).join(', ')}.`);
  terminal.write('Steps: connect the workload, verify its identity, give it access to the plan and prepare its configuration. No credential value is shown.');
}

function createTarget(setup: ApprovedAutomationSetup, workload: Workload): string[] {
  if (setup.destination === 'aws-ec2') return ['--region', workload.region!, '--instance', workload.instance!];
  return workloadFlags(setup, workload);
}

function workloadFlags(setup: ApprovedAutomationSetup, workload: Workload): string[] {
  return WORKLOAD_DETAILS[setup.destination].flatMap(detail => [`--${detail}`, workload[detail]!]);
}

function pair(
  context: CliContext, configuration: CliConfiguration, terminal: Terminal, signal: AbortSignal,
  setup: ApprovedAutomationSetup, workload: Workload, options: Options,
): Promise<number> {
  const connection = ['--connection', setup.connectionId];
  const revision = options['expect-revision'] ? ['--expect-revision', options['expect-revision']] : [];
  if (setup.destination === 'aws-ec2') return pairEc2AutomationInstance(context, configuration, terminal,
    [...connection, '--region', workload.region!, '--instance', workload.instance!, ...(options['expect-role'] ? ['--expect-role', options['expect-role']] : [])], signal);
  if (setup.destination === 'aws-ecs') return pairAwsAutomationService(context, configuration, terminal,
    [...connection, ...workloadFlags(setup, workload), ...revision], signal);
  return pairGoogleAutomationWorkload(context, configuration, terminal, [...connection, ...workloadFlags(setup, workload), ...revision], signal);
}

async function ensurePlanAccess(
  operations: AutomationSetupOperations, setup: ApprovedAutomationSetup,
  run: (step: string, command: Promise<number>) => Promise<void>,
  context: CliContext, configuration: CliConfiguration, terminal: Terminal, signal: AbortSignal,
): Promise<void> {
  const grant = (await operations.listGrants(setup.planId)).find(item => item.id === setup.grantId);
  if (grant && (grant.connectionId !== setup.connectionId || (setup.responsibleMemberId && grant.responsibleMemberId !== setup.responsibleMemberId)))
    throw new Error('The existing grant does not match the approved setup.');
  if (grant?.status === 'ACTIVE') return;
  if (!grant) await run('Giving the workload access to the plan', automationManage(context, configuration, terminal, signal,
    ['grant', 'create', '--plan', setup.planId, '--id', setup.grantId, '--connection', setup.connectionId,
      ...(setup.responsibleMemberId ? ['--member', setup.responsibleMemberId] : [])]));
  await run('Activating plan access', automationManage(context, configuration, terminal, signal,
    ['grant', 'activate', '--plan', setup.planId, '--grant', setup.grantId]));
}
