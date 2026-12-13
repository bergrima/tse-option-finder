// Share concurrent feed requests across tabs/users in the same server process.
// Each caller receives its own body; failures are never cached.
export function createResponseCache(load: () => Promise<Response>, ttlMs = 500) {
  let pending: Promise<Response> | null = null;
  let cached: { response: Response; expiresAt: number } | null = null;
  return async () => {
    if (cached && cached.expiresAt > Date.now()) return cached.response.clone();
    if (!pending) {
      pending = load().then(response => {
        if (response.ok) cached = { response: response.clone(), expiresAt: Date.now() + ttlMs };
        return response;
      }).finally(() => { pending = null; });
    }
    return (await pending).clone();
  };
}
