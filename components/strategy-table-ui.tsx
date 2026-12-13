'use client';

import { useEffect, useRef, useState, type MouseEvent, type ReactNode } from 'react';
import { ArrowDown, ArrowUp, ArrowUpDown, LoaderCircle, ShieldCheck, ShieldX, X } from 'lucide-react';
import type { Moneyness } from '@/domain/market';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { matchesColumnFilter, parseColumnFilter, type ColumnFilter, type ColumnFilterKind } from '@/lib/column-filter';
import { useSymbolFilterState } from '@/hooks/use-symbol-filters';
const number = new Intl.NumberFormat('fa-IR');

export function StrategyFilterSummary({ filters, count, label = 'فیلترهای فعال', onClearAll }: {
  filters: { id: string; label: string; value: ColumnFilter; clear: () => void }[];
  count: number;
  label?: string;
  onClearAll?: () => void;
}) {
  return <div className="strategy-filter-summary" aria-label={label} aria-live="polite">
    <strong>{label}</strong>
    <span>{number.format(count)} نتیجه</span>
    {filters.length === 0 && <span className="font-normal">فیلتر ستونی فعالی نیست.</span>}
    {filters.map((filter) => <button type="button" key={filter.id} onClick={filter.clear} aria-label={`حذف فیلتر ${filter.label}`}>
      {filter.label} <bdi>{filter.value.expression}</bdi> <X size={13} aria-hidden="true" />
    </button>)}
    {filters.length > 0 && <button type="button" onClick={onClearAll ?? (() => filters.forEach(filter => filter.clear()))}>
      حذف همه فیلترها <X size={13} aria-hidden="true" />
    </button>}
  </div>;
}

type ColumnFilterDraft = { first: string; second: string; operator: '&' | '|' };

function filterDraft(value?: ColumnFilter): ColumnFilterDraft {
  if (value && 'conditions' in value) {
    const [first, second] = value.conditions;
    return { first: first.expression, second: second.expression, operator: value.operator };
  }
  return { first: value?.expression ?? '', second: '', operator: '&' };
}

function draftExpression({ first, second, operator }: ColumnFilterDraft) {
  return [first.trim(), second.trim()].filter(Boolean).join(` ${operator} `);
}

