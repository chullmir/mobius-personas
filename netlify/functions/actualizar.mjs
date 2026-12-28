import { syncAll } from '../../lib/accounts.js';
import { blobStore } from '../../lib/store.js';

// Trae posteos y estadísticas, y de paso renueva los tokens de Instagram.
export default async () => { await syncAll(await blobStore()); };
export const config = { schedule: '@daily' };
