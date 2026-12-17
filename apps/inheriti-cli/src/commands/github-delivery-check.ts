import { setTimeout as delay } from 'node:timers/promises';
import type { Terminal } from '../output.js';
import type { GithubCommand } from './github-workflow-choice.js';

type Check = {
  repository: string; branch: string; path: string; yaml: string; run: GithubCommand;
  terminal: Terminal; signal: AbortSignal; wait?: (ms: number) => Promise<void>;
};

export async function checkGithubDelivery({ repository, branch, path, yaml, run, terminal, signal, wait }: Check) {
  const api = async (endpoint: string, body?: object) => {
    signal.throwIfAborted();
    const response = await run(['api', `repos/${repository}/${endpoint}`, '-H', 'X-GitHub-Api-Version:2026-03-10',
      ...(body ? ['--method', 'POST', '--input', '-'] : [])], body);
    if (!response || typeof response !== 'object') throw new Error('Missing GitHub response');
    return response as Record<string, unknown>;
  };
  const current = await api(`contents/${path}?ref=${encodeURIComponent(branch)}`);
  if (current.encoding !== 'base64' || typeof current.content !== 'string' || Buffer.from(current.content, 'base64').toString('utf8') !== yaml) {
    terminal.writeError('The workflow changed. Review it in GitHub before running it.');
    return;
  }

  const file = encodeURIComponent(path.split('/').at(-1)!);
  const { workflow_run_id: id } = await api(`actions/workflows/${file}/dispatches`, { ref: branch, inputs: { pair_inheriti: false } });
  if (typeof id !== 'number' || !Number.isSafeInteger(id) || id <= 0) throw new Error('Missing GitHub run ID');
  terminal.write(`Delivery check  https://github.com/${repository}/actions/runs/${id}`);
  terminal.write('Waiting for GitHub Actions. Approve any pending request in SafeKey Mobile.');
  for (let attempt = 0; attempt < 40; attempt++) {
    if (wait) await wait(3000);
    else await delay(3000, undefined, { signal });
    const { jobs } = await api(`actions/runs/${id}/jobs`);
    if (!Array.isArray(jobs)) throw new Error('Invalid GitHub jobs');
    const job = jobs.find(item => item?.name === 'use-secret');
    if (job?.status !== 'completed') continue;
    if (job.conclusion === 'success') terminal.write('✓ Secret delivery verified in GitHub Actions.');
    else terminal.writeError('Delivery was not verified. Check the use-secret job in the GitHub run above.');
    return;
  }
  terminal.write('Delivery is still unconfirmed. Follow the GitHub run above. Plan access remains active.');
}
