import type { CliContext } from '../session.js';
import type { Terminal } from '../output.js';
import { COMPLETION_SHELLS, completionScript, type CompletionShell } from '../completion/shell.js';
import { cached, completionCachePath } from '../completion/cache.js';
import { assetCandidates, fieldCandidates, organizationCandidates, planCandidates, type Candidate } from '../completion/candidates.js';
import { BUILD_DEPLOYMENT } from '../configuration.js';
import { CLI_FEATURE_FLAGS } from '../feature-flags.js';
import { CLI_COMMAND } from '../install-identity.js';

const PLAN_ID_COMMANDS = new Set(['show', 'logs', 'reveal', 'download', 'use', 'abort']);
const candidates = (...values: readonly (readonly [string, string])[]): Candidate[] =>
  values.map(([value, description]) => ({ value, description }));

const ROOT = candidates(
  ['login', 'Sign in'], ['logout', 'Sign out'], ['organizations', 'Manage Inheriti® Business organisations'],
  ['plans', 'List and use plans'], ['secrets', 'Machine-oriented secret delivery'],
  ['automation', 'Set up an approved automation'],
  ['automations', 'Manage Inheriti® Business automations'],
  ['safekey-agent', 'Manage a SafeKey Agent'],
  ['skill', 'Install the agent skill'], ['setup', 'Enable shell autocomplete'], ['completion', 'Print shell completion'], ['help', 'Show help'], ['--help', 'Show help'],
);
const PLANS = candidates(
  ['create', 'Create a plan with the local assistant'], ['list', 'List plans'], ['show', 'Show plan details'], ['logs', 'Show plan activity'],
  ['reveal', 'Copy selected fields'], ['download', 'Download a media asset'],
  ['use', 'Run a command with secrets'], ['abort', 'Abandon current access'],
);
const SECRETS = candidates(['exec', 'Run a command with Inheriti secrets'], ['resolve', 'Resolve one field'], ['publish', 'Optional one-time copy to cloud secret stores']);
const ORGANIZATIONS = candidates(['list', 'List organisations'], ['use', 'Select an organisation']);
const AUTOMATIONS = candidates(['examples', 'Discover automation starters'], ['list', 'List connections'], ['grants', 'List plan grants'], ['create', 'Create connection'], ['verify', 'Verify identity'], ['trust', 'Change trust'], ['disable', 'Disable connection'], ['usage', 'Print GitHub workflow'], ['runtime', 'Show verified runtime installation'], ['setup', 'Prepare workload launcher'], ['pair', 'Verify workload identity'], ['grant', 'Manage plan grant']);
const EXAMPLES = candidates(['list', 'List published examples'], ['show', 'Show setup and targets'], ['init', 'Copy a starter']);

type Completion =
  | { kind: 'static'; candidates: Candidate[] }
  | { kind: 'organizations' }
  | { kind: 'plans' }
  | { kind: 'fields'; planId: string; prefix?: string }
  | { kind: 'assets'; planId: string }
  | { kind: 'none' };

export function printCompletionScript(terminal: Terminal, shell: string | undefined): number {
  if (!shell || !(COMPLETION_SHELLS as readonly string[]).includes(shell)) {
    terminal.writeError(`Usage: ${CLI_COMMAND} completion <${COMPLETION_SHELLS.join('|')}>`);
    return 1;
  }
  terminal.write(completionScript(shell as CompletionShell));
  return 0;
}

/**
 * Answers one TAB.
 *
 * Every failure here is silent and successful: a completion handler that writes an error, or exits
 * non-zero, corrupts the line the operator is typing. Not signed in, API down, no such plan — all of
 * them mean "no candidates", which is what a shell does with an empty answer.
 */
export async function completeWords(
  context: CliContext | undefined,
  terminal: Terminal,
  words: readonly string[],
  environmentVariables: Readonly<Record<string, string | undefined>>,
): Promise<number> {
  try {
    for (const candidate of await candidatesFor(context, words, environmentVariables)) {
      terminal.write(`${candidate.value}\t${candidate.description ?? ''}`);
    }
  } catch {
    // A completion never explains itself.
  }
  return 0;
}

