'use client';

import { useState } from 'react';
import packageInfo from '../package.json';
import { Button } from '@/components/ui/button';

export function ReleaseInformation() {
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  return <footer className="mx-auto max-w-[1680px] px-4 py-4 text-xs leading-6 text-muted-foreground">
    <p>دیده‌بان آپشن · نسخهٔ {packageInfo.version} · محاسبات برآوردی‌اند و انجام هم‌زمان پایه‌ها تضمین نمی‌شود. قیمت‌ها به ریال و تعداد آپشن به قرارداد است. ثبت نهایی سفارش و تأیید انجام معامله در کارگزاری انجام می‌شود.</p>
    <div className="flex flex-wrap items-center gap-3">
      <a href="https://github.com/bergrima/tse-option-finder/blob/main/PRIVACY.md" target="_blank" rel="noreferrer">حریم خصوصی</a>
      <a href="https://github.com/bergrima/tse-option-finder/blob/main/TERMS.md" target="_blank" rel="noreferrer">شرایط استفاده</a>
      <a href="https://github.com/bergrima/tse-option-finder/issues" target="_blank" rel="noreferrer">گزارش مشکل</a>
      <Button variant="ghost" size="sm" disabled={busy} onClick={async () => {
        setBusy(true);
        try {
          const response = await fetch('/api/app-info');
          if (!response.ok) throw new Error();
          const info = await response.json();
          const blob = new Blob([JSON.stringify(info, null, 2)], { type: 'application/json' });
          const url = URL.createObjectURL(blob);
          const link = document.createElement('a'); link.href = url; link.download = 'option-finder-diagnostics.json'; link.click();
          window.setTimeout(() => URL.revokeObjectURL(url), 1000);
          setNotice('گزارش نسخه و وضعیت سرویس برای دانلود آماده شد؛ شامل موقعیت‌ها، اطلاعات حساب یا لاگ نیست.');
        } catch { setNotice('دریافت گزارش وضعیت ممکن نشد.'); }
        finally { setBusy(false); }
      }}>دانلود گزارش نسخه و وضعیت</Button>
    </div>
    <output aria-live="polite">{notice}</output>
  </footer>;
}
