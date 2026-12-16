import type { Metadata } from 'next';
import './globals.css';
import './terminal.css';
import { ReleaseInformation } from '@/components/release-information';
import { DashboardAppearanceProvider } from '@/components/dashboard-appearance';

export const metadata: Metadata = {
  title: 'دیده‌بان آپشن',
  description: 'زنجیره زنده اختیار معامله ایران با تحلیل Covered Call، Bull Call Spread و فرصت‌های منتخب.',
  icons: { icon: '/favicon.svg' },
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="fa" dir="rtl" className="dark" data-dashboard-theme="terminal" suppressHydrationWarning><body><DashboardAppearanceProvider>{children}<ReleaseInformation /></DashboardAppearanceProvider></body></html>;
}
