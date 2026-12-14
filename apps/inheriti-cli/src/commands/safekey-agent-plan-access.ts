import { businessAvailabilityCode } from '@safetech/inheriti-elements-core';
import { MESSAGES } from './errors.js';
import { randomUUID } from 'node:crypto';
import { parseArgs } from 'node:util';
import type { Terminal } from '../output.js';

interface BusinessContext {
  apiUrl: string;
  organizationId: string;
  environment: 'TEST' | 'LIVE';
  getBearerToken(): Promise<string | undefined>;
  fetchImpl?: typeof fetch;
}

interface Edit {
  processId: string;
  status: 'PENDING' | 'PENDING_AUTHENTICATION' | 'PENDING_MODERATION' | 'ACCESS_GRANTED';
  needsModerationRequest: boolean;
}

export class SafeKeyAgentPlanAccessCommand {
  static async execute(args: readonly string[], terminal: Terminal, context: BusinessContext, usage: string): Promise<number> {
    let plan: string;
    let member: string;
    try {
      if (args[0] !== 'grant-access') throw new Error();
      const { values } = parseArgs({ args: args.slice(1), options: { plan: { type: 'string' }, member: { type: 'string' } } });
      const { Id } = await import('@safetech/safekey-agent-sdk');
      if (!values.plan || !values.member) throw new Error();
      plan = new Id(values.plan).value;
      member = new Id(values.member).value;
    } catch {
      terminal.writeError(usage);
      return 1;
    }

    try {
      const base = new URL(`v1/plans/${encodeURIComponent(plan)}/safekey-agent-access/members/${encodeURIComponent(member)}`, context.apiUrl).href;
      const fetchImpl = context.fetchImpl ?? globalThis.fetch;
      const request = async (route: string, method = 'GET', body?: { processId: string }): Promise<unknown> => {
        const token = await context.getBearerToken();
        if (!token) throw new Error('Sign in before granting SafeKey Agent plan access.');
        const response = await fetchImpl(route ? `${base}/${route}` : base, {
          method, redirect: 'error', signal: AbortSignal.timeout(15_000),
          headers: {
            Authorization: `Bearer ${token}`,
            'x-organization-id': context.organizationId,
            'x-elements-environment': context.environment,
            ...(body && { 'Content-Type': 'application/json' }),
          },
          ...(body && { body: JSON.stringify(body) }),
        });
        const data: unknown = await response.json().catch(() => undefined);
        if (!response.ok || typeof data !== 'object' || data === null || !('ok' in data) || data.ok !== true) {
          const detail = typeof data === 'object' && data !== null && 'error' in data && typeof data.error === 'string' ? data.error : undefined;
          const availability = businessAvailabilityCode(response.status, detail);
          if (availability) throw new Error(MESSAGES[availability]);
          if (response.status === 401) throw new Error('Sign in before granting SafeKey Agent plan access.');
          if (typeof data === 'object' && data !== null && 'error' in data && data.error === 'safekey_agent_plan_access_explicitly_denied') {
            throw new Error('This plan explicitly denies access to the SafeKey Agent.');
          }
          throw new Error('Business could not update SafeKey Agent plan access. Check the plan and your permissions.');
        }
        return 'result' in data ? data.result : undefined;
      };

      const current = this.state(await request('edit'));
      const state = current.alreadyGranted || current.edit
        ? current
        : this.state(await request('edit', 'POST', { processId: randomUUID() }));
      if (state.alreadyGranted) {
        terminal.write('SafeKey Agent has direct access to the plan.');
        return 0;
      }
      const edit = this.edit(state.edit);
      if (edit.status === 'ACCESS_GRANTED') {
        await request('', 'PUT', { processId: edit.processId });
        terminal.write('SafeKey Agent has direct access to the plan.');
        return 0;
      }
      if (edit.needsModerationRequest) {
        await request(`edit/${encodeURIComponent(edit.processId)}/moderation`, 'POST');
      }
      terminal.write(edit.needsModerationRequest || edit.status === 'PENDING_MODERATION'
        ? 'Waiting for the plan’s moderator approval. Rerun this command after approval.'
        : 'Approve the plan edit with the required authentication method, then rerun this command.');
      return 1;
    } catch (error) {
      terminal.writeError(error instanceof Error ? error.message : 'Could not grant SafeKey Agent plan access.');
      return 1;
    }
  }

  private static state(result: unknown): { alreadyGranted: boolean; edit: unknown } {
    if (!result || typeof result !== 'object' || !('edit' in result) ||
        !('alreadyGranted' in result) || typeof result.alreadyGranted !== 'boolean') {
      throw new Error('Invalid plan edit status from Business.');
    }
    return { alreadyGranted: result.alreadyGranted, edit: result.edit };
  }

  private static edit(result: unknown): Edit {
    if (!result || typeof result !== 'object' || !('processId' in result) || typeof result.processId !== 'string' || !result.processId ||
        !('status' in result) || !['PENDING', 'PENDING_AUTHENTICATION', 'PENDING_MODERATION', 'ACCESS_GRANTED'].includes(String(result.status)) ||
        !('needsModerationRequest' in result) || typeof result.needsModerationRequest !== 'boolean') {
      throw new Error('Invalid plan edit status from Business.');
    }
    return result as Edit;
  }
}
