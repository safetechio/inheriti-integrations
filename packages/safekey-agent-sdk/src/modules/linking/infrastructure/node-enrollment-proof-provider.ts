import { Id } from '../../../shared/domain/models/id.js';
import { Buffer } from 'node:buffer';

import type { EnrollmentProofProvider } from '../domain/services/enrollment-proof-provider.js';
import { EnrollmentProof } from '../domain/models/enrollment-proof.js';
import type { InstallationIdentity } from '../../installation/domain/services/installation-identity.js';
import type { EnrollmentChallenge } from '../domain/models/enrollment-challenge.js';


export class NodeEnrollmentProofProvider implements EnrollmentProofProvider {
  constructor(private readonly identity: InstallationIdentity) {}

  get publicKeys() { return this.identity.publicKeys; }

  async provePossession(challenge: EnrollmentChallenge): Promise<EnrollmentProof> {
    const signingChallenge = this.decodeChallenge(challenge.signingChallenge);
    const wrappingChallenge = this.decodeChallenge(challenge.wrappingChallenge);
    const transcript = this.parseTranscript(signingChallenge);
    challenge.requireProofOf(transcript.purpose, transcript.enrollmentId, transcript.keys, this.identity.fingerprints);

    const wrappingProof = await this.identity.proveWrappingChallenge(wrappingChallenge, signingChallenge);
    const signature = await this.identity.signChallenge(signingChallenge);
    return new EnrollmentProof(Buffer.from(signature).toString('base64url'), Buffer.from(wrappingProof).toString('base64url'));
  }

  private decodeChallenge(value: string): Uint8Array {
    if (!/^[A-Za-z0-9_-]{1,8192}$/.test(value)) {
      throw new Error('Invalid installation challenge.');
    }
    const bytes = Buffer.from(value, 'base64url');
    if (bytes.toString('base64url') !== value) {
      throw new Error('Invalid installation challenge.');
    }
    return bytes;
  }

  private parseTranscript(bytes: Uint8Array) {
    let text: string;
    let parts: unknown;
    try {
      text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
      parts = JSON.parse(text);
    } catch {
      throw new Error('Invalid enrollment transcript.');
    }

    if (!Array.isArray(parts) || parts.length !== 7 || JSON.stringify(parts) !== text) {
      throw new Error('Invalid enrollment transcript.');
    }

    const [purpose, enrollmentId, organizationId, memberId, signingFingerprint, wrappingFingerprint, nonce] = parts;
    if (
      typeof purpose !== 'string' || typeof enrollmentId !== 'string' ||
      typeof organizationId !== 'string' ||
      (memberId !== null && typeof memberId !== 'string') ||
      typeof signingFingerprint !== 'string' || typeof wrappingFingerprint !== 'string' ||
      typeof nonce !== 'string' || this.decodeChallenge(nonce).length !== 32
    ) {
      throw new Error('Invalid enrollment transcript.');
    }

    new Id(organizationId);
    if (memberId !== null) new Id(memberId);
    return { purpose, enrollmentId: new Id(enrollmentId), keys: { signing: signingFingerprint, wrapping: wrappingFingerprint } };
  }

}
