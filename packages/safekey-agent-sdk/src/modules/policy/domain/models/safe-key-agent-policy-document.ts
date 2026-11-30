import { Id } from '../../../../shared/domain/models/id.js';
import type { AgentReleaseRequestPrimitives } from '../../../release/domain/models/agent-release-request.js';

const stages: readonly AgentReleaseRequestPrimitives['stage'][] = [
  'AGENT_AUTHENTICATION', 'ORGANISATION_KEY', 'CUSTODIAN_SHARE_CLAIM', 'CUSTODIAN_SHARE',
];
const days = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'] as const;
const scopeFields = ['tenantId', 'planId', 'connectionId', 'grantId'] as const;

type Decision = 'allow' | 'deny' | 'defer';
type Stage = typeof stages[number];
type Day = typeof days[number];
type Scope = Pick<AgentReleaseRequestPrimitives, typeof scopeFields[number]>;
type PolicyTarget =
  | { kind: 'organization-key-custody'; claim: { requestId: string } }
  | { kind: 'release'; request: Scope & { stage: Stage } };
type Rule = {
  match: (Scope | { scope: 'all' }) & { stages: readonly Stage[] };
  decision: Decision;
  schedule?: ReleaseSchedule;
};

class ReleaseSchedule {
  constructor(
    private readonly clock: Intl.DateTimeFormat,
    private readonly weekdays: readonly Day[],
    private readonly from: number,
    private readonly until: number,
    readonly outsideWindow: 'deny' | 'defer',
  ) {}

  includes(now: Date): boolean {
    const parts = this.clock.formatToParts(now);
    const weekday = parts.find(part => part.type === 'weekday')?.value.toUpperCase();
    const minute = Number(parts.find(part => part.type === 'hour')?.value) * 60
      + Number(parts.find(part => part.type === 'minute')?.value);
    const day = days.findIndex(value => value === weekday);
    if (day < 0 || !Number.isFinite(minute)) return false;
    const currentDay = days[day]!;
    if (this.from < this.until) {
      return this.weekdays.includes(currentDay) && minute >= this.from && minute < this.until;
    }
    const previousDay = days[(day + 6) % 7]!;
    return (this.weekdays.includes(currentDay) && minute >= this.from)
      || (this.weekdays.includes(previousDay) && minute < this.until);
  }
}

export class SafeKeyAgentPolicyDocument {
  private constructor(
    private readonly claimIds: readonly string[],
    private readonly rules: readonly Rule[],
    private readonly defaultDecision: Decision,
  ) {}

  static parse(input: unknown): SafeKeyAgentPolicyDocument {
    try {
      return this.read(input);
    } catch (cause) {
      throw new Error('Invalid SafeKey Agent policy.', { cause });
    }
  }

  evaluate(target: PolicyTarget, now = new Date()): boolean | undefined {
    if (target.kind === 'organization-key-custody') {
      return this.claimIds.includes(target.claim.requestId) ? true : this.result(this.defaultDecision);
    }
    let decision: Decision | undefined;
    for (const rule of this.rules) {
      const { match, schedule } = rule;
      if (!match.stages.includes(target.request.stage)) continue;
      if (!('scope' in match) && !scopeFields.every(field => match[field] === target.request[field])) continue;
      const effect = schedule && !schedule.includes(now) ? schedule.outsideWindow : rule.decision;
      if (effect === 'deny') return false;
      if (effect === 'allow' || decision === undefined) decision = effect;
    }
    return this.result(decision ?? this.defaultDecision);
  }

  private result(decision: Decision): boolean | undefined {
    if (decision === 'defer') return;
    return decision === 'allow';
  }

