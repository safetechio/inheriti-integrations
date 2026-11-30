# SafeKey Agent operator guide

Use SafeKey Agent when an Inheriti® Business Automation Job needs custody and release decisions from a service running on the organisation's own server. The Agent holds encrypted custody and applies the operator's local policy. Inheriti Business authorises the installation, grant, release destination, and any required human approvals. The Job runs separately and consumes the authorised material.

## Configure an Automation with SafeKey Agent

Start once the user or Business explicitly chooses **SafeKey Agent (service member)**. If that choice is unresolved, follow the [responsible member decision](automations.md#choose-the-responsible-member) before making setup changes. Establish the Business Organisation and deployment, plan, fields the Job needs, provider and exact workload. Preserve choices the user already supplied. Run `inheriti plans list` or `plans show` to identify the plan, `inheriti automations list` to find matching connections, and `inheriti automations grants PLAN_ID` to check existing grants. Read the matching [provider workflow](automation-providers.md) for the Job's identity and runtime.

1. Confirm which linked Agent to reuse, or which host and operator to use for a new installation. Keep an explicit Agent choice if it belongs to the selected Organisation and Business deployment and reports `ready: true` on its host. Ask the user to resolve any ambiguity or mismatch. For a new Agent, follow the installation and CLI enrollment steps below with an authorised Business administrator. Verify the same readiness and record the service member ID.
2. Check that the service member has direct access to the plan. If access is missing, use `safekey-agent plan grant-access --plan PLAN_ID --member MEMBER_ID`. If plan edit approval is pending, tell the operator what Business requires and rerun after approval. Direct access makes the Agent a candidate to be responsible for that plan.
3. Check whether Business shows **Received by Agent** for the Organisation Key. If the Agent still needs the key, guide the Owner through the delivery steps below and resume after receipt.
4. Reuse a verified connection matching the Job's provider and identity, or create and pair it using its provider workflow. An Automation grant authorises this Job connection to use the plan with the Agent as its responsible member. Reuse a matching grant, and create one only if missing with `inheriti automations grant create --plan PLAN_ID --connection CONNECTION_ID --member MEMBER_ID`. Activate a pending grant with `inheriti automations grant activate --plan PLAN_ID --grant GRANT_ID`. Resolve a conflicting responsible member with the operator before changing the grant.
5. On the Agent host, add a policy rule for the authorised plan, connection, grant and stages. On the Job, configure its own workload identity, map the required fields, and set `INHERITI_AUTOMATION_SAFEKEY_AGENT=1`. Apply the [Automation runtime guidance](automations.md) for the selected provider.
6. Test with synthetic data and a child process that checks the delivery without printing the value. Use `inheriti automations status --plan PLAN_ID --connection CONNECTION_ID` to identify pending actions. Report the Agent's readiness, key receipt, active grant, and Job result separately.

## Install and start the Agent

1. Check `inheriti version` and `inheriti help safekey-agent`. Establish the Business organisation, deployment, target host, and operator before changing server configuration.
2. Run `inheriti safekey-agent init DIRECTORY` with a new destination. Keep the generated lockfile and bundled SDK when moving the project to the server.
3. On the intended host, run `inheriti safekey-agent setup DIRECTORY --env DEPLOYMENT` with the confirmed deployment (`local`, `dev`, `stg`, or `prod`). Setup prepares local settings and keys. For a production deployment with externally provisioned secrets, follow the generated README and mount the keys read-only instead. Keep the signing key, wrapping key, custody key and operator token out of source control, chat, logs and agent-visible output.
4. Follow the generated README to build and run with Docker or Node.js 24. With Docker, publish the operator port only on host loopback, use `--restart unless-stopped`, and mount a persistent data volume at `/data`. The image runs as UID 1000. Give it read access to its keys and write access to its data. On a native host, supervise the Node.js process and persist its data directory. Keep the same keys and data volume during restart or upgrade. Keep backups of the state and access to the corresponding key versions.

Set `SAFEKEY_AGENT_ENV` for the runtime deployment. The SDK maps the deployment to Inheriti Business and initiates outbound connections. Use the generated README's network settings for the local harness.

## Link an installation in Inheriti Business

An active human Owner or Manager with organisation-wide permission to manage teams and members can start and confirm enrollment for their organisation. An Automation delegation or team role alone does not confer enrollment permission. An active Owner with the Organisation Key already claimed handles Organisation Key custody separately.

1. Sign in with `inheriti login` as the authorised administrator and select the organisation with `inheriti organizations use ID` or pass `--organization ID`. On the Agent host, with the process running and its operator port on loopback, run:

   ```sh
   inheriti safekey-agent enroll ./my-agent --url http://127.0.0.1:8080 \
     --label 'Customer Agent'
   ```

2. Have the administrator inspect the organisation and Agent shown in the terminal and enter the displayed eight-digit code. The CLI checks the Agent's receiving key before confirmation and writes `data/installation.json` for the running Agent. For a custom volume or data location, pass the persistent host directory as `--data-dir DIRECTORY`.
3. Use `inheriti safekey-agent install DIRECTORY --member MEMBER_ID` to recover the configuration or refresh it after a revision change. For a replacement, prepare the new Agent and use `enroll` with `--replace MEMBER_ID`. When using protected key files outside the starter directory, pass their paths to `--operator-token-file` and `--wrapping-key-file` where applicable.

If the invitation expires, run enrollment again. After replacement, review any grant or key delivery steps Business requires.

## Deliver the Organisation Key

In Business, an active Owner who has already claimed the Organisation Key opens **Members → Services → Agent → Send the Organisation Key** and selects **Request delivery**. Copy the delivery request reference and have the server operator allow that reference in `organisationKeyClaimIds` in the Agent policy. When the request shows **Approved**, the Owner enters the public receiving-key fingerprint printed by `setup` on the trusted Agent host and selects **Deliver key**. The Owner's browser verifies the fingerprint and encrypts the key for the Agent. Wait for **Received by Agent** before proceeding with the grant. For an existing installation, the generated README shows how to recover the public fingerprint on the host.

## Configure custody and release policy

Run `inheriti safekey-agent policy init [FILE]` for a versioned JSON policy that defers unmatched requests. It preserves an existing file. Run `inheriti safekey-agent policy edit [FILE]` on a workstation to open the validated desktop editor. For a headless server, securely transfer a validated file or edit the JSON with the server's filesystem tools.

Place `policy.json` in the Agent's data directory or set `SAFEKEY_AGENT_POLICY_FILE` to an explicit path visible to the running process. Update the file atomically and keep it writable only by trusted operators. The Agent reads the current policy as requests arrive.

- For scheduled Automation, scope release rules to the exact tenant, plan, connection, grant and stages. Add days, start and end times, and an explicit time zone for a schedule. The generated README includes the versioned rule schema.
- Use `allow` for an authorised matching request. Use `deny` to reject a new matching request. Use `defer` to leave it pending until it can be evaluated again or expires. A local allowance still requires the current Business authorisation and the plan's human approvals.

## Verify without revealing protected values

1. Run `inheriti safekey-agent status --url http://127.0.0.1:8080` on the host or substitute the forwarded loopback port. An Agent waiting for installation configuration can report `unlinked`. After confirmation and the next poll, check for `ready: true`. Readiness verifies connectivity and polling for that installation.
2. In Business, verify that the expected organisation shows the installation as linked and that the Owner's custody claim is confirmed where required. Check the intended Job, responsible member, and grant before testing execution.
3. Use a test Job with synthetic data to verify that a matching request succeeds under the policy and a deferred request stays pending or expires. Check the terminal and Business status using safe metadata. Keep tokens, custody material, and revealed values out of diagnostic output.
