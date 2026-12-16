export type RivasCollateral = { kind: 'cash' } | { kind: 'stock' | 'option'; ticker: string; quantity: number };
export type RivasOrder = { side: 'buy' | 'sell'; ticker: string; price: number; quantity: number; collateralTicker?: string; collateral?: RivasCollateral };
type ExtensionReply = {
  ok: boolean;
  version?: string;
  collateralSelection?: boolean;
  strategyCollateralSelection?: boolean;
  tabReuse?: boolean;
  deliveryAck?: boolean;
  pendingLoad?: boolean;
  draftQueued?: boolean;
  error?: string;
};
export type ExtensionConnection = 'checking' | 'connected' | 'outdated' | 'unavailable' | 'unsupported-origin';

export function extensionVersionSupported(version?: string) {
  const match = version?.match(/^(\d+)\.(\d+)\.(\d+)$/);
  return Boolean(match && Number(match[1]) === 1 && (Number(match[2]) > 2 || Number(match[2]) === 2 && Number(match[3]) >= 3));
}

export function requestExtension(type: 'rivas-ping' | 'rivas-prepare', order?: RivasOrder): Promise<ExtensionReply | null> {
  return new Promise((resolve) => {
    const requestId = crypto.randomUUID();
    let lastReply: ExtensionReply | null = null;
    const timeout = window.setTimeout(() => finish(lastReply), type === 'rivas-ping' ? 4000 : 5000);
    const retry = type === 'rivas-ping' ? window.setInterval(send, 900) : undefined;
    function finish(result: ExtensionReply | null) {
      window.clearTimeout(timeout);
      if (retry !== undefined) window.clearInterval(retry);
      window.removeEventListener('message', receive);
      resolve(result);
    }
    function receive(event: MessageEvent) {
      if (event.source === window && event.origin === window.location.origin &&
          event.data?.source === 'option-finder-rivas-extension' && event.data.requestId === requestId) {
        const reply: ExtensionReply = event.data;
        if (reply.ok || !lastReply?.ok) lastReply = reply;
        if (type === 'rivas-prepare' ||
          (reply.ok && reply.collateralSelection && reply.tabReuse && reply.deliveryAck)) finish(reply);
      }
    }
    function send() {
      window.postMessage({ source: 'option-finder', type, requestId, order }, window.location.origin);
    }
    window.addEventListener('message', receive);
    send();
  });
}

export async function checkExtension(requireStrategyCollateral = false): Promise<ExtensionConnection> {
  if (!['http://localhost:3000', 'http://127.0.0.1:3000'].includes(window.location.origin)) return 'unsupported-origin';
  const reply = await requestExtension('rivas-ping');
  if (!reply?.ok) return 'unavailable';
  return extensionVersionSupported(reply.version) && reply.collateralSelection && reply.tabReuse && reply.deliveryAck &&
    (!requireStrategyCollateral || reply.strategyCollateralSelection) ? 'connected' : 'outdated';
}

export const connectionLabels: Record<ExtensionConnection, string> = {
  checking: 'در حال بررسی اتصال افزونه ریواس…',
  connected: 'افزونه ریواس متصل است و فرم خرید یا فروش را آماده می‌کند.',
  outdated: 'نسخه نصب‌شده افزونه قدیمی است. در chrome://extensions روی Reload افزونه بزن و سپس همین صفحه را تازه‌سازی کن.',
  unavailable: 'از افزونه پاسخی دریافت نشد. روشن بودن افزونه در chrome://extensions را بررسی و همین صفحه را تازه‌سازی کن.',
  'unsupported-origin': 'این نشانی با افزونه سازگار نیست. Option Finder را از http://localhost:3000 در Chrome باز کن.',
};
