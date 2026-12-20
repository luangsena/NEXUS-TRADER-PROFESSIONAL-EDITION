import type { AnalysisResult, BacktestStats, BlockCode, Direction, ExecutionProfile, ChartExtraction, Candle, RiskProfile, UserContext } from './types'
import type { HistoryEntry } from '../../types'
import { classifyBlockReasons } from './blockCodes'

/**
 * Backtest / performance structure.
 *
 * Uses real user-recorded outcomes (win/loss) stored locally.
 * No simulated performance is generated.
 */

export interface AnalysisAuditRecord {
  id: string
  createdAt: string
  /** 21.1: metadados completos */
  asset: string | null
  timeframe: string
  marketType: string
  signal: string
  direction: string
  /** Horários */
  signalTime: string
  entryTime: string | null
  expirationTime: string | null
  expirationSeconds: number | null
  /** Preços / financeiro */
  entryPrice: number | null
  exitPrice: number | null
  payoutPercent: number | null
  netResult: number | null
  resultUnit: 'R' | 'currency' | 'percent' | 'points'
  /** Qualidade / decisão */
  setupQuality: number
  setupQualityScore?: number
  heuristicDirectionScore?: number
  calibratedProbability?: number | null
  statisticalProbability: number | null
  confluenceScore: number | null
  regime: string | null
  setupName: string | null
  signalReason: string
  blockReasons: string[]
  blockCodes?: BlockCode[]
  /** Contexto */
  imageQuality: number
  candlesDetected: number
  engineVersion?: string | null
  schemaVersion?: string | null
  executionProfile?: ExecutionProfile | null
  userContext?: UserContext | null
  /** Especialistas */
  specialists: {
    id: string
    name: string
    status: string
    direction: string
    technicalConfidence: number
    dataQuality: number
  }[]
  consensusReasons: string[]
  /** Resultado */
  outcome: 'pending' | 'win' | 'loss'
  /** 21.3: direção real e separação direcional/financeiro */
  actualDirection?: Direction | 'DOJI' | null
  directionalHit?: boolean | null
  financialHit?: boolean | null
  mae?: number | null
  mfe?: number | null
  notes: string
}

const AUDIT_KEY = 'nexus-trader-analysis-audit-v1'
const MIN_SAMPLE_DEFAULT = 30

function hasLocalStorage(): boolean {
  try {
    if (typeof localStorage === 'undefined' || !localStorage) return false
    // Node 26+ exposes a broken localStorage global without --localstorage-file.
    const k = '__nexus_ls_probe__'
    localStorage.setItem(k, '1')
    localStorage.removeItem(k)
    return true
  } catch {
    return false
  }
}

function safeReadStorage(key: string): string | null {
  if (!hasLocalStorage()) return null
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}

function safeWriteStorage(key: string, value: string): void {
  if (!hasLocalStorage()) return
  try {
    localStorage.setItem(key, value)
  } catch {
    // noop (Node/private mode/quota)
  }
}

function toNumberOrNull(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null
}

function clamp(n: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, n))
}

function round2(n: number): number {
  return Math.round(n * 100) / 100
}

function avg(nums: number[]): number | null {
  if (!nums.length) return null
  return nums.reduce((a, b) => a + b, 0) / nums.length
}

function computeStreakLosses(outcomes: Array<'win' | 'loss'>): number {
  let max = 0
  let cur = 0
  for (const o of outcomes) {
    if (o === 'loss') {
      cur += 1
      if (cur > max) max = cur
    } else {
      cur = 0
    }
  }
  return max
}

