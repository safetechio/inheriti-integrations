import { businessAvailabilityError } from '@safetech/inheriti-elements-core';
import { messageFor } from './errors.js';
import { createHash, createPrivateKey, createPublicKey, randomBytes } from 'node:crypto';
import { link, lstat, readFile, rename, stat, unlink, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { parseArgs } from 'node:util';
import type { Terminal } from '../output.js';
import { FileOperatorSessionStore, SessionStoreUnreadable } from '../session-store.js';
import { SafeKeyAgentCommand } from './safekey-agent.js';

interface BusinessSession {
  apiUrl: string;
  organizationId: string;
  organizationName?: string;
  environment: 'TEST' | 'LIVE';
  getBearerToken: () => Promise<string | undefined>;
  fetchImpl?: typeof fetch;
}

interface InstallationScope {
  tenantId: string;
  memberId: string;
  installationId: string;
  revision: number;
}

export class SafeKeyAgentEnrollmentCommand {
  static async execute(
    argv: readonly string[],
    terminal: Terminal,
    usage: string,
    session: BusinessSession,
    confirm = SafeKeyAgentEnrollmentCommand.readComparisonCode,
  ): Promise<number> {
    const options = this.options(argv);
    if (!options) {
      terminal.writeError(usage);
      return 1;
    }
    if (options.enrolling && !terminal.interactive) {
      terminal.writeError('Enrollment requires an interactive terminal to verify the SafeKey Agent.');
      return 1;
    }

    let recoverableMember: string | undefined;
    let linkConfirmed = false;
    let cancelEnrollment: (() => Promise<unknown>) | undefined;
    try {
      const { Id } = await import('@safetech/safekey-agent-sdk');
      const tenantId = new Id(session.organizationId).value;
      const memberId = options.memberId ? new Id(options.memberId).value : Id.generate();
      const data = await stat(options.dataDirectory).catch((error: NodeJS.ErrnoException) => {
        if (error.code === 'ENOENT') return;
        throw error;
      });
      if (!data?.isDirectory()) throw new EnrollmentRequestError('Prepare the persistent Agent data directory before installing.');
      const path = resolve(options.dataDirectory, 'installation.json');
      const fingerprint = await this.fingerprint(options.wrappingKey);
      const command = new SafeKeyAgentEnrollmentCommand(session, tenantId);
      await new FileOperatorSessionStore(path).withExclusiveAccess(async () => {
        const existing = await this.readInstallation(path);
        this.requireMatchingMember(existing, tenantId, memberId);
        if (options.enrolling) {
          const enrollmentId = Id.generate();
          const installationId = Id.generate();
          const token = randomBytes(32).toString('base64url');
          await command.request('/enrollments', {
            id: enrollmentId,
            invitationProof: createHash('sha256').update(token).digest('hex'),
            ...(options.memberId ? { memberId } : {}),
          });
          cancelEnrollment = () => command.request(`/enrollments/${enrollmentId}`, undefined, 'DELETE');
          const expectedCode = await SafeKeyAgentCommand.presentEnrollment(
            options.url, enrollmentId, options.label, options.operatorToken, async () => token,
          );
          const candidate = await command.request(`/enrollments/${enrollmentId}`);
          if (candidate.id !== enrollmentId || candidate.status !== 'PROVED' ||
              (candidate.candidate as { wrappingFingerprint?: unknown } | undefined)?.wrappingFingerprint !== fingerprint) {
            throw new EnrollmentRequestError('Business returned a different Agent verification key. Check the wrapping key on the trusted Agent host.');
          }
          const organization = session.organizationName?.replace(/[\u0000-\u001f\u007f]/gu, '').trim();
          terminal.write(`Organisation: ${organization ? `${organization} (${tenantId})` : tenantId}`);
          terminal.write(`SafeKey Agent: ${options.label}`);
          terminal.write(`SafeKey Agent public key fingerprint verified: ${fingerprint}`);
          terminal.write(`Comparison code from the Agent: ${expectedCode}`);
          const comparisonCode = await confirm();
          if (comparisonCode !== expectedCode) throw new EnrollmentRequestError('The comparison code did not match. The Agent was not linked.');
          cancelEnrollment = undefined;
          recoverableMember = memberId;
          await command.request(`/enrollments/${enrollmentId}/confirm`, {
            memberId, installationId, comparisonCode, name: options.label,
          });
          linkConfirmed = true;
          const installed = await command.currentInstallation(memberId, fingerprint);
          if (installed.installationId !== installationId) throw new EnrollmentRequestError('Business returned a different installation.');
          await this.saveInstallation(path, installed);
        } else {
          await this.saveInstallation(path, await command.currentInstallation(memberId, fingerprint));
        }
      });
      terminal.write(`Saved installation.json for service member ${memberId}.`);
      terminal.write('Installation configuration saved. Runtime readiness and overall provisioning have not been verified.');
      return 0;
    } catch (error) {
      await cancelEnrollment?.().catch(() => undefined);
      terminal.writeError(error instanceof EnrollmentRequestError ? error.message :
        error instanceof SessionStoreUnreadable && error.code === 'session_lock_timed_out'
          ? 'Another SafeKey Agent installation command is using this data directory.' :
        'Could not finish SafeKey Agent enrollment or save its installation. Check the Agent, its keys and the data directory.');
      if (recoverableMember) {
        if (linkConfirmed) {
          terminal.writeError(`Business confirmed the link. The local configuration could not be verified. Recover it with safekey-agent install and member ID ${recoverableMember}.`);
        } else if (!(error instanceof EnrollmentRequestRejected)) {
          terminal.writeError(`The link outcome is unconfirmed. Verify the intended Agent installation for member ID ${recoverableMember} in Business before repeating enrollment. If confirmed, recover the local configuration with safekey-agent install.`);
        }
      }
      return 1;
    }
  }

  private constructor(private readonly session: BusinessSession, private readonly tenantId: string) {}

  private static options(argv: readonly string[]) {
    const [verb, ...args] = argv;
    try {
      const { positionals, values } = parseArgs({ args, allowPositionals: true, options: {
        url: { type: 'string' }, label: { type: 'string' }, replace: { type: 'string' }, member: { type: 'string' },
        'operator-token-file': { type: 'string' }, 'wrapping-key-file': { type: 'string' }, 'data-dir': { type: 'string' },
      } });
      const [directory] = positionals;
      if (positionals.length !== 1 || !directory?.trim()) return;
      if (values['data-dir'] !== undefined && !values['data-dir'].trim()) return;
      const dataDirectory = values['data-dir'] ?? resolve(directory, 'data');
      const wrappingKey = values['wrapping-key-file'] ?? resolve(directory, 'keys/wrapping.pem');
      if (verb === 'install' && values.member && Object.keys(values).every(key => ['member', 'wrapping-key-file', 'data-dir'].includes(key))) {
        return { enrolling: false as const, dataDirectory, memberId: values.member, wrappingKey };
      }
      if (verb !== 'enroll' || values.member !== undefined) return;
      const url = SafeKeyAgentCommand.loopbackEndpoint(values.url, 'link');
      const label = values.label?.trim();
      if (!url || !label || label.length > 120 || /[\u0000-\u001f\u007f]/u.test(label) || values.replace === '') return;
      return {
        enrolling: true as const, dataDirectory, memberId: values.replace, wrappingKey, url, label,
        operatorToken: values['operator-token-file'] ?? resolve(directory, 'keys/operator-token'),
      };
    } catch {
      return;
    }
  }

  private async request(
    path: string,
    body?: unknown,
    method = body === undefined ? 'GET' : 'POST',
  ): Promise<Record<string, unknown>> {
    const token = await this.session.getBearerToken();
    if (!token) throw new EnrollmentRequestRejected('Sign in before managing SafeKey Agents.');
    const url = new URL(`v1/safekey-agent${path}`, this.session.apiUrl);
    const response = await (this.session.fetchImpl ?? globalThis.fetch)(url, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        'x-organization-id': this.tenantId,
        'x-elements-environment': this.session.environment,
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      redirect: 'error',
      signal: AbortSignal.timeout(15_000),
    });
    if (response.status === 401) throw new EnrollmentRequestRejected('Sign in before managing SafeKey Agents.');
    if (response.status === 402) throw new EnrollmentRequestRejected('Check the organisation subscription in Inheriti® Business.');
    if (response.status === 403 || response.status === 404) throw new EnrollmentRequestRejected('Check the organisation and your SafeKey Agent administration permissions.');
    if (!response.ok) {
      const availability = await businessAvailabilityError(response);
      throw new EnrollmentRequestError(availability ? messageFor(availability, true) : 'Inheriti® Business could not complete the SafeKey Agent request.');
    }
    const payload: unknown = await response.json();
    if (!this.record(payload) || payload.ok !== true) throw new Error();
    if (method !== 'GET') return {};
    if (!this.record(payload.result)) throw new Error();
    return payload.result;
  }

  private record(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
  }

  private async currentInstallation(memberId: string, fingerprint: string): Promise<InstallationScope> {
    const current = await this.request(`/members/${memberId}/installation`);
    if (current.memberId !== memberId || current.wrappingFingerprint !== fingerprint ||
        (current.status !== 'ACTIVE' && current.status !== 'PAUSED') || typeof current.id !== 'string' ||
        typeof current.revision !== 'number' || !Number.isSafeInteger(current.revision) || current.revision < 1) {
      throw new EnrollmentRequestError('The current installation does not match the keys on this Agent host.');
    }
    const { Id } = await import('@safetech/safekey-agent-sdk');
    return { tenantId: this.tenantId, memberId, installationId: new Id(current.id).value, revision: current.revision };
  }

  private static async fingerprint(file: string): Promise<string> {
    const keyFile = await stat(file);
    if (!keyFile.isFile() || keyFile.size > 16 * 1024) throw new Error();
    const publicKey = createPublicKey(createPrivateKey(await readFile(file)));
    return createHash('sha256').update(publicKey.export({ type: 'spki', format: 'der' })).digest('hex');
  }

  private static async readInstallation(path: string): Promise<InstallationScope | undefined> {
    const file = await lstat(path).catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') return;
      throw error;
    });
    if (!file) return;
    if (!file.isFile() || file.size > 4096) throw new Error();
    const value = JSON.parse(await readFile(path, 'utf8')) as InstallationScope;
    const { Id } = await import('@safetech/safekey-agent-sdk');
    new Id(value.tenantId);
    new Id(value.memberId);
    new Id(value.installationId);
    if (!Number.isSafeInteger(value.revision) || value.revision < 1) throw new Error();
    return value;
  }

  private static requireMatchingMember(existing: InstallationScope | undefined, tenantId: string, memberId: string): void {
    if (existing && (existing.tenantId !== tenantId || existing.memberId !== memberId)) {
      throw new EnrollmentRequestError('The Agent data directory belongs to a different organisation or service member.');
    }
  }

  private static async saveInstallation(path: string, installation: InstallationScope): Promise<void> {
    const temporary = `${path}.${randomBytes(12).toString('hex')}.tmp`;
    try {
      const existing = await this.readInstallation(path);
      this.requireMatchingMember(existing, installation.tenantId, installation.memberId);
      if (existing && existing.revision >= installation.revision) {
        if (existing.revision === installation.revision && existing.installationId === installation.installationId) return;
        throw new EnrollmentRequestError('The Agent already has a newer or different installation configuration.');
      }
      await writeFile(temporary, JSON.stringify(installation, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
      if (existing) await rename(temporary, path);
      else await link(temporary, path);
    } finally {
      try { await unlink(temporary); }
      catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
    }
  }

  private static async readComparisonCode(): Promise<string> {
    const input = createInterface({ input: process.stdin, output: process.stderr });
    try {
      return (await input.question('Enter the eight-digit code to confirm this Agent: ')).trim();
    } finally {
      input.close();
    }
  }
}

class EnrollmentRequestError extends Error {}
class EnrollmentRequestRejected extends EnrollmentRequestError {}