async function candidatesFor(
  context: CliContext | undefined,
  words: readonly string[],
  environmentVariables: Readonly<Record<string, string | undefined>>,
): Promise<Candidate[]> {
  const completion = completionFor(context, words);
  if (completion.kind === 'static') return completion.candidates.filter(candidate =>
    candidate.value !== 'create' || words[0] !== 'plans' || Boolean(BUILD_DEPLOYMENT && CLI_FEATURE_FLAGS[BUILD_DEPLOYMENT].planCreation));
  if (completion.kind === 'none' || !context) return [];
  if (!(await context.core.getAccessToken())) return [];

  const path = completionCachePath(environmentVariables);
  const principal = completion.kind === 'organizations' || context.organization
    ? (await context.sessions.load())?.principal
    : undefined;
  const principalScope = JSON.stringify([principal?.issuer, principal?.environment, principal?.subject]);
  if (completion.kind === 'organizations') {
    return await cached(path, `organizations:${principalScope}`, () => organizationCandidates(context));
  }
  const scope = context.organization ? `${principalScope}:${context.organization.id}` : 'application';
  if (completion.kind === 'plans') return await cached(path, `plans:${scope}`, () => planCandidates(context));
  if (completion.kind === 'assets') {
    return await cached(path, `assets:${scope}:${completion.planId}`, () => assetCandidates(context, completion.planId));
  }
  const fields = await cached(path, `fields:${scope}:${completion.planId}`, () => fieldCandidates(context, completion.planId));
  return completion.prefix === undefined
    ? fields
    : fields.map(({ value, description }) => ({
      value: `${completion.prefix}=${value}`,
      ...(description === undefined ? {} : { description }),
    }));
}

export function completionNeedsPlanContext(words: readonly string[]): boolean {
  const kind = completionFor(undefined, words).kind;
  return kind === 'plans' || kind === 'fields' || kind === 'assets';
}

