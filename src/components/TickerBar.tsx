const ITEMS = [
  { symbol: 'BTC/USD', price: '67.842,30', change: '+2.34%', positive: true },
  { symbol: 'ETH/USD', price: '3.521,14', change: '+1.87%', positive: true },
  { symbol: 'EUR/USD', price: '1.0842', change: '-0.12%', positive: false },
  { symbol: 'PETR4', price: 'R$ 38,72', change: '+0.95%', positive: true },
  { symbol: 'VALE3', price: 'R$ 62,18', change: '-1.43%', positive: false },
  { symbol: 'IBOV', price: '128.450', change: '+0.67%', positive: true },
  { symbol: 'S&P 500', price: '5.304,72', change: '+0.42%', positive: true },
  { symbol: 'NASDAQ', price: '18.671,29', change: '+0.81%', positive: true },
  { symbol: 'GOLD', price: '$2.342,10', change: '-0.23%', positive: false },
  { symbol: 'WTI OIL', price: '$82,14', change: '+1.05%', positive: true },
  { symbol: 'USD/BRL', price: 'R$ 5,07', change: '-0.31%', positive: false },
  { symbol: 'BBDC4', price: 'R$ 14,92', change: '+1.22%', positive: true },
]

export function TickerBar() {
  // Duplicate for seamless loop
  const loop = [...ITEMS, ...ITEMS]
  return (
    <div className="nexus-ticker-bar overflow-hidden h-8 flex items-center select-none">
      <div className="flex items-center animate-ticker whitespace-nowrap">
        {loop.map((item, i) => (
          <span key={`${item.symbol}-${i}`} className="inline-flex items-center gap-1.5 mx-5">
            <span className="text-[11px] font-bold text-muted-foreground tracking-wider">{item.symbol}</span>
            <span className="text-[11px] font-semibold text-foreground">{item.price}</span>
            <span className={`text-[10px] font-bold ${item.positive ? 'text-secondary' : 'text-destructive'}`}>
              {item.change}
            </span>
            <span className="text-border/60 mx-1">│</span>
          </span>
        ))}
      </div>
    </div>
  )
}
