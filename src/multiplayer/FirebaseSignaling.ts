// Firebase Realtime Database REST helpers
// No SDK needed - just fetch()

const DB_URL = 'https://rhythm-ai-a12e3-default-rtdb.firebaseio.com';

/** Write (overwrite) data at path */
export async function dbPut(path: string, data: unknown): Promise<void> {
  const res = await fetch(`${DB_URL}/${path}.json`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  });
  if (!res.ok) throw new Error(`dbPut ${path}: ${res.status} ${res.statusText}`);
}

/** Push (append) a child with auto-generated key. Returns the key. */
export async function dbPost(path: string, data: unknown): Promise<string> {
  const res = await fetch(`${DB_URL}/${path}.json`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  });
  if (!res.ok) throw new Error(`dbPost ${path}: ${res.status} ${res.statusText}`);
  const json = await res.json();
  return json.name;
}

/** Read data at path. Returns null if it does not exist. */
export async function dbGet<T = unknown>(path: string): Promise<T | null> {
  const res = await fetch(`${DB_URL}/${path}.json`);
  if (!res.ok) throw new Error(`dbGet ${path}: ${res.status} ${res.statusText}`);
  return res.json() as Promise<T | null>;
}

/** Delete data at path. */
export async function dbDelete(path: string): Promise<void> {
  await fetch(`${DB_URL}/${path}.json`, { method: 'DELETE' });
}
