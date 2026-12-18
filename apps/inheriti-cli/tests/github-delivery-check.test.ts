import { expect, it, vi } from 'vitest';
import { checkGithubDelivery } from '../src/commands/github-delivery-check.js';

function fixture(extra: Partial<Parameters<typeof checkGithubDelivery>[0]> = {}) {
  const terminal = { write: vi.fn(), writeError: vi.fn(), interactive: true, stdoutIsTTY: true, columns: 100 };
  const run = vi.fn<(args: string[], body?: unknown) => Promise<unknown>>();
  const controller = new AbortController();
  const check = () => checkGithubDelivery({ repository: 'owner/project', branch: 'main', path: '.github/workflows/inheriti.yml',
    yaml: 'generated', run, signal: controller.signal, terminal, wait: async () => {}, ...extra });
  return { check, run, terminal, controller };
}
const source = { encoding: 'base64', content: Buffer.from('generated').toString('base64') };

it('dispatches once with pairing off and follows only the returned use-secret job', async () => {
  const { check, run, terminal } = fixture();
  run.mockResolvedValueOnce(source).mockResolvedValueOnce({ workflow_run_id: 123 })
    .mockResolvedValueOnce({ jobs: [{ name: 'pair-inheriti', status: 'completed', conclusion: 'success' }] })
    .mockResolvedValueOnce({ jobs: [{ name: 'use-secret', status: 'completed', conclusion: 'success' }] });
  await check();
  expect(run).toHaveBeenCalledTimes(4);
  expect(run.mock.calls[1]?.[1]).toEqual({ ref: 'main', inputs: { pair_inheriti: false } });
  expect(run.mock.calls[3]?.[0][1]).toBe('repos/owner/project/actions/runs/123/jobs');
  expect(terminal.write).toHaveBeenCalledWith(expect.stringContaining('delivery verified'));
});

it('does not run a modified workflow', async () => {
  const { check, run, terminal } = fixture();
  run.mockResolvedValueOnce({ ...source, content: Buffer.from('changed').toString('base64') });
  await check();
  expect(run).toHaveBeenCalledTimes(1);
  expect(terminal.writeError).toHaveBeenCalledWith(expect.stringContaining('changed'));
});

it.each(['skipped', 'failure', 'cancelled'])('does not report delivery on %s', async conclusion => {
  const { check, run, terminal } = fixture();
  run.mockResolvedValueOnce(source).mockResolvedValueOnce({ workflow_run_id: 123 })
    .mockResolvedValueOnce({ jobs: [{ name: 'use-secret', status: 'completed', conclusion }] });
  await check();
  expect(terminal.writeError).toHaveBeenCalledWith(expect.stringContaining('not verified'));
});

it('does not dispatch after cancellation', async () => {
  const { check, run, controller } = fixture();
  controller.abort();
  await expect(check()).rejects.toThrow();
  expect(run).not.toHaveBeenCalled();
});

const job = (status: string, conclusion?: string) => ({ jobs: [{ name: 'use-secret', run_attempt: 1, status, conclusion }] });
const dispatched = { workflow_run_id: 123 };

it('reports only the exact run attempt and requires a pending relay before mentioning Mobile', async () => {
  const mobile = { status: 'IN_PROGRESS', relayId: 'relay', nextAction: { code: 'RELEASE_ORGANISATION_KEY' } };
  const readStatus = vi.fn()
    .mockResolvedValueOnce({ executions: { items: [{ ...mobile, runReference: '123/2' }] } })
    .mockResolvedValueOnce({ executions: { items: [{ ...mobile, runReference: '123/1', relayId: undefined, stage: 'AUTHORIZED' }] } })
    .mockResolvedValueOnce({ executions: { items: [{ ...mobile, runReference: '123/1' }] } });
  const { check, run, terminal } = fixture({ readStatus });
  run.mockResolvedValueOnce(source).mockResolvedValueOnce(dispatched)
    .mockResolvedValueOnce(job('in_progress')).mockResolvedValueOnce(job('in_progress'))
    .mockResolvedValueOnce(job('in_progress')).mockResolvedValueOnce(job('completed', 'success'));
  await check();
  const output = terminal.write.mock.calls.flat();
  expect(output.filter(line => line.includes('SafeKey Mobile'))).toHaveLength(1);
  expect(output.join(' ')).toContain('Inheriti® Business · authorized');
});

