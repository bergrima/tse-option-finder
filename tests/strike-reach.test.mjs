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
const { estimateExpiryCeiling, formatJalaliMaturity, isOptionTradingSession, tehranMarketClock } =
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

assert.equal(formatJalaliMaturity('2026/11/07', ''), '۱۴۰۵/۰۸/۱۶');
assert.equal(formatJalaliMaturity('2026/11/15', ''), '۱۴۰۵/۰۸/۲۴');
assert.equal(formatJalaliMaturity('2026/12/20', ''), '۱۴۰۵/۰۹/۲۹');
assert.equal(formatJalaliMaturity('2027/01/17', ''), '۱۴۰۵/۱۰/۲۷');
assert.equal(formatJalaliMaturity('', '1405/08/16'), '۱۴۰۵/۰۸/۱۶');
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
console.log(
  'Jalali dates, symbol-specific ceilings, session cutoffs, holidays, and unknown results passed.',
);
