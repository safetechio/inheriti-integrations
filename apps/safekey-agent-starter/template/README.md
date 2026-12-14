# SafeKey Agent

SafeKey Agent keeps encrypted custody on the server you operate. Inheriti Business owns installation and grant authorization. Use a separate process for the Automation Job that consumes the authorised material.

## Boot the Agent

Use Node.js 24 or Docker. This starter pins NestJS 12.6.3 and a compiled, versioned SafeKey Agent SDK tarball from GitHub Releases. The SDK source is maintained separately. Installing the starter does not require private repository access. npm verifies the SDK against the integrity recorded in `package-lock.json`. If the starter has a `vendor/` directory, keep it with the project to install the bundled copy of the pinned SDK for local testing.

On the server that will run the Agent, generate and configure the starter as the account that will own its files. Use the CLI build for your Inheriti Business environment.

```sh
inheriti safekey-agent init ./my-agent
inheriti safekey-agent setup ./my-agent
cd ./my-agent
```

Run `setup` once. It creates `.env`, private keys and an operator token in `keys/`, and a persistent `data/` directory with a Basic policy. It prints the public wrapping key fingerprint. Save that fingerprint from the trusted Agent host for enrollment. For an existing installation, recover the fingerprint using the wrapping key on that host.

```sh
openssl pkey -in keys/wrapping.pem -pubout -outform DER | openssl dgst -sha256
```

Setup writes `SAFEKEY_AGENT_ENV` into `.env`. The SDK uses it to select the Inheriti Business service. See `.env.example` for optional overrides. Keep `keys/` out of source control, restrict access to the runtime account, and preserve the same keys and data across restarts. A production secret manager may supply the files through a protected read-only mount.

### Node.js

```sh
npm ci
npm run build
node --env-file=.env dist/main.js
```

### Docker

Run these commands as the non-root host account that ran `setup`. Matching its UID and GID gives the container access to the private bind mounts.

```sh
docker build -t safekey-agent:0.1.0 .
docker run -d --name safekey-agent --restart unless-stopped \
  --user "$(id -u):$(id -g)" \
  --env-file .env \
  -p 127.0.0.1:8080:8080 \
  --mount type=bind,src="$PWD/data",dst=/data \
  --mount type=bind,src="$PWD/keys",dst=/run/keys,readonly \
  safekey-agent:0.1.0
```

The image defaults to user `node` (UID 1000) when `--user` is omitted. With externally provisioned mounts, give the actual runtime user read access to keys and write access to its persistent data. Keep the published operator port on host loopback. For the Linux E2E harness using `local`, replace `-p` with `--network host -e SAFEKEY_AGENT_BIND_HOST=127.0.0.1`.

## Link and check status

On the Agent host, sign in to the Inheriti CLI as an authorised Business administrator. Select the organisation and run enrollment with the starter running and its operator port on loopback.

```sh
inheriti login
inheriti organizations use ORGANIZATION_ID
inheriti safekey-agent enroll . --url http://127.0.0.1:8080 --label 'Customer Agent'
inheriti safekey-agent status --url http://127.0.0.1:8080
```

Inspect the organisation and Agent shown in the terminal and enter the eight-digit comparison code. The CLI verifies the receiving key against the trusted host key, confirms the link, and saves `data/installation.json`. The Agent picks it up on its next poll. Give the Agent direct access to a plan with `inheriti safekey-agent plan grant-access --plan PLAN_ID --member MEMBER_ID`. The plan's edit approvals apply. The Owner still delivers the Organisation Key in Inheriti Business.

Run enrollment again if the invitation expires. For an installation revision change, run `inheriti safekey-agent install . --member MEMBER_ID` and review which grants and key deliveries must be restored. `GET /health` checks the process. `GET /status` reports whether the Agent reached Inheriti Business and processed a poll for its configured installation.

## Independent release verification

This starter's pinned SDK 0.1.1 supports policy-only operation. Enabling independent verification with that version stops startup. Use a coordinated CLI and Agent SDK release that supports independent verification before enabling it. Keep the verified release URL and integrity pin together.

After enrollment, the independent administrator verifies the installation and mounts a read-only JSON file outside the writable data directory. The file must come from a trusted channel separate from Business. Configure the following fields at the top level.

| Field | Required value |
| --- | --- |
| `environment` | The deployment selected in `SAFEKEY_AGENT_ENV` |
| `tenantId`, `memberId`, `installationId` | Independently approved IDs for this installation |
| `installationRevision` | The approved numeric revision, matching `revision` in the installation file |
| `signingFingerprint`, `wrappingFingerprint` | Lowercase SHA-256 hex of each host public key in DER SPKI form |
| `grantPublicKey`, `witnessPublicKey` | Two distinct Ed25519 public keys, DER SPKI encoded as unpadded base64url |
| `endpoint` | Independent HTTPS witness URL without credentials, query or fragment |

