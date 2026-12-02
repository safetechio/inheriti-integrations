import { onDocumentCreated } from 'firebase-functions/v2/firestore';
import { defineString } from 'firebase-functions/params';
import { Firestore } from '@google-cloud/firestore';
import { GoogleAuth } from 'google-auth-library';
import { enqueueLead } from './lead-sync.mjs';

const firestore = new Firestore();
const auth = new GoogleAuth({ scopes: ['https://www.googleapis.com/auth/cloud-platform'] });
const dispatcher = defineString('GCP_DISPATCHER_SERVICE_ACCOUNT');
const target = defineString('CLOUD_RUN_JOB');

async function dispatchCloudRunJob({ queueId }) {
  const job = target.value();
  if (!/^projects\/[a-z0-9-]+\/locations\/[a-z0-9-]+\/jobs\/[a-z0-9-]+$/u.test(job)) throw new Error('Invalid Cloud Run Job resource.');
  await auth.request({
    url: `https://run.googleapis.com/v2/${job}:run`,
    method: 'POST',
    // Inject only the queue selector. This preserves the container's governed
    // Inheriti launcher command and its secret environment mappings.
    data: { overrides: { containerOverrides: [{ env: [{ name: 'INHERITI_QUEUE_ID', value: queueId }] }] } },
    timeout: 10_000,
    retry: false,
  });
}

const triggerOptions = { document: 'leads/{leadId}', retry: true, serviceAccount: dispatcher };

export const leadCreated = onDocumentCreated(triggerOptions, async event => {
  const eventId = event.id;
  const leadId = event.params.leadId;
  return enqueueLead({ id: eventId, leadId, data: { ...event.data?.data(), leadId } }, firestore, dispatchCloudRunJob);
});
