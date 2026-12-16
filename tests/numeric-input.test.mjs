import assert from 'node:assert/strict';
import test from 'node:test';
import { moduleUrl } from './module-loader.mjs';

const { parseNumericInput, normalizeNumericInput } = await import(moduleUrl('../lib/format.ts'));

test('shared numeric input preserves Persian, Arabic, signed, grouped and empty input semantics', () => {
  assert.equal(parseNumericInput('۱۲٬۳۴۵٫۶'), 12345.6);
  assert.equal(parseNumericInput('١٢,٣٤٥٫٦'), 12345.6);
  assert.equal(parseNumericInput(' -۱,۲۰۰ '), -1200);
  assert.equal(parseNumericInput(''), 0);
  assert.ok(Number.isNaN(parseNumericInput('invalid')));
  assert.equal(normalizeNumericInput('۱٬۲۳۴'), '1234');
});
