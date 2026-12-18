import { afterEach, expect, it, vi } from 'vitest';

const signIn = vi.hoisted(() => vi.fn(async () => 0));
vi.mock('../src/commands/login.js', async original => ({ ...(await original<object>()), login: signIn }));
const finish = vi.hoisted(() => vi.fn(async (..._args: unknown[]) => 0));
vi.mock('../src/commands/automation-finish-setup.js', () => ({ automationFinishSetup: finish }));

const { manage, metadata, publish, selectedOrganization, context, setup } = vi.hoisted(() => ({
  setup: vi.fn(async () => 0), manage: vi.fn(async () => 0), metadata: vi.fn(async () => 0),
  publish: vi.fn(async () => 0),
  selectedOrganization: vi.fn(async () => ({ id: 'org-1', name: 'Acme' })),
  context: vi.fn(() => ({ core: { getAccessToken: async () => 'human-token' }, sessions: { load: async () => false } })),
}));
vi.mock('../src/commands/automations.js', () => ({ automationManage: manage, automationMetadata: metadata }));
vi.mock('../src/commands/automation-setup.js', () => ({ automationSetup: setup }));
vi.mock('../src/commands/secrets-publish-aws.js', () => ({ publishAwsSecrets: publish }));
vi.mock('../src/organizations.js', async original => ({ ...(await original<object>()), selectedOrganization }));
vi.mock('../src/session.js', async original => ({ ...(await original<object>()), createCliContext: context }));

const terminal = (interactive = true) => ({ interactive, stdoutIsTTY: interactive, columns: 80, write: vi.fn(), writeError: vi.fn() });

afterEach(() => { vi.unstubAllGlobals(); vi.doUnmock('../src/configuration.js'); vi.resetModules(); vi.clearAllMocks(); });

async function run(deployment: 'local' | 'dev' | 'stg' | 'prod', args: string[], interactive = true) {
  vi.resetModules();
  vi.doMock('../src/configuration.js', async original => ({
    ...(await original<object>()), BUILD_DEPLOYMENT: deployment,
    resolveConfiguration: () => ({ deployment, business: true, apiUrl: 'http://business.localhost:3400/integrations/', issuer: 'issuer', environment: 'TEST' }),
  }));
  const { run } = await import('../src/main.js');
  const output = terminal(interactive);
  return { code: await run(args, {}, output), output };
}

it('routes management with selected human organisation and nonsecret arguments', async () => {
  expect((await run('local', ['automations', 'create', '--name', 'CI'])).code).toBe(0);
  expect(selectedOrganization).toHaveBeenCalledOnce();
  expect(manage).toHaveBeenCalledWith(expect.objectContaining({ organization: { id: 'org-1', name: 'Acme' } }), expect.anything(), expect.anything(), expect.any(AbortSignal), ['create', '--name', 'CI']);
}, 15_000);

it.each(['local', 'dev', 'stg', 'prod'] as const)('routes management and publication in %s', async deployment => {
  expect((await run(deployment, ['automations', 'create'])).code).toBe(0);
  expect(manage).toHaveBeenCalledOnce();
  expect((await run(deployment, ['secrets', 'publish', 'aws', '--plan', 'plan-1'])).code).toBe(0);
  expect(publish).toHaveBeenCalledOnce();
  vi.clearAllMocks();
  expect((await run('local', ['automations', 'setup'])).code).toBe(0);
  expect(manage).not.toHaveBeenCalled();
});

it.each(['local', 'dev', 'stg', 'prod'] as const)('shows automation help and completion in %s', async deployment => {
  const help = await run(deployment, ['--help'], false);
  expect(help.code).toBe(0);
  expect(help.output.write).toHaveBeenCalledWith(expect.stringContaining('automations list'));
  expect(help.output.write).toHaveBeenCalledWith(expect.stringContaining('secrets publish aws|google'));

  vi.resetModules();
  vi.doMock('../src/configuration.js', async original => ({ ...(await original<object>()), BUILD_DEPLOYMENT: deployment }));
  const { completeWords } = await import('../src/commands/completion.js');
  const output = terminal(false);
  await completeWords(context() as never, output, [''], {});
  expect(output.write).toHaveBeenCalledWith(expect.stringContaining('automations\t'));
  output.write.mockClear();
  await completeWords(context() as never, output, ['secrets', ''], {});
  expect(output.write).toHaveBeenCalledWith(expect.stringContaining('publish\t'));
});

