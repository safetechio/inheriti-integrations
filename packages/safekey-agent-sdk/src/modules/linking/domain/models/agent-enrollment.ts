import { Id } from '../../../../shared/domain/models/id.js';

export class AgentEnrollment {
  constructor(readonly id: Id, readonly label: string) {
    if (!label.trim() || label.length > 120) throw new Error('An installation label is required.');
  }
}
