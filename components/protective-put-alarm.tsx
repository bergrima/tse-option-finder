'use client';

import { useCallback, useEffect, useEffectEvent, useRef, useState, useSyncExternalStore } from 'react';
import { Bell, BellOff, Volume2 } from 'lucide-react';
import type { ProtectivePutResult } from '@/lib/protective-put';
import { evaluateOpportunityAlarm, isAlarmQuoteFresh, type OpportunityAlarmState } from '@/lib/opportunity-alarm';
import { normalizePersian } from '@/lib/format';
import { Button } from '@/components/ui/button';

const number = new Intl.NumberFormat('en-US');
const PERMISSION_EVENT = 'option-finder-notification-permission';
function notificationPermission(): NotificationPermission | 'unsupported' {
  return typeof Notification === 'undefined' ? 'unsupported' : Notification.permission;
}
function subscribePermission(listener: () => void) {
  let status: PermissionStatus | undefined;
  let stopped = false;
  window.addEventListener(PERMISSION_EVENT, listener);
  window.addEventListener('focus', listener);
  if (navigator.permissions) void navigator.permissions.query({ name: 'notifications' }).then(value => {
    if (stopped) return;
    status = value;
    status.addEventListener('change', listener);
    listener();
  }).catch(() => {});
  return () => {
    stopped = true;
    status?.removeEventListener('change', listener);
    window.removeEventListener(PERMISSION_EVENT, listener);
    window.removeEventListener('focus', listener);
  };
}

