import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ModuleKind, ScriptTarget, transpileModule } from 'typescript';

const source = readFileSync(new URL('../lib/market-analysis-cache.ts', import.meta.url), 'utf8');
const { outputText } = transpileModule(source, {
  compilerOptions: { module: ModuleKind.ESNext, target: ScriptTarget.ES2022 },
});
const { marketAnalysisSignature } = await import(
  `data:text/javascript;base64,${Buffer.from(outputText).toString('base64')}`
);

const request = {
  strategy: 'covered-call',
  maturityKey: '2026/12/16',
  underlying: { ask: 700, askVolume: 1000, spot: 699, assetKind: 'stock' },
  options: [{ id: 'call-1', bid: 40, ask: 41, quoteFetchedAt: '2026-11-15T10:00:00Z' }],
};
const signature = marketAnalysisSignature(request);
assert.equal(signature, marketAnalysisSignature({
  ...request,
  options: [{ ...request.options[0], quoteFetchedAt: '2026-11-15T10:01:00Z' }],
}));
assert.notEqual(signature, marketAnalysisSignature({
  ...request,
  options: [{ ...request.options[0], bid: 42 }],
}));
assert.notEqual(signature, marketAnalysisSignature({
  ...request,
  underlying: { ...request.underlying, spot: 701 },
}));
assert.notEqual(signature, marketAnalysisSignature({
  ...request,
  underlying: { ...request.underlying, hasExistingPosition: true },
}));
