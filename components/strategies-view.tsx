'use client';

export function StrategiesView({
  onOpenCoveredCall,
  onOpenBullCallSpread,
  onOpenHedgedBullCallSpread,
  onOpenConversion,
  onOpenProtectivePut,
  onOpenLongCall,
}: {
  onOpenCoveredCall: () => void;
  onOpenBullCallSpread: () => void;
  onOpenHedgedBullCallSpread: () => void;
  onOpenConversion: () => void;
  onOpenProtectivePut: () => void;
  onOpenLongCall: () => void;
}) {
  const strategies = [
    {
      name: 'Long Call',
      tone: 'blue',
      payoff: 'M 10 56 H 64 L 154 10',
      onOpen: onOpenLongCall,
    },
    {
      name: 'Covered Call',
      tone: 'emerald',
      payoff: 'M 10 61 L 92 22 V 27 H 154',
      onOpen: onOpenCoveredCall,
    },
    {
      name: 'Bull Call Spread',
      tone: 'blue',
      payoff: 'M 10 56 H 48 V 59 L 105 17 V 24 H 154',
      onOpen: onOpenBullCallSpread,
    },
    {
      name: 'Hedged Bull Call Spread',
      tone: 'amber',
      payoff: 'M 10 42 H 48 V 45 L 105 10 V 16 H 154',
      onOpen: onOpenHedgedBullCallSpread,
    },
    {
      name: 'Protective Put',
      tone: 'blue',
      payoff: 'M 10 52 H 58 L 154 10',
      onOpen: onOpenProtectivePut,
    },
    {
      name: 'Conversion',
      tone: 'violet',
      payoff: 'M 10 28 H 154',
      onOpen: onOpenConversion,
    },
  ];
  return (
    <section className="mx-auto max-w-[1320px] px-4 py-7 sm:px-6 sm:py-10">
      <h2 className="mb-5 text-2xl font-black tracking-tight sm:mb-6 sm:text-3xl">
        استراتژی‌های اختیار معامله
      </h2>

      <div className="strategy-grid">
        {strategies.map(({ name, tone, payoff, onOpen }) => (
          <button key={name} type="button" className="strategy-card" data-tone={tone} onClick={onOpen}>
            <span className="strategy-card-name" dir="ltr">{name}</span>
            <svg className="strategy-card-chart" viewBox="0 0 164 72" aria-hidden="true">
              <title>نمای شماتیک سود و زیان سررسید</title>
              <defs>
                <linearGradient id={`strategy-preview-${tone}`} x2="0" y2="1" x1="0" y1="0">
                  <stop stopColor="currentColor" stopOpacity=".22" />
                  <stop offset="1" stopColor="currentColor" stopOpacity="0" />
                </linearGradient>
              </defs>
              <path d="M 10 14 H 154 M 10 26 H 154 M 10 52 H 154 M 10 64 H 154 M 48 8 V 64 M 105 8 V 64" fill="none" stroke="currentColor" opacity=".10" />
              <path d={`${payoff} V 64 H 10 Z`} fill={`url(#strategy-preview-${tone})`} />
              <path d="M 10 40 H 154" fill="none" stroke="currentColor" strokeDasharray="3 3" opacity=".32" />
              <path d={payoff} fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </button>
        ))}
      </div>
    </section>
  );
}