export function loadAuditRecords(): AnalysisAuditRecord[] {
  try {
    const raw = safeReadStorage(AUDIT_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? (parsed as AnalysisAuditRecord[]) : []
  } catch {
    return []
  }
}

export function saveAuditRecords(records: AnalysisAuditRecord[]): void {
  safeWriteStorage(AUDIT_KEY, JSON.stringify(records))
}

export interface AppendAuditOptions {
  asset?: string | null
  userContext?: UserContext | null
  payoutPercent?: number | null
  entryPrice?: number | null
  exitPrice?: number | null
  netResult?: number | null
  resultUnit?: AnalysisAuditRecord['resultUnit']
  mae?: number | null
  mfe?: number | null
  notes?: string
}

export function appendAuditRecord(result: AnalysisResult, assetOrOptions: string | AppendAuditOptions = ''): AnalysisAuditRecord[] {
  const opts: AppendAuditOptions = typeof assetOrOptions === 'string' ? { asset: assetOrOptions } : (assetOrOptions || {})
  const uc = opts.userContext ?? result.userContext ?? null
  const resolvedAsset = opts.asset ?? uc?.asset ?? result.extraction ? (uc?.asset ?? '') : ''
  const payoutPercent = toNumberOrNull(opts.payoutPercent) ?? toNumberOrNull(uc?.payout)
  const regime = (result.specialists.find(s => s.id === 'regime')?.meta as any)?.regimeLabel
    ?? (result.diagnostics?.marketState ?? null)

  const record: AnalysisAuditRecord = {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    createdAt: result.generatedAt,
    asset: (resolvedAsset ?? '').trim() || null,
    timeframe: String(uc?.timeframe ?? result.timeframe ?? 'UNKNOWN'),
    marketType: String(uc?.marketType ?? result.marketType ?? 'unknown'),
    signal: result.signal,
    direction: result.direction,
    signalTime: result.entryTime || result.generatedAt,
    entryTime: null,
    expirationTime: null,
    expirationSeconds: toNumberOrNull(result.consensus.expirationSeconds),
    entryPrice: toNumberOrNull(opts.entryPrice),
    exitPrice: toNumberOrNull(opts.exitPrice),
    payoutPercent,
    netResult: toNumberOrNull(opts.netResult),
    resultUnit: opts.resultUnit ?? 'R',
    setupQuality: result.consensus.setupQuality,
    setupQualityScore: result.setupQualityScore ?? result.consensus.setupQuality,
    heuristicDirectionScore: result.heuristicDirectionScore ?? (result.consensus.direction === 'WAIT' ? 0 : result.consensus.setupQuality),
    calibratedProbability: result.calibratedProbability ?? result.consensus.statisticalProbability ?? null,
    statisticalProbability: result.consensus.statisticalProbability,
    confluenceScore: toNumberOrNull(result.confluence?.score ?? result.consensus.supportScore),
    regime: typeof regime === 'string' ? regime : null,
    setupName: typeof (result.consensus.audit as any)?.playbooksDetected?.[0] === 'string'
      ? (result.consensus.audit as any).playbooksDetected[0]
      : (result.consensus.reasons?.[0] ?? null),
    signalReason: result.consensus.reasons?.[0] ?? result.recommendation ?? '',
    blockReasons: [...(result.consensus.blockReasons || [])],
    blockCodes: result.consensus.blockCodes ?? classifyBlockReasons(result.consensus.blockReasons),
    imageQuality: result.imageQuality,
    candlesDetected: result.extraction.candlesDetected,
    engineVersion: result.engineVersion ?? null,
    schemaVersion: result.schemaVersion ?? null,
    executionProfile: result.executionProfile ?? null,
    userContext: uc,
    specialists: result.specialists.map((s) => ({
      id: s.id,
      name: s.name,
      status: s.status,
      direction: s.direction,
      technicalConfidence: s.technicalConfidence,
      dataQuality: s.dataQuality,
    })),
    consensusReasons: [...(result.consensus.reasons || [])],
    outcome: 'pending',
    actualDirection: null,
    directionalHit: null,
    financialHit: null,
    mae: toNumberOrNull(opts.mae),
    mfe: toNumberOrNull(opts.mfe),
    notes: opts.notes ?? '',
  }
  const next = [record, ...loadAuditRecords()].slice(0, 500)
  saveAuditRecords(next)
  return next
}

export function updateAuditRecord(id: string, patch: Partial<AnalysisAuditRecord>): AnalysisAuditRecord[] {
  const next = loadAuditRecords().map((r) => {
    if (r.id !== id) return r
    const merged = { ...r, ...patch }
    // recompute directional/financial hits when possible
    if (merged.actualDirection && merged.direction && merged.direction !== 'WAIT') {
      if (merged.actualDirection === 'DOJI') {
        merged.directionalHit = false
      } else {
        merged.directionalHit = merged.actualDirection === merged.direction
      }
    }
    if (merged.outcome === 'win') merged.financialHit = true
    else if (merged.outcome === 'loss') merged.financialHit = false
    else merged.financialHit = null
    return merged
  })
  saveAuditRecords(next)
  return next
}

export interface BacktestFilters {
  engineVersion?: string
  timeframe?: string
  asset?: string
  marketType?: string
  regime?: string
  setupName?: string
  minSampleSize?: number
}

function entryDirection(entry: HistoryEntry): Direction {
  if (entry.direction) return entry.direction
  if (entry.signal === 'BUY') return 'CALL'
  if (entry.signal === 'SELL') return 'PUT'
  return 'WAIT'
}

function resultPayout(entry: HistoryEntry, fallbackPayout: number): number {
  const p = toNumberOrNull(entry.payoutPercent)
  if (p == null) return fallbackPayout
  // aceita 0.87 ou 87
  return p > 1 ? p / 100 : p
}

function computeGroupMetrics(items: HistoryEntry[], payoutFallback: number) {
  const total = items.length
  const wins = items.filter((e) => e.outcome === 'win').length
  const losses = items.filter((e) => e.outcome === 'loss').length
  const decided = wins + losses
  let pnl = 0
  let grossWin = 0
  let grossLoss = 0
  let winSum = 0
  let lossSum = 0
  const decidedOutcomes: Array<'win' | 'loss'> = []
  for (const e of items) {
    if (e.outcome !== 'win' && e.outcome !== 'loss') continue
    decidedOutcomes.push(e.outcome)
    const payout = resultPayout(e, payoutFallback)
    if (e.outcome === 'win') {
      pnl += payout
      grossWin += payout
      winSum += payout
    } else {
      pnl -= 1
      grossLoss += 1
      lossSum += 1
    }
  }
  const winRate = decided > 0 ? (wins / decided) * 100 : null
  const expectancy = decided > 0 ? pnl / decided : null
  const profitFactor = grossLoss > 0 ? grossWin / grossLoss : (grossWin > 0 ? Infinity : null)
  return { total, wins, losses, winRate, expectancy, profitFactor, decided, pnl, grossWin, grossLoss, winSum, lossSum, decidedOutcomes }
}

function buildBreakdown(groups: Record<string, HistoryEntry[]>, payoutFallback: number) {
  const out: Record<string, { total: number; wins: number; losses: number; winRate: number | null; expectancy: number | null; profitFactor: number | null }> = {}
  for (const [k, items] of Object.entries(groups)) {
    const m = computeGroupMetrics(items, payoutFallback)
    out[k] = { total: m.total, wins: m.wins, losses: m.losses, winRate: m.winRate, expectancy: m.expectancy, profitFactor: m.profitFactor }
  }
  return out
}

export function computeBacktestStats(entries: HistoryEntry[], filters: BacktestFilters = {}): BacktestStats {
  const minSample = Math.max(1, Number(filters.minSampleSize ?? MIN_SAMPLE_DEFAULT))
  const filtered = entries.filter((e) => {
    if (filters.engineVersion && (e.engineVersion ?? '') !== filters.engineVersion) return false
    if (filters.timeframe && (e.timeframe ?? 'UNKNOWN') !== filters.timeframe) return false
    if (filters.asset && (e.asset ?? '') !== filters.asset) return false
    if (filters.marketType && (e.marketType ?? 'unknown') !== filters.marketType) return false
    if (filters.regime && (e.regime ?? '') !== filters.regime) return false
    if (filters.setupName && (e.setupName ?? '') !== filters.setupName) return false
    return true
  })

  const total = filtered.length
  const wins = filtered.filter((e) => e.outcome === 'win').length
  const losses = filtered.filter((e) => e.outcome === 'loss').length
  const pending = filtered.filter((e) => e.outcome === 'pending').length
  const decided = wins + losses
  const winRate = decided > 0 ? (wins / decided) * 100 : null

  const calls = filtered.filter((e) => entryDirection(e) === 'CALL').length
  const puts = filtered.filter((e) => entryDirection(e) === 'PUT').length
  const waits = filtered.filter((e) => entryDirection(e) === 'WAIT').length

  const setupQualities = filtered.map((e) => e.setupQuality ?? e.confidence).filter((v) => typeof v === 'number') as number[]
  const avgSetupQuality = setupQualities.length ? setupQualities.reduce((a, b) => a + b, 0) / setupQualities.length : null

  const payoutFallback = 0.8
  let equity = 0
  let peak = 0
  let maxDd = 0
  let grossWin = 0
  let grossLoss = 0
  let winSum = 0
  let lossSum = 0
  const decidedOutcomes: Array<'win' | 'loss'> = []
  for (const e of filtered.filter((x) => x.outcome === 'win' || x.outcome === 'loss')) {
    const payout = resultPayout(e, payoutFallback)
    decidedOutcomes.push(e.outcome as 'win' | 'loss')
    if (e.outcome === 'win') {
      equity += payout
      grossWin += payout
      winSum += payout
    } else {
      equity -= 1
      grossLoss += 1
      lossSum += 1
    }
    if (equity > peak) peak = equity
    const dd = peak - equity
    if (dd > maxDd) maxDd = dd
  }
  const expectancy = decided > 0 ? equity / decided : null
  const drawdown = decided > 0 ? maxDd : null
  const profitFactor = grossLoss > 0 ? grossWin / grossLoss : (grossWin > 0 ? Infinity : null)
  const payoffAverage = lossSum > 0 ? (winSum / Math.max(1, wins)) / (lossSum / Math.max(1, losses)) : (winSum > 0 ? Infinity : null)
  const maxLossStreak = computeStreakLosses(decidedOutcomes)

  // 21.3: acerto direcional vs resultado financeiro
  const directionalDecided = filtered.filter((e) => (e.outcome === 'win' || e.outcome === 'loss') && (e.directionalHit === true || e.directionalHit === false))
  const directionalHits = directionalDecided.filter((e) => e.directionalHit === true).length
  const directionalAccuracy = directionalDecided.length > 0 ? (directionalHits / directionalDecided.length) * 100 : winRate
  const financialWinRate = winRate

  const maeValues = filtered.map((e) => toNumberOrNull(e.mae)).filter((v): v is number => v != null)
  const mfeValues = filtered.map((e) => toNumberOrNull(e.mfe)).filter((v): v is number => v != null)

  const byTimeframe = buildBreakdown(groupBy(filtered, (e) => e.timeframe ?? 'UNKNOWN'), payoutFallback)
  const bySignal = buildBreakdown(groupBy(filtered, (e) => entryDirection(e)), payoutFallback)
  const byAsset = buildBreakdown(groupBy(filtered, (e) => e.asset || 'NÃO INFORMADO'), payoutFallback)
  const byMarketType = buildBreakdown(groupBy(filtered, (e) => e.marketType ?? 'unknown'), payoutFallback)
  const byRegime = buildBreakdown(groupBy(filtered, (e) => e.regime ?? 'UNKNOWN'), payoutFallback)
  const bySetup = buildBreakdown(groupBy(filtered, (e) => e.setupName ?? 'UNKNOWN'), payoutFallback)
  const byEngineVersion = buildBreakdown(groupBy(filtered, (e) => e.engineVersion ?? 'unknown'), payoutFallback)

  // Calibration metrics only when a real statistical probability exists.
  const probEntries = filtered.filter((e) => (e.outcome === 'win' || e.outcome === 'loss') && typeof e.statisticalProbability === 'number')
  let brierScore: number | null = null
  let logLoss: number | null = null
  let calibrationNote: string | undefined
  if (probEntries.length >= 10) {
    let brierSum = 0
    let logSum = 0
    for (const e of probEntries) {
      const p = clamp(Number(e.statisticalProbability), 0.001, 0.999)
      const y = e.outcome === 'win' ? 1 : 0
      brierSum += (p - y) * (p - y)
      logSum += -(y * Math.log(p) + (1 - y) * Math.log(1 - p))
    }
    brierScore = brierSum / probEntries.length
    logLoss = logSum / probEntries.length
    calibrationNote = `Métricas de calibração calculadas com ${probEntries.length} previsões com probabilidade estatística real.`
  } else if (probEntries.length > 0) {
    calibrationNote = `Amostra insuficiente para calibração estatística (${probEntries.length} com probabilidade estatística; mínimo recomendado 10).`
  } else {
    calibrationNote = 'Sem probabilidade estatística registrada para calcular Brier/LogLoss. Setup quality não é probabilidade calibrada.'
  }

  const sampleSufficient = decided >= minSample
  const sampleWarning = sampleSufficient
    ? null
    : `Amostra insuficiente: ${decided} operações decididas (mínimo recomendado: ${minSample}).`

  return {
    total,
    wins,
    losses,
    pending,
    winRate,
    directionalAccuracy,
    financialWinRate,
    calls,
    puts,
    waits,
    avgSetupQuality,
    expectancy,
    payoffAverage: payoffAverage == null || !Number.isFinite(payoffAverage) ? null : payoffAverage,
    profitFactor: profitFactor == null || !Number.isFinite(profitFactor) ? null : profitFactor,
    drawdown,
    maxLossStreak,
    avgMAE: avg(maeValues),
    avgMFE: avg(mfeValues),
    byTimeframe,
    bySignal,
    byAsset,
    byMarketType,
    byRegime,
    bySetup,
    byEngineVersion,
    brierScore,
    logLoss,
    calibrationNote,
    sampleSize: decided,
    minimumSampleSize: minSample,
    sampleSufficient,
    sampleWarning,
    payoutAssumption: payoutFallback,
    note: sampleSufficient
      ? 'Métricas calculadas com base em resultados registrados localmente. Não representam garantia futura.'
      : 'Amostra insuficiente para conclusão estatística robusta. Registre mais operações com resultado real.',
  }
}

function groupBy<T>(items: T[], keyFn: (item: T) => string): Record<string, T[]> {
  const out: Record<string, T[]> = {}
  for (const item of items) {
    const k = keyFn(item) || 'UNKNOWN'
    out[k] ??= []
    out[k].push(item)
  }
  return out
}

/** 21.5: filtra entradas por versão do motor para comparação. */
export function filterEntriesByEngineVersion(entries: HistoryEntry[], engineVersion: string): HistoryEntry[] {
  return entries.filter((e) => (e.engineVersion ?? '') === engineVersion)
}

/** 21.4: exporta histórico/auditoria para JSON. */
export function exportAuditRecordsJson(records: AnalysisAuditRecord[] = loadAuditRecords()): string {
  return JSON.stringify({
    schema: 'nexus-audit-export-v1',
    exportedAt: new Date().toISOString(),
    count: records.length,
    records,
  }, null, 2)
}

/** 21.4: importa JSON exportado (round-trip sem perda). */
export function importAuditRecordsJson(json: string): { ok: true; records: AnalysisAuditRecord[]; imported: number } | { ok: false; error: string } {
  try {
    const parsed = JSON.parse(json)
    const records = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.records) ? parsed.records : null
    if (!records) return { ok: false, error: 'JSON inválido: campo records não encontrado.' }
    const sanitized = records.filter((r: any) => r && typeof r === 'object' && typeof r.id === 'string')
    saveAuditRecords(sanitized)
    return { ok: true, records: sanitized, imported: sanitized.length }
  } catch (e: any) {
    return { ok: false, error: e?.message || 'Falha ao importar JSON.' }
  }
}

