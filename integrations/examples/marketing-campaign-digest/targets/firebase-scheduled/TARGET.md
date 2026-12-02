# Firebase scheduled dispatcher

1. Generate and configure the `gcp-cloud-run-job` target separately. Run its smoke check first.
2. Create a dedicated function runtime service account. Grant it `roles/run.invoker` on the one Cloud Run Job. Keep the scheduler invocation IAM configured by Firebase and the function private. The function uses Application Default Credentials as the dispatcher identity. The Cloud Run worker uses its separate paired service account. [Firebase schedules](https://firebase.google.com/docs/functions/schedule-functions) · [Function service accounts](https://firebase.google.com/docs/functions/manage-functions) · [Cloud Run execution permissions](https://docs.cloud.google.com/run/docs/execute/jobs#required-roles)
3. Run `npm install --prefix functions` from the generated directory. When deploying, the Firebase CLI prompts for `GCP_DISPATCHER_SERVICE_ACCOUNT` (the dispatcher service-account email) and `CLOUD_RUN_JOB` (`projects/PROJECT/locations/REGION/jobs/JOB`). These parameters identify resources.
4. Run `firebase deploy --only functions:dispatchMarketingDigest --project FIREBASE_PROJECT_ID`. Firebase configures the daily 08:00 UTC schedule. Verify the first run in the function logs, then check Cloud Run execution status and the job's digest separately.

Firebase may invoke the dispatcher more than once. The worker only reads Mailchimp and emits aggregate results. Deduplicate persisted reports by report date and review Cloud Run execution status before repeating an unconfirmed dispatch.
