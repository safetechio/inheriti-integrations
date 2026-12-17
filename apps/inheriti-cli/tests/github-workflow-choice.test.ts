import clipboard from 'clipboardy';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { expect, it, vi } from 'vitest';
import { parse } from 'yaml';
import { chooseWorkflow, compatibility, integrate } from '../src/commands/github-workflow-choice.js';
import { openPullRequest, reviewChange, reviewedPatch, showDiff } from '../src/commands/github-workflow-review.js';

const source = `name: Deploy
on: workflow_dispatch
permissions:
  contents: read
jobs:
  deploy:
    environment: staging
    runs-on: ubuntu-latest
    steps:
      - name: Check staging
        env:
          SSH_PRIVATE_KEY: \${{ secrets.SSH_PRIVATE_KEY }}
        run: ./deploy.sh
`;
const target = { file: 'deploy.yml', job: 'deploy', environment: 'staging', step: 0 };
const fields = [{ envName: 'SSH_PRIVATE_KEY' }];
const template = `name: Inheriti
run-name: Inheriti pairing
on:
  workflow_dispatch:
    inputs:
      pair_inheriti:
        type: boolean
        default: false
      pairing_attempt:
        type: string
jobs:
  pair-inheriti:
    if: \${{ github.event_name == 'workflow_dispatch' && inputs.pair_inheriti }}
    runs-on: ubuntu-latest
    environment: staging
    steps:
      - run: inheriti automations pair redeem
  use-secret:
    if: \${{ github.event_name == 'workflow_dispatch' && !inputs.pair_inheriti }}
    environment: staging
    steps:
      - uses: owner/verified@012345
        with:
          env: SSH_PRIVATE_KEY=key.text
          run: test
`;
const terminal = { interactive: true, stdoutIsTTY: true, columns: 80, write: vi.fn(), writeError: vi.fn() };