function csvEscape(value: unknown): string {
  const s = value == null ? '' : String(value)
  if (/[",\n;]/.test(s)) return `"${s.replace(/"/g, '""')}"`
  return s
}

/** 21.4: exporta CSV para análise externa. */
export function exportAuditRecordsCsv(records: AnalysisAuditRecord[] = loadAuditRecords()): string {
  const headers = [
    'id', 'createdAt', 'asset', 'timeframe', 'marketType', 'signal', 'direction', 'signalTime', 'entryTime', 'expirationTime', 'expirationSeconds',
    'entryPrice', 'exitPrice', 'payoutPercent', 'netResult', 'resultUnit', 'setupQuality', 'heuristicDirectionScore', 'calibratedProbability',
    'confluenceScore', 'regime', 'setupName', 'signalReason', 'blockReasons', 'blockCodes', 'imageQuality', 'candlesDetected', 'engineVersion', 'schemaVersion',
    'executionProfile', 'outcome', 'actualDirection', 'directionalHit', 'financialHit', 'mae', 'mfe', 'notes',
  ]
  const rows = records.map((r) => headers.map((h) => {
    const v = (r as any)[h]
    if (Array.isArray(v)) return csvEscape(v.join('|'))
    if (v && typeof v === 'object') return csvEscape(JSON.stringify(v))
    return csvEscape(v)
  }).join(','))
  return [headers.join(','), ...rows].join('\n')
}

/** 21.4: importa CSV exportado por esta função (round-trip básico). */
export function importAuditRecordsCsv(csv: string): { ok: true; records: AnalysisAuditRecord[]; imported: number } | { ok: false; error: string } {
  try {
    const lines = csv.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n').filter((l) => l.trim().length > 0)
    if (lines.length < 2) return { ok: false, error: 'CSV vazio ou sem dados.' }
    const headers = parseCsvLine(lines[0])
    const records: AnalysisAuditRecord[] = []
    for (let i = 1; i < lines.length; i++) {
      const cols = parseCsvLine(lines[i])
      const obj: any = {}
      headers.forEach((h, idx) => { obj[h] = cols[idx] ?? '' })
      // tipos básicos
      obj.expirationSeconds = obj.expirationSeconds === '' ? null : Number(obj.expirationSeconds)
      obj.entryPrice = obj.entryPrice === '' ? null : Number(obj.entryPrice)
      obj.exitPrice = obj.exitPrice === '' ? null : Number(obj.exitPrice)
      obj.payoutPercent = obj.payoutPercent === '' ? null : Number(obj.payoutPercent)
      obj.netResult = obj.netResult === '' ? null : Number(obj.netResult)
      obj.setupQuality = Number(obj.setupQuality || 0)
      obj.heuristicDirectionScore = obj.heuristicDirectionScore === '' ? undefined : Number(obj.heuristicDirectionScore)
      obj.calibratedProbability = obj.calibratedProbability === '' ? null : Number(obj.calibratedProbability)
      obj.confluenceScore = obj.confluenceScore === '' ? null : Number(obj.confluenceScore)
      obj.imageQuality = Number(obj.imageQuality || 0)
      obj.candlesDetected = Number(obj.candlesDetected || 0)
      obj.directionalHit = obj.directionalHit === '' ? null : obj.directionalHit === 'true'
      obj.financialHit = obj.financialHit === '' ? null : obj.financialHit === 'true'
      obj.mae = obj.mae === '' ? null : Number(obj.mae)
      obj.mfe = obj.mfe === '' ? null : Number(obj.mfe)
      obj.blockReasons = obj.blockReasons ? String(obj.blockReasons).split('|').filter(Boolean) : []
      obj.blockCodes = obj.blockCodes ? String(obj.blockCodes).split('|').filter(Boolean) : []
      obj.consensusReasons = []
      obj.specialists = []
      if (obj.id) records.push(obj as AnalysisAuditRecord)
    }
    saveAuditRecords(records)
    return { ok: true, records, imported: records.length }
  } catch (e: any) {
    return { ok: false, error: e?.message || 'Falha ao importar CSV.' }
  }
}

function parseCsvLine(line: string): string[] {
  const out: string[] = []
  let cur = ''
  let inQuotes = false
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]
    if (inQuotes) {
      if (ch === '"' && line[i + 1] === '"') { cur += '"'; i++; continue }
      if (ch === '"') { inQuotes = false; continue }
      cur += ch
      continue
    }
    if (ch === '"') { inQuotes = true; continue }
    if (ch === ',') { out.push(cur); cur = ''; continue }
    cur += ch
  }
  out.push(cur)
  return out
}


// ---------------------------------------------------------------------------
// 17.4: Backtest específico da projeção do PRÓXIMO CANDLE (relatório separado)
// Mede acerto de direção do próximo candle por regime/TF. Sem simulação.
// ---------------------------------------------------------------------------

export interface NextCandleBacktestRecord {
  id: string
  createdAt: string
  timeframe: string
  marketType: string
  regimeLabel: string | null
  bias: 'CALL' | 'PUT' | 'WAIT'
  actionableDirection: 'CALL' | 'PUT' | 'WAIT'
  confidence: number
  triggerConfirmed: boolean
  /** Resultado real do próximo candle (preenchido pelo usuário/integração). */
  actualDirection: 'CALL' | 'PUT' | 'DOJI' | 'pending'
  /** Se a projeção acertou a direção real (null quando pending/sem direção). */
  hit: boolean | null
  notes?: string
}

export interface NextCandleBacktestReport {
  total: number
  decided: number
  pending: number
  hits: number
  misses: number
  hitRate: number | null
  byTimeframe: Record<string, { total: number; decided: number; hits: number; misses: number; hitRate: number | null }>
  byRegime: Record<string, { total: number; decided: number; hits: number; misses: number; hitRate: number | null }>
  byBias: Record<string, { total: number; decided: number; hits: number; misses: number; hitRate: number | null }>
  note: string
}

const NEXT_CANDLE_AUDIT_KEY = 'nexus-trader-next-candle-audit-v1'

export function loadNextCandleBacktestRecords(): NextCandleBacktestRecord[] {
  try {
    const raw = safeReadStorage(NEXT_CANDLE_AUDIT_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? (parsed as NextCandleBacktestRecord[]) : []
  } catch {
    return []
  }
}

export function saveNextCandleBacktestRecords(records: NextCandleBacktestRecord[]): void {
  safeWriteStorage(NEXT_CANDLE_AUDIT_KEY, JSON.stringify(records))
}

export function appendNextCandleBacktestRecord(result: AnalysisResult): NextCandleBacktestRecord[] {
  const proj: any = (result as any).nextCandleProjection
  const regime = (result.specialists.find(s => s.id === 'regime')?.meta as any)?.regimeLabel ?? null
  const rec: NextCandleBacktestRecord = {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    createdAt: result.generatedAt,
    timeframe: result.timeframe,
    marketType: result.marketType,
    regimeLabel: typeof regime === 'string' ? regime : null,
    bias: (proj?.bias ?? proj?.direction ?? 'WAIT') as any,
    actionableDirection: (proj?.direction ?? 'WAIT') as any,
    confidence: Number(proj?.confidence ?? 0),
    triggerConfirmed: !!proj?.triggerConfirmed,
    actualDirection: 'pending',
    hit: null,
  }
  const next = [rec, ...loadNextCandleBacktestRecords()].slice(0, 500)
  saveNextCandleBacktestRecords(next)
  return next
}

export function resolveNextCandleBacktestRecord(id: string, actualDirection: 'CALL' | 'PUT' | 'DOJI'): NextCandleBacktestRecord[] {
  const records = loadNextCandleBacktestRecords()
  const next = records.map((r) => {
    if (r.id !== id) return r
    const predicted = r.bias !== 'WAIT' ? r.bias : r.actionableDirection
    const hit = predicted === 'WAIT' ? null : (actualDirection === 'DOJI' ? false : predicted === actualDirection)
    return { ...r, actualDirection, hit }
  })
  saveNextCandleBacktestRecords(next)
  return next
}

export function computeNextCandleBacktestReport(records: NextCandleBacktestRecord[]): NextCandleBacktestReport {
  const total = records.length
  const decidedRows = records.filter(r => r.actualDirection !== 'pending')
  const pending = total - decidedRows.length
  const evaluable = decidedRows.filter(r => r.hit !== null)
  const hits = evaluable.filter(r => r.hit === true).length
  const misses = evaluable.filter(r => r.hit === false).length
  const decided = evaluable.length
  const hitRate = decided > 0 ? (hits / decided) * 100 : null

  const byTimeframe: NextCandleBacktestReport['byTimeframe'] = {}
  const byRegime: NextCandleBacktestReport['byRegime'] = {}
  const byBias: NextCandleBacktestReport['byBias'] = {}

  const add = (bucket: Record<string, { total: number; decided: number; hits: number; misses: number; hitRate: number | null }>, key: string, r: NextCandleBacktestRecord) => {
    bucket[key] ??= { total: 0, decided: 0, hits: 0, misses: 0, hitRate: null }
    bucket[key].total++
    if (r.hit === true) { bucket[key].decided++; bucket[key].hits++ }
    else if (r.hit === false) { bucket[key].decided++; bucket[key].misses++ }
  }

  for (const r of records) {
    add(byTimeframe, r.timeframe || 'UNKNOWN', r)
    add(byRegime, r.regimeLabel || 'UNKNOWN', r)
    add(byBias, r.bias || 'WAIT', r)
  }
  for (const b of [byTimeframe, byRegime, byBias]) {
    for (const k of Object.keys(b)) {
      const g = b[k]
      g.hitRate = g.decided > 0 ? (g.hits / g.decided) * 100 : null
    }
  }

  return {
    total,
    decided,
    pending,
    hits,
    misses,
    hitRate,
    byTimeframe,
    byRegime,
    byBias,
    note: decided < 20
      ? 'Amostra insuficiente para conclusão robusta. Registre o resultado real do próximo candle para validar a projeção.'
      : 'Relatório separado da projeção do próximo candle, calculado com resultados reais registrados (sem simulação).',
  }
}


// ---------------------------------------------------------------------------
// 21.7: Simulação offline (quando houver OHLC real) - replay determinístico.
// ---------------------------------------------------------------------------

export interface OfflineBacktestInputCandle {
  open: number
  high: number
  low: number
  close: number
  timestamp?: number | string
  volume?: number
}

export interface OfflineBacktestOptions {
  timeframe?: 'M1' | 'M5' | 'M15' | 'UNKNOWN'
  marketType?: 'standard' | 'otc' | 'unknown'
  payoutPercent?: number
  windowSize?: number
  step?: number
  riskProfile?: RiskProfile
  executionProfile?: ExecutionProfile
  asset?: string | null
  /** 23.2: injetar runner para evitar acoplamento/ciclo. */
  runner: (input: { extraction: ChartExtraction; candles: Candle[]; options?: { riskProfile?: RiskProfile; executionProfile?: ExecutionProfile; userContext?: UserContext } }) => Promise<AnalysisResult>
}

export interface OfflineBacktestTrade {
  index: number
  timestamp?: number | string
  direction: Direction
  actualDirection: 'CALL' | 'PUT' | 'DOJI'
  outcome: 'win' | 'loss' | 'push' | 'skipped'
  payoutPercent: number
  netResult: number
  setupQuality: number
  reason: string
  regime?: string | null
}

export interface OfflineBacktestReport {
  totalBars: number
  evaluated: number
  wins: number
  losses: number
  pushes: number
  skipped: number
  winRate: number | null
  directionalAccuracy: number | null
  expectancy: number | null
  profitFactor: number | null
  maxDrawdown: number | null
  maxLossStreak: number
  byRegime: Record<string, { total: number; wins: number; losses: number; winRate: number | null; expectancy: number | null }>
  trades: OfflineBacktestTrade[]
  reproducible: true
  note: string
}

function toSyntheticCandle(c: OfflineBacktestInputCandle, index: number): Candle {
  const open = Number(c.open)
  const close = Number(c.close)
  const high = Math.max(Number(c.high), open, close)
  const low = Math.min(Number(c.low), open, close)
  const range = Math.max(high - low, 0.0000001)
  const body = Math.abs(close - open)
  const color: Candle['color'] = Math.abs(close - open) < range * 0.1 ? 'doji' : (close >= open ? 'green' : 'red')
  return {
    index,
    x: index,
    open,
    high,
    low,
    close,
    bodyTop: Math.max(open, close),
    bodyBottom: Math.min(open, close),
    wickTop: high,
    wickBottom: low,
    color,
    range,
    body,
    upperWick: high - Math.max(open, close),
    lowerWick: Math.min(open, close) - low,
    possiblyForming: false,
  }
}

function buildSyntheticExtraction(candles: Candle[], timeframe: OfflineBacktestOptions['timeframe'], marketType: OfflineBacktestOptions['marketType']): ChartExtraction {
  const highs = candles.map(c => c.high)
  const lows = candles.map(c => c.low)
  const priceMax = highs.length ? Math.max(...highs) : 1
  const priceMin = lows.length ? Math.min(...lows) : 0
  return {
    ok: candles.length >= 10,
    imageWidth: 1280,
    imageHeight: 720,
    chartArea: { x: 0, y: 0, width: 1280, height: 720 },
    candles,
    priceMin,
    priceMax,
    scale: 'axis-estimated',
    timeframe: timeframe ?? 'UNKNOWN',
    timeframeReason: 'Timeframe informado pela simulação offline (OHLC real).',
    asset: null,
    marketType: marketType ?? 'unknown',
    qualityScore: 100,
    qualityIssues: [],
    notes: ['Extração sintética gerada a partir de OHLC real para replay determinístico.'],
  }
}

function actualDirectionFromCandle(c: OfflineBacktestInputCandle): 'CALL' | 'PUT' | 'DOJI' {
  if (c.close > c.open) return 'CALL'
  if (c.close < c.open) return 'PUT'
  return 'DOJI'
}

export async function simulateOfflineBacktest(inputCandles: OfflineBacktestInputCandle[], options: OfflineBacktestOptions): Promise<OfflineBacktestReport> {
  const windowSize = Math.max(30, Math.floor(options.windowSize ?? 80))
  const step = Math.max(1, Math.floor(options.step ?? 1))
  const payoutPercent = typeof options.payoutPercent === 'number' ? options.payoutPercent : 80
  const payout = payoutPercent > 1 ? payoutPercent / 100 : payoutPercent
  const trades: OfflineBacktestTrade[] = []

  let wins = 0
  let losses = 0
  let pushes = 0
  let skipped = 0
  let equity = 0
  let peak = 0
  let maxDrawdown = 0
  let grossWin = 0
  let grossLoss = 0
  const lossStreakOutcomes: Array<'win' | 'loss'> = []
  const byRegime: OfflineBacktestReport['byRegime'] = {}

  for (let end = windowSize; end < inputCandles.length; end += step) {
    const window = inputCandles.slice(end - windowSize, end)
    const next = inputCandles[end]
    const synthetic = window.map(toSyntheticCandle)
    const extraction = buildSyntheticExtraction(synthetic, options.timeframe, options.marketType)

    const result = await options.runner({
      extraction,
      candles: synthetic,
      options: {
        riskProfile: options.riskProfile ?? 'conservador',
        executionProfile: options.executionProfile ?? 'completo',
        userContext: {
          asset: options.asset ?? null,
          timeframe: options.timeframe ?? 'UNKNOWN',
          marketType: options.marketType ?? 'unknown',
          payout: payoutPercent,
        },
      },
    })

    const dir = result.consensus.direction
    const actual = actualDirectionFromCandle(next)
    let outcome: OfflineBacktestTrade['outcome'] = 'skipped'
    let netResult = 0

    if (dir === 'WAIT') {
      skipped++
      outcome = 'skipped'
    } else if (actual === 'DOJI') {
      pushes++
      outcome = 'push'
      netResult = 0
    } else if (dir === actual) {
      wins++
      outcome = 'win'
      netResult = payout
      equity += payout
      grossWin += payout
      lossStreakOutcomes.push('win')
    } else {
      losses++
      outcome = 'loss'
      netResult = -1
      equity -= 1
      grossLoss += 1
      lossStreakOutcomes.push('loss')
    }

    if (equity > peak) peak = equity
    const dd = peak - equity
    if (dd > maxDrawdown) maxDrawdown = dd

    const regime = (result.specialists.find(s => s.id === 'regime')?.meta as any)?.regimeLabel ?? 'UNKNOWN'
    const regimeKey = String(regime || 'UNKNOWN')
    byRegime[regimeKey] ??= { total: 0, wins: 0, losses: 0, winRate: null, expectancy: null }
    const g = byRegime[regimeKey]
    if (outcome !== 'skipped') {
      g.total++
      if (outcome === 'win') g.wins++
      if (outcome === 'loss') g.losses++
    }

    trades.push({
      index: end,
      timestamp: next.timestamp,
      direction: dir,
      actualDirection: actual,
      outcome,
      payoutPercent,
      netResult,
      setupQuality: result.consensus.setupQuality,
      reason: result.consensus.reasons?.[0] ?? '',
      regime: regimeKey,
    })
  }

  for (const g of Object.values(byRegime)) {
    const d = g.wins + g.losses
    g.winRate = d > 0 ? (g.wins / d) * 100 : null
    const pnl = g.wins * payout - g.losses
    g.expectancy = d > 0 ? pnl / d : null
  }

  const evaluated = wins + losses
  return {
    totalBars: inputCandles.length,
    evaluated,
    wins,
    losses,
    pushes,
    skipped,
    winRate: evaluated > 0 ? (wins / evaluated) * 100 : null,
    directionalAccuracy: evaluated > 0 ? (wins / evaluated) * 100 : null,
    expectancy: evaluated > 0 ? ((wins * payout) - losses) / evaluated : null,
    profitFactor: grossLoss > 0 ? grossWin / grossLoss : (grossWin > 0 ? null : null),
    maxDrawdown: evaluated > 0 ? maxDrawdown : null,
    maxLossStreak: computeStreakLosses(lossStreakOutcomes),
    byRegime,
    trades,
    reproducible: true,
    note: evaluated < 20
      ? 'Amostra insuficiente para conclusão robusta. Replay offline concluído de forma reproduzível.'
      : 'Replay offline concluído de forma reproduzível sobre OHLC real fornecido.',
  }
}
