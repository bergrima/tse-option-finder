'use client';

import { DashboardInspectorItem, useEmbeddedInspector } from '@/components/dashboard-inspector';

import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import { CircleDollarSign, X } from 'lucide-react';
import { bullCallPayoffAt, type BullCallPayoff } from '@/lib/hedged-bull-call-spread';
import { fixedIncomeOpportunityCost } from '@/lib/positions';
import { conversionPayoffAt } from '@/lib/conversion-payoff';
import { protectivePutPayoffAt, protectivePutMaxLossDistance } from '@/lib/protective-put';
import { effectiveYtm, formatSignedPercent, formatYtm, percentDistance } from '@/lib/format';

type StrategyChartBase = {
  entryCost?: number;
  longExerciseCost?: number;
  shortExerciseCost?: number;
  collateralInterest?: number;
  title: string;
  subtitle: string;
  spotPrice: number;
  capitalRequired: number;
  daysToMaturity: number;
};

export type StrategyChartConfig = StrategyChartBase & (
  | {
      kind: 'covered-call';
      breakEven: number;
      strike: number;
    }
  | {
      kind: 'bull-call-spread';
      breakEven: number;
      longStrike: number;
      shortStrike: number;
      longOptionPrice: number;
      shortOptionPrice: number;
      hedge?: {
        spread: BullCallPayoff;
        fixedIncomeProfit: number;
        fixedIncomeBenchmarkProfit: number;
        chartMinProfit: number;
        chartMaxProfit: number;
      };
    }
  | {
      kind: 'conversion';
      strike: number;
      minimumProfit: number;
      maximumExtraPutProfit: number;
      totalEntryCost: number;
      coveredUnits: number;
      extraPutUnits: number;
      underlyingBuyFeeRate: number;
      settlementFeeRate: number;
      initialMargin?: number;
    }
  | {
      kind: 'protective-put';
      strike: number;
      breakEven: number;
      units: number;
      exerciseCostTotal: number;
      maxLoss: number;
    }
  | {
      kind: 'single-option';
      optionType: 'call' | 'put';
      side: 'buy' | 'sell';
      strike: number;
      premium: number;
      entryCashflow: number;
      exerciseCost: number;
      breakEven: number | null;
    }
);

