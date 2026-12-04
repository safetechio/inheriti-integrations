import { describe, expect, it } from 'vitest';
import { suggestFolderPlans } from '@modules/importer-preview/ImporterFlow/domain/suggest-folder-plans';

const suggest = (...names: string[]) =>
  suggestFolderPlans(names.map((name, index) => ({ id: `id-${index}`, name })));

describe('suggestFolderPlans', () => {
  it('groups explicit roles with the same normalized service in first occurrence order', () => {
    expect(
      suggest(' Billing DB Password ', 'grafana-admin', 'billing_api_key', 'Grafana-api-key'),
    ).toEqual([
      { name: 'Billing', assetIds: ['id-0', 'id-2'] },
      { name: 'grafana', assetIds: ['id-1', 'id-3'] },
    ]);
  });

  it('keeps names without a matched service separate even when they resemble another asset', () => {
    expect(
      suggest(
        'billing-dashboard',
        ' billing-dashboard ',
        'billing-password',
        'billing-v2-token',
        ' ',
      ),
    ).toEqual([
      { name: 'billing-dashboard', assetIds: ['id-0'] },
      { name: 'billing-dashboard', assetIds: ['id-1'] },
      { name: 'billing-password', assetIds: ['id-2'] },
      { name: 'billing-v2-token', assetIds: ['id-3'] },
      { name: 'Imported asset', assetIds: ['id-4'] },
    ]);
  });

  it('preserves environment qualifiers in service identity', () => {
    expect(
      suggest(
        'billing-prod-db-password',
        'billing-stage-api-key',
        'billing-prod-api-key',
        'billing-stage-admin',
        'billing-api-key-prod',
      ),
    ).toEqual([
      { name: 'billing-prod', assetIds: ['id-0', 'id-2'] },
      { name: 'billing-stage', assetIds: ['id-1', 'id-3'] },
      { name: 'billing-api-key-prod', assetIds: ['id-4'] },
    ]);
  });

  it('does not infer a service from credential roles or an environment alone', () => {
    const names = [
      'database-password', 'database-token', 'access-token', 'access-token',
      'API key password', 'API key token', 'production password', 'production token',
    ];
    expect(suggest(...names)).toEqual(
      names.map((name, index) => ({ name, assetIds: [`id-${index}`] })),
    );
  });
});
