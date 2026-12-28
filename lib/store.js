// Documentos JSON por clave. En Netlify van a Blobs; en local, a archivos dentro de data/.
import { mkdir, readFile, writeFile, rename, rm, readdir } from 'node:fs/promises';
import { join } from 'node:path';

export function fileStore(dir) {
  const path = (key) => join(dir, `${key.replace('/', '__')}.json`);
  return {
    async get(key) {
      try { return JSON.parse(await readFile(path(key), 'utf8')); } catch (e) {
        if (e.code === 'ENOENT') return null;
        throw e;
      }
    },
    async set(key, value) {
      await mkdir(dir, { recursive: true, mode: 0o700 });
      const tmp = `${path(key)}.${crypto.randomUUID()}.tmp`;
      await writeFile(tmp, JSON.stringify(value), { mode: 0o600 });
      await rename(tmp, path(key));
    },
    /** Crea la clave solo si no existe. Devuelve si la creó. */
    async create(key, value) {
      await mkdir(dir, { recursive: true, mode: 0o700 });
      try { await writeFile(path(key), JSON.stringify(value), { flag: 'wx', mode: 0o600 }); return true; } catch (e) {
        if (e.code === 'EEXIST') return false;
        throw e;
      }
    },
    del: (key) => rm(path(key), { force: true }),
    async keys(prefix) {
      const names = await readdir(dir).catch(() => []);
      return names.filter((n) => n.startsWith(`${prefix}__`) && n.endsWith('.json'))
        .map((n) => n.slice(0, -5).replace('__', '/'));
    },
  };
}

export async function blobStore() {
  const { getStore } = await import('@netlify/blobs');
  const s = getStore({ name: 'mobius', consistency: 'strong' });
  return {
    get: (key) => s.get(key, { type: 'json' }),
    set: (key, value) => s.setJSON(key, value),
    create: async (key, value) => (await s.setJSON(key, value, { onlyIfNew: true })).modified,
    del: (key) => s.delete(key),
    keys: async (prefix) => (await s.list({ prefix: `${prefix}/` })).blobs.map((b) => b.key),
  };
}

export const all = async (store, prefix) =>
  (await Promise.all((await store.keys(prefix)).map((k) => store.get(k)))).filter(Boolean);
