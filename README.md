# دیده‌بان آپشن بازار ایران

یک رابط فارسی برای دریافت و نمایش تمام قراردادهای اختیار معامله فعال بورس و فرابورس ایران. منطق دریافت داده بر اساس تابع `option_reader` در پروژه‌ی متن‌باز [tse-option](https://github.com/sm-sokout/tse-option) پیاده‌سازی شده و مستقیماً از API عمومی TSETMC می‌خواند.

## اجرا در ویندوز

1. [Node.js نسخه 22 یا جدیدتر](https://nodejs.org) را نصب کنید.
2. روی فایل `run-windows.cmd` دوبار کلیک کنید.
3. برنامه در `http://localhost:3000` باز می‌شود.

## امکانات نسخه فعلی

- دریافت هم‌زمان اختیارهای بورس و فرابورس
- انتخاب دارایی پایه و نمایش قیمت لحظه‌ای آن
- سربرگ مجزا برای هر سررسید فعال
- نمایش اختیار خرید و فروش روبه‌روی هم برای هر قیمت اعمال
- نمایش همه قیمت‌های اعمال در یک صفحه، بدون صفحه‌بندی
- مشخص‌کردن محدوده ITM و نزدیک‌ترین قیمت اعمال (ATM)
- خروجی CSV از زنجیره انتخاب‌شده با پشتیبانی از متن فارسی
- ادامه‌ی کار با منبع پاسخ‌گو در صورت قطعی یکی از دو بازار
- بخش استراتژی و تحلیل Covered Call
- تحلیل Bull Call Spread با ترکیب تمام کال‌های هر سررسید
- تحلیل Bear Call Spread اعتباری با فروش کال اعمال پایین‌تر و خرید کال اعمال بالاتر
- تحلیل Long Straddle با جفت Call و Put هم‌اعمال و هم‌سررسید، دو نقطه سر‌به‌سر و زیان محدود
- شناسایی Conversion با تطبیق Call و Put هم‌قیمت و هم‌سررسید و محاسبه بازده قابل اجرا
- محاسبه نقطه سر‌به‌سر، بازده خالص، YTM و پوشش ریسک با Bid/Ask واقعی
- لحاظ کارمزد خرید دارایی، فروش آپشن، اعمال و مالیات تسویه سهام
- تشخیص خودکار سهام و نوع ETF (سهامی، مختلط، درآمد ثابت یا کالایی) و اعمال کارمزد و مالیات متناسب
- مرتب‌سازی همه ستون‌ها و فیلتر حداقل YTM
- ارزش‌گذاری بلک–شولز و محاسبه خودکار نوسان تاریخی
- نگهداری و چاپ فرصت‌های نشان‌شده

## توسعه

```powershell
pnpm install
pnpm dev
```

محاسبات مالی در سرویس Python/FastAPI داخل پوشه `backend` اجرا می‌شوند. برای اجرای دستی محیط توسعه، ابتدا سرویس مالی را اجرا کنید:

```powershell
python -m venv backend/.venv
backend/.venv/Scripts/python.exe -m pip install -r backend/requirements.txt
backend/.venv/Scripts/python.exe -m uvicorn financial_service.main:app --app-dir backend --port 8000
```

سپس رابط React را با `pnpm dev` اجرا کنید. فایل `run-windows.cmd` هر دو سرویس را خودکار اجرا می‌کند.

در محیط production، مقدار `FINANCIAL_API_URL` باید آدرس سرویس Python مستقرشده باشد. دریافت داده TSETMC و polling همچنان در لایه TypeScript باقی مانده‌اند؛ فقط Black–Scholes و محاسبات Covered Call، Bull Call Spread و Conversion در Python هستند.

داده‌ها از endpointهای زیر دریافت می‌شوند:

- `https://cdn.tsetmc.com/api/Instrument/GetInstrumentOptionMarketWatch/1`
- `https://cdn.tsetmc.com/api/Instrument/GetInstrumentOptionMarketWatch/2`

اطلاعات این برنامه صرفاً برای بررسی بازار است و پیشنهاد خرید یا فروش محسوب نمی‌شود.
