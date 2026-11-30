import { describe, expect, it, vi } from 'vitest';
import { SafeKeyAgentDeployment } from '../src/shared/infrastructure/safekey-agent-deployment.js';
import { InheritiBusinessApiConnection } from '../src/shared/infrastructure/inheriti-business-api-connection.js';

describe('Business API connection', () => {
  it.each([
    ['local', 'http://business.localhost:3400'],
    ['dev', 'https://business-api-dev.inheriti.com'],
    ['stg', 'https://business-api-stg.inheriti.com'],
    ['prod', 'https://business-api.inheriti.com'],
  ] as const)('resolves the %s deployment inside the SDK', (environment, origin) => {
    expect(SafeKeyAgentDeployment.businessOrigin(environment)).toBe(origin);
  });

  it.each([undefined, 'TEST', 'https://business-api.inheriti.com', 'constructor'])(
    'rejects unsupported environment %s', environment => {
      expect(() => SafeKeyAgentDeployment.parse(environment)).toThrow('Choose a SafeKey Agent environment');
    },
  );

  it('keeps credentials at the configured origin', () => {
    const request = vi.fn<typeof fetch>();
    const connection = new InheritiBusinessApiConnection('dev', request);

    expect(() => connection.post('//other.example/target', {}, { token: 'linking-token' }))
      .toThrow('Invalid Inheriti Business API endpoint.');
    expect(request).not.toHaveBeenCalled();
  });
});