export function ProtectivePutAlarm({ matches, scope, canArm, sourceHealthy, optionsFetchedAt, bookFetchedAt, onActiveChange, onSelect }: {
  matches: ProtectivePutResult[];
  scope: string;
  canArm: boolean;
  sourceHealthy: boolean;
  optionsFetchedAt: string;
  bookFetchedAt?: string;
  onActiveChange: (active: boolean) => void;
  onSelect: (id: string) => void;
}) {
  const [enabled, setEnabled] = useState(false);
  const [sound, setSound] = useState(true);
  const [soundError, setSoundError] = useState('');
  const permission = useSyncExternalStore(subscribePermission, notificationPermission, () => 'default' as const);
  const [permissionError, setPermissionError] = useState('');
  const [now, setNow] = useState(() => Date.now());
  const [notice, setNotice] = useState<{ ids: string[]; tickers: string[]; at: number } | null>(null);
  const audio = useRef<AudioContext | null>(null);
  const state = useRef<OpportunityAlarmState | null>(null);
  const notification = useRef<Notification | null>(null);
  useEffect(() => () => {
    notification.current?.close();
    void audio.current?.close().catch(() => {});
  }, []);
  useEffect(() => {
    onActiveChange(enabled);
    return () => onActiveChange(false);
  }, [enabled, onActiveChange]);

  async function prepareAudio() {
    try {
      audio.current ??= new AudioContext();
      await audio.current.resume();
      if (audio.current.state !== 'running') throw new Error('audio suspended');
      setSoundError('');
      return true;
    } catch {
      setSoundError('صدا در این مرورگر فعال نشد؛ پیام داخل صفحه همچنان نمایش داده می‌شود. دکمه تست صدا را امتحان کن.');
      return false;
    }
  }

  const beep = useCallback(async () => {
    const context = audio.current;
    if (!context) {
      setSoundError('صدای مرورگر متوقف است؛ برای فعال‌کردن دوباره، تست صدا را بزن.');
      return;
    }
    try { await context.resume(); } catch { /* Report a suspended context below. */ }
    if (context.state !== 'running') {
      setSoundError('صدای مرورگر متوقف است؛ برای فعال‌کردن دوباره، تست صدا را بزن.');
      return;
    }
    for (let i = 0; i < 3; i++) {
      const start = context.currentTime + i * 0.3;
      const oscillator = context.createOscillator();
      const gain = context.createGain();
      oscillator.frequency.value = i === 1 ? 1174 : 880;
      gain.gain.setValueAtTime(0, start);
      gain.gain.linearRampToValueAtTime(0.16, start + 0.02);
      gain.gain.linearRampToValueAtTime(0, start + 0.22);
      oscillator.connect(gain);
      gain.connect(context.destination);
      oscillator.onended = () => { oscillator.disconnect(); gain.disconnect(); };
      oscillator.start(start);
      oscillator.stop(start + 0.24);
    }
  }, []);

  const fresh = isAlarmQuoteFresh(optionsFetchedAt, now) && isAlarmQuoteFresh(bookFetchedAt, now);
  const healthy = sourceHealthy && fresh;
  // Keep the row's own timestamp: the API can retain a cached market when one
  // market fails, even while the response itself has a recent fetchedAt.
  const freshMatches = matches.filter(item => isAlarmQuoteFresh(item.option.quoteFetchedAt, now));
  const openNotification = useEffectEvent((id: string) => {
    window.focus();
    if (matches.some(item => item.id === id)) onSelect(id);
    notification.current?.close();
  });
  const observe = useEffectEvent(() => {
    const at = Date.now();
    setNow(at);
    const currentMatches = matches.filter(item => isAlarmQuoteFresh(item.option.quoteFetchedAt, at));
    const dataReady = sourceHealthy && isAlarmQuoteFresh(optionsFetchedAt, at) && isAlarmQuoteFresh(bookFetchedAt, at);
    const evaluation = evaluateOpportunityAlarm(state.current, {
      scope, matchingIds: currentMatches.map(item => item.id), healthy: dataReady && canArm, now: at,
    });
    state.current = evaluation.state;
    if (evaluation.newIds.length === 0) return;
    const added = currentMatches.filter(item => evaluation.newIds.includes(item.id));
    const tickers = added.map(item => normalizePersian(item.option.ticker));
    setNotice({ ids: evaluation.newIds, tickers, at });
    if (sound) void beep();
    if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
      try {
        notification.current?.close();
        const next = new Notification('فرصت پروتکتیو پوت پیدا شد', {
          body: `${tickers.join('، ')} مطابق فیلترهای فعلی و قابل آماده‌سازی سفارش است.`,
          tag: 'option-finder-protective-put',
        });
        next.onclick = () => openNotification(evaluation.newIds[0]);
        notification.current = next;
      } catch { /* The in-page alert and sound still work if the OS blocks desktop notifications. */ }
    }
  });
  useEffect(() => {
    if (!enabled) return;
    const timer = window.setInterval(() => observe(), 500);
    return () => window.clearInterval(timer);
  }, [enabled]);

  function toggle() {
    if (enabled) {
      setEnabled(false);
      notification.current?.close();
    } else {
      state.current = null;
      setNotice(null);
      setNow(Date.now());
      if (sound) void prepareAudio();
      setEnabled(true);
    }
  }

  async function enableNotifications() {
    if (typeof Notification === 'undefined') return;
    try {
      await Notification.requestPermission();
      setPermissionError('');
      window.dispatchEvent(new Event(PERMISSION_EVENT));
    } catch { setPermissionError('درخواست اعلان دسکتاپ انجام نشد؛ صدا و پیام داخل صفحه همچنان فعال‌اند.'); }
  }

  const availableNotice = notice ? freshMatches.filter(item => notice.ids.includes(item.id)) : [];

  return <section className={`mt-4 rounded-xl border p-4 ${enabled ? 'border-amber-400 bg-amber-50/10' : 'border-border bg-card'}`} aria-label="آلارم فرصت پروتکتیو پوت">
    <div className="flex flex-wrap items-center gap-3">
      <div className="flex-1"><h3 className="flex items-center gap-2 font-bold"><Bell className="size-4" /> آلارم فرصت</h3>
        <p className="mt-1 text-xs text-muted-foreground">همان فیلترهای فعلی جدول؛ فقط فرصت‌هایی که قیمت و حجم معتبر برای آماده‌سازی سفارش دارند.</p></div>
      <Button variant={enabled ? 'default' : 'outline'} aria-pressed={enabled} disabled={!enabled && !canArm} onClick={toggle}>
        {enabled ? <BellOff className="size-4" /> : <Bell className="size-4" />}{enabled ? 'خاموش‌کردن آلارم' : 'فعال‌کردن آلارم'}
      </Button>
      <label className="flex items-center gap-1.5 text-xs"><input type="checkbox" checked={sound} onChange={event => {
        setSound(event.target.checked);
        if (event.target.checked) void prepareAudio();
      }} /> هشدار صوتی</label>
      <Button variant="ghost" size="sm" onClick={() => { void prepareAudio().then(ready => { if (ready) void beep(); }); }}><Volume2 className="size-4" /> تست صدا</Button>
      {permission !== 'unsupported' && <Button variant="outline" size="sm" disabled={permission !== 'default'} onClick={() => void enableNotifications()}>
        {permission === 'granted' ? 'اعلان دسکتاپ مجاز است' : permission === 'denied' ? 'اعلان دسکتاپ مسدود است' : 'اجازه اعلان دسکتاپ'}
      </Button>}
    </div>
    <output className="mt-2 block text-xs" aria-live="polite">{enabled
      ? !canArm ? 'پایش متوقف است؛ حجم و بهای تمام‌شده را کامل کن.'
        : !healthy ? 'آلارم روشن است؛ منتظر دریافت داده سالم و تازه بازار…'
          : `در حال پایش · ${number.format(freshMatches.length)} فرصت مطابق فیلترها · هشدار هنگام ورود فرصت جدید`
      : 'آلارم خاموش است. ابتدا فیلترها را تنظیم کن و سپس آلارم را فعال کن.'}</output>
    <p className="mt-1 text-[11px] leading-6 text-muted-foreground">فقط تا وقتی همین صفحه باز است کار می‌کند؛ تغییر فیلترها معیار آلارم را هم عوض می‌کند. فرصت موجود هنگام فعال‌سازی هم اعلام می‌شود. دریافت داده در تب پس‌زمینه ادامه دارد، اما خواب دستگاه یا محدودیت مرورگر می‌تواند هشدار را عقب بیندازد.</p>
    {permissionError && <p className="mt-1 text-xs text-amber-700">{permissionError}</p>}
    {soundError && <p className="mt-1 text-xs text-amber-700">{soundError}</p>}
    {permission === 'denied' && <p className="mt-1 text-xs text-muted-foreground">برای اعلان دسکتاپ، مجوز اعلان این سایت را در تنظیمات مرورگر باز کن؛ صدا و پیام داخل صفحه مستقل‌اند.</p>}
    {notice && <div role="alert" className="mt-3 rounded-lg border border-amber-400 bg-amber-50 p-3 text-amber-950">
      <strong>فرصت پیدا شد: {notice.tickers.join('، ')}</strong>
      <span className="mr-2 text-xs">{new Date(notice.at).toLocaleTimeString('fa-IR-u-nu-latn', { timeZone: 'Asia/Tehran' })}</span>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        {availableNotice.map(item => <Button key={item.id} variant="outline" size="sm" onClick={() => onSelect(item.id)}>کارت سفارش {normalizePersian(item.option.ticker)}</Button>)}
        {availableNotice.length === 0 && <span className="text-xs">این فرصت اکنون در نتایج قابل‌سفارش نیست؛ قیمت و فیلترهای فعلی را بررسی کن.</span>}
        <Button variant="ghost" size="sm" onClick={() => { setNotice(null); notification.current?.close(); }}>دیدم</Button>
      </div>
    </div>}
  </section>;
}
