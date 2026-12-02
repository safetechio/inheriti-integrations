import { timingSafeEqual } from 'node:crypto';

const jobName = /^projects\/[a-z0-9-]+\/locations\/[a-z0-9-]+\/jobs\/[a-z0-9-]+$/u;

export async function GET(request) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return new Response('Cron authentication is unavailable.', { status: 503 });
  const expected = Buffer.from(`Bearer ${secret}`);
  const actual = Buffer.from(request.headers.get('authorization') ?? '');
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) {
    return new Response('Unauthorized.', { status: 401 });
  }

  const { CLOUD_RUN_JOB, GCP_WIF_PROVIDER, GCP_DISPATCHER_SERVICE_ACCOUNT } = process.env;
  if (!jobName.test(CLOUD_RUN_JOB ?? '') ||
      !/^projects\/\d+\/locations\/global\/workloadIdentityPools\/[a-z0-9-]+\/providers\/[a-z0-9-]+$/u.test(GCP_WIF_PROVIDER ?? '') ||
      !/^[a-z0-9-]+@[a-z0-9-]+\.iam\.gserviceaccount\.com$/u.test(GCP_DISPATCHER_SERVICE_ACCOUNT ?? '')) {
    return new Response('Dispatcher configuration is invalid.', { status: 503 });
  }

  try {
    const { getVercelOidcToken } = await import('@vercel/oidc');
    const { ExternalAccountClient } = await import('google-auth-library');
    const client = ExternalAccountClient.fromJSON({
      type: 'external_account',
      audience: `//iam.googleapis.com/${GCP_WIF_PROVIDER}`,
      subject_token_type: 'urn:ietf:params:oauth:token-type:jwt',
      token_url: 'https://sts.googleapis.com/v1/token',
      service_account_impersonation_url: `https://iamcredentials.googleapis.com/v1/projects/-/serviceAccounts/${GCP_DISPATCHER_SERVICE_ACCOUNT}:generateAccessToken`,
      subject_token_supplier: { getSubjectToken: () => getVercelOidcToken() },
      scopes: ['https://www.googleapis.com/auth/cloud-platform'],
    });
    if (!client) throw new Error('Workload Identity client unavailable.');
    await client.request({
      url: `https://run.googleapis.com/v2/${CLOUD_RUN_JOB}:run`,
      method: 'POST',
      data: {},
      timeout: 10_000,
      retry: false,
    });
    return new Response('Cloud Run accepted the execution.', { status: 202 });
  } catch {
    return new Response('Cloud Run execution could not be confirmed.', { status: 502 });
  }
}
