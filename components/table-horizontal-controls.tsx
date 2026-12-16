'use client';

import type { RefObject } from 'react';
import { ArrowLeft, ArrowRight } from 'lucide-react';

type Target = { targetId: string; targetRef?: never } | { targetId?: never; targetRef: RefObject<HTMLElement | null> };

export function TableHorizontalControls({ targetId, targetRef, step, compact = false, className = '' }: Target & {
  step?: number;
  compact?: boolean;
  className?: string;
}) {
  function move(direction: 'left' | 'right') {
    const target = targetRef?.current ?? (targetId ? document.getElementById(targetId) : null);
    if (!target) return;
    const amount = step ?? Math.max(360, target.clientWidth * 0.72);
    target.scrollBy({ left: direction === 'left' ? -amount : amount, behavior: 'smooth' });
  }
  return <div className={`table-pan-controls ${className}`} aria-label="حرکت افقی جدول">
    {!compact && <span>حرکت جدول</span>}
    <button type="button" onClick={() => move('right')} aria-label="حرکت جدول به راست" title="حرکت به راست"><ArrowRight size={compact ? 15 : 16} /></button>
    <button type="button" onClick={() => move('left')} aria-label="حرکت جدول به چپ" title="حرکت به چپ"><ArrowLeft size={compact ? 15 : 16} /></button>
  </div>;
}
