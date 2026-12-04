# Telegram notifier

Send one Telegram test message with a protected bot token. Use a test account first. The starter needs Node.js 22 or newer and a compatible Inheriti® CLI for the Business deployment.

1. **Configure your SafeKey Agent.** Choose a ready Agent in your Business organisation or enroll one. Before sharing access, ask whether to create a Protection Plan or reuse an existing one. For a new plan, run `inheriti plans create --title 'Telegram notifier credentials' --asset PLAIN-TEXT` after the operator chooses creation. Enter the opaque bot token in the asset's `text` field in the secure window and map that field to `TELEGRAM_BOT_TOKEN`. Use `inheriti plans show PLAN_ID --json` after creation to find the actual plan ID and field selector. Confirm that the Agent has direct access to the plan and has received the Organisation Key. [SafeKey Agent operator guide](https://github.com/safetechio/inheriti-integrations/blob/main/apps/inheriti-cli/skill/inheriti-cli/references/safekey-agent.md#configure-an-automation-with-safekey-agent)
2. Open the generated [target guide](TARGET.md). Pair the runner with its own identity. Reuse a matching active grant or create one with `inheriti automations grant create --plan PLAN_ID --connection CONNECTION_ID --member AGENT_MEMBER_ID`, then run `inheriti automations grant activate --plan PLAN_ID --grant GRANT_ID`. Business and the plan still enforce their approvals.
3. Set `TELEGRAM_CHAT_ID` to the numeric ID of a test chat that the bot can message. The job sends a fixed text message and exits. Check the chat before retrying an uncertain delivery, because Telegram can accept a request even when the client times out.
4. Execute the job twice after initial custody setup. Check the application result and correlate each attempt with the [automation status and plan logs](https://github.com/safetechio/inheriti-integrations/blob/main/apps/inheriti-cli/docs/automation-setup.md#4-execute-and-check-the-result). If an approval is pending, let the required actor complete it before retrying.

The CLI injects `TELEGRAM_BOT_TOKEN` only into the child. Keep credentials out of source files, job configuration, command arguments, and logs. All job output is deliberately limited to fixed messages.

Run `node --test notifier.test.mjs` to verify behaviour with synthetic vendor responses.
