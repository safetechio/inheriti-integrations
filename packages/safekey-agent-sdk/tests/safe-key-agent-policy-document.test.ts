import { describe, expect, it } from 'vitest';
import { SafeKeyAgentPolicyDocument } from '../src/index.js';
import { Id } from '../src/shared/domain/models/id.js';

const scope = {
  tenantId: Id.generate(), planId: Id.generate(), connectionId: Id.generate(), grantId: Id.generate(),
};
const stages = ['CUSTODIAN_SHARE'];
const release = { kind: 'release', request: { ...scope, stage: 'CUSTODIAN_SHARE' } } as const;
const rule = { id: 'release', decision: 'allow', match: { ...scope, stages } };
const weekday = { timezone: 'America/Lima', days: ['MON'], from: '09:00', until: '18:00' };

describe('SafeKey Agent policy document', () => {
  it('accepts release and key delivery requests with an explicit Basic policy', () => {
    const policy = SafeKeyAgentPolicyDocument.parse({ version: 1, mode: 'basic' });
    expect(policy.evaluate(release)).toBe(true);
    expect(policy.evaluate({ kind: 'organization-key-custody', claim: { requestId: Id.generate() } })).toBe(true);
    expect(() => SafeKeyAgentPolicyDocument.parse({ version: 1, mode: 'basic', rules: [] })).toThrow();
  });

  it('applies full workdays to all release scopes without accepting unrelated key delivery', () => {
    const schedule = { timezone: 'America/Lima', days: ['MON', 'TUE', 'WED', 'THU', 'FRI'] };
    const match = { scope: 'all', stages };
    const policy = SafeKeyAgentPolicyDocument.parse({ version: 1, rules: [{ ...rule, match, schedule }] });
    expect(policy.evaluate(release, new Date('2025-01-06T04:59:59Z'))).toBeUndefined();
    expect(policy.evaluate(release, new Date('2025-01-06T05:00:00Z'))).toBe(true);
    const anotherRelease = { ...release, request: { ...release.request, grantId: Id.generate() } };
    expect(policy.evaluate(anotherRelease, new Date('2025-01-11T04:59:59Z'))).toBe(true);
    expect(policy.evaluate(anotherRelease, new Date('2025-01-11T05:00:00Z'))).toBeUndefined();
    expect(policy.evaluate({ kind: 'organization-key-custody', claim: { requestId: Id.generate() } })).toBeUndefined();
  });
  it('retains explicit claims and exact legacy release permissions', () => {
    const requestId = Id.generate();
    const policy = SafeKeyAgentPolicyDocument.parse({ organisationKeyClaimIds: [requestId], releases: [rule.match] });
    expect(policy.evaluate({ kind: 'organization-key-custody', claim: { requestId } })).toBe(true);
    expect(policy.evaluate({ kind: 'organization-key-custody', claim: { requestId: Id.generate() } })).toBeUndefined();
    expect(policy.evaluate(release)).toBe(true);
    for (const key of Object.keys(scope)) {
      expect(policy.evaluate({ ...release, request: { ...release.request, [key]: Id.generate() } })).toBeUndefined();
    }
    expect(policy.evaluate({ ...release, request: { ...release.request, stage: 'ORGANISATION_KEY' } })).toBeUndefined();
  });

  it('uses the rule timezone and excludes the end of the window', () => {
    const policy = SafeKeyAgentPolicyDocument.parse({ version: 1, rules: [{ ...rule, schedule: weekday }] });
    expect(policy.evaluate(release, new Date('2025-01-06T13:59:59Z'))).toBeUndefined();
    expect(policy.evaluate(release, new Date('2025-01-06T14:00:00Z'))).toBe(true);
    expect(policy.evaluate(release, new Date('2025-01-06T23:00:00Z'))).toBeUndefined();
    expect(policy.evaluate(release, new Date('2025-01-07T14:00:00Z'))).toBeUndefined();
  });

  it('assigns overnight hours to the day on which the window started', () => {
    const policy = SafeKeyAgentPolicyDocument.parse({
      version: 1, rules: [{ ...rule, schedule: { ...weekday, from: '22:00', until: '02:00' } }],
    });
    expect(policy.evaluate(release, new Date('2025-01-07T06:59:59Z'))).toBe(true);
    expect(policy.evaluate(release, new Date('2025-01-07T07:00:00Z'))).toBeUndefined();
    expect(policy.evaluate(release, new Date('2025-01-08T06:59:59Z'))).toBeUndefined();
  });

  it('prefers explicit denial and applies the configured outside-window decision', () => {
    const monday = new Date('2025-01-06T14:00:00Z');
    const tuesday = new Date('2025-01-07T14:00:00Z');
    const scheduled = { ...rule, schedule: { ...weekday, outsideWindow: 'deny' } };
    const deny = { ...rule, id: 'deny', decision: 'deny' };
    const policy = SafeKeyAgentPolicyDocument.parse({ version: 1, rules: [scheduled] });
    expect(policy.evaluate(release, monday)).toBe(true);
    expect(policy.evaluate(release, tuesday)).toBe(false);
    expect(SafeKeyAgentPolicyDocument.parse({ version: 1, rules: [scheduled, deny] }).evaluate(release, monday)).toBe(false);
    expect(SafeKeyAgentPolicyDocument.parse({ version: 1, rules: [], defaultDecision: 'deny' }).evaluate(release)).toBe(false);
  });

  it('rejects all invalid policies even when another rule would allow release', () => {
    for (const invalid of [
      { ...rule, decision: 'approve' },
      { ...rule, match: { ...scope, stages: ['UNSUPPORTED'] } },
      { ...rule, match: { ...rule.match, grantId: '*' } },
      { ...rule, match: { ...rule.match, connectionId: undefined } },
      { ...rule, schedule: { ...weekday, timezone: 'unknown' } },
      { ...rule, schedule: { ...weekday, days: ['MONDAY'] } },
      { ...rule, schedule: { ...weekday, from: '25:00' } },
      { ...rule, schedule: { ...weekday, from: weekday.until } },
      { ...rule, schedule: { timezone: 'UTC', days: ['MON'], from: '09:00' } },
      { ...rule, match: { ...rule.match, scope: 'all' } },
    ]) {
      expect(() => SafeKeyAgentPolicyDocument.parse({ version: 1, rules: [rule, { ...invalid, id: 'invalid' }] }))
        .toThrow('Invalid SafeKey Agent policy.');
    }
    expect(() => SafeKeyAgentPolicyDocument.parse({ version: 2, rules: [rule] })).toThrow();
    expect(() => SafeKeyAgentPolicyDocument.parse({ version: 1, defaultDecision: 'allow', rules: [] })).toThrow();
    expect(() => SafeKeyAgentPolicyDocument.parse({ version: 1, rules: [rule, rule] })).toThrow();
  });
});
