import { copyFile, mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { constants } from 'node:fs';
import { request } from 'node:http';
import { dirname, resolve, sep } from 'node:path';
import { parseArgs } from 'node:util';
import type { Terminal } from '../output.js';
import { SafeKeyAgentPolicyCommand } from './safekey-agent-policy.js';
import { SafeKeyAgentSetupCommand } from './safekey-agent-setup.js';

const vendorPathPattern = /^file:vendor\/(safetech-safekey-agent-sdk-\d+\.\d+\.\d+(?:-[A-Za-z0-9.-]+)?(?:\+[A-Za-z0-9.-]+)?\.tgz)$/u;
const maxTokenLength = 4096;
const agentStatuses = ['starting', 'unlinked', 'ready', 'degraded', 'stopped'];
const tokenPattern = /^[A-Za-z0-9_-]{43}$/u;

export class SafeKeyAgentCommand {
  static async execute(
    argv: readonly string[],
    terminal: Terminal,
    usage: string,
    bundle: URL,
    input = process.stdin,
  ): Promise<number> {
    const [verb, ...args] = argv;
    if (verb === 'setup') return await SafeKeyAgentSetupCommand.execute(args, terminal, usage);
    if (verb === 'policy') return await SafeKeyAgentPolicyCommand.execute(args, terminal, usage);
    if (verb === 'init' && args.length === 1 && args[0] && !args[0].startsWith('-')) {
      return await this.init(args[0], terminal, bundle);
    }
    if (verb !== 'link' && verb !== 'status') {
      terminal.writeError(usage);
      return 1;
    }
    let options;
    try {
      options = parseArgs({ args, options: {
        url: { type: 'string' }, 'enrollment-id': { type: 'string' }, label: { type: 'string' },
        'operator-token-file': { type: 'string' },
      } }).values;
    } catch {
      terminal.writeError(usage);
      return 1;
    }
    const url = this.loopbackEndpoint(options.url, verb);
    const id = options['enrollment-id'];
    const label = options.label;
    const operatorFile = options['operator-token-file'];
    if (!url || (verb === 'link' ? !id || !label?.trim() || !operatorFile : id !== undefined || label !== undefined || operatorFile !== undefined)) {
      terminal.writeError(usage);
      return 1;
    }

    try {
      if (verb === 'link' && id && operatorFile && label) {
        const code = await this.presentEnrollment(url, id, label, operatorFile, () => this.readEnrollmentToken(input, terminal));
        terminal.write(`Comparison code: ${code}`);
      } else {
        const result = await this.localRequest(url);
        if (typeof result !== 'object' || result === null || !('status' in result) || typeof result.status !== 'string' || !agentStatuses.includes(result.status) ||
            !('ready' in result) || result.ready !== (result.status === 'ready')) throw new Error();
        const status: { status: string; ready: boolean; lastFailure?: unknown } = { status: result.status, ready: result.ready };
        if (result.status === 'degraded' && 'lastFailure' in result) {
          const { readAgentFailureDiagnostic } = await import('@safetech/safekey-agent-sdk');
          status.lastFailure = readAgentFailureDiagnostic(result.lastFailure);
        }
        terminal.write(JSON.stringify(status));
      }
      return 0;
    } catch {
      terminal.writeError(verb === 'link' ? 'Could not link the local SafeKey Agent. Check the agent URL, operator token file, and enrollment details.' : 'Could not read the local SafeKey Agent status. Check that the agent is running and the URL is correct.');
      return 1;
    }
  }

  static async presentEnrollment(url: URL, id: string, label: string, operatorFile: string, readToken: () => Promise<string>): Promise<string> {
    const { Id } = await import('@safetech/safekey-agent-sdk');
    new Id(id);
    const file = await stat(operatorFile);
    if (!file.isFile() || file.size > maxTokenLength) throw new Error();
    const operatorToken = (await readFile(operatorFile, 'utf8')).trim();
    if (!/^[0-9a-f]{64}$/u.test(operatorToken)) throw new Error();
    const token = await readToken();
    const result = await this.localRequest(url, { body: JSON.stringify({ id, label, token }), operatorToken });
    if (typeof result !== 'object' || result === null || !('id' in result) || result.id !== id || !('comparisonCode' in result) ||
        typeof result.comparisonCode !== 'string' || !/^\d{8}$/u.test(result.comparisonCode) ||
        !('expiresAt' in result) || typeof result.expiresAt !== 'string' || !Number.isFinite(Date.parse(result.expiresAt))) throw new Error();
    return result.comparisonCode;
  }

  private static async localRequest(url: URL, enrollment?: { body: string; operatorToken: string }): Promise<unknown> {
    // A direct connection prevents proxy settings from receiving local enrollment credentials.
    return await new Promise((resolve, reject) => {
      const req = request(url, {
        agent: false,
        method: enrollment ? 'POST' : 'GET',
        signal: AbortSignal.timeout(15_000),
        ...(enrollment && { headers: {
          'content-type': 'application/json',
          'content-length': Buffer.byteLength(enrollment.body),
          authorization: `Bearer ${enrollment.operatorToken}`,
        } }),
      }, async (response) => {
        try {
          if ((response.statusCode ?? 0) < 200 || (response.statusCode ?? 0) > 299) throw new Error();
          let body = '';
          for await (const chunk of response) {
            body += String(chunk);
            if (body.length > 4096) throw new Error();
          }
          resolve(JSON.parse(body));
        } catch (error) {
          response.destroy();
          reject(error);
        }
      });
      req.once('error', reject);
      req.end(enrollment?.body);
    });
  }

  static loopbackEndpoint(value: string | undefined, verb: 'link' | 'status'): URL | undefined {
    if (!value) return undefined;
    try {
      const url = new URL(value);
      if (url.protocol !== 'http:' || !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) ||
          url.username || url.password || url.pathname !== '/' || url.search || url.hash) return undefined;
      if (url.hostname === 'localhost') url.hostname = '127.0.0.1';
      url.pathname = `/${verb}`;
      return url;
    } catch {
      return undefined;
    }
  }

  private static async init(directory: string, terminal: Terminal, bundle: URL): Promise<number> {
    const target = resolve(directory);
    try {
      const starter = JSON.parse(await readFile(new URL('safekey-agent-starter.json', bundle), 'utf8'));
      const dependency: unknown = JSON.parse(starter['package.json']).dependencies?.['@safetech/safekey-agent-sdk'];
      if (typeof dependency !== 'string') throw new Error();
      const sdkTarball = vendorPathPattern.exec(dependency)?.[1];
      if (dependency.startsWith('file:') && !sdkTarball) throw new Error();
      const sdk = sdkTarball && new URL(encodeURIComponent(sdkTarball), bundle);
      if (sdk && !(await stat(sdk)).isFile()) throw new Error();
      const entries = Object.entries<unknown>(starter);
      const files = entries.map(([name, contents]) => {
        const file = resolve(target, name);
        if (!file.startsWith(`${target}${sep}`) || typeof contents !== 'string') throw new Error();
        return { file, contents };
      });
      await mkdir(target, { mode: 0o700 });
      for (const { file, contents } of files) {
        await mkdir(dirname(file), { recursive: true });
        await writeFile(file, contents, { flag: 'wx' });
      }
      if (sdk && sdkTarball) {
        await mkdir(resolve(target, 'vendor'), { recursive: true });
        await copyFile(sdk, resolve(target, 'vendor', sdkTarball), constants.COPYFILE_EXCL);
      }
      terminal.write('Created the SafeKey Agent starter. Open its README.md for setup instructions.');
      return 0;
    } catch (error) {
      terminal.writeError((error as NodeJS.ErrnoException)?.code === 'EEXIST'
        ? 'SafeKey Agent starter requires a new destination directory.' : 'Could not create the SafeKey Agent starter. Check the CLI package and destination.');
      return 1;
    }
  }

  private static async readEnrollmentToken(input: typeof process.stdin, terminal: Terminal): Promise<string> {
    const hidden = Boolean(input.isTTY);
    const wasRaw = input.isRaw;
    if (hidden) {
      input.setRawMode(true);
      terminal.writeError('Enrollment token (input hidden):');
    }
    let token = '';
    try {
      for await (const chunk of input.iterator({ destroyOnReturn: false })) {
        const value = String(chunk);
        if (hidden && /[\u0003\u001b]/u.test(value)) throw new Error();
        const line = value.search(/[\r\n]/u);
        token += line === -1 ? value : value.slice(0, line);
        if (token.length > maxTokenLength) throw new Error();
        if (line !== -1) break;
      }
      if (!tokenPattern.test(token)) throw new Error();
      return token;
    } finally {
      if (hidden) input.setRawMode(Boolean(wasRaw));
      input.pause();
    }
  }
}
