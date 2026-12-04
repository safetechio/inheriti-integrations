import type { AgentFailureDiagnostic } from '../shared/infrastructure/agent-http-error.js';
import type { SafeKeyAgentEnvironment } from '../shared/infrastructure/safekey-agent-deployment.js';
import type { CustodyClaimPrimitives } from '../modules/custody/domain/models/custody-claim-primitives.js';
import type { OrganizationKeyClaimStatus } from '../modules/custody/domain/models/organization-key-claim.js';
import type { CustodyStore } from '../modules/custody/domain/repositories/custody-store.js';
import type { CustodyKeyProvider } from '../modules/custody/infrastructure/node-custody-encryption.js';
import type { AgentInstallation } from '../modules/installation/domain/models/agent-installation.js';
import type { NodeInstallationIdentity } from '../modules/installation/infrastructure/node-installation-identity.js';
import type { AgentReleaseRequestPrimitives } from '../modules/release/domain/models/agent-release-request.js';

export type SafeKeyAgentPolicyInput =
  | { kind: 'organization-key-custody'; claim: Readonly<CustodyClaimPrimitives>; status: OrganizationKeyClaimStatus; expiresAt: string }
  | { kind: 'release'; request: Readonly<AgentReleaseRequestPrimitives> };

export interface SafeKeyAgentPolicy {
  /** True permits the current operation, false records an explicit denial for new requests, undefined leaves it pending. */
  decide(input: SafeKeyAgentPolicyInput, signal: AbortSignal): boolean | undefined | Promise<boolean | undefined>;
}

export interface SafeKeyAgentOptions {
  environment: SafeKeyAgentEnvironment;
  identity: NodeInstallationIdentity;
  custodyKeyProvider: CustodyKeyProvider;
  loadInstallation: (signal: AbortSignal) => AgentInstallation | undefined | Promise<AgentInstallation | undefined>;
  custodyStore?: CustodyStore;
  custodyDatabasePath?: string;
  policy?: SafeKeyAgentPolicy;
  pollIntervalMs?: number;
  fetch?: typeof fetch;
}

export interface SafeKeyAgentHealth {
  status: 'starting' | 'unlinked' | 'ready' | 'degraded' | 'stopped';
  ready: boolean;
  lastFailure?: AgentFailureDiagnostic;
}

export const deferAgentWork: SafeKeyAgentPolicy = { decide: () => undefined };
