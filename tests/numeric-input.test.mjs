import assert from 'node:assert/strict';
import test from 'node:test';
import { moduleUrl } from './module-loader.mjs';

const { parseNumericInput, normalizeNumericInput, toEnglishDigits, formatNumber, formatPercent, formatSignedPercent, formatYtm } = await import(moduleUrl('../lib/format.ts'));

test('shared numeric input preserves Persian, Arabic, signed, grouped and empty input semantics', () => {
  assert.equal(parseNumericInput('۱۲٬۳۴۵٫۶'), 12345.6);
  assert.equal(parseNumericInput('١٢,٣٤٥٫٦'), 12345.6);
  assert.equal(parseNumericInput(' -۱,۲۰۰ '), -1200);
  assert.equal(parseNumericInput(''), 0);
  assert.ok(Number.isNaN(parseNumericInput('invalid')));
  assert.equal(normalizeNumericInput('۱٬۲۳۴'), '1234');
});

test('displayed numbers use English digits while keeping numeric precision and grouping', () => {
  assert.equal(formatNumber(1234567), '1,234,567');
  assert.equal(formatPercent(12.345), '12.35٪');
  assert.equal(formatSignedPercent(-12.5), '-12.50٪');
  assert.equal(formatYtm(1001), '+1000٪');
  assert.equal(formatNumber(undefined), '—');
  assert.equal(toEnglishDigits('۱۲۳ / ٤٥٦'), '123 / 456');
});
