import { businessAvailabilityCode } from '@safetech/inheriti-elements-core';

export class ApiStatusError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code?: string,
    readonly retryAfterSeconds?: number,
  ) {
    super(message);
    this.name = 'ApiStatusError';
  }
}

export function isAccessDenial(error: unknown, organizationResource = false): boolean {
  return (
    error instanceof ApiStatusError &&
    (error.status === 401 || error.status === 403 || (organizationResource && error.status === 404))
  );
}

export function preferAccessDenial(...errors: Array<Error | null | undefined>): Error | null {
  return errors.find((error) => isAccessDenial(error)) ?? errors.find(Boolean) ?? null;
}

export function availabilityMessage(error: unknown): string | undefined {
  const details = error && typeof error === 'object' ? error as { status?: number | string; code?: string; message?: string } : undefined;
  const parsedStatus = Number(details?.status);
  const status = Number.isInteger(parsedStatus) && parsedStatus > 0 ? parsedStatus : undefined;
  const message = typeof details?.message === 'string' ? details.message : undefined;
  const ipcCode = status === undefined ? message?.match(/(?:^|Error: )(service_maintenance|elements_api_unavailable)$/u)?.[1] : undefined;
  const code = ipcCode ?? businessAvailabilityCode(status, typeof details?.code === 'string' ? details.code : message);
  if (code === 'service_maintenance') return 'Inheriti® Business is undergoing maintenance. Check availability again in a few minutes.';
  if (code === 'elements_api_unavailable') return 'Inheriti® Business is temporarily unavailable. Try again shortly.';
  return undefined;
}
