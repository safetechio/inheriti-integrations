import type { InstallationPublicKeys } from '../../../installation/domain/models/installation-public-keys.js';
import type { EnrollmentChallenge } from '../models/enrollment-challenge.js';
import type { EnrollmentProof } from '../models/enrollment-proof.js';

export interface EnrollmentProofProvider {
  readonly publicKeys: InstallationPublicKeys;
  provePossession(challenge: EnrollmentChallenge): Promise<EnrollmentProof>;
}
