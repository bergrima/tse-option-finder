import {
  restoreOptionPosition, removeManualPositionExtras, validateCollateralAssignments,
  calculatePositionExit, positionDate, positionCapitalBasis, realizedYtmPercent,
  POSITION_FEES,
  type OptionPosition, type ClosedPosition,
} from './positions';

export type PositionLedger = { positions: OptionPosition[]; history: ClosedPosition[] };
export const emptyLedger: PositionLedger = { positions: [], history: [] };
export const RECOVERY_STORAGE_KEY = 'option-finder:positions:before-restore:v1';

export function encodePositionBackup(ledger: PositionLedger, now = new Date()) {
  return JSON.stringify({ format: 'option-finder-positions', backupVersion: 1,
    exportedAt: now.toISOString(), ledger: { version: 3, ...ledger } }, null, 2);
}

export function encodeStoredPositionBackup(raw: string, now = new Date()) {
  decodeLedger(raw); // Validate, but export the original before migrations.
  return JSON.stringify({ format: 'option-finder-positions', backupVersion: 1,
    exportedAt: now.toISOString(), ledger: JSON.parse(raw) }, null, 2);
}

export function decodePositionBackup(raw: string): PositionLedger {
  const parsed = JSON.parse(raw);
  if (parsed?.format === 'option-finder-positions') {
    if (parsed.backupVersion !== 1 || typeof parsed.exportedAt !== 'string' || !Number.isFinite(Date.parse(parsed.exportedAt))) {
      throw new Error('نسخه یا تاریخ فایل پشتیبان معتبر نیست.');
    }
    return decodeLedger(JSON.stringify(parsed.ledger));
  }
  // Also accept earlier raw ledger exports, using the same migration rules.
  return decodeLedger(raw);
}

function sameRecord(a: unknown, b: unknown) {
  const canonical = (value: unknown) => JSON.stringify(value, (_key, item) =>
    item && typeof item === 'object' && !Array.isArray(item)
      ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => a.localeCompare(b))) : item);
  return canonical(a) === canonical(b);
}

export function mergePositionLedgers(current: PositionLedger, incoming: PositionLedger): PositionLedger {
  const existing = new Map<string, { kind: 'active'; value: OptionPosition } | { kind: 'history'; value: ClosedPosition }>([
    ...current.positions.map(position => [position.id, { kind: 'active', value: position }] as const),
    ...current.history.map(record => [record.position.id, { kind: 'history', value: record }] as const),
  ]);
  const positions = [...current.positions];
  const history = [...current.history];
  for (const position of incoming.positions) {
    const saved = existing.get(position.id);
    if (!saved) positions.push(position);
    else if (saved.kind !== 'active' || !sameRecord(saved.value, position)) {
      throw new Error(`موقعیت «${position.name}» با نسخهٔ فعلی تفاوت دارد؛ برای بازگرداندن دقیق فایل، حالت جایگزینی کامل را انتخاب کن.`);
    }
  }
  for (const record of incoming.history) {
    const saved = existing.get(record.position.id);
    if (!saved) history.push(record);
    else if (saved.kind !== 'history' || !sameRecord(saved.value, record)) {
      throw new Error(`سابقهٔ «${record.position.name}» با نسخهٔ فعلی تفاوت دارد؛ ادغام بدون تغییر اطلاعات قبلی ممکن نیست.`);
    }
  }
  // Validate assignments across both sets, not just each file separately.
  return decodeLedger(JSON.stringify({ version: 3, positions, history }));
}

export function decodeLedger(raw: string): PositionLedger {
  const data = JSON.parse(raw);
  if (!data || ![1, 2, 3].includes(data.version) || !Array.isArray(data.positions) ||
    (data.version === 3 && !Array.isArray(data.history))) throw new Error('ساختار فایل موقعیت‌ها معتبر نیست.');
  const records: unknown[] = data.positions;
  const positions = records.map(restoreOptionPosition).map((position) => position && removeManualPositionExtras(position));
  if (!positions.every((position) => position !== null)) throw new Error('ساختار فایل موقعیت‌ها معتبر نیست.');
  const assignmentErrors = validateCollateralAssignments(positions);
  if (assignmentErrors.length) throw new Error(assignmentErrors[0]);
  const savedHistory: ClosedPosition[] = data.version === 3 ? data.history : [];
  const history = savedHistory.map(({ position, exit, result, calculation }) => {
    const restored = restoreOptionPosition(position);
    if (!restored || !exit || !result ||
      ![result.entry, result.exitCashflow, result.shares, result.shareValue, result.profit].every(Number.isFinite) ||
      (result.returnPercent !== null && !Number.isFinite(result.returnPercent)) ||
      (result.holdingDays !== undefined && (!Number.isSafeInteger(result.holdingDays) || result.holdingDays < 0)) ||
      (result.ytmPercent !== undefined && result.ytmPercent !== null && !Number.isFinite(result.ytmPercent)) ||
      (result.estimatedFundProceeds !== undefined && result.estimatedFundProceeds !== null && (!Number.isFinite(result.estimatedFundProceeds) || result.estimatedFundProceeds < 0))) {
      throw new Error('ساختار تاریخچه معتبر نیست.');
    }
    const recalculated = calculatePositionExit(restored, exit, positionDate(exit.date));
    if (calculation) {
      if (typeof calculation.version !== 'string' || !calculation.version || !calculation.fees ||
          !Number.isSafeInteger(result.holdingDays) || result.holdingDays! < 0 ||
          (result.ytmPercent !== null && !Number.isFinite(result.ytmPercent))) throw new Error('نسخهٔ محاسبهٔ تاریخچه معتبر نیست.');
      const actualFees = calculation.fees as Record<string, unknown>;
      const validRate = (rate: unknown) => typeof rate === 'number' && Number.isFinite(rate) && rate >= 0 && rate <= 1;
      if (!Object.entries(POSITION_FEES).every(([key, rates]) => typeof rates === 'number'
        ? validRate(actualFees[key])
        : actualFees[key] && typeof actualFees[key] === 'object' && Object.keys(rates).every(rate => validRate((actualFees[key] as Record<string, unknown>)[rate])))) {
        throw new Error('نرخ‌های ثبت‌شدهٔ تاریخچه معتبر نیستند.');
      }
      if (calculation.entries && (calculation.entries.length !== restored.legs.length || calculation.entries.some((entry, index) =>
        !entry || entry.legId !== restored.legs[index].id || !Number.isFinite(entry.netAmount) || entry.netAmount < 0))) throw new Error('مبالغ ثبت‌شدهٔ پایه‌های تاریخچه معتبر نیستند.');
      // New closed records keep their recorded result when fee rules change.
      return { position: restored, exit, result, calculation };
    }
    const holdingDays = result.holdingDays ?? recalculated.holdingDays;
    const capitalBasis = positionCapitalBasis(restored, result.entry);
    const returnPercent = capitalBasis ? result.profit / capitalBasis * 100 : null;
    return { position: restored, exit, result: {
      ...result,
      returnPercent,
      holdingDays,
      ytmPercent: realizedYtmPercent(returnPercent, holdingDays),
      estimatedFundProceeds: result.estimatedFundProceeds ?? recalculated.estimatedFundProceeds,
    } };
  });
  const ids = [...positions.map(({ id }) => id), ...history.map(({ position }) => position.id)];
  if (new Set(ids).size !== ids.length) throw new Error('شناسهٔ تکراری در موقعیت‌ها وجود دارد.');
  return { positions, history };
}
