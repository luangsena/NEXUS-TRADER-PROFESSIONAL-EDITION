import { useEffect, useState } from 'react'
import { TickerBar } from './components/TickerBar'
import { Header } from './components/Header'
import { WelcomeModal } from './components/WelcomeModal'
import { UploadView } from './components/UploadView'
import { AnalysisResultView } from './components/AnalysisResultView'
import { HistoryDrawer } from './components/HistoryDrawer'
import type { AnalysisResult, AnalysisSnapshot, ChartPlatformSelection, EngineStage, ExecutionProfile, HistoryEntry, RecognitionMode, RiskProfile, UserContext } from './types'
import { fileToDataUrl } from './lib/analysis'
import { analyzeChartImage } from './lib/engine'
import { appendAuditRecord, appendNextCandleBacktestRecord } from './lib/engine/backtest'

import {
  addHistoryEntry,
  clearHistory,
  deleteHistoryEntry,
  getWelcomeSeen,
  loadHistory,
  setWelcomeSeen,
  updateHistoryEntry,
} from './lib/history'

const INITIAL_STAGES: EngineStage[] = [
  { id: 'loading', label: 'CARREGANDO GRÁFICO', status: 'pending' },
  { id: 'visual', label: 'VISÃO: LENDO CANDLES', status: 'pending' },
  { id: 'integrity', label: 'VALIDAÇÃO: INTEGRIDADE DOS DADOS', status: 'pending' },
  { id: 'colors', label: 'VISÃO: RECONHECENDO INDICADORES', status: 'pending' },
  { id: 'trend', label: 'TENDÊNCIA (EMA/ESTRUTURA)', status: 'pending' },
  { id: 'indicators', label: 'MOMENTUM (RSI/BOLLINGER/CCI/W%R)', status: 'pending' },
  { id: 'macd', label: 'MACD + ESTOCÁSTICO', status: 'pending' },
  { id: 'priceAction', label: 'PRICE ACTION + ESTRUTURA + FLUXO', status: 'pending' },
  { id: 'scalper', label: 'SCALPER RÁPIDO (MICRO-SINAL)', status: 'pending' },
  { id: 'nextCandle', label: 'PRÓXIMO CANDLE (PROJEÇÃO)', status: 'pending' },
  { id: 'confirmation', label: 'CONFIRMAÇÃO (RISCOS/CONTRADIÇÕES)', status: 'pending' },
  { id: 'consensus', label: 'CONSENSO: CONFLUÊNCIA FINAL', status: 'pending' },
  { id: 'ml', label: 'ESTATÍSTICA (ML/OPCIONAIS)', status: 'pending' },
  { id: 'done', label: 'SINAL PRONTO', status: 'pending' },
]

const SNAPSHOT_KEY = 'nexus-trader-analysis-snapshots-v1'

function saveAnalysisSnapshot(snapshot: AnalysisSnapshot) {
  try {
    const raw = localStorage.getItem(SNAPSHOT_KEY)
    const arr = raw ? JSON.parse(raw) : []
    const list = Array.isArray(arr) ? arr : []
    const next = [snapshot, ...list].slice(0, 20)
    localStorage.setItem(SNAPSHOT_KEY, JSON.stringify(next))
  } catch {
    // noop: storage cheio/indisponível
  }
}

function buildUserContext(base: { asset: string; payout: string; marketType: UserContext['marketType'] }, platform: ChartPlatformSelection): UserContext {
  const payoutNum = Number(String(base.payout).replace(',', '.'))
  return {
    asset: base.asset.trim() || null,
    timeframe: null,
    marketType: base.marketType ?? 'unknown',
    platform,
    payout: Number.isFinite(payoutNum) && payoutNum > 0 ? payoutNum : null,
    notes: null,
  }
}

