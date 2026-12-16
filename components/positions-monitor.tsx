'use client';

import { DashboardInputs, DashboardSummary, DashboardResultsHeading } from '@/components/dashboard-layout';

import { parseNumericInput as parseNumber } from '@/lib/format';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { BriefcaseBusiness, History, LogOut, Pencil, Plus, Save, Trash2, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
/* oxlint-disable jsx-a11y/prefer-tag-over-role -- The SVG payoff plot needs a keyboard and pointer hit area. */
import type { OptionRow, UnderlyingOrderBook } from '@/domain/market';
import { effectiveYtm, formatSignedPercent, formatYtm, normalizeSymbol, percentDistance } from '@/lib/format';
import { fetchDeduped } from '@/lib/api-client';
import { PositionsBackup } from '@/components/positions-backup';
import { PositionExitOrderPanel } from '@/components/position-exit-order-panel';
import { DataFreshness } from '@/components/data-freshness';
import { decodeLedger, emptyLedger, mergePositionLedgers, RECOVERY_STORAGE_KEY, type PositionLedger } from '@/lib/position-ledger';
import { isOptionTradingSession } from '@/lib/strike-reach';
import {
  LABKHAND_DAILY_RATE_PERCENT, POSITION_ASSET_KINDS, POSITION_COLLATERAL_LABELS, POSITION_FEES, POSITION_STORAGE_KEY as STORAGE_KEY, POSITION_STRATEGIES, cashCollateralAt, currentPositionValue, daysUntilExpiry, entryCashflow, fixedIncomeValue,
  fixedIncomeAccrualDays, fixedIncomeNetReturn, fixedIncomeOpportunityCost, hedgedOpportunityAtExpiry,
  expiryOutcome, expiryRisk, positionCapitalBasis, positionDate, positionStrategyLabel, tehranToday,
  calculatePositionExit, hasPositionFeeProfile, positionExerciseCosts, positionLegEntry, positionLegForEditing, rollProtectivePut, roundPositionFee, units, validatePosition,
  matchesCollateral, positionPortfolioName, summarizePositionHistory, validateCollateralAssignments,
  type ClosedPosition, type NewPositionStrategy, type OptionPosition, type PositionAssetKind, type PositionCollateral, type PositionExit, type PositionLeg,
} from '@/lib/positions';

const fmt = (value: number | null) => value === null || Number.isNaN(value) ? '—' : !Number.isFinite(value) ? 'نامحدود' : new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 }).format(value);
const pct = (value: number | null, maximumFractionDigits = 2) => value === null ? '—' : `${new Intl.NumberFormat('en-US', { maximumFractionDigits }).format(value)}٪`;
const tone = (value: number | null) => value === null || value === 0 ? '' : value > 0 ? 'position-profit' : 'position-loss';
const kindLabel = { stock: 'سهم / واحد صندوق', call: 'کال', put: 'پوت' };
const normalize = normalizeSymbol;
const feePercent = (rate: number) => new Intl.NumberFormat('en-US', { maximumFractionDigits: 3 }).format(rate * 100);
function optionEntryFee(leg: PositionLeg, market: 'بورس' | 'فرابورس') {
  const rates = POSITION_FEES.option;
  const rate = market === 'بورس'
    ? leg.side === 'buy' ? rates.tseBuy : rates.tseSell
    : leg.side === 'buy' ? rates.ifbBuy : rates.ifbSell;
  return { rate, amount: roundPositionFee(units(leg) * leg.entryPrice * rate) };
}
const jalali = (value: string) => positionDate(value) ? new Date(`${positionDate(value)}T12:00:00Z`).toLocaleDateString('fa-IR-u-nu-latn', { timeZone: 'Asia/Tehran' }) : '—';
function NumericField({ label, value, onChange, optional = false }: { label: string; value: number | null; onChange: (value: number | null) => void; optional?: boolean }) {
  return <label className="position-field">{label}<Input dir="ltr" inputMode="decimal" value={value ?? ''} placeholder={optional ? 'اختیاری' : '0'} onChange={(event) => {
    const value = event.target.value;
    const number = parseNumber(value);
    if (value === '' && optional) onChange(null);
    else if (Number.isFinite(number) && number >= 0) onChange(number);
  }} /></label>;
}
function leg(kind: PositionLeg['kind'], side: PositionLeg['side']): PositionLeg {
  return { id: crypto.randomUUID(), kind, side, ticker: '', quantity: kind === 'stock' ? 1000 : 1, contractSize: kind === 'stock' ? 1 : 1000, strike: 0, entryPrice: 0, entryMode: 'auto', entryBasis: 'unit', market: 'بورس', entryFee: 0, exerciseFee: 0, manualMark: null };
}
function template(strategy: NewPositionStrategy): PositionLeg[] {
  switch (strategy) {
    case 'covered-call': return [leg('stock', 'buy'), leg('call', 'sell')];
    case 'conversion': return [leg('stock', 'buy'), leg('call', 'sell'), leg('put', 'buy')];
    case 'protective-put': return [leg('stock', 'buy'), leg('put', 'buy')];
    case 'long-call': return [leg('call', 'buy')];
    case 'long-put': return [leg('put', 'buy')];
    case 'short-call': return [leg('call', 'sell')];
    case 'short-put': return [leg('put', 'sell')];
    case 'custom': return [leg('call', 'buy')];
    case 'bull-call-spread':
    case 'hedged-bull-call-spread': return [leg('call', 'buy'), leg('call', 'sell')];
  }
}
function newPosition(): OptionPosition {
  return { id: crypto.randomUUID(), name: '', strategy: 'conversion', underlying: '', underlyingInsCode: '', openedOn: tehranToday(), expiry: '', legs: template('conversion'), extraEntryCosts: 0, closeCosts: 0, expiryCosts: 0, capital: null, notes: '' };
}

function CollateralEditor({ position, sale, openPositions, onChange }: {
  position: OptionPosition; sale: PositionLeg; openPositions: OptionPosition[];
  onChange: (collateral: PositionCollateral | undefined) => void;
}) {
  const collateral = sale.collateral;
  const kind = collateral?.kind;
  const rateId = useId();
  const keyOf = (positionId: string, legId: string) => JSON.stringify([positionId, legId]);
  const candidates = kind === 'option' || kind === 'stock'
    ? [position, ...openPositions.filter((source) => source.id !== position.id)].flatMap((source) =>
        source.legs.filter((purchase) => matchesCollateral(position, sale, source, purchase, kind))
          .map((purchase) => ({ source, purchase, key: keyOf(source.id, purchase.id) })))
    : [];
  const selected = collateral && collateral.kind !== 'cash'
    ? candidates.find(({ key }) => key === keyOf(collateral.positionId ?? position.id, collateral.legId))
    : undefined;
  const readRate = (value: string) => value.trim() ? parseNumber(value) : Number.NaN;
  return <fieldset className="position-form-grid mt-4">
    <legend className="sr-only">تضمین {sale.ticker || kindLabel[sale.kind]}</legend>
    <label className="position-field">محل تضمین
      <select value={kind ?? ''} required onChange={(event) => {
        const selectedKind = event.target.value;
        if (selectedKind === 'cash') {
          onChange({ kind: 'cash', amount: 0, annualRatePercent: Number.NaN });
        } else if (selectedKind === 'option' || selectedKind === 'stock') {
          onChange({ kind: selectedKind, legId: '' });
        } else onChange(undefined);
      }}>
        <option value="">انتخاب محل تضمین</option>
        {Object.entries(POSITION_COLLATERAL_LABELS).map(([value, title]) => <option key={value} value={value}>{title}</option>)}
      </select>
    </label>
    {collateral?.kind === 'cash' && <>
      <NumericField label="مبلغ وجه تضمین (ریال)" value={collateral.amount || null} onChange={(amount) => onChange({ ...collateral, amount: amount ?? 0 })} />
      <label className="position-field" htmlFor={rateId}>نرخ بهرهٔ سالانه (٪)
        <Input id={rateId} dir="ltr" inputMode="decimal" required
          defaultValue={Number.isFinite(collateral.annualRatePercent) ? String(collateral.annualRatePercent) : ''}
          onChange={(event) => onChange({ ...collateral, annualRatePercent: readRate(event.target.value) })} />
        <small>سود سادهٔ روزشمار بر مبنای 365 روز. برای وجه بدون بهره، صفر وارد کن.</small>
      </label>
    </>}
    {(kind === 'option' || kind === 'stock') && <label className="position-field">
      {kind === 'option' ? 'قرارداد خریدِ تضمین' : 'دارایی پایهٔ خریداری‌شده'}
      <select required value={selected?.key ?? ''} onChange={(event) => {
        const choice = candidates.find(({ key }) => key === event.target.value);
        onChange({ kind, legId: choice?.purchase.id ?? '', positionId: choice?.source.id === position.id ? undefined : choice?.source.id });
      }}>
        <option value="">انتخاب پایهٔ خرید</option>
        {candidates.map(({ source, purchase, key }) => <option key={key} value={key}>
          {purchase.ticker} · {source.id === position.id ? 'همین موقعیت' : source.name} · {fmt(units(purchase))} سهم معادل
          {purchase.kind !== 'stock' ? ` · ${fmt(purchase.quantity)} قرارداد · اعمال ${fmt(purchase.strike)}` : ''}
        </option>)}
      </select>
      {selected && <small>مبلغ خالص خرید کل پایه {fmt(positionLegEntry(selected.source, selected.purchase).netAmount)} ریال · ورود {jalali(selected.source.openedOn)}</small>}
      {!candidates.length && <small>{kind === 'stock'
        ? 'ابتدا پایهٔ خرید همین دارایی را در این معامله یا یک موقعیت فعال ثبت کن.'
        : 'ابتدا قرارداد خرید هم‌سررسید را ثبت کن. برای کال فروش، کال با اعمال پایین‌تر و برای پوت فروش، پوت با اعمال بالاتر لازم است.'}</small>}
    </label>}
  </fieldset>;
}

function CollateralSummary({ position, leg, openPositions }: { position: OptionPosition; leg: PositionLeg; openPositions: OptionPosition[] }) {
  const collateral = leg.collateral;
  if (!collateral) return leg.side === 'sell'
    ? <small>محل تضمین ثبت نشده</small>
    : null;
  if (collateral.kind === 'cash') return <small>وجه نقد · {fmt(collateral.amount)} ریال · {pct(collateral.annualRatePercent, 6)} سالانه</small>;
  const source = collateral.positionId ? openPositions.find(({ id }) => id === collateral.positionId) : position;
  const purchase = source?.legs.find(({ id }) => id === collateral.legId);
  return <small>{POSITION_COLLATERAL_LABELS[collateral.kind]}{purchase && ` · ${purchase.ticker} · ${fmt(units(leg))} سهم معادل`}{purchase && collateral.kind === 'option' && ` · اعمال ${fmt(purchase.strike)}`}{collateral.positionId && source && ` · ${source.name}`}</small>;
}

