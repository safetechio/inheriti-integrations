import { mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import type { ApprovedAutomationSetup, AutomationSetupOperations } from '@safetech/inheriti-elements-core/node-base';

const commands = vi.hoisted(() => ({
  promptSelect: vi.fn<() => Promise<string | undefined>>(),
  promptText: vi.fn<() => Promise<string | undefined>>(),
  pairAutomationIdentity: vi.fn(async () => {}),
  chooseGithubRepository: vi.fn<() => Promise<string | undefined>>(),
  preflightGithub: vi.fn(async () => true),
  githubAutomationCreate: vi.fn(async (..._args: unknown[]) => 0),
  githubAutomationSetup: vi.fn(async (..._args: unknown[]) => 0),
  automationManage: vi.fn(async (..._args: unknown[]) => 0),
  automationSetup: vi.fn(async (..._args: unknown[]) => 0),
  pairAwsAutomationService: vi.fn(async (..._args: unknown[]) => 0),
  pairEc2AutomationInstance: vi.fn(async (..._args: unknown[]) => 0),
  pairGoogleAutomationWorkload: vi.fn(async (..._args: unknown[]) => 0),
}));
vi.mock('../src/render/select.js', () => ({ promptSelect: commands.promptSelect, promptText: commands.promptText }));
vi.mock('../src/automation-secrets.js', () => ({ pairAutomationIdentity: commands.pairAutomationIdentity }));
vi.mock('../src/commands/github-automation-setup.js', () => ({
  chooseGithubRepository: commands.chooseGithubRepository,
  preflightGithub: commands.preflightGithub,
  githubAutomationCreate: commands.githubAutomationCreate, githubAutomationSetup: commands.githubAutomationSetup,
}));
vi.mock('../src/commands/automations.js', () => ({ automationManage: commands.automationManage }));
vi.mock('../src/commands/automation-setup.js', () => ({ automationSetup: commands.automationSetup }));
vi.mock('../src/commands/automation-pair-aws.js', () => ({ pairAwsAutomationService: commands.pairAwsAutomationService }));
vi.mock('../src/commands/automation-pair-ec2.js', () => ({ pairEc2AutomationInstance: commands.pairEc2AutomationInstance }));
vi.mock('../src/commands/automation-pair-google.js', () => ({ pairGoogleAutomationWorkload: commands.pairGoogleAutomationWorkload }));

const { automationFinishSetup } = await import('../src/commands/automation-finish-setup.js');

const setupId = '3a37e640-7588-433c-b922-6d0476f5caa0';
const planId = '02f2f0ad-0c54-4f71-a0f3-e5d85f68bf70';
const grantId = '021f006b-1285-4ec5-8d33-6d69de24c8de';
const stripeId = '5d1c5d0e-7d4e-4b8e-9a5e-0c2b8f5e1a11';
const settlementJob: ApprovedAutomationSetup = {
  setupId, status: 'AWAITING_DEPLOYMENT', planId, connectionId: setupId, grantId,
  provider: 'GOOGLE_CLOUD', destination: 'google-cloud-run-job', responsibleMemberType: 'SERVICE', responsibleMemberId: 'agent-1',
  serviceName: 'settlement-worker', credentialLabel: 'Settlement credentials',
  fields: [{ asset: stripeId, envName: 'STRIPE_SECRET_KEY' }, { asset: 'ledger' }],
  workload: { region: 'europe-west1', job: 'settlement-worker' },
};
const assets = [
  { id: stripeId, code: 'stripe', fieldNames: ['secretKey'] },
  { id: 'ledger-id', code: 'ledger', fieldNames: ['username', 'password'] },
  { id: 'unused', code: 'unused', fieldNames: ['token'] },
];

function fixture(approved: ApprovedAutomationSetup, state: { connectionStatus?: string; grantStatus?: string; interactive?: boolean } = {}) {
  Object.values(commands).forEach(command => command.mockClear());
  const output: string[] = [];
  const errors: string[] = [];
  const operations = {
    getApprovedSetup: vi.fn(async () => approved),
    listMembers: async () => [{ id: 'agent-1', firstName: 'Payments agent' }],
    listConnections: vi.fn(async () => state.connectionStatus ? [{ id: setupId, provider: approved.provider, environment: 'TEST', status: state.connectionStatus }] : []),
    startPairing: vi.fn(async () => ({})),
    listGrants: vi.fn(async () => state.grantStatus ? [{ id: grantId, connectionId: approved.connectionId, responsibleMemberId: approved.responsibleMemberId, status: state.grantStatus }] : []),
  } as unknown as AutomationSetupOperations;
  const context = { organization: { id: 'abcd-org', name: 'Acme' }, core: { getAccessToken: async () => 'token', getPlan: async () => ({ assets, name: 'Payments' }) } };
  const terminal = { interactive: !!state.interactive, write: (line: string) => output.push(line), writeError: (line: string) => errors.push(line) };
  const run = (argv: string[]) => automationFinishSetup(context as never, { environment: 'TEST', apiUrl: 'https://api.example' } as never,
    terminal as never, argv, new AbortController().signal, { operations });
  return { run, output, errors };
}

describe('automations finish-setup', () => {
  it.each([
    ['aws-ecs', 'AWS', { region: 'eu-west-1', cluster: 'payments', service: 'api' }, commands.pairAwsAutomationService],
    ['google-cloud-run-service', 'GOOGLE_CLOUD', { project: 'acme', region: 'europe-west1', service: 'api' }, commands.pairGoogleAutomationWorkload],
  ] as const)('uses the approved target for %s', async (destination, provider, workload, pair) => {
    const { run } = fixture({ ...settlementJob, destination, provider, workload }, { interactive: true });
    commands.promptSelect.mockResolvedValueOnce('preview').mockResolvedValueOnce('yes');
    expect(await run(['--setup', setupId])).toBe(0);
    expect(commands.preflightGithub).not.toHaveBeenCalled();
    expect(commands.chooseGithubRepository).not.toHaveBeenCalled();
    expect(pair).toHaveBeenCalledOnce();
    expect(commands.automationSetup).toHaveBeenCalledOnce();
    for (const value of Object.values(workload)) expect(pair.mock.calls[0]?.[3]).toContain(value);
  });

  it('requires EC2 service details before changing access and forwards the complete command', async () => {
    const { run, output } = fixture({ ...settlementJob, destination: 'aws-ec2', provider: 'AWS',
      workload: { region: 'eu-west-1', instance: 'i-12345678' } });
    expect(await run(['--setup', setupId])).toBe(1);
    expect(await run(['--setup', setupId, '--run-as-user', 'root', '--', '/bin/app'])).toBe(1);
    expect(commands.automationManage).not.toHaveBeenCalled();
    const args = ['--run-as-user', 'payments', '--', '/usr/bin/node', '/srv/app.js'];
    expect(await run(['--setup', setupId, ...args])).toBe(0);
    expect(commands.pairEc2AutomationInstance).toHaveBeenCalledOnce();
    expect((commands.automationSetup.mock.calls[0]?.[3] as string[]).slice(-11)).toEqual([
      '--region', 'eu-west-1', '--instance', 'i-12345678', '--service-name', 'settlement-worker', ...args]);
    expect(output.join(' ')).toContain('Preview only');
  });

  it('requires explicit runner selection, pairs the reserved identity and protects the key', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'inheriti-test-runner-'));
    vi.stubEnv('INHERITI_ELEMENTS_STATE_DIR', directory);
    vi.stubEnv('INHERITI_AUTOMATION_PRIVATE_KEY_FILE', undefined);
    try {
      const { run, output } = fixture({ ...settlementJob, destination: 'portable-runner', provider: 'PORTABLE', workload: {} });
      expect(await run(['--setup', setupId])).toBe(1);
      expect(commands.automationManage).not.toHaveBeenCalled();
      expect(await run(['--setup', setupId, '--on-runner'])).toBe(0);
      const path = join(directory, 'runners', setupId + '.pem');
      expect((await stat(path)).mode & 0o777).toBe(0o600);
      expect(commands.pairAutomationIdentity).toHaveBeenCalledWith('https://api.example', expect.objectContaining({
        INHERITI_AUTOMATION_CONNECTION_ID: setupId, INHERITI_AUTOMATION_PRIVATE_KEY_FILE: path,
      }));
      expect(output.join(' ')).not.toContain('PRIVATE KEY');
      expect(commands.automationSetup.mock.calls[0]?.[4]).toBe(path);
    } finally {
      vi.unstubAllEnvs();
      await rm(directory, { recursive: true, force: true });
    }
  });

  it('stops before granting access if one approved field disappeared', async () => {
    const { run, errors } = fixture({ ...settlementJob, fields: [{ asset: 'ledger' }, { asset: 'stripe', field: 'deleted' }] });
    expect(await run(['--setup', setupId, '--project', 'acme'])).toBe(1);
    expect(errors.join(' ')).toContain('no longer in the plan');
    expect(commands.automationManage).not.toHaveBeenCalled();
  });

  it('does not overwrite an approved target with a command-line override', async () => {
    const { run, errors } = fixture(settlementJob);
    expect(await run(['--setup', setupId, '--project', 'acme', '--region', 'us-east1'])).toBe(1);
    expect(errors.join(' ')).toContain('differs from the approved setup');
    expect(commands.automationManage).not.toHaveBeenCalled();
  });

  it('asks for a workload detail nobody provided instead of guessing it', async () => {
    const { run, errors } = fixture(settlementJob);

    expect(await run(['--setup', setupId])).toBe(1);
    expect(errors.join('\n')).toContain('Google Cloud project is missing. Pass --project VALUE.');
    expect(commands.automationManage).not.toHaveBeenCalled();
  });

  it('connects the workload, gives it plan access and maps every approved value', async () => {
    const { run } = fixture(settlementJob);

    expect(await run(['--setup', setupId, '--project', 'acme-payments', '--expect-revision', '7'])).toBe(0);

    const workload = ['--project', 'acme-payments', '--region', 'europe-west1', '--job', 'settlement-worker'];
    expect(commands.automationManage.mock.calls.map(call => call[4])).toEqual([
      ['create', '--id', setupId, '--name', 'settlement-worker', '--provider', 'GOOGLE_CLOUD', '--deployment-environment', 'TEST', '--audience-base', 'https://api.example/v1/automation-connections', ...workload],
      ['grant', 'create', '--plan', planId, '--id', grantId, '--connection', setupId, '--member', 'agent-1'],
      ['grant', 'activate', '--plan', planId, '--grant', grantId],
    ]);
    expect(commands.pairGoogleAutomationWorkload.mock.calls[0]?.[3]).toEqual(['--connection', setupId, ...workload, '--expect-revision', '7']);
    expect(commands.automationSetup.mock.calls[0]?.[3]).toEqual(['--plan', planId, '--connection', setupId,
      '--map', 'STRIPE_SECRET_KEY=stripe.secretKey', '--map', 'LEDGER_USERNAME=ledger.username', '--map', 'LEDGER_PASSWORD=ledger.password', ...workload]);
  });

  it('skips the steps that already finished on a rerun', async () => {
    const { run } = fixture(settlementJob, { connectionStatus: 'VERIFIED', grantStatus: 'ACTIVE' });

    expect(await run(['--setup', setupId, '--project', 'acme-payments'])).toBe(0);
    expect(commands.automationManage).not.toHaveBeenCalled();
    expect(commands.pairGoogleAutomationWorkload).not.toHaveBeenCalled();
    expect(commands.automationSetup).toHaveBeenCalledOnce();
  });

  it.each(['acme/payments', undefined])('uses the same interactive GitHub choice throughout setup (%s)', async choice => {
    const { run } = fixture({ ...settlementJob, provider: 'GITHUB', destination: 'github-actions', workload: {} }, { interactive: true });
    commands.promptSelect.mockResolvedValueOnce('yes');
    commands.chooseGithubRepository.mockResolvedValueOnce(choice);
    expect(await run(['--setup', setupId])).toBe(0);
    expect(commands.chooseGithubRepository).toHaveBeenCalledOnce();
    if (!choice) {
      expect(commands.githubAutomationCreate).not.toHaveBeenCalled();
      expect(commands.githubAutomationSetup).not.toHaveBeenCalled();
      return;
    }
    expect(commands.githubAutomationCreate.mock.calls[0]?.[3]).toEqual(['--id', setupId, '--repository', choice]);
    expect(commands.githubAutomationSetup.mock.calls[0]?.[4]).toMatchObject({ selectedRepository: choice });
  });

  it('keeps mappings available on Tab and distinguishes access from delivery', async () => {
    const { run, output } = fixture({ ...settlementJob, provider: 'GITHUB', destination: 'github-actions', workload: {} }, { interactive: true });
    commands.promptSelect.mockResolvedValueOnce('yes');
    commands.chooseGithubRepository.mockResolvedValueOnce('acme/payments');
    expect(await run(['--setup', setupId])).toBe(0);
    const text = output.join('\n');
    expect(text).toContain('STRIPE_SECRET_KEY');
    expect(text).not.toContain(planId);
    expect(text).not.toContain('stripe.secretKey');
    expect(commands.promptSelect).toHaveBeenCalledWith(expect.any(String), expect.any(Array), expect.any(AbortSignal),
      expect.stringContaining('STRIPE_SECRET_KEY ← stripe.secretKey'));
    expect(text).toContain('Plan access active');
    expect(text).toContain('Delivery was not tested');
    expect(commands.automationManage).toHaveBeenCalledTimes(2);
  });

  it.each([['verify', 'run'], ['verify', 'later'], ['verify', undefined], ['later', undefined], [undefined, undefined]])(
    'only tests real GitHub delivery after explicit approval (%s, %s)', async (choice, confirmation) => {
    const { run, output } = fixture({ ...settlementJob, provider: 'GITHUB', destination: 'github-actions', workload: {} }, { interactive: true });
    commands.promptSelect.mockResolvedValueOnce('yes').mockResolvedValueOnce(choice);
    if (choice === 'verify') commands.promptSelect.mockResolvedValueOnce(confirmation);
    commands.chooseGithubRepository.mockResolvedValueOnce('acme/payments');
    const check = vi.fn(async () => { expect(output.join()).toContain('Plan access active'); });
    commands.githubAutomationSetup.mockImplementationOnce(async (...args) => {
      (args[4] as { onDeliveryCheck: (fn: typeof check) => void }).onDeliveryCheck(check);
      return 0;
    });
    expect(await run(['--setup', setupId])).toBe(0);
    expect(commands.promptSelect).toHaveBeenCalledWith('Verify secret delivery now?', [
      expect.objectContaining({ value: 'verify', label: expect.stringContaining('(Recommended)') }), expect.anything(),
    ], expect.any(AbortSignal));
    if (choice === 'verify') expect(commands.promptSelect).toHaveBeenLastCalledWith(expect.stringContaining('real secrets'), [
      expect.objectContaining({ value: 'later' }), expect.objectContaining({ value: 'run' }),
    ], expect.any(AbortSignal));
    expect(check).toHaveBeenCalledTimes(confirmation === 'run' ? 1 : 0);
    if (confirmation !== 'run') expect(output.join()).toContain('leave pair_inheriti unchecked');
  });

  it('uses the reserved connection and repository for GitHub', async () => {
    const { run } = fixture({ ...settlementJob, provider: 'GITHUB', destination: 'github-actions', repository: 'acme/payments',
      fields: [{ asset: 'stripe', field: 'secretKey', envName: 'STRIPE_SECRET_KEY' }], workload: {} });

    expect(await run(['--setup', setupId])).toBe(0);
    expect(commands.githubAutomationCreate.mock.calls[0]?.[3]).toEqual(['--id', setupId, '--repository', 'acme/payments']);
    expect(commands.githubAutomationSetup.mock.calls[0]?.[3]).toEqual(['--connection', setupId, '--plan', planId,
      '--map', 'STRIPE_SECRET_KEY=stripe.secretKey', '--apply']);
    expect(commands.automationSetup).not.toHaveBeenCalled();
  });

  it('stops before repository selection when GitHub authorization is canceled', async () => {
    const { run } = fixture({ ...settlementJob, provider: 'GITHUB', destination: 'github-actions', workload: {} }, { interactive: true });
    commands.preflightGithub.mockResolvedValueOnce(false);
    expect(await run(['--setup', setupId])).toBe(0);
    expect(commands.chooseGithubRepository).not.toHaveBeenCalled();
    expect(commands.githubAutomationCreate).not.toHaveBeenCalled();
    expect(commands.githubAutomationSetup).not.toHaveBeenCalled();
  });

  it('reports missing workflow permission before confirmation or changes', async () => {
    const { run, errors } = fixture({ ...settlementJob, provider: 'GITHUB', destination: 'github-actions',
      repository: 'acme/payments', workload: {} }, { interactive: true });
    commands.preflightGithub.mockRejectedValueOnce(new Error('gh_workflow_scope_required'));

    expect(await run(['--setup', setupId])).toBe(1);
    expect(errors.join()).toContain('gh_workflow_scope_required');
    expect(commands.promptSelect).not.toHaveBeenCalled();
    expect(commands.githubAutomationCreate).not.toHaveBeenCalled();
    expect(commands.githubAutomationSetup).not.toHaveBeenCalled();
    expect(commands.automationManage).not.toHaveBeenCalled();
  });

  it('does not grant plan access when GitHub review ends at preview', async () => {
    const { run, output } = fixture({ ...settlementJob, provider: 'GITHUB', destination: 'github-actions',
      repository: 'acme/payments', workload: {} }, { interactive: true });
    commands.promptSelect.mockResolvedValueOnce('yes');
    commands.chooseGithubRepository.mockResolvedValueOnce('acme/payments');
    commands.githubAutomationSetup.mockImplementationOnce(async (...args) => {
      (args[4] as { onPreview: () => void }).onPreview();
      return 0;
    });
    expect(await run(['--setup', setupId])).toBe(0);
    expect(commands.githubAutomationSetup.mock.calls[0]?.[3]).not.toContain('--apply');
    expect(commands.automationManage).not.toHaveBeenCalled();
    expect(output.join(' ')).toContain('Pairing and plan access were not changed');
  });

  it('checks the widget code and confirms the intended machine once before pairing', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'inheriti-test-widget-'));
    vi.stubEnv('INHERITI_ELEMENTS_STATE_DIR', directory);
    vi.stubEnv('INHERITI_AUTOMATION_PRIVATE_KEY_FILE', undefined);
    try {
      const { run, output } = fixture({ ...settlementJob, provider: 'PORTABLE', destination: 'portable-runner',
        workload: {} }, { interactive: true });
      expect(await run(['--setup', 'FFFF-3A37E640'])).toBe(1);
      expect(await run(['--setup', 'ABCD-FFFFFFFF'])).toBe(1);
      expect(commands.promptSelect).not.toHaveBeenCalled();
      expect(commands.automationManage).not.toHaveBeenCalled();
      commands.promptSelect.mockResolvedValueOnce('yes');
      expect(await run(['--setup', 'ABCD-3A37E640'])).toBe(0);
      expect(commands.promptSelect).toHaveBeenCalledOnce();
      expect(commands.pairAutomationIdentity).toHaveBeenCalledOnce();
      expect(output.join(' ')).toMatch(/Organisation +Acme\nPlan +Payments\nResponsible +SafeKey Agent \(Payments agent\)/);
      expect(output.join(' ')).toContain(process.cwd());
      expect(output.join(' ')).not.toContain(setupId);
    } finally {
      vi.unstubAllEnvs();
      await rm(directory, { recursive: true, force: true });
    }
  });

  it('stops before registering a runner when the user declines the machine confirmation', async () => {
    vi.stubEnv('INHERITI_AUTOMATION_PRIVATE_KEY_FILE', undefined);
    try {
      const { run } = fixture({ ...settlementJob, provider: 'PORTABLE', destination: 'portable-runner',
        workload: {} }, { interactive: true });
      commands.promptSelect.mockResolvedValueOnce(undefined);
      expect(await run(['--setup', 'ABCD-3A37E640'])).toBe(0);
      expect(commands.promptSelect).toHaveBeenCalledTimes(1);
      expect(commands.automationManage).not.toHaveBeenCalled();
      expect(commands.pairAutomationIdentity).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('stops with the rerun command when a step fails', async () => {
    const { run, errors } = fixture(settlementJob);
    commands.pairGoogleAutomationWorkload.mockResolvedValueOnce(1);

    expect(await run(['--setup', setupId, '--project', 'acme-payments'])).toBe(1);
    expect(errors.join('\n')).toContain('repeat the setup command');
    expect(commands.automationManage).toHaveBeenCalledOnce();
  });
});

it('does not register this machine or grant access when the deployment preview is cancelled', async () => {
  const { run, output } = fixture({ ...settlementJob, destination: 'portable-runner', provider: 'PORTABLE',
    workload: {} }, { interactive: true });
  commands.promptSelect.mockResolvedValueOnce('no');
  expect(await run(['--setup', 'ABCD-3A37E640', '--prepare-deployment'])).toBe(0);
  expect(output.join(' ')).toContain('inheriti-runner.json');
  expect(output.join(' ')).not.toContain('Runner:');
  expect(commands.automationManage).not.toHaveBeenCalled();
  expect(commands.automationSetup).not.toHaveBeenCalled();
  expect(commands.pairAutomationIdentity).not.toHaveBeenCalled();
  expect(await run(['--setup', setupId, '--prepare-deployment', '--on-runner'])).toBe(1);
});

it('rejects deployment preparation for cloud providers', async () => {
  const { run } = fixture(settlementJob, { interactive: true });
  expect(await run(['--setup', setupId, '--prepare-deployment'])).toBe(1);
  expect(commands.promptSelect).not.toHaveBeenCalled();
  expect(commands.automationManage).not.toHaveBeenCalled();
});

it.each(['LOCAL', 'DEPLOYMENT'] as const)('rejects a command that contradicts the approved %s mode', async runnerMode => {
  const { run } = fixture({ ...settlementJob, provider: 'PORTABLE', destination: 'portable-runner', runnerMode, workload: {} }, { interactive: true });
  const argv = ['--setup', 'ABCD-3A37E640'];
  argv.push(runnerMode === 'LOCAL' ? '--prepare-deployment' : '--on-runner');
  expect(await run(argv)).toBe(1);
  expect(commands.promptSelect).not.toHaveBeenCalled();
  expect(commands.automationManage).not.toHaveBeenCalled();
});

it('uses the approved deployment mode without requiring a flag on a widget code', async () => {
  const { run, output } = fixture({ ...settlementJob, destination: 'portable-runner', provider: 'PORTABLE',
    runnerMode: 'DEPLOYMENT', workload: {} }, { interactive: true });
  commands.promptSelect.mockResolvedValueOnce('no');
  expect(await run(['--setup', 'ABCD-3A37E640'])).toBe(0);
  expect(output.join(' ')).toContain('inheriti-runner.json');
  expect(commands.pairAutomationIdentity).not.toHaveBeenCalled();
});
