import { describe, expect, it, vi } from 'vitest';
import type { ApprovedAutomationSetup, AutomationSetupOperations } from '@safetech/inheriti-elements-core/node-base';

const commands = vi.hoisted(() => ({
  githubAutomationCreate: vi.fn(async (..._args: unknown[]) => 0),
  githubAutomationSetup: vi.fn(async (..._args: unknown[]) => 0),
  automationManage: vi.fn(async (..._args: unknown[]) => 0),
  automationSetup: vi.fn(async (..._args: unknown[]) => 0),
  pairAwsAutomationService: vi.fn(async (..._args: unknown[]) => 0),
  pairEc2AutomationInstance: vi.fn(async (..._args: unknown[]) => 0),
  pairGoogleAutomationWorkload: vi.fn(async (..._args: unknown[]) => 0),
}));
vi.mock('../src/commands/github-automation-setup.js', () => ({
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

function fixture(approved: ApprovedAutomationSetup, state: { connectionStatus?: string; grantStatus?: string } = {}) {
  Object.values(commands).forEach(command => command.mockClear());
  const output: string[] = [];
  const errors: string[] = [];
  const operations = {
    getApprovedSetup: vi.fn(async () => approved),
    getConnection: vi.fn(async () => {
      if (!state.connectionStatus) throw new Error('automation_setup_permission_denied');
      return { id: setupId, status: state.connectionStatus };
    }),
    listGrants: vi.fn(async () => state.grantStatus ? [{ id: grantId, status: state.grantStatus }] : []),
  } as unknown as AutomationSetupOperations;
  const context = { organization: { id: 'org' }, core: { getAccessToken: async () => 'token', getPlan: async () => ({ assets }) } };
  const terminal = { interactive: false, write: (line: string) => output.push(line), writeError: (line: string) => errors.push(line) };
  const run = (argv: string[]) => automationFinishSetup(context as never, { environment: 'TEST', apiUrl: 'https://api.example' } as never,
    terminal as never, argv, new AbortController().signal, { operations });
  return { run, output, errors };
}

describe('automations finish-setup', () => {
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
      ['create', '--id', setupId, '--name', 'settlement-worker', '--provider', 'GOOGLE_CLOUD', '--deployment-environment', 'TEST', ...workload],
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

  it('uses the reserved connection and repository for GitHub', async () => {
    const { run } = fixture({ ...settlementJob, provider: 'GITHUB', destination: 'github-actions', repository: 'acme/payments',
      fields: [{ asset: 'stripe', field: 'secretKey', envName: 'STRIPE_SECRET_KEY' }], workload: {} });

    expect(await run(['--setup', setupId])).toBe(0);
    expect(commands.githubAutomationCreate.mock.calls[0]?.[3]).toEqual(['--id', setupId, '--repository', 'acme/payments']);
    expect(commands.githubAutomationSetup.mock.calls[0]?.[3]).toEqual(['--connection', setupId, '--plan', planId,
      '--map', 'STRIPE_SECRET_KEY=stripe.secretKey', '--apply']);
    expect(commands.automationSetup).not.toHaveBeenCalled();
  });

  it('stops with the rerun command when a step fails', async () => {
    const { run, errors } = fixture(settlementJob);
    commands.pairGoogleAutomationWorkload.mockResolvedValueOnce(1);

    expect(await run(['--setup', setupId, '--project', 'acme-payments'])).toBe(1);
    expect(errors.join('\n')).toContain(`automations finish-setup --setup ${setupId}`);
    expect(commands.automationManage).toHaveBeenCalledOnce();
  });
});
