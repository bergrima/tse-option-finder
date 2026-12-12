export type ColumnFilterKind = 'number' | 'text' | 'date';

type Operator = '>' | '>=' | '<' | '<=' | '=' | '<>' | 'contains';

type ComparisonFilter = {
  expression: string;
  operator: Operator;
  operand: number | string;
  kind: ColumnFilterKind;
};

export type ColumnFilter = ComparisonFilter | {
  expression: string;
  kind: ColumnFilterKind;
  operator: '&' | '|';
  conditions: ColumnFilter[];
};

function normalizeDigits(value: string) {
  return value
    .replace(/[۰-۹]/g, (digit) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(digit)))
    .replace(/[٠-٩]/g, (digit) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(digit)));
}

function normalizeText(value: string) {
  return normalizePersian(normalizeDigits(value)).trim().toLowerCase();
}

function normalizeDate(value: string) {
  const parts = /^(\d{4})[/-](\d{1,2})[/-](\d{1,2})$/.exec(normalizeDigits(value.trim()));
  if (!parts) return null;
  const [, year, month, day] = parts;
  if (Number(month) < 1 || Number(month) > 12 || Number(day) < 1 || Number(day) > 31) return null;
  return `${year}/${month.padStart(2, '0')}/${day.padStart(2, '0')}`;
}

export function parseColumnFilter(input: string, kind: ColumnFilterKind): ColumnFilter | null {
  const expression = input.trim();
  // Split OR first so AND binds more tightly when both are present.
  const operator = expression.includes('|') ? '|' : '&';
  const parts = expression.split(operator);
  if (parts.length === 1) return parseComparison(expression, kind);

  const conditions = parts.map((part) => parseColumnFilter(part, kind));
  if (!conditions.every((condition) => condition !== null)) return null;
  return { expression, kind, operator, conditions };
}

function parseComparison(input: string, kind: ColumnFilterKind): ComparisonFilter | null {
  const expression = input.trim();
  const normalized = normalizeDigits(expression)
    .replaceAll('≥', '>=').replaceAll('≤', '<=').replaceAll('≠', '<>').replaceAll('−', '-');
  const prefix = /^(>=|<=|<>|!=|>|<|=)/.exec(normalized)?.[0];
  const rawOperand = normalized.slice(prefix?.length ?? 0).trim();
  if (!rawOperand || /^[<>=!]/.test(rawOperand)) return null;
  const operator = prefix === '!=' ? '<>' : (prefix as Operator | undefined) ?? (kind === 'text' ? 'contains' : '=');

  if (kind === 'text') return { expression, operator, operand: normalizeText(rawOperand), kind };
  if (kind === 'date') {
    const operand = normalizeDate(rawOperand);
    return operand ? { expression, operator, operand, kind } : null;
  }

  const numeric = rawOperand.replaceAll('٬', ',').replaceAll('٫', '.').replace(/[٪%]$/, '').trim();
  if (!/^[+-]?(?:(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?|\.\d+)$/.test(numeric)) return null;
  const operand = Number(numeric.replaceAll(',', ''));
  return Number.isFinite(operand) ? { expression, operator, operand, kind } : null;
}

export function matchesColumnFilter(value: unknown, filter: ColumnFilter): boolean {
  if ('conditions' in filter) {
    const matches = (condition: ColumnFilter) => matchesColumnFilter(value, condition);
    return filter.operator === '&' ? filter.conditions.every(matches) : filter.conditions.some(matches);
  }
  const { operand, operator, kind } = filter;
  if (typeof operand === 'number' && (typeof value !== 'number' || !Number.isFinite(value))) return false;
  if (typeof operand === 'string' && typeof value !== 'string') return false;
  const comparable = typeof value === 'string' ? kind === 'date' ? normalizeDate(value) : normalizeText(value) : value as number;
  if (comparable === null) return false;

  switch (operator) {
    case '>': return comparable > operand;
    case '>=': return comparable >= operand;
    case '<': return comparable < operand;
    case '<=': return comparable <= operand;
    case '=': return comparable === operand;
    case '<>': return comparable !== operand;
    case 'contains': return String(comparable).includes(String(operand));
  }
}

export function filterColumnRow(
  row: { getValue: (columnId: string) => unknown },
  columnId: string,
  filter: ColumnFilter,
) {
  const value = row.getValue(columnId);
  return matchesColumnFilter(typeof value === 'boolean' ? value ? 'فعال' : 'غیرفعال' : value, filter);
}

export function columnFilterKind(
  rows: { getValue: (columnId: string) => unknown }[],
  columnId: string,
  filter?: ColumnFilter,
): ColumnFilterKind | undefined {
  if (filter) return filter.kind;
  for (const row of rows) {
    const value = row.getValue(columnId);
    if (typeof value === 'number') return 'number';
    if (typeof value === 'string' || typeof value === 'boolean') return 'text';
  }
}
import { normalizePersian } from './format';

