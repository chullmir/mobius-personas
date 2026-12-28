import { handleApi } from '../../lib/api.js';
import { blobStore } from '../../lib/store.js';

export default async (req) => handleApi(req, await blobStore());
export const config = { path: '/api/*' };
