'use client';

import { createContext, useContext, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useTerminalAppearance } from '@/components/dashboard-appearance';

const InspectorContext = createContext<{ target: HTMLElement | null; setTarget: (target: HTMLElement | null) => void } | null>(null);

export function revealDashboardInspector() {
  requestAnimationFrame(() => {
    const panel = document.querySelector<HTMLElement>('.dashboard-inspector');
    panel?.scrollTo({ top: 0, behavior: 'smooth' });
    if (window.innerWidth < 1600) panel?.scrollIntoView({ block: 'start', behavior: 'smooth' });
  });
}

export function DashboardInspectorProvider({ children }: { children: ReactNode }) {
  const [target, setTarget] = useState<HTMLElement | null>(null);
  return <InspectorContext.Provider value={{ target, setTarget }}>{children}</InspectorContext.Provider>;
}

export function useEmbeddedInspector() {
  const inspector = useContext(InspectorContext);
  return useTerminalAppearance() && Boolean(inspector?.target);
}

export function DashboardInspector() {
  const inspector = useContext(InspectorContext);
  return <aside className="dashboard-inspector" ref={inspector?.setTarget} aria-label="جزئیات ردیف انتخاب‌شده">
    <div className="dashboard-inspector-empty"><strong>جزئیات معامله</strong><p>یک ردیف از جدول را انتخاب کن تا کارت‌های سفارش و نمودار تعاملی آن نمایش داده شوند.</p></div>
    <div data-inspector-slot="orders" />
    <div data-inspector-slot="chart" />
  </aside>;
}

export function DashboardInspectorItem({ children, kind }: { children: ReactNode; kind: 'orders' | 'chart' }) {
  const inspector = useContext(InspectorContext);
  const terminal = useTerminalAppearance();
  if (!terminal || !inspector) return <>{children}</>;
  if (!inspector?.target) return null;
  const slot = inspector.target.querySelector(`[data-inspector-slot="${kind}"]`) ?? inspector.target;
  return createPortal(<div className="dashboard-inspector-item" data-kind={kind}>{children}</div>, slot);
}
