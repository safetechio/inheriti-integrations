# NestJS partner export setup

Ask first: **“Would you like me to create a Protection Plan for this database connection, or use an existing plan?”** Skip this question if the user already chose a plan. Check the selected Business organisation before changing any setup.

If the user chooses creation, use `inheriti plans create --title 'NestJS PostgreSQL credentials' --asset PLAIN-TEXT --asset PLAIN-TEXT`. Name the two assets `DB_USER` and `DB_PASSWORD` and let the user enter each value in its own `text` field and confirm in the secure window. Wait for the confirmed ID. In either path, use `inheriti plans show PLAN_ID --json` to obtain the actual field selectors for the two assets. Follow the [setup guide](README.md) for runtime configuration.

Follow the README to pair the Portable runner, activate its plan grant, run the migration, and run the bounded smoke job. Confirm the responsible member. Guide SafeKey Mobile when a human is responsible. If the user chooses Agent custody, include the explicit step **Configure your SafeKey Agent**. Plan-required approvals still apply. Report only safe setup status and whether the database and API check completed.
