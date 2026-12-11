# SafeKey Agent operator guide

Use SafeKey Agent when an Inheriti® Business Automation Job needs custody and release decisions from a service running on the organisation's own server. The Agent holds encrypted custody and applies the operator's local policy. Inheriti® Business authorises the installation, grant, release destination, and any required human approvals. The Job runs separately and consumes the authorised material.

## Configure an Automation with SafeKey Agent

Start once the user or Inheriti® Business explicitly chooses **SafeKey Agent (service member)**. If that choice is unresolved, follow the [responsible member decision](automations.md#choose-the-responsible-member) before making setup changes. Establish the Inheriti® Business Organisation and deployment, plan, fields the Job needs, provider and exact workload. Preserve choices the user already supplied. Run `inheriti plans list` or `plans show` to identify the plan, `inheriti automations list` to find matching connections, and `inheriti automations grants PLAN_ID` to check existing grants. Read the matching [provider workflow](automation-providers.md) for the Job's identity and runtime.

1. Confirm which linked Agent to reuse, or which host and operator to use for a new installation. Keep an explicit Agent choice if it belongs to the selected Organisation and Inheriti® Business deployment and reports `ready: true` on its host. Ask the user to resolve any ambiguity or mismatch. For a new Agent, follow the installation and CLI enrollment steps below with an authorised Inheriti® Business administrator. Verify the same readiness and record the service member ID.
2. Check that the service member has direct access to the plan. If access is missing, use `safekey-agent plan grant-access --plan PLAN_ID --member MEMBER_ID`. If plan edit approval is pending, tell the operator what Inheriti® Business requires and rerun after approval. Direct access makes the Agent a candidate to be responsible for that plan.
3. Check whether Inheriti® Business shows **Received by Agent** for the Organisation Key. If the Agent still needs the key, guide the Owner through the delivery steps below and resume after receipt.
4. Reuse a verified connection matching the Job's provider and identity, or create and pair it using its provider workflow. An Automation grant authorises this Job connection to use the plan with the Agent as its responsible member. Reuse a matching grant, and create one only if missing with `inheriti automations grant create --plan PLAN_ID --connection CONNECTION_ID --member MEMBER_ID`. Activate a pending grant with `inheriti automations grant activate --plan PLAN_ID --grant GRANT_ID`. Resolve a conflicting responsible member with the operator before changing the grant.
5. On the Agent host, keep the Basic policy unless the user requests conditions. For Advanced, help the user define and validate the rules. On the Job, configure its own workload identity and map the required fields. The CLI selects the Agent release path using the active plan grant. Apply the [Automation runtime guidance](automations.md) for the selected provider.
6. Test with synthetic data and a child process that checks the delivery without printing the value. Use `inheriti automations status --plan PLAN_ID --connection CONNECTION_ID` to identify pending actions. Report the Agent's readiness, key receipt, active grant, and Job result separately.

## Install and start the Agent

A successful setup means the Agent configuration was prepared, not that provisioning is complete or runtime readiness has been verified. Report these outcomes separately.

1. Check `inheriti version` and `inheriti help safekey-agent`. Establish the Inheriti® Business organisation, deployment, target host, and operator before changing server configuration.
2. Run `inheriti safekey-agent init DIRECTORY` with a new destination. Keep the generated lockfile when moving the project to the server. The starter installs the pinned SDK from GitHub Releases. If the generated starter has a `vendor/` directory, keep it with the project; it contains the same pinned SDK tarball for local testing.
3. On the intended host, run `inheriti safekey-agent setup DIRECTORY` using the CLI build for the selected Inheriti® Business deployment. The CLI writes its deployment into the Agent's runtime settings and prepares the keys. For a production deployment with externally provisioned secrets, follow the generated README and mount the keys read-only instead. Keep the signing key, wrapping key, custody key and operator token out of source control, chat, logs and agent-visible output.
4. If the user requested Advanced, configure and validate that policy before starting the Agent. Follow the generated README to build and run with Docker or Node.js 24. With Docker, publish the operator port only on host loopback, use `--restart unless-stopped`, and mount a persistent data volume at `/data`. The image runs as UID 1000. Give it read access to its keys and write access to its data. On a native host, supervise the Node.js process and persist its data directory. Keep the same keys and data volume during restart or upgrade. Keep backups of the state and access to the corresponding key versions.

The SDK uses the deployment written by setup to select Inheriti® Business and initiate outbound connections. Use the generated README's network settings for the local harness.

## Link an installation in Inheriti® Business

An active human Owner or Manager with organisation-wide permission to manage teams and members can start and confirm enrollment for their organisation. An Automation delegation or team role alone does not confer enrollment permission. An active Owner with the Organisation Key already claimed handles Organisation Key custody separately.

1. Sign in with `inheriti login` as the authorised administrator and select the organisation with `inheriti organizations use ID` or pass `--organization ID`. On the Agent host, with the process running and its operator port on loopback, run:

   ```sh
   inheriti safekey-agent enroll ./my-agent --url http://127.0.0.1:8080 \
     --label 'Customer Agent'
   ```

2. Have the administrator inspect the organisation and Agent shown in the terminal and enter the displayed eight-digit code. The CLI checks the Agent's receiving key before confirmation and writes `data/installation.json` for the running Agent. For a custom volume or data location, pass the persistent host directory as `--data-dir DIRECTORY`.
3. Use `inheriti safekey-agent install DIRECTORY --member MEMBER_ID` to recover the configuration or refresh it after a revision change. For a replacement, prepare the new Agent and use `enroll` with `--replace MEMBER_ID`. When using protected key files outside the starter directory, pass their paths to `--operator-token-file` and `--wrapping-key-file` where applicable.

If the CLI reports an unconfirmed link outcome, verify the intended Agent installation for the reported member ID in Inheriti® Business before repeating enrollment. If Inheriti® Business confirmed the link, recover the local configuration with `install`. If the invitation has expired, run enrollment again. After replacement, review any grant or key delivery steps Inheriti® Business requires.

## Deliver the Organisation Key

In Inheriti® Business, an active Owner who has already claimed the Organisation Key opens **Members → Services → Agent → Send the Organisation Key** and selects **Request delivery**. Basic accepts the delivery request automatically. With Advanced, copy the delivery request reference and have the server operator allow it in `organisationKeyClaimIds`. When the request shows **Approved**, the Owner enters the public receiving-key fingerprint printed by `setup` on the trusted Agent host and selects **Deliver key**. The Owner's browser verifies the fingerprint and encrypts the key for the Agent. Wait for **Received by Agent** before proceeding with the grant. For an existing installation, the generated README shows how to recover the public fingerprint on the host.

## Configure custody and release policy

Present two options in plain language. **Basic** is configured by `setup` and accepts every request that Inheriti® Business authorises. Use it by default without asking the user to fill out JSON. **Advanced** lets the user describe conditions or edit the policy. If the user already describes a condition, treat it as Advanced. Ask only for missing choices that affect the rule, such as the time zone or whether it covers every automation. Summarise the rule and its behaviour outside the allowed window before applying it.

Run `inheriti safekey-agent policy edit [FILE]` to review and save rules in the desktop editor. On a headless host, generate a candidate with `inheriti safekey-agent policy init CANDIDATE --mode advanced`, fill in the user's rules, run `inheriti safekey-agent policy validate CANDIDATE`, and atomically replace the active file from the same directory. Preserve other rules and outstanding Organisation Key delivery references when updating an existing Advanced policy. Keep the file writable only by trusted operators. The Agent reloads the file as requests arrive. The active file is `policy.json` in the Agent data directory unless `SAFEKEY_AGENT_POLICY_FILE` specifies another path.

- For a specific Automation, scope rules to its tenant, plan, connection, grant and stages. If the user explicitly says «accept all requests Monday through Friday», set `match.scope` to `all` for release rules, list all release stages, and use `MON` through `FRI` with the confirmed time zone. Leave both time fields out for full days. The generated README includes the rule schema.
- Use `allow` for an authorised matching request. Use `deny` to reject a new matching request. Use `defer` to leave it pending until it can be evaluated again or expires. A local allowance still requires the current Inheriti® Business authorisation and the plan's human approvals.

## Verify without revealing protected values

Saving an installation configuration confirms only that step. Report runtime health and broader provisioning readiness separately.

1. Run `inheriti safekey-agent status --url http://127.0.0.1:8080` on the host or substitute the forwarded loopback port. An Agent waiting for installation configuration can report `unlinked`. After confirmation and the next poll, check for `ready: true`. Readiness verifies connectivity and polling for that installation, not completion of provisioning or automation configuration.
2. In Inheriti® Business, verify that the expected organisation shows the installation as linked and that the Owner's custody claim is confirmed where required. Check the intended Job, responsible member, and grant before testing execution.
3. Use a test Job with synthetic data to verify that a matching request succeeds under the policy and a deferred request stays pending or expires. Check the terminal and Inheriti® Business status using safe metadata. Keep tokens, custody material, and revealed values out of diagnostic output.


### Interpret Agent status

The CLI status result is the runtime health signal. The Inheriti® Business installation badge describes registration/lifecycle, not live process health. A process liveness check alone is not a readiness check.

| Runtime status | Meaning |
| --- | --- |
| `starting` | The first poll has not completed. |
| `unlinked` | No installation is loaded; setup is incomplete. |
| `ready` | The latest Inheriti® Business check and poll succeeded; overall provisioning is not thereby verified. |
| `degraded` | The latest poll failed; inspect the safe `lastFailure` diagnostic. |
| `stopped` | The runtime has stopped. |

When available, report the diagnostic operation, HTTP status, recognized code and request ID. Do not request raw response bodies, credentials or protected values. An HTTP 400 or a degraded state is not sufficient reason to repeat a write. If readiness or the outcome is unknown, report it as unconfirmed.

During receipt, `safekey_agent_custody_not_available` means the claim is ineligible for receipt. Check its current status in Inheriti® Business. For `safekey_agent_custody_denied`, verify that Inheriti® Business still shows the intended installation as active and that the Agent is using its current configuration.
