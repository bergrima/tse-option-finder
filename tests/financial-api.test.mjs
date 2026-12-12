import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ModuleKind, ScriptTarget, transpileModule } from 'typescript';

const source = readFileSync(new URL('../lib/financial-api.ts', import.meta.url), 'utf8');
const { outputText } = transpileModule(source, {
  compilerOptions: { module: ModuleKind.ESNext, target: ScriptTarget.ES2022 },
});
const { requestFinancialAnalysis } = await import(`data:text/javascript;base64,${Buffer.from(outputText).toString('base64')}`);

const request = {
  strategy: 'bull-call-spread',
  options: [
    { id: 'long', strikePrice: 1400, daysToMaturity: 30 },
    { id: 'short', strikePrice: 1500, daysToMaturity: 30 },
  ],
};
const stale = {
  longOptionId: 'long', shortOptionId: 'short', entryCost: 37.05871,
  longExerciseCost: 0.70, shortExerciseCost: 8.25,
  maxLoss: 37.75871, maxReturnPercent: 164.84, ytmPercent: 5000, riskReward: 1.6484,
  breakEven: 1437.75871, executableVolume: 5222,
};

const fetch = globalThis.fetch;
try {
  globalThis.fetch = async () => Response.json({ items: [stale] });
  const [corrected] = await requestFinancialAnalysis(request);
  assert.equal(corrected.maxLoss, stale.entryCost);
  assert.equal(corrected.maxReturnPercent.toFixed(2), '145.69');
  assert.equal(corrected.riskReward, corrected.maxReturnPercent / 100);
  assert.ok(Math.abs(corrected.ytmPercent - ((1 + corrected.riskReward) ** (365 / 30) - 1) * 100) < 1e-6);
  assert.equal(corrected.breakEven, stale.breakEven);
  assert.equal(corrected.executableVolume, stale.executableVolume);
  assert.deepEqual(await requestFinancialAnalysis({ ...request, strategy: 'conversion' }), [stale]);

  globalThis.fetch = async () => Response.json({ items: [corrected] });
  assert.deepEqual(await requestFinancialAnalysis(request), [corrected]);
} finally {
  globalThis.fetch = fetch;
}
