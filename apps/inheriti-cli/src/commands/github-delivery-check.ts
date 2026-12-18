import { setTimeout as delay } from 'node:timers/promises';
import type { AutomationStatusSnapshot } from '@safetech/inheriti-elements-core/node-base';
import { createGithubSetupPresenter } from '../render/github-setup.js';
import { promptSelect } from '../render/select.js';
import type { Terminal } from '../output.js';
import type { GithubCommand } from './github-workflow-choice.js';

type Check = {
  select?: typeof promptSelect;
  readDelivery?: (runReference: string) => Promise<string | null>;
  readStatus?: (signal: AbortSignal) => Promise<AutomationStatusSnapshot>;
  repository: string; branch: string; path: string; yaml: string; run: GithubCommand;
  terminal: Terminal; signal: AbortSignal; wait?: (ms: number) => Promise<void>;
};

function revealProgress(item: AutomationStatusSnapshot['executions']['items'][number], watching: boolean) {
  if (!watching) return `Inheriti® Business · ${item.stage.toLowerCase().replaceAll('_', ' ')}`;
  if (item.status !== 'IN_PROGRESS') return `Inheriti® Business · ${item.status}`;
  const action = item.nextAction?.code;
  if (action === 'RELEASE_CUSTODIAN_SHARE') return 'Waiting for the custodian to release the plan share';
  if (action === 'CONFIRM_AUTHENTICATION' || action === 'APPROVE_MODERATION'
    || (item.relayId && action === 'RELEASE_ORGANISATION_KEY')) return phaseLabel(action);
  return phaseLabel(item.stage) ?? (item.revealId ? 'Reveal registered · Stage unknown' : 'Inheriti® Business · Stage unknown');
}

function phaseLabel(phase: string | null) {
  switch (phase) {
    case 'CONFIRM_AUTHENTICATION': return 'SafeKey Mobile · Review the authentication request';
    case 'APPROVE_MODERATION': return 'Waiting for moderator approval';
    case 'RELEASE_ORGANISATION_KEY': return 'SafeKey Mobile · Review the organisation key request for this run';
    case 'STARTING': return 'Opening the plan…';
    case 'WAITING_FOR_DMS': return 'Waiting for the dead man’s switch';
    case 'WAITING_FOR_PARTICIPANTS': return 'Waiting for plan participants';
    case 'AUTHORIZED': return 'Inheriti® Business · authorized · Waiting for secret delivery';
    case 'ORGANISATION_KEY_READY': return 'Organisation key ready · Waiting for the runner';
    case 'ORGANISATION_KEY_DELIVERED': return 'Organisation key delivered · Reveal in progress';
    case 'MATERIAL_AUTHORIZED': return 'Encrypted shares authorized';
    case 'MATERIAL_RELEASED': return 'Encrypted shares released · Waiting for reconstruction';
    case 'RECONSTRUCTED': return 'Plan reconstructed · Waiting for GitHub';
    case 'ACTIONS_OPEN': return 'Plan open · Waiting for the protected command';
    case 'RECONCILIATION_REQUIRED': return 'Review the reveal in Inheriti® Business before retrying';
  }
}

