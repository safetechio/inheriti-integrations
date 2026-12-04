import { expect, it, vi } from 'vitest';
import { HttpElementsApiPort } from '@safetech/inheriti-client-sdk/node-base';
import { businessAvailabilityCode, businessAvailabilityError } from '../src/business-availability.js';
import { SdkPlanFacade } from '../src/plans.js';
import { createNodeInbox } from '../src/inbox.js';

const page = { items: [], nextCursor: null };
const maintenance = () => Response.json({ status: 503, error: 'SERVICE_MAINTENANCE', description: 'Internal detail', retryAfterSeconds: 300, ok: false }, {
  status: 503, headers: { 'retry-after': '300', 'x-request-id': 'req-1' },
});

it('classifies only intentional structured 503 as maintenance and distinguishes unavailable and authorization errors', () => {
  expect(businessAvailabilityCode(503, 'SERVICE_MAINTENANCE')).toBe('service_maintenance');
  expect(businessAvailabilityCode(503, 'service_maintenance')).toBe('service_maintenance');
  for (const status of [500, 502, 503, 504]) expect(businessAvailabilityCode(status)).toBe('elements_api_unavailable');
  expect(businessAvailabilityCode(503, 'service_unavailable')).toBe('elements_api_unavailable');
  expect(businessAvailabilityCode(503, 'Service Unavailable')).toBe('elements_api_unavailable');
  expect(businessAvailabilityCode(503, 'elements_api_request_failed_503')).toBe('elements_api_unavailable');
  expect(businessAvailabilityCode(Number.NaN)).toBeUndefined();
  expect(businessAvailabilityCode(503, 'other_specific_error')).toBeUndefined();
  expect(businessAvailabilityCode(401, 'SERVICE_MAINTENANCE')).toBeUndefined();
  expect(businessAvailabilityCode(undefined, 'SERVICE_MAINTENANCE')).toBeUndefined();
  expect(businessAvailabilityCode(500, 'SERVICE_MAINTENANCE')).toBeUndefined();
});

it('preserves structured response status, safe retry hint and request ID without consuming the response or copying details', async () => {
  const response = maintenance();
  const failure = await businessAvailabilityError(response);
  expect(failure).toMatchObject({ message: 'service_maintenance', code: 'service_maintenance', status: 503, retryAfterSeconds: 300, requestId: 'req-1' });
  expect(JSON.stringify(failure)).not.toContain('Internal detail');
  expect(response.bodyUsed).toBe(false);
  expect(await response.json()).toMatchObject({ error: 'SERVICE_MAINTENANCE' });
  await expect(businessAvailabilityError(new Response('<html>Gateway</html>', { status: 503 }))).resolves.toMatchObject({ code: 'elements_api_unavailable', status: 503 });
  await expect(businessAvailabilityError(Response.json({ error: 'SERVICE_MAINTENANCE' }, { status: 401 }))).resolves.toBeUndefined();
  await expect(businessAvailabilityError(Response.json({ error: 'SERVICE_MAINTENANCE', retryAfterSeconds: -1 }, { status: 503 }))).resolves.not.toHaveProperty('retryAfterSeconds');
});

it('maps the released SDK plan errors and permits the next explicit read to recover', async () => {
  const transport = vi.fn<typeof fetch>().mockResolvedValueOnce(maintenance())
    .mockResolvedValueOnce(new Response('<html>Unavailable</html>', { status: 503, headers: { 'x-request-id': 'req-edge' } }))
    .mockRejectedValueOnce(new TypeError('offline'))
    .mockResolvedValueOnce(Response.json({ ok: false, error: 'unauthorized' }, { status: 401 }))
    .mockResolvedValueOnce(Response.json({ ok: true, result: page }));
  const api = new HttpElementsApiPort('https://business.test/integrations/', 'TEST', async () => 'token', transport, { organizationId: 'org-1' });
  const plans = new SdkPlanFacade(api);
  await expect(plans.listPlans()).rejects.toMatchObject({ code: 'service_maintenance', status: 503, requestId: 'req-1' });
  await expect(plans.listPlans()).rejects.toMatchObject({ code: 'elements_api_unavailable', status: 503, requestId: 'req-edge' });
  await expect(plans.listPlans()).rejects.toMatchObject({ code: 'plan_request_failed' });
  await expect(plans.listPlans()).rejects.toMatchObject({ code: 'operator_reauthentication_required', status: 401 });
  await expect(plans.listPlans()).resolves.toEqual(page);
  expect(transport).toHaveBeenCalledTimes(5);
});

it('keeps the real SDK inbox error available to hosts and does not replay a mutation', async () => {
  const transport = vi.fn<typeof fetch>().mockResolvedValueOnce(maintenance()).mockResolvedValueOnce(new Response('<html>Unavailable</html>', { status: 503 }));
  const inbox = createNodeInbox({ apiUrl: 'https://business.test/integrations/', environment: 'TEST', organizationId: 'org-1',
    getBearerToken: async () => 'token', fetchImpl: transport });
  const failure = await inbox.createConversation('New conversation', ['member-1']).catch((error: { status?: number; code?: string }) => error);
  expect(failure).toMatchObject({ status: 503, code: 'SERVICE_MAINTENANCE', requestId: 'req-1' });
  expect(businessAvailabilityCode(failure.status, failure.code)).toBe('service_maintenance');
  expect(transport).toHaveBeenCalledOnce();
  const edge = await inbox.listMembers().catch((error: { status?: number; code?: string }) => error);
  expect(businessAvailabilityCode(edge.status, edge.code)).toBe('elements_api_unavailable');
  expect(transport).toHaveBeenCalledTimes(2);
});