function PositionEditor({ initial, rows, openPositions, portfolioNames, onSave, onCancel }: { initial: OptionPosition; rows: OptionRow[]; openPositions: OptionPosition[]; portfolioNames: string[]; onSave: (position: OptionPosition) => void; onCancel: () => void }) {
  const [draft, setDraft] = useState<OptionPosition>(() => ({ ...initial, legs: initial.legs.map((item) => {
    const quote = rows.find((row) => normalize(row.ticker) === normalize(item.ticker) && row.type === item.kind);
    return { ...positionLegForEditing(initial, item), market: item.market ?? quote?.market ?? 'بورس', manualMark: null };
  }) }));
  const [dailyRateInput, setDailyRateInput] = useState(() =>
    String(initial.fixedIncome?.dailyRatePercent ?? LABKHAND_DAILY_RATE_PERCENT));
  const [fundSymbolInput, setFundSymbolInput] = useState(initial.fixedIncome?.holding?.symbol ?? '');
  const [fundUnits, setFundUnits] = useState<number | null>(initial.fixedIncome?.holding?.units ?? null);
  const [errors, setErrors] = useState<string[]>([]);
  const [assetDetection, setAssetDetection] = useState<{ insCode: string; kind: UnderlyingOrderBook['assetKind'] | null; notice: string } | null>(null);
  const currentDetection = assetDetection?.insCode === draft.underlyingInsCode ? assetDetection : null;
  const assetNotice = currentDetection?.notice ?? '';
  const detectedKind = currentDetection?.kind ?? null;
  const formId = useId();
  const underlyings = [...new Set(rows.map((row) => row.underlying))].sort((a, b) => a.localeCompare(b, 'fa'));
  const candidates = rows.filter((row) => !draft.underlying || normalize(row.underlying) === normalize(draft.underlying));
  const patch = (changes: Partial<OptionPosition>) => setDraft((value) => ({ ...value, ...changes }));
  const patchLeg = (id: string, changes: Partial<PositionLeg>) => setDraft((value) => ({ ...value, legs: value.legs.map((item) => item.id === id ? { ...item, ...changes } : item) }));
  const patchIncome = (changes: Partial<NonNullable<OptionPosition['fixedIncome']>>) =>
    setDraft((value) => value.fixedIncome ? { ...value, fixedIncome: { ...value.fixedIncome, ...changes } } : value);
  useEffect(() => {
    if (!draft.underlyingInsCode) return;
    const insCode = draft.underlyingInsCode;
    const controller = new AbortController();
    void (async () => {
      try {
        const response = await fetchDeduped(`/api/underlying-quote?insCode=${encodeURIComponent(insCode)}`, { signal: controller.signal });
        if (!response.ok) throw new Error('quote');
        const book = await response.json() as UnderlyingOrderBook;
        if (controller.signal.aborted) return;
        if (book.assetKind === 'commodity-etf') {
          setAssetDetection({ insCode, kind: book.assetKind, notice: 'ETF کالایی پشتیبانی نمی‌شود.' });
        } else if (Object.hasOwn(POSITION_ASSET_KINDS, book.assetKind)) {
          setAssetDetection({ insCode, kind: book.assetKind, notice: 'نوع دارایی از اطلاعات بازار شناسایی شد.' });
          setDraft((previous) => previous.underlyingInsCode === insCode ? { ...previous, assetKind: book.assetKind as PositionAssetKind } : previous);
        }
      } catch { if (!controller.signal.aborted) setAssetDetection({ insCode, kind: null, notice: 'نوع دارایی از بازار دریافت نشد.' }); }
    })();
    return () => controller.abort();
  }, [draft.underlyingInsCode]);
  function selectTicker(id: string, ticker: string) {
    const item = draft.legs.find((item) => item.id === id)!;
    const row = rows.find((row) => normalize(row.ticker) === normalize(ticker) && row.type === item.kind);
    if (!row) { patchLeg(id, { ticker }); return; }
    const sameUnderlying = !draft.underlying || normalize(draft.underlying) === normalize(row.underlying);
    setDraft((value) => ({ ...value,
      underlying: sameUnderlying ? row.underlying : value.underlying,
      underlyingInsCode: sameUnderlying ? row.underlyingInsCode : value.underlyingInsCode,
      expiry: value.expiry || positionDate(row.maturity),
      legs: value.legs.map((item) => item.id === id ? { ...item, ticker: row.ticker, strike: row.strikePrice, market: row.market, contractSize: row.contractSize ?? item.contractSize } : item.kind === 'stock' && sameUnderlying ? { ...item, ticker: row.underlying } : item),
    }));
  }
  return <form className="position-editor" onSubmit={(event) => {
    event.preventDefault();
    const next = { ...draft, name: draft.name.trim(), portfolioName: positionPortfolioName(draft), underlying: draft.underlying.trim(), legs: draft.legs.map((item) => ({ ...item, ticker: item.ticker.trim() })) };
    if (next.fixedIncome) {
      const fundSymbol = fundSymbolInput.trim();
      next.fixedIncome = {
        ...next.fixedIncome,
        dailyRatePercent: dailyRateInput.trim() ? parseNumber(dailyRateInput) : Number.NaN,
        holding: fundSymbol || fundUnits !== null ? { symbol: fundSymbol, units: fundUnits ?? 0 } : undefined,
      };
    }
    const issues = [
      ...validatePosition(next, true),
      ...validateCollateralAssignments([...openPositions.filter((position) => position.id !== next.id), next]),
    ];
    if (!hasPositionFeeProfile(next)) issues.push('نوع دارایی پایه مشخص نشده است.');
    if (detectedKind === 'commodity-etf' || (detectedKind && detectedKind !== next.assetKind)) issues.push('نوع دارایی انتخاب‌شده با اطلاعات بازار سازگار نیست یا پشتیبانی نمی‌شود.');
    if (next.openedOn > tehranToday()) issues.push('تاریخ ورود موقعیت ثبت‌شده نمی‌تواند در آینده باشد.');
    for (const item of next.legs.filter((item) => item.kind !== 'stock')) {
      const quote = rows.find((row) => normalize(row.ticker) === normalize(item.ticker));
      if (quote && (quote.type !== item.kind || quote.market !== item.market || normalize(quote.underlying) !== normalize(next.underlying) || positionDate(quote.maturity) !== next.expiry || quote.strikePrice !== item.strike || (quote.contractSize !== undefined && quote.contractSize !== item.contractSize))) issues.push(`مشخصات ${item.ticker} با قرارداد بازار سازگار نیست.`);
    }
    setErrors([...new Set(issues)]);
    if (!issues.length) onSave(next);
  }}>
    <div className="position-section-heading"><div><h2>{initial.name ? 'ویرایش موقعیت' : 'ثبت موقعیت جدید'}</h2><p>مبالغ به ریال</p></div><Button type="button" variant="ghost" size="icon" aria-label="بستن فرم" onClick={onCancel}><X /></Button></div>
    <div className="position-form-grid">
      <label className="position-field" htmlFor={`${formId}-name`}>عنوان موقعیت<Input id={`${formId}-name`} required value={draft.name} onChange={(event) => patch({ name: event.target.value })} /></label>
      <label className="position-field" htmlFor={`${formId}-portfolio`}>نام سبد
        <Input id={`${formId}-portfolio`} list={`${formId}-portfolios`} maxLength={100} value={draft.portfolioName ?? ''}
          placeholder="اختیاری؛ نام جدید یا یکی از سبدهای قبلی" onChange={(event) => patch({ portfolioName: event.target.value })} />
        <datalist id={`${formId}-portfolios`}>{portfolioNames.map(name => <option key={name} value={name}>{name}</option>)}</datalist>
      </label>
      <label className="position-field">استراتژی<select value={draft.strategy} onChange={(event) => {
        const strategy = event.target.value as NewPositionStrategy;
        if (!Object.hasOwn(POSITION_STRATEGIES, strategy)) return;
        if (strategy === 'hedged-bull-call-spread') {
          setDailyRateInput(String(LABKHAND_DAILY_RATE_PERCENT));
          setFundSymbolInput('');
          setFundUnits(null);
        }
        patch({
          strategy,
          legs: template(strategy).map((item) => item.kind === 'stock' ? { ...item, ticker: draft.underlying } : item),
          fixedIncome: strategy === 'hedged-bull-call-spread'
            ? { capital: 0, dailyRatePercent: LABKHAND_DAILY_RATE_PERCENT }
            : undefined,
        });
      }}>
        {!Object.hasOwn(POSITION_STRATEGIES, draft.strategy) && <option value={draft.strategy} disabled>{positionStrategyLabel(draft.strategy)} · ثبت قدیمی</option>}
        {Object.entries(POSITION_STRATEGIES).map(([value, title]) => <option key={value} value={value}>{title}</option>)}
      </select></label>
      <label className="position-field" htmlFor={`${formId}-underlying`}>دارایی پایه<Input id={`${formId}-underlying`} required list={`${formId}-underlyings`} value={draft.underlying} onChange={(event) => {
        const underlying = event.target.value;
        const row = rows.find((row) => normalize(row.underlying) === normalize(underlying));
        patch({ underlying, underlyingInsCode: row?.underlyingInsCode ?? '', assetKind: undefined, legs: draft.legs.map((item) => item.kind === 'stock' ? { ...item, ticker: underlying } : item) });
      }} /><datalist id={`${formId}-underlyings`}>{underlyings.map((name) => <option key={name} value={name}>{name}</option>)}</datalist></label>
      <label className="position-field">نوع دارایی پایه<select required value={draft.assetKind ?? ''} disabled={detectedKind !== null} onChange={(event) => patch({ assetKind: (event.target.value || undefined) as PositionAssetKind | undefined })}><option value="">انتخاب نوع دارایی</option>{Object.entries(POSITION_ASSET_KINDS).map(([value, title]) => <option key={value} value={value}>{title}</option>)}</select>{assetNotice && <small>{assetNotice}</small>}</label>
      <label className="position-field">تاریخ ورود (میلادی)<Input required type="date" dir="ltr" value={draft.openedOn} max={tehranToday()} onChange={(event) => patch({ openedOn: event.target.value })} /><small>{jalali(draft.openedOn)}</small></label>
      <label className="position-field">سررسید مشترک (میلادی)<Input required type="date" dir="ltr" value={draft.expiry} min={draft.openedOn} onChange={(event) => patch({ expiry: event.target.value })} /><small>{jalali(draft.expiry)}</small></label>
      {draft.fixedIncome && <>
        <NumericField label="مبلغ خرید درآمد ثابت با کارمزد (ریال)" value={draft.fixedIncome.capital} onChange={(capital) => patchIncome({ capital: capital ?? 0 })} />
        <label className="position-field" htmlFor={`${formId}-fund-symbol`}>
          نماد صندوق درآمد ثابت
          <Input id={`${formId}-fund-symbol`} value={fundSymbolInput} placeholder="مثلاً لبخند" maxLength={40} onChange={(event) => setFundSymbolInput(event.target.value)} />
          <small>برای محاسبهٔ سود/زیان خروج، نماد و تعداد واقعی واحدها را وارد کن.</small>
        </label>
        <NumericField label="تعداد واحدهای صندوق" value={fundUnits} onChange={setFundUnits} optional />
        <label className="position-field" htmlFor={`${formId}-daily-rate`}>
          نرخ پایهٔ روزشمار درآمد ثابت پیش از کارمزد (٪)
          <Input id={`${formId}-daily-rate`} dir="ltr" inputMode="decimal" value={dailyRateInput} onChange={(event) => setDailyRateInput(event.target.value)} />
        </label>
      </>}
    </div>
    <div className="position-section-heading mt-6"><h3>پایه‌های معامله</h3>{draft.strategy === 'custom' && <Button type="button" variant="outline" onClick={() => patch({ legs: [...draft.legs, leg('call', 'buy')] })}><Plus />افزودن پایه</Button>}</div>
    <div className="position-legs-editor">{draft.legs.map((item, index) => {
      const entry = positionLegEntry(draft, item);
      const exercise = positionExerciseCosts(draft, item);
      return <fieldset className="position-leg-editor" key={item.id}>
      <legend>پایه {fmt(index + 1)} · {item.side === 'buy' ? 'خرید' : 'فروش'} {kindLabel[item.kind]}</legend>
      <fieldset className="position-entry-mode"><legend className="sr-only">روش ورود مبلغ پایه {index + 1}</legend>
        <label><input type="radio" aria-label="قیمت خام با کارمزد خودکار" name={`${formId}-${item.id}-mode`} checked={item.entryMode === 'auto'} onChange={() => patchLeg(item.id, { entryMode: 'auto', entryBasis: 'unit', entryFee: 0, entryPrice: item.entryBasis === 'total' && units(item) > 0 ? item.entryPrice / units(item) : item.entryPrice })} /><span><b>قیمت خام (کارمزد خودکار)</b></span></label>
        <label><input type="radio" aria-label="مبلغ با احتساب کارمزد" name={`${formId}-${item.id}-mode`} checked={item.entryMode === 'inclusive'} onChange={() => patchLeg(item.id, { entryMode: 'inclusive', entryBasis: 'total', entryPrice: Number.isFinite(entry.netAmount) ? entry.netAmount : 0, entryFee: 0 })} /><span><b>مبلغ با احتساب کارمزد</b></span></label>
      </fieldset>
      <div className="position-form-grid">
        {draft.strategy === 'custom' && <><label className="position-field">نوع پایه<select value={item.kind} onChange={(event) => patchLeg(item.id, { kind: event.target.value as PositionLeg['kind'], ticker: event.target.value === 'stock' ? draft.underlying : '', contractSize: event.target.value === 'stock' ? 1 : 1000, strike: 0, manualMark: null, collateral: undefined })}>{Object.entries(kindLabel).map(([value, title]) => <option value={value} key={value}>{title}</option>)}</select></label><label className="position-field">جهت<select value={item.side} onChange={(event) => patchLeg(item.id, { side: event.target.value as PositionLeg['side'], collateral: undefined })}><option value="buy">خرید</option><option value="sell">فروش</option></select></label></>}
        <label className="position-field">نماد {item.kind === 'stock' ? 'دارایی پایه' : 'آپشن'}<Input required value={item.ticker} list={`${formId}-${item.id}`} onChange={(event) => selectTicker(item.id, event.target.value)} /><datalist id={`${formId}-${item.id}`}>{candidates.filter((row) => row.type === item.kind && (!draft.expiry || positionDate(row.maturity) === draft.expiry)).map((row) => <option key={row.id} value={row.ticker}>{fmt(row.strikePrice)} · {row.maturityJalali}</option>)}</datalist></label>
        <NumericField label={item.kind === 'stock' ? 'تعداد سهم / واحد' : 'تعداد قرارداد'} value={item.quantity} onChange={(value) => patchLeg(item.id, { quantity: value ?? 0 })} />
        {item.kind !== 'stock' && <><NumericField label="اندازه هر قرارداد (سهم)" value={item.contractSize} onChange={(value) => patchLeg(item.id, { contractSize: value ?? 0 })} /><NumericField label="قیمت اعمال" value={item.strike} onChange={(value) => patchLeg(item.id, { strike: value ?? 0 })} /></>}
        {item.kind !== 'stock' && <label className="position-field">بازار قرارداد<select value={item.market ?? 'بورس'} onChange={(event) => patchLeg(item.id, { market: event.target.value as PositionLeg['market'] })}><option value="بورس">بورس تهران</option><option value="فرابورس">فرابورس</option></select><small>کارمزد {item.side === 'buy' ? 'خرید' : 'فروش'} در محاسبات برنامه: بورس تهران {feePercent(optionEntryFee(item, 'بورس').rate)}٪{item.entryMode === 'auto' && ` (${fmt(optionEntryFee(item, 'بورس').amount)} ریال)`} · فرابورس {feePercent(optionEntryFee(item, 'فرابورس').rate)}٪{item.entryMode === 'auto' && ` (${fmt(optionEntryFee(item, 'فرابورس').amount)} ریال)`}. {item.entryMode === 'inclusive' && 'مبلغ نهایی شامل کارمزد است و دوباره محاسبه نمی‌شود.'}</small></label>}
        {item.entryMode === 'inclusive' && <label className="position-field">واحد مبلغ نهایی<select value={item.entryBasis ?? 'unit'} onChange={(event) => {
          const basis = event.target.value as 'unit' | 'total';
          patchLeg(item.id, { entryBasis: basis });
        }}><option value="unit">برای هر سهم / واحد پریمیوم</option><option value="total">مبلغ کل این پایه</option></select></label>}
        <NumericField label={item.entryMode === 'inclusive' ? `${item.side === 'buy' ? 'پرداختی نهایی خرید' : 'دریافتی خالص فروش'} (${item.entryBasis === 'total' ? 'کل پایه' : 'هر واحد'})` : item.kind === 'stock' ? 'قیمت خام ورود هر سهم' : 'قیمت خام ورود هر واحد پریمیوم'} value={item.entryPrice} onChange={(value) => patchLeg(item.id, { entryPrice: value ?? 0 })} />
      </div>
      {item.side === 'sell' && <CollateralEditor position={draft} sale={item} openPositions={openPositions} onChange={(collateral) => patchLeg(item.id, { collateral })} />}
      <div className="position-fee-preview" aria-live="polite">
        <div><span>{item.side === 'buy' ? 'کل پرداختی ورود' : 'کل دریافتی ورود'}</span><b>{fmt(entry.netAmount)} ریال</b></div>
        {item.entryMode === 'auto' && <div><span>{entry.tax && entry.tax > 0 ? 'کارمزد و مالیات فروش سهم' : 'کارمزد ورود'}</span><b>{fmt(entry.fee)} ریال</b></div>}
        {item.kind !== 'stock' && <><div><span>کارمزد اعمال (فقط در صورت اعمال)</span><b>{fmt(exercise.commission)} ریال</b></div><div><span>مالیات انتقال سهم در اعمال</span><b>{fmt(exercise.tax)} ریال</b></div><div><span>جمع هزینه روز اعمال</span><b>{fmt(exercise.total)} ریال</b></div></>}
      </div>
      <div className="position-leg-summary"><span>{fmt(units(item))} سهم معادل</span>{draft.strategy === 'custom' && <Button type="button" variant="ghost" size="sm" onClick={() => patch({ legs: draft.legs.filter((other) => other.id !== item.id) })}><Trash2 />حذف پایه</Button>}</div>
    </fieldset>; })}</div>
    {errors.length > 0 && <ul role="alert" className="position-notice position-notice-error">{errors.map((error) => <li key={error}>{error}</li>)}</ul>}
    <div className="flex flex-wrap gap-2 mt-5"><Button type="submit"><Save />ذخیره موقعیت</Button><Button type="button" variant="outline" onClick={onCancel}>انصراف</Button></div>
  </form>;
}