export function ColumnFilterInput({ label, kind, value, onFilter }: {
  label: string;
  kind: ColumnFilterKind;
  value?: ColumnFilter;
  onFilter: (value: ColumnFilter | undefined) => void;
}) {
  const expression = value?.expression ?? '';
  const [previousExpression, setPreviousExpression] = useState(expression);
  const [draft, setDraft] = useState(() => filterDraft(value));
  const [pending, setPending] = useState(false);
  const timerRef = useRef<number | null>(null);
  useEffect(() => () => {
    if (timerRef.current !== null) window.clearTimeout(timerRef.current);
  }, [expression]);
  if (previousExpression !== expression) {
    setPreviousExpression(expression);
    if (draftExpression(draft) !== expression) setDraft(filterDraft(value));
    setPending(false);
  }

  function invalidCondition(condition: string) {
    return condition.trim() !== '' && (/[&|]/.test(condition) || !parseColumnFilter(condition, kind));
  }

  function apply(next: ColumnFilterDraft, delay: number) {
    if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    timerRef.current = null;
    if (invalidCondition(next.first) || invalidCondition(next.second)) {
      setPending(false);
      return;
    }
    const filter = parseColumnFilter(draftExpression(next), kind);
    if (!delay) {
      onFilter(filter ?? undefined);
      setPending(false);
      return;
    }
    setPending(true);
    timerRef.current = window.setTimeout(() => {
      timerRef.current = null;
      onFilter(filter ?? undefined);
      setPending(false);
    }, delay);
  }

  function update(next: ColumnFilterDraft) {
    setDraft(next);
    apply(next, 250);
  }

  function conditionInput(field: 'first' | 'second', name: string, example: string) {
    return <input type="text" dir={kind === 'text' ? 'auto' : 'ltr'} autoComplete="off" spellCheck={false}
      className="h-6 w-full min-w-0 rounded border border-border bg-background px-1 text-center text-[11px] font-normal text-foreground aria-invalid:border-rose-500"
      value={draft[field]}
      onChange={(event) => update({ ...draft, [field]: event.target.value })}
      onKeyDown={(event) => { if (event.key === 'Enter' && !event.nativeEvent.isComposing) { event.preventDefault(); apply(draft, 0); } }}
      placeholder={example} aria-label={`${name} فیلتر ${label}`} aria-invalid={invalidCondition(draft[field])} />;
  }

  const [firstExample, secondExample] = kind === 'number' ? ['>10', '<20']
    : kind === 'date' ? ['>=1405/09/01', '<=1405/09/30']
    : ['=اهرم', '=خودرو'];
  return <span className="inline-flex w-20 max-w-full flex-col items-center gap-1 align-middle">
    {conditionInput('first', 'شرط اول', firstExample)}
    <span className="relative flex w-full items-center justify-center">
      <select dir="ltr" className="h-5 max-w-full rounded border border-border bg-background px-0.5 text-[10px] font-normal text-foreground"
        aria-label={`ترکیب شرط‌های فیلتر ${label}`}
        value={draft.operator}
        onChange={(event) => update({ ...draft, operator: event.target.value === '|' ? '|' : '&' })}>
        <option value="&">AND</option>
        <option value="|">OR</option>
      </select>
      {pending && <LoaderCircle className="pointer-events-none absolute end-0 size-3 animate-spin text-blue-600" aria-hidden="true" />}
    </span>
    {conditionInput('second', 'شرط دوم', secondExample)}
    <output className="sr-only" aria-live="polite">
      {pending ? 'در حال اعمال فیلتر' : (invalidCondition(draft.first) || invalidCondition(draft.second)) && 'شرط فیلتر نامعتبر است.'}
    </output>
  </span>;
}

export function StrategySortControls({ children, label, direction, onSort, filterValue, onFilter, filterKind = 'number' }: {
  children: ReactNode;
  label: string;
  direction: 'asc' | 'desc' | false;
  onSort: (event: MouseEvent<HTMLButtonElement>) => void;
  filterValue?: ColumnFilter;
  onFilter?: (value: ColumnFilter | undefined) => void;
  filterKind?: ColumnFilterKind;
}) {
  const Icon = direction === 'asc' ? ArrowUp : direction === 'desc' ? ArrowDown : ArrowUpDown;
  return (
    <span className="inline-flex max-w-full flex-col items-center gap-1">
      <button type="button" className="strategy-sort-label" onClick={onSort}>
        {children}
        <Icon className={direction ? 'text-blue-700' : 'opacity-25'} aria-hidden="true" />
      </button>
      {onFilter && <ColumnFilterInput label={label} kind={filterKind} value={filterValue} onFilter={onFilter} />}
    </span>
  );
}

export type FilterableColumn<Row> = {
  label: string;
  kind: ColumnFilterKind;
  read: (row: Row) => unknown;
};

export function useTableColumnFilters<Row>(columns: Record<string, FilterableColumn<Row>>, symbol = '') {
  const [filters, setFilters] = useSymbolFilterState<Record<string, ColumnFilter | undefined>>(symbol, {});
  const active = Object.entries(filters).flatMap(([id, filter]) => filter && columns[id] ? [{ column: columns[id], filter }] : []);
  return {
    matches: (row: Row) => active.every(({ column, filter }) => matchesColumnFilter(column.read(row), filter)),
    activeFilters: Object.entries(filters).flatMap(([id, value]) => value ? [{
      id, label: columns[id]?.label ?? id, value, clear: () => setFilters(current => ({ ...current, [id]: undefined })),
    }] : []),
    clearAll: () => setFilters({}),
    input: (id: string) => {
      const { label, kind } = columns[id];
      return <ColumnFilterInput key={`${symbol}:${id}`} label={label} kind={kind} value={filters[id]} onFilter={(filter) => setFilters((current) => ({ ...current, [id]: filter }))} />;
    },
  };
}

