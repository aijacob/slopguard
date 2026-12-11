import { TIMEOUT_MS, USER_AGENT } from './constants.js';

export class NetworkError extends Error {
  constructor(message, { status, cause } = {}) {
    super(message);
    this.name = 'NetworkError';
    this.status = status;
    if (cause) this.cause = cause;
  }
}

// One outbound request. Returns { status, body, json() } or throws NetworkError.
// 404/410 are returned (not thrown) so callers can treat them as "not found".
export async function request(url, { fetchImpl = globalThis.fetch, timeoutMs = TIMEOUT_MS, headers = {} } = {}) {
  let res;
  try {
    res = await fetchImpl(url, {
      headers: { 'User-Agent': USER_AGENT, Accept: 'application/json', ...headers },
      signal: AbortSignal.timeout(timeoutMs),
      redirect: 'follow',
    });
  } catch (err) {
    const timedOut = err && (err.name === 'TimeoutError' || err.name === 'AbortError');
    throw new NetworkError(timedOut ? `timed out after ${timeoutMs}ms: ${url}` : `request failed: ${url}`, { cause: err });
  }
  const status = res.status;
  if (status === 429) throw new NetworkError(`rate limited (429): ${url}`, { status });
  if (status >= 500) throw new NetworkError(`server error (${status}): ${url}`, { status });
  let body;
  try {
    body = await res.text();
  } catch (err) {
    throw new NetworkError(`could not read response: ${url}`, { status, cause: err });
  }
  return {
    status,
    ok: status >= 200 && status < 300,
    notFound: status === 404 || status === 410,
    body,
    json() {
      try {
        return JSON.parse(body);
      } catch (err) {
        throw new NetworkError(`malformed JSON from ${url}`, { status, cause: err });
      }
    },
  };
}

// Any other unexpected status (401, 403, 400...) is not proof the package is
// missing, so it counts as "could not verify".
export function unexpected(res, url) {
  return new NetworkError(`unexpected status ${res.status}: ${url}`, { status: res.status });
}

// A 2xx response whose body is not the document we expected.
export function malformed(url, what) {
  return new NetworkError(`malformed ${what} from ${url}`);
}
