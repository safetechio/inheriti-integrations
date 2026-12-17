import { expect, it, vi } from 'vitest';
import { checkGithubDelivery } from '../src/commands/github-delivery-check.js';

function fixture() {
  const terminal = { write: vi.fn(), writeError: vi.fn(), interactive: true, stdoutIsTTY: true, columns: 100 };
  const run = vi.fn<(args: string[], body?: unknown) => Promise<unknown>>();
  const controller = new AbortController();
  const check = () => checkGithubDelivery({ repository: 'owner/project', branch: 'main', path: '.github/workflows/inheriti.yml',
    yaml: 'generated', run, signal: controller.signal, terminal, wait: async () => {} });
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
