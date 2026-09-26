import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'دیده‌بان آپشن | بازار اختیار معامله ایران',
  description: 'فهرست زنده قراردادهای اختیار خرید و فروش بورس و فرابورس ایران با امکان جست‌وجو، فیلتر و خروجی CSV.',
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="fa" dir="rtl"><body>{children}</body></html>;
}
