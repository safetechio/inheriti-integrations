import { describe, expect, it, vi } from 'vitest';
import { preflightGithub, chooseGithubRepository, githubAutomationCreate, githubAutomationSetup } from '../src/commands/github-automation-setup.js';
import type { AutomationConnection, AutomationSetupOperations } from '@safetech/inheriti-elements-core/node-base';
const { pairGithubWorkflow } = vi.hoisted(() => ({ pairGithubWorkflow: vi.fn(async (input: { prepare: () => Promise<void>; onProgress?: (phase: string) => void }) => {
  await input.prepare(); return { status: 'VERIFIED' as const, pairingId: 'pairing' };
}) }));
vi.mock('../src/commands/github-workflow-pairing.js', () => ({ pairGithubWorkflow }));

const id = '3a37e640-7588-433c-b922-6d0476f5caa0';
const trust = { method: 'GITHUB_ACTIONS_OIDC' as const, repositoryName: 'owner/repo', environment: 'production',
  workflow: 'owner/repo/.github/workflows/protected.yml@refs/heads/main' };
const team = '9fcd3f5c-f016-44b0-9c19-024f5693bdef';
const otherTeam = '9fcd3f5c-f016-44b0-9c19-024f5693bdee';
const selected: AutomationConnection = { id, name: 'Existing', provider: 'GITHUB' as const, environment: 'TEST' as const, status: 'VERIFIED', trust };
const workflow = 'name: Workflow prepared by Business';
const setupArgs = ['--connection', id, '--plan', id, '--map', 'INHERITI_SECRET=account.password'];
function fixture(opts: { connection?: typeof selected; connections?: typeof selected[]; existing?: string; empty?: boolean; releaseFails?: boolean; discoveryFails?: boolean; ghMissing?: boolean | undefined; authFails?: boolean | undefined; scopes?: string } = {}) {
  const output: string[] = [];
  const errors: string[] = [];
  const writes: string[] = [];
  const run = vi.fn(async (args: string[], body?: unknown) => {
    const path = args[1] ?? '';
    if (args[0] === '--version') { if (opts.ghMissing) throw new Error('ENOENT'); return undefined; }
    if (args[0] === 'auth') { if (opts.authFails) throw new Error('not authenticated'); return undefined; }
    if (args[0] === 'api' && path === 'user' && args.includes('--include')) return opts.scopes ?? 'HTTP/2 200\r\nx-oauth-scopes: repo, workflow\r\n\r\n{}';
    if (args[0] === 'repo') {
      if (opts.discoveryFails) throw new Error('not in a repo');
      return { nameWithOwner: 'owner/repo' };
    }
    if (args[0] === 'workflow') return undefined;
    if (args.includes('--method')) { writes.push(`${args[3]} ${path}`); return { sha: 'b'.repeat(40), body }; }
    if (path === 'repos/owner/repo') return { full_name: 'owner/repo', default_branch: 'main', permissions: { push: true } };
    if (path.includes('/contents/')) {
      if (opts.existing) return { encoding: 'base64', content: Buffer.from(opts.existing).toString('base64') };
      throw new Error('404');
    }
    if (path.includes('/git/ref/')) {
      if (opts.empty) throw new Error('404');
      return { ref: 'refs/heads/main' };
    }
    throw new Error(`Unexpected ${path}`);
  });
  const operations = {
    prepareGithubWorkflow: vi.fn(async () => { if (opts.releaseFails) throw new Error('release unavailable'); return workflow; }),
    listConnections: vi.fn(async () => opts.connections ?? (opts.connection ? [opts.connection] : [])),
    listPlans: vi.fn(async () => [{ id, name: 'Selected plan' }]),
    getConnection: vi.fn(async () => opts.connection ?? selected),
    createConnection: vi.fn(async () => {}), startPairing: vi.fn(async () => ({ expiresAt: new Date(Date.now() + 500).toISOString() })),
    listGrants: vi.fn(async () => []), createGrant: vi.fn(async () => {}), activateGrant: vi.fn(async () => {}),
  } as unknown as AutomationSetupOperations;
  const context = { organization: { id }, core: { getAccessToken: async () => 'token',
    getPlan: async () => ({ assets: [{ id: 'one', code: 'account', fieldNames: ['password'] }] }) } } as any;
  const configuration = { apiUrl: 'https://business.example/', environment: 'TEST' } as any;
  const terminal = { write: (s: string) => output.push(s), writeError: (s: string) => errors.push(s) } as any;
  return { run, operations, context, configuration, terminal, output, errors, writes };
}
const create = (f: ReturnType<typeof fixture>, args: string[] = []) => githubAutomationCreate(f.context, f.configuration, f.terminal, args, { run: f.run, operations: f.operations });
const setup = (f: ReturnType<typeof fixture>, args: string[] = setupArgs) => githubAutomationSetup(f.context, f.configuration, f.terminal, args, { run: f.run, operations: f.operations, wait: async () => {} });
function noGrants(f: ReturnType<typeof fixture>) {
  expect(f.operations.listGrants).not.toHaveBeenCalled();
  expect(f.operations.createGrant).not.toHaveBeenCalled();
  expect(f.operations.activateGrant).not.toHaveBeenCalled();
}

