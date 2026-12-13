'use client';

import { useEffect, useRef, useState } from 'react';
import type { HTMLAttributes } from 'react';

export function useColumnLayout(key: string, columnIds: string[]) {
  const [savedOrder, setSavedOrder] = useState<string[]>([]);
  const dragging = useRef<string | null>(null);
  useEffect(() => {
    try {
      const value: unknown = JSON.parse(localStorage.getItem(key) || '[]');
      if (Array.isArray(value) && value.every((id) => typeof id === 'string')) {
        // oxlint-disable-next-line react/react-compiler
        setSavedOrder(value);
      }
    } catch { /* Storage is optional. */ }
  }, [key]);
  const order = [...new Set([...savedOrder.filter((id) => columnIds.includes(id)), ...columnIds])];
  function move(source: string, target: string) {
    if (source === target || !order.includes(source) || !order.includes(target)) return;
    const next = order.filter((id) => id !== source);
    next.splice(order.indexOf(target), 0, source);
    setSavedOrder(next);
    try { localStorage.setItem(key, JSON.stringify(next)); } catch { /* Storage is optional. */ }
  }
  function sort<T extends { column: { id: string } }>(items: T[]): T[] {
    return [...items].sort((a, b) => order.indexOf(a.column.id) - order.indexOf(b.column.id));
  }
  function headerProps(id: string): HTMLAttributes<HTMLTableCellElement> {
    return {
      draggable: true,
      tabIndex: 0,
      onDragStart: (event) => {
        dragging.current = id;
        event.dataTransfer.setData('text/plain', id);
        event.dataTransfer.effectAllowed = 'move';
        event.currentTarget.classList.add('column-dragging');
      },
      onDragEnd: (event) => {
        dragging.current = null;
        event.currentTarget.classList.remove('column-dragging');
      },
      onDragOver: (event) => {
        if (dragging.current) { event.preventDefault(); event.dataTransfer.dropEffect = 'move'; }
      },
      onDrop: (event) => {
        event.preventDefault();
        if (dragging.current) move(dragging.current, id);
        dragging.current = null;
      },
      onKeyDown: (event) => {
        if (!event.altKey || !['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
        event.preventDefault();
        const rtl = getComputedStyle(event.currentTarget).direction === 'rtl';
        const delta = (event.key === 'ArrowRight' ? 1 : -1) * (rtl ? -1 : 1);
        const target = order[order.indexOf(id) + delta];
        if (target) move(id, target);
      },
    };
  }
  function reset() {
    setSavedOrder([]);
    try { localStorage.removeItem(key); } catch { /* Storage is optional. */ }
  }
  return { sort, headerProps, reset };
}
