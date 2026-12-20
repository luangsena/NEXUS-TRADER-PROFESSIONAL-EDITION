import { ChartLine, History } from 'lucide-react'

interface HeaderProps {
  onOpenHistory: () => void
}

export function Header({ onOpenHistory }: HeaderProps) {
  return (
    <header className="sticky top-8 z-10 nexus-header-bg backdrop-blur-sm border-b border-border">
      <div className="max-w-lg mx-auto px-4 h-14 flex items-center justify-between">
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 rounded-xl flex items-center justify-center shadow-md nexus-gradient-btn">
            <ChartLine className="w-5 h-5 text-primary-foreground" aria-hidden="true" />
          </div>
          <div>
            <h1 className="text-lg font-black leading-none tracking-wide nexus-gradient-text">NEXUS TRADER</h1>
            <p className="text-[10px] text-muted-foreground leading-none mt-1 tracking-[0.18em]">ANÁLISE TÉCNICA ASSISTIDA</p>
          </div>
        </div>

        <div className="flex items-center gap-3">
          <button
            onClick={onOpenHistory}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-border hover:border-primary/40 bg-accent/30 hover:bg-accent/60 transition-all"
          >
            <History className="w-3.5 h-3.5 text-primary" aria-hidden="true" />
            <span className="text-xs font-semibold text-foreground">Histórico</span>
          </button>

          <div className="flex items-center gap-2">
            <div className="w-2 h-2 rounded-full bg-primary animate-pulse shadow-sm" />
            <span className="text-xs text-muted-foreground font-semibold tracking-wider">AO VIVO</span>
          </div>
        </div>
      </div>
    </header>
  )
}
