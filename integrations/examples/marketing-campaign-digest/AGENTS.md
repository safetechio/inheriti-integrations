# Marketing campaign digest agent instructions

Begin with **Configure your SafeKey Agent** in the [setup guide](README.md). Ask whether to create or reuse a Protection Plan before opening a creation session. Confirm the selected organisation, plan, runner, and responsible Agent before changing approvals or access. For a new plan, use an `API-KEY` asset. Use its actual `apiKey` field selector from plan metadata and map only `MAILCHIMP_API_KEY`.

Follow the generated [target guide](TARGET.md) for identity and pairing. Use synthetic data for verification unless the operator requests an authorized external test. Report custody readiness, grant activation, and the application outcome separately. Keep the credential and vendor request errors out of diagnostics.

For Vercel or Firebase dispatch, configure the separate Cloud Run Job first. Use a separate dispatcher identity scoped to starting that job. The Cloud Run Job's identity is the one paired with Business.