describe('GitHub connection creation', () => {
  it('requires workflow scope for a classic OAuth token before creating metadata', async () => {
    const f = fixture({ scopes: 'HTTP/2 200\r\nx-oauth-scopes: gist, repo, read:org\r\n\r\n{}' });
    expect(await create(f)).toBe(1);
    expect(f.errors.join()).toContain('requires the workflow scope to create or update the Inheriti workflow');
    expect(f.errors.join()).toContain('gh auth refresh -h github.com -s workflow');
    expect(f.errors.join()).toContain('approve the request in your browser, then retry the same setup command');
    expect(f.operations.createConnection).not.toHaveBeenCalled();
    expect(f.writes).toEqual([]);
  });
  it('allows a fine-grained token when the classic scopes header is absent', async () => {
    const f = fixture({ scopes: 'HTTP/2 200\r\ncontent-type: application/json\r\n\r\n{}' });
    expect(await create(f)).toBe(0);
  });
  it.each([{ ghMissing: true, message: 'gh_cli_required' }, { authFails: true, message: 'gh_authentication_required' }])
  ('fails before mutation when GitHub CLI preflight fails', async ({ ghMissing, authFails, message }) => {
    const f = fixture({ ghMissing, authFails });
    expect(await create(f)).toBe(1);
    expect(f.errors.join()).toContain(message);
    expect(f.operations.createConnection).not.toHaveBeenCalled();
    expect(f.writes).toEqual([]);
  });
  it('creates metadata from the current repository without a release, repo write, pairing, or grant', async () => {
    const f = fixture({ releaseFails: true });
    expect(await create(f)).toBe(0);
    expect(f.operations.createConnection).toHaveBeenCalledWith(expect.objectContaining({ trust: {
      method: 'GITHUB_ACTIONS_OIDC', repositoryName: 'owner/repo', environment: 'inheriti',
      workflow: 'owner/repo/.github/workflows/inheriti.yml@refs/heads/main',
    } }));
    expect(f.operations.prepareGithubWorkflow).not.toHaveBeenCalled();
    expect(f.operations.startPairing).not.toHaveBeenCalled();
    expect(f.writes).toEqual([]);
    noGrants(f);
  });
  it('rejects an invalid managing team before calling GitHub or Business', async () => {
    const f = fixture();
    expect(await create(f, ['--managing-team', 'invalid'])).toBe(1);
    expect(f.errors.join()).toContain('--managing-team must be a team UUID');
    expect(f.run).not.toHaveBeenCalled();
    expect(f.operations.listConnections).not.toHaveBeenCalled();
    expect(f.operations.createConnection).not.toHaveBeenCalled();
  });

  it('creates stable team-specific IDs and only reuses a match assigned to the selected team', async () => {
    const args = ['--environment', 'production', '--workflow', 'protected.yml'];
    const other = { ...selected, managingTeamId: otherTeam };
    const f = fixture({ connections: [other, { ...selected, managingTeamId: null }] });
    expect(await create(f, [...args, '--managing-team', team])).toBe(0);
    const created = vi.mocked(f.operations.createConnection).mock.calls[0]?.[0];
    expect(created).toEqual(expect.objectContaining({ managingTeamId: team }));

    const sameTeam = { ...selected, id: created!.id, managingTeamId: team };
    const retry = fixture({ connections: [other, sameTeam] });
    expect(await create(retry, [...args, '--managing-team', team.toUpperCase()])).toBe(0);
    expect(retry.output.join()).toContain(`Reused GitHub connection ${sameTeam.id}`);
    expect(retry.operations.createConnection).not.toHaveBeenCalled();

    const fresh = fixture();
    expect(await create(fresh, [...args, '--managing-team', team])).toBe(0);
    expect(vi.mocked(fresh.operations.createConnection).mock.calls[0]?.[0].id).toBe(created?.id);
    const alternate = fixture();
    expect(await create(alternate, [...args, '--managing-team', otherTeam])).toBe(0);
    expect(vi.mocked(alternate.operations.createConnection).mock.calls[0]?.[0].id).not.toBe(created?.id);
    const legacy = fixture();
    expect(await create(legacy, args)).toBe(0);
    expect(vi.mocked(legacy.operations.createConnection).mock.calls[0]?.[0]).not.toHaveProperty('managingTeamId');
    expect(vi.mocked(legacy.operations.createConnection).mock.calls[0]?.[0].id).not.toBe(created?.id);
  });

  it.each([team, otherTeam, null])('checks assignment %s when recovering a lost create response', async managingTeamId => {
    const f = fixture();
    vi.mocked(f.operations.createConnection).mockRejectedValue(new Error('create response lost'));
    vi.mocked(f.operations.getConnection).mockImplementation(async createdId => ({ ...selected, id: createdId, managingTeamId }));
    const args = ['--environment', 'production', '--workflow', 'protected.yml', '--managing-team', team];
    expect(await create(f, args)).toBe(managingTeamId === team ? 0 : 1);
    expect(f.errors).toEqual(managingTeamId === team ? [] : ['create response lost']);
  });

  it('reuses one exact pending connection', async () => {
    const f = fixture({ connection: { ...selected, status: 'PENDING_VERIFICATION' } });
    expect(await create(f, ['--environment', 'production', '--workflow', 'protected.yml'])).toBe(0);
    expect(f.output.join('\n')).toContain(`Reused GitHub connection ${id}`);
    expect(f.operations.createConnection).not.toHaveBeenCalled();
    noGrants(f);
  });
  it('creates a fresh stable connection after an exact disabled match and reuses it on retry', async () => {
    const f = fixture({ connection: { ...selected, status: 'DISABLED' } });
    expect(await create(f, ['--environment', 'production', '--workflow', 'protected.yml'])).toBe(0);
    const freshId = vi.mocked(f.operations.createConnection).mock.calls[0]?.[0].id;
    expect(freshId).toBeTruthy();
    expect(freshId).not.toBe(id);
    const retry = fixture({ connections: [{ ...selected, status: 'DISABLED' }, { ...selected, id: freshId!, status: 'PENDING_VERIFICATION' }] });
    expect(await create(retry, ['--environment', 'production', '--workflow', 'protected.yml'])).toBe(0);
    expect(retry.operations.createConnection).not.toHaveBeenCalled();
    expect(retry.output.join()).toContain(`Reused GitHub connection ${freshId}`);
    noGrants(f);
  });
  it('reuses a stable ID and accepts only an exact persisted row after a lost create response', async () => {
    const first = fixture();
    let persisted: any;
    vi.mocked(first.operations.createConnection).mockImplementation(async input => {
      persisted = { ...input, status: 'PENDING_VERIFICATION' };
      throw new Error('response lost');
    });
    vi.mocked(first.operations.getConnection).mockImplementation(async () => persisted);
    expect(await create(first)).toBe(0);
    const createdId = vi.mocked(first.operations.createConnection).mock.calls[0]?.[0].id;
    expect(createdId).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u);
    const retry = fixture();
    expect(await create(retry)).toBe(0);
    expect(vi.mocked(retry.operations.createConnection).mock.calls[0]?.[0].id).toBe(createdId);
    noGrants(first); noGrants(retry);
  });
  it('reports a failed create when no matching row was persisted', async () => {
    const f = fixture();
    vi.mocked(f.operations.createConnection).mockRejectedValue(new Error('create failed'));
    vi.mocked(f.operations.getConnection).mockRejectedValue(new Error('missing'));
    expect(await create(f)).toBe(1);
    expect(f.errors.join()).toContain('create failed');
    noGrants(f);
  });
});

