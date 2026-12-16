'use client';

import { createContext, useContext, useEffect, useSyncExternalStore, type ReactNode } from 'react';

type Appearance = 'terminal' | 'classic';
const storageKey = 'option-finder:appearance:v1';
const changeEvent = 'option-finder:appearance-change';
let sessionAppearance: Appearance = 'terminal';
const AppearanceContext = createContext<{ appearance: Appearance; change: (value: Appearance) => void } | null>(null);

export function useTerminalAppearance() {
  return useContext(AppearanceContext)?.appearance !== 'classic';
}

function readAppearance(): Appearance {
  try {
    const saved = localStorage.getItem(storageKey);
    if (saved === 'classic' || saved === 'terminal') return saved;
  } catch { /* Storage is optional. */ }
  return sessionAppearance;
}

function subscribe(onChange: () => void) {
  const sync = (event: StorageEvent) => { if (!event.key || event.key === storageKey) onChange(); };
  window.addEventListener('storage', sync);
  window.addEventListener(changeEvent, onChange);
  return () => { window.removeEventListener('storage', sync); window.removeEventListener(changeEvent, onChange); };
}

export function DashboardAppearanceProvider({ children }: { children: ReactNode }) {
  const appearance = useSyncExternalStore(subscribe, readAppearance, () => 'terminal' as Appearance);
  useEffect(() => { document.documentElement.dataset.dashboardTheme = appearance; }, [appearance]);
  function change(value: Appearance) {
    sessionAppearance = value;
    try { localStorage.setItem(storageKey, value); } catch { /* Storage is optional. */ }
    window.dispatchEvent(new Event(changeEvent));
  }
  return <AppearanceContext.Provider value={{ appearance, change }}>{children}</AppearanceContext.Provider>;
}

export function DashboardAppearanceControl() {
  const state = useContext(AppearanceContext);
  if (!state) return null;
  return <label className="dashboard-appearance">
    <span>ظاهر داشبورد</span>
    <select aria-label="ظاهر داشبورد" value={state.appearance} onChange={(event) => state.change(event.target.value === 'classic' ? 'classic' : 'terminal')}>
      <option value="terminal">ترمینال معاملاتی</option>
      <option value="classic">کلاسیک (ظاهر قبلی)</option>
    </select>
  </label>;
}
