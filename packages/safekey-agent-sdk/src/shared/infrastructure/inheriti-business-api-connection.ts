import { SafeKeyAgentDeployment, type SafeKeyAgentEnvironment } from './safekey-agent-deployment.js';

export type InheritiBusinessCredential = string | (() => Promise<string>);
type RequestOptions = { token?: InheritiBusinessCredential; signal?: AbortSignal | null };

export class InheritiBusinessApiConnection {
  readonly #origin: string;

  constructor(environment: SafeKeyAgentEnvironment, private readonly request: typeof fetch = fetch) {
    this.#origin = SafeKeyAgentDeployment.businessOrigin(environment);
  }

  get(path: string, options: RequestOptions = {}): Promise<Response> {
    return this.send(path, 'GET', options);
  }

  post(path: string, body: object, options: RequestOptions = {}): Promise<Response> {
    return this.send(path, 'POST', options, body);
  }

  private send(path: string, method: 'GET' | 'POST', { token, signal }: RequestOptions, body?: object): Promise<Response> {
    const url = new URL(path, this.#origin);
    if (url.origin !== this.#origin) throw new Error('Invalid Inheriti Business API endpoint.');
    signal?.throwIfAborted();
    if (typeof token !== 'function') return this.fetch(url, method, signal, body, token);
    return token().then(credential => this.fetch(url, method, signal, body, credential));
  }

  private fetch(url: URL, method: 'GET' | 'POST', signal?: AbortSignal | null, body?: object, credential?: string): Promise<Response> {
    signal?.throwIfAborted();
    if (credential !== undefined && !credential.trim()) throw new Error('An Inheriti Business credential is required.');
    return this.request(url, {
      method,
      headers: {
        ...(body !== undefined && { 'Content-Type': 'application/json' }),
        ...(credential && { Authorization: `Bearer ${credential}` }),
      },
      ...(body !== undefined && { body: JSON.stringify(body) }),
      credentials: 'omit',
      redirect: 'error',
      cache: 'no-store',
      ...(signal !== undefined && { signal }),
    });
  }
}
