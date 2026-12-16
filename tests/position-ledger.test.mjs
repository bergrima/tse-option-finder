import assert from 'node:assert/strict';
import { moduleUrl } from './module-loader.mjs';
const positionsUrl = moduleUrl('../lib/positions.ts');
const { calculatePositionExit, POSITION_FEES } = await import(positionsUrl);
const { decodeLedger, encodePositionBackup, encodeStoredPositionBackup, decodePositionBackup, mergePositionLedgers } = await import(
  moduleUrl('../lib/position-ledger.ts', source => source.replace("'./positions'", JSON.stringify(positionsUrl))),
);
const makePosition = (id, changes = {}) => ({
  id, name: `موقعیت ${id}`, portfolioName: 'سبد اول', strategy: 'long-call',
  underlying: 'نماد', underlyingInsCode: '123456789012', assetKind: 'stock',
  openedOn: '2026-11-01', expiry: '2026-12-16',
  legs: [{ id: `${id}-leg`, kind: 'call', side: 'buy', ticker: 'کال', quantity: 1, contractSize: 1000,
    strike: 1000, entryPrice: 100, entryMode: 'auto', entryBasis: 'unit', market: 'بورس', entryFee: 0, exerciseFee: 0, manualMark: null }],
  extraEntryCosts: 0, closeCosts: 0, expiryCosts: 0, capital: 100000, notes: 'یادداشت', ...changes,
});
const active = makePosition('active');
const closed = makePosition('closed');
const exit = { method: 'offset', date: '2026-11-04', netAmounts: [120000] };
const ledger = { positions: [active], history: [{ position: closed, exit, result: calculatePositionExit(closed, exit, exit.date) }] };
const frozen = structuredClone(ledger);
frozen.history[0].calculation = { version: 'position-exit-v1', fees: structuredClone(POSITION_FEES), entries: [{ legId: closed.legs[0].id, netAmount: 100123 }] };
frozen.history[0].result.returnPercent = 123.45;
frozen.history[0].result.ytmPercent = 67.89;
const frozenRestored = decodeLedger(JSON.stringify({ version: 3, ...frozen }));
assert.equal(frozenRestored.history[0].result.returnPercent, 123.45);
assert.equal(frozenRestored.history[0].result.ytmPercent, 67.89);
assert.deepEqual(frozenRestored.history[0].calculation, frozen.history[0].calculation);
const decoded = decodeLedger(JSON.stringify({ version: 3, ...ledger }));
const original = { version: 3, ...ledger };
assert.deepEqual(JSON.parse(encodeStoredPositionBackup(JSON.stringify(original))).ledger, original);
const restored = decodePositionBackup(encodePositionBackup(decoded, new Date('2026-12-13T00:00:00Z')));
assert.deepEqual(restored, decoded);
assert.equal(restored.positions[0].portfolioName, 'سبد اول');
assert.equal(restored.history[0].result.profit, decoded.history[0].result.profit);
assert.equal(restored.history[0].position.notes, 'یادداشت');
assert.equal(decodeLedger(JSON.stringify({ version: 1, positions: [active] })).history.length, 0);
assert.deepEqual(decodePositionBackup(JSON.stringify({ version: 3, ...ledger })), decoded);
assert.deepEqual(mergePositionLedgers(decoded, restored), decoded); // No duplicates.
assert.deepEqual(mergePositionLedgers(decoded, { positions: [Object.fromEntries(Object.entries(decoded.positions[0]).reverse())], history: [] }), decoded);
const second = decodeLedger(JSON.stringify({ version: 3, positions: [makePosition('second')], history: [] }));
assert.equal(mergePositionLedgers(decoded, second).positions.length, 2);
assert.equal(decoded.positions.length, 1); // Merge does not mutate live data.
assert.throws(() => mergePositionLedgers(decoded, { positions: [{ ...active, name: 'ویرایش‌شده' }], history: [] }), /تفاوت/);
assert.throws(() => mergePositionLedgers(decoded, { positions: [closed], history: [] }), /تفاوت/);
assert.throws(() => decodePositionBackup('{bad'), SyntaxError);
assert.throws(() => decodePositionBackup(JSON.stringify({ format: 'option-finder-positions', backupVersion: 999 })), /نسخه/);
assert.throws(() => decodeLedger(JSON.stringify({ version: 3, positions: [active, active], history: [] })), /تکراری/);
assert.throws(() => decodeLedger(JSON.stringify({ version: 3, positions: [{ ...active, legs: [] }], history: [] })));
assert.throws(() => decodeLedger(JSON.stringify({ version: 3, positions: [], history: [{ ...ledger.history[0], result: { profit: 1 } }] })), /تاریخچه/);
