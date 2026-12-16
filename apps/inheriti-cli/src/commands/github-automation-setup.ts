import { CLI_COMMAND } from '../install-identity.js';
import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import { parseArgs } from 'node:util';
import { createAutomationSetupOperations, githubAutomationWorkflowLocation, githubAutomationDevWorkflow, isManagedGithubDevWorkflow, githubDevArtifactSecretName, isGithubAutomationSelector, resolveAutomationFieldMappings } from '@safetech/inheriti-elements-core/node-base';
import type { AutomationConnection, AutomationSetupOperations } from '@safetech/inheriti-elements-core/node-base';
import { BUILD_DEPLOYMENT, type CliConfiguration } from '../configuration.js';
import type { CliContext } from '../session.js';
import type { Terminal } from '../output.js';
import { promptSelect } from '../render/select.js';
import { createGithubSetupPresenter } from '../render/github-setup.js';
import { pairGithubWorkflow } from './github-workflow-pairing.js';
import { loadGithubDevArtifact, uploadGithubDevArtifact } from './github-dev-artifact.js';
import { connectionChoice, operationalConnections } from './automation-choices.js';
import { managingTeamIdPattern } from './automation-provider.js';
import { MESSAGES } from './errors.js';

const usage = `Usage: ${CLI_COMMAND} automations setup github --connection ID --plan ID (--map-all | --only ASSET.FIELD ... | --map NAME=ASSET.FIELD ...) [--apply] [--retry]`;
const MAPPING = /^([A-Za-z_][A-Za-z0-9_]*)=(.+)$/;
const createUsage = `Usage: ${CLI_COMMAND} automations create github [--repository OWNER/REPO] [--environment GH_ENV] [--workflow FILE.yml] [--managing-team ID] [--id CONNECTION_ID]`;
const repoPattern = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const workflowPattern = /^[A-Za-z0-9_.-]+\.ya?ml$/;
const branchPattern = /^[A-Za-z0-9._/-]+$/;
const urlNamespace = Buffer.from('6ba7b8119dad11d180b400c04fd430c8', 'hex');
function connectionIdFor(apiUrl: string, organizationId: string, trust: object): string {
  const bytes = createHash('sha1').update(urlNamespace).update(`${apiUrl}\0${organizationId}\0${JSON.stringify(trust)}`).digest().subarray(0, 16);
  bytes[6] = (bytes[6]! & 0x0f) | 0x50;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex = bytes.toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
type Gh = (args: string[], body?: unknown) => Promise<unknown>;

function refreshWorkflowScope(signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn('gh', ['auth', 'refresh', '-h', 'github.com', '-s', 'workflow'], { stdio: 'inherit', signal });
    child.on('error', reject);
    child.on('close', code => code === 0 ? resolve() : reject(new Error('GitHub authorization was not completed.')));
  });
}

async function workflowScope(run: Gh) {
  const headers = await run(['api', 'user', '--include']).catch(() => undefined);
  if (typeof headers !== 'string') return undefined;
  const scopes = [...headers.matchAll(/^x-oauth-scopes:[ \t]*([^\r\n]*)/gim)].at(-1)?.[1];
  if (!scopes?.trim()) return undefined;
  return scopes.split(',').some(scope => scope.trim().toLowerCase() === 'workflow');
}

export async function preflightGithub(run: Gh = gh, signal?: AbortSignal, select = promptSelect, refresh = refreshWorkflowScope): Promise<boolean> {
  try { await run(['--version']); }
  catch { throw new Error('gh_cli_required: install GitHub CLI (gh) before continuing.'); }
  try { await run(['auth', 'status']); }
  catch { throw new Error('gh_authentication_required: sign in with gh auth login so Inheriti can inspect and update the selected GitHub repository.'); }
  if (await workflowScope(run) !== false) return true;
  if (!signal)
    throw new Error('gh_workflow_scope_required: GitHub requires the workflow scope to create or update the Inheriti workflow in this repository. Run gh auth refresh -h github.com -s workflow, approve the request in your browser, then retry the same setup command.');
  const choice = await select('Allow GitHub CLI to create and update workflows?', [
    { value: 'cancel', label: 'Cancel setup' },
    { value: 'authorize', label: 'Authorize on GitHub', description: 'Applies to your GitHub CLI account' },
  ], signal);
  if (choice !== 'authorize' || signal.aborted) return false;
  await refresh(signal);
  if (signal.aborted) return false;
  if (await workflowScope(run) !== true)
    throw new Error('GitHub did not confirm workflow permission. Check the active GitHub CLI account and try again.');
  return true;
}

