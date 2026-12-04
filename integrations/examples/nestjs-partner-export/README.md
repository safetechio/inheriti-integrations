# NestJS and PostgreSQL partner export

This starter uses TypeORM to write and read an export record in PostgreSQL. The verification job starts a local-only NestJS API, checks the record through HTTP, cleans up the synthetic record and exits. The example performs no partner upload.

## Local setup

1. Install Node.js 22 or later and the Inheriti CLI for your Business environment. Run `npm ci` and `npm run build` in the generated starter directory.
2. Choose a local PostgreSQL test database. If you use the included Compose file, open a separate shell and run the following commands. The password is used to initialize this local test container. Use the same test password in the secure Protection Plan window.

   ```bash
   read -r -s -p 'Local test PostgreSQL password: ' PARTNER_EXPORT_BOOTSTRAP_PASSWORD
   printf '\n'
   export PARTNER_EXPORT_BOOTSTRAP_PASSWORD
   docker compose up -d --wait
   unset PARTNER_EXPORT_BOOTSTRAP_PASSWORD
   ```

   The Compose database uses the user and database name `partner_export`. The host defaults to `127.0.0.1` and the port to `55432`. For your own test database set `DB_HOST`, `DB_PORT`, and `DB_NAME` as needed.
3. Choose an existing Protection Plan with the PostgreSQL user and password or create one using `inheriti plans create --title 'NestJS PostgreSQL credentials' --asset PLAIN-TEXT --asset PLAIN-TEXT`. Sign into the intended Business organisation first. The starter consumes one protected string per environment variable. In the secure window, name the two assets `DB_USER` and `DB_PASSWORD` and enter each value in its own `text` field. Use `inheriti plans show PLAN_ID --json` to obtain each asset's actual selector, since both fields are named `text`. Keep `DB_HOST`, `DB_PORT`, and `DB_NAME` in the runtime configuration.
4. Use an existing verified Portable connection for the runner, or pair one using `inheriti automations pair start` and `inheriti automations pair redeem` with the Portable identity environment on the runner. Activate a grant for the selected plan and connection. Choose an eligible organisation member for a SafeKey Mobile workflow. For unattended execution, **configure your SafeKey Agent** and select it as the responsible member when the plan policy permits.
5. On the runner, use the Portable environment from the connection guide and use the exact selectors found in step 3. The migration creates the export status table on the test database. Use a separate migration role in deployments where the runtime user lacks schema permissions.

   ```bash
   inheriti secrets exec PLAN_ID --automation \
     --env DB_USER=USERNAME_SELECTOR --env DB_PASSWORD=PASSWORD_SELECTOR \
     -- node dist/main.js migrate

   inheriti secrets exec PLAN_ID --automation \
     --env DB_USER=USERNAME_SELECTOR --env DB_PASSWORD=PASSWORD_SELECTOR \
     -- node dist/main.js smoke
   ```

A successful smoke command proves the worker wrote and updated a record and the API returned its completed status. The local inspection server uses `node dist/main.js serve` and binds to loopback. Keep the smoke command as the bounded starter verification and plan a separate credential lifecycle before deploying a persistent server. Keep the database password out of generated files, arguments and logs. [Inheriti Automation setup](https://github.com/safetechio/inheriti-integrations/blob/main/apps/inheriti-cli/docs/automation-setup.md) · [SafeKey Agent setup](https://github.com/safetechio/inheriti-integrations/blob/main/apps/inheriti-cli/skill/inheriti-cli/references/safekey-agent.md)
