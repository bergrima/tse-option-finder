const number = new Intl.NumberFormat('en-US');
const decimal = new Intl.NumberFormat('en-US', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

export function toEnglishDigits(value: string) {
  return value
    .replace(/[۰-۹]/g, digit => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(digit)))
    .replace(/[٠-٩]/g, digit => String('٠١٢٣٤٥٦٧٨٩'.indexOf(digit)));
}

export function normalizeNumericInput(value: string) {
  return toEnglishDigits(value)
    .replace(/[٬,\s]/g, '')
    .replace('٫', '.');
}

export function parseNumericInput(value: string) {
  return Number(normalizeNumericInput(value));
}

export function formatNumber(value: number | undefined) {
  return value !== undefined && Number.isFinite(value) ? number.format(value) : '—';
}

export function formatPercent(value: number) {
  return Number.isFinite(value) ? `${decimal.format(value)}٪` : '—';
}

export function formatSignedPercent(value: number) {
  if (!Number.isFinite(value)) return '—';
  return `${value > 0 ? '+' : ''}${decimal.format(value)}٪`;
}

export function formatYtm(value: number, signed = true) {
  if (!Number.isFinite(value)) return '—';
  if (value > 1000) return '+1000٪';
  return signed ? formatSignedPercent(value) : formatPercent(value);
}

export function percentDistance(target: number, from: number) {
  return from > 0 ? ((target - from) / from) * 100 : Number.NaN;
}

export function effectiveYtm(returnPercent: number, daysToMaturity: number) {
  const factor = 1 + returnPercent / 100;
  if (daysToMaturity <= 0 || factor <= 0) return Number.NaN;
  return (factor ** (365 / daysToMaturity) - 1) * 100;
}

export function normalizePersian(value: string) {
  return value.replaceAll('ي', 'ی').replaceAll('ك', 'ک');
}

export function normalizeSymbol(value: string) {
  return normalizePersian(value).replace(/[\s\u200c]/g, '');
}