function completionFor(context: Pick<CliContext, 'keyOwner'> | undefined, words: readonly string[]): Completion {
  const [command, subcommand, ...rest] = words;
  if (command === 'plans' && subcommand === 'create' && !Boolean(BUILD_DEPLOYMENT && CLI_FEATURE_FLAGS[BUILD_DEPLOYMENT].planCreation)) return { kind: 'none' };
  if (words.length <= 1) return { kind: 'static', candidates: ROOT };
  if (command === 'safekey-agent') {
    if (words.length === 2) return { kind: 'static', candidates: candidates(
      ['init', 'Generate a starter'], ['setup', 'Configure a generated starter'], ['enroll', 'Link the Agent in Inheriti Business'],
      ['install', 'Recover or refresh installation configuration'], ['link', 'Use an existing invitation'],
      ['plan', 'Manage plan access'], ['status', 'Read starter status'], ['policy', 'Generate or edit a policy'],
    ) };
    if (subcommand === 'policy' && rest.length === 1) return { kind: 'static', candidates: candidates(['init', 'Generate a policy'], ['edit', 'Open the policy editor'], ['validate', 'Validate a policy file']) };
    if (subcommand === 'policy' && rest[0] === 'init') {
      const values = words.at(-2) === '--mode' ? ['basic', 'advanced'] : ['--mode', '--help'];
      return { kind: 'static', candidates: values.map(value => ({ value })) };
    }
    if (subcommand === 'plan' && rest.length === 1) return { kind: 'static', candidates: [{ value: 'grant-access' }] };
    const options: Record<string, string[]> = {
      enroll: ['--url', '--label', '--organization', '--replace', '--operator-token-file', '--wrapping-key-file', '--data-dir'],
      install: ['--member', '--organization', '--wrapping-key-file', '--data-dir'],
      link: ['--url', '--enrollment-id', '--label', '--operator-token-file'],
      plan: ['--plan', '--member', '--organization'],
      status: ['--url'],
    };
    return { kind: 'static', candidates: [...(options[subcommand!] ?? []).filter((option) => !rest.slice(0, -1).includes(option)), '--help'].map((value) => ({ value })) };
  }
  if (command === 'automation') {
    if (words.length === 2) return { kind: 'static', candidates: candidates(['setup', 'Finish widget setup']) };
    if (subcommand === 'setup') return { kind: 'static', candidates: candidates(['--enroll', 'Enroll this runner'], ['--help', 'Show help']) };
    return { kind: 'none' };
  }
  if (command === 'setup') {
    const values = words.at(-2) === '--shell' ? COMPLETION_SHELLS : ['--yes', '--no-completion', '--shell', '--help'];
    return { kind: 'static', candidates: values.map((value) => ({ value })) };
  }
  if (command === 'completion') return { kind: 'static', candidates: COMPLETION_SHELLS.map((value) => ({ value })) };
  if (command === 'organizations') {
    if (words.length === 2) return { kind: 'static', candidates: ORGANIZATIONS };
    return subcommand === 'use' && rest.length === 1 ? { kind: 'organizations' } : { kind: 'none' };
  }
  if (command === 'automations') {
    if (words.length === 2) return { kind: 'static', candidates: AUTOMATIONS };
    if (subcommand === 'examples') return { kind: 'static', candidates: words.length === 3 ? EXAMPLES :
      optionCandidates(rest[0] === 'init' ? ['--target', '--ref', '--json'] : ['--json'], false) };
    if (subcommand === 'runtime' && words.length === 3) return { kind: 'static', candidates: [{ value: 'install-instructions' }] };
    if (subcommand === 'grant' && words.length === 3) return { kind: 'static', candidates: ['create', 'activate', 'member', 'revoke'].map(value => ({ value })) };
    if (subcommand === 'grant') return { kind: 'static', candidates: ['--plan', '--grant', '--connection', '--member', '--id', '--help'].map(value => ({ value })) };
    if (subcommand === 'create' || subcommand === 'trust') return { kind: 'static', candidates: ['--name', '--provider', '--deployment-environment', '--repository', '--environment', '--workflow', '--audience-base', '--subject', '--role-arn', '--region', '--instance', '--key-id', '--public-key', '--connection', '--id', ...(subcommand === 'create' ? ['--managing-team'] : []), '--help'].map(value => ({ value })) };
    if (subcommand === 'verify' || subcommand === 'disable') return { kind: 'static', candidates: ['--connection', '--help'].map(value => ({ value })) };
    if (subcommand === 'setup') return { kind: 'static', candidates: ['--plan', '--connection', '--map-all', '--only', '--except', '--map', '--field', '--env-name', '--project', '--region', '--job', '--cluster', '--service', '--task-definition', '--instance', '--service-name', '--run-as-user', '--container', '--script-path', '--save', '--install', '--replace', '--apply', '--image', '--cli-path', '--expect-revision', '--help'].map(value => ({ value })) };
    if (subcommand === 'pair' && words.length === 3) return { kind: 'static', candidates: ['start', 'redeem', 'aws', 'google'].map(value => ({ value })) };
    if (subcommand === 'pair') return { kind: 'static', candidates: (rest[0] === 'aws' ? ['--connection', '--region', '--cluster', '--service', '--container', '--image', '--cli-path', '--expect-revision', '--help'] : rest[0] === 'google' ? ['--connection', '--project', '--region', '--service', '--job', '--expect-revision', '--help'] : ['--connection', '--help']).map(value => ({ value })) };
    return { kind: 'none' };
  }
  if (command === 'secrets' && subcommand === 'publish') {
    if (words.length === 3) return { kind: 'static', candidates: candidates(['aws', 'Publish to AWS Secrets Manager or Parameter Store'], ['google', 'Publish to Google Cloud Secret Manager']) };
    const options = rest[0] === 'google'
      ? ['--plan', '--project', '--secret-prefix', '--map', '--map-all', '--only', '--except', '--apply', '--help']
      : ['--plan', '--region', '--account-id', '--secret', '--parameter-prefix', '--map', '--map-all', '--only', '--except', '--apply', '--help'];
    return { kind: 'static', candidates: options.map(value => ({ value })) };
  }
  if (command === 'help') return helpCompletion(words.slice(1));
  if (command === 'login') return { kind: 'static', candidates: candidates(['--help', 'Show help']) };
  if (command !== 'plans' && command !== 'secrets') return { kind: 'none' };
  if (words.length === 2) return { kind: 'static', candidates: command === 'plans' ? PLANS : SECRETS };
  if (command === 'plans' && subcommand === 'create') return { kind: 'static', candidates: optionCandidates(['--title', '--description', '--asset'], false) };
  if (!subcommand || (command === 'plans' ? !PLAN_ID_COMMANDS.has(subcommand) && subcommand !== 'list' : !['exec', 'resolve'].includes(subcommand))) {
    return { kind: 'none' };
  }
  if (rest.at(-2) === '--organization') return { kind: 'organizations' };
  const business = context?.keyOwner === 'Organisation';
  const planId = rest[0] && !rest[0].startsWith('-') ? rest[0] : undefined;
  if (subcommand === 'list') return { kind: 'static', candidates: optionCandidates(['--limit', '--all', '--cursor', '--json', '--table'], business) };
  if (rest.length === 1 && !rest[0]?.startsWith('-')) return { kind: 'plans' };
  const option = rest.at(-2);
  if (planId && (option === '--field' || option === '--stdin')) return { kind: 'fields', planId };
  if (planId && option === '--asset') return { kind: 'assets', planId };
  if (planId && ['--env', '--temp-file', '--socket', '--fd'].includes(option ?? '')) {
    const current = rest.at(-1) ?? '';
    const prefix = current.includes('=') ? current.slice(0, current.indexOf('=')) : current;
    return { kind: 'fields', planId, prefix };
  }
  if (option === '--output' && (subcommand === 'use' || (command === 'secrets' && subcommand === 'exec'))) {
    return { kind: 'static', candidates: candidates(['suppress', 'Suppress child output'], ['inherit', 'Inherit child output']) };
  }
  if (!planId && rest[0]?.startsWith('-')) return { kind: 'static', candidates: commandOptions(command, subcommand, business) };
  if (planId && rest.length > 1 && !rest.includes('--')) return { kind: 'static', candidates: commandOptions(command, subcommand, business) };
  return { kind: 'none' };
}

