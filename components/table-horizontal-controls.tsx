'use client';

import { useEffect, useRef, useState, type RefObject } from 'react';
import { ArrowLeft, ArrowRight } from 'lucide-react';

type Target = { targetId: string; targetRef?: never } | { targetId?: never; targetRef: RefObject<HTMLElement | null> };

export function TableHorizontalControls({ targetId, targetRef, step, compact = false, className = '' }: Target & {
  step?: number;
  compact?: boolean;
  className?: string;
}) {
  const controlsRef = useRef<HTMLDivElement>(null);
  const [overflowing, setOverflowing] = useState(false);
  useEffect(() => {
    const root = controlsRef.current?.parentElement;
    if (!root) return;
    let observed: HTMLElement | null = null;
    const resize = new ResizeObserver(measure);
    resize.observe(root);
    function measure() {
      const target = targetRef?.current ?? (targetId ? document.getElementById(targetId) : null);
      if (target !== observed) {
        if (observed) resize.unobserve(observed);
        if (observed?.firstElementChild) resize.unobserve(observed.firstElementChild);
        observed = target;
        if (target) {
          resize.observe(target);
          if (target.firstElementChild) resize.observe(target.firstElementChild);
        }
      }
      setOverflowing(Boolean(target && target.scrollWidth > target.clientWidth + 1));
    }
    const mutations = new MutationObserver(measure);
    mutations.observe(root, { childList: true, subtree: true });
    measure();
    return () => { resize.disconnect(); mutations.disconnect(); };
  }, [targetId, targetRef]);
  function move(direction: 'left' | 'right') {
    const target = targetRef?.current ?? (targetId ? document.getElementById(targetId) : null);
    if (!target) return;
    const amount = step ?? Math.max(360, target.clientWidth * 0.72);
    target.scrollBy({ left: direction === 'left' ? -amount : amount, behavior: 'smooth' });
  }
  return <div ref={controlsRef} hidden={!overflowing} className={`table-pan-controls ${className}`} aria-label="حرکت افقی جدول">
    {!compact && <span>حرکت جدول</span>}
    <button type="button" onClick={() => move('right')} aria-label="حرکت جدول به راست" title="حرکت به راست"><ArrowRight size={compact ? 15 : 16} /></button>
    <button type="button" onClick={() => move('left')} aria-label="حرکت جدول به چپ" title="حرکت به چپ"><ArrowLeft size={compact ? 15 : 16} /></button>
  </div>;
}