describe('GitHub workflow setup', () => {
  it('requires workflow scope before applying a workflow for a classic OAuth token', async () => {
    const f = fixture({ scopes: 'HTTP/2 200\r\nx-oauth-scopes: repo, gist\r\n\r\n{}' });
    expect(await setup(f, [...setupArgs, '--apply'])).toBe(1);
    expect(f.errors.join()).toContain('requires the workflow scope to create or update the Inheriti workflow');
    expect(f.errors.join()).toContain('gh auth refresh -h github.com -s workflow');
    expect(f.writes).toEqual([]);
  });
  it('prompts only for missing safe inputs and defaults to preview', async () => {
    const f = fixture({ connection: selected });
    f.terminal.interactive = true;
    const choices = [id, 'account.password', id, 'no'];
    const select = vi.fn(async (_title: string) => choices.shift());
    expect(await githubAutomationSetup(f.context, f.configuration, f.terminal, [], { run: f.run, operations: f.operations, select, text: async () => '' })).toBe(0);
    expect(select.mock.calls.map(call => call[0])).toEqual(['Which protected plan?', 'Which plan field?', 'Which GitHub connection?', 'Inheriti®  ·  GitHub Actions\nHow do you want to apply this workflow?']);
    expect(f.writes).toEqual([]);
  });
  it('does not prompt again for supplied inputs', async () => {
    const f = fixture();
    f.terminal.interactive = true;
    const select = vi.fn(async (_title: string) => 'no');
    expect(await githubAutomationSetup(f.context, f.configuration, f.terminal, setupArgs, { run: f.run, operations: f.operations, select })).toBe(0);
    expect(select).toHaveBeenCalledOnce();
    expect(select.mock.calls[0]?.[0]).toBe('Inheriti®  ·  GitHub Actions\nHow do you want to apply this workflow?');
  });
  it.each([{ ghMissing: true, message: 'gh_cli_required' }, { authFails: true, message: 'gh_authentication_required' }])
  ('fails before mutation when GitHub CLI preflight fails', async ({ ghMissing, authFails, message }) => {
    const f = fixture({ ghMissing, authFails });
    expect(await setup(f, [...setupArgs, '--apply'])).toBe(1);
    expect(f.errors.join()).toContain(message);
    expect(f.operations.startPairing).not.toHaveBeenCalled();
    expect(f.writes).toEqual([]);
  });
  it('requires a selected connection', async () => {
    const f = fixture();
    expect(await setup(f, ['--plan', id, '--map', 'INHERITI_SECRET=account.password', '--apply'])).toBe(1);
    expect(f.run).not.toHaveBeenCalled();
    expect(f.operations.createConnection).not.toHaveBeenCalled();
    noGrants(f);
  });
  it('derives environment and filename from the selected connection and previews without mutation', async () => {
    const f = fixture();
    expect(await setup(f)).toBe(0);
    expect(f.output.join('\n')).toContain('protected.yml@main; environment production');
    expect(f.writes).toEqual([]);
    expect(f.operations.createConnection).not.toHaveBeenCalled();
    noGrants(f);
  });
  it('does not create connection or grant on apply of a verified connection', async () => {
    const f = fixture();
    expect(await setup(f, [...setupArgs, '--apply'])).toBe(0);
    expect(f.writes).toEqual(['PUT repos/owner/repo/contents/.github/workflows/protected.yml']);
    expect(f.operations.prepareGithubWorkflow).toHaveBeenCalledWith(id, { planId: id, values: [{ selector: 'account.password', envName: 'INHERITI_SECRET' }], includePairing: true }, trust);
    const upload = f.run.mock.calls.find(([args]) => args.includes('PUT'))?.[1];
    expect(upload).toMatchObject({ content: Buffer.from(workflow).toString('base64') });
    expect(f.operations.createConnection).not.toHaveBeenCalled();
    expect(f.operations.startPairing).not.toHaveBeenCalled();
    noGrants(f);
  });
  it('initializes an empty repo using the contents API', async () => {
    const f = fixture({ empty: true });
    expect(await setup(f, [...setupArgs, '--apply'])).toBe(0);
    expect(f.writes).toEqual(['PUT repos/owner/repo/contents/.github/workflows/protected.yml']);
    noGrants(f);
  });
  it('reuses an existing workflow when it matches the Business artifact exactly', async () => {
    const f = fixture({ existing: workflow });
    expect(await setup(f, [...setupArgs, '--apply'])).toBe(0);
    expect(f.writes).toEqual([]);
    expect(f.operations.startPairing).not.toHaveBeenCalled();
  });
  it('explains why the local environment cannot prepare a GitHub workflow', async () => {
    const f = fixture();
    f.configuration.deployment = 'local';
    vi.mocked(f.operations.prepareGithubWorkflow).mockRejectedValueOnce(new Error('automation_verified_release_unavailable'));
    expect(await setup(f, [...setupArgs, '--apply'])).toBe(1);
    expect(f.errors.join()).toContain('Local setup cannot generate the workflow');
    expect(f.writes).toEqual([]);
    expect(f.operations.startPairing).not.toHaveBeenCalled();
    noGrants(f);
  });
  it('fails closed when release is unavailable or a workflow differs', async () => {
    const missing = fixture({ releaseFails: true });
    expect(await setup(missing, [...setupArgs, '--apply'])).toBe(1);
    expect(missing.writes).toEqual([]);
    const conflict = fixture({ existing: 'other' });
    expect(await setup(conflict, [...setupArgs, '--apply'])).toBe(1);
    expect(conflict.errors.join()).toContain('refusing to overwrite');
    expect(conflict.writes).toEqual([]);
    noGrants(missing); noGrants(conflict);
  });
  it('pairs pending identity once before reporting ready', async () => {
    const f = fixture({ connection: { ...selected, status: 'PENDING_VERIFICATION' } });
    vi.mocked(f.operations.getConnection).mockResolvedValueOnce({ ...selected, status: 'PENDING_VERIFICATION' }).mockResolvedValue(selected);
    expect(await setup(f, [...setupArgs, '--apply'])).toBe(0);
    expect(pairGithubWorkflow).toHaveBeenCalledWith(expect.objectContaining({ connectionId: id, repository: 'owner/repo', workflowPath: '.github/workflows/protected.yml', ref: 'main', retry: false }));
    noGrants(f);
  });
  it('prints each progress phase once and explains how to resume pending pairing', async () => {
    const f = fixture({ connection: { ...selected, status: 'PENDING_VERIFICATION' } });
    pairGithubWorkflow.mockImplementationOnce(async input => {
      input.onProgress?.('verifying'); input.onProgress?.('running'); input.onProgress?.('verifying');
      throw new Error('github_pairing_pending');
    });
    expect(await setup(f, [...setupArgs, '--apply'])).toBe(1);
    expect(f.output.filter(line => line === 'Verifying connection identity…')).toHaveLength(1);
    expect(f.output.filter(line => line === 'GitHub Actions · Verifying identity…')).toHaveLength(1);
    expect(f.output.join('\n')).not.toContain('Connection verified.');
    expect(f.errors.join('\n')).toContain('Rerun the same setup command to resume');
  });
  it.each(['success', 'pending'])('closes live progress after %s without leaving a timer', async outcome => {
    vi.useFakeTimers();
    const f = fixture();
    const region = { update: vi.fn(), close: vi.fn() };
    f.terminal.interactive = true;
    f.terminal.stdoutIsTTY = true;
    f.terminal.createLiveRegion = () => region;
    pairGithubWorkflow.mockImplementationOnce(async input => {
      input.onProgress?.('running');
      if (outcome === 'pending') throw new Error('github_pairing_pending');
      input.onProgress?.('verified');
      return { status: 'VERIFIED' as const, pairingId: 'pairing' };
    });
    try {
      expect(await setup(f, [...setupArgs, '--apply'])).toBe(outcome === 'success' ? 0 : 1);
      expect(region.update).toHaveBeenCalled();
      expect(region.close).toHaveBeenCalledOnce();
      expect(vi.getTimerCount()).toBe(0);
      expect(f.output).not.toContain('GitHub Actions · Verifying identity…');
    } finally { vi.useRealTimers(); }
  });
  it('forwards explicit retry without changing grants', async () => {
    const f = fixture({ connection: { ...selected, status: 'PENDING_VERIFICATION' } });
    pairGithubWorkflow.mockClear();
    expect(await setup(f, [...setupArgs, '--apply', '--retry'])).toBe(0);
    expect(pairGithubWorkflow).toHaveBeenCalledWith(expect.objectContaining({ retry: true }));
    noGrants(f);
  });
  it('stops when current project is not the selected connection repository', async () => {
    const f = fixture({ discoveryFails: true });
    expect(await setup(f, [...setupArgs, '--apply'])).toBe(1);
    expect(f.operations.startPairing).not.toHaveBeenCalled();
    expect(f.writes).toEqual([]);
    noGrants(f);
  });
});

