# Portable Linux with a Firestore emulator

Install Node.js dependencies with `npm install`. Start a Firestore emulator and set `FIRESTORE_EMULATOR_HOST` and `GOOGLE_CLOUD_PROJECT` for its test project. Add a synthetic document in `automationLeadQueue` with `eventId`, `leadId`, a synthetic `payload`, `status: QUEUED`, and an ISO `createdAt` value. Point `CRM_ENDPOINT_URL` at your test receiver.

Pair a Portable connection, activate the plan grant, and run the protected worker command in the generated README. Verify that the queue record becomes `DONE` and the receiver accepts only one lead. Rerun the worker to check that the completed lead is skipped.
