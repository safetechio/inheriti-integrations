import type { ActiveInstallation, AgentInstallation, InstallationStatusProof } from '../models/agent-installation.js';

export interface InstallationStatusClient {
  check(installation: AgentInstallation, proof: InstallationStatusProof): Promise<ActiveInstallation>;
}
