import { businessAvailabilityError } from '@safetech/inheriti-elements-core';
import type { SafeKeyAgentEnvironment } from '@safetech/safekey-agent-sdk';
import type { SecretRevealContext } from './session.js';
import { automationIdentity } from './automation-identity.js';

export { automationConfigurationComplete } from './automation-identity.js';

type Transport = typeof fetch;

/** Verify a pending connection from inside the configured workload. */
export async function pairAutomationIdentity(
  apiUrl: string,
  environment: Readonly<Record<string, string | undefined>>,
  transport: Transport = fetch,
): Promise<void> {
  const connectionId = environment.INHERITI_AUTOMATION_CONNECTION_ID;
  const audience = environment.INHERITI_AUTOMATION_AUDIENCE;
  if (!connectionId) throw new Error('automation_pairing_configuration_required');
  const identity = automationIdentity(environment.INHERITI_AUTOMATION_PROVIDER);
  identity.validate(connectionId, audience, environment);
  const root = `${new URL(apiUrl).origin}/`;
  const jobRequest = async (path: string, _credential: string | undefined, body?: object): Promise<unknown> => {
    const response = await transport(new URL(path, root), {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
      redirect: 'error', signal: AbortSignal.timeout(15000),
    });
    if (!response.ok) throw await businessAvailabilityError(response) ?? new Error('automation_pairing_failed');
    const value: unknown = await response.json();
    if (!isRecord(value) || value.ok !== true) throw new Error('automation_pairing_failed');
    return value.result;
  };
  let challenge: string | undefined;
  if (environment.INHERITI_AUTOMATION_PROVIDER === 'PORTABLE' && environment.INHERITI_AUTOMATION_KEY_ID === 'enroll_v1_' + connectionId) {
    const result = await jobRequest('integrations/v1/automation-identity-pairings/challenge', undefined, { connectionId });
    if (!isRecord(result) || typeof result.challenge !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(result.challenge))
      throw new Error('automation_pairing_failed');
    challenge = result.challenge;
  }
  const proof = await identity.proof(connectionId, audience, environment, transport, jobRequest, challenge);
  await jobRequest('integrations/v1/automation-identity-pairings/redeem', undefined, { connectionId, proof });
}

export function automationSecretsRequested(environment: Readonly<Record<string, string | undefined>>): boolean {
  return Boolean(environment.INHERITI_AUTOMATION_PROVIDER || environment.INHERITI_AUTOMATION_CONNECTION_ID || environment.INHERITI_AUTOMATION_AUDIENCE || environment.INHERITI_AUTOMATION_PRIVATE_KEY_FILE);
}

