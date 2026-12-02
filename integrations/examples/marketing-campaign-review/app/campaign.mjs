import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

const identifier = /^[a-z0-9]{1,40}$/iu;

export async function campaign(args, env, request = fetch, report = () => {}) {
  const [action, value, ...extra] = args;
  if (!value || extra.length || !['draft', 'checklist', 'send'].includes(action)) {
    throw new Error('Use draft CONTENT.json, checklist CAMPAIGN_ID, or send CAMPAIGN_ID for an approved test send.');
  }
  if (!/^[a-z]{2}\d{1,3}$/u.test(env.MAILCHIMP_DATA_CENTER ?? '') || !identifier.test(env.MAILCHIMP_TEST_AUDIENCE_ID ?? '')) {
    throw new Error('Set MAILCHIMP_DATA_CENTER and MAILCHIMP_TEST_AUDIENCE_ID for the test account.');
  }
  const token = action === 'send' ? env.MAILCHIMP_SEND_API_KEY : env.MAILCHIMP_DRAFT_API_KEY;
  if (!token || /\s/u.test(token)) throw new Error('The required protected Mailchimp credential is unavailable.');

  async function call(path, method = 'GET', data) {
    let response;
    try {
      response = await request(`https://${env.MAILCHIMP_DATA_CENTER}.api.mailchimp.com/3.0/campaigns${path}`, {
        method,
        redirect: 'error',
        signal: AbortSignal.timeout(10_000),
        headers: { authorization: `Bearer ${token}`, ...(data === undefined ? {} : { 'content-type': 'application/json' }) },
        ...(data === undefined ? {} : { body: JSON.stringify(data) }),
      });
    } catch {
      throw new Error('The Mailchimp request could not be confirmed. Check the campaign in Mailchimp before retrying.');
    }
    if (!response.ok) throw new Error(`Mailchimp rejected the campaign action (HTTP ${response.status}).`);
    if (response.status === 204) return undefined;
    try { return await response.json(); }
    catch { throw new Error('Mailchimp returned an invalid response. Check the campaign before retrying.'); }
  }

  let id = value;
  if (action === 'draft') {
    const input = JSON.parse(await readFile(value, 'utf8'));
    if (!input || !['title', 'subject', 'fromName', 'replyTo', 'html'].every(key =>
      typeof input[key] === 'string' && input[key].trim().length > 0)) {
      throw new Error('Campaign content requires title, subject, fromName, replyTo and html.');
    }
    const created = await call('', 'POST', {
      type: 'regular',
      recipients: { list_id: env.MAILCHIMP_TEST_AUDIENCE_ID },
      settings: { title: input.title, subject_line: input.subject, from_name: input.fromName, reply_to: input.replyTo },
    });
    id = created?.id;
    if (typeof id !== 'string' || !identifier.test(id)) throw new Error('Mailchimp did not return a valid draft ID.');
    report({ campaignId: id, draftCreated: true });
    await call(`/${id}/content`, 'PUT', { html: input.html });
  }
  if (!identifier.test(id)) throw new Error('Invalid campaign ID.');
  if (action === 'send') {
    const reviewed = await call(`/${id}`);
    if (reviewed?.id !== id || reviewed?.status !== 'save' || reviewed?.type !== 'regular' ||
        reviewed?.recipients?.list_id !== env.MAILCHIMP_TEST_AUDIENCE_ID) {
      throw new Error('The reviewed campaign is unavailable or belongs to a different audience.');
    }
  }
  const checklist = await call(`/${id}/send-checklist`);
  if (typeof checklist?.is_ready !== 'boolean') throw new Error('Mailchimp did not return a valid send checklist.');
  if (action !== 'send') return { campaignId: id, ready: checklist.is_ready };
  if (!checklist.is_ready) throw new Error('Mailchimp still requires review before sending.');
  await call(`/${id}/actions/send`, 'POST');
  return { campaignId: id, sendAccepted: true };
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const log = result => process.stdout.write(`${JSON.stringify(result)}\n`);
  try { log(await campaign(process.argv.slice(2), process.env, fetch, log)); }
  catch (error) {
    const message = error instanceof SyntaxError || error?.code
      ? 'Could not read campaign content. Check the local JSON file.'
      : error.message;
    process.stderr.write(`${message}\n`);
    process.exitCode = 1;
  }
}
