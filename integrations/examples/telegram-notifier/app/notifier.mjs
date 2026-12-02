import { pathToFileURL } from 'node:url';

export async function sendNotification(env = process.env, request = fetch) {
  const { TELEGRAM_BOT_TOKEN: token, TELEGRAM_CHAT_ID: chat } = env;
  if (!token || !/^\d+:[A-Za-z0-9_-]+$/.test(token) || !chat || !/^-?\d+$/.test(chat)) {
    throw new Error('Set a valid bot token through Inheriti and a numeric TELEGRAM_CHAT_ID.');
  }

  try {
    const response = await request(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ chat_id: chat, text: 'Inheriti automation test completed.' }),
      redirect: 'error',
      signal: AbortSignal.timeout(15_000),
    });
    if (response.ok && (await response.json())?.ok === true) return;
  } catch {
    // Transport errors can include the request URL, which contains the bot token.
  }
  throw new Error('Telegram delivery could not be confirmed. Check the test chat before retrying.');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    await sendNotification();
    console.log('Telegram confirmed the test message.');
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
