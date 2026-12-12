(() => {
  if (!['http://localhost:3000', 'http://127.0.0.1:3000'].includes(location.origin)) return;

  window.addEventListener('message', async (event) => {
    const message = event.data;
    if (event.source !== window || event.origin !== location.origin ||
        message?.source !== 'option-finder' || typeof message.requestId !== 'string') return;
    if (!['rivas-ping', 'rivas-prepare'].includes(message.type)) return;

    let result;
    try {
      const version = chrome.runtime.getManifest().version;
      result = { ...await chrome.runtime.sendMessage({ type: message.type, order: message.order }), version };
    } catch {
      result = { ok: false, error: 'extension-unavailable' };
    }
    window.postMessage({
      source: 'option-finder-rivas-extension',
      requestId: message.requestId,
      ...result,
    }, location.origin);
  });
})();
