'use client';

import { createContext, useContext, type ReactNode } from 'react';
import { DashboardInspector } from '@/components/dashboard-inspector';

export const DashboardControlsContext = createContext<ReactNode>(null);

export function DashboardWorkspace({ children }: { children: ReactNode }) {
  return <div className="dashboard-workspace">{children}<DashboardInspector /></div>;
}

export function DashboardInputs({ children, title = 'ورودی‌ها و فیلترها' }: { children: ReactNode; title?: string }) {
  const controls = useContext(DashboardControlsContext);
  return <section className="dashboard-section dashboard-inputs" aria-label={title}>
    <h3 className="dashboard-section-title">{title}</h3>
    {controls && <div className="dashboard-display-options">{controls}</div>}
    {children}
  </section>;
}

export function DashboardSummary({ children, quote, layout = 'default' }: { children: ReactNode; quote?: ReactNode; layout?: 'default' | 'metrics' }) {
  return <section className="dashboard-section dashboard-summary" data-layout={layout} aria-label="خلاصه وضعیت">
    <h3 className="dashboard-section-title">خلاصه وضعیت</h3>
    {layout === 'metrics' ? <div className="dashboard-summary-content">
      {quote}
      <div className="dashboard-summary-stats">{children}</div>
    </div> : <div className="dashboard-summary-grid">{children}</div>}
  </section>;
}

export function DashboardMarketQuote({ label, value, details }: { label: string; value: ReactNode; details?: ReactNode }) {
  return <div className="dashboard-quote">
    <div className="min-w-0">
      <p className="dashboard-quote-label">{label}</p>
      {details && <p className="dashboard-quote-details">{details}</p>}
    </div>
    <strong className="dashboard-quote-value"><bdi>{value}</bdi></strong>
  </div>;
}

export function DashboardResultsHeading({ title = 'نتایج بررسی' }: { title?: string }) {
  return <h3 className="dashboard-results-heading">{title}</h3>;
}
