# Firebase lead sync example

This starter demonstrates a durable, replay-safe lead handoff:

1. A Firebase 2nd generation Firestore handler derives one stable queue ID from
   the event ID and lead ID, then writes the queue record transactionally.
2. The handler dispatches a Cloud Run Job only after the queue write succeeds.
3. The bounded worker claims at most `WORKER_BATCH_SIZE` records, sends each
   lead to the configured CRM endpoint, and marks successful records complete.

The queue record is the source of truth. A retried Firestore event must not
create a second record, and a failed CRM request remains retryable. The worker
must never print the CRM API key or the lead payload.

Only explicitly consented leads are queued (`marketingOptIn` or `consent` must
be true), and the Firestore trigger path parameter is authoritative for the
lead ID. Extra document fields are not forwarded to the CRM.

Before deploying, ask whether to create or reuse a Protection Plan for the CRM
key. Use an `API-KEY` asset's `apiKey` field for `CRM_API_KEY`, as shown in the
[setup guide](README.md). Follow the secure CLI plan creation flow if requested. **Configure your
SafeKey Agent** when the operator chooses an unattended custodian. SafeKey
Mobile supports the human responsible member flow. Preserve any plan approvals.

The target files intentionally use small adapter interfaces so the example can
be tested with an in-memory Firestore/CRM receiver and then wired to the
Firebase and Google Cloud SDKs in the deployment project.
