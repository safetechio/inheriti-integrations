import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { link, lstat, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import { createServer, type ServerResponse } from 'node:http';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import type { Terminal } from '../output.js';
import { createNativeWindowSession } from '@safetech/inheriti-elements-core/node-base';

const sizeLimit = 65_536;
const emptyPolicy = JSON.stringify({ version: 1, defaultDecision: 'defer', rules: [] }, null, 2) + '\n';
const basicPolicy = JSON.stringify({ version: 1, mode: 'basic' }, null, 2) + '\n';

export class SafeKeyAgentPolicyCommand {
  static async execute(args: readonly string[], terminal: Terminal, usage: string, createWindow = createNativeWindowSession): Promise<number> {
    const options = this.options(args);
    if (!options) {
      terminal.writeError(usage);
      return 1;
    }
    const { action, file, mode } = options;
    const path = resolve(file ?? process.env.SAFEKEY_AGENT_POLICY_FILE ?? resolve(process.env.SAFEKEY_AGENT_DATA_DIR ?? './data', 'policy.json'));
    try {
      if (action === 'validate') {
        const text = await this.read(path);
        if (text === undefined) throw new Error('Policy file is missing.');
        await this.parse(text);
        terminal.write('SafeKey Agent policy is valid.');
        return 0;
      }
      if (action === 'init') await this.initialize(path, mode);
      else {
        if (!terminal.interactive) {
          terminal.writeError('Policy editing requires an interactive terminal and a desktop window.');
          return 1;
        }
        if (!await this.edit(path, terminal, createWindow)) return 1;
      }
      terminal.write(`Saved SafeKey Agent policy to ${path}`);
      return 0;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      terminal.writeError(code === 'EEXIST' ? 'The policy file already exists. Use policy edit to review and update it.'
        : action === 'validate' ? 'Could not validate the SafeKey Agent policy. Check the file path and policy JSON.'
          : 'Could not save the SafeKey Agent policy. Check the path and permissions.');
      return 1;
    }
  }

  static async initialize(path: string, mode: 'basic' | 'advanced' = 'basic'): Promise<void> {
    await this.save(path, undefined, mode === 'basic' ? basicPolicy : emptyPolicy);
  }

  private static options(args: readonly string[]) {
    try {
      const { positionals, values } = parseArgs({ args: [...args], allowPositionals: true, options: { mode: { type: 'string' } } });
      const [action, file, ...rest] = positionals;
      const { mode = 'basic' } = values;
      if ((action !== 'init' && action !== 'edit' && action !== 'validate') || rest.length || file?.startsWith('-')
        || (action !== 'init' && values.mode !== undefined) || (mode !== 'basic' && mode !== 'advanced')) return;
      return { action, file, mode } as const;
    } catch {
      return undefined;
    }
  }

  private static async read(path: string): Promise<string | undefined> {
    const file = await lstat(path).catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') return;
      throw error;
    });
    if (!file) return;
    if (!file.isFile() || file.size > sizeLimit) throw new Error('Invalid policy file.');
    const contents = await readFile(path, 'utf8');
    if (Buffer.byteLength(contents) > sizeLimit) throw new Error('Invalid policy file.');
    return contents;
  }

  private static async parse(text: string): Promise<unknown> {
    const { SafeKeyAgentPolicyDocument } = await import('@safetech/safekey-agent-sdk');
    if (Buffer.byteLength(text) > sizeLimit) throw new Error();
    const policy: unknown = JSON.parse(text);
    SafeKeyAgentPolicyDocument.parse(policy);
    return policy;
  }

  private static async save(path: string, initial: string | undefined, text: string): Promise<void> {
    const policy = await this.parse(text);
    const serialized = JSON.stringify(policy, null, 2) + '\n';
    if (Buffer.byteLength(serialized) > sizeLimit) throw new Error();
    const temporary = `${path}.${randomBytes(12).toString('hex')}.tmp`;
    const lock = `${path}.lock`;
    await writeFile(temporary, serialized, { flag: 'wx', mode: 0o600 });
    try {
      if (initial === undefined) await link(temporary, path);
      else {
        await writeFile(lock, '', { flag: 'wx', mode: 0o600 });
        try {
          if (await this.read(path) !== initial) throw new Error();
          await rename(temporary, path);
        } finally {
          await unlink(lock);
        }
      }
    } finally {
      await unlink(temporary).catch((error: NodeJS.ErrnoException) => {
        if (error.code !== 'ENOENT') throw error;
      });
    }
  }

  private static async edit(path: string, terminal: Terminal, createWindow: typeof createNativeWindowSession): Promise<boolean> {
    const initial = await this.read(path);
    const route = `/${randomBytes(24).toString('hex')}`;
    const csrf = randomBytes(24).toString('hex');
    let finish!: (saved: boolean) => void;
    const outcome = new Promise<boolean>(resolve => { finish = resolve; });
    let origin: string;
    let windowUnavailable = false;
    let saving = false;
    let writing = false;
    let stopped = false;
    let committed = false;
    const server = createServer(async (request, response) => {
      if (!origin || request.headers.host !== new URL(origin).host || request.url !== route) {
        response.writeHead(404).end();
        return;
      }
      if (request.method === 'GET') {
        this.page(response, { text: initial ?? emptyPolicy, csrf });
        return;
      }
      if (request.method !== 'POST' || request.headers.origin !== origin || saving ||
          !request.headers['content-type']?.startsWith('application/x-www-form-urlencoded')) {
        response.writeHead(403).end();
        return;
      }
      saving = true;
      let body = '';
      try {
        for await (const chunk of request.setEncoding('utf8')) {
          body += chunk;
          if (Buffer.byteLength(body) > sizeLimit * 3 + 64) throw new Error();
        }
        const form = new URLSearchParams(body);
        if (form.get('csrf') !== csrf) { response.writeHead(403).end(); return; }
        if (form.has('cancel')) {
          this.page(response, undefined, 'Policy editing canceled.', () => finish(false));
          return;
        }
        const text = form.get('policy');
        if (text === null || Buffer.byteLength(text) > sizeLimit) throw new Error();
        if (stopped) return;
        writing = true;
        try {
          await this.save(path, initial, text);
        } catch {
          if (stopped) { finish(false); return; }
          this.page(response, { text, csrf }, 'Could not save. Check the policy JSON and confirm the file has not changed.');
          return;
        }
        committed = true;
        if (stopped || response.destroyed) { finish(true); return; }
        response.once('close', () => finish(true));
        this.page(response, undefined, 'Policy saved. You can close this window.', () => finish(true));
      } catch {
        response.writeHead(400).end();
      } finally {
        saving = false;
        writing = false;
      }
    });
    const stop = () => {
      stopped = true;
      if (!writing || committed) finish(committed);
    };
    const timeout = setTimeout(stop, 15 * 60_000);
    const window = createWindow(reason => {
      windowUnavailable = reason === 'unavailable';
      stop();
    });
    try {
      server.listen(0, '127.0.0.1');
      await once(server, 'listening');
      const address = server.address();
      if (!address || typeof address === 'string') throw new Error();
      origin = `http://127.0.0.1:${address.port}`;
      process.once('SIGINT', stop);
      terminal.write('Opening the local SafeKey Agent policy editor…');
      window.open(origin + route);
      const saved = await outcome;
      if (saved) window.complete();
      else if (windowUnavailable) terminal.writeError('Local window unavailable. Generate a policy with policy init and edit its JSON.');
      return saved;
    } finally {
      window.close();
      clearTimeout(timeout);
      process.removeListener('SIGINT', stop);
      server.close();
      server.closeAllConnections();
    }
  }

  private static page(response: ServerResponse, form?: { text: string; csrf: string }, notice = '', done?: () => void): void {
    const escaped = form?.text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
    response.writeHead(200, {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
      'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
      'Referrer-Policy': 'same-origin',
      'X-Content-Type-Options': 'nosniff',
    });
    response.end(`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>SafeKey Agent Policy</title>
<style>body{font:1rem system-ui,sans-serif;background:#f5f7fa;color:#171c26;margin:0}main{max-width:54rem;margin:5vh auto;padding:2rem}h1{font-size:2rem}textarea{display:block;box-sizing:border-box;width:100%;min-height:24rem;margin:.6rem 0 1rem;padding:1rem;background:#fff;color:#171c26;border:1px solid #6c7686;border-radius:.5rem;font:1rem monospace}button{font:inherit;padding:.6rem 1rem;border:1px solid #334155;border-radius:.4rem;margin-right:.4rem;cursor:pointer}button:first-of-type{background:#243bfe;color:#fff}p{line-height:1.5}</style>
<main><h1>SafeKey Agent policy</h1>${notice ? `<p role="status">${notice}</p>` : ''}
${form ? `<form method="post"><input type="hidden" name="csrf" value="${form.csrf}"><label for="policy">Policy JSON</label><p>Define matching rules for each stage and choose whether to allow, deny or defer the request.</p><textarea id="policy" name="policy" spellcheck="false" maxlength="${sizeLimit}">${escaped}</textarea><button>Validate and save</button><button name="cancel" value="1" formnovalidate>Cancel</button></form>` : ''}</main></html>`, done);
  }
}
