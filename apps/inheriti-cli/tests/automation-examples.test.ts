import { mkdtemp, readFile, readdir, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { automationExamples } from '../src/commands/automation-examples.js';

const commitSha = 'a'.repeat(40);
const treeSha = 'b'.repeat(40);
const temporary: string[] = [];

async function workspace() {
  const path = await mkdtemp(join(tmpdir(), 'automation-example-'));
  temporary.push(path);
  return path;
}

type TerminalDouble = {
  write: ReturnType<typeof vi.fn>;
  writeError: ReturnType<typeof vi.fn>;
  interactive: boolean;
  stdoutIsTTY: boolean;
  columns: number;
};

function terminal(): TerminalDouble {
  return { write: vi.fn(), writeError: vi.fn(), interactive: false, stdoutIsTTY: false, columns: 100 };
}

function manifest(id: string, extra: Record<string, unknown> = {}) {
  return {
    schemaVersion: 1,
    id,
    title: `${id} starter`,
    description: `Deploy ${id}`,
    execution: 'custom runner',
    custody: 'SafeKey Agent',
    fields: ['TELEGRAM_BOT_TOKEN'],
    targets: { aws: { description: 'AWS custom runner' }, gcloud: { description: 'Cloud Run' } },
    ...extra,
  };
}

type Fixture = {
  tree: Record<string, unknown>[];
  files: Record<string, string | Uint8Array>;
  commits?: Record<string, unknown>;
};

function fixtureRequest(fixture: Fixture) {
  const calls: string[] = [];
  const request = vi.fn(async (input: string | URL) => {
    const url = String(input);
    calls.push(url);
    if (url.includes('/git/ref/heads/')) return response({ object: { sha: commitSha, type: 'commit' } });
    if (url.includes('/git/commits/')) return response(fixture.commits?.[commitSha] ?? { sha: commitSha, tree: { sha: treeSha } });
    if (url.includes('/git/trees/')) return response({ truncated: false, tree: fixture.tree });
    const marker = `/${commitSha}/`;
    const path = url.slice(url.indexOf(marker) + marker.length).split('/').map(decodeURIComponent).join('/');
    const body = fixture.files[path];
    if (body === undefined) return new Response('missing', { status: 404 });
    return response(body);
  });
  return { request, calls };
}

function response(body: unknown): Response {
  return new Response(body instanceof Uint8Array ? body : typeof body === 'string' ? body : JSON.stringify(body), { status: 200 });
}

function baseFixture(): Fixture {
  const files: Fixture['files'] = {
    'integrations/examples/telegram-bot/manifest.json': JSON.stringify(manifest('telegram-bot')),
    'integrations/examples/telegram-bot/README.md': 'Configure your SafeKey Agent, then deploy the runner.\n',
    'integrations/examples/telegram-bot/AGENTS.md': 'Use the protection plan created by the CLI.\n',
    'integrations/examples/telegram-bot/app/src/index.ts': 'console.log("telegram");\n',
    'integrations/examples/telegram-bot/targets/aws/Dockerfile': 'FROM node:22\n',
    'integrations/examples/telegram-bot/targets/aws/bin/run': new Uint8Array([0, 255, 16, 32]),
    'integrations/examples/telegram-bot/targets/gcloud/service.yaml': 'apiVersion: serving.knative.dev/v1\n',
  };
  const tree = Object.keys(files).map(path => ({ path, mode: path.endsWith('/bin/run') ? '100755' : '100644', type: 'blob', size: files[path]!.length }));
  return { files, tree };
}

afterEach(async () => {
  vi.restoreAllMocks();
  await Promise.all(temporary.splice(0).map(path => rm(path, { recursive: true, force: true })));
});

describe('automation examples catalog', () => {
  it('lists dynamically added manifests and pins all GitHub reads to the resolved commit SHA', async () => {
    const fixture = baseFixture();
    fixture.files['integrations/examples/nestjs-typeorm/manifest.json'] = JSON.stringify(manifest('nestjs-typeorm'));
    fixture.files['integrations/examples/nestjs-typeorm/README.md'] = 'NestJS starter\n';
    fixture.files['integrations/examples/nestjs-typeorm/AGENTS.md'] = 'Create a protection plan first.\n';
    fixture.tree.push(
      { path: 'integrations/examples/nestjs-typeorm/manifest.json', mode: '100644', type: 'blob' },
      { path: 'integrations/examples/nestjs-typeorm/README.md', mode: '100644', type: 'blob' },
      { path: 'integrations/examples/nestjs-typeorm/AGENTS.md', mode: '100644', type: 'blob' },
    );
    const { request, calls } = fixtureRequest(fixture);
    const out = terminal();
    expect(await automationExamples(['list', '--json'], out, '0.0.31', request as never)).toBe(0);
    const payload = JSON.parse(out.write.mock.calls[0]![0]);
    expect(payload.revision).toBe(commitSha);
    expect(payload.examples.map((item: { id: string }) => item.id)).toEqual(['telegram-bot', 'nestjs-typeorm']);
    expect(calls[0]).toContain('/git/ref/heads/main');
    expect(calls.slice(1).every(url => url.includes(`/git/commits/${commitSha}`) || url.includes(`/${commitSha}/`) || url.includes(`/trees/${treeSha}`))).toBe(true);
    expect(calls.slice(1).some(url => url.includes('/main'))).toBe(false);
  });

  it('shows README and agent instructions, then initializes binary and executable files', async () => {
    const fixture = baseFixture();
    const { request } = fixtureRequest(fixture);
    const out = terminal();
    expect(await automationExamples(['show', 'telegram-bot', '--json'], out, '0.0.31', request as never)).toBe(0);
    const shown = JSON.parse(out.write.mock.calls[0]![0]);
    expect(shown.instructions).toContain('SafeKey Agent');
    expect(shown.agentInstructions).toContain('protection plan');

    const destination = await workspace();
    const target = join(destination, 'starter');
    const initOut = terminal();
    expect(await automationExamples(['init', 'telegram-bot', '--target', 'aws', '--ref', commitSha, target, '--json'], initOut, '0.0.31', request as never)).toBe(0);
    expect(await readFile(join(target, 'bin', 'run'))).toEqual(Buffer.from([0, 255, 16, 32]));
    expect((await stat(join(target, 'bin', 'run'))).mode & 0o777).toBe(0o755);
    expect((await stat(join(target, 'README.md'))).mode & 0o777).toBe(0o644);
  });

  it('routes examples before configuration, so main can run without a configured CLI', async () => {
    vi.resetModules();
    const routed = vi.fn(async () => 0);
    vi.doMock('../src/commands/automation-examples.js', () => ({ automationExamples: routed }));
    vi.doMock('../src/configuration.js', () => ({ BUILD_DEPLOYMENT: undefined, defaultConfigurationPath: () => '/never', resolveConfiguration: () => { throw new Error('configuration should not be read'); } }));
    const { run } = await import('../src/main.js');
    const out = terminal();
    expect(await run(['automations', 'examples', 'list'], {}, out as never)).toBe(0);
    expect(routed).toHaveBeenCalledWith(['list'], out, expect.any(String));
    vi.doUnmock('../src/configuration.js');
    vi.doUnmock('../src/commands/automation-examples.js');
  });

  it('rejects incompatible, invalid, and truncated catalogs without creating a destination', async () => {
    const destination = await workspace();
    const cases = [
      { name: 'incompatible', mutate: (f: Fixture) => { f.files['integrations/examples/telegram-bot/manifest.json'] = JSON.stringify(manifest('telegram-bot', { minimumCliVersion: '9.0.0' })); } },
      { name: 'invalid manifest', mutate: (f: Fixture) => { f.files['integrations/examples/telegram-bot/manifest.json'] = JSON.stringify({ schemaVersion: 1, id: 'wrong' }); } },
      { name: 'missing target', mutate: (f: Fixture) => { f.tree = f.tree.filter(entry => !String(entry.path).includes('/targets/aws/')); } },
      { name: 'unsafe path', mutate: (f: Fixture) => { f.tree.push({ path: 'integrations/examples/telegram-bot/app/../secret', mode: '100644', type: 'blob' }); f.files['integrations/examples/telegram-bot/app/../secret'] = 'nope'; } },
    ];
    for (const item of cases) {
      const fixture = baseFixture(); item.mutate(fixture);
      const { request } = fixtureRequest(fixture);
      const out = terminal();
      const target = join(destination, item.name);
      expect(await automationExamples(['init', 'telegram-bot', '--target', 'aws', target], out, '0.0.31', request as never)).toBe(1);
      expect(out.writeError).toHaveBeenCalled();
      await expect(stat(target)).rejects.toMatchObject({ code: 'ENOENT' });
    }
    const truncated = baseFixture();
    const { request } = fixtureRequest(truncated);
    request.mockImplementationOnce(async () => response({ object: { sha: commitSha, type: 'commit' } }))
      .mockImplementationOnce(async () => response({ sha: commitSha, tree: { sha: treeSha } }))
      .mockImplementationOnce(async () => response({ truncated: true, tree: truncated.tree }));
    const out = terminal();
    const target = join(destination, 'truncated');
    expect(await automationExamples(['init', 'telegram-bot', '--target', 'aws', target], out, '0.0.31', request as never)).toBe(1);
    expect(out.writeError).toHaveBeenCalledWith(expect.stringContaining('incomplete catalog tree'));
    await expect(stat(target)).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('does not write over an existing destination', async () => {
    const fixture = baseFixture();
    const { request } = fixtureRequest(fixture);
    const parent = await workspace();
    const target = join(parent, 'existing');
    const original = 'keep me';
    const { mkdir, writeFile } = await import('node:fs/promises');
    await mkdir(target);
    await writeFile(join(target, 'sentinel.txt'), original);
    const out = terminal();
    expect(await automationExamples(['init', 'telegram-bot', '--target', 'aws', target], out, '0.0.31', request as never)).toBe(1);
    expect(out.writeError).toHaveBeenCalledWith(expect.stringContaining('destination already exists'));
    expect(await readFile(join(target, 'sentinel.txt'), 'utf8')).toBe(original);
    expect(await readdir(target)).toEqual(['sentinel.txt']);
  });
});
