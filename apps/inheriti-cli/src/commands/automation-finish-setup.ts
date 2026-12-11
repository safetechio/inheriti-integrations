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
import { githubAutomationCreate, githubAutomationSetup } from './github-automation-setup.js';
import { automationManage } from './automations.js';
import { automationSetup } from './automation-setup.js';
import { pairAwsAutomationService } from './automation-pair-aws.js';
import { pairEc2AutomationInstance } from './automation-pair-ec2.js';
import { pairGoogleAutomationWorkload } from './automation-pair-google.js';
import { MESSAGES } from './errors.js';

const usage = `Usage: ${CLI_COMMAND} automations finish-setup --setup SETUP_ID [--project ID] [--region REGION] [--cluster NAME] ` +
  '[--service NAME] [--job NAME] [--instance ID] [--expect-revision REVISION] [--expect-role IAM_ROLE_ARN]';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const WORKLOAD_VALUE = /^[A-Za-z0-9][A-Za-z0-9._:/@-]{0,511}$/;

type WorkloadDetail = 'project' | 'region' | 'cluster' | 'service' | 'job' | 'instance';
type Workload = Partial<Record<WorkloadDetail, string>>;
type Options = Workload & { setup?: string; 'expect-revision'?: string; 'expect-role'?: string };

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
 * Finishes an automation the customer approved in Business. Every step reuses the matching CLI command and
 * is safe to rerun: the connection and plan access keep the IDs Business reserved for this setup.
 */
export async function automationFinishSetup(
  context: CliContext, configuration: CliConfiguration, terminal: Terminal, argv: readonly string[], signal: AbortSignal,
  dependencies: { operations?: AutomationSetupOperations } = {},
): Promise<number> {
  let options: Options;
  try {
    options = parseArgs({ args: [...argv], strict: true, options: {
      setup: { type: 'string' }, project: { type: 'string' }, region: { type: 'string' }, cluster: { type: 'string' },
      service: { type: 'string' }, job: { type: 'string' }, instance: { type: 'string' },
      'expect-revision': { type: 'string' }, 'expect-role': { type: 'string' },
    } }).values as Options;
  } catch { terminal.writeError(usage); return 1; }
  if (!options.setup || !UUID.test(options.setup)) { terminal.writeError(usage); return 1; }
  if (!(await context.core.getAccessToken())) { terminal.writeError('Sign in with inheriti login before finishing the setup.'); return 1; }
  const operations = dependencies.operations ?? createAutomationSetupOperations({ apiUrl: configuration.apiUrl,
    organizationId: context.organization!.id, environment: configuration.environment, getBearerToken: () => context.core.getAccessToken() });

  let setup: ApprovedAutomationSetup;
  try { setup = await operations.getApprovedSetup(options.setup.toLowerCase()); }
  catch {
    terminal.writeError('This setup was not found for your account in the selected organisation. Pass --organization ID, ' +
      'or approve the setup in Inheriti® Business first.');
    return 1;
  }
  try {
    const workload = await completeWorkload(setup, options, terminal);
    const values = await planValues(context, setup);
    summarize(terminal, setup, workload, values);
    if (terminal.interactive && await promptSelect('Finish this setup?', [
      { value: 'yes', description: 'Yes, connect the workload and give it access to the plan' },
      { value: 'no', description: 'No, stop here' },
    ], signal) !== 'yes') return 0;

    const run = async (step: string, command: Promise<number>) => {
      terminal.write(`\n${step}…`);
      if (await command !== 0) throw new StepFailed(step);
    };
    const connection = await operations.getConnection(setup.connectionId).catch(() => undefined);
    if (setup.destination === 'github-actions') {
      if (!connection) await run('Creating the GitHub connection', githubAutomationCreate(context, configuration, terminal,
        ['--id', setup.connectionId, ...(setup.repository ? ['--repository', setup.repository] : [])]));
      await run('Adding the workflow and verifying GitHub', githubAutomationSetup(context, configuration, terminal,
        ['--connection', setup.connectionId, '--plan', setup.planId, ...values.flatMap(value => ['--map', `${value.envName}=${value.selector}`]), '--apply']));
    } else {
      if (!connection) await run('Creating the connection', automationManage(context, configuration, terminal, signal,
        ['create', '--id', setup.connectionId, '--name', setup.serviceName, '--provider', setup.provider,
          '--deployment-environment', configuration.environment, ...createTarget(setup, workload)]));
      if (connection?.status !== 'VERIFIED') await run('Verifying the workload identity', pair(context, configuration, terminal, signal, setup, workload, options));
    }
    await ensurePlanAccess(operations, setup, run, context, configuration, terminal, signal);
    if (setup.destination !== 'github-actions') await run('Preparing the workload configuration', automationSetup(context, configuration, terminal,
      ['--plan', setup.planId, '--connection', setup.connectionId, ...values.flatMap(value => ['--map', `${value.envName}=${value.selector}`]),
        ...workloadFlags(setup, workload)]));
    terminal.write(`\nDone: ${setup.serviceName} is connected and can use ${values.length} value${values.length === 1 ? '' : 's'} from the plan. ` +
      `Check it any time with ${CLI_COMMAND} automations status --plan ${setup.planId} --connection ${setup.connectionId}.`);
    return 0;
  } catch (error) {
    if (error instanceof StepFailed) {
      terminal.writeError(`\n${error.message} did not finish. Fix the problem above and rerun ${CLI_COMMAND} automations finish-setup --setup ${setup.setupId}; finished steps are skipped.`);
      return 1;
    }
    const message = error instanceof Error ? error.message : 'Setup failed.';
    terminal.writeError(MESSAGES[message] ?? message);
    return 1;
  }
}

