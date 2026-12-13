import type { UnderlyingOrderBook } from '../domain/market';

const DAY = 86_400_000;
const MARKET_ZONE = 'Asia/Tehran';
const persianDate = new Intl.DateTimeFormat('fa-IR-u-ca-persian', {
  timeZone: 'UTC',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});
const persianDateKey = new Intl.DateTimeFormat('fa-IR-u-ca-persian-nu-latn', {
  timeZone: 'UTC',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});
const tehranDateTime = new Intl.DateTimeFormat('sv-SE', {
  timeZone: MARKET_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

function gregorianDay(value: string | undefined) {
  const match = value?.match(/^(\d{4})[-/]?(\d{2})[-/]?(\d{2})$/);
  if (!match || Number(match[1]) < 1900) return null;
  const iso = `${match[1]}-${match[2]}-${match[3]}`;
  const day = Date.parse(`${iso}T00:00:00Z`);
  return Number.isFinite(day) &&
    new Date(day).toISOString().slice(0, 10) === iso
    ? day
    : null;
}

export function formatJalaliMaturity(gregorian: string, jalali: string) {
  const day = gregorianDay(gregorian);
  if (day !== null) return persianDate.format(day);
  return (
    jalaliKey(jalali || gregorian)?.replace(
      /\d/g,
      (digit) => '۰۱۲۳۴۵۶۷۸۹'[Number(digit)],
    ) ?? '—'
  );
}

function jalaliKey(value: string) {
  const match = value
    .replace(/[۰-۹]/g, (digit) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(digit)))
    .match(/^(1[34]\d{2})[-/]?(\d{2})[-/]?(\d{2})$/);
  return match ? `${match[1]}/${match[2]}/${match[3]}` : null;
}

// Published Iranian holiday calendars for 1405 and 1406. Unknown years are
// deliberately left unclassified so the filter cannot hide an uncertain row.
// https://taghvimshamsi.ir/holidays/1405/
// https://persiancalendar.rahanetmci.com/1406/
const calendarStart = Date.UTC(2026, 2, 21);
const calendarEnd = Date.UTC(2028, 2, 19);
const holidays = new Set(
  [
    '2026-03-21',
    '2026-03-22',
    '2026-03-23',
    '2026-03-24',
    '2026-04-01',
    '2026-04-02',
    '2026-04-14',
    '2026-05-27',
    '2026-06-04',
    '2026-06-05',
    '2026-06-24',
    '2026-06-25',
    '2026-08-04',
    '2026-08-12',
    '2026-08-13',
    '2026-08-21',
    '2026-08-30',
    '2026-11-13',
    '2026-12-23',
    '2027-01-06',
    '2027-01-24',
    '2027-02-11',
    '2027-02-28',
    '2027-03-10',
    '2027-03-11',
    '2027-03-20',
    '2027-03-21',
    '2027-03-22',
    '2027-03-23',
    '2027-03-24',
    '2027-04-01',
    '2027-04-02',
    '2027-04-03',
    '2027-05-17',
    '2027-05-25',
    '2027-06-04',
    '2027-06-05',
    '2027-06-15',
    '2027-06-16',
    '2027-07-25',
    '2027-08-02',
    '2027-08-03',
    '2027-08-11',
    '2027-08-20',
    '2027-11-03',
    '2027-12-12',
    '2027-12-26',
    '2028-01-13',
    '2028-02-11',
    '2028-02-18',
    '2028-02-27',
    '2028-02-28',
    '2028-03-19',
  ].map((date) => Date.parse(`${date}T00:00:00Z`)),
);

function isTradingDay(day: number) {
  const weekday = new Date(day).getUTCDay();
  return weekday !== 4 && weekday !== 5 && !holidays.has(day);
}

function maturityDay(gregorian: string, jalali: string) {
  const parsed = gregorianDay(gregorian);
  if (parsed !== null) return parsed;
  const target = jalaliKey(jalali || gregorian);
  if (!target) return null;
  let low = calendarStart / DAY;
  let high = calendarEnd / DAY;
  while (low <= high) {
    const middle = Math.floor((low + high) / 2);
    const key = persianDateKey.format(middle * DAY);
    if (key === target) return middle * DAY;
    if (key < target) low = middle + 1;
    else high = middle - 1;
  }
  return null;
}

export function tehranMarketClock(now: number) {
  const [date, time] = tehranDateTime.format(now).split(' ');
  const [hour, minute] = time.split(':').map(Number);
  return { day: gregorianDay(date)!, minutes: hour * 60 + minute, now };
}

export function isOptionTradingSession(now: number) {
  const { day, minutes } = tehranMarketClock(now);
  return isTradingDay(day) && minutes >= 9 * 60 && minutes < 12 * 60 + 30;
}

// User-defined linear reachability rule, independent of the compounded ceiling.
export function estimateHedgedStrikeReach(
  strike: number,
  spot: number,
  maturity: string,
  book: UnderlyingOrderBook | null | undefined,
  clock: ReturnType<typeof tehranMarketClock>,
  jalaliMaturity = '',
) {
  const expiry = maturityDay(maturity, jalaliMaturity);
  if (expiry === null || clock.day < calendarStart || expiry > calendarEnd ||
    expiry < clock.day || !Number.isFinite(spot) || spot <= 0 ||
    !Number.isFinite(strike) || strike <= 0) return null;

  const assetType = (book?.assetType ?? '').replaceAll('ي', 'ی').replaceAll('ك', 'ک');
  let dailyPercent: 3 | 6 | null = null;
  if (book?.assetKind === 'stock') dailyPercent = 3;
  else if (assetType.includes('اهرم')) dailyPercent = 6;
  else if (book?.assetKind === 'equity-etf') {
    const reference = book.thresholdDate && book.thresholdDate !== book.marketDate
      ? book.closingPrice : book.yesterday;
    const upper = reference && reference > 0
      ? ((book.maximumPrice ?? 0) / reference - 1) * 100 : Number.NaN;
    if (Math.abs(upper - 6) < 0.15) dailyPercent = 6;
    else if (Math.abs(upper - 3) < 0.15) dailyPercent = 3;
  } else if (book?.assetKind === 'mixed-etf' || book?.assetKind === 'fixed-income-etf') {
    dailyPercent = 3;
  }
  if (dailyPercent === null) return null;

  const sessionEnd = book?.assetKind === 'fixed-income-etf' ? 18 * 60 : 12 * 60 + 30;
  let workingDays = 0;
  for (let day = clock.day; day < expiry; day += DAY) {
    if (isTradingDay(day) && (day !== clock.day || clock.minutes < sessionEnd)) workingDays++;
  }
  const availableDays = workingDays + 1; // Include expiry itself exactly once.
  const distancePercent = Math.max(0, (strike - spot) / spot * 100);
  const requiredDays = distancePercent / dailyPercent;
  return {
    dailyPercent, distancePercent, requiredDays, workingDays, availableDays,
    reachable: requiredDays <= availableDays + 1e-10,
  };
}

export function estimateExpiryCeiling(
  maturity: string,
  book: UnderlyingOrderBook | null | undefined,
  clock: ReturnType<typeof tehranMarketClock>,
  jalaliMaturity = '',
) {
  const expiry = maturityDay(maturity, jalaliMaturity);
  const { day: today, minutes } = clock;
  if (
    expiry === null ||
    today < calendarStart ||
    expiry > calendarEnd ||
    expiry < today
  )
    return null;

  const sessionEnd =
    book?.assetKind === 'fixed-income-etf' ? 18 * 60 : 12 * 60 + 30;
  const todayAvailable = isTradingDay(today) && minutes < sessionEnd;
  let futureSessions = 0;
  for (let day = today + DAY; day <= expiry; day += DAY) {
    if (isTradingDay(day)) futureSessions++;
  }
  const sessions = futureSessions + Number(todayAvailable);
  const marketDay = gregorianDay(book?.marketDate);
  const fetchedAt = Date.parse(book?.fetchedAt ?? '');
  const last = book?.last ?? 0;
  const closing = book?.closingPrice ?? 0;
  if (
    marketDay === null ||
    marketDay > today ||
    !Number.isFinite(last) ||
    last <= 0 ||
    !Number.isFinite(fetchedAt) ||
    clock.now - fetchedAt > 180_000
  )
    return null;
  for (let day = marketDay + DAY; day < today; day += DAY) {
    if (isTradingDay(day)) return null;
  }
  if (sessions === 0) return { sessions, price: last, upperRate: null };

  let firstSession = todayAvailable ? today : today + DAY;
  while (!isTradingDay(firstSession)) firstSession += DAY;
  const thresholdDay = gregorianDay(book?.thresholdDate) ?? marketDay;
  if (thresholdDay !== firstSession && thresholdDay !== marketDay) return null;
  const reference =
    thresholdDay === marketDay ? (book?.yesterday ?? 0) : closing;
  const upper = book?.maximumPrice ?? 0;
  const lower = book?.minimumPrice ?? 0;
  if (
    !Number.isFinite(reference) ||
    !Number.isFinite(upper) ||
    !Number.isFinite(lower) ||
    reference <= 0 ||
    lower <= 0 ||
    lower > reference ||
    upper < reference ||
    lower >= upper
  )
    return null;

  const multiplier = upper / reference;
  const hasFirstCeiling = thresholdDay === firstSession;
  if (!hasFirstCeiling && (!Number.isFinite(closing) || closing <= 0))
    return null;
  const start = hasFirstCeiling ? upper : closing;
  const projected = start * multiplier ** (sessions - Number(hasFirstCeiling));
  if (!Number.isFinite(projected)) return null;
  // A published limit can be fractional. Compare at rial precision without
  // creating an extra rial from floating-point noise at an exact strike.
  const price = Math.max(
    last,
    Math.floor(projected + Math.min(1e-6, projected * Number.EPSILON * 4)),
  );
  return { sessions, price, upperRate: multiplier - 1 };
}
