import { businessAvailabilityCode } from '@safetech/inheriti-elements-core';
import { getSelectedOrganizationSnapshot } from '@modules/organization/infrastructure/selected-organization-api';
import { ApiStatusError, availabilityMessage } from '@modules/_shared/domain/api-status-error';

/**
 * Renderer-side Business API transport. It forwards every
 * request over the preload bridge to the Electron main process, which holds the
 * operator session and attaches its bearer token. The renderer never sees a token.
 *
 * Typed against the local request and response shape.
 */

export interface HttpRequestLike {
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  path: string;
  query?: Record<string, string | number | boolean | undefined>;
  body?: unknown;
  signal?: AbortSignal;
  returnErrorResponse?: boolean;
}

export interface HttpResponseLike<T = unknown> {
  status: number;
  body: T;
  headers?: Record<string, string | string[] | undefined>;
}

export class ElectronHttpTransport {
  async request<T = unknown>(request: HttpRequestLike): Promise<HttpResponseLike<T>> {
    const bridge = window.inheriti;
    if (!bridge?.api?.request) {
      throw new Error('ELECTRON_BRIDGE_UNAVAILABLE');
    }

    if (request.signal?.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }

    const response = await bridge.api.request({
      method: request.method,
      path: request.path,
      query: request.query,
      body: request.body,
      organizationId: getSelectedOrganizationSnapshot() ?? undefined,
    });

    if (request.signal?.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }

    console.debug('[importer-http]', {
      method: request.method,
      path: request.path,
      status: response.status,
      bodyKind:
        response.body === null
          ? 'null'
          : Array.isArray(response.body)
            ? 'array'
            : typeof response.body,
      hasResult: !!response.body && typeof response.body === 'object' && 'result' in response.body,
    });

    if (!request.returnErrorResponse && (response.status < 200 || response.status >= 300)) {
      const body = response.body as { message?: string; error?: string; retryAfterSeconds?: number } | null;
      const wireCode = typeof body?.error === 'string' ? body.error : undefined;
      const code = businessAvailabilityCode(response.status, wireCode) ?? wireCode;
      const retryHeader = response.headers?.['retry-after'];
      const retryValue = typeof retryHeader === 'string' ? retryHeader : retryHeader?.[0];
      const retry = retryValue && /^\d+$/u.test(retryValue) ? Number(retryValue) : body?.retryAfterSeconds;
      const retryAfterSeconds = typeof retry === 'number' && Number.isSafeInteger(retry) && retry >= 0 ? retry : undefined;
      const message = availabilityMessage({ status: response.status, code }) ?? (typeof body?.message === 'string' ? body.message : wireCode) ?? 'API request failed';
      throw new ApiStatusError(message, response.status, code, retryAfterSeconds);
    }

    return { status: response.status, body: response.body as T, headers: response.headers };
  }
}
