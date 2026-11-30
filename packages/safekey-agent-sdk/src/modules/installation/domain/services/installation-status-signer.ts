import type { AgentInstallation, InstallationStatusProof } from '../models/agent-installation.js';

export interface InstallationStatusSigner {
  proveInstallationStatus(installation: AgentInstallation, observedAt: Date): Promise<InstallationStatusProof>;
}