it('uses GitHub progress when Business is unavailable and closes the live region', async () => {
  const region = { update: vi.fn(), close: vi.fn() };
  const { check, run, terminal } = fixture({ readStatus: vi.fn().mockRejectedValue(new Error('unavailable')) });
  Object.assign(terminal, { createLiveRegion: () => region });
  run.mockResolvedValueOnce(source).mockResolvedValueOnce(dispatched).mockResolvedValueOnce(job('queued'))
    .mockResolvedValueOnce(job('in_progress')).mockResolvedValueOnce(job('completed', 'timed_out'));
  await check();
  expect(region.update.mock.calls.flat().join(' ')).toContain('Running use-secret');
  expect(region.close).toHaveBeenCalledTimes(1);
  expect(terminal.writeError).toHaveBeenCalledWith(expect.stringContaining('timed out'));
  expect(terminal.write.mock.calls.flat().join(' ')).not.toContain('SafeKey');
});

it('offers more time without dispatching a second run', async () => {
  const select = vi.fn().mockResolvedValueOnce('watch');
  const { check, run, terminal } = fixture({ select });
  run.mockResolvedValueOnce(source).mockResolvedValueOnce(dispatched);
  for (let i = 0; i < 40; i++) run.mockResolvedValueOnce(job('queued'));
  run.mockResolvedValueOnce(job('completed', 'success'));
  await check();
  expect(select).toHaveBeenCalledOnce();
  expect(select.mock.calls[0]![1][0]).toMatchObject({ value: 'watch', label: 'Keep watching (Recommended)' });
  expect(run.mock.calls.filter(([args]) => args.includes('POST'))).toHaveLength(1);
  expect(terminal.write).toHaveBeenCalledWith(expect.stringContaining('delivery verified'));
});

it('stops if GitHub finishes without the expected job', async () => {
  const { check, run, terminal } = fixture();
  run.mockResolvedValueOnce(source).mockResolvedValueOnce(dispatched)
    .mockResolvedValueOnce({ jobs: [] }).mockResolvedValueOnce({ jobs: [] }).mockResolvedValueOnce({ jobs: [] })
    .mockResolvedValueOnce({ status: 'completed', conclusion: 'failure' });
  await check();
  expect(terminal.writeError).toHaveBeenCalledWith(expect.stringContaining('without a use-secret'));
});

it('shows a pending relay even if the same attempt also has a separate reveal record', async () => {
  const readStatus = vi.fn().mockResolvedValue({ executions: { items: [
    { runReference: '123/1', revealId: 'id', stage: 'AUTHORIZED', status: 'IN_PROGRESS' },
    { runReference: '123/1', relayId: 'relay', status: 'IN_PROGRESS', nextAction: { code: 'RELEASE_ORGANISATION_KEY' } },
  ] } });
  const { check, run, terminal } = fixture({ readStatus });
  run.mockResolvedValueOnce(source).mockResolvedValueOnce(dispatched)
    .mockResolvedValueOnce(job('in_progress')).mockResolvedValueOnce(job('completed', 'success'));
  await check();
  expect(terminal.write.mock.calls.flat().join(' ')).toContain('SafeKey Mobile');
});

it('points to the failed job and an earlier open reveal without attributing the failure to it', async () => {
  const readStatus = vi.fn().mockResolvedValue({ executions: { items: [
    { runReference: '123/1', revealId: 'new', stage: 'UNKNOWN', status: 'IN_PROGRESS', startedAt: '2026-12-17T19:40:00Z' },
    { runReference: '122/1', revealId: 'old', stage: 'AUTHORIZED', status: 'IN_PROGRESS', startedAt: '2026-12-17T19:38:00Z' },
  ] } });
  const { check, run, terminal } = fixture({ readStatus });
  run.mockResolvedValueOnce(source).mockResolvedValueOnce(dispatched)
    .mockResolvedValueOnce({ jobs: [{ ...job('completed', 'failure').jobs[0], id: 456 }] });
  await check();
  const output = terminal.write.mock.calls.flat().join(' ');
  expect(output).toContain('Earlier run 122/1');
  expect(output).toContain('/runs/123/job/456');
  expect(output).not.toContain('SafeKey Mobile');
});