describe('interactive GitHub repository selection', () => {
  const signal = new AbortController().signal;
  it('uses the clone and refuses a mismatched linked repository', async () => {
    const f = fixture();
    const select = vi.fn();
    expect(await chooseGithubRepository(undefined, signal, f.run, select)).toBe('owner/repo');
    await expect(chooseGithubRepository('other/repo', signal, f.run, select)).rejects.toThrow('different repository');
    expect(select).not.toHaveBeenCalled();
  });
  it('only offers active writable repositories and supports cancellation', async () => {
    const run = vi.fn(async (args: string[]) => {
      if (args[0] === 'repo') throw new Error('outside a clone');
      return [{ full_name: 'owner/repo', permissions: { push: true } },
        { full_name: 'owner/old', archived: true, permissions: { push: true } },
        { full_name: 'owner/read', permissions: { push: false } }];
    });
    const select = vi.fn().mockResolvedValueOnce('owner/repo');
    expect(await chooseGithubRepository(undefined, signal, run, select)).toBe('owner/repo');
    expect(select).toHaveBeenCalledWith(expect.any(String), [{ value: 'owner/repo', label: 'owner/repo' }], signal);
    expect(await chooseGithubRepository(undefined, signal, run, select)).toBeUndefined();
  });
  it('confirms only the linked repository without listing alternatives', async () => {
    const f = fixture({ discoveryFails: true });
    const select = vi.fn(async (_, choices) => choices[0].value);
    expect(await chooseGithubRepository('owner/repo', signal, f.run, select)).toBe('owner/repo');
    expect(select.mock.calls[0]![1][0].label).toContain('(Recommended)');
    expect(f.run).toHaveBeenCalledTimes(1);
  });
  it('previews outside a clone only for the chosen repository', async () => {
    const f = fixture({ discoveryFails: true });
    f.terminal.interactive = true;
    const preview = vi.fn();
    const check = (selectedRepository: string) => githubAutomationSetup(f.context, f.configuration, f.terminal, setupArgs,
      { operations: f.operations, run: f.run, selectedRepository, select: async () => 'no', onPreview: preview });
    expect(await check('other/repo')).toBe(1);
    expect(await check('owner/repo')).toBe(0);
    expect(preview).toHaveBeenCalledOnce();
    expect(f.writes).toEqual([]);
  });
});