async function completeWorkload(setup: ApprovedAutomationSetup, options: Options, terminal: Terminal): Promise<Workload> {
  if (setup.destination === 'portable-runner')
    throw new Error(`Portable runners are set up on the runner itself. Follow ${CLI_COMMAND} help automations create for the PORTABLE provider.`);
  const workload: Workload = {};
  for (const detail of WORKLOAD_DETAILS[setup.destination]) {
    let value = options[detail] ?? setup.workload[detail];
    if (!value && terminal.interactive) value = (await promptText(WORKLOAD_LABELS[detail], 'Type the value · Esc cancels'))?.trim();
    if (!value) throw new Error(`${WORKLOAD_LABELS[detail]} is missing. Pass --${detail} VALUE.`);
    if (!WORKLOAD_VALUE.test(value)) throw new Error(`${WORKLOAD_LABELS[detail]} is not valid.`);
    workload[detail] = value;
  }
  return workload;
}

async function planValues(context: CliContext, setup: ApprovedAutomationSetup) {
  const plan = await context.core.getPlan(setup.planId);
  const selectors = setup.fields.flatMap(field => selectorsFor(plan.assets, field));
  const overrides = setup.fields.flatMap(field => {
    const own = selectorsFor(plan.assets, field);
    return field.envName && own.length === 1 ? [{ selector: own[0]!, envName: field.envName }] : [];
  });
  try {
    return resolveAutomationFieldMappings(plan.assets, setup.fields.length
      ? { onlyFields: [...new Set(selectors)], mappings: overrides }
      : { mapAll: true });
  } catch {
    throw new Error('The values approved for this setup are no longer in the plan. Approve the setup again in Business.');
  }
}

function selectorsFor(assets: ReadonlyArray<{ id: string; code?: string; isBinary?: boolean; fieldNames?: readonly string[] }>, field: ApprovedAutomationField) {
  const asset = assets.find(item => !item.isBinary && (item.id.toLowerCase() === field.asset.toLowerCase() || item.code === field.asset));
  if (!asset) return [];
  const names = field.field ? (asset.fieldNames ?? []).filter(name => name === field.field) : asset.fieldNames ?? [];
  return names.map(name => `${asset.code ?? asset.id}.${name}`);
}

function summarize(terminal: Terminal, setup: ApprovedAutomationSetup, workload: Workload, values: { selector: string; envName: string }[]) {
  terminal.write(`Approved setup: ${setup.serviceName} (${setup.destination}).`);
  const where = Object.entries(workload).map(([key, value]) => `${key} ${value}`).join(', ');
  if (where) terminal.write(`Workload: ${where}.`);
  if (setup.repository) terminal.write(`Repository: ${setup.repository}. Run this inside a clone of it.`);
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
  if (grant?.status === 'ACTIVE') return;
  if (!grant) await run('Giving the workload access to the plan', automationManage(context, configuration, terminal, signal,
    ['grant', 'create', '--plan', setup.planId, '--id', setup.grantId, '--connection', setup.connectionId,
      ...(setup.responsibleMemberId ? ['--member', setup.responsibleMemberId] : [])]));
  await run('Activating plan access', automationManage(context, configuration, terminal, signal,
    ['grant', 'activate', '--plan', setup.planId, '--grant', setup.grantId]));
}
