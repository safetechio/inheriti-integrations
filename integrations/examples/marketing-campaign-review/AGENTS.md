# Marketing campaign review agent instructions

Explain **Configure your SafeKey Agent** for the draft path. Ask whether to create or reuse a Protection Plan and wait for the operator's choice. Verify the plan, field selector, runner, and grant before requesting release. Use the draft operation and checklist for routine setup verification.

Use one `API-KEY` asset per plan as described in the [setup guide](README.md). Map its `apiKey` field to `MAILCHIMP_DRAFT_API_KEY` for the draft plan or to `MAILCHIMP_SEND_API_KEY` for the separate send plan.

Treat sending as a separate consequential action. Verify the exact campaign and test audience, confirm the operator wants to send, and use the human-governed send plan. Business and the plan must enforce the human release. Verify a denied test leaves the campaign in draft state. Use synthetic responses unless the operator authorizes an actual test-account call. Report only campaign ID, readiness, and status.
