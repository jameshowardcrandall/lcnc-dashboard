import type { Env } from './types';

/**
 * Check the shared ingest key sent as "Authorization: Bearer <key>".
 * Returns an error Response, or null when the caller is allowed.
 * If INGEST_API_KEY is not configured, every write is refused.
 */
export async function requireIngestKey(request: Request, env: Env): Promise<Response | null> {
  const fail = (status: number, error: string) =>
    new Response(JSON.stringify({ error }), { status, headers: { 'Content-Type': 'application/json' } });

  if (!env.INGEST_API_KEY) return fail(503, 'INGEST_API_KEY is not configured on the Worker');

  const header = request.headers.get('Authorization') || '';
  const given = header.startsWith('Bearer ') ? header.slice(7) : '';
  if (!given || !(await sameSecret(given, env.INGEST_API_KEY))) return fail(401, 'Unauthorized');
  return null;
}

/** Compare fixed-length digests so timing reveals nothing about the key. */
async function sameSecret(a: string, b: string): Promise<boolean> {
  const enc = new TextEncoder();
  const [x, y] = await Promise.all(
    [a, b].map(async s => new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(s)))),
  );
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x[i] ^ y[i];
  return diff === 0;
}