function commandOptions(command: string, subcommand: string, business: boolean): Candidate[] {
  if (subcommand === 'show') return optionCandidates(['--json', '--table'], business);
  if (subcommand === 'logs') return optionCandidates(['--limit', '--offset', '--json', '--table'], business);
  if (subcommand === 'reveal') return optionCandidates(['--field', '--clipboard-ttl'], business);
  if (command === 'secrets' && subcommand === 'resolve') return optionCandidates(['--field', '--allow-plaintext-output'], business);
  if (subcommand === 'download') return optionCandidates(['--asset', '--output'], business);
  if (subcommand === 'abort') return optionCandidates([], business);
  const options = command === 'secrets' ? ['--env', '--output', '--'] : ['--stdin', '--env', '--fd', '--temp-file', '--socket', '--ttl', '--output', '--'];
  return optionCandidates(options, business);
}

function optionCandidates(options: readonly string[], business: boolean): Candidate[] {
  return [...options, ...(business ? ['--organization'] : []), '--help'].map((value) => ({ value }));
}

function helpCompletion(words: readonly string[]): Completion {
  if (words.length <= 1) return { kind: 'static', candidates: ROOT.filter(({ value }) => value !== '--help') };
  if (words[0] === 'plans' && words.length === 2) return { kind: 'static', candidates: PLANS };
  if (words[0] === 'secrets' && words.length === 2) return { kind: 'static', candidates: SECRETS };
  if (words[0] === 'organizations' && words.length === 2) return { kind: 'static', candidates: ORGANIZATIONS };
  if (words[0] === 'automations' && words.length === 2) return { kind: 'static', candidates: AUTOMATIONS };
  if (words[0] === 'automations' && words[1] === 'examples' && words.length === 3) return { kind: 'static', candidates: EXAMPLES };
  return { kind: 'none' };
}