function ExitNumberField({ label, value, onChange }: { label: string; value: string; onChange: (value: string) => void }) {
  return (
    <label className="position-field">
      {label}
      <Input dir="ltr" inputMode="decimal" value={value} onChange={(event) => onChange(event.target.value)} />
    </label>
  );
}

function ProtectivePutRolloverEditor({ position, rows, onSave, onCancel }: { position: OptionPosition; rows: OptionRow[]; onSave: (next: OptionPosition) => Promise<void>; onCancel: () => void }) {
  const [date, setDate] = useState(tehranToday());
  const [optionId, setOptionId] = useState('');
  const [sale, setSale] = useState('');
  const [purchase, setPurchase] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const oldPut = position.legs[1];
  const candidates = rows.filter((row) => row.type === 'put' && normalize(row.underlying) === normalize(position.underlying) &&
    row.contractSize === oldPut.contractSize && positionDate(row.maturity) >= date);
  const chosen = candidates.find((row) => row.id === optionId);
  const realized = sale.trim() ? parseNumber(sale) - positionLegEntry(position, oldPut).netAmount : null;
  return <form className="position-editor" onSubmit={async (event) => {
    event.preventDefault();
    try {
      if (!chosen || !sale.trim() || !purchase.trim() || !Number.isFinite(parseNumber(sale)) || !Number.isFinite(parseNumber(purchase)) || parseNumber(purchase) <= 0) throw new Error('پوت جایگزین و مبالغ خالص فروش و خرید را وارد کن.');
      const newPut: PositionLeg = { ...oldPut, id: crypto.randomUUID(), ticker: chosen.ticker, strike: chosen.strikePrice,
        market: chosen.market as PositionLeg['market'], entryMode: 'inclusive', entryBasis: 'total', entryPrice: parseNumber(purchase), entryFee: 0, exerciseFee: 0, manualMark: null };
      const next = rollProtectivePut(position, date, parseNumber(sale), newPut, positionDate(chosen.maturity));
      setSaving(true);
      await onSave(next);
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'ثبت رول‌اور ممکن نشد.'); }
    finally { setSaving(false); }
  }}>
    <div className="position-section-heading"><div><h2>رول‌اور Protective Put</h2><p>فروش تمام {fmt(oldPut.quantity)} قرارداد {oldPut.ticker} و خرید همین تعداد پوت جدید؛ سهم‌ها باقی می‌مانند.</p></div><Button type="button" variant="ghost" size="icon" onClick={onCancel}><X /></Button></div>
    <div className="position-form-grid">
      <label className="position-field">تاریخ معامله<Input required type="date" dir="ltr" min={position.openedOn} max={tehranToday()} value={date} onChange={(event) => { setDate(event.target.value); setOptionId(''); }} /><small>{jalali(date)}</small></label>
      <label className="position-field">پوت جایگزین<select required value={optionId} onChange={(event) => setOptionId(event.target.value)}><option value="">انتخاب پوت</option>{candidates.map((row) => <option key={row.id} value={row.id}>{row.ticker} · اعمال {fmt(row.strikePrice)} · سررسید {jalali(row.maturity)}</option>)}</select></label>
      <ExitNumberField label="کل دریافتی خالص فروش پوت قبلی (ریال)" value={sale} onChange={setSale} />
      <ExitNumberField label="کل پرداختی خالص خرید پوت جدید (ریال)" value={purchase} onChange={setPurchase} />
    </div>
    <div className="position-scenario-result mt-4"><div><span>سود/زیان محقق‌شدهٔ پوت قبلی</span><strong className={tone(realized)} dir="ltr">{fmt(realized)} ریال</strong><p>دریافتی خالص فروش − پرداختی خالص خرید پوت قبلی</p></div><div><span>ادامهٔ موقعیت</span><strong>{chosen?.ticker ?? '—'}</strong><p>سود/زیان کل موقعیت، نتیجهٔ این رول‌اور و پوت جدید را با هم در نظر می‌گیرد.</p></div></div>
    {error && <p className="position-notice position-notice-error" role="alert">{error}</p>}
    <div className="mt-5 flex gap-2"><Button type="submit" disabled={saving || !chosen}>ثبت رول‌اور</Button><Button type="button" variant="outline" onClick={onCancel}>انصراف</Button></div>
  </form>;
}

