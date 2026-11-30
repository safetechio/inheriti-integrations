export class EnrollmentProof {
  constructor(readonly signature: string, readonly wrappingProof: string) {
    if (!signature || !wrappingProof) throw new Error('Installation proof is incomplete.');
  }
}