const gh: Gh = (args, body) => new Promise((resolve, reject) => {
  const child = spawn('gh', args, { stdio: ['pipe', 'pipe', 'pipe'] });
  let output = '';
  let error = '';
  child.stdout.setEncoding('utf8').on('data', chunk => { output += chunk; });
  child.stderr.setEncoding('utf8').on('data', chunk => { error += chunk; });
  child.on('error', reject);
  child.on('close', code => {
    if (code !== 0) return reject(new Error(args[0] === 'secret' ? 'GitHub secret update failed.' : `GitHub command failed (${code}): ${error.trim().slice(0, 240)}`));
    if (args[0] === 'workflow' || args[0] === '--version' || args[0] === 'auth' || args[0] === 'secret') return resolve(undefined);
    if (args[0] === 'api' && args[1] === 'user' && args.includes('--include')) return resolve(output);
    try { resolve(output.trim() ? JSON.parse(output) : undefined); } catch { reject(new Error('Invalid GitHub response')); }
  });
  child.stdin.end(body === undefined ? undefined : Buffer.isBuffer(body) ? body : JSON.stringify(body));
});

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid GitHub response');
  return value as Record<string, unknown>;
}
function value(object: Record<string, unknown>, key: string): string {
  if (typeof object[key] !== 'string' || !object[key]) throw new Error('Invalid GitHub response');
  return object[key] as string;
}
async function api(run: Gh, path: string, method?: string, body?: unknown): Promise<Record<string, unknown>> {
  return record(await run(['api', path, ...(method ? ['--method', method, '--input', '-'] : [])], body));
}

export async function chooseGithubRepository(
  linked: string | undefined, signal: AbortSignal, run: Gh = gh, select = promptSelect,
): Promise<string | undefined> {
  const local = await run(['repo', 'view', '--json', 'nameWithOwner']).catch(() => undefined);
  if (local) {
    const name = value(record(local), 'nameWithOwner');
    if (!repoPattern.test(name) || (linked && linked.toLowerCase() !== name.toLowerCase()))
      throw new Error('This folder belongs to a different repository. Open the linked repository or run setup outside a GitHub project.');
    return name;
  }
  if (linked) {
    const confirmed = await select('Use the GitHub repository linked to this setup?', [
      { value: 'cancel', description: 'Cancel' }, { value: linked, label: linked },
    ], signal);
    return confirmed === linked ? linked : undefined;
  }
  for (let page = 1; !signal.aborted; page++) {
    const repos = await run(['api', `user/repos?sort=pushed&per_page=100&page=${page}`]);
    if (!Array.isArray(repos)) throw new Error('Could not load your GitHub repositories.');
    const choices = repos.flatMap(item => {
      const repo = record(item);
      if (repo.archived || repo.disabled || !repo.permissions || record(repo.permissions).push !== true) return [];
      const name = value(repo, 'full_name');
      return repoPattern.test(name) ? [{ value: name, label: name }] : [];
    });
    if (repos.length === 100) choices.push({ value: 'more', label: 'Show more repositories' });
    if (!choices.length) throw new Error('No more writable repositories found. Check your GitHub account and repository permissions.');
    const choice = await select('Which repository should use GitHub Actions?', choices, signal);
    if (choice !== 'more') return choices.find(item => item.value === choice)?.value;
  }
  return undefined;
}

