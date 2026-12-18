// One CSRF token serves every write for as long as its cookie lives (an hour). Asking for a new one before each action doubled the requests
// for every sign-in, vote and staff click, so the token is kept and reused.
let token: string | null = null;
let fetchedAt = 0;
const MAX_AGE_MS = 45 * 60 * 1000;   // the cookie lasts 60 minutes; renew well before that

export async function csrfToken(fresh = false): Promise<string> {
  if (!fresh && token && Date.now() - fetchedAt < MAX_AGE_MS) return token;
  const res = await fetch('/api/csrf', { credentials: 'same-origin' });
  token = ((await res.json()) as { token: string }).token;
  fetchedAt = Date.now();
  return token;
}

export function forgetCsrfToken(): void { token = null; }

// A write the server refused ONLY because the token was stale (another tab asked for a new one, or the cookie ran out). Nothing ran, so sending it again is safe.
async function staleToken(res: Response): Promise<boolean> {
  if (res.status !== 403) return false;
  const body = (await res.clone().json().catch(() => null)) as { error?: { code?: string; message?: string } } | null;
  return body?.error?.code === 'FORBIDDEN' && body.error.message === 'Invalid request.';
}

// POST a JSON body with the CSRF header. Retries once with a fresh token if the first one was stale.
export async function postJson(path: string, body: unknown): Promise<Response> {
  const send = async (fresh: boolean) => fetch(path, { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': await csrfToken(fresh) }, body: JSON.stringify(body) });
  const first = await send(false);
  return (await staleToken(first)) ? send(true) : first;
}
