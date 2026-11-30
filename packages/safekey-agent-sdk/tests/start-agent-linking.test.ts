import { constants, createHash, generateKeyPairSync, publicEncrypt, verify } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';

import {
  AgentEnrollment, CommandBus, EnrollmentChallenge, EnrollmentReview, Id, NodeEnrollmentProofProvider,
  NodeInstallationIdentity,
  StartAgentLinkingCommand,
  StartAgentLinkingCommandHandler,
  StartAgentLinkingUseCase,
} from '../src/index.js';
import type { LinkingClient } from '../src/index.js';

const enrollmentId = Id.generate();
const signing = generateKeyPairSync('ed25519');
const wrapping = generateKeyPairSync('rsa', { modulusLength: 2048 });
const identity = new NodeInstallationIdentity(signing.privateKey, wrapping.privateKey);
const transcriptFields = [
  'inheriti.safekey-agent.enrollment.v1',
  enrollmentId,
  '805c1dbc-86e5-4cb0-9891-154fcfac7de8',
  null,
  identity.fingerprints.signing,
  identity.fingerprints.wrapping,
  Buffer.alloc(32, 2).toString('base64url'),
];
const transcript = Buffer.from(JSON.stringify(transcriptFields));
const wrappingSecret = Buffer.alloc(32, 1);
const ciphertext = publicEncrypt({
  key: wrapping.publicKey,
  padding: constants.RSA_PKCS1_OAEP_PADDING,
  oaepHash: 'sha256',
  oaepLabel: createHash('sha256').update(transcript).digest(),
}, wrappingSecret);

const target = new AgentEnrollment(new Id(enrollmentId), 'Automation store');

function client(): { start: ReturnType<typeof vi.fn<LinkingClient['start']>>; prove: ReturnType<typeof vi.fn<LinkingClient['prove']>> } {
  return {
    start: vi.fn<LinkingClient['start']>().mockResolvedValue(new EnrollmentChallenge(
      target.id, transcript.toString('base64url'), ciphertext.toString('base64url'), new Date(Date.now() + 60_000),
    )),
    prove: vi.fn<LinkingClient['prove']>().mockResolvedValue(new EnrollmentReview(
      target.id, '12345678', new Date(Date.now() + 60_000),
    )),
  };
}

function link(transport: LinkingClient) {
  const useCase = new StartAgentLinkingUseCase(transport, new NodeEnrollmentProofProvider(identity));
  const commandBus = new CommandBus();
  commandBus.register(StartAgentLinkingCommand, new StartAgentLinkingCommandHandler(useCase));
  return commandBus.execute(new StartAgentLinkingCommand({ id: enrollmentId, label: target.label }));
}

describe('StartAgentLinkingCommandHandler', () => {
  it('proves both keys and sends no private key material', async () => {
    const transport = client();
    const result = await link(transport);

    expect(result.comparisonCode).toBe('12345678');
    expect(transport.start).toHaveBeenCalledWith(target, identity.publicKeys);
    expect(JSON.stringify(transport.start.mock.calls)).not.toContain('PRIVATE KEY');
    expect(JSON.stringify(identity)).toBe('{}');
    const [id, proof] = transport.prove.mock.calls[0]!;
    expect(id.value).toBe(enrollmentId);
    expect(verify(null, transcript, signing.publicKey, Buffer.from(proof.signature, 'base64url'))).toBe(true);
    expect(Buffer.from(proof.wrappingProof, 'base64url'))
      .toEqual(createHash('sha256').update(transcript).update(wrappingSecret).digest());
  });

  it.each([
    { expiresAt: new Date(0) },
    { wrappingChallenge: 'not base64url' },
    { signingChallenge: Buffer.from(JSON.stringify(['another-purpose'])).toString('base64url') },
    { signingChallenge: Buffer.from(JSON.stringify(transcriptFields, null, 2)).toString('base64url') },
    { signingChallenge: Buffer.from(JSON.stringify([...transcriptFields.slice(0, 4), 'other-key', ...transcriptFields.slice(5)])).toString('base64url') },
    { wrappingChallenge: publicEncrypt({
      key: wrapping.publicKey, padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha256',
    }, wrappingSecret).toString('base64url') },
  ])('rejects an invalid challenge before requesting a proof', async overrides => {
    const transport = client();
    const challenge = await transport.start(target, identity.publicKeys);
    transport.start.mockResolvedValue(new EnrollmentChallenge(
      challenge.id, overrides.signingChallenge ?? challenge.signingChallenge,
      overrides.wrappingChallenge ?? challenge.wrappingChallenge, overrides.expiresAt ?? challenge.expiresAt,
    ));
    const sign = vi.spyOn(identity, 'signChallenge');

    await expect(link(transport)).rejects.toThrow();

    expect(sign).not.toHaveBeenCalled();
    expect(transport.prove).not.toHaveBeenCalled();
  });
});
