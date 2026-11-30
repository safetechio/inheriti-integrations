import { Id } from '../../../../shared/domain/models/id.js';
import type { InstallationIdentity } from '../../../installation/domain/services/installation-identity.js';

export class EnrollmentChallenge {
  constructor(
    readonly id: Id,
    readonly signingChallenge: string,
    readonly wrappingChallenge: string,
    readonly expiresAt: Date,
  ) {}

  requireFor(enrollmentId: Id, now: Date): void {
    if (!this.id.equals(enrollmentId)) throw new Error('Unexpected installation challenge.');
    if (!Number.isFinite(this.expiresAt.getTime()) || this.expiresAt <= now) {
      throw new Error('Installation challenge expired.');
    }
  }

  requireProofOf(
    purpose: string, enrollmentId: Id, keys: InstallationIdentity['fingerprints'], expected: InstallationIdentity['fingerprints'],
  ): void {
    if (purpose !== 'inheriti.safekey-agent.enrollment.v1' || !this.id.equals(enrollmentId)
      || keys.signing !== expected.signing || keys.wrapping !== expected.wrapping) {
      throw new Error('Invalid enrollment transcript.');
    }
  }
}
