import type { SafeKeyAgentEnvironment } from '../../../shared/infrastructure/safekey-agent-deployment.js';
import { Id } from '../../../shared/domain/models/id.js';
import { InheritiBusinessApiConnection } from '../../../shared/infrastructure/inheriti-business-api-connection.js';
import type { LinkingClient } from '../domain/services/linking-client.js';
import type { AgentEnrollment } from '../domain/models/agent-enrollment.js';
import { EnrollmentChallenge } from '../domain/models/enrollment-challenge.js';
import type { EnrollmentProof } from '../domain/models/enrollment-proof.js';
import { EnrollmentReview } from '../domain/models/enrollment-review.js';
import type { InstallationPublicKeys } from '../../installation/domain/models/installation-public-keys.js';

export class HttpLinkingClient implements LinkingClient {
  readonly #connection: InheritiBusinessApiConnection;
  readonly #token: string;

  constructor(environment: SafeKeyAgentEnvironment, token: string, fetchImpl: typeof fetch = fetch) {
    this.#connection = new InheritiBusinessApiConnection(environment, fetchImpl);
    if (!/^[A-Za-z0-9_-]{43}$/.test(token)) {
      throw new Error('Invalid installation enrollment credential.');
    }
    this.#token = token;
  }

  async start(enrollment: AgentEnrollment, keys: InstallationPublicKeys): Promise<EnrollmentChallenge> {
    const result = await this.post(enrollment.id, 'challenge', { label: enrollment.label, ...keys });
    return new EnrollmentChallenge(
      enrollment.id, this.readString(result, 'signingChallenge', 8192),
      this.readString(result, 'wrappingChallenge', 8192), this.readExpiration(result),
    );
  }

  async prove(id: Id, proof: EnrollmentProof): Promise<EnrollmentReview> {
    const result = await this.post(id, 'proof', { signature: proof.signature, wrappingProof: proof.wrappingProof });
    return new EnrollmentReview(id, this.readString(result, 'comparisonCode', 8), this.readExpiration(result));
  }

  private async post(enrollmentId: Id, action: 'challenge' | 'proof', body: object): Promise<Record<string, unknown>> {
    const path = `/integrations/v1/safekey-agent-enrollments/${enrollmentId}/${action}`;
    let response: Response;
    try {
      response = await this.#connection.post(path, body, { token: this.#token });
    } catch {
      throw new Error('Could not reach Business for installation linking.');
    }
    if (!response.ok) {
      throw new Error(`Installation linking failed (HTTP ${response.status}).`);
    }

    const envelope = this.asRecord(await response.json().catch(() => undefined));
    const result = this.asRecord(envelope.result);
    if (envelope.ok !== true || !enrollmentId.equals(new Id(this.readString(result, 'id', 36)))) {
      throw new Error('Invalid installation linking response.');
    }
    return result;
  }

  private asRecord(value: unknown): Record<string, unknown> {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
      throw new Error('Invalid installation linking response.');
    }
    return value as Record<string, unknown>;
  }

  private readString(record: Record<string, unknown>, field: string, maxLength: number): string {
    const value = record[field];
    if (typeof value !== 'string' || !value || value.length > maxLength) {
      throw new Error('Invalid installation linking response.');
    }
    return value;
  }

  private readExpiration(record: Record<string, unknown>): Date {
    const expiresAt = new Date(this.readString(record, 'expiresAt', 32));
    if (!Number.isFinite(expiresAt.getTime())) {
      throw new Error('Invalid installation linking response.');
    }
    return expiresAt;
  }
}
