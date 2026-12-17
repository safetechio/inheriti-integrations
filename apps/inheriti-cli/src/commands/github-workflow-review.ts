import { createHash, randomUUID } from 'node:crypto';
import { execFileSync, spawnSync } from 'node:child_process';
import { homedir, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { lstat, mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import type { Terminal } from '../output.js';
import type { promptSelect } from '../render/select.js';
import type { GithubCommand } from './github-workflow-choice.js';

const digest = (text: string) => createHash('sha256').update(text).digest('hex');
export function reviewedPatch(scope: string[], template: string) {
  const root = process.env.INHERITI_ELEMENTS_STATE_DIR ?? join(process.env.XDG_STATE_HOME || join(homedir(), '.local', 'state'), 'inheriti');
  const path = join(root, `github-review-${digest(JSON.stringify([...scope, template]))}`);
  return {
    async matches(yaml: string) {
      try { return await readFile(path, 'utf8') === digest(yaml); }
      catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false; throw error; }
    },
    async remember(yaml: string) {
      await mkdir(root, { recursive: true, mode: 0o700 });
      const temporary = path + '.' + randomUUID();
      await writeFile(temporary, digest(yaml), { flag: 'wx', mode: 0o600 });
      await rename(temporary, path);
    },
  };
}

type Change = { repository: string; branch: string; path: string; original: string | undefined; yaml: string; sha: unknown };

export async function showDiff({ original, yaml, path }: Change, terminal: Terminal) {
  const dir = await mkdtemp(join(tmpdir(), 'workflow-review-'));
  try {
    await writeFile(join(dir, 'before'), original ?? '');
    await writeFile(join(dir, 'after'), yaml);
    const diff = spawnSync('git', ['diff', '--no-index', '--no-ext-diff', '--no-textconv', '--no-color', '-U0', 'before', 'after'],
      { cwd: dir, encoding: 'utf8' });
    if (diff.status !== 1) throw new Error('Cannot preview workflow changes. Check that Git is installed.');
    terminal.write(`Changes to ${path} (comments, names and commands hidden)`);
    const lines = diff.stdout.split('\n').slice(4).map(line => {
      if (line.startsWith('@@')) return line.split('@@', 2).join('@@') + '@@';
      if (/^[+-].*\b(name|run|run-name)['"]?\s*:/.test(line) || line.includes('#') || /^[+-]\s+[^:]+$/.test(line))
        return line[0] + '  …';
      if (/^(?:[+-]).*(?:plan:|connection-id:|audience:|INHERITI_AUTOMATION_|=[^ ]+\.)/i.test(line)) return line[0] + '  [mapping details available with Tab]';
      return line.replace(/[\x00-\x1f\x7f-\x9f]/g, '');
    });
    terminal.write(lines.join('\n'));
  } finally { await rm(dir, { recursive: true, force: true }); }
}

export async function saveLocal(change: Change, run: GithubCommand) {
  const local = await run(['repo', 'view', '--json', 'nameWithOwner']) as { nameWithOwner?: string };
  if (local?.nameWithOwner?.toLowerCase() !== change.repository.toLowerCase())
    throw new Error('Open a checkout of the selected repository to save locally.');
  const git = (...args: string[]) => execFileSync('git', args, { encoding: 'utf8' }).trim();
  const root = git('rev-parse', '--show-toplevel');
  const file = join(root, change.path);
  if (!/^\.github\/workflows\/[a-zA-Z0-9_.-]+\.ya?ml$/.test(change.path) ||
      git('-C', root, 'status', '--porcelain', '--', change.path))
    throw new Error('The local workflow has changes. Commit or move them before retrying.');
  for (const dir of [join(root, '.github'), dirname(file)]) {
    try { await mkdir(dir); } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error; }
    if (!(await lstat(dir)).isDirectory()) throw new Error('Unsafe workflow directory.');
  }
  if (change.original === undefined) await writeFile(file, change.yaml, { flag: 'wx' });
  else {
    const info = await lstat(file);
    if (!info.isFile() || await readFile(file, 'utf8') !== change.original)
      throw new Error('The local workflow differs from the reviewed version. Sync the checkout and retry.');
    const temp = file + '.' + randomUUID();
    await writeFile(temp, change.yaml, { flag: 'wx', mode: info.mode });
    await rename(temp, file);
  }
}

export async function openPullRequest(change: Change, run: GithubCommand, terminal: Terminal) {
  const base = `repos/${change.repository}`;
  const branch = 'inheriti/workflow-' + randomUUID().slice(0, 12);
  const head = await run(['api', `${base}/commits/${encodeURIComponent(change.branch)}`]) as { sha: string };
  if (!/^[0-9a-f]{40}$/.test(head.sha) || (change.original !== undefined && typeof change.sha !== 'string'))
    throw new Error('Cannot verify the GitHub revision.');
  const post = (path: string, body: unknown, method = 'POST') => run(['api', `${base}/${path}`, '--method', method, '--input', '-'], body);
  await post('git/refs', { ref: 'refs/heads/' + branch, sha: head.sha });
  terminal.write(`Created ${branch}. If interrupted, inspect this branch before retrying.`);
  await post('contents/' + change.path, { branch, message: 'Integrate protected workflow credentials',
    content: Buffer.from(change.yaml).toString('base64'), ...(change.original !== undefined && { sha: change.sha }) }, 'PUT');
  const pr = await post('pulls', { base: change.branch, head: branch, title: 'Integrate protected workflow credentials',
    body: 'Review the workflow identity, permissions, pairing conditions and command output policy before merging.' }) as { number: number };
  if (!Number.isSafeInteger(pr?.number)) throw new Error('Check the new branch and pull request in GitHub.');
  terminal.write(`https://github.com/${change.repository}/pull/${pr.number}`);
}

export async function reviewChange(change: Change, select: typeof promptSelect, terminal: Terminal, allowPr: boolean, details: string) {
  await showDiff(change, terminal);
  terminal.write('Pushing a branch or opening a pull request can trigger other workflows. Check repository rules before proceeding.');
  return select('How should the reviewed changes be applied?', [
    { value: 'cancel', label: 'Stop without writing' },
    ...(allowPr ? [{ value: 'pr', label: 'Create a pull request', description: 'Recommended for team review' }] : []),
    { value: 'local', label: 'Save in the current checkout', description: 'No commit or push' },
    { value: 'direct', label: `Commit to ${change.branch} and continue verification` },
    { value: 'agent', label: 'Prepare instructions for an AI agent' },
    { value: 'manual', label: 'Show developer instructions' },
  ], undefined, details);
}
