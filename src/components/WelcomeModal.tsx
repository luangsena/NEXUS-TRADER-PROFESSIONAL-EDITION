import { Activity, BarChart3, ChartLine, Scan, Shield, TrendingUp, X } from 'lucide-react'

interface WelcomeModalProps {
  open: boolean
  onClose: () => void
}

const FEATURES = [
  { icon: BarChart3, label: 'Padrões de velas' },
  { icon: TrendingUp, label: 'Tendências de mercado' },
  { icon: Shield, label: 'Suporte & Resistência' },
  { icon: Activity, label: 'Indicadores técnicos' },
]

export function WelcomeModal({ open, onClose }: WelcomeModalProps) {
  if (!open) return null

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-background/80 backdrop-blur-sm animate-fade-in-up">
      <div
        className="absolute inset-0"
        onClick={onClose}
        aria-hidden="true"
      />
      <div className="relative w-full max-w-md bg-card border border-border rounded-2xl shadow-2xl overflow-hidden">
        <div className="h-1 w-full nexus-gradient-btn" />

        <button
          onClick={onClose}
          className="absolute top-4 right-4 p-1.5 rounded-lg text-muted-foreground hover:text-foreground hover:bg-accent/60 transition-all"
          aria-label="Fechar"
        >
          <X className="w-4 h-4" aria-hidden="true" />
        </button>

        <div className="p-7 pt-6">
          <div className="flex items-center gap-3 mb-5">
            <div className="w-11 h-11 rounded-xl nexus-gradient-btn flex items-center justify-center shadow-md shrink-0">
              <ChartLine className="w-6 h-6 text-primary-foreground" aria-hidden="true" />
            </div>
            <div>
              <h2 className="text-xl font-black leading-none tracking-wide nexus-gradient-text">NEXUS TRADER</h2>
              <p className="text-[11px] text-muted-foreground tracking-[0.18em] mt-1">ANÁLISE TÉCNICA LOCAL</p>
            </div>
          </div>

          <p className="text-sm text-muted-foreground leading-relaxed mb-6">
            O NEXUS TRADER analisa imagens de gráficos com um motor local de módulos especializados (visão de candles, tendência, RSI,
            Bollinger, price action, estrutura e regime). Todo o processamento acontece localmente no seu navegador.
            O sistema só sugere CALL/PUT quando há confluência; caso contrário, retorna WAIT.
            Nenhum sinal é garantia de resultado.
          </p>

          <div className="grid grid-cols-2 gap-2.5 mb-6">
            {FEATURES.map(({ icon: Icon, label }) => (
              <div
                key={label}
                className="flex items-center gap-2 p-2.5 rounded-xl bg-muted/40 border border-border"
              >
                <Icon className="w-3.5 h-3.5 text-primary shrink-0" aria-hidden="true" />
                <span className="text-xs font-medium text-foreground leading-tight">{label}</span>
              </div>
            ))}
          </div>

          <button
            onClick={onClose}
            className="nexus-gradient-btn w-full flex items-center justify-center gap-2 py-3.5 px-6 rounded-xl text-primary-foreground font-bold text-sm tracking-wide transition-all hover:opacity-90 active:scale-[0.98] shadow-md"
          >
            <Scan className="w-4 h-4" aria-hidden="true" />
            COMEÇAR ANÁLISE
          </button>
        </div>
      </div>
    </div>
  )
}
