import { useEffect, useMemo, useState } from 'react'
import {
  ChevronDown,
  ChevronUp,
  CircleCheck,
  CircleX,
  Clock,
  Download,
  Filter,
  History,
  PenLine,
  Target,
  Trash2,
  Upload,
  X,
} from 'lucide-react'
import type { HistoryEntry, Outcome } from '../types'
import { computeStats, formatEntryDate, outcomeLabel } from '../lib/history'
import {
  computeNextCandleBacktestReport,
  loadNextCandleBacktestRecords,
  resolveNextCandleBacktestRecord,
  computeBacktestStats,
  loadAuditRecords,
  exportAuditRecordsJson,
  exportAuditRecordsCsv,
  importAuditRecordsJson,
  importAuditRecordsCsv,
  type NextCandleBacktestRecord,
} from '../lib/engine/backtest'
import { exportModelBundle, importModelBundle, exportDatasetBundle, loadModel, loadDataset } from '../lib/engine/ml'

interface Props {
  open: boolean
  entries: HistoryEntry[]
  onClose: () => void
  onDelete: (id: string) => void
  onClear: () => void
  onUpdate: (id: string, patch: Partial<Pick<HistoryEntry, 'outcome' | 'profitLossValue' | 'notes'>>) => void
}

type OutcomeFilter = 'all' | 'win' | 'loss' | 'pending'

function signalColor(signal: HistoryEntry['signal']) {
  if (signal === 'BUY') return 'text-secondary'
  if (signal === 'SELL') return 'text-destructive'
  return 'text-muted-foreground'
}

function outcomeBadgeClass(outcome: Outcome) {
  if (outcome === 'win') return 'border-secondary/40 bg-secondary/10 text-secondary'
  if (outcome === 'loss') return 'border-destructive/40 bg-destructive/10 text-destructive'
  return 'border-border bg-muted/40 text-muted-foreground'
}

function cardBorderClass(outcome: Outcome) {
  if (outcome === 'win') return 'border-secondary/30 bg-secondary/5'
  if (outcome === 'loss') return 'border-destructive/30 bg-destructive/5'
  return 'border-border bg-muted/40'
}

function OutcomeIcon({ outcome }: { outcome: Outcome }) {
  if (outcome === 'win') return <CircleCheck className="w-4 h-4 text-secondary" aria-hidden="true" />
  if (outcome === 'loss') return <CircleX className="w-4 h-4 text-destructive" aria-hidden="true" />
  return <Clock className="w-4 h-4 text-muted-foreground" aria-hidden="true" />
}

function outcomeIconWrap(outcome: Outcome) {
  if (outcome === 'win') return 'bg-secondary/10 border-secondary/30'
  if (outcome === 'loss') return 'bg-destructive/10 border-destructive/30'
  return 'bg-muted/40 border-border'
}

function directionLabel(entry: HistoryEntry) {
  if (entry.direction) return entry.direction
  // legacy
  if (entry.signal === 'BUY') return 'CALL'
  if (entry.signal === 'SELL') return 'PUT'
  return 'WAIT'
}

