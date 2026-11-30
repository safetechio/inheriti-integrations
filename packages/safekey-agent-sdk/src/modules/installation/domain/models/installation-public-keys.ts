export class InstallationPublicKeys {
  constructor(readonly signingPublicKey: string, readonly wrappingPublicKey: string) {
    if (!signingPublicKey || !wrappingPublicKey || signingPublicKey === wrappingPublicKey) {
      throw new Error('Distinct signing and wrapping keys are required.');
    }
  }
}
