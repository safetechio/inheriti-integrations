import { expect, it, vi } from 'vitest';

vi.mock('../src/configuration.js', () => ({ CliConfigurationInvalid: class extends Error {} }));
vi.mock('../src/organizations.js', () => ({ OrganizationChoiceRequired: class extends Error {} }));
vi.mock('../src/commands/use.js', () => ({ UsePlanInvalid: class extends Error {} }));

import { messageFor } from '../src/commands/errors.js';

it('maps the exact governance code to safe Business repair guidance', () => {
  const error = Object.assign(new Error('private diagnostic'), {
    details: { error: 'plan_governance_reconfiguration_required', description: 'private diagnostic' },
  });
  const message = messageFor(error, true);
  expect(message).toContain('Update Moderators in Inheriti Business plan settings');
  expect(message).not.toContain('private diagnostic');
});

it('distinguishes intentional maintenance from generic service failure and authentication', () => {
  const maintenance = { status: 503, details: { error: 'SERVICE_MAINTENANCE', description: 'private diagnostic' } };
  expect(messageFor(maintenance, true)).toContain('temporarily unavailable for maintenance');
  expect(messageFor(maintenance, true)).not.toContain('private diagnostic');
  expect(messageFor({ status: 503 }, true)).toContain('plan service is unavailable');
  expect(messageFor({ status: 401, code: 'operator_reauthentication_required' }, true)).toContain('session expired');
});

it('preserves safe guidance, HTTP status and request correlation on a rejected API request', () => {
  const message = messageFor({
    status: 400,
    code: 'plan_governance_reconfiguration_required',
    requestId: 'request-123',
    details: { description: 'private diagnostic' },
  }, true);
  expect(message).toContain('Update Moderators in Inheriti Business plan settings');
  expect(message).toContain('(HTTP 400; request ID: request-123)');
  expect(message).not.toContain('private diagnostic');
});

it.each([undefined, 'automation_private_diagnostic', '__proto__'])('does not expose unknown API errors (%s)', (code) => {
  const error = { status: 400, requestId: 'request-123', code, name: 'private diagnostic',
    message: 'private diagnostic', details: { error: code, description: 'private diagnostic' } };
  expect(messageFor(error, true, 'setup')).toBe(
    'The Inheriti API request failed. Check the command inputs or contact support. (HTTP 400; request ID: request-123)',
  );
});

it.each(['', 'unsafe\nvalue', 'unsafe value', 'a'.repeat(129), 123])('omits invalid request correlation (%s)', (requestId) => {
  expect(messageFor({ status: 400, requestId })).toBe(
    'The Inheriti API request failed. Check the command inputs or contact support. (HTTP 400)',
  );
});

it.each([399, 600, 400.5, '400'])('omits invalid HTTP status (%s)', (status) => {
  expect(messageFor({ status, code: 'private-diagnostic' })).toBe('The command failed.');
});

it('does not echo untrusted denial messages from an HTTP failure', () => {
  expect(messageFor({ status: 403, code: 'governance_denied', message: 'private diagnostic' })).toBe(
    'A participant denied this reveal. Nothing was released. (HTTP 403)',
  );
});

it.each([
  ['session_lock_timed_out', 'exclusive access to the stored session'],
  ['operator_token_expired', 'session expired'],
  ['operator_token_malformed', 'sign-in token is malformed'],
  ['operator_token_issuer_mismatch', 'different issuer'],
  ['operator_token_issuer_unreachable', 'Could not reach the sign-in service'],
  ['operator_token_signature_invalid', 'could not be verified'],
  ['operator_token_signing_key_unknown', 'unknown signing key'],
  ['operator_token_signing_keys_unavailable', 'signing keys are unavailable'],
  ['plaintext_github_actions_rejected', 'Plaintext resolution is unavailable in GitHub Actions'],
  ['consumed_field_missing', 'A requested field was not available'],
  ['member_id_required', 'Pass a member ID'],
  ['member_logs_unavailable', 'No logs are available for that member'],
  ['organization_permission_required', 'do not have permission'],
  ['organization_query_unavailable', 'information is unavailable'],
])('preserves safe guidance for the local error %s', (code, guidance) => {
  const error = Object.assign(new Error('private diagnostic'), { code, details: { description: 'private diagnostic' } });
  expect(messageFor(error, true)).toContain(guidance);
  expect(messageFor(error, true)).not.toContain('private diagnostic');
});
