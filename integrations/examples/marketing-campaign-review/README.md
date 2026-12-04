# Marketing campaign review

Prepare a Mailchimp draft and check that it is ready for human review. Use a test account and a dedicated test audience. The starter requires Node.js 22 or newer and a compatible Inheriti® CLI.

1. **Configure your SafeKey Agent.** Reuse a ready Agent or enroll one. Confirm its direct plan access and Organisation Key custody for draft preparation. Keep the send plan entry and grant assigned to the intended human member. [SafeKey Agent setup](https://github.com/safetechio/inheriti-integrations/blob/main/apps/inheriti-cli/skill/inheriti-cli/references/safekey-agent.md#configure-an-automation-with-safekey-agent)
2. Ask whether to create a Protection Plan or reuse an existing one before changing access. For a new draft plan, run `inheriti plans create --title 'Mailchimp test draft credential' --asset API-KEY` and map its `apiKey` field to `MAILCHIMP_DRAFT_API_KEY`. For the separately approved send path, use `inheriti plans create --title 'Mailchimp test send credential' --asset API-KEY` and map that plan's `apiKey` field to `MAILCHIMP_SEND_API_KEY`. Have the operator enter each credential in its own secure window. Use `inheriti plans show PLAN_ID --json` to check each selected plan and its actual field selector.
3. Follow the generated [target guide](TARGET.md) to pair the Linux runner and grant access. Set `MAILCHIMP_DATA_CENTER` and `MAILCHIMP_TEST_AUDIENCE_ID` to your test account's non-secret settings. Copy `campaign.sample.json`, review its content, and set a verified test reply address.
4. Run the draft path. The app prints its campaign ID as soon as Mailchimp creates it, then returns the readiness result. If setup later fails, check that draft in Mailchimp before retrying. [Mailchimp campaign API](https://mailchimp.com/developer/marketing/api/campaigns/create) · [Mailchimp checklist](https://mailchimp.com/developer/marketing/api/campaigns/list-send-checklist/)

```sh
inheriti secrets exec DRAFT_PLAN_ID --automation \
  --env MAILCHIMP_DRAFT_API_KEY=DRAFT_ASSET.FIELD --output inherit -- \
  node campaign.mjs draft campaign.test-content.json
```

To recheck the same draft, run the same protected command with `node campaign.mjs checklist CAMPAIGN_ID` as its child. The generated app returns only the campaign ID and readiness flag. Review the content, audience, and checklist details in Mailchimp.

## Optional human-approved test send

Run this path only after an authorized operator reviews the exact campaign and test recipients and explicitly chooses to send. The send plan must require a human release, with the human member as the responsible member. Deny one test release first and verify the child did not start and Mailchimp still shows the draft. Repeat with approval only for the selected test audience. The application also checks the expected audience, draft state, and current checklist.

```sh
inheriti secrets exec SEND_PLAN_ID --automation \
  --env MAILCHIMP_SEND_API_KEY=SEND_ASSET.FIELD --output inherit -- \
  node campaign.mjs send CAMPAIGN_ID
```

Mailchimp's send action sends a regular campaign immediately. If the outcome is unconfirmed, inspect the campaign status before retrying. Both API keys must stay on their protected paths and out of project files, arguments, logs, and agent output. The example's two credential mappings and plan grants control the supported workflow. Mailchimp credentials retain the permissions of their account. Use a dedicated test account to isolate those permissions from production. [Mailchimp send API](https://mailchimp.com/developer/marketing/api/campaigns/create-action-send)

Run `node --test campaign.test.mjs` for synthetic draft and send checks.