export async function githubAutomationSetup(
  context: CliContext, configuration: CliConfiguration, terminal: Terminal, argv: readonly string[],
  dependencies: { run?: Gh; operations?: AutomationSetupOperations; wait?: (ms: number) => Promise<void>; select?: typeof promptSelect; onPreview?: () => void; selectedRepository?: string } = {},
): Promise<number> {
  let options: { plan?: string; connection?: string; apply?: boolean; retry?: boolean; 'map-all'?: boolean; only?: string[]; map?: string[] };
  try {
    options = parseArgs({ args: [...argv], options: {
      plan: { type: 'string' }, connection: { type: 'string' }, apply: { type: 'boolean' }, retry: { type: 'boolean' },
      'map-all': { type: 'boolean' }, only: { type: 'string', multiple: true }, map: { type: 'string', multiple: true },
    }, strict: true }).values as typeof options;
  } catch { terminal.writeError(usage); return 1; }
  const mappings = (options.map ?? []).map(item => MAPPING.exec(item)).map(match => match ? { envName: match[1]!, selector: match[2]! } : undefined);
  const hasSelection = options['map-all'] === true || Boolean(options.only?.length) || mappings.length > 0;
  if ((!terminal.interactive && (!options.plan || !hasSelection || !options.connection)) || mappings.some(item => !item) ||
      (options['map-all'] && options.only?.length) ||
      [...(options.only ?? []), ...mappings.map(item => item!.selector)].some(selector => !isGithubAutomationSelector(selector))) {
    terminal.writeError(usage); return 1;
  }
  const run = dependencies.run ?? gh;
  const operations = context.terminalSetup?.operations ?? dependencies.operations ?? createAutomationSetupOperations({ apiUrl: configuration.apiUrl,
    organizationId: context.organization!.id, environment: configuration.environment, getBearerToken: () => context.core.getAccessToken() });
  try {
    terminal.write('Checking GitHub CLI, access and repository…');
    await preflightGithub(run);
    if (!context.terminalSetup && !(await context.core.getAccessToken())) throw new Error('Sign in before preparing automation.');
    const select = dependencies.select ?? promptSelect;
    const plan = options.plan ?? await select('Which protected plan?', (await operations.listPlans()).map(item => ({ value: item.id, description: item.name ?? item.title ?? item.id })));
    if (!plan) throw new Error('Plan required.');
    const selectedPlan = context.terminalSetup?.plan ?? await context.core.getPlan(plan);
    const chosen = hasSelection ? undefined : await select('Which plan field?', resolveAutomationFieldMappings(selectedPlan.assets, { mapAll: true })
      .map(item => ({ value: item.selector, description: item.selector })));
    if (!hasSelection && !chosen) throw new Error('Plan field required.');
    let values: { selector: string; envName: string }[];
    try {
      values = resolveAutomationFieldMappings(selectedPlan.assets, {
        ...(options['map-all'] ? { mapAll: true } : {}),
        ...(options.only?.length || chosen ? { onlyFields: options.only ?? [chosen!] } : {}),
        mappings: mappings.map(item => item!),
      });
    } catch { throw new Error('Selected fields are not available in the plan.'); }
    const fieldSummary = values.map(item => `${item.envName}=${item.selector}`).join(', ');
    const connectionId = options.connection ?? await select('Which GitHub connection?', operationalConnections(await operations.listConnections())
      .filter(item => item.provider === 'GITHUB' && item.environment === configuration.environment && ['PENDING_VERIFICATION', 'VERIFIED'].includes(item.status))
      .map(item => ({ value: item.id, description: connectionChoice(item).name })));
    if (!connectionId) throw new Error('GitHub connection required.');
    const selected = await operations.getConnection(connectionId);
    if (selected.provider !== 'GITHUB' || selected.environment !== configuration.environment ||
        selected.trust.method !== 'GITHUB_ACTIONS_OIDC' || !['PENDING_VERIFICATION', 'VERIFIED'].includes(selected.status))
      throw new Error('Selected GitHub connection is not pending or verified.');
    const { repository: repositoryName, path, branch } = githubAutomationWorkflowLocation(selected.trust.repositoryName, selected.trust.workflow);
    const environment = selected.trust.environment;
    let currentRepository = terminal.interactive ? dependencies.selectedRepository : undefined;
    if (!currentRepository) {
      try { currentRepository = value(record(await run(['repo', 'view', '--json', 'nameWithOwner'])), 'nameWithOwner'); }
      catch { throw new Error('Run this inside the repository linked to the selected connection.'); }
    }
    if (currentRepository.toLowerCase() !== repositoryName.toLowerCase())
      throw new Error('Current repository does not match the selected connection.');
    // The release gate precedes every write, including repository initialization.
    const devArtifact = BUILD_DEPLOYMENT === 'dev' && configuration.deployment === 'dev' ? await loadGithubDevArtifact() : undefined;
    const repo = await api(run, `repos/${repositoryName}`);
    if (typeof repo.full_name !== 'string' || repo.full_name.toLowerCase() !== repositoryName.toLowerCase() || repo.archived === true || repo.disabled === true)
      throw new Error('Selected GitHub repository identity could not be verified.');
    if (!repo.permissions || record(repo.permissions).push !== true)
      throw new Error('GitHub repository write permission is required to commit the Inheriti workflow. Check repository access for the current gh account.');
    if (branch !== value(repo, 'default_branch')) throw new Error('Initial manual dispatch requires the repository default branch.');
    const yaml = devArtifact ? githubAutomationDevWorkflow({ environment, planId: plan, connectionId, values,
      artifact: { cliVersion: devArtifact.profile.cliVersion, sha256: devArtifact.profile.sha256, downloadOrigin: devArtifact.profile.downloadOrigin } })
      : await operations.prepareGithubWorkflow(connectionId, { planId: plan, values, includePairing: true }, selected.trust);
    let existing: Record<string, unknown> | undefined;
    let empty = false;
    try { existing = await api(run, `repos/${repositoryName}/contents/${path}?ref=${encodeURIComponent(branch)}`); }
    catch (error) {
      if (!String(error).includes('404')) throw error;
      try { await api(run, `repos/${repositoryName}/git/ref/heads/${encodeURIComponent(branch)}`); }
      catch (refError) { if (!String(refError).includes('404')) throw refError; empty = true; }
    }
    const existingText = existing?.encoding === 'base64' && typeof existing.content === 'string'
      ? Buffer.from(existing.content, 'base64').toString('utf8') : undefined;
    const replaceOwnedDev = !!devArtifact && !!existingText && existingText !== yaml && isManagedGithubDevWorkflow(existingText, connectionId);
    if (existing && (!existingText || existingText !== yaml && !replaceOwnedDev))
      throw new Error(`Workflow ${path} already exists with different content; refusing to overwrite it.`);
    terminal.write(`GitHub setup: ${repositoryName}/${path}@${branch}; environment ${environment}; plan ${plan}; values ${fieldSummary}.`);
    terminal.write(`Use ${selected.status.toLowerCase()} connection ${connectionId}; ${replaceOwnedDev ? 'update pristine generated DEV workflow' : existing ? 'reuse generated workflow' : empty ? 'initialize empty repository with generated workflow' : 'commit generated workflow'}; ${selected.status === 'VERIFIED' ? 'skip pairing' : 'dispatch pairing-only job'}.`);
    terminal.write('Apply may commit to the default branch and, if identity is pending, dispatch the pairing job. A commit can trigger existing push workflows. Protected usage is not dispatched.');
    if (!options.apply && (!terminal.interactive || await select('Apply this GitHub workflow setup?', [
      { value: 'no', description: 'No, preview only' }, { value: 'yes', description: 'Commit workflow and pair identity' },
    ]) !== 'yes')) {
      dependencies.onPreview?.();
      return 0;
    }
    const prepare = async () => {
      if (devArtifact) {
        const signedUrl = await uploadGithubDevArtifact(devArtifact);
        await putWorkflow();
        await run(['secret', 'set', githubDevArtifactSecretName(connectionId), '--repo', repositoryName], Buffer.from(signedUrl));
      } else {
        await putWorkflow();
      }
    };
    const putWorkflow = async () => {
      let current: Record<string, unknown> | undefined;
      try { current = await api(run, `repos/${repositoryName}/contents/${path}?ref=${encodeURIComponent(branch)}`); }
      catch (error) { if (!String(error).includes('404')) throw error; }
      const currentText = current?.encoding === 'base64' && typeof current.content === 'string'
        ? Buffer.from(current.content, 'base64').toString('utf8') : undefined;
      if (currentText === yaml) return;
      if (current && (!currentText || !devArtifact || !isManagedGithubDevWorkflow(currentText, connectionId)))
        throw new Error(`Workflow ${path} changed during setup; refusing to overwrite it.`);
      await api(run, `repos/${repositoryName}/contents/${path}`, 'PUT', {
        message: 'Add Inheriti automation workflow', content: Buffer.from(yaml).toString('base64'),
        ...(!empty ? { branch } : {}),
        ...(current ? { sha: value(current, 'sha') } : {}),
      });
    };
    const progressLabels = { preparing: 'Preparing workflow and local package…', registering: 'Waiting for GitHub to register the workflow…',
      pairing: 'Opening identity pairing window…', queued: 'Dispatching pairing job…', running: 'Pairing job running…',
      verifying: 'Verifying connection identity…', verified: 'Connection verified.' };
    const pair = async (retry: boolean) => {
      const presenter = createGithubSetupPresenter(terminal, repositoryName);
      const shownProgress = new Set<string>();
      try {
        return await pairGithubWorkflow({ apiUrl: configuration.apiUrl, organizationId: context.organization!.id,
          connectionId, repository: repositoryName, workflowPath: path, ref: branch, runGh: run, operations,
          workflowDigest: createHash('sha256').update(yaml).digest('hex'), prepare,
          onProgress: phase => {
            if (presenter) presenter.progress(progressLabels[phase]);
            else if (!shownProgress.has(phase)) { terminal.write(progressLabels[phase]); shownProgress.add(phase); }
          },
          onRun: runId => presenter?.run(runId),
          retry, ...(dependencies.wait ? { wait: dependencies.wait } : {}) });
      } finally { presenter?.close(); }
    };
    try { await pair(options.retry === true); }
    catch (error) {
      if (!terminal.interactive || options.retry || !(error instanceof Error) || error.message !== 'github_pairing_failed_retry_required' ||
          await select('Pairing failed or expired. Start a new attempt?', [
            { value: 'no', description: 'No, keep existing attempt' }, { value: 'yes', description: 'Start one new pairing attempt' },
          ]) !== 'yes') throw error;
      await pair(true);
    }
    terminal.write(`Ready: verified connection ${connectionId}, generated workflow ${path}. Grant plan access with the separate grant commands before running protected usage.`);
    return 0;
  } catch (error) {
    const message = error instanceof Error ? error.message : 'GitHub setup failed.';
    if (message === 'automation_verified_release_unavailable' && configuration.deployment === 'local') {
      terminal.writeError('GitHub Actions needs a verified release. Local setup cannot generate the workflow. No commit or pairing job was sent to GitHub. Use a hosted Business environment and its matching CLI to complete setup.');
      return 1;
    }
    if (message === 'github_pairing_pending') {
      terminal.writeError('Pairing is still in progress. Rerun the same setup command to resume; no new connection or job is needed.');
      return 1;
    }
    terminal.writeError(MESSAGES[message] ?? message);
    return 1;
  }
}

