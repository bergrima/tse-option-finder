export type OptionRow = {
  quoteFetchedAt?: string;
  contractSize?: number;
  id: string;
  ticker: string;
  type: 'call' | 'put';
  underlying: string;
  underlyingInsCode: string;
  market: 'بورس' | 'فرابورس';
  lastPrice: number;
  bid: number;
  bidVolume: number;
  ask: number;
  askVolume: number;
  strikePrice: number;
  daysToMaturity: number;
  maturity: string;
  maturityJalali: string;
  openInterest: number;
  volume: number;
  underlyingLast: number;
  underlyingClosingPrice?: number;
  underlyingYesterday: number;
};

export type OptionsApiResponse = {
  data: OptionRow[];
  meta: {
    fetchedAt: string;
    warnings?: string[];
    sources?: { label: string; fetchedAt: string; healthy: boolean; error?: string }[];
  };
};

export type UnderlyingOrderBook = {
  tradingActive?: boolean;
  buyQueue?: boolean;
  sellQueue?: boolean;
  bid?: number;
  bidVolume?: number;
  sellBlockedReason?: string;
  marketDate?: string;
  thresholdDate?: string;
  closingPrice?: number;
  minimumPrice?: number;
  maximumPrice?: number;
  buyBlockedReason?: string;
  insCode: string;
  fundSymbol?: string;
  ask: number;
  askVolume: number;
  last: number;
  yesterday: number;
  marketTime: number;
  fetchedAt: string;
  isEtf: boolean;
  assetKind:
    | 'stock'
    | 'equity-etf'
    | 'mixed-etf'
    | 'fixed-income-etf'
    | 'commodity-etf';
  assetType: string;
};

export type OptionPair = {
  strikePrice: number;
  call?: OptionRow;
  put?: OptionRow;
};

export type Moneyness = 'ITM' | 'ATM' | 'OTM';

export type Maturity = {
  key: string;
  gregorian: string;
  jalali: string;
  days: number;
};

export function getMaturityKey(row: OptionRow) {
  return `${row.maturity}|${row.maturityJalali}|${row.daysToMaturity}`;
}

export function getCallMoneyness(spot: number, strike: number): Moneyness {
  if (spot === strike) return 'ATM';
  return spot > strike ? 'ITM' : 'OTM';
}

export function rowsForUnderlying(rows: OptionRow[], underlying: string) {
  return rows.filter((row) => row.underlying === underlying);
}

export function findDefaultUnderlying(rows: OptionRow[]) {
  const totals = new Map<string, number>();
  for (const row of rows) {
    totals.set(
      row.underlying,
      (totals.get(row.underlying) ?? 0) + row.openInterest,
    );
  }
  return [...totals.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? '';
}

export function firstMaturity(rows: OptionRow[], underlying: string) {
  return (
    rowsForUnderlying(rows, underlying)
      .sort((a, b) => a.daysToMaturity - b.daysToMaturity)
      .map(getMaturityKey)[0] ?? ''
  );
}

export function listMaturities(rows: OptionRow[]): Maturity[] {
  const unique = new Map<string, Maturity>();
  for (const row of rows) {
    const key = getMaturityKey(row);
    unique.set(key, {
      key,
      gregorian: row.maturity,
      jalali: row.maturityJalali,
      days: row.daysToMaturity,
    });
  }
  return [...unique.values()].sort((a, b) => a.days - b.days);
}

export function pairOptionsByStrike(rows: OptionRow[]): OptionPair[] {
  const grouped = new Map<number, OptionPair>();
  for (const row of rows) {
    const pair = grouped.get(row.strikePrice) ?? {
      strikePrice: row.strikePrice,
    };
    pair[row.type] = row;
    grouped.set(row.strikePrice, pair);
  }
  return [...grouped.values()].sort((a, b) => a.strikePrice - b.strikePrice);
}
