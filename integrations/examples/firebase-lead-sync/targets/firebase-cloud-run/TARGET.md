# Firebase Functions and Cloud Run Job

Use the generated README to configure the two service accounts, trigger and job. The Firebase function dispatches to the exact job. Run the Inheriti pairing and grant setup on the worker's service account, then pass the original worker command `node worker.mjs` to the configured Inheriti launcher.

Use a synthetic opted-in lead and a test CRM receiver. Verify both Firestore queue completion and the receiver's idempotency count. Retry an unsuccessful job using the same queue ID.
