import { generateKeyPairSync, verify } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { AgentInstallation, CheckAgentInstallationQuery, CheckAgentInstallationQueryHandler, Id, CheckAgentInstallationUseCase, HttpInstallationStatusClient, NodeInstallationIdentity, QueryBus } from '../src/index.js';

const signing = generateKeyPairSync('ed25519');
const wrapping = generateKeyPairSync('rsa', { modulusLength: 2048 });
const identity = new NodeInstallationIdentity(signing.privateKey, wrapping.privateKey);
const query = {
  tenantId: '805c1dbc-86e5-4cb0-9891-154fcfac7de8',
  memberId: '48d0dd2e-cac4-4b61-88b3-5d4b65a12de4',
  installationId: '06453113-73df-43d7-a1ee-e8b5fcb6eddf',
  revision: 2,
};

const installation = new AgentInstallation(new Id(query.tenantId), new Id(query.memberId), new Id(query.installationId), query.revision);

describe('CheckAgentInstallation', () => {
  it('binds the status proof to the installed identity and uses no enrollment credential', async () => {
    const request = vi.fn<typeof fetch>().mockImplementation(async (url, options) => {
      expect(new URL(String(url)).pathname).toBe(`/integrations/v1/safekey-agent-installations/${query.installationId}/status`);
      expect(options?.headers).toEqual({ 'Content-Type': 'application/json' });
      const { signature, observedAt, ...input } = JSON.parse(String(options?.body));
      expect(input).toEqual({ tenantId: query.tenantId, memberId: query.memberId, revision: query.revision });
      const transcript = Buffer.from(JSON.stringify([
        'inheriti.safekey-agent.installation-status.v1', query.tenantId, query.memberId,
        query.installationId, query.revision, observedAt,
      ]));
      expect(verify(null, transcript, signing.publicKey, Buffer.from(signature, 'base64url'))).toBe(true);
      return Response.json({ ok: true, result: { installationId: query.installationId, revision: query.revision, status: 'ACTIVE' } });
    });
    const handler = new CheckAgentInstallationQueryHandler(
      new CheckAgentInstallationUseCase(new HttpInstallationStatusClient('dev', request), identity),
    );

    const bus = new QueryBus();
    bus.register(CheckAgentInstallationQuery, handler);
    await expect(bus.ask(new CheckAgentInstallationQuery(query))).resolves.toEqual({ installationId: query.installationId, revision: query.revision, status: 'ACTIVE' });
  });

  it('rejects unknown or duplicate query registrations', async () => {
    const bus = new QueryBus();
    const request = new CheckAgentInstallationQuery(query);
    await expect(bus.ask(request)).rejects.toThrow('No handler registered for CheckAgentInstallationQuery');

    const handler = { handle: vi.fn().mockResolvedValue({ installationId: query.installationId, revision: 2, status: 'ACTIVE' }) };
    bus.register(CheckAgentInstallationQuery, handler);
    expect(() => bus.register(CheckAgentInstallationQuery, handler)).toThrow('A handler is already registered for CheckAgentInstallationQuery');
  });

  it('rejects a status for another revision and requires HTTPS outside the local harness', async () => {
    expect(() => new HttpInstallationStatusClient('http://business.example' as never)).toThrow('environment');
    const request = vi.fn<typeof fetch>().mockResolvedValue(Response.json({
      ok: true, result: { installationId: query.installationId, revision: query.revision + 1, status: 'ACTIVE' },
    }));
    const useCase = new CheckAgentInstallationUseCase(new HttpInstallationStatusClient('dev', request), identity);
    await expect(useCase.execute(installation)).rejects.toThrow('Unexpected installation status response');
  });
});