describe('interactive GitHub workflow permission', () => {
  const signal = new AbortController().signal;
  it('only refreshes after consent, then checks the effective permission', async () => {
    let scopes = 'repo';
    const run = vi.fn(async () => 'X-OAuth-Scopes: ' + scopes);
    const refresh = vi.fn(async () => { scopes = 'repo, workflow'; });
    expect(await preflightGithub(run, signal, async () => 'cancel', refresh)).toBe(false);
    expect(refresh).not.toHaveBeenCalled();
    expect(await preflightGithub(run, signal, async () => 'authorize', refresh)).toBe(true);
    const select = vi.fn();
    expect(await preflightGithub(run, signal, select, refresh)).toBe(true);
    expect(select).not.toHaveBeenCalled();
    expect(refresh).toHaveBeenCalledOnce();
  });

  it('stops if GitHub does not confirm the new permission', async () => {
    const f = fixture({ scopes: 'X-OAuth-Scopes: repo' });
    await expect(preflightGithub(f.run, signal, async () => 'authorize', async () => {})).rejects.toThrow('did not confirm');
  });
});

it('shows the workflow decision without standalone instructions during guided setup', async () => {
  const f = fixture();
  f.terminal.interactive = true;
  const select = vi.fn().mockResolvedValueOnce('direct').mockResolvedValueOnce('confirm');
  const onDeliveryCheck = vi.fn();
  const deps = { run: f.run, operations: f.operations, guided: true, select, onDeliveryCheck };
  expect(await githubAutomationCreate(f.context, f.configuration, f.terminal, ['--workflow', 'protected.yml', '--environment', 'production'], deps)).toBe(0);
  expect(await githubAutomationSetup(f.context, f.configuration, f.terminal, setupArgs, deps)).toBe(0);
  expect(onDeliveryCheck).toHaveBeenCalledWith(expect.any(Function));
  const text = f.output.join('\n');
  expect(text).toContain('Review workflow');
  expect(text).toContain('Variables');
  expect(text).not.toContain('Changes to .github/workflows/');
  expect(text).toContain('https://github.com/owner/repo/actions/workflows/protected.yml');
  expect(text).not.toContain(id);
  expect(text).not.toContain('--connection');
  expect(text).not.toContain('separate grant');
  expect(select).toHaveBeenCalledWith(expect.any(String), expect.arrayContaining([
    expect.objectContaining({ value: 'cancel' }), expect.objectContaining({ value: 'direct' }),
  ]), undefined, expect.stringContaining(id));
  noGrants(f);
});

