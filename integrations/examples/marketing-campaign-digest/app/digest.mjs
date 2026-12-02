import { pathToFileURL } from 'node:url';

export async function campaignDigest(env = process.env, request = fetch, now = new Date()) {
  const { MAILCHIMP_API_KEY: key, MAILCHIMP_DATA_CENTER: dataCenter } = env;
  if (!key || !dataCenter || !/^[a-z]{2}\d+$/.test(dataCenter)) {
    throw new Error('Set MAILCHIMP_DATA_CENTER and supply the API key through Inheriti.');
  }
  const reportDate = env.MARKETING_REPORT_DATE ?? new Date(now.getTime() - 86_400_000).toISOString().slice(0, 10);
  const start = Date.parse(`${reportDate}T00:00:00.000Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(reportDate) || !Number.isFinite(start) ||
    new Date(start).toISOString().slice(0, 10) !== reportDate) {
    throw new Error('Set MARKETING_REPORT_DATE to a valid UTC date in YYYY-MM-DD format.');
  }

  // shortcut: one page of 100 campaigns per day, paginate before using this starter for larger accounts.
  const url = new URL(`https://${dataCenter}.api.mailchimp.com/3.0/reports`);
  url.search = new URLSearchParams({
    since_send_time: new Date(start).toISOString(),
    before_send_time: new Date(start + 86_400_000).toISOString(),
    fields: 'reports.clicks.clicks_total,reports.bounces.hard_bounces,reports.bounces.soft_bounces,reports.unsubscribed,total_items',
    count: '100',
  }).toString();

  let payload;
  try {
    const response = await request(url, {
      headers: { authorization: `Basic ${Buffer.from(`inheriti:${key}`).toString('base64')}` },
      redirect: 'error',
      signal: AbortSignal.timeout(15_000),
    });
    if (response.ok) payload = await response.json();
  } catch {
    // Transport details and vendor error bodies are kept out of job logs.
  }
  if (!Array.isArray(payload?.reports) || payload.total_items !== payload.reports.length) {
    throw new Error('Mailchimp did not return a complete report. Retry a failed request or choose a date with at most 100 campaigns.');
  }

  const digest = { reportDate, campaigns: payload.reports.length, clicks: 0, bounces: 0, unsubscribes: 0 };
  for (const report of payload.reports) {
    const counts = [report?.clicks?.clicks_total, report?.bounces?.hard_bounces, report?.bounces?.soft_bounces, report?.unsubscribed];
    if (!counts.every(count => Number.isSafeInteger(count) && count >= 0)) {
      throw new Error('Mailchimp returned an invalid campaign count.');
    }
    const [clicks, hardBounces, softBounces, unsubscribes] = counts;
    digest.clicks += clicks;
    digest.bounces += hardBounces + softBounces;
    digest.unsubscribes += unsubscribes;
  }
  return digest;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    console.log(JSON.stringify(await campaignDigest()));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
