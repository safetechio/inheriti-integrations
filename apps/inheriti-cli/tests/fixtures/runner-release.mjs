import { randomBytes, createCipheriv } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { build } from 'esbuild';
import { encodeAssetContainer } from '@safetech/inheriti-core-sdk/core/protocols/ssdp+';
import { createNodeSsdpV2Processor } from '@safetech/inheriti-core-sdk/node';
import { Id } from '@safetech/safekey-agent-sdk';

const output = process.argv[2];
const planId = '02f2f0ad-0c54-4f71-a0f3-e5d85f68bf70';
const credential = process.argv[3] === 'replacement' ? 'synthetic-replacement' : 'synthetic-only';
const asset = encodeAssetContainer([{ id: 'asset-1', type: 'text', data: Buffer.from(JSON.stringify({ key: credential })) }]);
const split = await createNodeSsdpV2Processor().split(asset, { planId, threshold: 2, total: 3 }).result;
const master = randomBytes(32);
const dek = randomBytes(32);
function encrypt(key, data) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  return [iv, Buffer.concat([cipher.update(data), cipher.final(), cipher.getAuthTag()])];
}
function share(data, shareType) {
  return { id: Id.generate(), storageLayerId: Id.generate(), shareType,
    data: encrypt(dek, data).map(part => part.toString('base64')).join(':') };
}
await writeFile(output + '/material.json', JSON.stringify({
  master: master.toString('hex'), planKey: Buffer.concat(encrypt(master, dek)).toString('base64'),
  custodian: share(split.keyShares[1], 'CUSTODIAN_KEY_SHARD'),
  shares: [share(split.dataShares[0], 'DATA_SHARD'), share(split.dataShares[1], 'BACKUP_SHARD'),
    share(split.keyShares[0], 'VALIDATOR_SHARD')],
}), { mode: 0o600 });
await build({ entryPoints: ['tests/fixtures/runner-business.cjs'], bundle: true, platform: 'node',
  outfile: output + '/business.cjs', format: 'cjs', target: 'node22' });