export function TradingStatusBadge({
  active,
  inactiveReasons,
  activeLabel,
  inactiveLabel,
}: {
  active: boolean;
  inactiveReasons: string[];
  activeLabel: string;
  inactiveLabel: string;
}) {
  const explanation = active
    ? activeLabel
    : `علت غیرفعال بودن:\n${inactiveReasons.map((reason) => `• ${reason}`).join('\n')}`;
  return (
    <Badge
      className={
        active ? 'market-active' : 'market-inactive inactive-reason-badge'
      }
      title={explanation}
      aria-label={explanation}
    >
      {active ? <ShieldCheck /> : <ShieldX />}
      {active ? activeLabel : inactiveLabel}
    </Badge>
  );
}

export function StrategyFilterInput({
  label,
  value,
  onChange,
  suffix,
  signed = false,
  groupedInteger = false,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  suffix?: string;
  signed?: boolean;
  groupedInteger?: boolean;
}) {
  return (
    <div>
      <p className="mb-1.5 text-[11px] font-bold text-muted-foreground">
        {label}
      </p>
      <div className="relative">
        <Input
          type={signed || groupedInteger ? 'text' : 'number'}
          inputMode={groupedInteger ? 'numeric' : 'decimal'}
          value={groupedInteger ? groupInteger(value) : value}
          onChange={(event) => {
            if (groupedInteger) {
              const input = event.currentTarget;
              const normalize = (text: string) => text
                .replace(/[۰-۹]/g, (digit) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(digit)))
                .replace(/[٠-٩]/g, (digit) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(digit)))
                .replace(/[,٬\s]/g, '');
              const digits = normalize(input.value);
              if (!/^\d*$/.test(digits)) return;
              const digitsBeforeCaret = normalize(input.value.slice(0, input.selectionStart ?? input.value.length)).length;
              const formatted = groupInteger(digits);
              if (formatted !== input.value) {
                let caret = 0;
                let seenDigits = 0;
                while (seenDigits < digitsBeforeCaret && caret < formatted.length) {
                  if (formatted[caret++] !== ',') seenDigits++;
                }
                input.value = formatted;
                input.setSelectionRange(caret, caret);
              }
              onChange(digits);
              return;
            }
            const value = event.target.value;
            if (!signed || /^[+-]?\d*(\.\d*)?$/.test(value)) onChange(value);
          }}
          className={`h-10 bg-white text-left tabular-nums ${suffix ? 'pl-8' : ''}`}
          dir="ltr"
          aria-label={label}
        />
        {suffix && (
          <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-xs text-muted-foreground">
            {suffix}
          </span>
        )}
      </div>
    </div>
  );
}

function groupInteger(value: string) {
  return value.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

export function MiniStatCard({
  label,
  value,
  tone,
}: {
  label: string;
  value: number;
  tone: 'green' | 'slate';
}) {
  return (
    <div
      className={`mini-stat-card ${tone === 'green' ? 'mini-stat-green' : ''}`}
    >
      <span>{label}</span>
      <strong>{number.format(value)}</strong>
    </div>
  );
}

export function MoneynessBadge({ value }: { value: Moneyness }) {
  return (
    <span className={`moneyness-badge moneyness-${value.toLowerCase()}`}>
      {value}
    </span>
  );
}

export function StrategyToggle({ label, checked, onChange }: {
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <button
      type="button"
      className={`active-legs-toggle ${checked ? 'active-legs-toggle-on' : ''}`}
      aria-pressed={checked}
      onClick={() => onChange(!checked)}
    >
      <span className="active-legs-check" aria-hidden="true">{checked ? '✓' : ''}</span>
      <strong>{label}</strong>
    </button>
  );
}