it('can register a new dedicated target from normal setup and stop before writing or pairing', async () => {
  const f = fixture({ connections: [] });
  const { run, operations, context, configuration, terminal } = f;
  terminal.interactive = true;
  const select = vi.fn().mockResolvedValueOnce('new').mockResolvedValueOnce('new')
    .mockResolvedValueOnce('register').mockResolvedValueOnce('cancel');
  const baseline = pairGithubWorkflow.mock.calls.length;
  vi.mocked(operations.getConnection).mockImplementation(async connectionId => ({
    ...selected, id: connectionId, status: 'PENDING_VERIFICATION',
    trust: { ...trust, environment: 'inheriti', workflow: 'owner/repo/.github/workflows/inheriti.yml@refs/heads/main' },
  }));
  const github = vi.fn(async (args: string[], body?: unknown) =>
    args[1] === 'repos/owner/repo/contents/.github/workflows' ? [] : run(args, body));
  expect(await githubAutomationSetup(context, configuration, terminal, setupArgs.slice(2),
    { run: github, operations, select })).toBe(0);
  expect(operations.createConnection).toHaveBeenCalledOnce();
  expect(f.writes).toEqual([]);
  expect(pairGithubWorkflow.mock.calls.length).toBe(baseline);
  noGrants(f);
});

