export type BusinessAvailabilityCode = 'service_maintenance' | 'elements_api_unavailable';
export type BusinessAvailabilityFailure = Error & { code: BusinessAvailabilityCode; status: number; requestId?: string; retryAfterSeconds?: number };

export function businessAvailabilityCode(status: number | undefined, code?: string): BusinessAvailabilityCode | undefined {
  if (status === 503 && (code === 'SERVICE_MAINTENANCE' || code === 'service_maintenance')) return 'service_maintenance';
  if (status === undefined || !Number.isInteger(status) || status < 500 || status >= 600) return undefined;
  if (typeof code !== 'string' || !code || code === `elements_api_request_failed_${status}` || ['service_unavailable', 'internal_server_error', 'bad_gateway', 'gateway_timeout', 'server_error', 'elements_api_unavailable'].includes(code.toLowerCase().replace(/ /gu, '_'))) return 'elements_api_unavailable';
  return undefined;
}

/** Read only stable availability details from a failed Business response. */
export async function businessAvailabilityError(response: Response): Promise<BusinessAvailabilityFailure | undefined> {
  if (response.status < 500 || response.status >= 600) return undefined;
  const body: unknown = response.bodyUsed ? undefined : await response.clone().json().catch(() => undefined);
  const detail = body && typeof body === 'object' ? body as { error?: unknown; retryAfterSeconds?: unknown } : undefined;
  const code = businessAvailabilityCode(response.status, typeof detail?.error === 'string' ? detail.error : undefined);
  if (!code) return undefined;
  const header = response.headers.get('retry-after');
  const retryAfter = header && /^\d+$/u.test(header) ? Number(header) : detail?.retryAfterSeconds;
  const retryAfterSeconds = typeof retryAfter === 'number' && Number.isSafeInteger(retryAfter) && retryAfter >= 0 ? retryAfter : undefined;
  const error: BusinessAvailabilityFailure = Object.assign(new Error(code), { code, status: response.status });
  const requestId = response.headers.get('x-request-id');
  if (requestId) error.requestId = requestId;
  if (retryAfterSeconds !== undefined) error.retryAfterSeconds = retryAfterSeconds;
  return error;
}