export async function checkGithubDelivery({ repository, branch, path, yaml, run, terminal, signal, wait, readStatus, readDelivery, select = promptSelect }: Check) {
  const partner = !!readDelivery;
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
  if (terminal.interactive) terminal.write('Ctrl+C stops watching. The GitHub run continues.');
  if (!readStatus && !readDelivery) terminal.write('Only GitHub progress is available. Check Inheriti® Business for pending approvals.');
  const started = Date.now();
  const pending = 'Waiting for GitHub Actions…';
  let presenter = createGithubSetupPresenter(terminal, repository, pending);
  let last = '';
  const progress = (message: string) => {
    if (presenter) presenter.progress(message);
    else if (message !== last) terminal.write(message);
    last = message;
  };
  try {
    for (let attempt = 1; ; attempt++) {
      if (wait) await wait(3000);
      else await delay(3000, undefined, { signal });
      const { jobs } = await api(`actions/runs/${id}/jobs`);
      if (!Array.isArray(jobs)) throw new Error('Invalid GitHub jobs');
      const job = jobs.find(item => item?.name === 'use-secret');
      if (job?.status === 'completed' && job.conclusion === 'success') {
        const success = partner ? 'Secret delivery verified. Return to the widget.' : 'Secret delivery verified in GitHub Actions.';
        if (presenter) presenter.progress(success, true);
        else terminal.write(`✓ ${success}`);
        return;
      }
      let business: string | undefined;
      let earlierRun: string | undefined;
      if (readDelivery && job?.status === 'in_progress' && Number.isSafeInteger(job.run_attempt)) {
        try {
          business = phaseLabel(await readDelivery(`${id}/${job.run_attempt}`));
        } catch {
          signal.throwIfAborted();
          // A failed signed request ends the terminal session. Keep watching the original GitHub run.
          readDelivery = undefined;
          presenter?.close();
          terminal.write('Live approval status unavailable. Check Inheriti® Business for pending requests.');
          presenter = createGithubSetupPresenter(terminal, repository, pending);
        }
      }
      if (readStatus && (job?.status === 'in_progress' || job?.status === 'completed') && Number.isSafeInteger(job.run_attempt)) {
        const snapshot = await readStatus(AbortSignal.any([signal, AbortSignal.timeout(4000)])).catch(() => undefined);
        signal.throwIfAborted();
        const reference = `${id}/${job.run_attempt}`;
        const items = snapshot?.executions.items ?? [];
        const current = items.filter(entry => entry.runReference === reference);
        const reveal = current.find(entry => entry.revealId);
        const pendingKey = current.find(entry => entry.relayId && entry.status === 'IN_PROGRESS'
          && entry.nextAction?.code === 'RELEASE_ORGANISATION_KEY');
        const item = job.status === 'completed' ? reveal : pendingKey ?? reveal ?? current[0];
        if (item) business = revealProgress(item, job.status !== 'completed');
        if (job.status === 'completed' && reveal?.stage === 'UNKNOWN' && reveal.startedAt) {
          earlierRun = items.find(entry => entry.runReference !== reference && entry.revealId &&
            entry.status === 'IN_PROGRESS' && entry.stage === 'AUTHORIZED' && entry.startedAt &&
            Date.parse(entry.startedAt) < Date.parse(reveal.startedAt!))?.runReference;
        }
      }
      if (job?.status === 'completed') {
        presenter?.close();
        const reason = job.conclusion === 'timed_out' ? 'timed out' : job.conclusion === 'cancelled' ? 'was cancelled'
          : job.conclusion === 'skipped' ? 'was skipped' : 'failed';
        terminal.writeError(`Delivery was not verified. The use-secret job ${reason}.`);
        if (business) terminal.write(`Status at job completion · ${business}`);
        if (earlierRun && /^\d+\/\d+$/.test(earlierRun))
          terminal.write(`Earlier run ${earlierRun} still has an authorized reveal. Check it in Inheriti® Business before retrying.`);
        if (Number.isSafeInteger(job.id) && job.id > 0)
          terminal.write(`Review job  https://github.com/${repository}/actions/runs/${id}/job/${job.id}`);
        else terminal.write('Review the GitHub run above before retrying.');
        return;
      }
      if (!job && attempt % 3 === 0) {
        const state = await api(`actions/runs/${id}`);
        if (state.status === 'completed') {
          presenter?.close();
          terminal.writeError('Delivery was not verified. GitHub finished without a use-secret job. Check the run above.');
          return;
        }
      }
      progress(business ?? (job?.status === 'in_progress' ? 'GitHub Actions · Running use-secret'
        : job?.status === 'waiting' ? 'GitHub Actions · Waiting for GitHub'
        : job ? 'GitHub Actions · Waiting for a runner' : pending));
      if (attempt % 40 !== 0) continue;
      presenter?.close();
      const seconds = Math.floor((Date.now() - started) / 1000);
      if (!terminal.interactive || await select(`Delivery pending after ${seconds}s · GitHub run #${id}`, [
        { value: 'watch', label: 'Keep watching (Recommended)', description: 'Follow this run without starting another' },
        { value: 'stop', label: 'Stop watching', description: 'Leave the run active on GitHub' },
      ], signal) !== 'watch') {
        terminal.write('Delivery is still unconfirmed. Follow the GitHub run above. Plan access remains active.');
        return;
      }
      presenter = createGithubSetupPresenter(terminal, repository, last);
    }
  } finally { presenter?.close(); }
}
