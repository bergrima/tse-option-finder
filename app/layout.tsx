import type { Metadata } from 'next';
import './globals.css';
import { ReleaseInformation } from '@/components/release-information';

export const metadata: Metadata = {
  title: 'دیده‌بان آپشن',
  description: 'زنجیره زنده اختیار معامله ایران با تحلیل Covered Call، Bull Call Spread و فرصت‌های منتخب.',
  icons: { icon: '/favicon.svg' },
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="fa" dir="rtl" className="dark"><body>{children}<ReleaseInformation /></body></html>;
}
