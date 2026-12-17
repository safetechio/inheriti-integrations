# Inheriti Integrations

This repository owns the Inheriti CLI, MCP server, and their shared Core. Follow the instructions in any more specific `AGENTS.md` for the app you change.

## Mandatory integration into dev

Every branch created with changes MUST have its intended changes merged into `dev` before the task is considered complete. Do not leave completed work only on a feature, fix, or release branch. Verify that the changes are present in `dev`, including squash or cherry-pick integrations, and preserve newer fixes and the latest SDK versions when resolving conflicts. Return the primary checkout to `dev` and report its final dirty state. Merging locally does not authorize a push, publication, workflow dispatch, or deployment.

## Latest SDK versions

Before merging branches or producing any build, query `npm view @safetech/inheriti-client-sdk dist-tags.latest` and `npm view @safetech/inheriti-core-sdk dist-tags.latest`. Always use those latest published stable versions, not older pins from a feature/release branch or the npm `dev` tag. Keep all consumer manifests, workspace overrides, `pnpm-lock.yaml`, installed SDKs, and `scripts/assert-registry-sdk.mjs` aligned, then run `pnpm sdk:assert:registry` and the affected checks. Resolve SDK compatibility changes before completing the merge or build; never silently retain an older version.

## Keep the CLI agent skill aligned

For every CLI change, assess whether the bundled agent skill at `apps/inheriti-cli/skill/inheriti-cli/SKILL.md` or its `references/` must change. Check command names and options, output and errors, sign-in and organisation selection, plan creation and reveal governance, secret delivery, automation workflows, and installation or update behavior.

When a user-facing CLI behavior changes, update the relevant skill reference and examples in the same change. Verify that the CLI package includes the skill and that its version or content manifest matches the shipped files. Review affected skill guidance against CLI help, tests, and Business UI automation examples. Changes with no effect on an agent's CLI workflow need no skill edit; state that assessment in the change summary.

## Keep verified CLI release manifests aligned

Every CLI publication must update the matching manifest in `integrations/github-actions/`: `verified-dev-release.json` for dev, `verified-stg-release.json` for stg, and `verified-release.json` for prod. Update only the published environment. Pin the exact published npm version and the tested 40-character GitHub Action commit SHA; never use moving tags or invent verification evidence. Provider E2E and SafeKey Mobile tests are optional and never block the manifest update. Follow the publication instructions in `integrations/github-actions/README.md` and the release workflow in the private Client SDK repository.

The Business API reads these files from this repository's `main` branch. A CLI release is incomplete until its validated manifest is pushed to `main`, synchronized into `dev`, and its public raw URL returns HTTP 200 with the expected version and SHA. Record manifest verification separately from npm publication and installer pipeline success.

## SafeKey Agent SDK boundary

SafeKey Agent SDK implementation and tests belong to the private `safetechio/safekey-agent-sdk` repository. This public repository owns only its deployment template and versioned compiled release assets. Never add SDK implementation files, tests, source maps, or private repository archives here.

Pin the CLI and starter to the same public release URL and verified SHA-512 integrity. Public SDK release tags must point to public commits with no SDK source in their ancestry. Local CLI builds vendor the exact released tarball; `SAFEKEY_AGENT_SDK_TARBALL` may supply those same verified bytes without a download.

A change to the SDK's shipped implementation, public contract, dependencies or other package contents requires a new immutable SDK version when released from its private source repository. CLI- or template-only changes do not require an SDK bump unless they need changed SDK contents. Never overwrite or reuse a published or withdrawn SDK release. Keep the SDK off npm; use public GitHub Release tarballs.

On SDK upgrades, update `apps/inheriti-cli/package.json`, root `pnpm-lock.yaml`, and `apps/safekey-agent-starter/template/package.json` and `package-lock.json` together. Verify the shared exact tarball URL, version and SHA-512 integrity against the actual public bytes. Run the affected script and CLI checks, build the CLI, generate a fresh starter, and verify clean installation, build and Docker build. The local tarball option does not accept unreleased SDK builds. The private SDK repository owns the release runbook.

A separate CLI release is necessary to deliver an updated embedded starter and SDK to users of previously published CLI packages. Existing agents require an explicit dependency and lockfile upgrade, compatibility verification and redeployment with persistent data and required key versions preserved.
