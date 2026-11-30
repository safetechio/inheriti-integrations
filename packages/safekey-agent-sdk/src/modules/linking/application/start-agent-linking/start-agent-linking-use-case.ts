import type { AgentEnrollment } from '../../domain/models/agent-enrollment.js';
import type { EnrollmentReview } from '../../domain/models/enrollment-review.js';
import type { EnrollmentProofProvider } from '../../domain/services/enrollment-proof-provider.js';
import type { LinkingClient } from '../../domain/services/linking-client.js';
import type { StartAgentLinkingResponse } from './start-agent-linking-response.js';

export class StartAgentLinkingUseCase {
  constructor(
    private readonly client: LinkingClient,
    private readonly proof: EnrollmentProofProvider,
  ) {}

  async execute(enrollment: AgentEnrollment): Promise<StartAgentLinkingResponse> {
    const challenge = await this.client.start(enrollment, this.proof.publicKeys);
    challenge.requireFor(enrollment.id, new Date());

    const review = await this.client.prove(enrollment.id, await this.proof.provePossession(challenge));
    review.requireFor(enrollment.id);
    return this.toResponse(review);
  }

  private toResponse(review: EnrollmentReview): StartAgentLinkingResponse {
    return { id: review.id.value, comparisonCode: review.comparisonCode, expiresAt: review.expiresAt.toISOString() };
  }
}
