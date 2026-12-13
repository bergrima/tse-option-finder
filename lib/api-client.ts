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

  // A long-running dashboard may visit hundreds of symbols. Keep expired
  // quote bodies from accumulating across those visits.
  for (const [key, value] of responseCache) {
    if (value.expiresAt <= Date.now()) responseCache.delete(key);
  }

  const cached = responseCache.get(url);
  if (ttlMs > 0 && cached && cached.expiresAt > Date.now()) return cached.response.clone();
  if (cached) responseCache.delete(url);

  let request = inFlight.get(url);
  if (!request) {
    request = fetch(url, { cache: 'no-store' })
      .then((response) => {
        if (response.ok && ttlMs > 0) {
          if (responseCache.size >= 100) responseCache.delete(responseCache.keys().next().value!);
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

  // One consumer leaving must not cancel another consumer's shared request,
  // but it must stop waiting immediately rather than waiting for the network.
  const response = signal ? await new Promise<Response>((resolve, reject) => {
    const onAbort = () => reject(abortError());
    signal.addEventListener('abort', onAbort, { once: true });
    request.then(resolve, reject).finally(() => signal.removeEventListener('abort', onAbort));
  }) : await request;
  if (signal?.aborted) throw abortError();
  return response.clone();
}