function PositionExitEditor({ position, insCode, onSave, onCancel }: {
  position: OptionPosition;
  insCode: string;
  onSave: (exit: PositionExit) => Promise<void>;
  onCancel: () => void;
}) {
  const [method, setMethod] = useState<'offset' | 'expiry' | null>(null);
  const [date, setDate] = useState(tehranToday);
  const [costs, setCosts] = useState('');
  const [fundProceeds, setFundProceeds] = useState('');
  const [netAmounts, setNetAmounts] = useState<Record<string, string>>({});
  const [reference, setReference] = useState<{ value: string; source: 'market' | 'manual' }>({ value: '', source: 'manual' });
  const [settlements, setSettlements] = useState<Record<string, { choice?: 'none' | 'physical' | 'cash' | 'mixed'; physical?: string; cash?: string; cashflow?: string }>>({});
  const [quoteStatus, setQuoteStatus] = useState('');
  const [reviewed, setReviewed] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [saving, setSaving] = useState(false);
  const options = position.legs.filter((leg) => leg.kind !== 'stock');
  const today = tehranToday();
  const readAmount = (value: string) => value.trim() ? parseNumber(value) : Number.NaN;
  const referencePrice = reference.value.trim() ? readAmount(reference.value) : 0;

  useEffect(() => {
    if (method !== 'expiry' || !insCode || !positionDate(date) || date > today) return;
    const controller = new AbortController();
    void (async () => {
      setQuoteStatus('در حال دریافت قیمت پایانی دارایی پایه…');
      try {
        const response = await fetch(`/api/underlying-closing-price?${new URLSearchParams({ insCode, date })}`, {
          cache: 'no-store',
          signal: controller.signal,
        });
        const payload = await response.json() as { date?: string; price?: number; error?: string };
        if (!response.ok || payload.date !== date || !payload.price) {
          throw new Error(payload.error || 'قیمت پایانی همین تاریخ در دسترس نیست.');
        }
        if (controller.signal.aborted) return;
        const price = payload.price;
        setReference((previous) => previous.value ? previous : { value: String(price), source: 'market' });
        setQuoteStatus('');
      } catch (error) {
        if (!controller.signal.aborted) {
          setQuoteStatus(error instanceof Error ? error.message : 'دریافت قیمت پایانی ممکن نشد.');
        }
      }
    })();
    return () => controller.abort();
  }, [method, insCode, date, today]);

  function selectMethod(next: 'offset' | 'expiry') {
    if (method === next) return;
    setMethod(next);
    setDate(next === 'expiry' ? positionDate(position.expiry) : today);
    setCosts(next === 'expiry' ? '0' : '');
    setReference({ value: '', source: 'manual' });
    setSettlements({});
    setQuoteStatus('');
    setReviewed(false);
    setSubmitted(false);
  }

  const settlementInputs = options.map((leg) => {
    const input = settlements[leg.id];
    return { choice: input?.choice ?? '', physical: input?.physical ?? '0', cash: input?.cash ?? '0', cashflow: input?.cashflow ?? '' };
  });
  function chooseSettlement(leg: PositionLeg, choice: 'none' | 'physical' | 'cash' | 'mixed') {
    setSettlements((current) => ({ ...current, [leg.id]: {
      choice,
      physical: choice === 'physical' ? String(leg.quantity) : '0',
      cash: choice === 'cash' ? String(leg.quantity) : '0',
      cashflow: '',
    } }));
    setReviewed(false);
  }
  function updateSettlement(id: string, field: 'physical' | 'cash' | 'cashflow', value: string) {
    setSettlements((current) => ({ ...current, [id]: { ...current[id], [field]: value } }));
    setReviewed(false);
  }
  const common = { date, costs: readAmount(costs), fundProceeds: position.fixedIncome ? readAmount(fundProceeds) : null };
  const exit: PositionExit | null = method === 'offset'
    ? { method, date, netAmounts: position.legs.map((leg) => readAmount(netAmounts[leg.id] ?? '')) }
    : method === 'expiry'
      ? { ...common, method, price: referencePrice, priceSource: reference.source, settlements: settlementInputs.map((input) => {
        const cash = readAmount(input.cash);
        return { physical: readAmount(input.physical), cash, cashflow: cash ? readAmount(input.cashflow) : 0 };
      }) }
      : null;
  let preview: ClosedPosition['result'] | null = null;
  let validation = '';
  if (exit) {
    try {
      if (method === 'expiry' && settlementInputs.some((input) => !input.choice)) {
        throw new Error('تا نتیجهٔ اعمال یا تخصیص همهٔ پایه‌ها از کارگزاری اعلام نشده، موقعیت را نبند.');
      }
      if (method === 'expiry' && settlementInputs.some((input) =>
        (input.choice === 'physical' && (readAmount(input.physical) <= 0 || readAmount(input.cash) !== 0)) ||
        (input.choice === 'cash' && (readAmount(input.cash) <= 0 || readAmount(input.physical) !== 0)) ||
        (input.choice === 'mixed' && (readAmount(input.physical) <= 0 || readAmount(input.cash) <= 0)))) {
        throw new Error('تعدادهای تسویه را مطابق نتیجهٔ انتخاب‌شده وارد کن.');
      }
      preview = calculatePositionExit(position, exit, today);
    }
    catch (error) { validation = error instanceof Error ? error.message : 'اطلاعات خروج معتبر نیست.'; }
  }

  return (
    <form className="position-editor" onSubmit={async (event) => {
      event.preventDefault();
      setSubmitted(true);
      if (!exit || !preview || (method === 'expiry' && !reviewed) || saving) return;
      setSaving(true);
      try { await onSave(exit); }
      finally { setSaving(false); }
    }}>
      <div className="position-section-heading">
        <div><h2>ثبت خروج یا نتیجهٔ سررسید</h2><p>{position.name} · {position.underlying}</p></div>
        <Button type="button" variant="ghost" size="icon" aria-label="انصراف" disabled={saving} onClick={onCancel}><X /></Button>
      </div>
      <fieldset disabled={saving}>
        <fieldset className="mb-4 flex gap-2"><legend className="sr-only">روش خروج</legend>
          <Button type="button" variant={method === 'offset' ? 'default' : 'outline'} aria-pressed={method === 'offset'} onClick={() => selectMethod('offset')}>آفست</Button>
          <Button type="button" variant={method === 'expiry' ? 'default' : 'outline'} aria-pressed={method === 'expiry'} disabled={positionDate(position.expiry) > today} onClick={() => selectMethod('expiry')}>ثبت نتیجهٔ سررسید</Button>
        </fieldset>
        {method && <>
          <div className="position-form-grid">
            <label className="position-field">{method === 'expiry' ? 'تاریخ سررسید' : 'تاریخ آفست'}
              <Input type="date" dir="ltr" value={date} min={positionDate(position.openedOn)} max={today} disabled={method === 'expiry'} onChange={(event) => {
                setDate(event.target.value);
                setReference({ value: '', source: 'manual' });
                setSettlements({});
                setQuoteStatus('');
                setReviewed(false);
              }} />
              <small>{jalali(date)}</small>
            </label>
            {method === 'expiry' && <ExitNumberField label="هزینهٔ اضافی تسویه (ریال)" value={costs} onChange={(value) => { setCosts(value); setReviewed(false); }} />}
            {method === 'expiry' && position.fixedIncome && <ExitNumberField label="دریافتی خالص واقعی از فروش صندوق (ریال)" value={fundProceeds} onChange={(value) => { setFundProceeds(value); setReviewed(false); }} />}
            {method === 'expiry' && (
              <div>
                <ExitNumberField label="قیمت مبنای دارایی پایه (ریال؛ برای دارایی باقی‌مانده)" value={reference.value} onChange={(value) => {
                  setReference({ value, source: 'manual' });
                  setReviewed(false);
                }} />
                <output className="mt-1 block text-xs text-muted-foreground">
                  {reference.source === 'market' ? 'قیمت پایانی همان تاریخ از TSETMC دریافت شد.'
                    : quoteStatus || (!insCode ? 'شناسهٔ دارایی در دسترس نیست.' : 'اگر پس از تسویه دارایی پایه‌ای باقی نماند، قیمت مبنا اختیاری است.')}
                </output>
              </div>
            )}
          </div>
          {method === 'offset' && <p className="mt-3 text-xs text-muted-foreground">مبلغ خالص کل معاملهٔ هر پایه را پس از کارمزد وارد کن؛ هزینهٔ خروج دوباره از آن کسر نمی‌شود.</p>}
          {method === 'offset' && position.fixedIncome && <p className="position-notice mt-4">ارزش خروج صندوق تا تاریخ آفست با نرخ ثبت‌شده برآورد می‌شود: {fmt(preview?.estimatedFundProceeds ?? fixedIncomeValue(position, date))} ریال. سود/زیان نهایی این موقعیت به همین برآورد وابسته است.</p>}
          {method === 'expiry' && <p className="position-notice mt-4">این فرم دستور اعمال به کارگزاری نمی‌فرستد؛ فقط نتیجهٔ نهایی را پس از اعلام کارگزاری ثبت می‌کند. برای موقعیت فروش، اعمال در اختیار خریدار است و تعداد تخصیص‌یافته را کارگزاری اعلام می‌کند. تا آن زمان وضعیت را خالی بگذار و موقعیت را به تاریخچه منتقل نکن.</p>}
          <div className="position-legs-editor mt-4">
            {method === 'offset' ? position.legs.map((leg) => (
              <fieldset key={leg.id} className="position-leg-editor">
                <legend>{leg.ticker} · {fmt(leg.quantity)} {leg.kind === 'stock' ? 'واحد' : 'قرارداد'}</legend>
                <ExitNumberField label={leg.side === 'buy' ? 'کل دریافتی خالص فروش این پایه (ریال)' : 'کل پرداختی نهایی بازخرید این پایه (ریال)'} value={netAmounts[leg.id] ?? ''} onChange={(value) => setNetAmounts((current) => ({ ...current, [leg.id]: value }))} />
              </fieldset>
            )) : options.map((leg, index) => (
              <fieldset key={leg.id} className="position-leg-editor">
                <legend>{leg.ticker} · {leg.side === 'buy' ? 'خرید' : 'فروش'} · {fmt(leg.quantity)} قرارداد</legend>
                <div className="position-form-grid">
                  <label className="position-field">{leg.side === 'sell' ? 'نتیجهٔ تخصیص اعلام‌شده توسط کارگزاری' : 'نتیجهٔ اعمال اعلام‌شده توسط کارگزاری'}<select value={settlementInputs[index].choice} onChange={(event) => chooseSettlement(leg, event.target.value as 'none' | 'physical' | 'cash' | 'mixed')}>
                    <option value="">هنوز نتیجه اعلام نشده</option>
                    <option value="none">{leg.side === 'sell' ? 'تخصیص نیافته؛ منقضی شده' : 'اعمال نشده؛ منقضی شده'}</option>
                    <option value="physical">{leg.side === 'buy' ? 'اعمال فیزیکی انجام شده' : 'تخصیص فیزیکی انجام شده'}</option>
                    <option value="cash">تسویهٔ نقدی انجام شده</option>
                    <option value="mixed">تسویهٔ ترکیبی انجام شده</option>
                  </select></label>
                  {(settlementInputs[index].choice === 'physical' || settlementInputs[index].choice === 'mixed') && <ExitNumberField label={`تعداد ${leg.side === 'buy' ? 'اعمال' : 'تخصیص'} فیزیکی`} value={settlementInputs[index].physical} onChange={(value) => updateSettlement(leg.id, 'physical', value)} />}
                  {(settlementInputs[index].choice === 'cash' || settlementInputs[index].choice === 'mixed') && <ExitNumberField label="تعداد تسویهٔ نقدی" value={settlementInputs[index].cash} onChange={(value) => updateSettlement(leg.id, 'cash', value)} />}
                  {readAmount(settlementInputs[index].cash) > 0 && <ExitNumberField label="مبلغ خالص تسویهٔ نقدی (پرداخت با علامت منفی)" value={settlementInputs[index].cashflow} onChange={(value) => updateSettlement(leg.id, 'cashflow', value)} />}
                </div>
                {leg.side === 'sell' && <small>این بخش فقط ثبت گزارش کارگزاری است؛ شما برای موقعیت فروش درخواست اعمال ثبت نمی‌کنید.</small>}
                {settlementInputs[index].choice && <small>تعداد بدون اعمال/تخصیص: {fmt(leg.quantity - (readAmount(settlementInputs[index].physical) || 0) - (readAmount(settlementInputs[index].cash) || 0))} قرارداد</small>}
              </fieldset>
            ))}
          </div>
          {method === 'expiry' && (
            <label className="mt-4 flex items-center gap-2 text-sm">
              <input type="checkbox" checked={reviewed} onChange={(event) => setReviewed(event.target.checked)} />
              نتیجهٔ اعمال، تخصیص، تسویهٔ نقدی و انقضای هر پایه را با گزارش کارگزاری تطبیق داده‌ام.
            </label>
          )}
          {preview && (
            <div className="position-scenario-result mt-4">
              <div><span>{preview.shares !== 0 ? 'سود / زیان با ارزش‌گذاری دارایی باقی‌مانده' : 'سود / زیان خروج'}{method === 'offset' && position.fixedIncome ? ' (با برآورد صندوق)' : ''}</span><strong className={tone(preview.profit)} dir="ltr">{fmt(preview.profit)} <small>ریال</small></strong><p>مبنای بازده، {position.rollovers?.length ? 'پرداخت خالص تجمعی با رول‌اور' : 'پرداخت خالص ورود'}: {fmt(positionCapitalBasis(position, preview.entry))} ریال</p><p>بازده دورهٔ نگهداری: {preview.returnPercent === null ? 'تعریف‌نشده' : formatSignedPercent(preview.returnPercent)} · {fmt(preview.holdingDays)} روز</p><p>YTM مؤثر سالانه{method === 'offset' && position.fixedIncome ? ' (برآوردی)' : ''}: {preview.ytmPercent === null ? 'تعریف‌نشده' : formatYtm(preview.ytmPercent)}</p></div>
              <div><span>جریان نقدی خالص خروج</span><strong dir="ltr">{fmt(preview.exitCashflow)} <small>ریال</small></strong>
                {preview.collateralInterest !== undefined && <p>آزادسازی اصل وجه تضمین {fmt(cashCollateralAt(position, date).principal)} ریال · سود روزشمار {fmt(preview.collateralInterest)} ریال</p>}
                {preview.shares !== 0 && <p>دارایی پایهٔ باقی‌مانده: {fmt(preview.shares)} واحد · ارزش برآوردی به قیمت مبنا: {fmt(preview.shareValue)} ریال؛ این مبلغ هنوز فروشِ تحقق‌یافته نیست.</p>}
              </div>
            </div>
          )}
          {submitted && (validation || (method === 'expiry' && !reviewed)) && (
            <p className="position-notice position-notice-error" role="alert">{validation || 'نتیجهٔ تسویه را تأیید کن.'}</p>
          )}
          <div className="mt-5 flex gap-2">
            <Button type="submit" disabled={saving}><Save />{method === 'expiry' ? 'ثبت نتیجهٔ سررسید و انتقال به تاریخچه' : 'ثبت خروج و انتقال به تاریخچه'}</Button>
            <Button type="button" variant="outline" disabled={saving} onClick={onCancel}>انصراف</Button>
          </div>
        </>}
      </fieldset>
    </form>
  );
}

function HistoryPortfolioEditor({ position, portfolioNames, onSave }: {
  position: OptionPosition;
  portfolioNames: string[];
  onSave: (position: OptionPosition, portfolioName: string) => Promise<boolean>;
}) {
  const [name, setName] = useState(positionPortfolioName(position));
  const [saving, setSaving] = useState(false);
  const listId = useId();
  return <form className="my-3 flex flex-wrap items-end gap-2" onSubmit={async event => {
    event.preventDefault();
    if (saving) return;
    setSaving(true);
    try { await onSave(position, name); } finally { setSaving(false); }
  }}>
    <label className="position-field" htmlFor={`${listId}-name`}>نام سبد این سابقه
      <Input id={`${listId}-name`} list={listId} maxLength={100} value={name} onChange={event => setName(event.target.value)} placeholder="خالی = بدون سبد" />
    </label>
    <datalist id={listId}>{portfolioNames.map(value => <option key={value} value={value}>{value}</option>)}</datalist>
    <Button size="sm" type="submit" disabled={saving}>{saving ? 'در حال ذخیره…' : 'ذخیره نام سبد'}</Button>
  </form>;
}

const historyColumns = ['موقعیت', 'نام سبد', 'استراتژی', 'تاریخ ورود', 'تاریخ خروج', 'روش', 'مبلغ اولیه (ریال)', 'سود/زیان (ریال)', 'بازده دوره', 'YTM مؤثر سالانه'];

function HistoryNameEditor({ position, onSave }: {
  position: OptionPosition;
  onSave: (position: OptionPosition, name: string) => Promise<boolean>;
}) {
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(position.name);
  const [saving, setSaving] = useState(false);
  if (!editing) return <div className="flex items-center gap-1">
    <b>{position.name}</b>
    <Button type="button" variant="ghost" size="icon" aria-label={`ویرایش نام موقعیت ${position.name}`} onClick={() => setEditing(true)}><Pencil className="size-3.5" /></Button>
  </div>;
  return <form className="flex flex-wrap items-center gap-1" onSubmit={async event => {
    event.preventDefault();
    if (saving || !name.trim()) return;
    setSaving(true);
    try { if (await onSave(position, name)) setEditing(false); }
    finally { setSaving(false); }
  }}>
    <Input aria-label="نام موقعیت در تاریخچه" className="min-w-40" value={name} required disabled={saving} onChange={event => setName(event.target.value)} />
    <Button type="submit" size="sm" disabled={saving || !name.trim()}><Save className="size-3.5" />ذخیره</Button>
    <Button type="button" variant="ghost" size="sm" disabled={saving} onClick={() => { setName(position.name); setEditing(false); }}>انصراف</Button>
  </form>;
}

