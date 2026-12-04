const operations = [
  'Installation status check',
  'Organisation Key custody request',
  'Release request',
] as const;

const safeCodes = new Set([
  'Bad Request', 'Unauthorized', 'Forbidden', 'Not Found', 'Conflict', 'Too Many Requests',
  'Internal Server Error', 'Bad Gateway', 'Service Unavailable', 'Gateway Timeout',
  'bad_request', 'validation_failed', 'unauthorized', 'forbidden', 'not_found',
  'conflict', 'too_many_requests', 'internal_server_error', 'service_unavailable',
  'safekey_agent_custody_claim_expired', 'safekey_agent_custody_denied', 'safekey_agent_custody_not_available',
  'safekey_agent_installation_denied', 'safekey_agent_release_request_invalid',
]);

type Operation = typeof operations[number];

export interface AgentFailureDiagnostic {
  operation: Operation | 'Agent poll';
  status?: number;
  code?: string;
  requestId?: string;
}

export function readAgentFailureDiagnostic(value: unknown): AgentFailureDiagnostic | undefined {
  if (typeof value !== 'object' || value === null || !('operation' in value)) return undefined;
  const operation = value.operation;
  if (operation !== 'Agent poll' && !operations.some(item => item === operation)) return undefined;
  const diagnostic: AgentFailureDiagnostic = { operation: operation as AgentFailureDiagnostic['operation'] };
  if ('status' in value && typeof value.status === 'number' && Number.isInteger(value.status) &&
    value.status >= 300 && value.status <= 599) diagnostic.status = value.status;
  if ('code' in value && typeof value.code === 'string' && safeCodes.has(value.code)) diagnostic.code = value.code;
  if ('requestId' in value && typeof value.requestId === 'string' &&
    value.requestId.length >= 1 && value.requestId.length <= 128 &&
    !/[^A-Za-z0-9._:-]/u.test(value.requestId)) diagnostic.requestId = value.requestId;
  return diagnostic;
}

export class AgentHttpError extends Error {
  private constructor(readonly diagnostic: AgentFailureDiagnostic) {
    super(`${diagnostic.operation} failed (HTTP ${diagnostic.status}).`);
    this.name = 'AgentHttpError';
  }

  get status(): number | undefined { return this.diagnostic.status; }
  get code(): string | undefined { return this.diagnostic.code; }
  get requestId(): string | undefined { return this.diagnostic.requestId; }

  static async from(response: Response, operation: Operation, body?: unknown): Promise<AgentHttpError> {
    const failure = response.bodyUsed ? body : await response.json().catch(() => undefined);
    const code = typeof failure === 'object' && failure !== null && 'error' in failure ? failure.error : undefined;
    return new AgentHttpError(readAgentFailureDiagnostic({
      operation, status: response.status, code, requestId: response.headers.get('x-request-id'),
    })!);
  }
}
