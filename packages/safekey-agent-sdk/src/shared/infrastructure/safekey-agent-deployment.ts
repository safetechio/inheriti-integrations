const BUSINESS_ORIGINS = {
  local: 'http://business.localhost:3400',
  dev: 'https://business-api-dev.inheriti.com',
  stg: 'https://business-api-stg.inheriti.com',
  prod: 'https://business-api.inheriti.com',
} as const;

export type SafeKeyAgentEnvironment = keyof typeof BUSINESS_ORIGINS;

export class SafeKeyAgentDeployment {
  static businessOrigin(environment: SafeKeyAgentEnvironment): string {
    return BUSINESS_ORIGINS[this.parse(environment)];
  }

  static parse(value: unknown): SafeKeyAgentEnvironment {
    if (typeof value === 'string' && Object.hasOwn(BUSINESS_ORIGINS, value)) return value as SafeKeyAgentEnvironment;
    throw new Error('Choose a SafeKey Agent environment: local, dev, stg, or prod.');
  }
}