Set `SAFEKEY_AGENT_RELEASE_TRUST_FILE` to the mounted path and restart. For Docker, use `/run/trust/release.json` and add `--mount type=bind,src=/etc/safekey-trust,dst=/run/trust,readonly` before the image name. Keep the setting in operator-managed deployment configuration, including after a restore. The first opt-in writes `data/release-trust.required.json` even if validation fails. Preserve it with the custody database. Losing the setting after opt-in stops startup. Losing both the setting and all persisted data removes the local record of enrollment.

The Agent checks the profile at startup and uses fresh signed evidence before release and retry. The existing policy still applies. A missing or invalid proof defers the release. Reissue the profile after an authorised installation revision or key change and restart. The grant issuer, job signer and live witness are operated separately under the Agent SDK proof contract. The starter does not issue proofs.

## Set local custody and release policy

**Basic** is created by `setup` and accepts every request authorised by Inheriti Business. If you provision keys and settings manually, run `inheriti safekey-agent policy init ./data/policy.json` after creating the data directory. The Owner still sends the Organisation Key from Business, and the plan's required human approvals still apply.

**Advanced** supports rules such as accepting requests only on workdays. Use `inheriti safekey-agent policy edit ./data/policy.json`, or generate a separate file with `policy init --mode advanced` and check it with `policy validate` before replacing the active policy. Set `SAFEKEY_AGENT_POLICY_FILE` to the path seen by the Agent process if you store the policy outside its data directory. For Docker, mount the directory containing the file. The Agent leaves requests pending if the policy file is missing. In Advanced, add an Organisation Key delivery request to `organisationKeyClaimIds` after reviewing it in Business.

```json
{
  "version": 1,
  "defaultDecision": "defer",
  "organisationKeyClaimIds": ["CLAIM_ID"],
  "rules": [
    {
      "id": "workday-release",
      "decision": "allow",
      "match": {
        "tenantId": "TENANT_ID",
        "planId": "PLAN_ID",
        "connectionId": "CONNECTION_ID",
        "grantId": "GRANT_ID",
        "stages": ["AGENT_AUTHENTICATION", "ORGANISATION_KEY", "CUSTODIAN_SHARE_CLAIM", "CUSTODIAN_SHARE"]
      },
      "schedule": {
        "timezone": "America/Lima",
        "days": ["MON", "TUE", "WED", "THU", "FRI"],
        "from": "09:00",
        "until": "18:00",
        "outsideWindow": "defer"
      }
    }
  ]
}
```

Replace the ID placeholders with the UUIDs from Inheriti Business. Each release rule applies to the exact tenant, plan, connection, grant and stages listed in `match`. To apply a rule to all authorised release requests, replace the four IDs with `"scope": "all"` and retain the stages. Omit both `from` and `until` to cover the full days listed, or omit `schedule` to apply the rule at any time. Schedules use the selected time zone, include the start and exclude the end. For a window crossing midnight, list the day on which it starts.

A matching `deny` takes precedence over `allow`. A `defer` leaves a pending request undecided until it can be evaluated again or it expires. An outside-window decision defaults to `defer`, and can be set to `deny` to reject a new request outside that window. The default decision for unmatched requests is `defer`, or you can set it to `deny`. An explicit denial does not revoke a request previously approved by Business.

Existing policies with `organisationKeyClaimIds` and an unversioned `releases` list still work. The Agent reloads its policy as requests arrive. Replace the file atomically and keep it writable only by trusted operators. Invalid configuration stops policy evaluation until corrected. Business validates the current grant, installation, recipient and any human approvals required by the plan.

## Replace SQLite or upgrade

Implement the SDK's public `CustodyStore` contract and pass your instance as `custodyStore` to `SafeKeyAgentModule.register` in `src/main.ts`. The default is a SQLite database on the persistent volume. The service encrypts material before passing it to the store. An adapter must implement durable insert-if-absent, read-back and confirmation semantics.

Back up your data volume together with access to the relevant key versions. To rotate the current custody key, provision `custody-VERSION.key` and set `SAFEKEY_AGENT_CUSTODY_KEY_VERSION` to `VERSION`. Keep older versions available for existing ciphertext. For an SDK upgrade, obtain the approved versioned tarball, update the dependency and lockfile, build, and replace the container with the same volume and runtime keys.