export default function App() {
  const [welcomeOpen, setWelcomeOpen] = useState(false)
  const [historyOpen, setHistoryOpen] = useState(false)
  const [historyEntries, setHistoryEntries] = useState<HistoryEntry[]>([])
  const [isAnalyzing, setIsAnalyzing] = useState(false)
  const [analysis, setAnalysis] = useState<AnalysisResult | null>(null)
  const [imageUrl, setImageUrl] = useState<string | null>(null)
  const [savedCurrent, setSavedCurrent] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [stages, setStages] = useState<EngineStage[]>(INITIAL_STAGES)
  const [revealCountdown, setRevealCountdown] = useState<number>(0)
  const [signalRevealed, setSignalRevealed] = useState(false)
  const [platform, setPlatform] = useState<ChartPlatformSelection>('auto')
  const [recognitionMode, setRecognitionMode] = useState<RecognitionMode>('hybrid')
  const [riskProfile, setRiskProfile] = useState<RiskProfile>('conservador')
  const [executionProfile, setExecutionProfile] = useState<ExecutionProfile>('completo')
  const [userContextForm, setUserContextForm] = useState<{ asset: string; payout: string; marketType: UserContext['marketType'] }>({
    asset: '',
    payout: '',
    marketType: 'unknown',
  })

  useEffect(() => {
    setHistoryEntries(loadHistory())
    setWelcomeOpen(!getWelcomeSeen())
  }, [])

  useEffect(() => {
    if (!analysis || signalRevealed) return
    if (revealCountdown <= 0) {
      // 19.7: sem horário exato sem sincronização — apenas confirma a revelação
      setAnalysis((prev) => {
        if (!prev) return prev
        if (prev.consensus.direction === 'WAIT') return prev
        return {
          ...prev,
          consensus: {
            ...prev.consensus,
            entryTimeExact: null,
            entryTimeBasis: prev.consensus.entryTimeBasis || 'Sem horário exato: aguardar fechamento do candle atual e confirmar gatilho (sem sincronização com a corretora).',
          },
        }
      })
      setSignalRevealed(true)
      return
    }
    const t = setTimeout(() => setRevealCountdown((s) => s - 1), 1000)
    return () => clearTimeout(t)
  }, [analysis, revealCountdown, signalRevealed])

  function closeWelcome() {
    setWelcomeSeen()
    setWelcomeOpen(false)
  }

  async function handleAnalyze(file: File) {
    setError(null)
    setIsAnalyzing(true)
    setSavedCurrent(false)
    setStages(INITIAL_STAGES)
    try {
      const dataUrl = await fileToDataUrl(file)
      setImageUrl(dataUrl)
      const userContext = buildUserContext(userContextForm, platform)
      const result = await analyzeChartImage(dataUrl, (nextStages) => {
        setStages(nextStages)
      }, { platform, recognitionMode, riskProfile, executionProfile, userContext, saveSnapshot: executionProfile === 'auditoria' })

      result.userContext = {
        ...userContext,
        timeframe: result.timeframe,
        marketType: result.marketType,
        platform,
      }
      // 19.7: sem horário exato de entrada (sem sincronização com corretora)
      if (result.consensus.direction !== 'WAIT') {
        result.consensus.entryTimeExact = null
        result.consensus.entryTimeBasis = result.consensus.entryTimeBasis || 'Sem horário exato: aguardar fechamento do candle atual e confirmar gatilho (sem sincronização com a corretora).'
        result.entryTime = new Date().toLocaleTimeString('pt-BR', { timeZone: 'America/Sao_Paulo', hour12: false })
      } else {
        result.consensus.entryTimeExact = null
        result.consensus.entryTimeBasis = null
      }
      result.consensus.aiSummary = `${result.consensus.aiSummary} | Confirmação visual em 10s antes da revelação.`

      // 23.4: snapshot completo (metadata + extração + votos + consenso + resultado)
      const snapshotBase: AnalysisSnapshot = result.snapshot ?? {
        snapshotVersion: '1.0',
        createdAt: result.generatedAt,
        input: {
          imageDataUrl: executionProfile === 'auditoria' ? dataUrl : null,
          imageHash: null,
          fileName: file.name ?? null,
          userContext: result.userContext,
          options: { platform, recognitionMode, riskProfile, executionProfile },
        },
        extraction: {
          ok: result.extraction.chartAreaFound,
          imageWidth: 0,
          imageHeight: 0,
          chartArea: null,
          candles: [],
          priceMin: 0,
          priceMax: 0,
          scale: result.extraction.scale,
          timeframe: result.timeframe,
          timeframeReason: result.timeframeReason,
          asset: result.userContext?.asset ?? null,
          marketType: result.marketType,
          qualityScore: result.imageQuality,
          qualityIssues: result.imageQualityIssues,
          notes: result.extraction.notes,
        },
        visualRecognition: result.visualRecognition ?? null,
        specialists: result.specialists,
        consensus: result.consensus,
        result: null,
        timings: {
          byStage: Object.fromEntries(result.stages.filter(s => typeof s.durationMs === 'number').map(s => [s.id, s.durationMs as number])),
          totalMs: result.stages.reduce((acc, s) => acc + (s.durationMs || 0), 0),
        },
      }
      // Se o pipeline já gerou snapshot completo, preserva e só enriquece o contexto.
      result.snapshot = {
        ...snapshotBase,
        input: {
          ...snapshotBase.input,
          fileName: file.name ?? snapshotBase.input?.fileName ?? null,
          userContext: result.userContext,
        },
        result: { ...result, snapshot: undefined },
      }
      saveAnalysisSnapshot(result.snapshot)

      setStages(result.stages)
      setAnalysis(result)
      setSignalRevealed(false)
      setRevealCountdown(10)
      // 17.4: registra projeção do próximo candle para backtest separado (por regime/TF)
      try { appendNextCandleBacktestRecord(result) } catch { /* noop - localStorage indisponível */ }
    } catch (err) {
      console.error(err)
      setError('Não foi possível analisar a imagem. Verifique se o arquivo é um gráfico válido e tente novamente.')
    } finally {
      setIsAnalyzing(false)
    }
  }

  function handleReset() {
    setAnalysis(null)
    setImageUrl(null)
    setSavedCurrent(false)
    setError(null)
    setStages(INITIAL_STAGES)
    setRevealCountdown(0)
    setSignalRevealed(false)
  }

  function handleSaved(entry: HistoryEntry) {
    const enriched: HistoryEntry = {
      ...entry,
      payoutPercent: analysis?.userContext?.payout ?? entry.payoutPercent ?? null,
      engineVersion: analysis?.engineVersion ?? entry.engineVersion,
      schemaVersion: analysis?.schemaVersion ?? entry.schemaVersion,
      signalReason: analysis?.consensus.reasons?.[0] ?? entry.signalReason,
      confluenceScore: analysis?.confluence?.score ?? entry.confluenceScore ?? null,
      regime: (analysis?.specialists.find(s => s.id === 'regime')?.meta as any)?.regimeLabel ?? entry.regime ?? null,
      setupName: (analysis?.consensus.audit as any)?.playbooksDetected?.[0] ?? entry.setupName ?? null,
      expirationSeconds: analysis?.consensus.expirationSeconds ?? entry.expirationSeconds ?? null,
      signalTime: analysis?.entryTime ?? entry.signalTime,
      predictedDirection: analysis?.direction ?? entry.predictedDirection,
    }
    const next = addHistoryEntry(enriched)
    setHistoryEntries(next)
    setSavedCurrent(true)
    if (analysis) {
      try {
        appendAuditRecord(analysis, { asset: enriched.asset, userContext: analysis.userContext ?? null, payoutPercent: enriched.payoutPercent ?? null, notes: enriched.notes })
      } catch (e) {
        console.warn('Falha ao registrar auditoria da análise:', e)
      }
    }
  }

  function handleDelete(id: string) {
    const next = deleteHistoryEntry(id)
    setHistoryEntries(next)
  }

  function handleClear() {
    const next = clearHistory()
    setHistoryEntries(next)
  }

  function handleUpdate(id: string, patch: Partial<Pick<HistoryEntry, 'outcome' | 'profitLossValue' | 'notes'>>) {
    const next = updateHistoryEntry(id, patch)
    setHistoryEntries(next)
  }

  return (
    <div className="min-h-screen bg-background">
      <TickerBar />

      <Header onOpenHistory={() => setHistoryOpen(true)} />

      <main className="max-w-lg mx-auto px-4 py-6 pb-10">
        {error && (
          <div className="mb-4 rounded-xl border border-destructive/40 bg-destructive/10 px-4 py-3 text-sm text-destructive">
            {error}
          </div>
        )}

        {analysis && imageUrl ? (
          <AnalysisResultView
            result={analysis}
            imageUrl={imageUrl}
            onReset={handleReset}
            onSaved={handleSaved}
            alreadySaved={savedCurrent}
            revealCountdown={revealCountdown}
            signalRevealed={signalRevealed}
          />
        ) : (
          <UploadView
            onAnalyze={handleAnalyze}
            isAnalyzing={isAnalyzing}
            stages={stages}
            platform={platform}
            onPlatformChange={setPlatform}
            recognitionMode={recognitionMode}
            onRecognitionModeChange={setRecognitionMode}
            riskProfile={riskProfile}
            onRiskProfileChange={setRiskProfile}
            executionProfile={executionProfile}
            onExecutionProfileChange={setExecutionProfile}
            asset={userContextForm.asset}
            payout={userContextForm.payout}
            marketType={userContextForm.marketType ?? 'unknown'}
            onAssetChange={(v) => setUserContextForm((p) => ({ ...p, asset: v }))}
            onPayoutChange={(v) => setUserContextForm((p) => ({ ...p, payout: v }))}
            onMarketTypeChange={(v) => setUserContextForm((p) => ({ ...p, marketType: v }))}
          />
        )}
      </main>

      <WelcomeModal open={welcomeOpen} onClose={closeWelcome} />

      <HistoryDrawer
        open={historyOpen}
        entries={historyEntries}
        onClose={() => setHistoryOpen(false)}
        onDelete={handleDelete}
        onClear={handleClear}
        onUpdate={handleUpdate}
      />
    </div>
  )
}