it.each([false, true])('recommends one publishing path and never publishes on Escape (empty=%s)', async empty => {
  const f = fixture({ empty });
  f.terminal.interactive = true;
  const action = empty ? 'direct' : 'pr';
  const select = vi.fn().mockResolvedValueOnce(action).mockResolvedValueOnce(undefined);
  const baseline = pairGithubWorkflow.mock.calls.length;
  expect(await githubAutomationSetup(f.context, f.configuration, f.terminal, setupArgs,
    { run: f.run, operations: f.operations, select })).toBe(0);
  const options = select.mock.calls[0]![1] as { value: string; label: string }[];
  expect(options.map(o => o.value)).toEqual([...(empty ? [] : ['pr']), 'direct', 'local', 'diff', 'manual', 'agent', 'cancel']);
  expect(options.filter(o => o.label.includes('(Recommended)'))).toEqual([options[0]]);
  expect(select.mock.calls[1]![1][0].value).toBe('back');
  expect(f.writes).toEqual([]);
  expect(pairGithubWorkflow.mock.calls.length).toBe(baseline);
  noGrants(f);
});

it('returns from direct commit confirmation to the menu before writing', async () => {
  const f = fixture();
  f.terminal.interactive = true;
  const select = vi.fn().mockResolvedValueOnce('direct').mockResolvedValueOnce('back').mockResolvedValueOnce('cancel');
  expect(await githubAutomationSetup(f.context, f.configuration, f.terminal, setupArgs,
    { run: f.run, operations: f.operations, select })).toBe(0);
  expect(select.mock.calls[2]).toEqual(select.mock.calls[0]);
  expect(f.writes).toEqual([]);
  noGrants(f);
});