function PositionHistory({ history, openPositions, onPortfolioChange, onNameChange }: { history: ClosedPosition[]; openPositions: OptionPosition[]; onPortfolioChange: (position: OptionPosition, portfolioName: string) => Promise<boolean>; onNameChange: (position: OptionPosition, name: string) => Promise<boolean> }) {
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [selectedPortfolio, setSelectedPortfolio] = useState('');
  const invalidRange = Boolean(from && to && from > to);
  const portfolioNames = [...new Set(history.map(({ position }) => positionPortfolioName(position)))].sort((a, b) => a.localeCompare(b, 'fa'));
  const summary = summarizePositionHistory(history, from, to, ({ position }) =>
    !selectedPortfolio || JSON.stringify(positionPortfolioName(position)) === selectedPortfolio);

  if (!history.length) return <div className="positions-empty"><History className="size-10" /><h2>هنوز خروجی ثبت نشده است</h2></div>;
  const knownPositions = [...openPositions, ...history.map(({ position }) => position)];
  return (
    <section className="position-detail" aria-label="تاریخچه معاملات">
      <div className="position-section-heading"><h2>تاریخچه معاملات</h2></div>
      <DashboardInputs><div className="dashboard-input-grid">
        <label className="position-field">نام سبد
          <select value={selectedPortfolio} onChange={event => setSelectedPortfolio(event.target.value)}>
            <option value="">همه سبدها</option>
            {portfolioNames.map(name => <option key={JSON.stringify(name)} value={JSON.stringify(name)}>{name || 'بدون سبد'}</option>)}
            {selectedPortfolio && !portfolioNames.some(name => JSON.stringify(name) === selectedPortfolio) && <option value={selectedPortfolio}>سبد انتخاب‌شده (بدون سابقه)</option>}
          </select>
        </label>
        <label className="position-field">از تاریخ خروج (میلادی)
          <Input type="date" dir="ltr" value={from} max={to || undefined} aria-invalid={invalidRange} onChange={(event) => setFrom(event.target.value)} />
          {from && <small>{jalali(from)}</small>}
        </label>
        <label className="position-field">تا تاریخ خروج (میلادی)
          <Input type="date" dir="ltr" value={to} min={from || undefined} aria-invalid={invalidRange} onChange={(event) => setTo(event.target.value)} />
          {to && <small>{jalali(to)}</small>}
        </label>
        {(from || to || selectedPortfolio) && <Button className="mt-6" variant="outline" onClick={() => { setFrom(''); setTo(''); setSelectedPortfolio(''); }}>پاک‌کردن فیلترها</Button>}
      </div></DashboardInputs>
      <DashboardSummary>
        <div><strong>{fmt(summary.rows.length)}</strong><span>معامله در بازهٔ انتخاب‌شده</span></div>
        <div><strong>{invalidRange ? '—' : fmt(summary.initialAmount)}</strong><span>مجموع سرمایهٔ اولیه · ریال</span></div>
        <div><strong className={invalidRange ? '' : tone(summary.profit)}>{invalidRange ? '—' : fmt(summary.profit)}</strong><span>مجموع سود و زیان · ریال</span></div>
      </DashboardSummary>
      <DashboardResultsHeading title="معاملات ثبت‌شده" />
      <div className="position-table-wrap">
        <table className="position-table">
          <thead><tr>
            {historyColumns.map(label => <th key={label} scope="col">{label}</th>)}
            <th scope="col">جزئیات</th>
          </tr></thead>
          <tbody>
            {summary.rows.length === 0 && <tr><td colSpan={11}>
              <span role="status">{invalidRange ? 'تاریخ پایان باید برابر یا بعد از تاریخ شروع باشد.' : 'معامله‌ای مطابق فیلترها پیدا نشد.'}</span>
            </td></tr>}
            {summary.rows.map(({ position, exit, result, initialAmount, calculation }) => (
              <tr key={position.id}>
                <td><HistoryNameEditor key={`${position.id}:${position.name}`} position={position} onSave={onNameChange} /><small>{position.underlying}</small></td>
                <td>{positionPortfolioName(position) || 'بدون سبد'}</td>
                <td>{positionStrategyLabel(position.strategy)}</td>
                <td>{jalali(position.openedOn)}</td><td>{jalali(exit.date)}</td>
                <td>{exit.method === 'offset' ? 'آفست' : 'سررسید و تسویه'}</td>
                <td><bdi>{fmt(initialAmount)}</bdi></td>
                <td className={tone(result.profit)}><bdi>{fmt(result.profit)}</bdi>{exit.method === 'offset' && 'netAmounts' in exit && position.fixedIncome && <small>با برآورد صندوق</small>}{result.shares !== 0 && <small>شامل ارزش برآوردی دارایی باقی‌مانده</small>}</td>
                <td className={tone(result.returnPercent)}>{result.returnPercent === null ? '—' : formatSignedPercent(result.returnPercent)}</td>
                <td className={tone(result.ytmPercent)}>{result.ytmPercent === null ? 'تعریف‌نشده' : formatYtm(result.ytmPercent)}{exit.method === 'offset' && 'netAmounts' in exit && position.fixedIncome && <small>برآوردی</small>}</td>
                <td>
                  <details>
                    <summary className="cursor-pointer">جزئیات خروج</summary>
                    <HistoryPortfolioEditor key={`${position.id}:${position.portfolioName ?? ''}`} position={position}
                      portfolioNames={portfolioNames.filter(Boolean)} onSave={onPortfolioChange} />
                    <p className="mt-2">مبلغ اولیه {fmt(initialAmount)} ریال · دورهٔ نگهداری {fmt(result.holdingDays)} روز · بازده {result.returnPercent === null ? 'تعریف‌نشده' : formatSignedPercent(result.returnPercent)} · YTM {result.ytmPercent === null ? 'تعریف‌نشده' : formatYtm(result.ytmPercent)}</p>
                    <p>جریان نقدی خالص ورود {fmt(result.entry)} ریال</p>
                    <ul>{position.legs.map((leg, index) => <li key={leg.id}>{leg.ticker} · {leg.side === 'buy' ? 'خرید' : 'فروش'} · {fmt(leg.quantity)} {leg.kind === 'stock' ? 'واحد' : 'قرارداد'} · مبلغ خالص ورود {fmt(calculation?.entries?.[index]?.netAmount ?? positionLegEntry(position, leg).netAmount)} ریال<CollateralSummary position={position} leg={leg} openPositions={knownPositions} /></li>)}</ul>
                    <p className="mt-2">جریان نقدی خالص خروج {fmt(result.exitCashflow)} ریال</p>
                    {result.collateralInterest !== undefined && <p>آزادسازی اصل وجه تضمین {fmt(cashCollateralAt(position, exit.date).principal)} ریال · سود روزشمار {fmt(result.collateralInterest)} ریال</p>}
                    {'costs' in exit && <p>هزینهٔ ثبت‌شده {fmt(exit.costs)} ریال</p>}
                    {'fundProceeds' in exit && exit.fundProceeds !== null && <p>دریافتی خالص صندوق {fmt(exit.fundProceeds)} ریال</p>}
                    {exit.method === 'offset' ? (
                      <>{'netAmounts' in exit && position.fixedIncome && <p>ارزش برآوردی ثبت‌شدهٔ خروج صندوق {fmt(result.estimatedFundProceeds)} ریال</p>}
                        <ul>{position.legs.map((leg, index) => <li key={leg.id}>{leg.ticker} · {leg.side === 'buy' ? 'دریافتی خالص فروش' : 'پرداختی نهایی بازخرید'} · {'netAmounts' in exit ? `${fmt(exit.netAmounts[index])} ریال` : `${fmt(units(leg))} واحد × ${fmt(exit.prices[index])} ریال`}</li>)}</ul></>
                    ) : (
                      <>
                        {exit.price > 0 && <p>قیمت مبنا {fmt(exit.price)} ریال · {exit.priceSource === 'market' ? 'قیمت پایانی بازار' : 'ثبت دستی'}</p>}
                        {result.shares !== 0 && <p>{fmt(result.shares)} واحد دارایی پایه باقی‌مانده به ارزش برآوردی {fmt(result.shareValue)} ریال در قیمت مبنا؛ این ارزش هنوز فروشِ تحقق‌یافته نیست.</p>}
                        <ul>{position.legs.filter((leg) => leg.kind !== 'stock').map((leg, index) => {
                          const { physical, cash, cashflow } = exit.settlements[index];
                          const expired = leg.quantity - physical - cash;
                          return <li key={leg.id}>{leg.ticker} · {leg.side === 'buy' ? 'اعمال' : 'تخصیص'} فیزیکی {fmt(physical)} · نقدی {fmt(cash)} · بدون اعمال/تخصیص {fmt(expired)}{cash > 0 && ` · مبلغ خالص ${fmt(cashflow)} ریال`}</li>;
                        })}</ul>
                      </>
                    )}
                  </details>
                </td>
              </tr>
            ))}
          </tbody>
          {!invalidRange && <tfoot className="bg-slate-50 font-semibold dark:bg-slate-800">
            <tr>
              <th scope="row" colSpan={6}>مجموع</th>
              <td><bdi>{fmt(summary.initialAmount)}</bdi></td>
              <td className={tone(summary.profit)}><bdi>{fmt(summary.profit)}</bdi></td>
              <td className={tone(summary.returnPercent)}>{summary.returnPercent === null ? '—' : formatSignedPercent(summary.returnPercent)}</td>
              <td>—</td>
              <td>—</td>
            </tr>
          </tfoot>}
        </table>
      </div>
    </section>
  );
}

const CHART_WIDTH = 900;
const CHART_HEIGHT = 360;
const PLOT = { left: 103, right: 869, top: 30, bottom: 309 };

function expiryReturnPercent(position: OptionPosition, profit: number) {
  const capital = positionCapitalBasis(position);
  return capital ? profit / capital * 100 : null;
}

