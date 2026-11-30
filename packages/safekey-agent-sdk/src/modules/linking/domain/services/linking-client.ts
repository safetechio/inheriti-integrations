import type { Id } from '../../../../shared/domain/models/id.js';
import type { InstallationPublicKeys } from '../../../installation/domain/models/installation-public-keys.js';
import type { AgentEnrollment } from '../models/agent-enrollment.js';
import type { EnrollmentChallenge } from '../models/enrollment-challenge.js';
import type { EnrollmentProof } from '../models/enrollment-proof.js';
import type { EnrollmentReview } from '../models/enrollment-review.js';

export interface LinkingClient {
  start(enrollment: AgentEnrollment, keys: InstallationPublicKeys): Promise<EnrollmentChallenge>;
  prove(enrollmentId: Id, proof: EnrollmentProof): Promise<EnrollmentReview>;
}
