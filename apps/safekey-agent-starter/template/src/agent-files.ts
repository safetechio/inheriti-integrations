import { createPrivateKey, timingSafeEqual } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { AgentInstallation, Id, NodeInstallationIdentity, type CustodyKeyProvider } from '@safetech/safekey-agent-sdk';

export class AgentFiles {
  readonly #dataDirectory = process.env.SAFEKEY_AGENT_DATA_DIR ?? './data';
  readonly #keysDirectory = process.env.SAFEKEY_AGENT_KEYS_DIR ?? './keys';
  readonly #custodyKeyVersion = process.env.SAFEKEY_AGENT_CUSTODY_KEY_VERSION ?? '1';
  readonly #operatorTokenPath = process.env.SAFEKEY_AGENT_OPERATOR_TOKEN_FILE ?? join(this.#keysDirectory, 'operator-token');

  get databasePath(): string { return join(this.#dataDirectory, 'custody.sqlite'); }

  async policy(): Promise<Record<string, unknown> | undefined> {
    return this.readConfigurationFile(process.env.SAFEKEY_AGENT_POLICY_FILE ?? join(this.#dataDirectory, 'policy.json'));
  }

  async isOperator(authorization?: string): Promise<boolean> {
    const supplied = authorization?.match(/^Bearer ([0-9a-f]{64})$/)?.[1];
    if (!supplied) return false;
    const file = await readFile(this.#operatorTokenPath, 'utf8').catch(() => '');
    const expected = file.trim();
    if (!/^[0-9a-f]{64}$/.test(expected)) return false;
    return timingSafeEqual(Buffer.from(supplied, 'hex'), Buffer.from(expected, 'hex'));
  }

  async identity(): Promise<NodeInstallationIdentity> {
    const [signing, wrapping] = await Promise.all([
      readFile(join(this.#keysDirectory, 'signing.pem')),
      readFile(join(this.#keysDirectory, 'wrapping.pem')),
    ]);
    try {
      return new NodeInstallationIdentity(createPrivateKey(signing), createPrivateKey(wrapping));
    } finally {
      signing.fill(0);
      wrapping.fill(0);
    }
  }

  custodyKeys(): CustodyKeyProvider {
    return new MountedCustodyKeys(this.#keysDirectory, this.#custodyKeyVersion);
  }

  async installation(): Promise<AgentInstallation | undefined> {
    const content = await this.readConfigurationFile(join(this.#dataDirectory, 'installation.json'));
    if (content === undefined) return;
    const { tenantId, memberId, installationId, revision } = content;
    if (typeof tenantId !== 'string' || typeof memberId !== 'string' || typeof installationId !== 'string' ||
      typeof revision !== 'number') throw new Error('Invalid installation configuration.');
    return new AgentInstallation(new Id(tenantId), new Id(memberId), new Id(installationId), revision);
  }

  private async readConfigurationFile(path: string): Promise<Record<string, unknown> | undefined> {
    let raw: string;
    try {
      raw = await readFile(path, 'utf8');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return;
      throw error;
    }
    const value: unknown = JSON.parse(raw);
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid Agent configuration.');
    return value as Record<string, unknown>;
  }
}

class MountedCustodyKeys implements CustodyKeyProvider {
  constructor(private readonly directory: string, private readonly version: string) {}

  async current() {
    const key = await this.byVersion(this.version);
    if (!key) throw new Error('Missing current custody key.');
    return { version: this.version, key };
  }

  async byVersion(version: string) {
    if (!/^[A-Za-z0-9_-]{1,40}$/.test(version)) throw new Error('Invalid custody key version.');
    try {
      const key = await readFile(join(this.directory, `custody-${version}.key`));
      if (key.length === 32) return key;
      key.fill(0);
      throw new Error('Custody key must contain 32 bytes.');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return;
      throw error;
    }
  }
}