it('keeps job permissions, command and runner and isolates pairing', async () => {
  const yaml = integrate(source, target, fields, template);
  const out = parse(yaml);
  expect(out.on.workflow_dispatch.inputs.pair_inheriti.default).toBe(false);
  expect(out.jobs.deploy).toMatchObject({ environment: 'staging', 'runs-on': 'ubuntu-latest',
    permissions: { contents: 'read', 'id-token': 'write' }, if: parse(template).jobs['use-secret'].if });
  expect(out.jobs.deploy.steps[0]).toEqual({ name: 'Check staging', uses: 'owner/verified@012345', with: { env: 'SSH_PRIVATE_KEY=key.text', run: './deploy.sh' } });
  expect(out.jobs['pair-inheriti'].if).toBe(parse(template).jobs['pair-inheriti'].if);
  expect(yaml).not.toContain('secrets.SSH_PRIVATE_KEY');
  await showDiff({ repository: 'a/b', branch: 'main', path: target.file, original: source, yaml, sha: 'a' }, terminal);
  expect(terminal.write.mock.calls.flat().join(' ')).toContain('pair-inheriti');
});
it.each([
  ['workflow_dispatch','push'], ['deploy:', 'other: {}\n  deploy:'], ['ubuntu-latest','self-hosted'],
  ['./deploy.sh','./deploy.sh && echo unsafe'], ['secrets.SSH_PRIVATE_KEY','secrets.OTHER'],
  ['environment: staging','environment: \${{ inputs.env }}'], ['permissions:', 'defaults: {}\npermissions:'],
  ['run: ./deploy.sh','uses: third-party/action@v1'], ['contents: read','id-token: none'],
])('offers guidance instead of rewriting %s as %s', (before, after) => {
  expect(compatibility(source.replace(before, after), target, fields)).toBeTruthy();
});
it('suggests matching credentials and returns a reviewed snapshot without writes', async () => {
  const run = vi.fn(async (args: string[]) => args[1]!.endsWith('workflows') ? [{ name: target.file, type: 'file' }] :
    { content: Buffer.from(source).toString('base64'), encoding: 'base64' });
  const select = vi.fn().mockResolvedValueOnce(target.file).mockResolvedValueOnce('deploy').mockResolvedValueOnce('0').mockResolvedValueOnce('use');
  expect(await chooseWorkflow(run, select, terminal, 'a/b', fields)).toEqual({ ...target, source });
  expect(select.mock.calls[0]![1][0].description).toMatch(/Matching/);
  expect(select.mock.calls.map(([, choices]) => choices[0].value)).toEqual([target.file, 'deploy', '0', 'use']);
  for (const [, choices] of select.mock.calls) expect(choices[0].label).toContain('(Recommended)');
  expect(run).toHaveBeenCalledTimes(2);
});
it('writes the reviewed blob only on a separate branch and opens a PR against the default branch', async () => {
  const run = vi.fn().mockResolvedValueOnce({ sha: 'a'.repeat(40) }).mockResolvedValueOnce({}).mockResolvedValueOnce({}).mockResolvedValueOnce({ number: 12 });
  await openPullRequest({ repository: 'a/b', branch: 'main', path: '.github/workflows/test.yml', original: source, yaml: template, sha: 'blob' }, run, terminal);
  const branch = run.mock.calls[2]![1].branch;
  expect(branch).toMatch(/^inheriti\//);
  expect(run.mock.calls[2]![1].sha).toBe('blob');
  expect(run.mock.calls[3]![1]).toMatchObject({ base: 'main', head: branch });
});

it('keeps occupied workflow names and selects an unused dedicated path', async () => {
  const run = vi.fn().mockResolvedValueOnce([{ name: 'inheriti.yml', type: 'file' }]).mockResolvedValueOnce({
    encoding: 'base64', content: Buffer.from(template).toString('base64'),
  });
  const select = vi.fn().mockResolvedValueOnce('new').mockResolvedValueOnce('register');
  expect(await chooseWorkflow(run, select, terminal, 'a/b', fields)).toEqual({ file: 'inheriti-2.yml', environment: 'inheriti' });
  expect(select.mock.calls.map(([, choices]) => choices[0].value)).toEqual(['new', 'register']);
  for (const [, choices] of select.mock.calls) expect(choices[0].label).toContain('(Recommended)');
});

it('keeps agent handoff read only and never prints the original command', async () => {
  const original = source.replace('./deploy.sh', './deploy.sh && echo SENSITIVE_LITERAL');
  const out = { ...terminal, write: vi.fn() };
  const select = vi.fn().mockResolvedValueOnce('deploy').mockResolvedValueOnce('0').mockResolvedValueOnce('agent').mockResolvedValueOnce('done');
  const run = vi.fn();
  expect(await chooseWorkflow(run, select, out, 'a/b', fields, { file: 'deploy.yml', source: original })).toBeUndefined();
  expect(run).not.toHaveBeenCalled();
  const messages = out.write.mock.calls.flat().join(' ');
  expect(messages).toContain('a/b/.github/workflows/deploy.yml');
  expect(messages).not.toContain('SENSITIVE_LITERAL');
});

it('recognizes only the exact reviewed bytes and release on resume', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'workflow-test-'));
  vi.stubEnv('INHERITI_ELEMENTS_STATE_DIR', dir);
  try {
    const reviewed = reviewedPatch(['api', 'connection'], template);
    await reviewed.remember(source);
    expect(await reviewed.matches(source)).toBe(true);
    expect(await reviewed.matches(source + '# changed')).toBe(false);
    expect(await reviewedPatch(['api', 'connection'], template + '# release').matches(source)).toBe(false);
  } finally { vi.unstubAllEnvs(); await rm(dir, { recursive: true }); }
});

it('lets the user revisit a single job and step and copies only a requested agent task', async () => {
  const write = vi.spyOn(clipboard, 'write').mockResolvedValue(undefined);
  try {
    const answers = ['deploy', ':back', 'deploy', '0', ':job', 'deploy', '0', 'agent', 'copy'];
    const select = vi.fn(async () => answers.shift());
    const run = vi.fn();
    await chooseWorkflow(run, select, terminal, 'a/b', fields, { file: 'deploy.yml', source: source.replace('deploy:', 'other: {}\n  deploy:') });
    expect(answers).toHaveLength(0);
    expect(run).not.toHaveBeenCalled();
    expect(write).toHaveBeenCalledOnce();
    expect(write.mock.calls[0]![0]).toContain('Return a diff and test plan');
    expect(write.mock.calls[0]![0]).not.toContain('./deploy.sh');
    expect(JSON.stringify(select.mock.calls)).toContain('Multiple jobs detected');
    expect(JSON.stringify(select.mock.calls)).not.toContain('Connect this workflow');
  } finally { write.mockRestore(); }
});