  private static read(input: unknown): SafeKeyAgentPolicyDocument {
    const policy = this.object(input, ['version', 'mode', 'defaultDecision', 'organisationKeyClaimIds', 'rules', 'releases']);
    if (Object.hasOwn(policy, 'mode')) {
      this.object(policy, ['version', 'mode']);
      if (policy.version !== 1 || policy.mode !== 'basic') throw new Error('Unsupported SafeKey Agent policy mode.');
      return new SafeKeyAgentPolicyDocument([], [], 'allow');
    }
    const claims = policy.organisationKeyClaimIds === undefined ? [] : this.values(policy.organisationKeyClaimIds).map(this.id);
    if (!Object.hasOwn(policy, 'version')) {
      this.object(policy, ['organisationKeyClaimIds', 'releases']);
      const releases = policy.releases === undefined ? [] : this.values(policy.releases);
      return new SafeKeyAgentPolicyDocument(claims, releases.map(match => ({ decision: 'allow', match: this.scope(match) })), 'defer');
    }
    this.object(policy, ['version', 'defaultDecision', 'organisationKeyClaimIds', 'rules']);
    const { version, defaultDecision = 'defer' } = policy;
    if (version !== 1 || (defaultDecision !== 'deny' && defaultDecision !== 'defer')) throw new Error('Unsupported policy version or default decision.');
    const ids = new Set<string>();
    const rules = this.values(policy.rules).map<Rule>(entry => {
      const { id, decision, match, schedule } = this.object(entry, ['id', 'decision', 'match', 'schedule']);
      if (typeof id !== 'string' || !id.trim() || ids.has(id)
        || (decision !== 'allow' && decision !== 'deny' && decision !== 'defer')) throw new Error('Invalid policy rule.');
      ids.add(id);
      return { decision, match: this.releaseMatch(match), ...(schedule === undefined ? {} : { schedule: this.schedule(schedule) }) };
    });
    return new SafeKeyAgentPolicyDocument(claims, rules, defaultDecision);
  }

  private static schedule(input: unknown): ReleaseSchedule {
    const raw = this.object(input, ['timezone', 'days', 'from', 'until', 'outsideWindow']);
    const { timezone, outsideWindow = 'defer' } = raw;
    if (typeof timezone !== 'string' || !timezone || (outsideWindow !== 'deny' && outsideWindow !== 'defer')) {
      throw new Error('Invalid SafeKey Agent policy schedule.');
    }
    const weekdays = this.choices(raw.days, days);
    const allDay = !Object.hasOwn(raw, 'from') && !Object.hasOwn(raw, 'until');
    const from = allDay ? 0 : this.minutesOfDay(raw.from);
    const until = allDay ? 24 * 60 : this.minutesOfDay(raw.until);
    if (from === until) throw new Error('Invalid SafeKey Agent policy schedule.');
    const clock = new Intl.DateTimeFormat('en-US', {
      timeZone: timezone, weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
    });
    return new ReleaseSchedule(clock, weekdays, from, until, outsideWindow);
  }

  private static minutesOfDay(value: unknown): number {
    if (typeof value !== 'string' || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value)) {
      throw new Error('Invalid SafeKey Agent policy time.');
    }
    return Number(value.slice(0, 2)) * 60 + Number(value.slice(3));
  }

  private static releaseMatch(input: unknown): Rule['match'] {
    const match = this.object(input, [...scopeFields, 'scope', 'stages']);
    if (!Object.hasOwn(match, 'scope')) return this.scope(match);
    this.object(match, ['scope', 'stages']);
    if (match.scope !== 'all') throw new Error('Invalid release rule scope.');
    return { scope: 'all', stages: this.choices(match.stages, stages) };
  }

  private static scope(input: unknown): Scope & { stages: readonly Stage[] } {
    const match = this.object(input, [...scopeFields, 'stages']);
    return {
      tenantId: this.id(match.tenantId),
      planId: this.id(match.planId),
      connectionId: this.id(match.connectionId),
      grantId: this.id(match.grantId),
      stages: this.choices(match.stages, stages),
    };
  }

  private static id(value: unknown): string {
    if (typeof value !== 'string') throw new Error('Invalid policy scope identifier.');
    return new Id(value).value;
  }

  private static values(input: unknown): unknown[] {
    if (!Array.isArray(input)) throw new Error('Invalid policy list.');
    return Array.from(input);
  }

  private static choices<T extends string>(input: unknown, allowed: readonly T[]): T[] {
    if (!Array.isArray(input) || !input.length
      || Array.from(input).some(value => !allowed.includes(value))) throw new Error('Invalid policy option.');
    return Array.from(input);
  }

  private static object(input: unknown, keys: readonly string[]): Record<string, unknown> {
    if (!input || typeof input !== 'object' || Array.isArray(input)
      || Object.keys(input).some(key => !keys.includes(key))) throw new Error('Invalid policy object.');
    return input as Record<string, unknown>;
  }
}