/** Credentials and GitHub proof exist only for this invocation. */
export async function withAutomationSecrets<T>(
  apiUrl: string,
  environment: Readonly<Record<string, string | undefined>>,
  work: (context: SecretRevealContext) => Promise<T>,
  transport: Transport = fetch,
  deployment?: SafeKeyAgentEnvironment,
): Promise<T> {
  const connectionId = environment.INHERITI_AUTOMATION_CONNECTION_ID;
  const audience = environment.INHERITI_AUTOMATION_AUDIENCE;
  const identity = automationIdentity(environment.INHERITI_AUTOMATION_PROVIDER);
  identity.validate(connectionId, audience, environment);
  const automationApiUrl = `${new URL(apiUrl).origin}/`;
  let jobId: string | undefined;
  let bearer: string | undefined;
  let expiresAt = 0;
  let renewing: Promise<void> | undefined;
  const jobRequest = async (path: string, credential: string | undefined, body?: object): Promise<unknown> => {
    const response = await transport(new URL(path, automationApiUrl), {
      method: 'POST',
      headers: { ...(credential ? { authorization: `Bearer ${credential}` } : {}), ...(body ? { 'content-type': 'application/json' } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
      redirect: 'error', signal: AbortSignal.timeout(15000),
    }).catch((cause: unknown) => {
      throw new Error('automation_job_unreachable', { cause });
    });
    if (!response.ok) throw await businessAvailabilityError(response) ?? new Error('automation_job_denied');
    const payload: unknown = await response.json();
    if (!isRecord(payload) || payload.ok !== true) throw new Error('automation_job_denied');
    return payload.result;
  };
  const proof = (): Promise<string> => identity.proof(connectionId!, audience, environment, transport, jobRequest);
  const accept = (value: unknown): void => {
    if (!isRecord(value) || typeof value.sessionToken !== 'string' || !value.sessionToken || typeof value.expiresAt !== 'string')
      throw new Error('automation_job_response_invalid');
    const expiry = Date.parse(value.expiresAt);
    if (!Number.isFinite(expiry) || expiry <= Date.now()) throw new Error('automation_job_response_invalid');
    if ((value.jobId !== undefined && (typeof value.jobId !== 'string' || !value.jobId)) ||
        (jobId !== undefined && jobId !== value.jobId)) {
      throw new Error('automation_job_response_invalid');
    }
    jobId = value.jobId;
    bearer = value.sessionToken;
    expiresAt = expiry;
  };
  try {
    accept(await jobRequest('automation/jobs', undefined, { connectionId, proof: await proof() }));
    const getBearerToken = async (): Promise<string> => {
      if (!bearer) throw new Error('automation_job_missing');
      if (Date.now() + 30_000 >= expiresAt) {
        const pending = renewing ??= (async () => { accept(await jobRequest('automation/jobs/renew', bearer, { proof: await proof() })); })();
        try { await pending; } finally { if (renewing === pending) renewing = undefined; }
      }
      return bearer;
    };
    const { createNodeAutomationRevealClient } = await import('@safetech/inheriti-elements-core/node-base');
    // Track only failed SDK operations. Never retain URLs, headers or response bodies.
    let failure: { status: number; operation: string } | undefined;
    const observed: Transport = async (input, init) => {
      const response = await transport(input, init);
      if (!response.ok && !failure) {
        const path = new URL(input instanceof Request ? input.url : String(input), automationApiUrl).pathname;
        const operation = path === '/automation/reveals' ? 'start'
          : path.includes('/reveals/by-key/') ? 'lookup'
          : path.endsWith('/material/key-reference') ? 'key'
          : path.includes('/master-key/relay-sessions') ? 'relay'
          : /^\/automation\/reveals\/[^/]+$/.test(path) && init?.method === 'GET' ? 'status'
          : undefined;
        if (operation) failure = { status: response.status, operation };
      }
      return response;
    };
    const clientOptions = { apiUrl: automationApiUrl, getBearerToken, transport: observed };
    const client = createNodeAutomationRevealClient(clientOptions);
    const context: SecretRevealContext = {
      keyOwner: 'Organisation',
      core: {
        getAccessToken: getBearerToken,
        getPlan: client.getPlan,
        async withReveal(planId, options, workReveal) {
          const path = `automation/reveals/plans/${encodeURIComponent(planId)}/material/key-reference`;
          const response = await transport(new URL(path, automationApiUrl), {
            headers: { authorization: `Bearer ${await getBearerToken()}` }, signal: options.signal ?? null,
          });
          if (!response.ok) {
            throw await businessAvailabilityError(response) ?? new Error([401, 403, 404].includes(response.status) ? 'automation_reveal_denied' : 'automation_custody_provider_request_failed');
          }
          const reference: unknown = await response.json();
          if (!isRecord(reference) || reference.ok !== true || !isRecord(reference.result) || reference.result.planId !== planId) {
            throw new Error('automation_custody_provider_invalid');
          }
          const { custodyProvider } = reference.result;
          // Older Business APIs omit the provider and still enforce human relay authorization.
          let revealClient = client;
          if (custodyProvider === 'SAFEKEY_AGENT') {
            const agentSdk = await import('@safetech/safekey-agent-sdk');
            if (deployment === undefined || agentSdk.SafeKeyAgentDeployment.businessOrigin(deployment) !== new URL(automationApiUrl).origin) {
              throw new Error('automation_safekey_agent_environment_required');
            }
            if (!jobId) throw new Error('automation_job_response_invalid');
            revealClient = createNodeAutomationRevealClient({
              ...clientOptions,
              agentMaterialSource: new agentSdk.HttpAutomationAgentMaterialSource(deployment, jobId, getBearerToken, transport),
            });
            if (!('supportsAgentMaterialSource' in revealClient) || revealClient.supportsAgentMaterialSource !== true) {
              throw new Error('automation_safekey_agent_sdk_update_required');
            }
          } else if (custodyProvider !== undefined && custodyProvider !== 'SAFEKEY_MOBILE') {
            throw new Error('automation_custody_provider_invalid');
          }
          if ('operationContext' in options && options.operationContext !== undefined
            && (!('supportsOperationContext' in revealClient) || revealClient.supportsOperationContext !== true)) {
            throw new Error('automation_context_sdk_update_required');
          }
          failure = undefined;
          const reveal = await revealClient.openReveal(planId, options).catch((error: unknown) => {
            if (failure && error instanceof Error && 'status' in error && error.status === failure.status && Object.isExtensible(error))
              Object.assign(error, { automationOperation: failure.operation });
            throw error;
          });
          const result = await workReveal(reveal).catch(async (error: unknown) => {
            await reveal.close(options.signal?.aborted ? 'CANCELED' : 'ERROR');
            throw error;
          });
          await reveal.close('COMPLETED');
          return result;
        },
      },
    };
    return await work(context);
  } finally {
    if (bearer) {
      try { await jobRequest('automation/jobs/end', bearer); }
      catch { /* The job expires server-side; never mask the reveal result or print a credential. */ }
    }
    bearer = undefined;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
