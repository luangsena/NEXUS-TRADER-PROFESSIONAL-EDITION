import { useRef, useState } from 'react'
import { Brain, CheckCircle2, Circle, Image as ImageIcon, Loader2, Scan, Shield, TrendingUp, Upload, XCircle, Zap } from 'lucide-react'
import type { ChartPlatformSelection, EngineStage, ExecutionProfile, RecognitionMode, RiskProfile, UserContext } from '../types'

interface UploadViewProps {
  onAnalyze: (file: File) => void
  isAnalyzing: boolean
  stages: EngineStage[]
  platform: ChartPlatformSelection
  onPlatformChange: (v: ChartPlatformSelection) => void
  recognitionMode: RecognitionMode
  onRecognitionModeChange: (v: RecognitionMode) => void
  riskProfile: RiskProfile
  onRiskProfileChange: (v: RiskProfile) => void
  executionProfile: ExecutionProfile
  onExecutionProfileChange: (v: ExecutionProfile) => void
  asset: string
  payout: string
  marketType: NonNullable<UserContext['marketType']>
  onAssetChange: (v: string) => void
  onPayoutChange: (v: string) => void
  onMarketTypeChange: (v: NonNullable<UserContext['marketType']>) => void
}

const MAX_BYTES = 10 * 1024 * 1024

const TIPS = [
  { icon: Zap, title: 'Próximos candles (1-5)', desc: 'Cenários heurísticos (não calibrados)' },
  { icon: Brain, title: 'Módulos especializados', desc: 'Motor local + confirmação' },
  { icon: TrendingUp, title: 'Confluência avançada', desc: 'RSI, MACD, CCI, VWAP (proxy), PA' },
  { icon: Shield, title: 'Decisão conservadora', desc: 'Bloqueia WAIT/NO_TRADE quando falta confluência' },
]

function StageIcon({ status }: { status: EngineStage['status'] }) {
  if (status === 'done') return <CheckCircle2 className="w-4 h-4 text-secondary shrink-0" aria-hidden="true" />
  if (status === 'running') return <Loader2 className="w-4 h-4 text-primary animate-spin shrink-0" aria-hidden="true" />
  if (status === 'error') return <XCircle className="w-4 h-4 text-destructive shrink-0" aria-hidden="true" />
  if (status === 'skipped') return <Circle className="w-4 h-4 text-muted-foreground/50 shrink-0" aria-hidden="true" />
  return <Circle className="w-4 h-4 text-muted-foreground/40 shrink-0" aria-hidden="true" />
}

