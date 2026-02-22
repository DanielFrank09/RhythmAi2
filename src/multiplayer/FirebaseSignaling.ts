// ─────────────────────────────────────────────────────────────────────────────
// FirebaseSignaling – Firebase Realtime Database REST helpers for WebRTC signaling
// ─────────────────────────────────────────────────────────────────────────────
//
// Uses the Firebase RTDB REST API + Server-Sent Events (SSE) for real-time
// signaling. No Firebase JS SDK needed — just fetch() + EventSource.
//
// RTDB structure:
//   rooms/{CODE}/
//     createdAt: number
//     host/
//       offer:  { type, sdp }
//       candidates/
//         {pushId}: { candidate, sdpMid, sdpMLineIndex }
//     guest/
//       answer: { type, sdp }
//       candidates/
//         {pushId}: { candidate, sdpMid, sdpMLineIndex }
//
// ─────────────────────────────────────────────────────────────────────────────

const DB_URL = 'https://rhythm-ai-a12e3-default-rtdb.firebaseio.com';

// ── REST helpers ─────────────────────────────────────────────────────────────

/** Write (overwrite) data at path */
export async function dbPut(path: string, data: unknown): Promise<void> {
  const res = await fetch(`${DB_URL}/${path}.json`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  });
  if (!res.ok) throw new Error(`dbPut failed: ${res.status} ${res.statusText}`);
}

/** Push (append) a child with auto-generated key. Returns the key. */
export async function dbPost(path: string, data: unknown): Promise<string> {
  const res = await fetch(`${DB_URL}/${path}.json`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  });
  if (!res.ok) throw new Error(`dbPost failed: ${res.status} ${res.statusText}`);
  const json = await res.json();
  return json.name; // auto-generated key
}

/** Read data at path. Returns null if it doesn't exist. */
export async function dbGet<T = unknown>(path: string): Promise<T | null> {
  const res = await fetch(`${DB_URL}/${path}.json`);
  if (!res.ok) throw new Error(`dbGet failed: ${res.status} ${res.statusText}`);
  return res.json() as Promise<T | null>;
}

/** Delete data at path. */
export async function dbDelete(path: string): Promise<void> {
  await fetch(`${DB_URL}/${path}.json`, { method: 'DELETE' });
}

// ── Real-time listener via SSE ───────────────────────────────────────────────

export type SSECallback = (eventType: string, dataPath: string, data: unknown) => void;

/**
 * Listen for real-time changes at a Firebase RTDB path via Server-Sent Events.
 *
 * Firebase sends:
 *   - Initial `put` at path "/" with full snapshot
 *   - Subsequent `put` / `patch` events for incremental changes
 *
 * Returns the EventSource so the caller can close it.
 */
export function dbListen(path: string, callback: SSECallback): EventSource {
  const url = `${DB_URL}/${path}.json`;
  const es = new EventSource(url);

  es.addEventListener('put', ((e: MessageEvent) => {
    try {
      const { path: p, data } = JSON.parse(e.data);
      callback('put', p, data);
    } catch (err) {
      console.warn('[FirebaseSignaling] Failed to parse SSE put:', err);
    }
  }) as EventListener);

  es.addEventListener('patch', ((e: MessageEvent) => {
    try {
      const { path: p, data } = JSON.parse(e.data);
      callback('patch', p, data);
    } catch (err) {
      console.warn('[FirebaseSignaling] Failed to parse SSE patch:', err);
    }
  }) as EventListener);

  es.addEventListener('keep-alive', (() => {
    // Firebase sends keep-alive every 30s — ignore
  }) as EventListener);

  es.onerror = () => {
    console.warn('[FirebaseSignaling] SSE error on path:', path);
  };

  return es;
}
