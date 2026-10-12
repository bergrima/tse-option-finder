'use client';

import { useEffect, useId, useMemo, useState } from 'react';
import { CircleDollarSign, TrendingDown, TrendingUp, X } from 'lucide-react';

export type StrategyChartConfig =
  | {
      kind: 'covered-call';
      title: string;
      subtitle: string;
      spotPrice: number;
      breakEven: number;
      strike: number;
    }
  | {
      kind: 'bull-call-spread';
      title: string;
      subtitle: string;
      spotPrice: number;
      breakEven: number;
      longStrike: number;
      shortStrike: number;
    }
  | {
      kind: 'conversion';
      title: string;
      subtitle: string;
      spotPrice: number;
      strike: number;
      profit: number;
    };

const faNumber = new Intl.NumberFormat('fa-IR', { maximumFractionDigits: 0 });

const WIDTH = 760;
const HEIGHT = 360;
const PLOT = { left: 62, right: 24, top: 28, bottom: 52 };

function formatMoney(value: number) {
  if (!Number.isFinite(value)) return '—';
  return `${value > 0 ? '+' : ''}${faNumber.format(Math.round(value))}`;
}

function payoffAt(config: StrategyChartConfig, price: number) {
  if (config.kind === 'covered-call') {
    return Math.min(price, config.strike) - config.breakEven;
  }
  if (config.kind === 'bull-call-spread') {
    const netDebit = config.breakEven - config.longStrike;
    return (
      Math.max(price - config.longStrike, 0) -
      Math.max(price - config.shortStrike, 0) -
      netDebit
    );
  }
  return config.profit;
}

function strategyMetrics(config: StrategyChartConfig) {
  if (config.kind === 'covered-call') {
    return [
      { label: 'نقطه سر‌به‌سر', value: config.breakEven, tone: 'neutral' },
      { label: 'حداکثر سود', value: config.strike - config.breakEven, tone: 'profit' },
      { label: 'حداکثر زیان', value: config.breakEven, tone: 'loss' },
    ] as const;
  }
  if (config.kind === 'bull-call-spread') {
    const maxLoss = config.breakEven - config.longStrike;
    const maxProfit = config.shortStrike - config.longStrike - maxLoss;
    return [
      { label: 'نقطه سر‌به‌سر', value: config.breakEven, tone: 'neutral' },
      { label: 'حداکثر سود', value: maxProfit, tone: 'profit' },
      { label: 'حداکثر زیان', value: maxLoss, tone: 'loss' },
    ] as const;
  }
  return [
    { label: 'قیمت اعمال مشترک', value: config.strike, tone: 'neutral' },
    { label: config.profit >= 0 ? 'سود قطعی سررسید' : 'زیان قطعی سررسید', value: Math.abs(config.profit), tone: config.profit >= 0 ? 'profit' : 'loss' },
  ] as const;
}

