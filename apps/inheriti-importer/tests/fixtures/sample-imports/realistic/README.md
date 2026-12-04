# Realistic synthetic importer fixtures

Northline Logistics, its vaults, teams, credentials, endpoints and notes are fictional. These fixtures were authored for repeatable importer tests using documented format structures. They contain no live credentials or copied customer records. Service URLs use the reserved `example.invalid` domain. The TLS and private material fields contain conspicuous text markers. The PDF-named attachment contains only an inert PDF signature and comment.

| Fixture | Source records | Expected imported entries |
| --- | ---: | ---: |
| `onepassword-rich.1pux` | 42 across 3 vaults | 41 |
| `onepassword-bulk.1pux` | 1,050 across 7 vaults | 1,050 |
| `passbolt-export.csv` | 36 | 36 |
| `passbolt-compatible.json` | 36 | 36 |
| `kubernetes-multidoc.yaml` and `kubernetes-list.json` | 37 each | 36 each |
| `vault-kv-v1.yaml` and `vault-kv-v2.json` | 30 each | 30 each |
| `vault-suggested-plans-demo.json` | 23 | 23 |
| `aws-secretsmanager.json`, `azure-keyvault.json`, and `gcp-secretmanager.json` | 27 each | 27 each |
| `services.env` | 42 assignments | 41 |

Open `onepassword-rich.export-data.json` to inspect or edit the readable JSON copied byte-for-byte into `export.data`. Change the generator to persist customizations in future runs. The rich ZIP includes duplicate section fields and website labels, card and PIN values with leading zeros, notes-only and archived items, whitespace-sensitive credentials, Unicode, mixed line endings, typed fields, nested arrays and unknown properties. The expected omissions are the file-only item, the attachment bytes of the mixed item, and password history. Kubernetes ignores a Namespace, and dotenv omits the explicit empty assignment.

The Passbolt CSV uses an importer-compatible CSV header with a UTF-8 BOM, quoted fields and CRLF. The JSON is an importer-compatible resource wrapper containing simulated decrypted fields. Passbolt documents CSV and KDBX browser exports. Vault and cloud collections bundle repeated individual response shapes for import testing. The Azure ID intentionally carries the usual Key Vault host markers inside a reserved domain.

Use the files under `unsupported/` for a valid ZIP with a future 1PUX format version, a one-cell Excel workbook, and a regular ZIP with a text document. Use `malformed/` for a deliberately truncated 1PUX. Keep those files out of successful-import batches.

Run from `apps/inheriti-importer`:

```bash
node scripts/generate-realistic-import-fixtures.mjs
node scripts/generate-realistic-import-fixtures.mjs --check
pnpm exec vitest run tests/modules/import/infrastructure/parsers/realistic-fixtures.test.ts
```

`manifest.json` records source and expected entry counts, archive versions, omissions, source byte sizes and SHA-256 digests. The rich archive also has a set of expected normalized field digests. Checks can use the title and field label to compare decoded values without printing them.

## Nested KeePass review fixture

Import `Northstar-Commerce-Nested-Vault-DEMO.kdbx` with the demo password `demo-password`.
The fictional Northstar Commerce vault contains 100 entries in 150 folders, nested up to eight
levels deep. It is a standalone manual review fixture.

- Search for `1Password` to find the five assets under that folder and its descendants.
- Select **Emergency kit custodian** in List, then switch to Tree to verify that its path opens.
- Select **With issues**, open **Gateway failover operator**, and create an asset from an
  unassigned field. Check that the filter stays active and **View asset** opens the new asset.

## Step 3 folder copy fixtures

Import `atlas-operations.kdbx` and `beacon-operations.kdbx` together. Both use an empty
master password and contain the path `Operations / Cloud / Europe / Production / Databases / Read replicas`.
Atlas has 18 entries, including 12 in that leaf. Beacon has 9 entries, including 3 in the same leaf.
Each vault also has two entries at its root. The fixtures include a folder named
`Support / Internal tools` and a separate `Support` folder with an `Internal tools` child.

Drag each source or folder in Tree view to check the separate source roots, intact folder paths,
and plan capacity. `cedar-dashlane.csv` adds one root entry and two entries in the flat
`Operations` category. All accounts and URLs are synthetic.

## Step 3 suggested plans

Import `vault-suggested-plans-demo.json` as HashiCorp Vault, accept the assets in step 2,
and drag the source file row from Tree in step 3. The destination should show 16 draft plans:

| Source folder | Expected plans |
| --- | --- |
| `Production Databases` | **Billing** (3), **Grafana** (2), plus 6 standalone plans. The dashboard name and generic `api-*` and `production-*` names stay separate. |
| `Production Operations` | **PagerDuty** (2) and **Emergency Routebook** (1). |
| `Staging Databases` | **Billing** (2) and **Grafana-admin** (1), separate from Production. |
| `Warehouse` | **warehouse-prod** (2), **warehouse-stage** (2), and **warehouse-api-key-canary** (1). |
| Source root | **Support Break Glass** (1). |

Drag just `Production Databases` to see the eight plans for that folder.

## Format references

- [1Password 1PUX structure](https://support.1password.com/1pux-format/) and [export options](https://support.1password.com/export/)
- [Passbolt browser exports](https://www.passbolt.com/docs/user/basic-features/browser/export/)
- [Kubernetes Secrets](https://kubernetes.io/docs/concepts/configuration/secret/) and [ConfigMaps](https://kubernetes.io/docs/concepts/configuration/configmap/)
- [Vault KV v1](https://developer.hashicorp.com/vault/api-docs/secret/kv/kv-v1) and [KV v2](https://developer.hashicorp.com/vault/api-docs/secret/kv/kv-v2)
- [AWS GetSecretValue](https://docs.aws.amazon.com/secretsmanager/latest/apireference/API_GetSecretValue.html), [Azure Get Secret](https://learn.microsoft.com/en-us/rest/api/keyvault/secrets/get-secret/get-secret), and [GCP Secret Manager access](https://cloud.google.com/secret-manager/docs/reference/rest/v1/projects.secrets.versions/access)
