import { describe, expect, it } from 'vitest';
import { creationErrorMessage } from '../src/modules/quick-plan/main/creation-error.js';
import { availabilityMessage, sessionErrorMessage, trayMessages as messages } from '../src/messages.js';

describe('creation errors', () => {
  it('distinguishes maintenance from other service failures and session expiry', () => {
    const outage = Object.assign(new Error('SERVICE_MAINTENANCE'), { status: 503, code: 'SERVICE_MAINTENANCE' });
    expect(creationErrorMessage(outage)).toBe(messages.serviceMaintenance);
    expect(sessionErrorMessage(outage, '')).toBe(messages.serviceMaintenance);
    expect(availabilityMessage(new Error("Error invoking remote method 'tray:inbox-conversations': Error: service_maintenance"))).toBe(messages.serviceMaintenance);
    expect(creationErrorMessage(Object.assign(new Error('Unavailable'), { status: 503 }))).toBe(messages.serviceUnavailable);
    expect(creationErrorMessage(Object.assign(new Error('Unauthorized'), { status: 401 }))).toBe(messages.sessionExpired);
  });

  it('preserves safe Core field validation and maps recovery errors', () => {
    expect(creationErrorMessage(new Error('Validation failed at "assets[0].secret.email" → Invalid email')))
      .toContain('assets[0].secret.email');
    expect(creationErrorMessage(new Error('reconciliation_required'))).toBe(messages.reconciliationRequired);
    expect(creationErrorMessage(new Error('plan_storage_context_changed'))).toBe(messages.storageChanged);
    expect(creationErrorMessage(new Error('plan_share_count_invalid'))).toBe(messages.storageSharesInvalid);
    expect(creationErrorMessage(Object.assign(new Error('conflict'), { code: 'team_not_found', status: 403 }))).toBe(messages.teamUnavailable);
    expect(creationErrorMessage(Object.assign(new Error('capacity'), { status: 507 }))).toBe(messages.fileTooLarge);
    expect(creationErrorMessage(new Error('Bearer abc123'))).toBe(messages.retryError);
  });
});
