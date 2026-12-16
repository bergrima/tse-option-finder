const RIVAS = 'https://rivas.irfarabi.com';
const LOCAL_ORIGINS = new Set(['http://localhost:3000', 'http://127.0.0.1:3000']);
const MAX_AGE_MS = 5 * 60 * 1000;
const storageKey = (tabId) => `draft:${tabId}`;

function origin(url) {
  try { return new URL(url).origin; } catch { return ''; }
}

function validateOrder(order) {
  return order && ['buy', 'sell'].includes(order.side) &&
    typeof order.ticker === 'string' && order.ticker.trim().length > 0 && order.ticker.length <= 100 &&
    Number.isSafeInteger(order.price) && order.price > 0 &&
    Number.isSafeInteger(order.quantity) && order.quantity > 0 &&
    (order.collateralTicker === undefined || (order.side === 'sell' &&
      typeof order.collateralTicker === 'string' && order.collateralTicker.trim().length > 0 &&
      order.collateralTicker.length <= 100 && order.collateralTicker.trim() !== order.ticker.trim())) &&
    (order.collateral === undefined || (order.side === 'sell' && order.collateralTicker === undefined && validateCollateral(order.collateral, order)));
}

function validateCollateral(collateral, order) {
  if (!collateral || !['cash', 'stock', 'option'].includes(collateral.kind)) return false;
  if (collateral.kind === 'cash') return collateral.ticker === undefined && collateral.quantity === undefined;
  return typeof collateral.ticker === 'string' && collateral.ticker.trim().length > 0 && collateral.ticker.length <= 100 &&
    collateral.ticker.trim() !== order.ticker.trim() && Number.isSafeInteger(collateral.quantity) && collateral.quantity > 0 &&
    (collateral.kind !== 'option' || collateral.quantity === order.quantity);
}

async function queueOrder(order, sender) {
  if (!validateOrder(order)) return { ok: false, error: 'invalid-order' };
  const tabs = await chrome.tabs.query({ url: `${RIVAS}/*` });
  const existing = tabs.filter((tab) => origin(tab.url) === RIVAS || origin(tab.pendingUrl) === RIVAS)
    .sort((a, b) => Number(b.active) - Number(a.active) || (b.lastAccessed ?? 0) - (a.lastAccessed ?? 0))[0];
  const tab = existing ?? await chrome.tabs.create({ url: RIVAS, windowId: sender.tab.windowId, active: false });
  if (tab.id === undefined) return { ok: false, error: 'tab-unavailable' };
  const draft = {
    id: crypto.randomUUID(),
    side: order.side,
    ticker: order.ticker.trim(),
    price: order.price,
    quantity: order.quantity,
    ...(order.collateralTicker ? { collateralTicker: order.collateralTicker.trim() } : {}),
    ...(order.collateral ? { collateral: order.collateral.kind === 'cash' ? { kind: 'cash' }
      : { kind: order.collateral.kind, ticker: order.collateral.ticker.trim(), quantity: order.collateral.quantity } } : {}),
    expiresAt: Date.now() + MAX_AGE_MS,
  };
  await chrome.storage.session.set({ [storageKey(tab.id)]: draft });
  await chrome.tabs.update(tab.id, { active: true });
  const window = await chrome.windows.get(tab.windowId);
  if (window.state === 'minimized') await chrome.windows.update(tab.windowId, { state: 'normal' });
  await chrome.windows.update(tab.windowId, { focused: true });
  // An existing Rivas tab may still contain the content script from before the
  // extension was reloaded. Only report success when the current script
  // explicitly acknowledges this draft. A newly created tab requests the
  // stored draft itself when it finishes loading.
  if (existing) {
    try {
      const delivery = await chrome.tabs.sendMessage(tab.id, { type: order.collateral ? 'rivas-strategy-draft' : 'rivas-draft', draft });
      if (delivery?.accepted === true && delivery.draftId === draft.id &&
        (!order.collateral || delivery.strategyCollateralSelection === true)) return { ok: true };
    } catch { /* Missing or disconnected content script. */ }
    return { ok: false, error: 'rivas-refresh-required', draftQueued: true };
  }
  return { ok: true, pendingLoad: true };
}

async function pending(tabId) {
  const key = storageKey(tabId);
  const draft = (await chrome.storage.session.get(key))[key];
  if (draft && draft.expiresAt > Date.now()) return draft;
  if (draft) await chrome.storage.session.remove(key);
  return null;
}

// Serialize requests so rapid clicks cannot overwrite or clear the wrong draft.
let work = Promise.resolve();
const recentDrafts = new Map();
chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (!sender.tab || sender.frameId !== 0) return false;
  const senderOrigin = origin(sender.url);
  const fromFinder = LOCAL_ORIGINS.has(senderOrigin);
  const fromRivas = senderOrigin === RIVAS;
  if (!fromFinder && !fromRivas) return false;

  async function handle() {
    if (fromFinder && message.type === 'rivas-ping') {
      return { ok: true, collateralSelection: true, strategyCollateralSelection: true, tabReuse: true, deliveryAck: true };
    }
    if (fromFinder && message.type === 'rivas-prepare') {
      const signature = JSON.stringify(message.order);
      const previous = recentDrafts.get(sender.tab.id);
      if (previous?.signature === signature && Date.now() - previous.at < 1500) return previous.reply;
      const reply = await queueOrder(message.order, sender);
      if (reply.ok) {
        for (const [id, value] of recentDrafts) if (Date.now() - value.at >= 1500) recentDrafts.delete(id);
        recentDrafts.set(sender.tab.id, { signature, at: Date.now(), reply });
      }
      return reply;
    }
    if (fromRivas && message.type === 'rivas-pending') return { ok: true, draft: await pending(sender.tab.id) };
    if (fromRivas && message.type === 'rivas-consume') {
      const draft = await pending(sender.tab.id);
      if (draft?.id === message.id) await chrome.storage.session.remove(storageKey(sender.tab.id));
      return { ok: true };
    }
    return { ok: false, error: 'unsupported-message' };
  }
  work = work.then(handle).then(respond, () => respond({ ok: false, error: 'extension-error' }));
  return true;
});

chrome.tabs.onRemoved.addListener((tabId) => {
  void chrome.storage.session.remove(storageKey(tabId));
});