function PayoffChart({ position, spot, spotLabel, result, risk, selectedPrice, inspecting, onHover, onSelect, onReset }: {
  position: OptionPosition;
  spot: number | null;
  spotLabel: string;
  result: ReturnType<typeof expiryOutcome>;
  risk: ReturnType<typeof expiryRisk>;
  selectedPrice: number | null;
  inspecting: boolean;
  onHover: (price: number | null) => void;
  onSelect: (price: number) => void;
  onReset: () => void;
}) {
  const id = useId();
  const opportunity = useMemo(() => hedgedOpportunityAtExpiry(position), [position]);
  const zeroCostPrice = opportunity?.zeroCostPrice ?? null;
  const zeroCostLabel = zeroCostPrice === null ? '' : new Intl.NumberFormat('en-US', {
    maximumFractionDigits: 4,
  }).format(zeroCostPrice);
  const chart = useMemo(() => {
    const strikes = [...new Set(position.legs.filter((leg) => leg.kind !== 'stock').map((leg) => leg.strike))];
    const reference = Math.max(spot ?? 0, ...strikes, 1);
    const isBullSpread = position.strategy === 'bull-call-spread' || position.strategy === 'hedged-bull-call-spread';
    const anchors = [...strikes, ...risk.breakEvens, ...(spot === null ? [] : [spot]), ...(selectedPrice === null ? [] : [selectedPrice])];
    if (zeroCostPrice !== null) anchors.push(zeroCostPrice);
    const margin = Math.max(Math.abs(strikes[1] - strikes[0]) / 2, 1);
    const lower = isBullSpread ? Math.max(0, Math.floor(Math.min(...anchors) - margin)) : 0;
    const upper = isBullSpread ? Math.ceil(Math.max(...anchors) + margin) : Math.ceil(Math.max(reference * 1.5, selectedPrice ?? 0, ...risk.breakEvens.map((price) => price * 1.15)));
    const span = upper - lower;
    const prices = [
      ...Array.from({ length: 121 }, (_, i) => lower + span * i / 120),
      ...strikes.flatMap((strike) => [Math.max(0, strike - 0.0001), strike, strike + 0.0001]),
    ].sort((a, b) => a - b);
    const points = prices.map((price) => ({ price, profit: expiryOutcome(position, price).profit }));
    const min = Math.min(0, ...points.map((point) => point.profit));
    const max = Math.max(0, ...points.map((point) => point.profit));
    const padding = Math.max((max - min) * 0.14, 1);
    const x = (price: number) => PLOT.left + (price - lower) / span * (PLOT.right - PLOT.left);
    const y = (profit: number) => PLOT.bottom - (profit - min + padding) / (max - min + 2 * padding) * (PLOT.bottom - PLOT.top);
    const path = points.map(({ price, profit }, i) => `${i ? 'L' : 'M'}${x(price)},${y(profit)}`).join(' ');
    return { strikes, lower, upper, span, min, max, x, y, path };
  }, [position, spot, selectedPrice, risk.breakEvens, zeroCostPrice]);
  const { price, profit } = result;
  const returnPercent = expiryReturnPercent(position, profit);
  const zeroY = chart.y(0);
  const cursorX = chart.x(price);
  const holdingDays = (Date.parse(positionDate(position.expiry)) - Date.parse(positionDate(position.openedOn))) / 86_400_000;
  const opportunityCost = opportunity
    ? fixedIncomeOpportunityCost(opportunity.benchmarkProfit, profit)
    : null;
  const ytm = effectiveYtm(returnPercent ?? Number.NaN, holdingDays);
  const nearestBreakEven = risk.flatZero && Math.abs(profit) < 1e-5
    ? price
    : risk.breakEvens.reduce<number | null>((nearest, candidate) =>
      nearest === null || Math.abs(candidate - price) < Math.abs(nearest - price) ? candidate : nearest, null);
  const bestPrice = risk.maxProfitRanges.reduce<number | null>((nearest, { low, high }) => {
    const candidate = Math.max(low, Math.min(high, price));
    return nearest === null || Math.abs(candidate - price) < Math.abs(nearest - price) ? candidate : nearest;
  }, null);
  const readout = [
    ['قیمت دارایی پایه', `${price === zeroCostPrice ? zeroCostLabel : fmt(price)} ریال`],
    ['فاصله از قیمت فعلی', spot === null ? '—' : formatSignedPercent(percentDistance(price, spot))],
    [profit >= 0 ? 'سود سررسید' : 'زیان سررسید', `${fmt(profit)} ریال`],
    ['بازده تا سررسید', returnPercent === null ? '—' : formatSignedPercent(returnPercent)],
    ['YTM مؤثر سالانه', Number.isFinite(ytm) ? formatYtm(ytm) : 'تعریف‌نشده'],
    ['فاصله تا نزدیک‌ترین سربه‌سر', nearestBreakEven === null ? 'ندارد' : formatSignedPercent(percentDistance(nearestBreakEven, price))],
    ['فاصله تا اوج بازده نمودار', risk.maxProfit === Infinity ? 'نامحدود' : formatSignedPercent(percentDistance(bestPrice ?? Number.NaN, price))],
  ];
  function priceAtPointer(event: React.MouseEvent<SVGRectElement>) {
    const bounds = event.currentTarget.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (event.clientX - bounds.left) / bounds.width));
    const value = chart.lower + ratio * chart.span;
    const markers = [...chart.strikes];
    if (spot !== null) markers.push(spot);
    if (zeroCostPrice !== null) markers.push(zeroCostPrice);
    const closest = markers.reduce((nearest, marker) =>
      Math.abs(marker - value) < Math.abs(nearest - value) ? marker : nearest, Infinity);
    return Math.abs(closest - value) / chart.span * bounds.width <= 5 ? closest : Math.round(value);
  }

  return (
    <div className="position-chart">
      <svg viewBox={`0 0 ${CHART_WIDTH} ${CHART_HEIGHT}`} aria-labelledby={`${id}-title`}>
        <title id={`${id}-title`}>نمودار تعاملی سود و زیان در سررسید</title>
        <defs>
          <clipPath id={`${id}-profit`}><rect x={PLOT.left - 2} y={PLOT.top} width={PLOT.right - PLOT.left + 4} height={zeroY - PLOT.top} /></clipPath>
          <clipPath id={`${id}-loss`}><rect x={PLOT.left - 2} y={zeroY} width={PLOT.right - PLOT.left + 4} height={PLOT.bottom - zeroY} /></clipPath>
        </defs>
        {[...new Set([chart.min, 0, chart.max])].map((tick) => (
          <g key={tick}>
            <line x1={PLOT.left} x2={PLOT.right} y1={chart.y(tick)} y2={chart.y(tick)} className={tick === 0 ? 'payoff-zero-line' : 'payoff-grid-line'} />
            <text x={PLOT.left - 9} y={chart.y(tick) + 4} textAnchor="end">{fmt(tick)}</text>
          </g>
        ))}
        {Array.from({ length: 5 }, (_, index) => chart.lower + chart.span * index / 4).map((tick) => (
          <g key={tick}>
            <line x1={chart.x(tick)} x2={chart.x(tick)} y1={PLOT.top} y2={PLOT.bottom} className="payoff-grid-line" />
            <text x={chart.x(tick)} y={PLOT.bottom + 21} textAnchor="middle">{fmt(tick)}</text>
          </g>
        ))}
        <text x={(PLOT.left + PLOT.right) / 2} y={CHART_HEIGHT - 8} textAnchor="middle">قیمت دارایی پایه (ریال)</text>
        <path d={chart.path} className="payoff-line payoff-line-profit" clipPath={`url(#${id}-profit)`} />
        <path d={chart.path} className="payoff-line payoff-line-loss" clipPath={`url(#${id}-loss)`} />
        {chart.strikes.map((strike) => (
          <line key={strike} x1={chart.x(strike)} x2={chart.x(strike)} y1={PLOT.top} y2={PLOT.bottom} className="payoff-marker">
            <title>قیمت اعمال {fmt(strike)}</title>
          </line>
        ))}
        {spot !== null && (
          <g>
            <line x1={chart.x(spot)} x2={chart.x(spot)} y1={PLOT.top} y2={PLOT.bottom} className="payoff-spot-line" />
            <text x={chart.x(spot)} y={PLOT.top - 9} textAnchor="middle" className="payoff-spot-label">{spotLabel}</text>
          </g>
        )}
        {zeroCostPrice !== null && (
          <line x1={chart.x(zeroCostPrice)} x2={chart.x(zeroCostPrice)} y1={PLOT.top} y2={PLOT.bottom} className="payoff-opportunity-line">
            <title>صفر شدن هزینهٔ فرصت در {zeroCostLabel} ریال</title>
          </line>
        )}
        {inspecting && <line x1={cursorX} x2={cursorX} y1={PLOT.top} y2={PLOT.bottom} className="payoff-hover-line" />}
        {(inspecting || spot !== null) && <circle cx={cursorX} cy={chart.y(profit)} r="5" className={profit >= 0 ? 'payoff-dot-profit' : 'payoff-dot-loss'} />}
        <rect
          x={PLOT.left}
          y={PLOT.top}
          width={PLOT.right - PLOT.left}
          height={PLOT.bottom - PLOT.top}
          fill="transparent"
          className="payoff-hit-area"
          role="slider"
          tabIndex={0}
          aria-label="بررسی قیمت روی نمودار سررسید"
          aria-valuemin={chart.lower}
          aria-valuemax={chart.upper}
          aria-valuenow={price}
          aria-valuetext={`${fmt(price)} ریال، سود و زیان سررسید ${fmt(profit)} ریال`}
          onPointerMove={(event) => { if (event.pointerType !== 'touch') onHover(priceAtPointer(event)); }}
          onPointerLeave={() => onHover(null)}
          onPointerCancel={() => onHover(null)}
          onClick={(event) => { if (event.detail > 0) onSelect(priceAtPointer(event)); }}
          onKeyDown={(event) => {
            const step = event.shiftKey ? 1 : Math.max(1, Math.round(chart.span / 100));
            const direction = ['ArrowRight', 'ArrowUp'].includes(event.key) ? 1 : -1;
            if (event.key === 'Escape') onReset();
            else if (event.key === 'Home') onSelect(chart.lower);
            else if (event.key === 'End') onSelect(chart.upper);
            else if (['ArrowRight', 'ArrowLeft', 'ArrowUp', 'ArrowDown'].includes(event.key)) {
              onSelect(Math.max(chart.lower, Math.min(chart.upper, Math.round(price + step * direction))));
            } else return;
            event.preventDefault();
          }}
        />
      </svg>
      {inspecting && (
        <div className="payoff-tooltip payoff-tooltip-below-chart">
          {readout.map(([label, value], index) => (
            <div key={label} className={`payoff-tooltip-row ${index === 2 ? tone(profit) : ''}`}><span>{label}</span><strong dir="ltr">{value}</strong></div>
          ))}
          {position.fixedIncome && <div className="payoff-tooltip-row">
            <span>هزینه فرصت</span>
            <strong dir="ltr">{opportunityCost === null ? '—' : `${fmt(opportunityCost)} ریال`}</strong>
          </div>}
        </div>
      )}
      <div className="payoff-chart-legend">
        <span><i className="legend-profit" /> سود سررسید</span>
        <span><i className="legend-loss" /> زیان سررسید</span>
        {spot !== null && <span><i className="legend-spot" /> {spotLabel} {fmt(spot)} ریال</span>}
        {zeroCostPrice !== null ? (
          <span><i className="legend-opportunity" /> اولین قیمت با هزینهٔ فرصت صفر · {zeroCostLabel} ریال</span>
        ) : opportunity && (
          <span>هزینهٔ فرصت در سررسید به صفر نمی‌رسد.</span>
        )}
      </div>
    </div>
  );
}