export function StrategyPayoffChart({
  config,
  onClose,
}: {
  config: StrategyChartConfig;
  onClose: () => void;
}) {
  const [hoverIndex, setHoverIndex] = useState<number | null>(null);
  const chartId = useId().replaceAll(':', '');

  useEffect(() => {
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
  }, [onClose]);

  const chart = useMemo(() => {
    const referencePrices = [config.spotPrice];
    if (config.kind === 'covered-call') {
      referencePrices.push(config.breakEven, config.strike);
    } else if (config.kind === 'bull-call-spread') {
      referencePrices.push(config.breakEven, config.longStrike, config.shortStrike);
    } else {
      referencePrices.push(config.strike);
    }
    const validPrices = referencePrices.filter((value) => Number.isFinite(value) && value > 0);
    const smallest = Math.min(...validPrices);
    const largest = Math.max(...validPrices);
    const xMin = Math.max(0, smallest * 0.55);
    const xMax = Math.max(xMin + 1, largest * 1.45);
    const points = Array.from({ length: 121 }, (_, index) => {
      const price = xMin + ((xMax - xMin) * index) / 120;
      return { price, payoff: payoffAt(config, price) };
    });
    const rawPayoffs = points.map((point) => point.payoff);
    const rawMin = Math.min(0, ...rawPayoffs);
    const rawMax = Math.max(0, ...rawPayoffs);
    const span = Math.max(rawMax - rawMin, Math.max(Math.abs(rawMax), Math.abs(rawMin)) * 0.35, 1);
    const yMin = rawMin - span * 0.14;
    const yMax = rawMax + span * 0.14;
    const plotWidth = WIDTH - PLOT.left - PLOT.right;
    const plotHeight = HEIGHT - PLOT.top - PLOT.bottom;
    const x = (value: number) => PLOT.left + ((value - xMin) / (xMax - xMin)) * plotWidth;
    const y = (value: number) => PLOT.top + ((yMax - value) / (yMax - yMin)) * plotHeight;
    const path = points
      .map((point, index) => `${index === 0 ? 'M' : 'L'} ${x(point.price).toFixed(2)} ${y(point.payoff).toFixed(2)}`)
      .join(' ');
    const areaPath = `${path} L ${x(xMax)} ${y(0)} L ${x(xMin)} ${y(0)} Z`;
    return { points, xMin, xMax, yMin, yMax, x, y, path, areaPath, plotWidth, plotHeight };
  }, [config]);

  const metrics = strategyMetrics(config);
  const hovered = hoverIndex === null ? null : chart.points[hoverIndex];
  const zeroY = chart.y(0);
  const xTicks = Array.from({ length: 5 }, (_, index) => chart.xMin + ((chart.xMax - chart.xMin) * index) / 4);
  const yTicks = Array.from({ length: 5 }, (_, index) => chart.yMax - ((chart.yMax - chart.yMin) * index) / 4);
  const strikeMarkers = config.kind === 'bull-call-spread'
    ? [
        { value: config.longStrike, label: 'اعمال خرید' },
        { value: config.shortStrike, label: 'اعمال فروش' },
      ]
    : [{ value: config.strike, label: 'قیمت اعمال' }];

  return (
    <dialog
      open
      className="payoff-modal-backdrop"
      aria-labelledby={`payoff-title-${chartId}`}
    >
      <section className="payoff-modal">
        <header className="payoff-modal-head">
          <div>
            <div className="payoff-eyebrow"><CircleDollarSign className="size-4" /> نمودار سود و زیان در سررسید</div>
            <h3 id={`payoff-title-${chartId}`}>{config.title}</h3>
            <p>{config.subtitle}</p>
          </div>
          <button type="button" className="payoff-close" onClick={onClose} aria-label="بستن نمودار" autoFocus>
            <X className="size-5" />
          </button>
        </header>

        <div className="payoff-metrics">
          {metrics.map((metric) => (
            <div key={metric.label} className={`payoff-metric payoff-metric-${metric.tone}`}>
              <span>{metric.label}</span>
              <strong dir="ltr">{faNumber.format(Math.round(metric.value))}</strong>
            </div>
          ))}
          <div className="payoff-metric payoff-metric-spot">
            <span>قیمت فعلی دارایی</span>
            <strong dir="ltr">{faNumber.format(Math.round(config.spotPrice))}</strong>
          </div>
        </div>

        <div className="payoff-chart-shell" dir="ltr">
          <svg viewBox={`0 0 ${WIDTH} ${HEIGHT}`} aria-label={`نمودار سود و زیان ${config.title}`}>
            <defs>
              <linearGradient id={`profit-fill-${chartId}`} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0" stopColor="#10b981" stopOpacity="0.3" />
                <stop offset="1" stopColor="#10b981" stopOpacity="0.03" />
              </linearGradient>
              <linearGradient id={`loss-fill-${chartId}`} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0" stopColor="#fb7185" stopOpacity="0.03" />
                <stop offset="1" stopColor="#fb7185" stopOpacity="0.26" />
              </linearGradient>
              <clipPath id={`profit-clip-${chartId}`}><rect x={PLOT.left} y={PLOT.top} width={chart.plotWidth} height={Math.max(0, zeroY - PLOT.top)} /></clipPath>
              <clipPath id={`loss-clip-${chartId}`}><rect x={PLOT.left} y={zeroY} width={chart.plotWidth} height={Math.max(0, HEIGHT - PLOT.bottom - zeroY)} /></clipPath>
            </defs>

            {yTicks.map((tick) => (
              <g key={tick}>
                <line x1={PLOT.left} x2={WIDTH - PLOT.right} y1={chart.y(tick)} y2={chart.y(tick)} className="payoff-grid-line" />
                <text x={PLOT.left - 10} y={chart.y(tick) + 4} className="payoff-axis-label" textAnchor="end">{faNumber.format(Math.round(tick))}</text>
              </g>
            ))}
            {xTicks.map((tick) => (
              <g key={tick}>
                <line x1={chart.x(tick)} x2={chart.x(tick)} y1={PLOT.top} y2={HEIGHT - PLOT.bottom} className="payoff-grid-line payoff-grid-line-x" />
                <text x={chart.x(tick)} y={HEIGHT - PLOT.bottom + 23} className="payoff-axis-label" textAnchor="middle">{faNumber.format(Math.round(tick))}</text>
              </g>
            ))}

            <line x1={PLOT.left} x2={WIDTH - PLOT.right} y1={zeroY} y2={zeroY} className="payoff-zero-line" />
            <path d={chart.areaPath} fill={`url(#profit-fill-${chartId})`} clipPath={`url(#profit-clip-${chartId})`} />
            <path d={chart.areaPath} fill={`url(#loss-fill-${chartId})`} clipPath={`url(#loss-clip-${chartId})`} />
            <path d={chart.path} className="payoff-line payoff-line-profit" clipPath={`url(#profit-clip-${chartId})`} />
            <path d={chart.path} className="payoff-line payoff-line-loss" clipPath={`url(#loss-clip-${chartId})`} />

            {strikeMarkers.map((marker, index) => (
              <g key={`${marker.label}-${marker.value}`}>
                <line x1={chart.x(marker.value)} x2={chart.x(marker.value)} y1={PLOT.top} y2={HEIGHT - PLOT.bottom} className={`payoff-marker payoff-marker-${index}`} />
                <text x={chart.x(marker.value)} y={PLOT.top + 13 + index * 16} className="payoff-marker-label" textAnchor="middle">{marker.label}</text>
              </g>
            ))}
            <line x1={chart.x(config.spotPrice)} x2={chart.x(config.spotPrice)} y1={PLOT.top} y2={HEIGHT - PLOT.bottom} className="payoff-spot-line" />
            <text x={chart.x(config.spotPrice)} y={HEIGHT - PLOT.bottom - 8} className="payoff-spot-label" textAnchor="middle">قیمت فعلی</text>

            {hovered && (
              <g>
                <line x1={chart.x(hovered.price)} x2={chart.x(hovered.price)} y1={PLOT.top} y2={HEIGHT - PLOT.bottom} className="payoff-hover-line" />
                <circle cx={chart.x(hovered.price)} cy={chart.y(hovered.payoff)} r="6" className={hovered.payoff >= 0 ? 'payoff-dot-profit' : 'payoff-dot-loss'} />
              </g>
            )}
            <rect
              x={PLOT.left}
              y={PLOT.top}
              width={chart.plotWidth}
              height={chart.plotHeight}
              fill="transparent"
              className="payoff-hit-area"
              onPointerMove={(event) => {
                const rect = event.currentTarget.getBoundingClientRect();
                const ratio = Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width));
                setHoverIndex(Math.round(ratio * (chart.points.length - 1)));
              }}
              onPointerLeave={() => setHoverIndex(null)}
            />
          </svg>

          {hovered && (
            <div className="payoff-tooltip" style={{ left: `${((chart.x(hovered.price) - PLOT.left) / chart.plotWidth) * 100}%` }}>
              <span>قیمت دارایی: <strong>{faNumber.format(Math.round(hovered.price))}</strong></span>
              <span className={hovered.payoff >= 0 ? 'text-emerald-700' : 'text-rose-700'}>
                {hovered.payoff >= 0 ? <TrendingUp className="size-3.5" /> : <TrendingDown className="size-3.5" />}
                {hovered.payoff >= 0 ? 'سود' : 'زیان'}: <strong dir="ltr">{formatMoney(hovered.payoff)}</strong>
              </span>
            </div>
          )}
        </div>

        <footer className="payoff-chart-legend">
          <span><i className="legend-profit" /> ناحیه سود</span>
          <span><i className="legend-loss" /> ناحیه زیان</span>
          <span><i className="legend-spot" /> قیمت فعلی دارایی</span>
          <small>مبالغ به ازای هر سهم و بر اساس نگهداری تا سررسید هستند.</small>
        </footer>
      </section>
    </dialog>
  );
}
