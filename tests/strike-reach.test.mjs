import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ModuleKind, ScriptTarget, transpileModule } from 'typescript';

const source = readFileSync(
  new URL('../lib/strike-reach.ts', import.meta.url),
  'utf8',
);
const { outputText } = transpileModule(source, {
  compilerOptions: { module: ModuleKind.ESNext, target: ScriptTarget.ES2022 },
});
const { estimateExpiryCeiling, estimateHedgedStrikeReach, formatJalaliMaturity, isOptionTradingSession, tehranMarketClock } =
  await import(
    `data:text/javascript;base64,${Buffer.from(outputText).toString('base64')}`
  );

const clockAt = (iso) => tehranMarketClock(Date.parse(iso));
const intraday = clockAt('2026-11-07T06:30:00Z');
const book = {
  marketDate: '20261107',
  thresholdDate: '20261107',
  fetchedAt: '2026-11-07T06:29:30Z',
  last: 1020,
  closingPrice: 1010,
  yesterday: 1000,
  minimumPrice: 950,
  maximumPrice: 1050,
  assetKind: 'stock',
};

assert.equal(formatJalaliMaturity('2026/11/07', ''), '1405/08/16');
assert.equal(formatJalaliMaturity('2026/11/15', ''), '1405/08/24');
assert.equal(formatJalaliMaturity('2026/12/20', ''), '1405/09/29');
assert.equal(formatJalaliMaturity('2027/01/17', ''), '1405/10/27');
assert.equal(formatJalaliMaturity('', '1405/08/16'), '1405/08/16');
assert.equal(formatJalaliMaturity('bad date', ''), '—');
assert.equal(intraday.minutes, 10 * 60);
assert.equal(isOptionTradingSession(Date.parse('2026-11-07T05:29:00Z')), false);
assert.equal(isOptionTradingSession(Date.parse('2026-11-07T05:30:00Z')), true);
assert.equal(isOptionTradingSession(Date.parse('2026-11-07T09:00:00Z')), false);
assert.equal(isOptionTradingSession(Date.parse('2026-11-06T06:30:00Z')), false);
const projected = estimateExpiryCeiling('2026/11/09', book, intraday);
assert.equal(projected.sessions, 3);
assert.equal(projected.price, 1157);
assert.equal(
  estimateExpiryCeiling('', book, intraday, '۱۴۰۵/۰۸/۱۸').price,
  1157,
);
assert.equal(
  estimateExpiryCeiling('20261109', { ...book, maximumPrice: 1030 }, intraday)
    .price,
  1092,
);
assert.equal(estimateExpiryCeiling('20261107', book, intraday).price, 1050);

const afterClose = clockAt('2026-11-07T10:00:00Z');
const afternoonBook = { ...book, fetchedAt: '2026-11-07T10:00:00Z' };
assert.equal(
  estimateExpiryCeiling('20261107', afternoonBook, afterClose).sessions,
  0,
);
assert.equal(
  estimateExpiryCeiling('20261109', afternoonBook, afterClose).price,
  1113,
);
assert.equal(
  estimateExpiryCeiling(
    '20261107',
    { ...afternoonBook, assetKind: 'fixed-income-etf' },
    afterClose,
  ).sessions,
  1,
);
assert.equal(
  estimateExpiryCeiling(
    '20261108',
    {
      ...afternoonBook,
      thresholdDate: '20261108',
      minimumPrice: 960,
      maximumPrice: 1060,
    },
    afterClose,
  ).price,
  1060,
);

const holidayEve = clockAt('2026-12-22T10:00:00Z');
const holidayBook = {
  ...book,
  marketDate: '20261222',
  thresholdDate: '20261222',
  fetchedAt: '2026-12-22T10:00:00Z',
  last: 1000,
  closingPrice: 1000,
};
const afterHoliday = estimateExpiryCeiling(
  '2026-12-26',
  holidayBook,
  holidayEve,
);
assert.equal(afterHoliday.sessions, 1); // Wednesday holiday, Thursday and Friday closed.
assert.equal(afterHoliday.price, 1050);
assert.equal(
  estimateExpiryCeiling('20261109', { ...book, maximumPrice: 0 }, intraday),
  null,
);
assert.equal(
  estimateExpiryCeiling(
    '20261109',
    { ...book, fetchedAt: '2026-11-07T06:20:00Z' },
    intraday,
  ),
  null,
);
assert.equal(estimateExpiryCeiling('20280320', book, intraday), null);
assert.equal(estimateExpiryCeiling('2026-02-31', book, intraday), null);

const reach = (strike, overrides = {}, maturity = '20261109', clock = intraday) =>
  estimateHedgedStrikeReach(strike, 1000, maturity, { ...book, ...overrides }, clock);
assert.deepEqual(reach(1090), {
  dailyPercent: 3, distancePercent: 9, requiredDays: 3,
  workingDays: 2, availableDays: 3, reachable: true,
});
assert.equal(reach(1091).reachable, false);
// The buy strike is the unconditional eligibility gate; the higher sell
// strike is the optional maximum-profit filter, using the same rule.
assert.equal(reach(1060).reachable, true);
assert.equal(reach(1120).reachable, false);
assert.equal(reach(1090, {}, '20261109', afterClose).reachable, false);
assert.equal(reach(1030, {}, '20261107').reachable, true); // Expiry counts once.
assert.equal(reach(1031, {}, '20261107').reachable, false);
assert.equal(reach(900).requiredDays, 0); // Already beyond the buy strike.
const leveraged = { assetKind: 'equity-etf', maximumPrice: 1060 };
assert.equal(reach(1180, leveraged).dailyPercent, 6);
assert.equal(reach(1180, leveraged).reachable, true);
assert.equal(reach(1181, leveraged).reachable, false);
assert.equal(reach(1180, { ...leveraged, maximumPrice: 0, assetType: 'صندوق اهرمی' }).reachable, true);
assert.equal(reach(1090, { assetKind: 'equity-etf', maximumPrice: 1030 }).dailyPercent, 3);
assert.equal(reach(1090, { assetKind: 'equity-etf', maximumPrice: 0 }), null);
assert.equal(reach(1090, { assetKind: 'equity-etf', maximumPrice: 1050 }), null);
assert.equal(estimateHedgedStrikeReach(1090, 0, '20261109', book, intraday), null);
assert.equal(reach(1090, {}, '20261106'), null);
assert.equal(reach(1090, {}, '20280320'), null);
assert.equal(reach(1090, {}, '2026-12-26', holidayEve).availableDays, 1);
assert.equal(estimateHedgedStrikeReach(1090, 1000, '', book, intraday, '۱۴۰۵/۰۸/۱۸').availableDays, 3);
console.log(
  'Jalali dates, symbol-specific ceilings, session cutoffs, holidays, and unknown results passed.',
);
