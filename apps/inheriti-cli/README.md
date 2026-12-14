# Inheriti CLI

Inheriti CLI brings Inheriti Business plan workflows to the terminal. You can sign in, select an organisation, inspect plans, request access to protected fields, download authorized assets, and deliver secrets to a command.

Run `inheriti help` to explore commands. See the [runtime integrations](../../integrations/README.md) for examples that use the CLI in automation and cloud environments.

The CLI downloads from Inheriti Business can be installed together in one npm global prefix.

| Business deployment | Downloaded package | Command |
| --- | --- | --- |
| Dev | `@safetech/inheriti-cli-dev` | `inheriti-dev` |
| Staging | `@safetech/inheriti-cli-stg` | `inheriti-stg` |
| Production | `@safetech/inheriti-cli` | `inheriti` |

Install each downloaded tarball with the command shown in Inheriti Business. If your existing `inheriti version` has a Dev or Staging suffix, install the corresponding new download, sign in using its new command and select your organisation again, then install the Production download if you also use Production. Each command has a separate default session, configuration directory, and agent skill. Pinned npm packages for automation continue to use `@safetech/inheriti-cli` and `inheriti`.

The CLI package includes the [Inheriti agent skill](skill/inheriti-cli/SKILL.md). Run `inheriti skill install` in a terminal to choose Codex, Claude Code, both, or another skills folder. For scripts use `--target codex|claude|all` or `--directory ABSOLUTE_PATH`. A successful choice is saved beside the CLI configuration and reconciled on later CLI commands and updates. Regular commands never prompt for a skill. Choosing **Skip** on first use saves that preference for this CLI profile. Esc cancels without saving. Run `inheriti skill install` to opt in later. A locally modified skill is backed up outside the agent's discovery directory. Start a new agent session after installation to load the skill. The CLI and user continue to handle authentication, approvals, and secret delivery.

A custom skills folder needs an existing, writable parent owned by your user on the same filesystem, so the installer can safely stage files and preserve backups beside it.

For a member's unified Business activity, run `inheriti members logs MEMBER_ID --json` after selecting an organisation. Add `--source AUTOMATION` or `--source MEMBER` to filter the same log stream shown in Business; `--from YYYY-MM-DD`, `--to YYYY-MM-DD`, `--limit`, and `--offset` are also available. The Business API decides which members and events your account may read.

Plan creation, protected `.inheriti` copies, and Inheriti Workspace are currently unavailable in local, dev, stg, and prod builds. Automation commands are enabled in local and dev builds and unavailable in stg and prod builds.

## SafeKey Agent starter

Run `inheriti safekey-agent init DIRECTORY` to generate a starter with its pinned SDK. Run `inheriti safekey-agent setup DIRECTORY` to provision its settings and keys for the installed CLI's Inheriti Business deployment. Use the generated README for Docker or Node.js deployment, including production secret mounts. Run `inheriti help safekey-agent` for the installed build's commands.

The bundled [SafeKey Agent operator guide](skill/inheriti-cli/references/safekey-agent.md) covers persistent storage, remote enrollment, local release policy, and how to check the installation and Automation Job separately.

After starting the Agent, use `inheriti safekey-agent enroll DIRECTORY --url LOOPBACK_URL --label LABEL` to confirm the link in the terminal and save its installation file. Use `inheriti safekey-agent plan grant-access --plan PLAN_ID --member MEMBER_ID` to grant direct plan access. An Owner delivers the Organisation Key from Inheriti® Business.

For an approved automation, run `inheriti automation setup CODE` from the open widget. If the widget includes `--terminal`, compare the codes in your authenticated Business window. Cloud and GitHub targets require a second check of the exact identity. This local TEST route leaves existing operator sessions untouched. Without that flag, a fresh profile opens SafeID and stores a normal CLI session. Add `--details` to review IDs. For a custom runner, confirm only on the trusted machine in the application folder. The CLI creates or reuses a local key. To use an existing key, set `INHERITI_AUTOMATION_PRIVATE_KEY_FILE` to its absolute path before setup.

### Prepare a custom runner on another machine

Run `inheriti automation setup CODE` on the workstation. A widget code with approved deployment mode selects preparation automatically. Keep `--prepare-deployment` when an older widget supplies it. Deploy only the generated `inheriti-runner.json` with the app. It contains IDs, mappings and version metadata. Keep it in the trusted deployment pipeline. On the Linux or macOS target, install the same CLI build, use the application account with persistent private state outside the release directory, and run `inheriti automation setup --enroll`. No operator login is needed there.

Copy the public code to the workstation and compare the fingerprints through the trusted target console. Confirm only a match. Choose Verify on the target when pairing opens and check verification on the workstation. After access is active, use the printed Compose command or prefix the original non-container application command with `./inheriti-start.sh`. Keep the launcher and key on the target. Processes running as the same user can access its files. Restart the application to pick up rotated values. For a paused setup, rerun preparation with the same manifest and key. Never replace a missing key to recover a verified identity.

### Existing application startup

Run setup or enrollment in the directory used to launch the service. For an existing package start script, the CLI checks the declared package manager and lockfiles without executing the script. With Yarn the suggested command is `./inheriti-start.sh yarn start`. For a different command, prefix the original executable and arguments with `./inheriti-start.sh`. If both a supported package script and Compose are present, choose how the service actually runs. A Dockerfile alone needs manual container integration.

Update the service manager or deployment configuration to use the reviewed command. The CLI does not rewrite application code, package scripts or environment files. Check that the service reads the mapped variables and does not override them. Verify an authenticated request after startup and after each rotation.

### Docker Compose on the target

Run interactive local setup or remote enrollment beside a single Compose file. Select one service. The CLI previews a separate `compose.inheriti.yaml` and prints start and rollback commands. It does not start Docker services. Use the printed command again on subsequent deployments and keep the override, launcher and signing key on the target. An ordinary `docker compose up` without that override can bypass the launcher. Exclude target files from git and Docker build contexts.

For a fixed service image without an existing build or pull policy, choose **Add the runtime automatically**. The printed command builds a separate local image from your trusted image. It needs Node.js 22 or later and /bin/sh. The build context is the runtime directory in the target CLI installation. It contains the runtime, reconstruction worker, Dockerfile and package metadata. The signing key is mounted only at startup. Keep this installation available for rebuilds. The original image and Dockerfile remain unchanged.

If the service already defines a build, uses a custom pull policy or supplies its own CLI, install the matching CLI on PATH in the image and use the installed CLI mode. Use a direct command array. Set an explicit numeric, non-root service user matching the host account and use persistent storage outside the release directory. Local image inspection accepts an empty entrypoint or the standard Node entrypoint. Custom entrypoints, shell commands, env_file, colliding variables, multi-file Compose configurations and replicas need manual review. Only the selected service receives the read-only mounts. The service user can read the mounted key. Keep the original configuration available for rollback.

**Service lifetime.** The CLI stops the child process when reveal authorization expires. Continuous APIs need a restart and a fresh authorized release. Account for possible downtime before deploying. Application stdout and stderr are suppressed by default to avoid exposing secrets. Use a health check to verify readiness.

Run the isolated Compose test with `INHERITI_TEST_COMPOSE=1 yarn test tests/runner-compose.test.ts` on a non-root Linux account with Docker Compose and the local node:24-bookworm-slim image. It covers a synthetic API startup and recreation, then builds the packaged runtime, uses SDK-sealed synthetic material to verify loopback HTTP readiness after secret injection and checks that denial or a mismatched job prevents startup. Business responses and Agent approvals are simulated. The test containers have no external network.