it('shows the complete AWS inspection error in the terminal', async () => {
  const error = new Error('automation_cloud_inspection_failed');
  Object.defineProperty(error, 'providerDiagnostic', { value: 'AWS CLI: An error occurred (AccessDeniedException) when calling the DescribeTaskDefinition operation: not authorized to perform: ecs:DescribeTaskDefinition' });
  manage.mockRejectedValueOnce(error);
  const { code, output } = await run('dev', ['automations', 'create']);
  expect(code).toBe(1);
  expect(output.writeError).toHaveBeenCalledWith(expect.stringContaining('not authorized to perform: ecs:DescribeTaskDefinition'));
});

it('does not print free-form provider diagnostics that contain secrets', async () => {
  manage.mockRejectedValueOnce(Object.assign(new Error('automation_cloud_inspection_failed'), {
    providerDiagnostic: 'AWS CLI: rejected environment value sentinel-secret',
  }));
  const { code, output } = await run('dev', ['automations', 'create']);
  expect(code).toBe(1);
  expect(output.writeError).not.toHaveBeenCalledWith(expect.stringContaining('sentinel-secret'));
});

it('keeps unexpected automation error details private while naming the command', async () => {
  manage.mockRejectedValueOnce(new Error('secret-value'));
  const { code, output } = await run('dev', ['automations', 'create']);
  expect(code).toBe(1);
  expect(output.writeError).toHaveBeenCalledWith(expect.stringContaining('Automations create failed unexpectedly'));
  expect(output.writeError).not.toHaveBeenCalledWith(expect.stringContaining('secret-value'));
});

it('shows provider diagnostics when publishing automation secrets', async () => {
  const error = new Error('automation_aws_provider_failed');
  Object.defineProperty(error, 'providerDiagnostic', { value: 'AWS CLI: AccessDeniedException in PutSecretValue' });
  publish.mockRejectedValueOnce(error);
  const { code, output } = await run('dev', ['secrets', 'publish', 'aws', '--plan', 'plan-1']);
  expect(code).toBe(1);
  expect(output.writeError).toHaveBeenCalledWith(expect.stringContaining('AWS CLI: AccessDeniedException in PutSecretValue'));
});

it('routes safe metadata commands and rejects missing plan IDs', async () => {
  expect((await run('local', ['automations', 'list'], false)).code).toBe(0);
  expect((await run('local', ['automations', 'grants', 'plan-1'], false)).code).toBe(0);
  expect(metadata).toHaveBeenLastCalledWith(expect.anything(), expect.anything(), expect.anything(), 'plan-1', false);
  expect((await run('local', ['automations', 'grants'], false)).code).toBe(1);
});

it('routes AWS publication through secrets', async () => {
  expect((await run('local', ['secrets', 'publish', 'aws', '--plan', 'plan-1'])).code).toBe(0);
  expect(publish).toHaveBeenLastCalledWith(expect.objectContaining({ organization: { id: 'org-1', name: 'Acme' } }),
    expect.anything(), ['--plan', 'plan-1']);
  expect((await run('local', ['secrets', 'publish', 'other'])).code).toBe(1);
  expect(publish).toHaveBeenCalledTimes(1);
});

it('shows management help without configuration', async () => {
  const { code, output } = await run('local', ['help', 'automations', 'verify'], false);
  expect(code).toBe(0);
  expect(output.write).toHaveBeenCalledWith(expect.stringContaining('native window'));
});

it.each([
  ['create', '--provider', 'PORTABLE'],
  ['pair', 'start', '--connection', 'runner'],
  ['setup', '--plan', 'payments'],
])('scopes the widget command %s to the approved organisation', async (...args) => {
  const split = args[0] === 'pair' ? 2 : 1;
  const argv = ['automations', ...args.slice(0, split), '--organization', 'org-1', ...args.slice(split)];
  expect((await run('local', argv)).code).toBe(0);
  expect(selectedOrganization).toHaveBeenCalledWith(expect.anything(), expect.anything(), expect.anything(), expect.anything(), 'org-1');
  if (args[0] === 'setup') {
    expect(setup).toHaveBeenCalledWith(expect.anything(), expect.anything(), expect.anything(), args.slice(1));
    return;
  }
  expect(manage).toHaveBeenCalledWith(expect.anything(), expect.anything(), expect.anything(), expect.any(AbortSignal), args);
});

it('routes the widget shortcut with its organisation and requires an interactive terminal', async () => {
  const args = ['setup', 'setup-id', '--organization', 'org-1', '--on-runner'];
  expect((await run('local', args, false)).code).toBe(1);
  expect(finish).not.toHaveBeenCalled();
  expect((await run('local', args)).code).toBe(0);
  expect(finish.mock.calls[0]?.[3]).toEqual(['--setup', 'setup-id', '--on-runner']);
  expect(selectedOrganization).toHaveBeenCalledWith(expect.anything(), expect.anything(), expect.anything(), expect.anything(), 'org-1');
});