export function UploadView({
  onAnalyze,
  isAnalyzing,
  stages,
  platform,
  onPlatformChange,
  recognitionMode,
  onRecognitionModeChange,
  riskProfile,
  onRiskProfileChange,
  executionProfile,
  onExecutionProfileChange,
  asset,
  payout,
  marketType,
  onAssetChange,
  onPayoutChange,
  onMarketTypeChange,
}: UploadViewProps) {
  const inputRef = useRef<HTMLInputElement | null>(null)
  const [selectedFile, setSelectedFile] = useState<File | null>(null)
  const [previewUrl, setPreviewUrl] = useState<string | null>(null)
  const [dragOver, setDragOver] = useState(false)
  const [error, setError] = useState<string | null>(null)

  function handleFile(file: File | null | undefined) {
    setError(null)
    if (!file) return
    if (!file.type.startsWith('image/')) {
      setError('Selecione um arquivo de imagem válido (PNG, JPG, WEBP).')
      return
    }
    if (file.size > MAX_BYTES) {
      setError('A imagem deve ter no máximo 10MB.')
      return
    }
    setSelectedFile(file)
    const url = URL.createObjectURL(file)
    setPreviewUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev)
      return url
    })
  }

  function onDrop(e: React.DragEvent<HTMLDivElement>) {
    e.preventDefault()
    setDragOver(false)
    const file = e.dataTransfer.files?.[0]
    handleFile(file)
  }

  function onSubmit() {
    if (!selectedFile) {
      inputRef.current?.click()
      return
    }
    onAnalyze(selectedFile)
  }

  return (
    <div className="animate-fade-in-up">
      <div className="mb-6">
        <div className="inline-flex items-center gap-2 rounded-full border border-primary/30 bg-primary/10 px-3 py-1 mb-3">
          <span className="w-2 h-2 rounded-full bg-secondary animate-pulse" />
          <span className="text-[11px] font-bold tracking-wider text-primary uppercase">Motor local multi-módulos</span>
        </div>
        <h2 className="text-xl font-bold text-foreground mb-1">Análise de Gráfico (CALL / PUT / WAIT)</h2>
        <p className="text-sm text-muted-foreground">
          Envie o print do gráfico. O Nexus Trader analisa localmente com o motor multi-módulos (tendência, RSI, MACD, Estocástico, Bollinger, CCI, Williams %R, VWAP proxy, fluxo, Price Action, estrutura, scalper e projeção do próximo candle). Sem confluência suficiente, o resultado é WAIT.
        </p>
      </div>

      <div className="space-y-5">
        <div
          className={`relative rounded-2xl border-2 border-dashed p-8 cursor-pointer transition-all duration-200 flex flex-col items-center justify-center gap-4 min-h-[240px] ${
            dragOver
              ? 'border-primary/60 bg-accent/40'
              : 'border-border hover:border-primary/50 hover:bg-accent/20'
          } ${isAnalyzing ? 'pointer-events-none opacity-90' : ''}`}
          onClick={() => !isAnalyzing && inputRef.current?.click()}
          onDragOver={(e) => {
            e.preventDefault()
            if (!isAnalyzing) setDragOver(true)
          }}
          onDragLeave={() => setDragOver(false)}
          onDrop={onDrop}
          role="button"
          tabIndex={0}
          onKeyDown={(e) => {
            if (isAnalyzing) return
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault()
              inputRef.current?.click()
            }
          }}
          aria-label="Selecionar imagem do gráfico"
        >
          <input
            ref={inputRef}
            accept="image/*"
            className="hidden"
            type="file"
            onChange={(e) => handleFile(e.target.files?.[0])}
            disabled={isAnalyzing}
          />

          {previewUrl ? (
            <div className="w-full flex flex-col items-center gap-4">
              <div className="w-full max-h-[320px] overflow-hidden rounded-xl border border-border bg-background/40 relative">
                <img
                  src={previewUrl}
                  alt="Prévia do gráfico selecionado"
                  className="w-full h-full max-h-[320px] object-contain"
                />
                {isAnalyzing && (
                  <div className="absolute inset-0 bg-background/35 backdrop-blur-[1px] flex items-end">
                    <div className="w-full h-1 bg-muted overflow-hidden">
                      <div className="h-full nexus-gradient-btn animate-pulse" style={{ width: '100%' }} />
                    </div>
                  </div>
                )}
              </div>
              <div className="text-center space-y-1">
                <p className="text-sm font-semibold text-foreground truncate max-w-[280px]">{selectedFile?.name}</p>
                <p className="text-xs text-muted-foreground">{isAnalyzing ? 'Processando análise em tempo real (motor local + módulos especializados)...' : 'Clique para trocar a imagem'}</p>
              </div>
            </div>
          ) : (
            <>
              <div className="relative">
                <div className="w-20 h-20 rounded-2xl bg-accent border border-border flex items-center justify-center">
                  <ImageIcon className="w-9 h-9 text-primary" aria-hidden="true" />
                </div>
                <div className="absolute -bottom-1 -right-1 w-7 h-7 rounded-lg bg-secondary flex items-center justify-center border-2 border-background">
                  <Scan className="w-3.5 h-3.5 text-secondary-foreground" aria-hidden="true" />
                </div>
              </div>

              <div className="text-center space-y-1.5">
                <p className="text-base font-semibold text-foreground">Envie o print do gráfico para análise</p>
                <p className="text-sm text-muted-foreground">Arraste e solte ou toque para selecionar</p>
                <p className="text-xs text-muted-foreground/60">PNG, JPG, WEBP • até 10MB</p>
              </div>
            </>
          )}
        </div>

        {error && (
          <div className="rounded-xl border border-destructive/40 bg-destructive/10 px-4 py-3 text-sm text-destructive">
            {error}
          </div>
        )}

        {isAnalyzing && (
          <div className="rounded-2xl border border-border bg-card p-4 space-y-3">
            <div className="flex items-center justify-between gap-3">
              <div>
                <p className="text-sm font-semibold text-foreground">Análise em execução</p>
                <p className="text-[11px] text-muted-foreground">Motor local avaliando confluência (CALL/PUT/WAIT).</p>
              </div>
              <span className="text-[10px] font-bold tracking-wider text-primary bg-primary/10 border border-primary/30 rounded-full px-2 py-1">
                AO VIVO
              </span>
            </div>
            <div className="space-y-2">
              {stages.map((stage) => (
                <div key={stage.id} className="flex items-start gap-2.5 text-sm">
                  <div className="mt-0.5">
                    <StageIcon status={stage.status} />
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className={`leading-tight ${stage.status === 'done' ? 'text-foreground' : stage.status === 'running' ? 'text-primary font-medium' : stage.status === 'error' ? 'text-destructive' : 'text-muted-foreground'}`}>
                      {stage.label}
                    </p>
                    {stage.detail && <p className="text-[11px] text-muted-foreground mt-0.5 truncate">{stage.detail}</p>}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        <div className="rounded-2xl border border-border bg-card p-4 space-y-3">
          <div className="flex items-center justify-between gap-3">
            <div>
              <p className="text-sm font-semibold text-foreground">Configuração da análise visual</p>
              <p className="text-[11px] text-muted-foreground">Escolha a plataforma (paleta) e o modo de reconhecimento.</p>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <label className="space-y-1.5">
              <span className="text-[11px] font-medium text-muted-foreground uppercase tracking-wider">Plataforma / paleta</span>
              <select
                value={platform}
                onChange={(e) => onPlatformChange(e.target.value as ChartPlatformSelection)}
                disabled={isAnalyzing}
                className="w-full rounded-xl border border-border bg-background px-3 py-2 text-sm text-foreground outline-none focus:border-primary/60"
              >
                <option value="auto">Auto (detectar)</option>
                <option value="iq_option">IQ Option</option>
                <option value="tradingview_dark">TradingView (Dark)</option>
                <option value="tradingview_light">TradingView (Light)</option>
                <option value="mt4_mt5">MT4 / MT5</option>
                <option value="binance">Binance</option>
                <option value="generic">Genérico</option>
              </select>
            </label>

            <div className="space-y-1.5">
              <span className="text-[11px] font-medium text-muted-foreground uppercase tracking-wider">Modo de evidência</span>
              <button
                type="button"
                onClick={() => onRecognitionModeChange(recognitionMode === 'visual_only' ? 'hybrid' : 'visual_only')}
                disabled={isAnalyzing}
                className={`w-full rounded-xl border px-3 py-2 text-sm font-medium transition-colors ${recognitionMode === 'visual_only' ? 'border-primary/50 bg-primary/10 text-primary' : 'border-border bg-background text-foreground hover:bg-accent/30'}`}
                aria-pressed={recognitionMode === 'visual_only'}
              >
                {recognitionMode === 'visual_only' ? 'Somente evidência visual (ON)' : 'Híbrido: calculado + visual (OFF)'}
              </button>
              <p className="text-[10px] text-muted-foreground">
                {recognitionMode === 'visual_only'
                  ? 'Consenso usa apenas o que foi reconhecido visualmente (cores/legenda/painéis).'
                  : 'Consenso usa indicadores calculados + reconhecimento visual.'}
              </p>
            </div>

            <label className="space-y-1.5">
              <span className="text-[11px] font-medium text-muted-foreground uppercase tracking-wider">Perfil de risco (sensibilidade)</span>
              <select
                value={riskProfile}
                onChange={(e) => onRiskProfileChange(e.target.value as RiskProfile)}
                disabled={isAnalyzing}
                className="w-full rounded-xl border border-border bg-background px-3 py-2 text-sm text-foreground outline-none focus:border-primary/60"
              >
                <option value="conservador">Conservador (padrão)</option>
                <option value="moderado">Moderado</option>
                <option value="agressivo">Agressivo</option>
              </select>
              <p className="text-[10px] text-muted-foreground">
                Conservador por padrão. Muda apenas thresholds/sensibilidade (não a lógica base).
              </p>
            </label>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-1 border-t border-border/60">
            <label className="space-y-1.5">
              <span className="text-[11px] font-medium text-muted-foreground uppercase tracking-wider">Ativo (contexto)</span>
              <input
                value={asset}
                onChange={(e) => onAssetChange(e.target.value)}
                disabled={isAnalyzing}
                placeholder="Ex.: EURUSD, BTCUSDT"
                className="w-full rounded-xl border border-border bg-background px-3 py-2 text-sm text-foreground outline-none focus:border-primary/60"
              />
            </label>
            <label className="space-y-1.5">
              <span className="text-[11px] font-medium text-muted-foreground uppercase tracking-wider">Payout (%)</span>
              <input
                value={payout}
                onChange={(e) => onPayoutChange(e.target.value)}
                disabled={isAnalyzing}
                placeholder="Ex.: 87"
                inputMode="decimal"
                className="w-full rounded-xl border border-border bg-background px-3 py-2 text-sm text-foreground outline-none focus:border-primary/60"
              />
            </label>
            <label className="space-y-1.5">
              <span className="text-[11px] font-medium text-muted-foreground uppercase tracking-wider">Mercado</span>
              <select
                value={marketType}
                onChange={(e) => onMarketTypeChange(e.target.value as NonNullable<UserContext['marketType']>)}
                disabled={isAnalyzing}
                className="w-full rounded-xl border border-border bg-background px-3 py-2 text-sm text-foreground outline-none focus:border-primary/60"
              >
                <option value="unknown">Detectar / não informado</option>
                <option value="standard">Normal</option>
                <option value="otc">OTC</option>
              </select>
            </label>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="space-y-1.5 sm:col-span-1">
              <span className="text-[11px] font-medium text-muted-foreground uppercase tracking-wider">Perfil de execução</span>
              <select
                value={executionProfile}
                onChange={(e) => onExecutionProfileChange(e.target.value as ExecutionProfile)}
                disabled={isAnalyzing}
                className="w-full rounded-xl border border-border bg-background px-3 py-2 text-sm text-foreground outline-none focus:border-primary/60"
              >
                <option value="rapido">Rápido</option>
                <option value="completo">Completo (padrão)</option>
                <option value="auditoria">Auditoria (salva snapshot)</option>
              </select>
              <p className="text-[10px] text-muted-foreground">
                Auditoria salva snapshot completo da análise para replay/diagnóstico.
              </p>
            </label>

            <div className="sm:col-span-1 rounded-xl border border-border/60 bg-background/30 px-3 py-2 flex items-center">
              <p className="text-[11px] text-muted-foreground leading-relaxed">
                Contexto do trade (ativo/payout/mercado) é salvo junto da análise e da auditoria para métricas financeiras reais (21.1/22.1).
              </p>
            </div>
          </div>
        </div>

        <button
          onClick={onSubmit}
          disabled={isAnalyzing}
          className="nexus-gradient-btn w-full flex items-center justify-center gap-3 py-4 px-6 rounded-2xl text-primary-foreground font-bold text-base tracking-wide transition-all hover:opacity-90 active:scale-[0.98] shadow-lg disabled:opacity-60 disabled:cursor-not-allowed"
        >
          {isAnalyzing ? (
            <>
              <span className="w-5 h-5 border-2 border-primary-foreground/30 border-t-primary-foreground rounded-full animate-spin" />
              ANALISANDO GRÁFICO...
            </>
          ) : (
            <>
              <Upload className="w-5 h-5" aria-hidden="true" />
              ANALISAR GRÁFICO
            </>
          )}
        </button>

        <div className="grid grid-cols-2 gap-3">
          {TIPS.map(({ icon: Icon, title, desc }) => (
            <div key={title} className="flex items-start gap-2.5 p-3 rounded-xl bg-card border border-border">
              <Icon className="w-4 h-4 text-primary mt-0.5 shrink-0" aria-hidden="true" />
              <div>
                <p className="text-xs font-semibold text-foreground leading-tight">{title}</p>
                <p className="text-[11px] text-muted-foreground leading-tight mt-0.5">{desc}</p>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}
