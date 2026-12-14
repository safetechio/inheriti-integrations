async function challengeAuthority(record, apiOrigin, nonce) {
  if (typeof nonce !== 'string' || nonce.length > 2048 || !record?.authority ||
      !Number.isSafeInteger(record.expiresAt) || record.expiresAt <= Date.now()) throw new Error('untrusted_authority');
  const url = new URL(record.authority.endpoint);
  if (url.protocol !== 'https:' || url.username || url.password || url.hash || url.origin === new URL(apiOrigin).origin)
    throw new Error('untrusted_authority');
  const refresh = !/^[0-9a-f]{64}$/.test(nonce);
  if (refresh) {
    const fields = JSON.parse(nonce);
    if (!Array.isArray(fields) || fields.length !== 4 || typeof fields[0] !== 'string' ||
        fields[0] !== record.authority.refreshTicket || !Number.isSafeInteger(fields[1]) || fields[1] < 1 ||
        typeof fields[2] !== 'string' || !/^sha256:[a-f0-9]{64}$/.test(fields[2]) || fields[3] !== false ||
        JSON.stringify(fields) !== nonce) throw new Error('untrusted_authority');
    url.pathname += '/refresh';
  }
  const response = await fetch(url, { method: 'POST', body: nonce, redirect: 'error', credentials: 'omit',
    cache: 'no-store', referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(30000) });
  const size = Number(response.headers.get('content-length'));
  if (!response.ok || response.headers.has('content-encoding') ||
      (refresh ? !Number.isSafeInteger(size) || size < 1 || size > 4194304 : size !== 64)) throw new Error('untrusted_authority');
  const signature = new Uint8Array(await response.arrayBuffer());
  if (signature.length !== size) throw new Error('untrusted_authority');
  return signature;
}
module.exports = { challengeAuthority };
