import { GoogleAuth } from 'google-auth-library';
import { defineString } from 'firebase-functions/params';
import { onSchedule } from 'firebase-functions/v2/scheduler';

const dispatcher = defineString('GCP_DISPATCHER_SERVICE_ACCOUNT');
const target = defineString('CLOUD_RUN_JOB');
const auth = new GoogleAuth({ scopes: ['https://www.googleapis.com/auth/cloud-platform'] });

export const dispatchMarketingDigest = onSchedule({
  schedule: '0 8 * * *',
  timeZone: 'Etc/UTC',
  serviceAccount: dispatcher,
}, async () => {
  const job = target.value();
  if (!/^projects\/[a-z0-9-]+\/locations\/[a-z0-9-]+\/jobs\/[a-z0-9-]+$/u.test(job)) {
    throw new Error('Dispatcher Cloud Run Job configuration is invalid.');
  }
  try {
    await auth.request({
      url: `https://run.googleapis.com/v2/${job}:run`,
      method: 'POST',
      data: {},
      timeout: 10_000,
      retry: false,
    });
  } catch {
    throw new Error('Cloud Run execution could not be confirmed.');
  }
});
