import { renewAll } from '../../lib/accounts.js';
import { blobStore } from '../../lib/store.js';

export default async () => { await renewAll(await blobStore()); };
export const config = { schedule: '@daily' };
