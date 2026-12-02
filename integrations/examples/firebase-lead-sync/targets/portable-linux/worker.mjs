import { Firestore } from '@google-cloud/firestore';
import { processLeadBatch } from './lead-sync.mjs';

const results = await processLeadBatch({ firestore: new Firestore() });
if (results.some(({ status }) => status === 'RETRY')) process.exitCode = 1;
