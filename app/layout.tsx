import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'آپشن‌فایندر | تحلیل اختیار معامله ایران',
  description: 'زنجیره زنده اختیار معامله ایران با تحلیل Covered Call، Bull Call Spread، بلک–شولز و فرصت‌های منتخب.',
  icons: { icon: '/favicon.svg' },
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="fa" dir="rtl"><body>{children}</body></html>;
}
