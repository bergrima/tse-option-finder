'use client';

import { useCallback, useEffect, useState } from 'react';
import { readMarkedIds, toggleStoredMark } from '@/lib/persisted-marks';

const MARKS_CHANGED_EVENT = 'option-finder:marks-changed';

export function usePersistedMarks(storageKey: string) {
  const [markedIds, setMarkedIds] = useState<Set<string>>(() => new Set());
  useEffect(() => {
    const refresh = () => {
      let ids: string[] = [];
      try { ids = readMarkedIds(window.localStorage, storageKey); } catch { /* Storage access can be blocked. */ }
      setMarkedIds(new Set(ids));
    };
    refresh();
    window.addEventListener(MARKS_CHANGED_EVENT, refresh);
    return () => window.removeEventListener(MARKS_CHANGED_EVENT, refresh);
  }, [storageKey]);
  const toggleMarked = useCallback((id: string) => {
    try {
      toggleStoredMark(window.localStorage, storageKey, id);
      window.dispatchEvent(new Event(MARKS_CHANGED_EVENT));
    } catch { /* Browser storage is optional. */ }
  }, [storageKey]);
  return { markedIds, toggleMarked };
}