it('keeps authentication and key release distinct and stops prompting on failure', async () => {
  const region = { update: vi.fn(), close: vi.fn() };
  const reveal = { runReference: '123/1', revealId: 'r', status: 'IN_PROGRESS', stage: 'WAITING_FOR_PARTICIPANTS' };
  const readStatus = vi.fn();
  for (const code of ['CONFIRM_AUTHENTICATION', 'APPROVE_MODERATION', 'RELEASE_ORGANISATION_KEY', 'CONFIRM_AUTHENTICATION']) {
    readStatus.mockResolvedValueOnce({ executions: { items: [{ ...reveal, nextAction: { code },
      ...(code === 'RELEASE_ORGANISATION_KEY' && { relayId: 'relay' }) }] } });
  }
  const { check, run, terminal } = fixture({ readStatus });
  Object.assign(terminal, { columns: 36, createLiveRegion: () => region });
  run.mockResolvedValueOnce(source).mockResolvedValueOnce(dispatched)
    .mockResolvedValueOnce(job('in_progress')).mockResolvedValueOnce(job('in_progress'))
    .mockResolvedValueOnce(job('in_progress')).mockResolvedValueOnce(job('completed', 'failure'));
  await check();
  const frames = region.update.mock.calls.map(([frame]) => frame.replaceAll('\n', ' '));
  expect(frames.join(' ')).toMatch(/SafeKey Mobile · Review the authentication request.*moderator approval.*SafeKey Mobile.*organisation key request/);
  expect(terminal.write.mock.calls.flat().join(' ')).not.toContain('SafeKey Mobile · Review the authentication request');
  expect(region.close).toHaveBeenCalledOnce();
});

it('follows only the current signed partner run and returns to the widget after success', async () => {
  const readDelivery = vi.fn().mockResolvedValueOnce('CONFIRM_AUTHENTICATION')
    .mockResolvedValueOnce('RELEASE_ORGANISATION_KEY').mockResolvedValueOnce('untrusted phase');
  const { check, run, terminal } = fixture({ readDelivery });
  run.mockResolvedValueOnce(source).mockResolvedValueOnce(dispatched)
    .mockResolvedValueOnce(job('in_progress')).mockResolvedValueOnce(job('in_progress'))
    .mockResolvedValueOnce(job('in_progress')).mockResolvedValueOnce(job('completed', 'success'));
  await check();
  expect(readDelivery.mock.calls).toEqual([['123/1'], ['123/1'], ['123/1']]);
  const output = terminal.write.mock.calls.flat().join(' ');
  expect(output).toMatch(/authentication request.*organisation key request.*Return to the widget/);
  expect(output).not.toContain('untrusted phase');
});

it('keeps watching GitHub after the signed session expires without retrying the secret request', async () => {
  const readDelivery = vi.fn().mockRejectedValue(new Error('expired'));
  const { check, run, terminal } = fixture({ readDelivery });
  run.mockResolvedValueOnce(source).mockResolvedValueOnce(dispatched)
    .mockResolvedValueOnce(job('in_progress')).mockResolvedValueOnce(job('in_progress'))
    .mockResolvedValueOnce(job('completed', 'failure'));
  await check();
  expect(readDelivery).toHaveBeenCalledOnce();
  expect(run.mock.calls.filter(([args]) => args.includes('POST'))).toHaveLength(1);
  expect(terminal.write.mock.calls.flat().join(' ')).toContain('Live approval status unavailable');
  expect(terminal.writeError).toHaveBeenCalledWith(expect.stringContaining('failed'));
});