it.each(['automation', ''])('routes remote setup and enrollment with prefix %s', async prefix => {
  const route = prefix ? [prefix, 'setup'] : ['setup'];
  expect((await run('dev', [...route, 'ABCD-3A37E640', '--prepare-deployment'])).code).toBe(0);
  expect(finish.mock.calls[0]?.[3]).toEqual(['--setup', 'ABCD-3A37E640', '--prepare-deployment']);
  context.mockClear();
  const { code, output } = await run('dev', [...route, '--enroll'], false);
  expect(code).toBe(1);
  expect(output.writeError).toHaveBeenCalledWith(expect.stringContaining('interactive Inheriti® Business CLI'));
  expect(context).not.toHaveBeenCalled();
});

it('continues a fresh interactive setup after browser sign-in and stops on cancellation', async () => {
  expect((await run('dev', ['setup', 'ABCD-3A37E640'])).code).toBe(0);
  expect(signIn).toHaveBeenCalledTimes(1);
  expect(finish).toHaveBeenCalledTimes(1);
  signIn.mockResolvedValueOnce(1);
  expect((await run('dev', ['setup', 'ABCD-3A37E640'])).code).toBe(1);
  expect(finish).toHaveBeenCalledTimes(1);
  await run('dev', ['setup', '--enroll'], false);
  expect(signIn).toHaveBeenCalledTimes(2);
});

it.each([false, true])('scoped widget setup leaves the operator profile untouched (signed in %s)', async signedIn => {
  const load = vi.fn(async () => signedIn);
  const getAccessToken = vi.fn(async () => 'existing-login');
  context.mockReturnValueOnce({ core: { getAccessToken }, sessions: { load } });
  const paths: string[] = [];
  const connectionId = '3a37e640-7588-433c-b922-6d0476f5caa0';
  vi.stubGlobal('fetch', async (url: URL, init: RequestInit) => {
    const path = url.pathname.split('/automation-terminals/')[1]!;
    paths.push(path);
    expect(init.credentials).toBe('omit');
    expect(new Headers(init.headers).has('authorization')).toBe(false);
    const body = JSON.parse(String(init.body));
    const result = (() => {
      if (path === 'start') {
        expect(body.nonce).toBe(signedIn ? undefined : 'fedcba987654');
        expect(body).toMatchObject({ version: expect.any(String), platform: process.platform + '-' + process.arch });
        return { id: 'test', expiresAt: Date.now() + 120000, comparison: '01234567' };
      }
      if (path === 'proof/consume') return true;
      if (path === 'request') {
        expect(body.operation).toBe('setup');
        return { organizationId: 'abcd-org', organization: 'Example', responsible: 'Member', plan: 'Test', assets: [{}],
          setup: { connectionId, setupId: connectionId, serviceName: 'payments', responsibleMemberId: 'member', fields: [] } };
      }
    })();
    return Response.json({ ok: true, result });
  });
  const result = await run('local', ['automation', 'setup', signedIn ? 'ABCD-3A37E640' : 'ABCD-3A37E640-FEDCBA987654', '--terminal']);
  expect(result.code).toBe(0);
  expect(result.output.write).toHaveBeenCalledWith(expect.stringContaining('Approve your CLI session in SafeKey Mobile'));
  expect(result.output.write).not.toHaveBeenCalledWith(expect.stringContaining('Confirm terminal'));
  expect(paths).toEqual(['start', 'proof/connect', 'proof/consume', 'request', 'proof/cancel']);
  expect(finish.mock.calls[0]?.[3]).toEqual(['--setup', 'ABCD-3A37E640']);
  expect(load).not.toHaveBeenCalled();
  expect(getAccessToken).not.toHaveBeenCalled();
  expect(signIn).not.toHaveBeenCalled();
  expect(selectedOrganization).not.toHaveBeenCalled();
});

it('documents both setup entry points and rejects a malformed terminal code without login', async () => {
  const general = await run('local', ['setup', '--help']);
  expect(general.output.write).toHaveBeenCalledWith(expect.stringContaining('autocomplete'));
  expect(general.output.write).toHaveBeenCalledWith(expect.stringContaining('setup CODE_OR_ID [--details]'));
  const guided = await run('local', ['automation', 'setup', '--help']);
  expect(guided.output.write).toHaveBeenCalledWith(expect.stringContaining('automation setup --enroll'));
  expect((await run('dev', ['automation', 'setup', 'ABCD-3A37E64Z', '--terminal'])).code).toBe(1);
  expect(signIn).not.toHaveBeenCalled();
  expect(context).not.toHaveBeenCalled();
});
