type CachedResponse = { expiresAt: number; response: Response };

const responseCache = new Map<string, CachedResponse>();
const inFlight = new Map<string, Promise<Response>>();

function abortError() {
  return new DOMException('The operation was aborted.', 'AbortError');
}

export async function fetchDeduped(
  url: string,
  { signal, ttlMs = 1_000 }: { signal?: AbortSignal; ttlMs?: number } = {},
) {
  if (signal?.aborted) throw abortError();

  const cached = responseCache.get(url);
  if (cached && cached.expiresAt > Date.now()) return cached.response.clone();
  if (cached) responseCache.delete(url);

  let request = inFlight.get(url);
  if (!request) {
    request = fetch(url, { cache: 'no-store' })
      .then((response) => {
        if (response.ok && ttlMs > 0) {
          responseCache.set(url, {
            expiresAt: Date.now() + ttlMs,
            response: response.clone(),
          });
        }
        return response;
      })
      .finally(() => inFlight.delete(url));
    inFlight.set(url, request);
  }

  const response = await request;
  if (signal?.aborted) throw abortError();
  return response.clone();
}
