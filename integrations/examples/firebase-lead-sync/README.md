# Firebase lead sync

This starter receives a new lead in a Firebase 2nd generation Firestore
trigger, writes a durable queue record, and asks a bounded Cloud Run Job worker
to deliver the lead to a CRM endpoint. The queue key is a hash of the stable
Firestore event ID and lead ID. Retries therefore remain idempotent and do not
create a second lead record.

## Configure custody first

1. Sign in and select the Business organisation in Inheriti® CLI.
2. Ask the operator **“Would you like me to create a Protection Plan for the
   CRM API key or use an existing plan?”** Use `inheriti plans create --title 'Lead sync CRM credential' --asset API-KEY`
   when requested. Add the CRM credential to the asset's `apiKey` field in
   the secure window, then map that field to `CRM_API_KEY`. Keep `CRM_ENDPOINT_URL`,
   `WORKER_BATCH_SIZE`, and the Firestore and dispatcher settings in workload configuration.
3. Pair the Cloud Run Job or Portable runner and activate its grant for the selected plan.
   Use `inheriti plans show PLAN_ID --json` to find the CRM key field selector.
4. **Configure your SafeKey Agent** for unattended execution
   or configure SafeKey Mobile when a human approval is required for each
   release.

The worker should invoke the CLI through the normal governed flow, for example:

```bash
inheriti secrets exec PLAN_ID --automation \
  --env CRM_API_KEY=CRM_KEY_SELECTOR \
  --output suppress -- node worker.mjs
```

The example catalog initializer merges `app/` and the selected target into one
flat directory. The Firebase/Cloud Run target therefore runs `handler.mjs`,
`worker.mjs`, and `lead-sync.mjs` from the same root. Build the worker image
from that generated directory using `inheriti automations runtime image` to
include the CLI, then use the existing Google Cloud pairing and launcher flow.
Deploy the Firebase function independently from the same directory using
`firebase deploy --only functions:leadCreated`. Supply `CLOUD_RUN_JOB` as
`projects/PROJECT/locations/REGION/jobs/JOB` and set `GCP_DISPATCHER_SERVICE_ACCOUNT`
to the email of the function's dedicated service account when the Firebase CLI prompts.
Set the worker's `CRM_ENDPOINT_URL` and any Firestore settings separately. The Firestore handler passes only
`INHERITI_QUEUE_ID` as a Cloud Run environment override, so it does not replace
the governed launcher command or its protected secret mappings.

Do not put plan values in source, job arguments, logs, or `.env` files.

## Test locally

The app unit tests use synthetic values only. For a local smoke test, run the
worker against the Firestore emulator and point `CRM_ENDPOINT_URL` at a local
fake receiver that records request count and `leadId`; return HTTP 503 once to
verify that the queue record remains `QUEUED`, then return HTTP 200 and verify
that it becomes `DONE`. Keep `WORKER_BATCH_SIZE` between 1 and 100.

The included handler enables Firebase trigger retry and supports a configurable
`GCP_DISPATCHER_SERVICE_ACCOUNT`. Grant that identity only Firestore queue
access and `run.jobs.runWithOverrides` on the selected Cloud Run Job. The
handler overrides only `INHERITI_QUEUE_ID`; it does not replace the governed
container command or protected secret mappings. Cloud Run Job failures exit
non-zero so the platform can redrive them. Use a local fake CRM receiver or
emulator for tests; production CRM endpoints must be HTTPS and honor the
`Idempotency-Key` header.
