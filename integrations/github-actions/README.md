# GitHub Actions

The composite action downloads and runs an exact Inheriti CLI version from npm. The calling job
must grant `id-token: write`, use the GitHub environment bound to its Business connection, and
provide the connection ID and exact audience returned during setup. Keep the workflow protected
so a human can approve the reveal in SafeKey Mobile when the plan requires it.

Use the [CLI automation setup guide](../../apps/inheriti-cli/docs/automation-setup.md)
to configure the connection. Choose the release manifest for the Business environment below.

The command runs in one process. Values are not written to `GITHUB_ENV`; only the child process sees
the mapped environment variables. Pin both the Action commit and `cli-version` in production.

The optional `reason`, `target`, `image`, and `version` inputs record non-secret operation context.
For example, a deployment workflow can set `reason: Deploy production service`,
`target: api-prod`, and `version: ${{ github.sha }}`. The Action passes these as environment
variables to the CLI; GitHub commit, workflow, and run URL are read from GitHub's standard
environment by the CLI. Do not put secrets in these inputs.

Child output is `suppress` in GitHub Actions; the CLI rejects `output: inherit` before loading a plan
because child logs may expose credentials. Suppression preserves command failures and does not control
recipient retention. Pin the tested Action revision and exact CLI version together when that pair
is published. See the [delivery policy](../README.md#delivery-and-retention).

## CLI release manifests

Business API reads the corresponding file from the public `main` branch when generating workflows.

| Environment | Manifest | npm version |
| --- | --- | --- |
| DEV | [verified-dev-release.json](verified-dev-release.json) | `x.y.z-dev.N` |
| STG | [verified-stg-release.json](verified-stg-release.json) | `x.y.z-stg.N` |
| PROD | [verified-release.json](verified-release.json) | `x.y.z` |

After every npm publication, set `cliVersion` in the published environment's manifest to the
exact published version. Keep `actionRef` pinned to the full 40-character Action commit SHA.
Reuse the existing SHA when the Action is unchanged. Never use a moving branch or npm tag.

Synchronize that file to `dev` and verify the public raw file on `main` returns HTTP 200
with the expected repository, SHA and version. Provider E2E and SafeKey Mobile tests are
optional release checks. Report their results separately. Plan approval policies still apply at runtime.
