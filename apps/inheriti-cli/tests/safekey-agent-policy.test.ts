import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { SafeKeyAgentPolicyCommand } from '../src/commands/safekey-agent-policy.js';

const terminal = { write: vi.fn(), writeError: vi.fn(), interactive: true, stdoutIsTTY: true, columns: 80 };

it.each([
  { args: [], expected: { version: 1, mode: 'basic' } },
  { args: ['--mode', 'advanced'], expected: { version: 1, defaultDecision: 'defer', rules: [] } },
])('generates and validates a private policy for init arguments $args', async ({ args, expected }) => {
  const directory = await mkdtemp(join(tmpdir(), 'agent-policy-'));
  const path = join(directory, 'policy.json');
  try {
    expect(await SafeKeyAgentPolicyCommand.execute(['init', path, ...args], terminal, 'Usage')).toBe(0);
    expect(JSON.parse(await readFile(path, 'utf8'))).toEqual(expected);
    expect(await SafeKeyAgentPolicyCommand.execute(['validate', path], terminal, 'Usage')).toBe(0);
    if (process.platform !== 'win32') expect((await stat(path)).mode & 0o777).toBe(0o600);
    expect(await SafeKeyAgentPolicyCommand.execute(['init', path], terminal, 'Usage')).toBe(1);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

it('serves the desktop editor on loopback and saves only valid same-origin policy submissions', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'agent-policy-'));
  const path = join(directory, 'policy.json');
  let open!: (url: string) => void;
  const address = new Promise<string>(resolve => { open = resolve; });
  const complete = vi.fn();
  let closeWindow!: () => void;
  const result = SafeKeyAgentPolicyCommand.execute(['edit', path], terminal, 'Usage', onClose => {
    closeWindow = () => onClose('closed');
    return { open, close: vi.fn(), complete };
  });
  try {
    const url = await address;
    expect(new URL(url).hostname).toBe('127.0.0.1');
    const page = await (await fetch(url)).text();
    expect(page).toContain('Validate and save');
    const csrf = page.match(/name="csrf" value="([a-f0-9]+)"/)?.[1];
    expect(csrf).toBeTruthy();
    const submit = (origin: string, policy: string) => fetch(url, {
      method: 'POST', headers: { origin }, body: new URLSearchParams({ policy, csrf: csrf ?? '' }),
    });
    expect((await submit('https://example.test', '{}')).status).toBe(403);
    expect(await (await submit(new URL(url).origin, '{"version":9}')).text()).toContain('Could not save');
    await expect(stat(path)).rejects.toMatchObject({ code: 'ENOENT' });
    expect(await (await submit(new URL(url).origin, '{"version":1,"defaultDecision":"defer","rules":[]}')).text()).toContain('Policy saved');
    expect(await result).toBe(0);
    expect(complete).toHaveBeenCalledOnce();
    expect(JSON.parse(await readFile(path, 'utf8')).version).toBe(1);
  } finally {
    closeWindow?.();
    await result;
    await rm(directory, { recursive: true, force: true });
  }
});

it('does not replace a policy saved by another open editor', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'agent-policy-'));
  const path = join(directory, 'policy.json');
  await SafeKeyAgentPolicyCommand.execute(['init', path], terminal, 'Usage');
  const editors = ['allowing', 'blocking'].map(name => {
    let ready!: (url: string) => void;
    let close!: () => void;
    const address = new Promise<string>(resolve => { ready = resolve; });
    const result = SafeKeyAgentPolicyCommand.execute(['edit', path], terminal, 'Usage', onClose => {
      close = () => onClose('closed');
      return { open: ready, close: vi.fn(), complete: vi.fn() };
    });
    return { name, address, result, close: () => close?.() };
  });
  try {
    const responses = await Promise.all(editors.map(async ({ name, address }) => {
      const url = await address;
      const page = await (await fetch(url)).text();
      const csrf = page.match(/name="csrf" value="([a-f0-9]+)"/)?.[1];
      const policy = JSON.stringify({
        version: 1, defaultDecision: name === 'allowing' ? 'defer' : 'deny',
        organisationKeyClaimIds: ['a90fa233-7915-41fc-a035-810a05a2b202'], rules: [],
      });
      return (await fetch(url, {
        method: 'POST', headers: { origin: new URL(url).origin }, body: new URLSearchParams({ policy, csrf: csrf ?? '' }),
      })).text();
    }));
    expect(responses.filter(response => response.includes('Policy saved'))).toHaveLength(1);
    expect(responses.filter(response => response.includes('Could not save'))).toHaveLength(1);
    const saved = JSON.parse(await readFile(path, 'utf8'));
    expect(saved.defaultDecision).toBe(responses[0]?.includes('Policy saved') ? 'defer' : 'deny');
  } finally {
    editors.forEach(editor => editor.close());
    await Promise.all(editors.map(editor => editor.result));
    await rm(directory, { recursive: true, force: true });
  }
});