function PositionDetail({ position, rows, openPositions, book, fundBook, fundBookError, fetchedAt, healthy, now, onEdit, onExit, onRollover, onDelete }: { position: OptionPosition; rows: OptionRow[]; openPositions: OptionPosition[]; book?: UnderlyingOrderBook; fundBook?: UnderlyingOrderBook; fundBookError?: string; fetchedAt: string; healthy: boolean; now: number; onEdit: () => void; onExit: () => void; onRollover: () => void; onDelete: () => void }) {
  const matching = rows.find((row) => normalize(row.underlying) === normalize(position.underlying));
  const spot = book && book.last > 0 ? book.last : matching?.underlyingLast && matching.underlyingLast > 0 ? matching.underlyingLast : null;
  const [hoverPrice, setHoverPrice] = useState<number | null>(null);
  const [selectedPrice, setSelectedPrice] = useState<number | null>(null);
  const [showExitOrders, setShowExitOrders] = useState(false);
  const risk = useMemo(() => expiryRisk(position), [position]);
  const scenarioPrice = hoverPrice ?? selectedPrice ?? spot ?? position.legs.find((item) => item.kind !== 'stock')?.strike ?? 0;
  const market = { rows, book, fundBook, fundBookError, fetchedAt, healthy, now, optionSessionOpen: isOptionTradingSession(now) };
  const current = currentPositionValue(position, market);
  const income = position.fixedIncome;
  const incomeProfit = income && current.incomeValue !== null ? current.incomeValue - income.capital : null;
  const days = daysUntilExpiry(position, now);
  const capitalBasis = positionCapitalBasis(position);
  const legsValueStatus = days < 0 ? 'سررسید گذشته'
    : current.legsMarketValue === null ? 'قیمت همهٔ پایه‌ها در دسترس نیست'
    : current.approximateLegsMarketValue ? 'ریال · برآورد با قیمت دستی یا دادهٔ محدود یا قدیمی'
    : 'ریال · بر اساس میانگین بهترین سفارش خرید و فروش';
  const portfolioValueStatus = current.portfolioValue === null ? legsValueStatus : [
    legsValueStatus,
    position.fixedIncome && 'با درآمد ثابت',
    current.collateral.principal > 0 && 'با اصل و سود وجه تضمین',
  ].filter(Boolean).join(' · ');
  const portfolioMetric = <div>
    <span>ارزش روز در پرتفوی</span>
    <strong dir="ltr">{fmt(current.portfolioValue)}</strong>
    <small>{portfolioValueStatus}</small>
  </div>;
  const spreadOnlyMetric = position.strategy === 'hedged-bull-call-spread' && <div>
    <span>ارزش روز اسپرد بدون درآمد ثابت</span>
    <strong dir="ltr">{fmt(current.legsMarketValue)}</strong>
    <small>{legsValueStatus}</small>
  </div>;
  if (!hasPositionFeeProfile(position)) return <article className="position-detail"><div className="position-section-heading"><h2>{position.name}</h2><div className="flex gap-1"><Button variant="outline" onClick={onEdit}><Pencil />تکمیل اطلاعات کارمزد</Button><Button onClick={onExit}><LogOut />خروج / سررسید</Button></div></div><div className="position-metrics">{portfolioMetric}{spreadOnlyMetric}</div><p className="position-notice">نوع دارایی پایه مشخص نشده است.</p></article>;
  const result = expiryOutcome(position, scenarioPrice);
  const conversionCapital = capitalBasis ?? -result.entryCashflow;
  const conversionBenchmark = position.strategy === 'conversion' && conversionCapital > 0
    ? conversionCapital * fixedIncomeNetReturn(fixedIncomeAccrualDays(position.openedOn, position.expiry))
    : null;
  const conversionExcessProfit = conversionBenchmark === null ? null : result.profit - conversionBenchmark;
  const spotLabel = healthy ? 'قیمت فعلی' : 'آخرین قیمت دریافتی';
  const checkEntryBasis = (position.strategy === 'bull-call-spread' || position.strategy === 'hedged-bull-call-spread') && entryCashflow(position) > 0
    && position.legs.some((item) => item.side === 'sell' && item.entryMode === 'inclusive' && item.entryBasis !== 'total');
  return <article className="position-detail">
    <div className="position-section-heading"><div><div className="flex gap-2 flex-wrap items-center"><h2>{position.name}</h2><span className={`position-badge ${days <= 0 ? 'position-badge-amber' : ''}`}>{days < 0 ? 'سررسید گذشته' : days === 0 ? 'سررسید امروز' : `${fmt(days)} روز تا سررسید`}</span></div><p>سبد: {positionPortfolioName(position) || 'بدون سبد'} · {positionStrategyLabel(position.strategy)} · {position.underlying} · ورود {jalali(position.openedOn)} · سررسید {jalali(position.expiry)}</p></div><div className="flex gap-1 flex-wrap">{position.strategy === 'protective-put' && days >= 0 && <Button size="sm" variant="outline" onClick={onRollover}>رول‌اور پوت</Button>}<Button size="sm" onClick={onExit}><LogOut />خروج / سررسید</Button><Button variant="outline" size="sm" onClick={onEdit}><Pencil />ویرایش</Button><Button variant="ghost" size="icon" aria-label={`حذف ${position.name}`} onClick={onDelete}><Trash2 /></Button></div></div>
    {position.rollovers?.length ? <div className="position-notice mb-4"><strong>سوابق رول‌اور پوت</strong>{position.rollovers.map((roll, index) => <p key={`${roll.date}-${index}`}>{jalali(roll.date)} · {roll.oldPut.ticker} ← {roll.newPut.ticker} · سود/زیان محقق‌شده: <span className={tone(roll.realizedProfit)}>{fmt(roll.realizedProfit)} ریال</span></p>)}</div> : null}
    {checkEntryBasis && <p className="position-notice">ورود خالص بستانکار است. مبنای مبلغ کال فروش را بررسی کن: مبلغ «هر واحد» در اندازه و تعداد قرارداد ضرب می‌شود.</p>}
    <div className="position-metrics">
      {portfolioMetric}
      {spreadOnlyMetric}
      <div><span>بازده خروج / خالص سرمایه‌گذاری</span><strong className={tone(current.returnPercent)} dir="ltr">{pct(current.returnPercent)}</strong><small>{capitalBasis ? `سرمایهٔ مبنای بازده ${fmt(capitalBasis)} ریال` : 'جریان نقدی خالص بستانکار است؛ مبنای بازده ندارد'}</small></div>
      <div><span>{position.rollovers?.length ? 'پرداخت خالص تجمعی با رول‌اور' : entryCashflow(position) > 0 ? 'دریافتی خالص در ورود' : 'پرداختی خالص در ورود'}</span><strong dir="ltr">{fmt(Math.abs(entryCashflow(position)))}</strong><small>با کارمزد معامله و مالیات فروش سهم در صورت وجود، یا مبلغ نهایی ثبت‌شده · ریال</small></div>
      {position.fixedIncome && <div><span>ارزش برآوردی امروزِ درآمد ثابت</span><strong dir="ltr">{fmt(current.incomeValue)}</strong><small>ریال · پس از کارمزد فروش صندوق</small>{position.fixedIncome.holding && <small>{position.fixedIncome.holding.symbol} · {fmt(position.fixedIncome.holding.units)} واحد</small>}</div>}
      {current.collateral.principal > 0 && <div><span>وجه تضمین نقدی</span><strong dir="ltr">{fmt(current.collateral.principal)}</strong><small>ریال اصل وجه · {fmt(current.collateral.interest)} ریال سود روزشمار تا امروز یا سررسید</small></div>}
      <div><span>قیمت مرجع دارایی پایه</span><strong dir="ltr">{fmt(spot)}</strong><small>{spot === null ? 'قیمت بازار در دسترس نیست.' : `آخرین معامله؛ ${healthy ? 'داده بازار' : 'آخرین داده ذخیره‌شده، اتصال نامعتبر'}`}</small></div>
    </div>
    <div className="position-table-wrap">
      <table className="position-table">
        <caption>وضعیت پایه‌ها و قیمت بستن موقعیت · همه مبالغ به ریال</caption>
        <thead><tr>
          <th scope="col">پایه</th>
          <th scope="col">تعداد</th>
          <th scope="col">اندازه قرارداد</th>
          <th scope="col">مبلغ ورود ثبت‌شده</th>
          <th scope="col">خالص ورود کل پایه</th>
          <th scope="col">قیمت بستن</th>
          <th scope="col">سود / زیان پایه</th>
          <th scope="col">وضعیت قیمت</th>
        </tr></thead>
        <tbody>
          {current.legs.map(({ leg: item, entry, price, issue, profit, closeFee, timestamp }) => (
            <tr key={item.id}>
              <td><b>{item.ticker}</b><small>{item.side === 'buy' ? 'خرید' : 'فروش'} {kindLabel[item.kind]}{item.kind !== 'stock' && ` · اعمال ${fmt(item.strike)}`}</small><CollateralSummary position={position} leg={item} openPositions={openPositions} /></td>
              <td>{fmt(item.quantity)}</td>
              <td>{item.kind === 'stock' ? '—' : fmt(item.contractSize)}</td>
              <td>{fmt(item.entryPrice)}<small>{item.entryMode === 'auto' ? 'قیمت خام هر واحد' : item.entryMode === 'inclusive' ? `با کارمزد · ${item.entryBasis === 'total' ? 'کل پایه' : 'هر واحد'}` : 'قیمت خام؛ هزینه ثبت‌شده قبلی'}</small></td>
              <td>{fmt(entry.netAmount)}<small>{item.side === 'buy' ? 'پرداخت' : 'دریافت'}</small></td>
              <td>{fmt(price)}<small>{item.side === 'buy' ? 'Bid' : 'Ask'}</small></td>
              <td className={tone(profit)}>{fmt(profit)}{closeFee !== null && <small>پس از کارمزد بستن {fmt(closeFee)} ریال</small>}</td>
              <td className="position-quote-status">{issue || 'قیمت و حجم کافی در آخرین دریافت'}<small>{timestamp && Number.isFinite(Date.parse(timestamp)) ? `دریافت ${new Date(timestamp).toLocaleTimeString('fa-IR-u-nu-latn', { timeZone: 'Asia/Tehran' })}` : ''}</small></td>
            </tr>
          ))}
          {income && (
            <tr>
              <td><b>{income.holding?.symbol ?? 'درآمد ثابت'}</b>{income.holding && <small>صندوق درآمد ثابت</small>}</td>
              <td>{fmt(income.holding?.units ?? null)}</td>
              <td>—</td>
              <td>—</td>
              <td>{fmt(income.capital)}<small>پرداخت با کارمزد</small></td>
              <td>—</td>
              <td className={tone(incomeProfit)}><bdi>{fmt(incomeProfit)}</bdi></td>
              <td className="position-quote-status">
                {incomeProfit === null ? 'سررسید گذشته' : 'برآورد روزشمار از تاریخ ورود'}
                {incomeProfit !== null && <small>{jalali(position.openedOn)} · مبنای خروج زنده قیمت Bid صندوق است</small>}
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
    <div className="position-scenario-heading">
      <h3>{position.fixedIncome ? 'سود و زیان سررسید اسپرد و درآمد ثابت' : position.strategy === 'bull-call-spread' ? 'سود و زیان سررسید بول کال اسپرد' : 'سود و زیان سررسید'}</h3>
      {selectedPrice !== null && <Button variant="ghost" size="sm" onClick={() => { setHoverPrice(null); setSelectedPrice(null); }}>بازگشت به قیمت مرجع</Button>}
    </div>
    <PayoffChart
      position={position} spot={spot} spotLabel={spotLabel} result={result} risk={risk}
      selectedPrice={selectedPrice} inspecting={hoverPrice !== null || selectedPrice !== null}
      onHover={setHoverPrice}
      onSelect={(price) => { setHoverPrice(null); setSelectedPrice(price); }}
      onReset={() => { setHoverPrice(null); setSelectedPrice(null); }}
    />
    <div className={`position-scenario-result${position.strategy === 'conversion' ? ' position-scenario-result-conversion' : ''}`}>
      <div>
        <span>سود / زیان سررسید در قیمت {fmt(scenarioPrice)} ریال</span>
        <strong className={tone(result.profit)} dir="ltr">{fmt(result.profit)} <small>ریال</small></strong>
        <p>بازده نسبت به سرمایهٔ مبنا: {pct(expiryReturnPercent(position, result.profit))}</p>
        {current.collateral.principal > 0 && <p>سود روزشمار وجه تضمین تا سررسید {fmt(result.collateralInterest)} ریال</p>}
      </div>
      {position.strategy === 'conversion' && (
        <div>
          <span>سود مازاد نسبت به درآمد ثابت</span>
          <strong className={tone(conversionExcessProfit)} dir="ltr">
            {fmt(conversionExcessProfit)}{conversionExcessProfit !== null && <> <small>ریال</small></>}
          </strong>
          <p>{conversionBenchmark === null
            ? 'برای مقایسه، سرمایهٔ مبنا را ثبت کن.'
            : `سود خالص درآمد ثابت تا سررسید ${fmt(conversionBenchmark)} ریال`}</p>
          <p>نرخ پایهٔ روزشمار درآمد ثابت <bdi>{pct(LABKHAND_DAILY_RATE_PERCENT, 5)}</bdi></p>
        </div>
      )}
      <div>
        <span>{position.fixedIncome ? 'سود/زیان خروج کل با درآمد ثابت' : 'سود/زیان خروج'}</span>
        <strong className={tone(current.liveExitProfit)} dir="ltr">
          {fmt(current.liveExitProfit)}{current.liveExitProfit !== null && <> <small>ریال</small></>}
        </strong>
        {current.liveExitProfit !== null && <>
          <p>قیمت‌های مبنای خروج درلحظه:</p>
          {current.legs.map(({ leg, marketPrice }) => <p key={leg.id}>
            {leg.ticker} · {leg.side === 'buy' ? 'فروش با Bid' : 'خرید با Ask'}: {fmt(marketPrice ?? null)} ریال
          </p>)}
          {position.fixedIncome?.holding && <p>
            {position.fixedIncome.holding.symbol} · فروش صندوق با Bid: {fmt(fundBook?.bid ?? null)} ریال
          </p>}
        </>}
        {current.liveExitIssues.map((reason) => <p key={reason}>{reason}</p>)}
        {position.fixedIncome && current.liveSpreadProfit !== null && <p>سود/زیان بستن پایه‌های آپشن: {fmt(current.liveSpreadProfit)} ریال · درآمد ثابت در سود کل محاسبه شده است.</p>}
        <Button type="button" variant="outline" size="sm" className="mt-3" aria-expanded={showExitOrders} aria-controls={`exit-orders-${position.id}`} onClick={() => setShowExitOrders((value) => !value)}>
          <LogOut />{showExitOrders ? 'بستن سفارش‌های خروج' : 'نمایش سفارش‌های خروج'}
        </Button>
      </div>
    </div>
    {showExitOrders && <div id={`exit-orders-${position.id}`}><PositionExitOrderPanel position={position} current={current} fundBook={fundBook} onClose={() => setShowExitOrders(false)} /></div>}
  </article>;
}

export function PositionsMonitor({ rows, fetchedAt, sourceHealthy }: { rows: OptionRow[]; fetchedAt: string; sourceHealthy: boolean }) {
  const [{ positions, history }, setLedger] = useState<PositionLedger>(emptyLedger);
  const [loaded, setLoaded] = useState(false);
  const [selectedId, setSelectedId] = useState('');
  const [selectedActivePortfolio, setSelectedActivePortfolio] = useState('');
  const [editing, setEditing] = useState<{ position: OptionPosition; isNew: boolean } | null>(null);
  const [exiting, setExiting] = useState<OptionPosition | null>(null);
  const [rolling, setRolling] = useState<OptionPosition | null>(null);
  const [showHistory, setShowHistory] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const writing = useRef(false);
  const [books, setBooks] = useState<Record<string, UnderlyingOrderBook>>({});
  const [fundQuote, setFundQuote] = useState<{ symbol: string; book?: UnderlyingOrderBook; error?: string } | null>(null);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    function read() {
      try {
        const raw = window.localStorage.getItem(STORAGE_KEY);
        const saved = raw ? decodeLedger(raw) : emptyLedger;
        setLedger(saved);
        setSelectedId((value) => saved.positions.some((position) => position.id === value) ? value : [...saved.positions].sort((a, b) => positionDate(a.expiry).localeCompare(positionDate(b.expiry)))[0]?.id ?? '');
        setError('');
      } catch { setError('خواندن موقعیت‌های ذخیره‌شده ممکن نشد.'); }
      setLoaded(true);
    }
    read();
    const onStorage = (event: StorageEvent) => { if (event.key === STORAGE_KEY) read(); };
    window.addEventListener('storage', onStorage);
    const timer = window.setInterval(() => setNow(Date.now()), 5000);
    return () => { window.removeEventListener('storage', onStorage); window.clearInterval(timer); };
  }, []);
  const activePortfolioNames = [...new Set(positions.map(positionPortfolioName))].sort((a, b) => a.localeCompare(b, 'fa'));
  const sortedPositions = useMemo(() => positions.filter(position =>
    !selectedActivePortfolio || JSON.stringify(positionPortfolioName(position)) === selectedActivePortfolio).sort((a, b) =>
    positionDate(a.expiry).localeCompare(positionDate(b.expiry)) || a.name.localeCompare(b.name, 'fa')),
  [positions, selectedActivePortfolio]);
  const portfolioSummary = useMemo(() => {
    const values = sortedPositions.map((position) => {
      const code = position.underlyingInsCode || rows.find((row) => normalize(row.underlying) === normalize(position.underlying))?.underlyingInsCode || '';
      const value = currentPositionValue(position, {
        rows, book: books[code], fetchedAt, healthy: sourceHealthy,
        optionSessionOpen: isOptionTradingSession(now), now,
      });
      return value;
    });
    const priced = values.filter((value) => value.portfolioValue !== null);
    const profitable = values.filter((value) => value.profit !== null);
    return {
      value: priced.length ? priced.reduce((sum, item) => sum + item.portfolioValue!, 0) : null,
      profit: profitable.length ? profitable.reduce((sum, item) => sum + item.profit!, 0) : null,
      pricedCount: priced.length, profitCount: profitable.length,
    };
  }, [sortedPositions, rows, books, fetchedAt, sourceHealthy, now]);
  const selected = sortedPositions.find((position) => position.id === selectedId) ?? sortedPositions[0];
  const insCode = selected?.underlyingInsCode || rows.find((row) => normalize(row.underlying) === normalize(selected?.underlying ?? ''))?.underlyingInsCode || '';
  const fundSymbol = !showHistory && !editing && !exiting ? selected?.fixedIncome?.holding?.symbol ?? '' : '';
  const selectedFundQuote = fundQuote?.symbol === fundSymbol ? fundQuote : null;
  useEffect(() => {
    if (!insCode && !fundSymbol) return;
    const controller = new AbortController();
    let inFlight = false;
    async function loadBook(params: Record<string, string>) {
      const response = await fetchDeduped(`/api/underlying-quote?${new URLSearchParams(params)}`, { signal: controller.signal });
      const payload = await response.json() as UnderlyingOrderBook & { error?: string };
      if (!response.ok) throw new Error(payload.error || 'سفارش‌های بازار در دسترس نیست.');
      return payload;
    }
    async function refreshUnderlying() {
      try {
        const payload = await loadBook({ insCode });
        if (!controller.signal.aborted) setBooks((previous) => ({ ...previous, [insCode]: { ...payload, insCode } }));
      } catch {
        if (!controller.signal.aborted) setBooks((previous) => { const next = { ...previous }; delete next[insCode]; return next; });
      }
    }
    async function refreshFund() {
      try {
        const book = await loadBook({ fundSymbol });
        if (!controller.signal.aborted) setFundQuote({ symbol: fundSymbol, book });
      } catch (reason) {
        if (!controller.signal.aborted) setFundQuote({
          symbol: fundSymbol,
          error: reason instanceof Error ? reason.message : 'دریافت سفارش‌های صندوق ممکن نشد.',
        });
      }
    }
    async function refresh() {
      if (inFlight || document.visibilityState === 'hidden') return;
      inFlight = true;
      try {
        await Promise.all([insCode && refreshUnderlying(), fundSymbol && refreshFund()]);
      } finally { inFlight = false; }
    }
    void refresh();
    const timer = window.setInterval(() => void refresh(), 5000);
    return () => { controller.abort(); window.clearInterval(timer); };
  }, [insCode, fundSymbol]);
  async function persist(update: (current: PositionLedger) => PositionLedger, backupBeforeRestore = false) {
    if (writing.current) return false;
    writing.current = true;
    function commit() {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      const next = update(raw ? decodeLedger(raw) : emptyLedger);
      const collateralErrors = validateCollateralAssignments(next.positions);
      if (collateralErrors.length) throw new Error(collateralErrors[0]);
      // Preserve the original before every write, including any schema migration.
      if (raw || backupBeforeRestore) window.localStorage.setItem(RECOVERY_STORAGE_KEY, raw ?? JSON.stringify({ version: 3, ...emptyLedger }));
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify({ version: 3, ...next }));
      setLedger(next);
      setError('');
      return true;
    }
    try {
      return navigator.locks ? await navigator.locks.request(STORAGE_KEY, commit) : commit();
    } catch (reason) {
      setError(reason instanceof Error && reason.name === 'Error' ? reason.message : 'ذخیره‌سازی در مرورگر ناموفق بود.');
      return false;
    } finally {
      writing.current = false;
    }
  }

  async function restoreBackup(incoming: PositionLedger, mode: 'merge' | 'replace') {
    const restored = await persist(current => mode === 'replace' ? incoming : mergePositionLedgers(current, incoming), true);
    if (restored) {
      setSelectedId('');
      setSelectedActivePortfolio('');
      setMessage('پشتیبان بازیابی شد. نسخهٔ قبل از بازیابی هم در این مرورگر نگهداری شده است.');
    }
    return restored;
  }

  async function save(position: OptionPosition) {
    if (!editing) return;
    if (!await persist((current) => {
      if (current.history.some((item) => item.position.id === position.id)) {
        throw new Error('خروج این موقعیت قبلاً ثبت شده است.');
      }
      const active = current.positions.find((item) => item.id === position.id);
      if (!editing.isNew && (!active || JSON.stringify(active) !== JSON.stringify(editing.position))) {
        throw new Error('موقعیت تغییر کرده است. فرم ویرایش را دوباره باز کن.');
      }
      return {
        ...current,
        positions: active ? current.positions.map((item) => item.id === position.id ? position : item) : [...current.positions, position],
      };
    })) return;
    setSelectedId(position.id);
    if (selectedActivePortfolio) setSelectedActivePortfolio(JSON.stringify(positionPortfolioName(position)));
    setEditing(null);
    setMessage('موقعیت ذخیره شد.');
  }

  async function saveHistoryPortfolio(position: OptionPosition, portfolioName: string) {
    const name = positionPortfolioName({ portfolioName });
    if (name.length > 100) { setError('نام سبد باید حداکثر 100 نویسه باشد.'); return false; }
    const saved = await persist(current => {
      const record = current.history.find(item => item.position.id === position.id);
      if (!record) throw new Error('این سابقه در تاریخچه پیدا نشد.');
      if (positionPortfolioName(record.position) !== positionPortfolioName(position)) throw new Error('نام سبد این سابقه تغییر کرده است؛ جزئیات را دوباره باز کن.');
      return { ...current, history: current.history.map(item => item.position.id === position.id
        ? { ...item, position: { ...item.position, portfolioName: name } } : item) };
    });
    if (saved) setMessage('نام سبد در تاریخچه ذخیره شد.');
    return saved;
  }

  async function saveHistoryName(position: OptionPosition, value: string) {
    const name = value.trim();
    if (!name) { setError('نام موقعیت نمی‌تواند خالی باشد.'); return false; }
    const saved = await persist(current => {
      const record = current.history.find(item => item.position.id === position.id);
      if (!record) throw new Error('این سابقه در تاریخچه پیدا نشد.');
      if (record.position.name !== position.name) throw new Error('نام این موقعیت تغییر کرده است؛ ویرایش را دوباره باز کن.');
      return { ...current, history: current.history.map(item => item.position.id === position.id
        ? { ...item, position: { ...item.position, name } } : item) };
    });
    if (saved) setMessage('نام موقعیت در تاریخچه ذخیره شد.');
    return saved;
  }

  async function closePosition(position: OptionPosition, exit: PositionExit) {
    if (!await persist((current) => {
      const active = current.positions.find((item) => item.id === position.id);
      if (!active || JSON.stringify(active) !== JSON.stringify(position)) {
        throw new Error('موقعیت در فهرست فعال تغییر کرده است. فرم خروج را دوباره باز کن.');
      }
      const result = calculatePositionExit(active, exit);
      return {
        positions: current.positions.filter((item) => item.id !== position.id),
        history: [{ position: active, exit, result, calculation: { version: 'position-exit-v1', fees: structuredClone(POSITION_FEES), entries: active.legs.map(leg => ({ legId: leg.id, netAmount: positionLegEntry(active, leg).netAmount })) } }, ...current.history],
      };
    })) return;
    setExiting(null);
    setSelectedId('');
    setShowHistory(true);
    setMessage(exit.method === 'offset' ? 'خروج آفست ثبت شد و موقعیت به تاریخچه منتقل شد.' : 'نتیجهٔ واقعی سررسید ثبت شد و موقعیت به تاریخچه منتقل شد.');
  }

  async function saveRollover(next: OptionPosition) {
    if (!rolling || !await persist((current) => {
      const active = current.positions.find((item) => item.id === rolling.id);
      if (!active || JSON.stringify(active) !== JSON.stringify(rolling)) throw new Error('موقعیت تغییر کرده است؛ فرم رول‌اور را دوباره باز کن.');
      return { ...current, positions: current.positions.map((item) => item.id === rolling.id ? next : item) };
    })) return;
    setRolling(null);
    setMessage('رول‌اور ثبت شد و Protective Put با پوت جدید ادامه دارد.');
  }

  async function deletePosition(position: OptionPosition) {
    if (!await persist((current) => ({ ...current, positions: current.positions.filter((item) => item.id !== position.id) }))) return;
    setSelectedId('');
    setMessage('موقعیت حذف شد.');
  }

  function newPositionInSelectedPortfolio() {
    return { ...newPosition(), portfolioName: activePortfolioNames.find(name => JSON.stringify(name) === selectedActivePortfolio) ?? '' };
  }

  return <section className="positions-page dashboard-shell px-4 py-6 sm:px-6" aria-label="موقعیت‌های من">
    <div className="positions-hero"><div className="flex items-center gap-4"><div className="positions-icon"><BriefcaseBusiness /></div><h1>موقعیت‌های من</h1></div></div>
    <DashboardInputs title="مدیریت موقعیت‌ها"><div className="positions-toolbar">
      <div className="flex flex-wrap gap-2">
        <Button disabled={!loaded || Boolean(editing || exiting || rolling)} onClick={() => { setShowHistory(false); setEditing({ position: newPositionInSelectedPortfolio(), isNew: true }); setMessage(''); }}><Plus />ثبت موقعیت</Button>
        <Button variant={showHistory ? 'outline' : 'ghost'} aria-pressed={!showHistory} disabled={Boolean(editing || exiting)} onClick={() => setShowHistory(false)}>موقعیت‌های فعال</Button>
        <Button variant={showHistory ? 'secondary' : 'outline'} aria-pressed={showHistory} disabled={Boolean(editing || exiting)} onClick={() => setShowHistory(true)}><History />تاریخچه معاملات</Button>
        {!showHistory && !editing && !exiting && !rolling && <>
          <label className="position-field">نام سبد موقعیت‌های فعال
            <select value={selectedActivePortfolio} onChange={event => { setSelectedActivePortfolio(event.target.value); setSelectedId(''); }}>
              <option value="">همه سبدها</option>
              {activePortfolioNames.map(name => <option key={JSON.stringify(name)} value={JSON.stringify(name)}>{name || 'بدون سبد'}</option>)}
              {selectedActivePortfolio && !activePortfolioNames.some(name => JSON.stringify(name) === selectedActivePortfolio) && <option value={selectedActivePortfolio}>سبد انتخاب‌شده (بدون موقعیت فعال)</option>}
            </select>
          </label>
          {selectedActivePortfolio && <Button variant="ghost" onClick={() => setSelectedActivePortfolio('')}>نمایش همه سبدها</Button>}
        </>}
      </div>
    </div></DashboardInputs>{!showHistory && <DashboardSummary><div><strong>{fmt(sortedPositions.length)}</strong><span>موقعیت ثبت‌شده</span></div><div><strong>{sortedPositions.length ? `${fmt(Math.max(0, daysUntilExpiry(sortedPositions[0], now)))} روز` : '—'}</strong><span>نزدیک‌ترین سررسید</span></div><div><strong className={portfolioSummary.profit !== null ? tone(portfolioSummary.profit) : ''}>{fmt(portfolioSummary.profit)}</strong><span>سود/زیان برآوردی · {fmt(portfolioSummary.profitCount)} از {fmt(sortedPositions.length)}</span></div><div><strong>{fmt(portfolioSummary.value)}</strong><span>ارزش برآوردی · {fmt(portfolioSummary.pricedCount)} از {fmt(sortedPositions.length)} · ریال</span></div></DashboardSummary>}
    {loaded && !editing && !exiting && !rolling && <PositionsBackup ledger={{ positions, history }} onRestore={restoreBackup} />}
    {selected && !showHistory && !editing && !exiting && !rolling && <div className="my-3"><DataFreshness sources={[
      { label: `دارایی پایهٔ ${selected.name}`, fetchedAt: books[insCode]?.fetchedAt ?? '', healthy: !!books[insCode] },
      ...(fundSymbol ? [{ label: `صندوق ${fundSymbol}`, fetchedAt: selectedFundQuote?.book?.fetchedAt ?? '', healthy: !!selectedFundQuote?.book && !selectedFundQuote.error, error: selectedFundQuote?.error }] : []),
    ]} /></div>}
    {error && <p className="position-notice position-notice-error" role="alert">{error}</p>}
    {message && <output className="position-success block">{message}</output>}
    {!loaded ? <p className="p-10 text-center">در حال خواندن موقعیت‌ها…</p>
      : editing ? <PositionEditor key={editing.position.id} initial={editing.position} rows={rows} openPositions={positions} portfolioNames={[...new Set([...positions, ...history.map(item => item.position)].map(positionPortfolioName).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'fa'))} onSave={save} onCancel={() => setEditing(null)} />
      : exiting ? <PositionExitEditor key={exiting.id} position={exiting} insCode={exiting.underlyingInsCode || rows.find((row) => normalize(row.underlying) === normalize(exiting.underlying))?.underlyingInsCode || ''} onSave={(exit) => closePosition(exiting, exit)} onCancel={() => setExiting(null)} />
      : rolling ? <ProtectivePutRolloverEditor key={rolling.id} position={rolling} rows={rows} onSave={saveRollover} onCancel={() => setRolling(null)} />
      : showHistory ? <PositionHistory history={history} openPositions={positions} onPortfolioChange={saveHistoryPortfolio} onNameChange={saveHistoryName} />
      : !selected ? <div className="positions-empty"><BriefcaseBusiness className="size-12" /><h2>{selectedActivePortfolio ? 'در این سبد موقعیت فعالی وجود ندارد' : 'موقعیت فعالی وجود ندارد'}</h2><Button onClick={() => setEditing({ position: newPositionInSelectedPortfolio(), isNew: true })}><Plus />ثبت موقعیت</Button></div>
      : (
        <div className="positions-layout">
          <aside className="position-list" aria-label="فهرست موقعیت‌ها">
            {sortedPositions.map((position) => <button type="button" key={position.id} aria-pressed={selected.id === position.id} onClick={() => setSelectedId(position.id)} className={selected.id === position.id ? 'position-list-active' : ''}><strong>{position.name}</strong><span>{positionStrategyLabel(position.strategy)} · {position.underlying}</span><small>سبد: {positionPortfolioName(position) || 'بدون سبد'} · سررسید {jalali(position.expiry)}</small></button>)}
          </aside>
          <PositionDetail
            key={selected.id}
            position={insCode && !selected.underlyingInsCode ? { ...selected, underlyingInsCode: insCode } : selected}
            rows={rows} openPositions={positions} book={books[insCode]} fundBook={selectedFundQuote?.book} fundBookError={selectedFundQuote?.error} fetchedAt={fetchedAt} healthy={sourceHealthy} now={now}
            onEdit={() => { setEditing({ position: selected, isNew: false }); setMessage(''); }}
            onExit={() => { setExiting(selected); setMessage(''); }}
            onRollover={() => { setRolling(selected); setMessage(''); }}
            onDelete={() => { void deletePosition(selected); }}
          />
        </div>
      )}
  </section>;
}
