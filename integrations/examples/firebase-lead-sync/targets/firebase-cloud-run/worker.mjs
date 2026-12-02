import { Firestore } from '@google-cloud/firestore';
import { processLeadBatch } from './lead-sync.mjs';

const firestore = new Firestore();

export async function run() {
  const queueId = process.env.INHERITI_QUEUE_ID ?? process.argv.find(value => value.startsWith('--queue-id='))?.slice('--queue-id='.length);
  return processLeadBatch({ firestore, queueId });
}

if (process.argv[1]?.endsWith('/worker.mjs')) {
  await run();
}
