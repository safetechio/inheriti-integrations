import type { InstallationPublicKeys } from '../models/installation-public-keys.js';

export interface InstallationIdentity {
  readonly publicKeys: InstallationPublicKeys;
  readonly fingerprints: { signing: string; wrapping: string };
  signChallenge(bytes: Uint8Array): Promise<Uint8Array>;
  proveWrappingChallenge(ciphertext: Uint8Array, transcript: Uint8Array): Promise<Uint8Array>;
}