it('returns to review when the highlighted options are accepted without explicit publishing consent', async () => {
  const f = fixture({});
  f.terminal.interactive = true;
  const defaults: string[] = [];
  const select = vi.fn(async (_title: string, choices: readonly { value: string }[]) => {
    if (defaults.length === 2) return undefined;
    defaults.push(choices[0]!.value);
    return choices[0]!.value;
  });
  const baseline = pairGithubWorkflow.mock.calls.length;
  await githubAutomationSetup(f.context, f.configuration, f.terminal, setupArgs, { run: f.run, operations: f.operations, select });
  expect(defaults).toEqual(['pr', 'back']);
  expect(select).toHaveBeenCalledTimes(3);
  expect(f.writes).toEqual([]);
  expect(pairGithubWorkflow.mock.calls.length).toBe(baseline);
  noGrants(f);
});

it('recommends continuing when the existing workflow is unchanged', async () => {
  const f = fixture({ existing: workflow });
  f.terminal.interactive = true;
  const select = vi.fn().mockResolvedValueOnce('no');
  await githubAutomationSetup(f.context, f.configuration, f.terminal, setupArgs, { run: f.run, operations: f.operations, select });
  expect(select.mock.calls[0]![1][0]).toMatchObject({ value: 'yes', label: 'Continue (Recommended)' });
  expect(f.writes).toEqual([]);
});
