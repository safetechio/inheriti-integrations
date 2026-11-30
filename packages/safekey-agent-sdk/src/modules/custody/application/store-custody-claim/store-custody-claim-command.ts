import { Command } from '../../../../shared/domain/models/command.js';
import type { CustodyClaimPrimitives } from '../../domain/models/custody-claim-primitives.js';

export class StoreCustodyClaimCommand extends Command {
  readonly #material: Uint8Array | undefined;

  constructor(readonly identity: CustodyClaimPrimitives, material?: Uint8Array) {
    super();
    this.#material = material;
  }

  get material(): Uint8Array | undefined { return this.#material; }
}