export function HistoryDrawer({ open, entries, onClose, onDelete, onClear, onUpdate }: Props) {
  const [filter, setFilter] = useState<OutcomeFilter>('all')
  const [expandedId, setExpandedId] = useState<string | null>(null)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [draftOutcome, setDraftOutcome] = useState<Outcome>('pending')
  const [draftValue, setDraftValue] = useState('')
  const [draftNotes, setDraftNotes] = useState('')

  const stats = useMemo(() => computeStats(entries), [entries])
  const [ncRecords, setNcRecords] = useState<NextCandleBacktestRecord[]>(() => loadNextCandleBacktestRecords())
  const ncReport = useMemo(() => computeNextCandleBacktestReport(ncRecords), [ncRecords])
  const [ncOpen, setNcOpen] = useState(false)

  // 21.x: Backtest/auditoria enriquecida (trades)
  const [btOpen, setBtOpen] = useState(false)
  const [btVersionFilter, setBtVersionFilter] = useState('')
  const [btAssetFilter, setBtAssetFilter] = useState('')
  const [btTfFilter, setBtTfFilter] = useState('')
  const [btMsg, setBtMsg] = useState<string | null>(null)
  const [auditCount, setAuditCount] = useState<number>(() => loadAuditRecords().length)
  const availableVersions = useMemo(() => Array.from(new Set(entries.map(e => e.engineVersion).filter(Boolean) as string[])).sort(), [entries])
  const availableAssets = useMemo(() => Array.from(new Set(entries.map(e => e.asset).filter(Boolean) as string[])).sort(), [entries])
  const availableTimeframes = useMemo(() => Array.from(new Set(entries.map(e => e.timeframe).filter(Boolean) as string[])).sort(), [entries])
  const backtestStats = useMemo(() => computeBacktestStats(entries, {
    engineVersion: btVersionFilter || undefined,
    asset: btAssetFilter || undefined,
    timeframe: btTfFilter || undefined,
  }), [entries, btVersionFilter, btAssetFilter, btTfFilter])
  const [mlInfo, setMlInfo] = useState(() => {
    const m = loadModel()
    const d = loadDataset()
    return { hasModel: !!m, samples: d.length, trainedAt: m?.trainedAt ?? null, version: m?.version ?? null }
  })
  const [mlMsg, setMlMsg] = useState<string | null>(null)

  function refreshMlInfo() {
    const m = loadModel()
    const d = loadDataset()
    setMlInfo({ hasModel: !!m, samples: d.length, trainedAt: m?.trainedAt ?? null, version: m?.version ?? null })
  }

  function downloadText(filename: string, content: string, mime = 'text/plain;charset=utf-8') {
    const blob = new Blob([content], { type: mime })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = filename
    a.click()
    URL.revokeObjectURL(url)
  }

  function downloadJson(filename: string, content: string) {
    downloadText(filename, content, 'application/json')
  }

  async function handleImportAudit(file: File) {
    try {
      const text = await file.text()
      const isCsv = file.name.toLowerCase().endsWith('.csv')
      const res = isCsv ? importAuditRecordsCsv(text) : importAuditRecordsJson(text)
      if (!res.ok) {
        setBtMsg(`Erro: ${res.error}`)
      } else {
        setBtMsg(`Importado com sucesso: ${res.imported} registro(s).`)
        setAuditCount(loadAuditRecords().length)
      }
    } catch (e: any) {
      setBtMsg(`Erro ao importar: ${e?.message || 'falha'}`)
    }
  }

  async function handleImportMl(file: File) {
    try {
      const text = await file.text()
      const res = importModelBundle(text)
      if (!res.ok) {
        setMlMsg(`Erro: ${res.error}`)
      } else {
        setMlMsg(`Importado com sucesso. Dataset: ${res.datasetSize ?? 0} amostras.`)
        refreshMlInfo()
      }
    } catch (e: any) {
      setMlMsg(`Erro ao importar: ${e?.message || 'falha'}`)
    }
  }

  useEffect(() => {
    if (open) {
      setNcRecords(loadNextCandleBacktestRecords())
      refreshMlInfo()
      setMlMsg(null)
      setAuditCount(loadAuditRecords().length)
      setBtMsg(null)
    }
  }, [open])

  const filtered = useMemo(() => {
    if (filter === 'all') return entries
    return entries.filter((e) => e.outcome === filter)
  }, [entries, filter])

  function startEdit(entry: HistoryEntry) {
    setEditingId(entry.id)
    setExpandedId(entry.id)
    setDraftOutcome(entry.outcome)
    setDraftValue(entry.profitLossValue)
    setDraftNotes(entry.notes)
  }

  function saveEdit(id: string) {
    onUpdate(id, { outcome: draftOutcome, profitLossValue: draftValue, notes: draftNotes })
    setEditingId(null)
  }

  function cancelEdit() {
    setEditingId(null)
  }

  function handleClear() {
    if (entries.length === 0) return
    const ok = window.confirm('Tem certeza que deseja limpar todo o histórico? Essa ação não pode ser desfeita.')
    if (ok) onClear()
  }

  if (!open) return null

  const winPct = stats.total > 0 ? (stats.wins / stats.total) * 100 : 0
  const lossPct = stats.total > 0 ? (stats.losses / stats.total) * 100 : 0
  const pendingPct = stats.total > 0 ? (stats.pending / stats.total) * 100 : 0

  return (
    <div className="fixed inset-0 z-40 flex">
      <div className="absolute inset-0 bg-background/60 backdrop-blur-sm" onClick={onClose} />

      <div className="relative ml-auto w-full max-w-md h-full bg-card border-l border-border flex flex-col shadow-2xl">
        <div className="flex items-center justify-between px-5 py-4 border-b border-border nexus-header-bg">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl nexus-gradient-btn flex items-center justify-center">
              <History className="w-5 h-5 text-primary-foreground" aria-hidden="true" />
            </div>
            <div>
              <h2 className="text-base font-black text-foreground">Histórico de Operações</h2>
              <p className="text-[11px] text-muted-foreground">
                {stats.total} {stats.total === 1 ? 'operação registrada' : 'operações registradas'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {entries.length > 0 && (
              <button
                onClick={handleClear}
                className="text-[11px] text-muted-foreground hover:text-destructive transition-colors font-medium"
              >
                Limpar tudo
              </button>
            )}
            <button
              onClick={onClose}
              className="w-8 h-8 rounded-xl flex items-center justify-center hover:bg-accent transition-colors"
              aria-label="Fechar histórico"
            >
              <X className="w-4 h-4 text-muted-foreground" aria-hidden="true" />
            </button>
          </div>
        </div>

        {/* Stats */}
        <div className="grid grid-cols-4 gap-2 p-4 border-b border-border">
          <div className="text-center">
            <p className="text-lg font-black text-foreground">{stats.total}</p>
            <p className="text-[10px] text-muted-foreground uppercase tracking-wider">Total</p>
          </div>
          <div className="text-center">
            <p className="text-lg font-black text-secondary">{stats.wins}</p>
            <p className="text-[10px] text-muted-foreground uppercase tracking-wider">Lucros</p>
          </div>
          <div className="text-center">
            <p className="text-lg font-black text-destructive">{stats.losses}</p>
            <p className="text-[10px] text-muted-foreground uppercase tracking-wider">Perdas</p>
          </div>
          <div className="text-center">
            <p className={`text-lg font-black ${backtestStats.sampleSufficient ? 'text-primary' : 'text-muted-foreground'}`}>{backtestStats.sampleSufficient ? `${stats.winRate}%` : 'N/D'}</p>
            {!backtestStats.sampleSufficient && stats.total > 0 && <p className="text-[9px] text-amber-400 mt-0.5">amostra insuf.</p>}
            <p className="text-[10px] text-muted-foreground uppercase tracking-wider">Win Rate</p>
          </div>

          <div className="col-span-4 mt-1">
            <div className="h-1.5 w-full bg-muted rounded-full overflow-hidden flex">
              <div className="h-full bg-secondary transition-all duration-500" style={{ width: `${winPct}%` }} />
              <div className="h-full bg-destructive transition-all duration-500" style={{ width: `${lossPct}%` }} />
              <div className="h-full bg-muted-foreground/40 transition-all duration-500" style={{ width: `${pendingPct}%` }} />
            </div>
            <div className="flex justify-between mt-1">
              <span className="text-[9px] text-secondary font-semibold">Lucros {stats.wins > 0 ? `(${stats.wins})` : ''}</span>
              <span className="text-[9px] text-destructive font-semibold">Perdas {stats.losses > 0 ? `(${stats.losses})` : ''}</span>
            </div>
          </div>
        </div>

        {/* 21.x - Backtest profissional / auditoria de trades */}
        <div className="border-b border-border">
          <button
            onClick={() => { setBtOpen(v => !v); setAuditCount(loadAuditRecords().length) }}
            className="w-full px-4 py-3 flex items-center justify-between gap-2 text-left hover:bg-accent/30 transition-colors"
          >
            <div className="flex items-center gap-2">
              <div className="w-4 h-4 rounded-sm border border-primary/50 flex items-center justify-center">
                <span className="text-[9px] font-black text-primary">B</span>
              </div>
              <div>
                <p className="text-xs font-semibold text-foreground">Backtest Profissional (Auditoria)</p>
                <p className="text-[10px] text-muted-foreground">Direcional vs financeiro • métricas por regime/TF/ativo/versão</p>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <span className="text-[10px] font-bold text-primary">{backtestStats.sampleSufficient && backtestStats.winRate !== null ? `${backtestStats.winRate.toFixed(1)}%` : (backtestStats.winRate !== null ? 'Amostra insuf.' : 'N/D')}</span>
              {btOpen ? <ChevronUp className="w-4 h-4 text-muted-foreground" /> : <ChevronDown className="w-4 h-4 text-muted-foreground" />}
            </div>
          </button>

          {btOpen && (
            <div className="px-4 pb-4 space-y-3">
              {backtestStats.sampleWarning && (
                <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-[10px] text-amber-200">
                  {backtestStats.sampleWarning}
                </div>
              )}

              <div className="grid grid-cols-3 gap-2">
                <div className="rounded-xl border border-border bg-background/40 p-2 text-center">
                  <p className="text-[9px] text-muted-foreground uppercase tracking-wider">Acerto Direcional</p>
                  <p className="text-sm font-black text-foreground mt-0.5">{!backtestStats.sampleSufficient ? 'Amostra insuf.' : (backtestStats.directionalAccuracy != null ? `${backtestStats.directionalAccuracy.toFixed(1)}%` : 'N/D')}</p>
                </div>
                <div className="rounded-xl border border-border bg-background/40 p-2 text-center">
                  <p className="text-[9px] text-muted-foreground uppercase tracking-wider">Win Financeiro</p>
                  <p className="text-sm font-black text-foreground mt-0.5">{!backtestStats.sampleSufficient ? 'Amostra insuf.' : (backtestStats.financialWinRate != null ? `${backtestStats.financialWinRate.toFixed(1)}%` : 'N/D')}</p>
                </div>
                <div className="rounded-xl border border-border bg-background/40 p-2 text-center">
                  <p className="text-[9px] text-muted-foreground uppercase tracking-wider">Amostra</p>
                  <p className={`text-sm font-black mt-0.5 ${backtestStats.sampleSufficient ? 'text-secondary' : 'text-amber-300'}`}>{backtestStats.sampleSize}/{backtestStats.minimumSampleSize}</p>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <MetricBox label="Expectancy (R)" value={backtestStats.expectancy != null ? backtestStats.expectancy.toFixed(3) : 'N/D'} />
                <MetricBox label="Payoff médio" value={backtestStats.payoffAverage != null ? backtestStats.payoffAverage.toFixed(2) : 'N/D'} />
                <MetricBox label="Profit Factor" value={backtestStats.profitFactor != null ? backtestStats.profitFactor.toFixed(2) : 'N/D'} />
                <MetricBox label="Drawdown máx (R)" value={backtestStats.drawdown != null ? backtestStats.drawdown.toFixed(2) : 'N/D'} />
                <MetricBox label="Seq. perdas máx" value={backtestStats.maxLossStreak != null ? String(backtestStats.maxLossStreak) : 'N/D'} />
                <MetricBox label="Setup Quality média" value={backtestStats.avgSetupQuality != null ? backtestStats.avgSetupQuality.toFixed(1) : 'N/D'} />
                <MetricBox label="MAE médio" value={backtestStats.avgMAE != null ? backtestStats.avgMAE.toFixed(3) : 'N/D'} />
                <MetricBox label="MFE médio" value={backtestStats.avgMFE != null ? backtestStats.avgMFE.toFixed(3) : 'N/D'} />
              </div>

              <p className="text-[10px] text-muted-foreground">
                {backtestStats.note} Payout assumido (quando ausente): {(backtestStats.payoutAssumption * 100).toFixed(0)}%.
              </p>

              <div className="rounded-xl border border-border bg-background/40 p-2 space-y-2">
                <div className="flex items-center gap-2">
                  <Filter className="w-3.5 h-3.5 text-muted-foreground" aria-hidden="true" />
                  <p className="text-[10px] font-semibold text-foreground">Filtros (comparação)</p>
                </div>
                <div className="grid grid-cols-1 gap-2">
                  <select value={btVersionFilter} onChange={(e) => setBtVersionFilter(e.target.value)} className="w-full rounded-lg border border-border bg-background px-2 py-1.5 text-[10px] text-foreground">
                    <option value="">Todas as versões do motor</option>
                    {availableVersions.map(v => <option key={v} value={v}>{v}</option>)}
                  </select>
                  <div className="grid grid-cols-2 gap-2">
                    <select value={btAssetFilter} onChange={(e) => setBtAssetFilter(e.target.value)} className="w-full rounded-lg border border-border bg-background px-2 py-1.5 text-[10px] text-foreground">
                      <option value="">Todos os ativos</option>
                      {availableAssets.map(v => <option key={v} value={v}>{v}</option>)}
                    </select>
                    <select value={btTfFilter} onChange={(e) => setBtTfFilter(e.target.value)} className="w-full rounded-lg border border-border bg-background px-2 py-1.5 text-[10px] text-foreground">
                      <option value="">Todos os TFs</option>
                      {availableTimeframes.map(v => <option key={v} value={v}>{v}</option>)}
                    </select>
                  </div>
                </div>
              </div>

              <BreakdownTable title="Por sinal (CALL/PUT/WAIT)" data={backtestStats.bySignal} />
              <BreakdownTable title="Por timeframe" data={backtestStats.byTimeframe} />
              <BreakdownTable title="Por ativo" data={backtestStats.byAsset} />
              <BreakdownTable title="Por mercado" data={backtestStats.byMarketType} />
              <BreakdownTable title="Por regime" data={backtestStats.byRegime} />
              <BreakdownTable title="Por setup" data={backtestStats.bySetup} />
              <BreakdownTable title="Por versão do motor" data={backtestStats.byEngineVersion} />

              <div className="rounded-xl border border-border bg-background/40 p-2 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-[10px] font-semibold text-foreground">Auditoria (JSON/CSV)</p>
                  <span className="text-[9px] text-muted-foreground">{auditCount} registro(s)</span>
                </div>
                <div className="flex flex-wrap gap-2">
                  <button
                    onClick={() => downloadJson(`nexus-audit-${new Date().toISOString().slice(0, 10)}.json`, exportAuditRecordsJson())}
                    className="px-2.5 py-1.5 rounded-lg text-[10px] font-semibold border border-border bg-background/40 hover:bg-accent transition-colors inline-flex items-center gap-1"
                  >
                    <Download className="w-3 h-3" /> Exportar JSON
                  </button>
                  <button
                    onClick={() => downloadText(`nexus-audit-${new Date().toISOString().slice(0, 10)}.csv`, exportAuditRecordsCsv(), 'text/csv;charset=utf-8')}
                    className="px-2.5 py-1.5 rounded-lg text-[10px] font-semibold border border-border bg-background/40 hover:bg-accent transition-colors inline-flex items-center gap-1"
                  >
                    <Download className="w-3 h-3" /> Exportar CSV
                  </button>
                  <label className="px-2.5 py-1.5 rounded-lg text-[10px] font-semibold border border-border bg-background/40 hover:bg-accent transition-colors cursor-pointer inline-flex items-center gap-1">
                    <Upload className="w-3 h-3" /> Importar JSON/CSV
                    <input
                      type="file"
                      accept=".json,.csv,application/json,text/csv"
                      className="hidden"
                      onChange={(e) => {
                        const f = e.target.files?.[0]
                        if (f) void handleImportAudit(f)
                        e.currentTarget.value = ''
                      }}
                    />
                  </label>
                </div>
                {btMsg && <p className="text-[10px] text-muted-foreground">{btMsg}</p>}
                <p className="text-[9px] text-muted-foreground">Exporta e reimporta sem perda (JSON). CSV compatível para análise externa.</p>
              </div>
            </div>
          )}
        </div>
        {/* 17.4 - Backtest específico do próximo candle (relatório separado) */}
        <div className="border-b border-border">
          <button
            onClick={() => { setNcOpen(v => !v); setNcRecords(loadNextCandleBacktestRecords()) }}
            className="w-full px-4 py-3 flex items-center justify-between gap-2 text-left hover:bg-accent/30 transition-colors"
          >
            <div className="flex items-center gap-2">
              <Target className="w-4 h-4 text-primary" aria-hidden="true" />
              <div>
                <p className="text-xs font-semibold text-foreground">Backtest Próximo Candle (separado)</p>
                <p className="text-[10px] text-muted-foreground">Acerto por regime/TF • sem simulação</p>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <span className="text-[10px] font-bold text-primary">{ncReport.hitRate !== null ? `${ncReport.hitRate.toFixed(1)}%` : 'N/D'}</span>
              {ncOpen ? <ChevronUp className="w-4 h-4 text-muted-foreground" /> : <ChevronDown className="w-4 h-4 text-muted-foreground" />}
            </div>
          </button>
          {ncOpen && (
            <div className="px-4 pb-4 space-y-3">
              <div className="grid grid-cols-4 gap-2">
                <div className="text-center"><p className="text-sm font-black text-foreground">{ncReport.total}</p><p className="text-[9px] text-muted-foreground uppercase">Total</p></div>
                <div className="text-center"><p className="text-sm font-black text-secondary">{ncReport.hits}</p><p className="text-[9px] text-muted-foreground uppercase">Acertos</p></div>
                <div className="text-center"><p className="text-sm font-black text-destructive">{ncReport.misses}</p><p className="text-[9px] text-muted-foreground uppercase">Erros</p></div>
                <div className="text-center"><p className="text-sm font-black text-primary">{ncReport.pending}</p><p className="text-[9px] text-muted-foreground uppercase">Pendentes</p></div>
              </div>
              <p className="text-[10px] text-muted-foreground">{ncReport.note}</p>

              {Object.keys(ncReport.byTimeframe).length > 0 && (
                <div className="rounded-xl border border-border bg-background/40 p-2">
                  <p className="text-[10px] font-semibold text-foreground mb-1">Por timeframe</p>
                  {Object.entries(ncReport.byTimeframe).map(([k, v]) => (
                    <div key={k} className="flex items-center justify-between text-[10px] text-muted-foreground"><span>{k}</span><span>{v.hits}/{v.decided} ({v.hitRate !== null ? `${v.hitRate.toFixed(1)}%` : 'N/D'})</span></div>
                  ))}
                </div>
              )}
              {Object.keys(ncReport.byRegime).length > 0 && (
                <div className="rounded-xl border border-border bg-background/40 p-2">
                  <p className="text-[10px] font-semibold text-foreground mb-1">Por regime</p>
                  {Object.entries(ncReport.byRegime).map(([k, v]) => (
                    <div key={k} className="flex items-center justify-between text-[10px] text-muted-foreground"><span>{k}</span><span>{v.hits}/{v.decided} ({v.hitRate !== null ? `${v.hitRate.toFixed(1)}%` : 'N/D'})</span></div>
                  ))}
                </div>
              )}
              {Object.keys(ncReport.byBias).length > 0 && (
                <div className="rounded-xl border border-border bg-background/40 p-2">
                  <p className="text-[10px] font-semibold text-foreground mb-1">Por viés</p>
                  {Object.entries(ncReport.byBias).map(([k, v]) => (
                    <div key={k} className="flex items-center justify-between text-[10px] text-muted-foreground"><span>{k}</span><span>{v.hits}/{v.decided} ({v.hitRate !== null ? `${v.hitRate.toFixed(1)}%` : 'N/D'})</span></div>
                  ))}
                </div>
              )}

              <div className="space-y-2 max-h-48 overflow-y-auto">
                {ncRecords.slice(0, 12).map((r) => (
                  <div key={r.id} className="rounded-lg border border-border bg-muted/20 p-2">
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-[10px] text-foreground font-medium truncate">{r.timeframe} • viés {r.bias} • conf {r.confidence}%</p>
                      <span className={`text-[9px] font-bold px-1.5 py-0.5 rounded border ${r.hit === true ? 'text-secondary border-secondary/30 bg-secondary/10' : r.hit === false ? 'text-destructive border-destructive/30 bg-destructive/10' : 'text-muted-foreground border-border bg-muted/30'}`}>
                        {r.hit === true ? 'HIT' : r.hit === false ? 'MISS' : 'PENDENTE'}
                      </span>
                    </div>
                    <p className="text-[9px] text-muted-foreground mt-0.5">{new Date(r.createdAt).toLocaleString('pt-BR')} • regime: {r.regimeLabel || 'N/D'}</p>
                    {r.actualDirection === 'pending' && (
                      <div className="flex items-center gap-1 mt-2">
                        <button onClick={() => setNcRecords(resolveNextCandleBacktestRecord(r.id, 'CALL'))} className="px-2 py-1 rounded text-[9px] font-bold border border-secondary/40 text-secondary hover:bg-secondary/10">CALL</button>
                        <button onClick={() => setNcRecords(resolveNextCandleBacktestRecord(r.id, 'PUT'))} className="px-2 py-1 rounded text-[9px] font-bold border border-destructive/40 text-destructive hover:bg-destructive/10">PUT</button>
                        <button onClick={() => setNcRecords(resolveNextCandleBacktestRecord(r.id, 'DOJI'))} className="px-2 py-1 rounded text-[9px] font-bold border border-border text-muted-foreground hover:bg-muted/40">DOJI</button>
                      </div>
                    )}
                  </div>
                ))}
                {ncRecords.length === 0 && <p className="text-[10px] text-muted-foreground">Nenhuma projeção registrada ainda. As próximas análises serão registradas automaticamente.</p>}
              </div>
            </div>
          )}
        </div>

        {/* ML backup/restore (20.7) */}
        <div className="border-b border-border px-4 py-3 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <div>
              <p className="text-xs font-semibold text-foreground">ML Estatístico (local)</p>
              <p className="text-[10px] text-muted-foreground">
                {mlInfo.hasModel ? `Modelo v${mlInfo.version ?? '?'} • ${mlInfo.samples} amostras` : `Sem modelo • ${mlInfo.samples} amostras`}
              </p>
            </div>
            <span className={`text-[9px] font-bold px-1.5 py-0.5 rounded border ${mlInfo.hasModel ? 'text-secondary border-secondary/30 bg-secondary/10' : 'text-muted-foreground border-border bg-muted/30'}`}>
              {mlInfo.hasModel ? 'TREINADO' : 'SEM MODELO'}
            </span>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              onClick={() => downloadJson(`nexus-ml-bundle-${new Date().toISOString().slice(0,10)}.json`, exportModelBundle())}
              className="px-2.5 py-1.5 rounded-lg text-[10px] font-semibold border border-border bg-background/40 hover:bg-accent transition-colors"
            >
              Exportar modelo+dataset
            </button>
            <button
              onClick={() => downloadJson(`nexus-ml-dataset-${new Date().toISOString().slice(0,10)}.json`, exportDatasetBundle())}
              className="px-2.5 py-1.5 rounded-lg text-[10px] font-semibold border border-border bg-background/40 hover:bg-accent transition-colors"
            >
              Exportar dataset
            </button>
            <label className="px-2.5 py-1.5 rounded-lg text-[10px] font-semibold border border-border bg-background/40 hover:bg-accent transition-colors cursor-pointer">
              Importar bundle
              <input
                type="file"
                accept="application/json,.json"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0]
                  if (f) void handleImportMl(f)
                  e.currentTarget.value = ''
                }}
              />
            </label>
          </div>
          {mlMsg && <p className="text-[10px] text-muted-foreground">{mlMsg}</p>}
          <p className="text-[9px] text-muted-foreground">Política: usar apenas dados reais rotulados (OHLC/resultado real), separados por ativo/timeframe/OTC-real.</p>
        </div>

        {/* Filters */}
        <div className="flex gap-1 px-4 py-3 border-b border-border overflow-x-auto">
          {([
            { key: 'all', label: 'Todas', count: stats.total },
            { key: 'win', label: 'Lucro', count: stats.wins },
            { key: 'loss', label: 'Perda', count: stats.losses },
            { key: 'pending', label: 'Em aberto', count: stats.pending },
          ] as { key: OutcomeFilter; label: string; count: number }[]).map((f) => {
            const active = filter === f.key
            return (
              <button
                key={f.key}
                onClick={() => setFilter(f.key)}
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold whitespace-nowrap transition-all ${
                  active
                    ? 'bg-primary/20 text-primary border border-primary/40'
                    : 'bg-muted/40 text-muted-foreground border border-border hover:text-foreground'
                }`}
              >
                {f.label}
                <span className="text-[10px] font-bold">{f.count}</span>
              </button>
            )
          })}
        </div>

        {/* List */}
        <div className="flex-1 overflow-y-auto p-4 space-y-3">
          {filtered.length === 0 ? (
            <div className="flex flex-col items-center justify-center h-full gap-4 py-12">
              <div className="w-16 h-16 rounded-2xl bg-accent border border-border flex items-center justify-center">
                <BarChartEmptyIcon />
              </div>
              <div className="text-center space-y-1.5">
                <p className="text-sm font-semibold text-foreground">
                  {entries.length === 0 ? 'Nenhuma operação registrada' : 'Nenhuma operação neste filtro'}
                </p>
                <p className="text-xs text-muted-foreground max-w-[220px] leading-relaxed">
                  {entries.length === 0
                    ? 'Após analisar um gráfico, salve a operação no histórico para acompanhar seus resultados.'
                    : 'Tente selecionar outro filtro para ver mais operações.'}
                </p>
              </div>
            </div>
          ) : (
            filtered.map((entry) => {
              const expanded = expandedId === entry.id
              const editing = editingId === entry.id
              const quality = entry.setupQuality ?? entry.confidence
              return (
                <div
                  key={entry.id}
                  className={`rounded-2xl border-2 overflow-hidden transition-all ${cardBorderClass(entry.outcome)}`}
                >
                  <div className="flex items-center gap-3 p-4">
                    <div className={`w-9 h-9 rounded-xl border flex items-center justify-center shrink-0 ${outcomeIconWrap(entry.outcome)}`}>
                      <OutcomeIcon outcome={entry.outcome} />
                    </div>

                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className={`text-xs font-black tracking-wider ${signalColor(entry.signal)}`}>
                          {directionLabel(entry)}
                        </span>
                        {entry.asset && <span className="text-xs font-semibold text-foreground">{entry.asset}</span>}
                        <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded border ${outcomeBadgeClass(entry.outcome)}`}>
                          {outcomeLabel(entry.outcome)}
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5 mt-0.5">
                        <span className="text-[11px] text-muted-foreground">{formatEntryDate(entry.createdAt)}</span>
                        {entry.profitLossValue && (
                          <span className={`text-[11px] font-semibold ${entry.outcome === 'win' ? 'text-secondary' : entry.outcome === 'loss' ? 'text-destructive' : 'text-muted-foreground'}`}>
                            • {entry.profitLossValue}
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        onClick={() => (editing ? cancelEdit() : startEdit(entry))}
                        className="w-7 h-7 rounded-lg flex items-center justify-center hover:bg-accent transition-colors"
                        title="Editar resultado"
                      >
                        <PenLine className="w-3.5 h-3.5 text-muted-foreground" aria-hidden="true" />
                      </button>
                      <button
                        onClick={() => setExpandedId(expanded ? null : entry.id)}
                        className="w-7 h-7 rounded-lg flex items-center justify-center hover:bg-accent transition-colors"
                        title="Expandir detalhes"
                      >
                        {expanded ? (
                          <ChevronUp className="w-3.5 h-3.5 text-muted-foreground" aria-hidden="true" />
                        ) : (
                          <ChevronDown className="w-3.5 h-3.5 text-muted-foreground" aria-hidden="true" />
                        )}
                      </button>
                      <button
                        onClick={() => onDelete(entry.id)}
                        className="w-7 h-7 rounded-lg flex items-center justify-center hover:bg-destructive/20 transition-colors"
                        title="Excluir"
                      >
                        <Trash2 className="w-3.5 h-3.5 text-muted-foreground" aria-hidden="true" />
                      </button>
                    </div>
                  </div>

                  {expanded && (
                    <div className="px-4 pb-4 space-y-3 border-t border-border/50 pt-3">
                      {entry.imageUrl && (
                        <img
                          alt="Gráfico da operação"
                          className="w-full h-28 object-cover rounded-xl border border-border"
                          src={entry.imageUrl}
                        />
                      )}

                      <div className="grid grid-cols-3 gap-2">
                        <div className="bg-background/50 rounded-xl p-2.5 border border-border text-center">
                          <p className="text-[9px] text-muted-foreground uppercase tracking-wider">Qualidade</p>
                          <p className="text-sm font-bold text-foreground mt-0.5">{quality}/100</p>
                        </div>
                        <div className="bg-background/50 rounded-xl p-2.5 border border-border text-center">
                          <p className="text-[9px] text-muted-foreground uppercase tracking-wider">Suporte</p>
                          <p className="text-sm font-bold text-foreground mt-0.5 truncate">{entry.support}</p>
                        </div>
                        <div className="bg-background/50 rounded-xl p-2.5 border border-border text-center">
                          <p className="text-[9px] text-muted-foreground uppercase tracking-wider">Resistência</p>
                          <p className="text-sm font-bold text-foreground mt-0.5 truncate">{entry.resistance}</p>
                        </div>
                      </div>

                      <div className="grid grid-cols-2 gap-2">
                        <div className="bg-background/50 rounded-xl p-2.5 border border-border">
                          <p className="text-[9px] text-muted-foreground uppercase tracking-wider">Tendência</p>
                          <p className="text-sm font-bold text-foreground mt-0.5">{entry.trend}</p>
                        </div>
                        <div className="bg-background/50 rounded-xl p-2.5 border border-border">
                          <p className="text-[9px] text-muted-foreground uppercase tracking-wider">Risco/Retorno</p>
                          <p className="text-sm font-bold text-foreground mt-0.5">{entry.riskReward}</p>
                        </div>
                      </div>

                      {(entry.timeframe || entry.imageQuality || entry.candlesDetected) && (
                        <div className="grid grid-cols-3 gap-2">
                          <div className="bg-background/50 rounded-xl p-2.5 border border-border text-center">
                            <p className="text-[9px] text-muted-foreground uppercase tracking-wider">Timeframe</p>
                            <p className="text-xs font-bold text-foreground mt-0.5">{entry.timeframe ?? 'N/D'}</p>
                          </div>
                          <div className="bg-background/50 rounded-xl p-2.5 border border-border text-center">
                            <p className="text-[9px] text-muted-foreground uppercase tracking-wider">Img. Qual.</p>
                            <p className="text-xs font-bold text-foreground mt-0.5">{entry.imageQuality != null ? `${entry.imageQuality}%` : 'N/D'}</p>
                          </div>
                          <div className="bg-background/50 rounded-xl p-2.5 border border-border text-center">
                            <p className="text-[9px] text-muted-foreground uppercase tracking-wider">Candles</p>
                            <p className="text-xs font-bold text-foreground mt-0.5">{entry.candlesDetected ?? 'N/D'}</p>
                          </div>
                        </div>
                      )}

                      {entry.notes && !editing && (
                        <div className="bg-background/50 rounded-xl p-2.5 border border-border">
                          <p className="text-[9px] text-muted-foreground uppercase tracking-wider mb-1">Notas</p>
                          <p className="text-xs text-foreground leading-relaxed whitespace-pre-wrap">{entry.notes}</p>
                        </div>
                      )}

                      {editing && (
                        <div className="rounded-xl border border-border bg-card p-3 space-y-3">
                          <p className="text-xs font-semibold text-foreground">Editar resultado</p>

                          <div className="space-y-1.5">
                            <label className="text-[10px] text-muted-foreground uppercase tracking-wider font-medium">Resultado</label>
                            <div className="grid grid-cols-3 gap-2">
                              {([
                                { key: 'win', label: 'Lucro' },
                                { key: 'loss', label: 'Perda' },
                                { key: 'pending', label: 'Em aberto' },
                              ] as { key: Outcome; label: string }[]).map((o) => {
                                const active = draftOutcome === o.key
                                const activeClass =
                                  o.key === 'win'
                                    ? 'border-secondary/50 bg-secondary/15 text-secondary'
                                    : o.key === 'loss'
                                      ? 'border-destructive/50 bg-destructive/15 text-destructive'
                                      : 'border-foreground/30 bg-foreground/10 text-foreground/80'
                                return (
                                  <button
                                    key={o.key}
                                    onClick={() => setDraftOutcome(o.key)}
                                    className={`py-2 rounded-lg border text-xs font-semibold transition-all ${
                                      active ? activeClass : 'border-border text-muted-foreground hover:text-foreground'
                                    }`}
                                  >
                                    {o.label}
                                  </button>
                                )
                              })}
                            </div>
                          </div>

                          <div className="space-y-1.5">
                            <label className="text-[10px] text-muted-foreground uppercase tracking-wider font-medium">Valor (opcional)</label>
                            <input
                              value={draftValue}
                              onChange={(e) => setDraftValue(e.target.value)}
                              placeholder="Ex: +R$ 120,00"
                              className="w-full px-3 py-2 rounded-lg bg-input border border-border text-sm text-foreground placeholder:text-muted-foreground/50 outline-none focus:border-primary transition-colors"
                              type="text"
                            />
                          </div>

                          <div className="space-y-1.5">
                            <label className="text-[10px] text-muted-foreground uppercase tracking-wider font-medium">Notas (opcional)</label>
                            <textarea
                              value={draftNotes}
                              onChange={(e) => setDraftNotes(e.target.value)}
                              placeholder="Observações sobre a operação..."
                              className="w-full px-3 py-2 rounded-lg bg-input border border-border text-sm text-foreground placeholder:text-muted-foreground/50 outline-none focus:border-primary transition-colors resize-none min-h-[72px]"
                            />
                          </div>

                          <div className="flex gap-2">
                            <button
                              onClick={cancelEdit}
                              className="flex-1 py-2 rounded-lg border border-border text-sm font-medium text-muted-foreground hover:text-foreground transition-colors"
                            >
                              Cancelar
                            </button>
                            <button
                              onClick={() => saveEdit(entry.id)}
                              className="flex-1 py-2 rounded-lg nexus-gradient-btn text-primary-foreground text-sm font-bold hover:opacity-90 transition-all"
                            >
                              Salvar
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )
            })
          )}
        </div>
      </div>
    </div>
  )
}

function MetricBox({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl border border-border bg-background/40 p-2">
      <p className="text-[9px] text-muted-foreground uppercase tracking-wider">{label}</p>
      <p className="text-sm font-bold text-foreground mt-0.5">{value}</p>
    </div>
  )
}

function BreakdownTable({
  title,
  data,
}: {
  title: string
  data: Record<string, { total: number; wins: number; losses: number; winRate: number | null; expectancy: number | null; profitFactor: number | null }>
}) {
  const entries = Object.entries(data)
  if (entries.length === 0) return null
  return (
    <div className="rounded-xl border border-border bg-background/40 p-2">
      <p className="text-[10px] font-semibold text-foreground mb-1">{title}</p>
      <div className="space-y-1">
        {entries.map(([k, v]) => (
          <div key={k} className="flex items-center justify-between gap-2 text-[10px] text-muted-foreground">
            <span className="truncate">{k}</span>
            <span className="shrink-0">
              {v.wins}/{v.losses} ({v.winRate !== null ? `${v.winRate.toFixed(1)}%` : 'N/D'}) • PF {v.profitFactor != null && Number.isFinite(v.profitFactor) ? v.profitFactor.toFixed(2) : 'N/D'}
            </span>
          </div>
        ))}
      </div>
    </div>
  )
}

function BarChartEmptyIcon() {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width="24"
      height="24"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      className="w-8 h-8 text-muted-foreground/40"
      aria-hidden="true"
    >
      <path d="M3 3v16a2 2 0 0 0 2 2h16" />
      <path d="M18 17V9" />
      <path d="M13 17V5" />
      <path d="M8 17v-3" />
    </svg>
  )
}
