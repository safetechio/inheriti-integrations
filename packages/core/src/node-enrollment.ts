import * as sdk from '@safetech/inheriti-client-sdk/node-base';
import { enrolledAccess, type EnrollmentScope, type RelayDisplay } from './organization-access.js';
import { readNodeEnrollment } from './managed-enrollment.js';
export { readNodeEnrollment, installNodeEnrollment } from './managed-enrollment.js';

export async function nodeOrganizationAccess(scope: EnrollmentScope, options: {
  getBearerToken(): Promise<string | undefined>;
  activeSubject(): Promise<string | undefined>;
  present: RelayDisplay;
}) {
  return enrolledAccess(scope, {
    ...options, sdk,
    api: new sdk.HttpElementsApiPort(scope.apiUrl, scope.environment, async () => (await options.getBearerToken()) ?? null,
      globalThis.fetch.bind(globalThis), { organizationId: scope.organizationId }),
    read: () => readNodeEnrollment(scope),
  });
}