it('keeps the manual guide separate and does not copy on cancel', async () => {
  const write = vi.spyOn(clipboard, 'write').mockResolvedValue(undefined);
  try {
    const answers = ['deploy','0','manual', undefined];
    const out = { ...terminal, write: vi.fn() };
    await chooseWorkflow(vi.fn(), async () => answers.shift(), out, 'a/b', fields, { file: 'deploy.yml', source });
    expect(write).not.toHaveBeenCalled();
    expect(out.write.mock.calls.flat().join(' ')).toContain('1. Confirm the consuming step');
  } finally { write.mockRestore(); }
});

it('does not recommend one of two matching workflows', async () => {
  const run = vi.fn().mockResolvedValueOnce(['a.yml', 'b.yml'].map(name => ({ name, type: 'file' })))
    .mockResolvedValue({ content: Buffer.from(source).toString('base64'), encoding: 'base64' });
  const select = vi.fn().mockResolvedValueOnce('cancel');
  await chooseWorkflow(run, select, terminal, 'a/b', fields);
  expect(JSON.stringify(select.mock.calls[0]![1])).not.toContain('(Recommended)');
});

it('highlights the matching job and step without changing their IDs and falls back to manual review', async () => {
  const yaml = source.replace('jobs:', 'jobs:\n  build:\n    runs-on: ubuntu-latest\n    steps: [{run: npm ci}]')
    .replace('      - name: Check staging', '      - run: npm ci\n      - name: Check staging');
  const select = vi.fn().mockResolvedValueOnce('deploy').mockResolvedValueOnce('1').mockResolvedValueOnce(undefined);
  await chooseWorkflow(vi.fn(), select, terminal, 'a/b', fields, { file: target.file, source: yaml });
  expect(select.mock.calls.map(([, choices]) => choices[0].value)).toEqual(['deploy', '1', 'manual']);
  for (const [, choices] of select.mock.calls) expect(choices[0].label).toContain('(Recommended)');
});

it('prefers a compatible workflow over a partial match and avoids recommending edits for separate builds', async () => {
  const run = vi.fn(async (args: string[]) => args[1]!.endsWith('workflows')
    ? ['push.yml', 'deploy.yml'].map(name => ({ name, type: 'file' }))
    : { content: Buffer.from(args[1]!.endsWith('push.yml') ? source.replace('workflow_dispatch', 'push') : source).toString('base64'), encoding: 'base64' });
  const select = vi.fn().mockResolvedValue('cancel');
  await chooseWorkflow(run, select, terminal, 'a/b', fields);
  expect(select.mock.calls[0]![1][0].label).toBe('deploy.yml (Recommended)');
  await chooseWorkflow(run, select, terminal, 'a/b', fields, undefined, true);
  expect(select.mock.calls[1]![1][0].value).toBe('new');
});

it('opens a redacted diff only on demand and returns to the decision without writing', async () => {
  const select = vi.fn().mockResolvedValueOnce('diff').mockResolvedValueOnce('cancel');
  const write = vi.fn();
  expect(await reviewChange({ repository: 'a/b', branch: 'main', path: 'test.yml', original: undefined,
    yaml: source, sha: undefined }, select, { ...terminal, write }, true, '')).toBe('cancel');
  expect(select).toHaveBeenCalledTimes(2);
  expect(write.mock.calls.flat().join(' ')).toContain('Changes to test.yml');
  expect(write.mock.calls.flat().join(' ')).not.toContain('./deploy.sh');
});

it('offers an explicitly reviewed compatible step even when its file is named inheriti.yml', async () => {
  const run = vi.fn().mockResolvedValueOnce([{ name: 'inheriti.yml', type: 'file' }]).mockResolvedValueOnce({
    encoding: 'base64', content: Buffer.from(source).toString('base64'),
  });
  const select = vi.fn().mockResolvedValueOnce('inheriti.yml').mockResolvedValueOnce('deploy').mockResolvedValueOnce('0').mockResolvedValueOnce('use');
  expect(await chooseWorkflow(run, select, terminal, 'a/b', fields)).toEqual({ ...target, file: 'inheriti.yml', source });
  expect(select.mock.calls[0]![1][0].label).toBe('inheriti.yml (Recommended)');
});
