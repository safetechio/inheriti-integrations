import { CLI_VERSION } from '../cli-version.js';
import { setTimeout as delay } from 'node:timers/promises';
import { BUSINESS_DEPLOYMENTS, AutomationProviderValue, githubAutomationWorkflowLocation } from '@safetech/inheriti-elements-core/node-base';
import type { ApprovedAutomationSetup, AutomationConnection, AutomationSetupOperations, AutomationTrust } from '@safetech/inheriti-elements-core/node-base';
import type { CliConfiguration } from '../configuration.js';
import type { Terminal } from '../output.js';
import type { CliContext } from '../session.js';
import { automationFinishSetup } from './automation-finish-setup.js';
import { connectSetupTerminal } from './automation-terminal.js';
import { isDeepStrictEqual } from 'node:util';

type Approved = {
  setup: ApprovedAutomationSetup; organization: string; organizationId: string; responsible: string; plan: string; grantStatus?: string;
  assets: { id: string; code: string; fieldNames: string[] }[];
};

export async function runTerminalSetup(context: CliContext, code: string, config: CliConfiguration, terminal: Terminal, signal: AbortSignal, nonce?: string) {
  if (!config.business || !config.deployment || !terminal.interactive ||
      config.environment !== BUSINESS_DEPLOYMENTS[config.deployment].environment ||
      (config.deployment !== 'local' && config.apiUrl !== BUSINESS_DEPLOYMENTS[config.deployment].apiUrl))
    throw new Error('Use an interactive terminal and the Inheriti® Business CLI for this deployment.');
  const post = async <T>(path: string, body: object): Promise<T> => {
    const url = new URL('v1/automation-terminals/' + path, config.apiUrl);
    const response = await fetch(url, { method: 'POST', redirect: 'error', credentials: 'omit',
      signal: path === 'proof/cancel' ? AbortSignal.timeout(3000) : AbortSignal.any([signal, AbortSignal.timeout(15000)]),
      headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    if (!response.ok) {
      if (response.status === 400 && path === 'request' && 'operation' in body && body.operation === 'workflow') {
        const detail = await response.json().catch(() => undefined);
        if (detail?.error === 'automation_verified_release_unavailable') throw new Error('automation_verified_release_unavailable');
      }
      throw new Error('Session unavailable. Copy a new command from the widget.');
    }
    const value = await response.json() as { ok: boolean; result: T };
    if (value.ok !== true) throw new Error('Unexpected terminal response.');
    return value.result;
  };
  const session = await connectSetupTerminal(code, {
    start: (locator, publicKey) => post('start', { locator, nonce, publicKey, version: CLI_VERSION, platform: process.platform + '-' + process.arch }),
    connect: proof => post('proof/connect', proof),
    consume: proof => post('proof/consume', proof),
    consumed: proof => post('proof/consumed', proof),
    cancel: proof => post('proof/cancel', proof),
  });
  try {
    terminal.write('Inheriti®  ·  Connect terminal');
    terminal.write('Keep the widget open. Approve your CLI session in SafeKey Mobile only if the codes match.');
    terminal.write(session.comparison.slice(0, 4) + ' ' + session.comparison.slice(4));
    const region = terminal.createLiveRegion?.();
    try {
      while (true) {
        const seconds = Math.ceil((session.expiresAt - Date.now()) / 1000);
        if (seconds <= 0) {
          terminal.writeError('Code expired. Copy a new command from the widget.');
          return 1;
        }
        region?.update(`Waiting for approval · ${seconds}s left`);
        if (await session.check()) break;
        await delay(Math.min(2000, seconds * 1000), undefined, { signal });
      }
      region?.update('✓ Terminal connected');
    } finally { region?.close(); }
    const request = <T>(operation: string, payload = '{}') =>
      session.request(operation, payload, proof => post<T>('request', { ...proof, operation, payload }));
    const { setup, plan, assets, organization, organizationId, responsible } = await request<Approved>('setup');
    const { connectionId, grantId, planId, responsibleMemberId, provider } = setup;
    if (connectionId !== setup.setupId || !connectionId.startsWith(code.toLowerCase().slice(5)) ||
        !organizationId.startsWith(code.toLowerCase().slice(0, 4)) || !responsibleMemberId ||
        !Array.isArray(assets) || !assets.length || !Array.isArray(setup.fields) ||
        [organization, plan, responsible, setup.serviceName].some(value => typeof value !== 'string' || /[\x00-\x1f\x7f]/.test(value)))
      throw new Error('Invalid approved setup.');
    const deny = (): never => { throw new Error('This operation is outside the approved setup.'); };
    let reviewed: AutomationTrust | undefined;
    const review = async (trust: AutomationTrust) => {
      if (!AutomationProviderValue.from(provider).accepts(trust)) deny();
      if (reviewed) {
        if (!isDeepStrictEqual(reviewed, trust)) deny();
        return;
      }
      if (trust.method !== 'PORTABLE_SIGNED_ASSERTION') {
        const result = await request<{ bound: boolean }>('target', JSON.stringify(trust));
        if (result.bound !== true) deny();
      }
      reviewed = trust;
    };
    const read = async () => {
      const { connection } = await request<{ connection: AutomationConnection | null }>('connection');
      if (connection) {
        if (connection.id !== connectionId || connection.provider !== provider ||
            connection.environment !== config.environment || !['VERIFIED', 'PENDING_VERIFICATION'].includes(connection.status)) deny();
        await review(connection.trust);
      }
      return connection;
    };
    const operations: AutomationSetupOperations = {
      getApprovedSetup: async locator => locator === code.toLowerCase() ? setup : deny(),
      listMembers: async () => [{ id: responsibleMemberId, firstName: responsible }],
      listConnections: async () => { const item = await read(); return item ? [item] : []; },
      getConnection: async id => id === connectionId ? (await read()) ?? deny() : deny(),
      createConnection: async input => {
        if (input.id !== connectionId || input.provider !== provider || input.environment !== config.environment) deny();
        await review(input.trust);
        if (input.trust.method === 'PORTABLE_SIGNED_ASSERTION') await request('register-runner', input.trust.publicKey);
        else await request('register-provider');
      },
      startPairing: async (id, pairingId) => id === connectionId ? request('pair', pairingId) : deny(),
      listGrants: async id => {
        if (id !== planId) deny();
        const { grantStatus } = await request<Approved>('setup');
        return grantStatus ? [{ id: grantId, planId, connectionId, responsibleMemberId, status: grantStatus }] : [];
      },
      createGrant: async (id, input) => {
        if (id !== planId || input.id !== grantId || input.connectionId !== connectionId || input.responsibleMemberId !== responsibleMemberId) deny();
        await request('create-grant');
      },
      activateGrant: async (id, grant) => {
        if (id !== planId || grant !== grantId) deny();
        await request('activate-grant');
      },
      prepareGithubWorkflow: async (id, input, trust) => {
        if (id !== connectionId || input.planId !== planId || !input.includePairing || !isDeepStrictEqual(trust, reviewed)) deny();
        const expected = githubAutomationWorkflowLocation(trust.repositoryName, trust.workflow);
        const result = await request<{ environment: string; location: typeof expected; workflow: string }>('workflow', JSON.stringify(input.values));
        if (result.environment !== trust.environment || !isDeepStrictEqual(result.location, expected) ||
            typeof result.workflow !== 'string' || !result.workflow.trim()) deny();
        return result.workflow;
      },
      listPlans: deny, getVerifiedGithubRelease: deny, verifyConnection: deny, disableConnection: deny,
      changeTrust: deny, revokeGrant: deny, replaceResponsibleMember: deny,
    };
    return await automationFinishSetup({
      ...context, organization: { id: organizationId, name: organization, roleName: '' },
      terminalSetup: { operations, plan: { name: plan, assets },
        readDelivery: async reference => (await request<{ phase: string | null }>('delivery-status', reference)).phase,
      },
    }, config, terminal, ['--setup', code], signal);
  } finally { await session.cancel().catch(() => undefined); }
}
