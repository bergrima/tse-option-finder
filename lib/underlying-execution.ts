type Order = Record<string, unknown>;
const number = (value: unknown) => {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
};

export function executableUnderlyingQuote(orders: Order[], minimum: number, maximum: number, state: string) {
  const validRange = minimum > 0 && maximum >= minimum;
  const validPrice = (price: number) => validRange && price >= minimum && price <= maximum;
  const asks = orders.filter(order => validPrice(number(order.pMeOf)) && number(order.qTitMeOf) > 0)
    .sort((a, b) => number(a.pMeOf) - number(b.pMeOf));
  const bids = orders.filter(order => validPrice(number(order.pMeDem)) && number(order.qTitMeDem) > 0)
    .sort((a, b) => number(b.pMeDem) - number(a.pMeDem));
  const buyQueue = validRange && asks.length === 0 && bids.some(order => number(order.pMeDem) === maximum);
  let buyBlockedReason = '';
  if (!validRange) buyBlockedReason = 'دامنه مجاز قیمت دارایی پایه در دسترس نیست';
  else if (state.trim() !== 'A') buyBlockedReason = 'وضعیت دارایی پایه برای معامله پیوسته مجاز نیست';
  else if (buyQueue) buyBlockedReason = 'دارایی پایه صف خرید است؛ سفارش فروش داخل دامنه مجاز وجود ندارد';
  else if (asks.length === 0) buyBlockedReason = 'سفارش فروش معتبر دارایی پایه داخل دامنه مجاز وجود ندارد';
  const ask = buyBlockedReason ? 0 : number(asks[0].pMeOf);
  let sellBlockedReason = '';
  if (!validRange) sellBlockedReason = 'دامنه مجاز قیمت دارایی پایه در دسترس نیست';
  else if (state.trim() !== 'A') sellBlockedReason = 'وضعیت دارایی پایه برای معامله پیوسته مجاز نیست';
  else if (bids.length === 0) sellBlockedReason = 'سفارش خرید معتبر دارایی پایه داخل دامنه مجاز وجود ندارد';
  const bid = sellBlockedReason ? 0 : number(bids[0].pMeDem);
  return {
    tradingActive: state.trim() === 'A',
    bid,
    bidVolume: bid > 0 ? bids.filter(order => number(order.pMeDem) === bid).reduce((sum, order) => sum + number(order.qTitMeDem), 0) : 0,
    sellBlockedReason,
    ask,
    askVolume: ask > 0 ? asks.filter(order => number(order.pMeOf) === ask).reduce((sum, order) => sum + number(order.qTitMeOf), 0) : 0,
    buyBlockedReason,
    buyQueue,
    sellQueue: validRange && bids.length === 0 && asks.some(order => number(order.pMeOf) === minimum),
    minimumPrice: minimum,
    maximumPrice: maximum,
  };
}