const faNumber = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 });
const faDecimal = new Intl.NumberFormat('en-US', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

const WIDTH = 760;
const HEIGHT = 360;
const PLOT = { left: 62, right: 24, top: 28, bottom: 52 };
const EMBEDDED_PLOT = { left: 65, right: 18, top: 26, bottom: 48 };

function formatMoney(value: number) {
  if (!Number.isFinite(value)) return '—';
  return `${value > 0 ? '+' : ''}${faNumber.format(Math.round(value))}`;
}

function coveredCallExerciseCost(config: Extract<StrategyChartConfig, { kind: 'covered-call' }>, price: number, afterStrike = false) {
  return price > config.strike || (afterStrike && price === config.strike)
    ? config.shortExerciseCost ?? 0
    : 0;
}

function strategyPayoffAt(config: StrategyChartConfig, price: number, afterStrike = false) {
  const interest = config.collateralInterest ?? 0;
  if (config.kind === 'single-option') {
    const intrinsic = config.optionType === 'call' ? price - config.strike : config.strike - price;
    const exercised = intrinsic > 0 || (intrinsic === 0 && afterStrike);
    const direction = config.side === 'buy' ? 1 : -1;
    return config.entryCashflow + direction * Math.max(0, intrinsic) - (exercised ? config.exerciseCost : 0);
  }
  if (config.kind === 'covered-call') {
    return Math.min(price, config.strike) - config.breakEven -
      coveredCallExerciseCost(config, price, afterStrike);
  }
  if (config.kind === 'bull-call-spread') {
    if (config.hedge) {
      return bullCallPayoffAt(config.hedge.spread, price, afterStrike) + config.hedge.fixedIncomeProfit + interest;
    }
    return bullCallPayoffAt({
      longStrike: config.longStrike,
      shortStrike: config.shortStrike,
      units: 1,
      entryCost: config.entryCost ?? config.breakEven - config.longStrike - (config.longExerciseCost ?? 0),
      longExerciseCost: config.longExerciseCost ?? 0,
      shortExerciseCost: config.shortExerciseCost ?? 0,
    }, price, afterStrike) + interest;
  }
  if (config.kind === 'protective-put') {
    return protectivePutPayoffAt(config, price, afterStrike);
  }
  return conversionPayoffAt(config, price, afterStrike) + interest;
}

function strategyMetrics(config: StrategyChartConfig) {
  if (config.kind === 'single-option') {
    return [
      { label: 'قیمت اعمال', value: config.strike, tone: 'neutral' },
      { label: config.side === 'buy' ? 'قیمت ورود (Ask)' : 'قیمت ورود (Bid)', value: config.premium, tone: config.side },
      { label: 'نقطه سربه‌سر', value: config.breakEven, tone: 'neutral' },
    ] as const;
  }
  if (config.kind === 'covered-call') {
    return [
      { label: 'نقطه سر‌به‌سر', value: config.breakEven, tone: 'neutral' },
      { label: 'سود در صورت اعمال', value: config.strike - config.breakEven - (config.shortExerciseCost ?? 0), tone: 'profit' },
      { label: 'حداکثر زیان', value: Math.max(0, config.breakEven), tone: 'loss' },
    ] as const;
  }
  if (config.kind === 'bull-call-spread') {
    if (config.hedge) return [
      { label: 'کف سود و زیان', value: config.hedge.chartMinProfit, tone: config.hedge.chartMinProfit >= 0 ? 'profit' : 'loss' },
      { label: 'سقف سود و زیان', value: config.hedge.chartMaxProfit, tone: config.hedge.chartMaxProfit >= 0 ? 'profit' : 'loss' },
      { label: 'سود خالص درآمد ثابت', value: config.hedge.fixedIncomeProfit, tone: 'neutral' },
    ] as const;
    return [
      { label: 'نقطه سر‌به‌سر', value: config.breakEven, tone: 'neutral' },
      { label: 'قیمت Call خرید (Ask)', value: config.longOptionPrice, tone: 'buy' },
      { label: 'قیمت Call فروش (Bid)', value: config.shortOptionPrice, tone: 'sell' },
    ] as const;
  }
  if (config.kind === 'protective-put') {
    return [
      { label: 'نقطه سر‌به‌سر', value: config.breakEven, tone: 'neutral' },
      { label: 'قیمت اعمال Put', value: config.strike, tone: 'buy' },
      { label: 'حداکثر زیان', value: config.maxLoss, tone: 'loss' },
    ] as const;
  }
  return [
    { label: 'قیمت اعمال مشترک', value: config.strike, tone: 'neutral' },
    { label: 'حداقل سود قطعی', value: config.minimumProfit, tone: config.minimumProfit >= 0 ? 'profit' : 'loss' },
    { label: 'حداکثر سود پوت مازاد', value: config.maximumExtraPutProfit, tone: 'profit' },
    { label: 'کل سرمایه درگیر', value: config.capitalRequired, tone: 'neutral' },
  ] as const;
}

export function StrategyPayoffChart({
  config,
  onClose,
  controls,
  unavailable,
}: {
  config: StrategyChartConfig;
  onClose: () => void;
  controls?: ReactNode;
  unavailable?: string;
}) {
  const closeRef = useRef<HTMLButtonElement>(null);
  const embedded = useEmbeddedInspector();
  const width = embedded ? 420 : WIDTH;
  const height = embedded ? 300 : HEIGHT;
  const plot = embedded ? EMBEDDED_PLOT : PLOT;
  const Frame = embedded ? 'section' : 'dialog';
  const [hoverPrice, setHoverPrice] = useState<number | null>(null);
  const chartId = useId().replaceAll(':', '');

  useEffect(() => {
    if (embedded) return;
    closeRef.current?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKeyDown);
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      document.body.style.overflow = previousOverflow;
    };
  }, [onClose, embedded]);

  const chart = useMemo(() => {
    const referencePrices = [config.spotPrice];
    if (config.kind === 'covered-call') {
      referencePrices.push(config.breakEven, config.strike);
    } else if (config.kind === 'bull-call-spread') {
      referencePrices.push(config.breakEven, config.longStrike, config.shortStrike);
    } else if (config.kind === 'protective-put') {
      referencePrices.push(config.strike);
      if (config.breakEven !== null) referencePrices.push(config.breakEven);
    } else if (config.kind === 'single-option') {
      referencePrices.push(config.strike);
      if (config.breakEven !== null) referencePrices.push(config.breakEven);
    } else {
      referencePrices.push(config.strike);
    }
    const validPrices = referencePrices.filter((value) => Number.isFinite(value) && value > 0);
    const smallest = Math.min(...validPrices);
    const largest = Math.max(...validPrices);
    const xMin = config.kind === 'protective-put' || config.kind === 'single-option' && (config.optionType === 'put' || config.breakEven === 0)
      ? 0 : Math.max(0, smallest * 0.55);
    const xMax = Math.max(xMin + 1, largest * 1.45);
    const points = Array.from({ length: 121 }, (_, index) => {
      const price = xMin + ((xMax - xMin) * index) / 120;
      return { price, payoff: strategyPayoffAt(config, price) };
    });
    const strikes = config.kind === 'covered-call' || config.kind === 'single-option' || config.kind === 'protective-put' ? [config.strike]
      : config.kind === 'bull-call-spread' ? [config.longStrike, config.shortStrike] : [];
    if (strikes.length > 0) {
      for (const strike of strikes) {
        const atStrike = { price: strike, payoff: strategyPayoffAt(config, strike) };
        const withExercise = { price: strike, payoff: strategyPayoffAt(config, strike, true) };
        if (config.kind === 'protective-put' || config.kind === 'single-option' && config.optionType === 'put') {
          const sampleIndex = points.findIndex(({ price }) => price === strike);
          if (sampleIndex >= 0) points.splice(sampleIndex, 1);
          points.push(withExercise, atStrike);
        } else {
          points.push(atStrike, withExercise);
        }
      }
      points.sort((a, b) => a.price - b.price);
    }
    const rawPayoffs = points.map((point) => point.payoff);
    const rawMin = Math.min(0, ...rawPayoffs);
    const rawMax = Math.max(0, ...rawPayoffs);
    const span = Math.max(rawMax - rawMin, Math.max(Math.abs(rawMax), Math.abs(rawMin)) * 0.35, 1);
    const yMin = rawMin - span * 0.14;
    const yMax = rawMax + span * 0.14;
    const plotLeft = config.kind === 'bull-call-spread' && config.hedge ? 96 : plot.left;
    const plotWidth = width - plotLeft - plot.right;
    const plotHeight = height - plot.top - plot.bottom;
    const x = (value: number) => plotLeft + ((value - xMin) / (xMax - xMin)) * plotWidth;
    const y = (value: number) => plot.top + ((yMax - value) / (yMax - yMin)) * plotHeight;
    const path = points
      .map((point, index) => `${index === 0 ? 'M' : 'L'} ${x(point.price).toFixed(2)} ${y(point.payoff).toFixed(2)}`)
      .join(' ');
    const areaPath = `${path} L ${x(xMax)} ${y(0)} L ${x(xMin)} ${y(0)} Z`;
    return { points, xMin, xMax, yMin, yMax, x, y, path, areaPath, plotLeft, plotWidth, plotHeight };
  }, [config, width, height, plot]);

  const hovered = hoverPrice !== null
    ? (() => {
        const payoff = strategyPayoffAt(config, hoverPrice);
        return { price: hoverPrice, payoff, x: chart.x(hoverPrice), y: chart.y(payoff) };
      })()
    : null;

  const metrics = strategyMetrics(config);
  const singleOption = config.kind === 'single-option';
  const hedge = config.kind === 'bull-call-spread' ? config.hedge : undefined;
  const showDecimalPrice = config.kind === 'covered-call' || (config.kind === 'bull-call-spread' && !hedge);
  const spotLabel = config.kind === 'covered-call' ? 'قیمت مبنا' : 'قیمت فعلی';
  const zeroY = chart.y(0);
  const xTicks = Array.from({ length: 5 }, (_, index) => chart.xMin + ((chart.xMax - chart.xMin) * index) / 4);
  const yTicks = Array.from({ length: 5 }, (_, index) => chart.yMax - ((chart.yMax - chart.yMin) * index) / 4);
  const strikeMarkers = config.kind === 'bull-call-spread'
    ? [
        { value: config.longStrike, label: 'اعمال خرید' },
        { value: config.shortStrike, label: 'اعمال فروش' },
      ]
    : [{ value: config.strike, label: 'قیمت اعمال' }];
  const hoverReturnPercent = hovered && config.capitalRequired > 0
    ? (hovered.payoff / config.capitalRequired) * 100
    : Number.NaN;
  const hoverYtm = effectiveYtm(hoverReturnPercent, config.daysToMaturity);
  const breakEvenPrice = config.kind === 'conversion' ? null : config.breakEven;
  const maxReturnPrice = config.kind === 'covered-call' ? config.strike
    : config.kind === 'bull-call-spread' ? config.shortStrike : null;

  return (
    <DashboardInspectorItem kind="chart"><Frame
      {...(!embedded ? { open: true } : {})}
      data-embedded={embedded || undefined}
      className="payoff-modal-backdrop"
      aria-label={embedded ? config.title : undefined}
      aria-labelledby={embedded ? undefined : `payoff-title-${chartId}`}
    >
      <section className="payoff-modal">
        {!embedded && <header className="payoff-modal-head">
          <div>
            <div className="payoff-eyebrow"><CircleDollarSign className="size-4" /> نمودار سود و زیان در سررسید</div>
            <h3 id={`payoff-title-${chartId}`}>{config.title}</h3>
            <p>{config.subtitle}</p>
          </div>
          <button type="button" className="payoff-close" onClick={onClose} aria-label="بستن نمودار" ref={closeRef}>
            <X className="size-5" />
          </button>
        </header>}

        {controls}
        {unavailable ? (
          <output className="block px-4 pb-4 text-sm text-muted-foreground">{unavailable}</output>
        ) : (
        <>
        <div className="payoff-metrics">
          {metrics.map((metric) => (
            <div key={metric.label} className={`payoff-metric payoff-metric-${metric.tone}`}>
              <span>{metric.label}</span>
              <strong dir="ltr">{metric.value === null ? 'ندارد' : faNumber.format(Math.round(metric.value))}</strong>
            </div>
          ))}
          <div className="payoff-metric payoff-metric-spot">
            <span>{spotLabel} دارایی</span>
            <strong dir="ltr">{config.spotPrice > 0 ? faNumber.format(Math.round(config.spotPrice)) : '—'}</strong>
          </div>
        </div>

        {config.kind === 'protective-put' && <p className="px-4 pb-3 text-xs leading-6 text-muted-foreground">
          مبنای این نمودار قیمت اعمال پوت است؛ سربه‌سر = قیمت اعمال + هزینهٔ بیمه با کارمزد خرید. هزینهٔ اعمال و مالیات در کف زیان لحاظ شده‌اند.
        </p>}
        <div className="payoff-chart-shell" dir="ltr">
          <svg viewBox={`0 0 ${width} ${height}`} aria-label={`نمودار سود و زیان ${config.title}`}>
            <defs>
              <linearGradient id={`profit-fill-${chartId}`} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0" stopColor="#10b981" stopOpacity="0.3" />
                <stop offset="1" stopColor="#10b981" stopOpacity="0.03" />
              </linearGradient>
              <linearGradient id={`loss-fill-${chartId}`} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0" stopColor="#fb7185" stopOpacity="0.03" />
                <stop offset="1" stopColor="#fb7185" stopOpacity="0.26" />
              </linearGradient>
              <clipPath id={`profit-clip-${chartId}`}><rect x={chart.plotLeft} y={plot.top} width={chart.plotWidth} height={Math.max(0, zeroY - plot.top)} /></clipPath>
              <clipPath id={`loss-clip-${chartId}`}><rect x={chart.plotLeft} y={zeroY} width={chart.plotWidth} height={Math.max(0, height - plot.bottom - zeroY)} /></clipPath>
            </defs>

            {yTicks.map((tick) => (
              <g key={tick}>
                <line x1={chart.plotLeft} x2={width - plot.right} y1={chart.y(tick)} y2={chart.y(tick)} className="payoff-grid-line" />
                <text x={chart.plotLeft - 10} y={chart.y(tick) + 4} className="payoff-axis-label" textAnchor="end">{faNumber.format(Math.round(tick))}</text>
              </g>
            ))}
            {xTicks.map((tick) => (
              <g key={tick}>
                <line x1={chart.x(tick)} x2={chart.x(tick)} y1={plot.top} y2={height - plot.bottom} className="payoff-grid-line payoff-grid-line-x" />
                <text x={chart.x(tick)} y={height - plot.bottom + 23} className="payoff-axis-label" textAnchor="middle">{faNumber.format(Math.round(tick))}</text>
              </g>
            ))}

            <line x1={chart.plotLeft} x2={width - plot.right} y1={zeroY} y2={zeroY} className="payoff-zero-line" />
            <path d={chart.areaPath} fill={`url(#profit-fill-${chartId})`} clipPath={`url(#profit-clip-${chartId})`} />
            <path d={chart.areaPath} fill={`url(#loss-fill-${chartId})`} clipPath={`url(#loss-clip-${chartId})`} />
            <path d={chart.path} className="payoff-line payoff-line-profit" clipPath={`url(#profit-clip-${chartId})`} />
            <path d={chart.path} className="payoff-line payoff-line-loss" clipPath={`url(#loss-clip-${chartId})`} />

            {strikeMarkers.map((marker, index) => (
              <g key={`${marker.label}-${marker.value}`}>
                <line x1={chart.x(marker.value)} x2={chart.x(marker.value)} y1={plot.top} y2={height - plot.bottom} className={`payoff-marker payoff-marker-${index}`} />
                <text x={chart.x(marker.value)} y={plot.top + 13 + index * 16} className="payoff-marker-label" textAnchor="middle">{marker.label}</text>
              </g>
            ))}
            {config.spotPrice > 0 && (
              <g>
                <line x1={chart.x(config.spotPrice)} x2={chart.x(config.spotPrice)} y1={plot.top} y2={height - plot.bottom} className="payoff-spot-line" />
                <text x={chart.x(config.spotPrice)} y={height - plot.bottom - 8} className="payoff-spot-label" textAnchor="middle">{spotLabel}</text>
              </g>
            )}

            {hovered && (
              <g>
                <line x1={chart.x(hovered.price)} x2={chart.x(hovered.price)} y1={plot.top} y2={height - plot.bottom} className="payoff-hover-line" />
                <circle cx={chart.x(hovered.price)} cy={chart.y(hovered.payoff)} r="6" className={hovered.payoff >= 0 ? 'payoff-dot-profit' : 'payoff-dot-loss'} />
              </g>
            )}
            {/* oxlint-disable jsx-a11y/prefer-tag-over-role -- This slider is the SVG plot itself, not a separate input bar. */}
            <rect
              x={chart.plotLeft}
              y={plot.top}
              width={chart.plotWidth}
              height={chart.plotHeight}
              fill="transparent"
              className="payoff-hit-area"
              role="slider" tabIndex={0} aria-label="بررسی قیمت روی نمودار"
              aria-valuemin={chart.xMin} aria-valuemax={chart.xMax}
              aria-valuenow={Math.max(chart.xMin, Math.min(chart.xMax, hoverPrice ?? config.spotPrice))}
              onKeyDown={(event) => {
                const current = hoverPrice ?? config.spotPrice;
                const step = (chart.xMax - chart.xMin) / 100;
                if (event.key === 'Home') setHoverPrice(chart.xMin);
                else if (event.key === 'End') setHoverPrice(chart.xMax);
                else if (['ArrowLeft', 'ArrowDown', 'ArrowRight', 'ArrowUp'].includes(event.key)) {
                  setHoverPrice(Math.max(chart.xMin, Math.min(chart.xMax, current + (['ArrowRight', 'ArrowUp'].includes(event.key) ? step : -step))));
                } else return;
                event.preventDefault();
              }}
              onPointerMove={(event) => {
                const rect = event.currentTarget.getBoundingClientRect();
                const ratio = Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width));
                const pointerPrice = chart.xMin + (chart.xMax - chart.xMin) * ratio;
                const price = showDecimalPrice
                  ? Math.round(pointerPrice * 100) / 100
                  : pointerPrice;
                setHoverPrice(price);
              }}
              onPointerLeave={() => setHoverPrice(null)}
            />
            {/* oxlint-enable jsx-a11y/prefer-tag-over-role */}
          </svg>

          {hovered && (
            <div
              className="payoff-tooltip payoff-tooltip-below-chart"
            >
              <div className="payoff-tooltip-row">
                <span>قیمت دارایی پایه:</span>
                <strong>{showDecimalPrice ? faDecimal.format(hovered.price) : faNumber.format(Math.round(hovered.price))}</strong>
              </div>
              <div className="payoff-tooltip-row">
                <span>فاصله از {spotLabel}:</span>
                <strong dir="ltr">{formatSignedPercent(percentDistance(hovered.price, config.spotPrice))}</strong>
              </div>
              <div className={`payoff-tooltip-row ${hovered.payoff >= 0 ? 'text-emerald-700' : 'text-rose-700'}`}>
                <span>{hovered.payoff >= 0 ? 'سود' : 'زیان'}{singleOption ? ' هر واحد (ریال)' : hedge ? '' : ' (ریال)'}</span>
                <strong dir="ltr">{formatMoney(hovered.payoff)}</strong>
              </div>
              {config.kind === 'covered-call' && (
                <div className="payoff-tooltip-row">
                  <span>کارمزد اعمال و مالیات انتقال</span>
                  <strong dir="ltr">{faDecimal.format(coveredCallExerciseCost(config, hovered.price))} ریال</strong>
                </div>
              )}
              {(!singleOption || config.side === 'buy') && <>
              <div className={`payoff-tooltip-row ${hoverReturnPercent >= 0 ? 'text-emerald-700' : 'text-rose-700'}`}>
                <span>{config.kind === 'conversion' ? 'بازده سرمایه درگیر:' : config.kind === 'protective-put' ? 'بازده بر مبنای اعمال و بیمه:' : 'بازده درصدی:'}</span>
                <strong dir="ltr">{formatSignedPercent(hoverReturnPercent)}</strong>
              </div>
              <div className="payoff-tooltip-row">
                <span>{config.kind === 'conversion' ? 'YTM سرمایه درگیر:' : 'YTM مؤثر سالانه:'}</span>
                <strong dir="ltr">{formatYtm(hoverYtm)}</strong>
              </div>
              </>}
              {!hedge && (
                <>
                  <div className="payoff-tooltip-divider" />
                  <div className="payoff-tooltip-row">
                    <span>فاصله تا نقطه سر‌به‌سر:</span>
                    <strong dir="ltr">
                      {breakEvenPrice === null ? 'ندارد' : formatSignedPercent(percentDistance(breakEvenPrice, hovered.price))}
                    </strong>
                  </div>
                  {!singleOption && config.kind !== 'protective-put' && <div className="payoff-tooltip-row">
                    <span>فاصله تا حداکثر بازده:</span>
                    <strong dir="ltr">

                      {maxReturnPrice === null ? '0.00٪' : formatSignedPercent(percentDistance(maxReturnPrice, hovered.price))}
                    </strong>
                  </div>}
                  {config.kind === 'protective-put' && <div className="payoff-tooltip-row">
                    <span>فاصله تا حداکثر زیان:</span>
                    <strong dir="ltr">{formatSignedPercent(protectivePutMaxLossDistance(config.strike, hovered.price))}</strong>
                  </div>}
                </>
              )}
              {hedge && (
                <div className="payoff-tooltip-row">
                  <span>هزینه فرصت</span>
                  <strong dir="ltr">
                    {faNumber.format(fixedIncomeOpportunityCost(hedge.fixedIncomeBenchmarkProfit, hovered.payoff))}
                  </strong>
                </div>
              )}
            </div>
          )}
        </div>

        <footer className="payoff-chart-legend">
          <span><i className="legend-profit" /> ناحیه سود</span>
          <span><i className="legend-loss" /> ناحیه زیان</span>
          {config.spotPrice > 0 && <span><i className="legend-spot" /> {spotLabel} دارایی</span>}
        </footer>
        </>
        )}
      </section>
    </Frame></DashboardInspectorItem>
  );
}
