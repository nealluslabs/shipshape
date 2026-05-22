/**
 * Quiet API helpers — used for non-critical background requests that must NOT
 * trigger session-expiration redirects on 401 the way apiGet/apiPost do.
 *
 * Centralizing these helpers also lets us add an offline guard once: when the
 * browser reports offline, every quiet* call short-circuits to a synthetic
 * 503 response so callers' existing `res.ok` checks naturally fall through to
 * their no-data branch instead of generating ERR_INTERNET_DISCONNECTED noise.
 */

const API_URL = import.meta.env.VITE_API_URL ?? '';

let quietCsrfToken: string | null = null;

function isOnline(): boolean {
  return typeof navigator === 'undefined' ? true : navigator.onLine !== false;
}

// Synthetic non-ok Response for the offline short-circuit. Status 503
// (Service Unavailable) is the most accurate HTTP code for "the request was
// not attempted because the network is unavailable" and lets existing
// `if (res.ok)` patterns work without any caller-side changes.
function offlineResponse(): Response {
  return new Response(null, { status: 503, statusText: 'Offline' });
}

async function getQuietCsrfToken(): Promise<string | null> {
  if (quietCsrfToken) return quietCsrfToken;
  if (!isOnline()) return null;
  try {
    const res = await fetch(`${API_URL}/api/csrf-token`, { credentials: 'include' });
    if (!res.ok) return null;
    const data = await res.json();
    quietCsrfToken = data.token;
    return quietCsrfToken;
  } catch {
    return null;
  }
}

export async function quietGet(endpoint: string): Promise<Response> {
  if (!isOnline()) return offlineResponse();
  return fetch(`${API_URL}${endpoint}`, { credentials: 'include' });
}

export async function quietPost(endpoint: string, body: object): Promise<Response> {
  if (!isOnline()) return offlineResponse();
  const token = await getQuietCsrfToken();
  return fetch(`${API_URL}${endpoint}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { 'X-CSRF-Token': token } : {}),
    },
    credentials: 'include',
    body: JSON.stringify(body),
  });
}

export async function quietPatch(endpoint: string, body: object): Promise<Response> {
  if (!isOnline()) return offlineResponse();
  const token = await getQuietCsrfToken();
  return fetch(`${API_URL}${endpoint}`, {
    method: 'PATCH',
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { 'X-CSRF-Token': token } : {}),
    },
    credentials: 'include',
    body: JSON.stringify(body),
  });
}
