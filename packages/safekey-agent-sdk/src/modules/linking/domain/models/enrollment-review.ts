import { Id } from '../../../../shared/domain/models/id.js';

export class EnrollmentReview {
  constructor(readonly id: Id, readonly comparisonCode: string, readonly expiresAt: Date) {
    if (!/^\d{8}$/.test(comparisonCode) || !Number.isFinite(expiresAt.getTime())) {
      throw new Error('Invalid installation review.');
    }
  }

  requireFor(enrollmentId: Id): void {
    if (!this.id.equals(enrollmentId)) throw new Error('Unexpected installation review.');
  }
}
