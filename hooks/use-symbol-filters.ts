'use client';

import { useCallback, useState, type Dispatch, type SetStateAction } from 'react';
import type { ColumnFiltersState } from '@tanstack/react-table';

// Setters retain their symbol, so a delayed filter edit cannot modify the next
// symbol after navigation. Each hook instance also isolates its table's filters.
export function useSymbolFilterState<T>(symbol: string, initialValue: T): [T, Dispatch<SetStateAction<T>>] {
  const [empty] = useState(() => initialValue);
  const [bySymbol, setBySymbol] = useState(() => new Map<string, T>());
  const value = bySymbol.get(symbol) ?? empty;
  const update = useCallback<Dispatch<SetStateAction<T>>>((change) => {
    setBySymbol(current => {
      const previous = current.get(symbol) ?? empty;
      const next = typeof change === 'function' ? (change as (value: T) => T)(previous) : change;
      return new Map(current).set(symbol, next);
    });
  }, [symbol, empty]);
  return [value, update];
}

export function useSymbolColumnFilters(symbol: string) {
  const [columnFilters, onColumnFiltersChange] = useSymbolFilterState<ColumnFiltersState>(symbol, []);
  return { state: { columnFilters }, onColumnFiltersChange };
}