export async function githubAutomationCreate(
  context: CliContext, configuration: CliConfiguration, terminal: Terminal, argv: readonly string[],
  dependencies: { run?: Gh; operations?: AutomationSetupOperations } = {},
): Promise<number> {
  let options: { repository?: string; environment?: string; workflow?: string; 'managing-team'?: string; id?: string };
  try {
    options = parseArgs({ args: [...argv], options: {
      repository: { type: 'string' }, environment: { type: 'string' }, workflow: { type: 'string' }, 'managing-team': { type: 'string' }, id: { type: 'string' },
    }, strict: true }).values as typeof options;
  } catch { terminal.writeError(createUsage); return 1; }
  const managingTeamId = options['managing-team']?.toLowerCase();
  if (managingTeamId !== undefined && !managingTeamIdPattern.test(managingTeamId)) {
    terminal.writeError('--managing-team must be a team UUID.');
    return 1;
  }
  const managingTeam = managingTeamId === undefined ? {} : { managingTeamId };
  const reservedId = options.id?.toLowerCase();
  if (reservedId !== undefined && !managingTeamIdPattern.test(reservedId)) {
    terminal.writeError('--id must be a connection UUID.');
    return 1;
  }
  const environment = options.environment ?? 'inheriti';
  const filename = options.workflow ?? 'inheriti.yml';
  if ((options.repository && !repoPattern.test(options.repository)) || !workflowPattern.test(filename) ||
      !environment.trim() || /[\r\n]/.test(environment)) { terminal.writeError(createUsage); return 1; }
  const run = dependencies.run ?? gh;
  const operations = context.terminalSetup?.operations ?? dependencies.operations ?? createAutomationSetupOperations({ apiUrl: configuration.apiUrl,
    organizationId: context.organization!.id, environment: configuration.environment, getBearerToken: () => context.core.getAccessToken() });
  try {
    await preflightGithub(run);
    if (!context.terminalSetup && !(await context.core.getAccessToken())) throw new Error('Sign in before creating automation.');
    let repository = options.repository;
    if (!repository) {
      try { repository = value(record(await run(['repo', 'view', '--json', 'nameWithOwner'])), 'nameWithOwner'); }
      catch { throw new Error('Run this inside your repository or project folder, or pass --repository OWNER/REPO.'); }
    }
    if (!repoPattern.test(repository)) throw new Error('Could not identify the current GitHub repository.');
    const repo = await api(run, `repos/${repository}`);
    if (typeof repo.full_name !== 'string' || repo.full_name.toLowerCase() !== repository.toLowerCase() || repo.archived === true || repo.disabled === true)
      throw new Error('GitHub repository identity could not be verified.');
    const name = repo.full_name;
    const branch = value(repo, 'default_branch');
    if (!branchPattern.test(branch) || branch.includes('..')) throw new Error('Invalid repository default branch.');
    const trust = { method: 'GITHUB_ACTIONS_OIDC' as const, repositoryName: name, environment,
      workflow: `${name}/.github/workflows/${filename}@refs/heads/${branch}` };
    const matchesTrust = (item: AutomationConnection) => item.provider === 'GITHUB' && item.environment === configuration.environment &&
      item.trust.method === 'GITHUB_ACTIONS_OIDC' && item.trust.repositoryName === name && item.trust.environment === environment &&
      item.trust.workflow === trust.workflow && (managingTeamId === undefined || item.managingTeamId === managingTeamId);
    const matches = (await operations.listConnections()).filter(matchesTrust);
    const isActive = (item: AutomationConnection) => ['PENDING_VERIFICATION', 'VERIFIED'].includes(item.status);
    const active = matches.filter(isActive);
    if (active.length > 1) throw new Error('Multiple active matching GitHub connections; select one explicitly for setup.');
    const disabledIds = matches.filter(item => !active.includes(item)).map(item => item.id).sort();
    if (reservedId && active.length && active[0]!.id !== reservedId)
      throw new Error(`Another active connection already uses this workflow: ${active[0]!.id}. Disable it or use it instead.`);
    const id = reservedId ?? active[0]?.id ?? connectionIdFor(configuration.apiUrl, context.organization!.id,
      { trust, environment: configuration.environment, ...managingTeam, ...(disabledIds.length ? { disabledIds } : {}) });
    if (!active.length) {
      try { await operations.createConnection({ id, name: `${name} Inheriti`, provider: 'GITHUB', environment: configuration.environment, trust, ...managingTeam }); }
      catch (error) {
        const current = await operations.getConnection(id).catch(() => undefined);
        if (!current || !matchesTrust(current) || !isActive(current)) throw error;
      }
    }
    terminal.write(`${active.length ? 'Reused' : 'Created'} GitHub connection ${id} for ${trust.workflow} (environment ${environment}). Use --connection ${id} for setup.`);
    return 0;
  } catch (error) { terminal.writeError(error instanceof Error ? error.message : 'GitHub connection creation failed.'); return 1; }
}
