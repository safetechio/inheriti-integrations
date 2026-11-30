import { Id } from '../../../../shared/domain/models/id.js';

export class AgentInstallation {
  constructor(
    readonly tenantId: Id, readonly memberId: Id, readonly installationId: Id, readonly revision: number,
  ) {
    if (!Number.isSafeInteger(revision) || revision < 1) throw new Error('Invalid installation revision.');
  }

  requireActive(status: ActiveInstallation): void {
    if (!this.installationId.equals(status.installationId) || this.revision !== status.revision) {
      throw new Error('Unexpected installation status response.');
    }
  }
}

export class ActiveInstallation {
  constructor(readonly installationId: Id, readonly revision: number) {
    if (!Number.isSafeInteger(revision) || revision < 1) throw new Error('Invalid installation revision.');
  }
}

export class InstallationStatusProof {
  constructor(readonly observedAt: Date, readonly signature: string) {
    if (!Number.isFinite(observedAt.getTime()) || !signature) throw new Error('Invalid installation status proof.');
  }
}
