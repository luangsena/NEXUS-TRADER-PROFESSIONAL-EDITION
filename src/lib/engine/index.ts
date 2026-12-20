import type { AnalysisResult, AnalysisSnapshot, Candle, CandlePattern, ChartExtraction, ChartPlatformSelection, Direction, EngineStage, ExecutionProfile, Indicator, RecognitionMode, RiskProfile, Signal, SpecialistResult, UserContext, VisualIndicatorRecognition } from './types'
import { RESULT_SCHEMA_VERSION } from './types'
import { extractChartFromImage, buildVisualSpecialist } from './vision'
import { recognizeVisualIndicators } from './colorRecognition'
import { analyzeTrend } from './trend'
import { analyzeMomentum } from './momentum'
import { analyzeBollinger } from './bollinger'
import { analyzePriceAction } from './priceAction'
import { analyzeStructure, aggregateCandles } from './structure'
import { analyzeRegime } from './regime'
import { analyzeML } from './ml'
import { buildConsensus } from './consensus'
import { analyzeWithSmolVLM, analyzeWithChronos } from './optionalModels'
import { analyzeMacd } from './macd'
import { analyzeStochastic } from './stochastic'
import { analyzeScalper } from './scalper'
import { analyzeMasterDecision } from './masterDecision'
import { analyzeAdvancedMomentum } from './advancedMomentum'
import { analyzeVolumeFlow } from './volumeFlow'
import { analyzeNextCandle } from './nextCandle'
import { analyzeDataIntegrity } from './dataIntegrity'
import { analyzeConfirmation } from './confirmation'
import { buildDerivedSeriesCache } from './ta'
import { getBrasiliaTimeFull, formatNum, clamp } from './utils'
import { classifyBlockReasons, mergeBlockCodes } from './blockCodes'

export type StageCallback = (stages: EngineStage[]) => void

export interface EngineAnalysisOptions {
  platform?: ChartPlatformSelection
  recognitionMode?: RecognitionMode
  riskProfile?: RiskProfile
  /** 11.2: volumes reais (tick/contratos) quando disponíveis; se ausente usa proxy por range */
  realVolumes?: number[]
  /** 22.1: contexto informado pelo usuário. */
  userContext?: UserContext
  /** 23.5: perfil de execução. */
  executionProfile?: ExecutionProfile
  /** 23.3: timeout por estágio (ms). 0/undefined = sem timeout. */
  stageTimeoutMs?: number
  /** 23.3: cancelamento cooperativo. */
  signal?: AbortSignal
  /** 23.4: salvar snapshot completo no resultado. */
  saveSnapshot?: boolean
  /** 23.4: incluir dataUrl no snapshot (pode ser grande). */
  snapshotIncludeImage?: boolean
  /** 23.2: permite rodar em Node/teste sem canvas, fornecendo extração pronta. */
  precomputed?: {
    extraction: ChartExtraction
    visualRecognition?: VisualIndicatorRecognition | null
    candles?: Candle[]
  }
}

export interface AnalyzeChartFromExtractionInput {
  extraction: ChartExtraction
  visualRecognition?: VisualIndicatorRecognition | null
  candles?: Candle[]
  onStage?: StageCallback
  options?: EngineAnalysisOptions
  /** Data/hora base da análise (útil para testes/replay). */
  analysisTime?: Date
  /** Metadados de entrada para snapshot. */
  inputMeta?: {
    imageDataUrl?: string | null
    imageHash?: string | null
    fileName?: string | null
  }
}

const DEFAULT_STAGE_TIMEOUT_MS = 0

function makeStages(): EngineStage[] {
  return [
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
}

function updateStage(stages: EngineStage[], id: string, patch: Partial<EngineStage>): EngineStage[] {
  return stages.map((s) => (s.id === id ? { ...s, ...patch } : s))
}

function markStageRunning(stages: EngineStage[], id: string, detail?: string): EngineStage[] {
  const now = new Date().toISOString()
  return updateStage(stages, id, { status: 'running', detail, startedAt: now, endedAt: undefined, error: undefined, timedOut: false })
}

function markStageDone(stages: EngineStage[], id: string, detail?: string, status: EngineStage['status'] = 'done'): EngineStage[] {
  const nowIso = new Date().toISOString()
  return stages.map((s) => {
    if (s.id !== id) return s
    const started = s.startedAt ? Date.parse(s.startedAt) : NaN
    const ended = Date.parse(nowIso)
    const durationMs = Number.isFinite(started) ? Math.max(0, ended - started) : s.durationMs
    return { ...s, status, detail: detail ?? s.detail, endedAt: nowIso, durationMs }
  })
}

function markStageError(stages: EngineStage[], id: string, error: string, timedOut = false): EngineStage[] {
  const nowIso = new Date().toISOString()
  return stages.map((s) => {
    if (s.id !== id) return s
    const started = s.startedAt ? Date.parse(s.startedAt) : NaN
    const ended = Date.parse(nowIso)
    const durationMs = Number.isFinite(started) ? Math.max(0, ended - started) : s.durationMs
    return { ...s, status: 'error', detail: error, error, timedOut, endedAt: nowIso, durationMs }
  })
}

function dirToSignal(direction: Direction): Signal {
  if (direction === 'CALL') return 'BUY'
  if (direction === 'PUT') return 'SELL'
  return 'HOLD'
}

function signalToTrend(signal: Signal): 'ALTA' | 'BAIXA' | 'LATERAL' {
  if (signal === 'BUY') return 'ALTA'
  if (signal === 'SELL') return 'BAIXA'
  return 'LATERAL'
}

interface ExtraLegacyPattern {
  name: string
  description: string
  direction: Direction
  confidence: number
  triggerLabel?: string
}

function buildNextCandleLegacyPatterns(nextCandleResult: SpecialistResult): ExtraLegacyPattern[] {
  const meta = nextCandleResult?.meta as any
  const matches = Array.isArray(meta?.patternMatches) ? meta.patternMatches : []
  const out: ExtraLegacyPattern[] = []
  for (const m of matches) {
    if (!m || !m.name) continue
    const label = String(m.triggerLabel || m.name)
    if (out.some((p) => p.name === label || p.name === m.name)) continue
    const score = typeof m.score === 'number' && Number.isFinite(m.score) ? m.score : 1
    out.push({
      name: label,
      description: `Biblioteca Price Action (${m.direction ?? 'WAIT'}${m.source === 'library' ? ', padrão clássico' : ', playbook'}): ${label}.`,
      direction: m.direction === 'CALL' || m.direction === 'PUT' || m.direction === 'WAIT' ? m.direction : 'WAIT',
      confidence: Math.max(0, Math.min(100, Math.round(score * 45))),
      triggerLabel: label,
    })
  }
  return out
}

function buildLegacyPatterns(pa: SpecialistResult, extraPatterns: ExtraLegacyPattern[] = []): CandlePattern[] {
  const meta = pa.meta as any
  const patterns = Array.isArray(meta?.patterns) ? meta.patterns : []
  const names = [
    'Martelo (Hammer)',
    'Martelo invertido',
    'Estrela cadente (Shooting Star)',
    'Engolfo de alta',
    'Engolfo de baixa',
    'Doji',
    'Dragonfly Doji',
    'Gravestone Doji',
    'Harami de alta',
    'Harami de baixa',
    'Piercing Line',
    'Dark Cloud Cover',
    'Morning Star',
    'Evening Star',
    'Três Soldados Brancos',
    'Três Corvos Negros',
    'Marubozu de alta',
    'Marubozu de baixa',
    'Pin Bar comprador',
    'Pin Bar vendedor',
    'Inside Bar',
    'Outside Bar',
    'Rising Three Methods',
    'Falling Three Methods',
    'Falso rompimento de alta',
    'Falso rompimento de baixa',
    // Biblioteca completa de padrões (nomes em inglês)
    'Bullish Engulfing',
    'Bearish Engulfing',
    'Hammer',
    'Inverted Hammer',
    'Shooting Star',
    'Hanging Man',
    'Bullish Harami',
    'Bearish Harami',
    'Bullish Harami Cross',
    'Bearish Harami Cross',
    'Tweezer Bottoms',
    'Tweezer Tops',
    'Bullish Kicking',
    'Bearish Kicking',
    'Morning Doji Star',
    'Evening Doji Star',
    'Three White Soldiers',
    'Three Black Crows',
    'Three Inside Up',
    'Three Inside Down',
    'Three Outside Up',
    'Three Outside Down',
    'Advance Block',
    'Bearish Abandoned Baby',
    'Bullish Belt Hold',
    'Matching Low',
    'Ladder Bottom',
    'Unique Three-River Bottom',
    'Bullish Three Line Strike',
    'Bearish Three Line Strike',
    'Bearish 3 Continues',
    'Side-by-Side White Lines',
    'Mat Hold',
    'Separating Lines',
    'In Neck',
    'On Neck',
    'Upside Tasuki Gap',
    'Downside Tasuki Gap',
    'Window Rising',
    'Window Falling',
    'Long Lower Shadow',
    'Long Upper Shadow',
    'Spinning Top',
  ]
  const out: CandlePattern[] = []
  const findPattern = (name: string) => patterns.find((p: any) => p.name === name || p.name?.includes(name) || name.includes(p.name))
  for (const name of names) {
    const hit = findPattern(name)
    const extra = !hit ? extraPatterns.find((p) => p.name === name || p.name.includes(name) || name.includes(p.name)) : undefined
    out.push({
      name,
      description: hit?.detail || patternDescription(name) || extra?.description || 'Padrão da biblioteca de Price Action.',
      detected: !!hit || !!extra,
      confidence: hit ? Math.round(hit.confidence) : extra ? extra.confidence : undefined,
      quality: hit?.quality,
      potential: !!hit?.potential || (!!extra && extra.direction !== 'WAIT'),
      contextAdjusted: !!hit?.contextAdjusted,
    })
  }
  for (const hit of patterns) {
    if (!out.some((p) => p.name === hit.name)) {
      out.push({
        name: hit.name,
        description: hit.detail,
        detected: true,
        confidence: Math.round(hit.confidence),
        quality: hit.quality,
        potential: !!hit.potential,
        contextAdjusted: !!hit.contextAdjusted,
      })
    }
  }
  for (const extra of extraPatterns) {
    if (!out.some((p) => p.name === extra.name)) {
      out.push({
        name: extra.name,
        description: extra.description,
        detected: true,
        confidence: extra.confidence,
        potential: extra.direction !== 'WAIT',
        contextAdjusted: true,
      })
    }
  }
  return out
}

function patternDescription(name: string): string {
  const map: Record<string, string> = {
    'Martelo (Hammer)': 'Rejeição inferior com corpo pequeno próximo ao topo do candle.',
    'Martelo invertido': 'Sombra superior longa após queda; requer confirmação.',
    'Estrela cadente (Shooting Star)': 'Rejeição superior após alta; possível reversão baixista.',
    'Engolfo de alta': 'Candle de alta engolfa o corpo do candle de baixa anterior.',
    'Engolfo de baixa': 'Candle de baixa engolfa o corpo do candle de alta anterior.',
    'Doji': 'Indecisão: abertura e fechamento próximos.',
    'Dragonfly Doji': 'Doji com pavio inferior longo; possível rejeição de baixa.',
    'Gravestone Doji': 'Doji com pavio superior longo; possível rejeição de alta.',
    'Harami de alta': 'Corpo pequeno de alta dentro do corpo de baixa anterior.',
    'Harami de baixa': 'Corpo pequeno de baixa dentro do corpo de alta anterior.',
    'Piercing Line': 'Candle de alta fecha acima da metade do candle de baixa anterior.',
    'Dark Cloud Cover': 'Candle de baixa fecha abaixo da metade do candle de alta anterior.',
    'Morning Star': 'Padrão de reversão de alta em 3 candles.',
    'Evening Star': 'Padrão de reversão de baixa em 3 candles.',
    'Três Soldados Brancos': 'Sequência de 3 candles verdes fortes.',
    'Três Corvos Negros': 'Sequência de 3 candles vermelhos fortes.',
    'Marubozu de alta': 'Candle verde com corpo dominante e pavios mínimos.',
    'Marubozu de baixa': 'Candle vermelho com corpo dominante e pavios mínimos.',
    'Pin Bar comprador': 'Longa sombra inferior com rejeição de preços baixos.',
    'Pin Bar vendedor': 'Longa sombra superior com rejeição de preços altos.',
    'Inside Bar': 'Compressão dentro do candle anterior.',
    'Outside Bar': 'Expansão que rompe máxima/mínima do candle anterior.',
    'Rising Three Methods': 'Continuação de alta após pausa corretiva curta.',
    'Falling Three Methods': 'Continuação de baixa após pausa corretiva curta.',
    'Falso rompimento de alta': 'Rompimento acima da resistência que falha e retorna ao range.',
    'Falso rompimento de baixa': 'Rompimento abaixo do suporte que falha e retorna ao range.',
  }
  return map[name] || 'Padrão monitorado pelo motor de price action.'
}

function buildLegacyIndicators(
  trend: SpecialistResult,
  momentum: SpecialistResult,
  boll: SpecialistResult,
  regime: SpecialistResult,
  visualRecognition?: import('./types').VisualIndicatorRecognition | null,
  macdR?: SpecialistResult | null,
  stochR?: SpecialistResult | null,
  advR?: SpecialistResult | null,
  flowR?: SpecialistResult | null,
): Indicator[] {
  const tMeta = trend.meta as any
  const mMeta = momentum.meta as any
  const bMeta = boll.meta as any
  const rMeta = regime.meta as any
  const macdMeta = (macdR?.meta as any) || {}
  const stochMeta = (stochR?.meta as any) || {}
  const advMeta = (advR?.meta as any) || {}

  const ema20 = typeof tMeta?.ema20 === 'number' ? tMeta.ema20 : null
  const ema50 = typeof tMeta?.ema50 === 'number' ? tMeta.ema50 : null
  const ema100 = typeof tMeta?.ema100 === 'number' ? tMeta.ema100 : null
  const ema200 = typeof tMeta?.ema200 === 'number' ? tMeta.ema200 : null
  const slope20 = typeof tMeta?.slope20 === 'number' ? tMeta.slope20 : null
  const rsi14 = typeof mMeta?.rsi14 === 'number' ? mMeta.rsi14 : null
  const rsi7 = typeof mMeta?.rsi7 === 'number' ? mMeta.rsi7 : null
  const percentB = typeof bMeta?.percentB === 'number' ? bMeta.percentB : null
  const bandwidth = typeof bMeta?.bandwidth === 'number' ? bMeta.bandwidth : null

  const trendSignal: Indicator['signal'] = trend.direction === 'CALL' ? 'ALTA' : trend.direction === 'PUT' ? 'BAIXA' : 'NEUTRO'
  const momSignal: Indicator['signal'] = momentum.direction === 'CALL' ? 'ALTA' : momentum.direction === 'PUT' ? 'BAIXA' : 'NEUTRO'
  const bbSignal: Indicator['signal'] = boll.direction === 'CALL' ? 'ALTA' : boll.direction === 'PUT' ? 'BAIXA' : 'NEUTRO'
  const macdSignal: Indicator['signal'] = macdR?.direction === 'CALL' ? 'ALTA' : macdR?.direction === 'PUT' ? 'BAIXA' : 'NEUTRO'
  const stochSignal: Indicator['signal'] = stochR?.direction === 'CALL' ? 'ALTA' : stochR?.direction === 'PUT' ? 'BAIXA' : 'NEUTRO'
  const advSignal: Indicator['signal'] = advR?.direction === 'CALL' ? 'ALTA' : advR?.direction === 'PUT' ? 'BAIXA' : 'NEUTRO'

  const base: Indicator[] = [
    {
      name: 'RSI (14)',
      signal: momSignal,
      description: momentum.justification.split('. ').slice(0, 2).join('. ') || 'Leitura de momentum RSI 14.',
      value: rsi14 !== null ? formatNum(rsi14, 2) : 'N/D',
    },
    {
      name: 'RSI (7)',
      signal: rsi7 !== null ? (rsi7 > 55 ? 'ALTA' : rsi7 < 45 ? 'BAIXA' : 'NEUTRO') : 'NEUTRO',
      description: 'RSI rápido para confirmação de momentum.',
      value: rsi7 !== null ? formatNum(rsi7, 2) : 'N/D',
    },
    {
      name: 'EMA 20',
      signal: trendSignal,
      description: ema20 !== null ? `EMA 20 ${slope20 !== null && slope20 > 0 ? 'subindo' : slope20 !== null && slope20 < 0 ? 'caindo' : 'estável'}.` : 'EMA 20 indisponível.',
      value: ema20 !== null ? formatNum(ema20, 4) : 'N/D',
    },
    {
      name: 'EMA 50',
      signal: trendSignal,
      description: ema50 !== null ? (ema20 !== null && ema20 > ema50 ? 'EMA 20 acima da EMA 50.' : ema20 !== null && ema20 < ema50 ? 'EMA 20 abaixo da EMA 50.' : 'EMAs próximas.') : 'EMA 50 indisponível.',
      value: ema50 !== null ? formatNum(ema50, 4) : 'N/D',
    },
    {
      name: 'EMA 100',
      signal: ema100 !== null && ema50 !== null ? (ema50 > ema100 ? 'ALTA' : ema50 < ema100 ? 'BAIXA' : 'NEUTRO') : 'NEUTRO',
      description: ema100 !== null ? 'EMA 100 usada como contexto de tendência intermediária.' : 'EMA 100 indisponível.',
      value: ema100 !== null ? formatNum(ema100, 4) : 'N/D',
    },
    {
      name: 'EMA 200',
      signal: ema200 !== null && ema100 !== null ? (ema100 > ema200 ? 'ALTA' : ema100 < ema200 ? 'BAIXA' : 'NEUTRO') : 'NEUTRO',
      description: ema200 !== null ? 'EMA 200 usada como viés estrutural de longo prazo.' : 'EMA 200 indisponível (poucos candles).',
      value: ema200 !== null ? formatNum(ema200, 4) : 'N/D',
    },
    {
      name: (() => {
        const f = typeof macdMeta?.fast === 'number' ? macdMeta.fast : 12
        const s = typeof macdMeta?.slow === 'number' ? macdMeta.slow : 26
        const sig = typeof macdMeta?.signalPeriod === 'number' ? macdMeta.signalPeriod : 9
        return `MACD (${f},${s},${sig})`
      })(),
      signal: macdSignal,
      description: macdR?.justification?.split('. ').slice(0, 2).join('. ') || 'Convergência/divergência de médias.',
      value: typeof macdMeta?.histogram === 'number' ? formatNum(macdMeta.histogram, 5) : 'N/D',
    },
    {
      name: 'Estocástico (14,3,3)',
      signal: stochSignal,
      description: stochR?.justification?.split('. ').slice(0, 2).join('. ') || 'Oscilador estocástico para entradas rápidas.',
      value: typeof stochMeta?.k === 'number' ? `K ${formatNum(stochMeta.k, 1)} / D ${formatNum(stochMeta.d, 1)}` : 'N/D',
    },
    {
      name: 'Bollinger %B (20,2)',
      signal: bbSignal,
      description: boll.justification.split('. ').slice(0, 2).join('. ') || 'Posição relativa às bandas.',
      value: percentB !== null ? formatNum(percentB, 3) : 'N/D',
    },
    {
      name: 'ADX (14)',
      signal: 'NEUTRO',
      description: rMeta?.regimeLabel ? `Regime: ${rMeta.regimeLabel}` : 'Força de tendência (ADX).',
      value: typeof rMeta?.adx14 === 'number' ? formatNum(rMeta.adx14, 2) : 'N/D',
    },
    {
      name: 'ATR (14)',
      signal: 'NEUTRO',
      description: 'Volatilidade média (ATR).',
      value: typeof rMeta?.atr14 === 'number' ? formatNum(rMeta.atr14, 5) : 'N/D',
    },
    {
      name: 'CCI (20)',
      signal: advSignal,
      description: 'Commodity Channel Index (contexto de momentum).',
      value: typeof advMeta?.cci === 'number' ? formatNum(advMeta.cci, 2) : 'N/D',
    },
    {
      name: 'Williams %R (14)',
      signal: typeof advMeta?.williamsR === 'number' ? (advMeta.williamsR < -80 ? 'ALTA' : advMeta.williamsR > -20 ? 'BAIXA' : 'NEUTRO') : 'NEUTRO',
      description: 'Oscilador Williams %R.',
      value: typeof advMeta?.williamsR === 'number' ? formatNum(advMeta.williamsR, 2) : 'N/D',
    },
    {
      name: 'VWAP (proxy, sem tick volume)',
      signal: typeof advMeta?.vwapProxy === 'number' ? (advSignal === 'ALTA' ? 'ALTA' : advSignal === 'BAIXA' ? 'BAIXA' : 'NEUTRO') : 'NEUTRO',
      description: 'VWAP proxy calculado sem tick volume da corretora (aproximação por range). Não usar como VWAP institucional.',
      value: typeof advMeta?.vwapProxy === 'number' ? formatNum(advMeta.vwapProxy, 5) : (typeof advMeta?.vwap === 'number' ? formatNum(advMeta.vwap, 5) : 'N/D'),
    },
    {
      name: ((flowR?.meta as any)?.source === 'real') ? 'OBV / Fluxo (volume da fonte)' : 'OBV / Fluxo por Range (proxy)',
      signal: flowR?.direction === 'CALL' ? 'ALTA' : flowR?.direction === 'PUT' ? 'BAIXA' : 'NEUTRO',
      description: ((flowR?.meta as any)?.source === 'real')
        ? 'Fluxo calculado com volume fornecido pela fonte de dados.'
        : 'Proxy de fluxo baseado em range/corpo do candle (sem tick volume da corretora).',
      value: ((flowR?.meta as any)?.source === 'real')
        ? (typeof (flowR?.meta as any)?.obv === 'number' ? formatNum((flowR?.meta as any).obv, 4) : 'Volume da fonte')
        : ((flowR?.meta as any)?.inconclusiveProxy ? 'Proxy inconclusivo (neutro)' : 'Proxy por range'),
    },
    {
      name: 'Volatilidade (BB Bandwidth)',
      signal: 'NEUTRO',
      description: rMeta?.regimeLabel ? `Regime: ${rMeta.regimeLabel}` : 'Leitura de volatilidade por bandwidth.',
      value: bandwidth !== null ? formatNum(bandwidth, 4) : 'N/D',
    },
  ]

  if (visualRecognition) {
    const vr = visualRecognition
    const ema20v = vr.indicators.find((i) => i.indicator === 'EMA20')
    const ema50v = vr.indicators.find((i) => i.indicator === 'EMA50')
    const ema100v = vr.indicators.find((i) => i.indicator === 'EMA100')
    const bbU = vr.indicators.find((i) => i.indicator === 'BB_UPPER')
    const bbM = vr.indicators.find((i) => i.indicator === 'BB_MIDDLE')
    const bbL = vr.indicators.find((i) => i.indicator === 'BB_LOWER')
    const rsiV = vr.indicators.find((i) => i.indicator === 'RSI')
    const mapStatus = (s?: string) => s === 'IDENTIFICADO' ? 'ALTA' : s === 'PARCIAL' ? 'NEUTRO' : 'BAIXA'
    base.push({ name: 'Visual EMA 20 (cor)', signal: mapStatus(ema20v?.status) as any, description: `Reconhecimento visual por cor/posição (${ema20v?.expectedColor ?? '#FFD700'}).`, value: ema20v?.status ?? 'N/D' })
    base.push({ name: 'Visual EMA 50 (cor)', signal: mapStatus(ema50v?.status) as any, description: `Reconhecimento visual por cor/posição (${ema50v?.expectedColor ?? '#00BFFF'}).`, value: ema50v?.status ?? 'N/D' })
    base.push({ name: 'Visual EMA 100 (cor)', signal: mapStatus(ema100v?.status) as any, description: `Reconhecimento visual por cor/posição (${ema100v?.expectedColor ?? '#FF8C00'}).`, value: ema100v?.status ?? 'N/D' })
    base.push({ name: 'Visual BB Superior', signal: mapStatus(bbU?.status) as any, description: 'Banda superior identificada por cor/posição/continuidade.', value: bbU?.status ?? 'N/D' })
    base.push({ name: 'Visual BB Média', signal: mapStatus(bbM?.status) as any, description: 'Banda média identificada por cor/posição/continuidade.', value: bbM?.status ?? 'N/D' })
    base.push({ name: 'Visual BB Inferior', signal: mapStatus(bbL?.status) as any, description: 'Banda inferior identificada por cor/posição/continuidade.', value: bbL?.status ?? 'N/D' })
    base.push({ name: 'Visual RSI (linha)', signal: mapStatus(rsiV?.status) as any, description: `Posição visual: ${vr.rsiVisual.position}. Direção: ${vr.rsiVisual.direction}. Sem valor numérico fabricado.`, value: rsiV?.status ?? 'N/D' })
  }

  return base
}

function buildRecommendation(
  direction: Direction,
  consensusReason: string,
  entryWindow: string | null,
  expirationSuggestion: string | null,
  setupQuality: number,
  nextCandleDirection?: Direction,
  nextCandleConfidence?: number,
  recommendedAction?: string,
): string {
  const nextPart = nextCandleDirection
    ? ` Projeção do próximo candle: ${nextCandleDirection}${typeof nextCandleConfidence === 'number' ? ` (${nextCandleConfidence}%)` : ''}.`
    : ''
  if (recommendedAction === 'NO_TRADE') {
    const reason = consensusReason.startsWith('NO_TRADE') ? consensusReason : `NO_TRADE — ${consensusReason}`
    return `${reason}${nextPart}`
  }
  if (recommendedAction === 'WAIT_CONFIRMATION' || direction === 'WAIT') {
    const reason = consensusReason.startsWith('WAIT') ? consensusReason : `WAIT — ${consensusReason}`
    return `${reason}${nextPart} Aguardar confirmação no candle fechado.`
  }
  const action = direction === 'CALL' ? 'CALL (compra)' : 'PUT (venda)'
  const window = entryWindow ?? 'Aguardar confirmação do próximo candle fechado.'
  const exp = expirationSuggestion ? ` Expiração sugerida (faixa): ${expirationSuggestion}.` : ''
  return `${action} identificado. Qualidade do setup: ${setupQuality}/100 (não é probabilidade de acerto).${nextPart} ${window}${exp}`
}

function buildSummary(direction: Direction, specialists: SpecialistResult[], consensusBlockReasons: string[], nextCandleDirection?: Direction, nextCandleConfidence?: number): string {
  const trend = specialists.find((s) => s.id === 'trend')
  const mom = specialists.find((s) => s.id === 'momentum')
  const pa = specialists.find((s) => s.id === 'priceAction')
  const macd = specialists.find((s) => s.id === 'macd')
  const stoch = specialists.find((s) => s.id === 'stochastic')
  const scalper = specialists.find((s) => s.id === 'scalper')
  const master = specialists.find((s) => s.id === 'master')
  const nextCandle = specialists.find((s) => s.id === 'nextCandle')
  const confirmation = specialists.find((s) => s.id === 'confirmation')
  const parts: string[] = []
  parts.push(`Decisão: ${direction}.`)
  if (master) parts.push(`Master (resumo, não decide): ${master.direction} (${master.technicalConfidence}% confiança técnica).`)
  const nextBiasMeta = (nextCandle?.meta as any)?.nextCandleBias as string | undefined
  if (nextCandleDirection) parts.push(`Próximo candle: viés ${nextBiasMeta ?? nextCandleDirection}, acionável ${nextCandleDirection}${typeof nextCandleConfidence === 'number' ? ` (${nextCandleConfidence}%)` : ''}.`)
  else if (nextCandle) parts.push(`Próximo candle: viés ${(nextCandle.meta as any)?.nextCandleBias ?? nextCandle.direction}, acionável ${nextCandle.direction} (${nextCandle.technicalConfidence}%).`)
  if (trend) parts.push(`Tendência: ${trend.direction}.`)
  if (mom) parts.push(`Momentum RSI: ${mom.direction}.`)
  if (macd) parts.push(`MACD: ${macd.direction}.`)
  if (stoch) parts.push(`Estocástico: ${stoch.direction}.`)
  if (scalper) parts.push(`Scalper: ${scalper.direction}.`)
  if (pa) parts.push(`Price Action: ${priceActionSummary(pa)}.`)
  if (confirmation) parts.push(`Confirmação: ${(confirmation.meta as any)?.verdict ?? 'N/D'} (${confirmation.technicalConfidence}%).`)
  if (consensusBlockReasons.length > 0) parts.push(`Avisos: ${consensusBlockReasons.slice(0, 2).join(' ')}`)
  return parts.join(' ')
}

function priceActionSummary(pa: SpecialistResult): string {
  const meta = pa.meta as any
  const patterns = Array.isArray(meta?.patterns) ? meta.patterns : []
  if (patterns.length === 0) return 'sem gatilho forte'
  return patterns.slice(0, 2).map((p: any) => p.name).join(', ')
}

function formatLevel(value: number | null, scale: 'pixel-normalized' | 'axis-estimated' = 'pixel-normalized'): string {
  if (value === null || !Number.isFinite(value)) return 'N/D (escala visual)'
  if (scale === 'axis-estimated') return formatNum(value, 4)
  // 9.1: nunca exibir valor normalizado como se fosse preço real
  const pct = clamp(value * 100, 0, 100)
  return `Zona relativa ${formatNum(pct, 1)}%`
}

function computeRiskReward(direction: Direction, price: number | null, support: number | null, resistance: number | null): string {
  if (price === null || support === null || resistance === null) return 'N/D'
  if (direction === 'CALL') {
    const reward = resistance - price
    const risk = price - support
    if (risk <= 0 || reward <= 0) return 'N/D'
    return `1:${formatNum(reward / risk, 2)}`
  }
  if (direction === 'PUT') {
    const reward = price - support
    const risk = resistance - price
    if (risk <= 0 || reward <= 0) return 'N/D'
    return `1:${formatNum(reward / risk, 2)}`
  }
  return 'N/D'
}

function yieldToUI(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0))
}

function isAbortError(err: unknown): boolean {
  return !!err && typeof err === 'object' && ((err as any).name === 'AbortError' || (err as any).code === 'ABORT_ERR')
}

function makeAbortError(message = 'Análise cancelada.'): Error {
  const err = new Error(message)
  ;(err as any).name = 'AbortError'
  return err
}

async function withTimeoutAndSignal<T>(work: () => Promise<T> | T, opts: { timeoutMs?: number; signal?: AbortSignal; stageId: string }): Promise<T> {
  const timeoutMs = Math.max(0, Number(opts.timeoutMs || 0))
  if (opts.signal?.aborted) throw makeAbortError(`Etapa ${opts.stageId} cancelada antes de iniciar.`)

  let timeoutHandle: any = null
  let abortHandler: (() => void) | null = null

  const timeoutPromise = timeoutMs > 0
    ? new Promise<never>((_, reject) => {
        timeoutHandle = setTimeout(() => {
          const err = new Error(`Timeout na etapa ${opts.stageId} após ${timeoutMs}ms.`)
          ;(err as any).name = 'TimeoutError'
          reject(err)
        }, timeoutMs)
      })
    : null

  const abortPromise = opts.signal
    ? new Promise<never>((_, reject) => {
        abortHandler = () => reject(makeAbortError(`Etapa ${opts.stageId} cancelada.`))
        opts.signal!.addEventListener('abort', abortHandler as any, { once: true })
      })
    : null

  try {
    const workPromise = Promise.resolve().then(work)
    const racers: Promise<any>[] = [workPromise]
    if (timeoutPromise) racers.push(timeoutPromise)
    if (abortPromise) racers.push(abortPromise)
    return await Promise.race(racers)
  } finally {
    if (timeoutHandle) clearTimeout(timeoutHandle)
    if (opts.signal && abortHandler) opts.signal.removeEventListener('abort', abortHandler as any)
  }
}

async function runStage<T>(params: {
  getStages: () => EngineStage[]
  id: string
  detail: string
  emit: () => void
  setStages: (next: EngineStage[]) => void
  timeoutMs?: number
  signal?: AbortSignal
  work: () => Promise<T> | T
  onSuccessDetail?: (value: T) => string | undefined
  onErrorDetail?: (error: unknown) => string | undefined
}): Promise<T> {
  params.setStages(markStageRunning(params.getStages(), params.id, params.detail))
  params.emit()
  try {
    const value = await withTimeoutAndSignal(params.work, { timeoutMs: params.timeoutMs, signal: params.signal, stageId: params.id })
    const detail = params.onSuccessDetail?.(value)
    params.setStages(markStageDone(params.getStages(), params.id, detail))
    params.emit()
    return value
  } catch (error) {
    const msg = params.onErrorDetail?.(error) || (error instanceof Error ? error.message : String(error))
    const timedOut = !!error && typeof error === 'object' && (error as any).name === 'TimeoutError'
    params.setStages(markStageError(params.getStages(), params.id, msg, timedOut))
    params.emit()
    throw error
  }
}

function buildEmptyVisualRecognition(extraction: ChartExtraction, options: EngineAnalysisOptions): VisualIndicatorRecognition {
  return {
    engine: 'NEXUS COLOR RECOGNITION ENGINE',
    status: 'unavailable',
    overallQuality: 0,
    notes: ['Reconhecimento visual não executado (modo rápido/teste ou entrada sem imagem).'],
    warnings: [],
    indicators: [],
    emaAlignment: {
      ema20AboveEma50: null,
      ema20AboveEma100: null,
      ema50AboveEma100: null,
      priceAboveEma20: null,
      priceAboveEma50: null,
      ema20Slope: null,
      ema50Slope: null,
      ema100Slope: null,
      separation: null,
      cross20_50: null,
      cross50_100: null,
      cross20_50Index: null,
      cross50_100Index: null,
    },
    bollingerVisual: {
      upperDetected: false,
      middleDetected: false,
      lowerDetected: false,
      priceNearUpper: null,
      priceNearLower: null,
      priceOutsideUpper: null,
      priceOutsideLower: null,
      squeeze: null,
      expansion: null,
      rejectionUpper: null,
      rejectionLower: null,
      walkingUpper: null,
      walkingLower: null,
    },
    rsiVisual: {
      rsiLineDetected: false,
      overboughtLineDetected: false,
      oversoldLineDetected: false,
      position: 'unknown',
      direction: 'unknown',
      leavingOverbought: null,
      leavingOversold: null,
      valueEstimateAllowed: false,
    },
    platformUsed: (options.platform && options.platform !== 'auto' ? options.platform : 'generic') as any,
    platformDetected: 'unknown',
    platformAutoDetected: options.platform == null || options.platform === 'auto',
    legend: { detected: false, entries: [], notes: [] },
    panels: [],
    recognitionMode: options.recognitionMode ?? 'hybrid',
  }
}

function computeTimings(stages: EngineStage[]): { totalMs: number; byStage: Record<string, number> } {
  const byStage: Record<string, number> = {}
  let totalMs = 0
  for (const s of stages) {
    if (typeof s.durationMs === 'number' && Number.isFinite(s.durationMs)) {
      byStage[s.id] = s.durationMs
      totalMs += s.durationMs
    }
  }
  return { totalMs, byStage }
}

function buildSnapshot(params: {
  createdAt: string
  inputMeta?: AnalyzeChartFromExtractionInput['inputMeta']
  extraction: ChartExtraction
  visualRecognition: VisualIndicatorRecognition | null
  specialists: SpecialistResult[]
  consensus: AnalysisResult['consensus'] | null
  result: AnalysisResult | null
  stages: EngineStage[]
  options: EngineAnalysisOptions
}): AnalysisSnapshot {
  const includeImage = !!params.options.snapshotIncludeImage || params.options.executionProfile === 'auditoria'
  return {
    snapshotVersion: '1.0',
    createdAt: params.createdAt,
    input: {
      imageDataUrl: includeImage ? (params.inputMeta?.imageDataUrl ?? null) : null,
      imageHash: params.inputMeta?.imageHash ?? null,
      fileName: params.inputMeta?.fileName ?? null,
      userContext: params.options.userContext,
      options: {
        platform: params.options.platform,
        recognitionMode: params.options.recognitionMode,
        riskProfile: params.options.riskProfile,
        executionProfile: params.options.executionProfile,
      },
    },
    extraction: params.extraction,
    visualRecognition: params.visualRecognition,
    specialists: params.specialists,
    consensus: params.consensus,
    result: params.result,
    timings: computeTimings(params.stages),
  }
}

function normalizeUserContext(options: EngineAnalysisOptions, extraction: ChartExtraction): UserContext {
  const uc = options.userContext || {}
  return {
    asset: uc.asset ?? extraction.asset ?? null,
    timeframe: uc.timeframe ?? extraction.timeframe ?? null,
    marketType: uc.marketType ?? extraction.marketType ?? 'unknown',
    platform: uc.platform ?? options.platform ?? 'auto',
    payout: typeof uc.payout === 'number' && Number.isFinite(uc.payout) ? uc.payout : null,
    notes: uc.notes ?? null,
  }
}

function applyCanonicalScores(result: AnalysisResult) {
  result.consensus.setupQualityScore = result.consensus.setupQuality
  result.consensus.calibratedProbability = result.consensus.statisticalProbability ?? null
  result.setupQualityScore = result.consensus.setupQuality
  result.confidence = result.consensus.setupQuality
  result.calibratedProbability = result.consensus.statisticalProbability ?? null
  result.heuristicDirectionScore = result.consensus.direction === 'WAIT' ? 0 : Math.round(clamp(result.consensus.setupQuality, 0, 100))
  const blockCodes = mergeBlockCodes(
    result.consensus.blockCodes,
    classifyBlockReasons(result.consensus.blockReasons),
    result.consensus.audit?.blockCodes,
  )
  result.consensus.blockCodes = blockCodes
  if (result.consensus.audit) {
    result.consensus.audit.blockCodes = mergeBlockCodes(result.consensus.audit.blockCodes, blockCodes)
  }
}

/**
 * 23.2: Pipeline puro (Node-safe) a partir de extração já pronta.
 * Não usa DOM/canvas/Image. Pode ser usado em testes/CI.
 */
export async function analyzeChartFromExtraction(input: AnalyzeChartFromExtractionInput): Promise<AnalysisResult> {
  const options = input.options ?? {}
  const executionProfile: ExecutionProfile = options.executionProfile ?? 'completo'
  const recognitionMode: RecognitionMode = options.recognitionMode ?? 'hybrid'
  const platform = options.platform ?? 'auto'
  const analysisStartedAt = input.analysisTime ?? new Date()
  const stageTimeoutMs = options.stageTimeoutMs ?? DEFAULT_STAGE_TIMEOUT_MS

  let stages = makeStages()
  const emit = () => input.onStage?.([...stages])
  const setStages = (next: EngineStage[]) => { stages = next }
  emit()

  // Stages 1-2/2b are treated as precomputed in this Node-safe entrypoint.
  stages = markStageRunning(stages, 'loading', 'Carregando dados da análise...')
  emit()
  stages = markStageDone(stages, 'loading', 'Dados carregados')
  stages = markStageRunning(stages, 'visual', 'Usando extração fornecida...')
  emit()

  const extraction = input.extraction
  stages = markStageDone(stages, 'visual', extraction.ok ? `${extraction.candles.length} candles detectados (extração fornecida)` : `${extraction.candles.length} candles detectados (extração com falhas)`, extraction.ok ? 'done' : 'error')
  emit()

  // 23.4: sempre salva snapshot completo (sem imagem por padrão; auditoria inclui imagem)
  const shouldSaveSnapshot = true
  let snapshot: AnalysisSnapshot | undefined

  try {
    // 2a) Data integrity
    const dataIntegrity = await runStage({
      getStages: () => stages, id: 'integrity', detail: 'Validando OHLC, ordem, duplicidades e qualidade...', emit, setStages, timeoutMs: stageTimeoutMs, signal: options.signal,
      work: () => analyzeDataIntegrity(extraction, extraction.candles),
      onSuccessDetail: (v) => `Integridade ${v.report.score}/100 (${v.report.status})`,
    })

    // 2b) Visual recognition (precomputed or empty)
    const visualRecognition = await runStage({
      getStages: () => stages, id: 'colors', detail: recognitionMode === 'visual_only' ? 'Usando reconhecimento visual fornecido (modo visual)...' : 'Usando reconhecimento visual fornecido...', emit, setStages, timeoutMs: stageTimeoutMs, signal: options.signal,
      work: () => input.visualRecognition ?? buildEmptyVisualRecognition(extraction, options),
      onSuccessDetail: (vr) => {
        const recognizedCount = vr.indicators.filter((i) => i.status === 'IDENTIFICADO').length
        const partialCount = vr.indicators.filter((i) => i.status === 'PARCIAL').length
        return `${recognizedCount} identificado(s), ${partialCount} parcial(is) | plataforma ${vr.platformUsed}${vr.platformAutoDetected ? ' (auto)' : ''} | ${recognitionMode === 'visual_only' ? 'modo visual' : 'modo híbrido'}`
      },
    })

    const visualSpecialist = buildVisualSpecialist(extraction, visualRecognition)
    const candles = input.candles ?? extraction.candles
    const derived = buildDerivedSeriesCache(candles)
    const closes = derived.closes
    const lastClose = closes[closes.length - 1] ?? null

    // Precompute regime/structure context
    const regime = analyzeRegime(candles, { timeframe: extraction.timeframe })

    // 9.6: MTF estrutural (quando disponível)
    let higherTFBias: 'CALL' | 'PUT' | 'WAIT' | null = null
    let higherTFStructureLabel: string | null = null
    const mtfGroupSize = extraction.timeframe === 'M1' ? 5 : extraction.timeframe === 'M5' ? 3 : 0
    if (mtfGroupSize > 1 && candles.length >= Math.max(30, mtfGroupSize * 8)) {
      const higherCandles = aggregateCandles(candles, mtfGroupSize)
      if (higherCandles.length >= 12) {
        const higherTF = analyzeStructure(higherCandles, null, {
          scale: extraction.scale,
          timeframe: extraction.timeframe === 'M1' ? 'M5' : 'M15',
        })
        higherTFBias = higherTF.result.direction
        higherTFStructureLabel = extraction.timeframe === 'M1' ? 'M5 (agregado)' : 'M15 (agregado)'
        if (higherTF.structureLabel === 'INDEFINIDO' && higherTFBias === 'WAIT') {
          higherTFStructureLabel = `${higherTFStructureLabel} indefinido`
        }
      }
    }

    const structure = analyzeStructure(candles, visualRecognition, {
      scale: extraction.scale,
      timeframe: extraction.timeframe,
      higherTFBias,
      higherTFStructureLabel,
    })
    const regimeMeta: any = regime.result?.meta ?? {}
    const regimeContext = {
      timeframe: extraction.timeframe,
      regimeLabel: String(regimeMeta?.regimeLabel ?? ''),
      regimeAvoid: !!regimeMeta?.avoid,
      regimeChopStrong: !!regimeMeta?.chopStrong,
      adx14: typeof regimeMeta?.adx14 === 'number' ? regimeMeta.adx14 : null,
      atrPct: typeof regimeMeta?.atrPct === 'number' ? regimeMeta.atrPct : null,
    }

    // 3) Trend
    const trend = await runStage({
      getStages: () => stages, id: 'trend', detail: 'Calculando EMA 9/20/50/100/200 e contexto de tendência...', emit, setStages, timeoutMs: stageTimeoutMs, signal: options.signal,
      work: () => analyzeTrend(candles, visualRecognition, regimeContext),
      onSuccessDetail: (v) => String((v.result.meta as any)?.trendLabel ?? v.result.direction),
    })

    // 4) Indicators
    const { momentum, boll, advanced } = await runStage({
      getStages: () => stages, id: 'indicators', detail: 'Calculando RSI, Bollinger, CCI, Williams %R e VWAP...', emit, setStages, timeoutMs: stageTimeoutMs, signal: options.signal,
      work: () => {
        const momentum = analyzeMomentum(candles, visualRecognition, {
          timeframe: extraction.timeframe,
          regimeLabel: regimeContext.regimeLabel,
          regimeAvoid: regimeContext.regimeAvoid,
          regimeChopStrong: regimeContext.regimeChopStrong,
        })
        const boll = analyzeBollinger(candles, visualRecognition, {
          timeframe: extraction.timeframe,
          regimeLabel: regimeContext.regimeLabel,
          regimeAvoid: regimeContext.regimeAvoid,
          regimeChopStrong: regimeContext.regimeChopStrong,
          marketCondition: String((trend.result.meta as any)?.marketCondition ?? ''),
        })
        const advanced = analyzeAdvancedMomentum(candles)
        return { momentum, boll, advanced }
      },
      onSuccessDetail: (v) => `RSI ${v.momentum.result.direction}, BB ${v.boll.result.direction}, ADV ${v.advanced.result.direction}`,
    })

    // 4b) MACD + Stochastic
    const { macdRes, stochRes } = await runStage({
      getStages: () => stages, id: 'macd', detail: 'Calculando MACD e Estocástico...', emit, setStages, timeoutMs: stageTimeoutMs, signal: options.signal,
      work: () => {
        const macdRes = analyzeMacd(candles, {
          timeframe: extraction.timeframe,
          regimeLabel: regimeContext.regimeLabel,
          regimeAvoid: regimeContext.regimeAvoid,
          regimeChopStrong: regimeContext.regimeChopStrong,
          adx14: regimeContext.adx14,
        })
        const stochRes = analyzeStochastic(candles, {
          timeframe: extraction.timeframe,
          regimeLabel: regimeContext.regimeLabel,
          regimeAvoid: regimeContext.regimeAvoid,
          regimeChopStrong: regimeContext.regimeChopStrong,
          adx14: regimeContext.adx14,
          support: structure.support,
          resistance: structure.resistance,
          trendDirection: trend.result.direction,
          marketCondition: String((trend.result.meta as any)?.marketCondition ?? ''),
        })
        return { macdRes, stochRes }
      },
      onSuccessDetail: (v) => `MACD ${v.macdRes.result.direction}, Estocástico ${v.stochRes.result.direction}`,
    })

    // 5) Price action + structure + flow
    const { pa, flow } = await runStage({
      getStages: () => stages, id: 'priceAction', detail: 'Validando padrões, estrutura, regime e fluxo...', emit, setStages, timeoutMs: stageTimeoutMs, signal: options.signal,
      work: () => {
        const pa = analyzePriceAction(candles, visualRecognition, {
          timeframe: extraction.timeframe,
          regimeLabel: regimeContext.regimeLabel,
          regimeAvoid: regimeContext.regimeAvoid,
          regimeChopStrong: regimeContext.regimeChopStrong,
          support: structure.support,
          resistance: structure.resistance,
          marketCondition: String((trend.result.meta as any)?.marketCondition ?? ''),
        })
        const flow = analyzeVolumeFlow(candles, { timeframe: extraction.timeframe, realVolumes: options.realVolumes })
        return { pa, flow }
      },
      onSuccessDetail: (v) => `PA ${v.pa.direction}, Estrutura ${structure.result.direction}, Fluxo ${v.flow.result.direction}`,
    })

    // 6) Scalper + Master
    const { scalper, master } = await runStage({
      getStages: () => stages, id: 'scalper', detail: 'Detectando micro-sinal (confirmação de setup alinhado)...', emit, setStages, timeoutMs: stageTimeoutMs, signal: options.signal,
      work: () => {
        const scalper = analyzeScalper(candles, {
          trendDirection: trend.result.direction,
          structureDirection: structure.result.direction,
          regimeAvoid: regimeContext.regimeAvoid,
          regimeChopStrong: regimeContext.regimeChopStrong,
          adx14: regimeContext.adx14,
          mode: options.riskProfile === 'agressivo' ? 'agressivo' : 'conservador',
        })
        const trendDirForMaster = trend.result.direction
        const structureDirForMaster = structure.result.direction
        const conflictStructuralForMaster = (trendDirForMaster !== 'WAIT' && structureDirForMaster !== 'WAIT' && trendDirForMaster !== structureDirForMaster)
          || (regimeContext.regimeChopStrong && ((trendDirForMaster === 'CALL' && structureDirForMaster === 'PUT') || (trendDirForMaster === 'PUT' && structureDirForMaster === 'CALL')))

        const master = analyzeMasterDecision(candles, {
          timeframe: extraction.timeframe,
          regimeAvoid: regimeContext.regimeAvoid,
          regimeChopStrong: regimeContext.regimeChopStrong,
          regimeLabel: regimeContext.regimeLabel,
          conflictStructural: conflictStructuralForMaster,
          dataPartial: extraction.qualityScore < 40 || extraction.candles.length < 20 || !extraction.ok,
          qualityScore: extraction.qualityScore,
        })
        return { scalper, master }
      },
      onSuccessDetail: (v) => `Scalper ${v.scalper.result.direction} (${(v.scalper.result.meta as any)?.mode ?? 'conservador'}), Master ${v.master.result.direction} (resumo)`,
    })

    // 6b) Next candle
    const nextCandle = await runStage({
      getStages: () => stages, id: 'nextCandle', detail: 'Projetando próximo candle (atual + anterior) e cenários 1/2/3/5...', emit, setStages, timeoutMs: stageTimeoutMs, signal: options.signal,
      work: () => analyzeNextCandle(candles, {
        qualityScore: extraction.qualityScore,
        dataIntegrityAction: dataIntegrity.report.recommendedAction,
        lastCandleForming: candles[candles.length - 1]?.possiblyForming,
        timeframe: extraction.timeframe,
        secondsLeft: null,
        support: structure.support,
        resistance: structure.resistance,
        structureTrend: structure.trendClassification,
        structureDirection: structure.result.direction,
        structureExplanation: structure.trendExplanation,
        structureConflict: structure.structureConflict,
        supplyZones: structure.supplyZones,
        demandZones: structure.demandZones,
        zoneSignal: structure.zoneSignal,
        zoneTouched: structure.zoneTouched,
        visual: visualRecognition,
        chartFigures: structure.chartFigures,
      }),
      onSuccessDetail: (v) => `viés ${v.projection.bias} | acionável ${v.projection.direction} | ${v.projection.confidence}% (${v.projection.confidenceRange.min}-${v.projection.confidenceRange.max}%)`,
    })

    // 7) ML + optional models
    const { ml, smolvlm, chronos } = await runStage({
      getStages: () => stages, id: 'ml', detail: executionProfile === 'rapido' ? 'Verificando modelo estatístico (modo rápido)...' : 'Verificando modelo estatístico e adapters opcionais...', emit, setStages, timeoutMs: stageTimeoutMs, signal: options.signal,
      work: async () => {
        const preMlSpecialists: SpecialistResult[] = [trend.result, momentum.result, boll.result, advanced.result, macdRes.result, stochRes.result, pa, structure.result, regime.result, flow.result, scalper.result, nextCandle.result]
        const preMlOk = preMlSpecialists.filter(s => s.status === 'ok')
        const preMlCalls = preMlOk.filter(s => s.direction === 'CALL').length
        const preMlPuts = preMlOk.filter(s => s.direction === 'PUT').length
        const preMlDir = preMlCalls > preMlPuts ? 'CALL' : preMlPuts > preMlCalls ? 'PUT' : 'WAIT'
        const preMlOpp = preMlDir === 'CALL' ? preMlPuts : preMlDir === 'PUT' ? preMlCalls : Math.max(preMlCalls, preMlPuts)
        const preMlDom = Math.max(preMlCalls, preMlPuts)
        const preMlConflictScore = preMlDom > 0 ? clamp(preMlOpp / preMlDom, 0, 1) : 0
        const preMlConfluenceFamilyScore = (() => {
          const momentumDirs = [momentum.result, macdRes.result, stochRes.result, advanced.result, scalper.result]
          const momentumDir = momentumDirs.some(s => s.direction === 'CALL') && !momentumDirs.some(s => s.direction === 'PUT')
            ? 'CALL'
            : momentumDirs.some(s => s.direction === 'PUT') && !momentumDirs.some(s => s.direction === 'CALL')
              ? 'PUT'
              : 'WAIT'
          const fams = {
            trend: trend.result.direction,
            momentum: momentumDir,
            volatility: boll.result.direction,
            structure: structure.result.direction,
            pa: pa.direction,
            flow: flow.result.direction,
            regime: (regime.result.meta as any)?.avoid ? 'WAIT' : regime.result.direction,
          }
          const vals = Object.values(fams)
          const c = vals.filter(v => v === 'CALL').length
          const p = vals.filter(v => v === 'PUT').length
          return clamp((c - p) / Math.max(1, vals.length), -1, 1)
        })()
        const mlRr = (() => {
          if (lastClose === null || structure.support === null || structure.resistance === null) return null
          if (preMlDir === 'CALL') {
            const risk = lastClose - structure.support
            const reward = structure.resistance - lastClose
            return risk > 0 && reward > 0 ? reward / risk : null
          }
          if (preMlDir === 'PUT') {
            const risk = structure.resistance - lastClose
            const reward = lastClose - structure.support
            return risk > 0 && reward > 0 ? reward / risk : null
          }
          return null
        })()

        const ml = analyzeML(candles, {
          adx14: (regime.result.meta as any)?.adx14 ?? null,
          atrPct: (regime.result.meta as any)?.atrPct ?? null,
          efficiencyRatio: (regime.result.meta as any)?.efficiency ?? null,
          support: structure.support,
          resistance: structure.resistance,
          rrRatio: mlRr,
          conflictScore: preMlConflictScore,
          confluenceFamilyScore: preMlConfluenceFamilyScore,
          regimeLabel: String((regime.result.meta as any)?.regimeLabel ?? ''),
          regimeChop: !!(regime.result.meta as any)?.chopStrong || !!(regime.result.meta as any)?.avoid,
          marketType: extraction.marketType,
          timeframe: extraction.timeframe,
        })

        if (executionProfile === 'rapido') {
          const skipped = (name: string, role: string): SpecialistResult => ({
            id: name as any,
            name,
            role,
            status: 'skipped',
            direction: 'WAIT',
            technicalConfidence: 0,
            dataQuality: 0,
            evidences: [],
            missing: ['Modo rápido: adapter opcional não executado.'],
            justification: 'Adapter opcional pulado no perfil rápido.',
          })
          return { ml, smolvlm: skipped('smolvlm', 'Adapter opcional SmolVLM (não executado no modo rápido)'), chronos: skipped('chronos', 'Adapter opcional Chronos (não executado no modo rápido)') }
        }

        const [smolvlm, chronos] = await Promise.all([
          analyzeWithSmolVLM(input.inputMeta?.imageDataUrl ?? ''),
          analyzeWithChronos(candles),
        ])
        return { ml, smolvlm, chronos }
      },
      onSuccessDetail: (v) => v.ml.status === 'not_trained'
        ? 'ML não treinado / critérios insuficientes'
        : v.ml.status === 'blocked'
          ? `ML bloqueado (${(v.ml.meta as any)?.drift?.status === 'high' ? 'drift alto' : 'dados/critério'})`
          : `ML ${v.ml.direction} (${v.ml.technicalConfidence}%)`,
    })

    // 7b) Confirmation
    const confirmation = await runStage({
      getStages: () => stages, id: 'confirmation', detail: 'Validando confluência, contradições e riscos...', emit, setStages, timeoutMs: stageTimeoutMs, signal: options.signal,
      work: () => {
        const visualOnly = recognitionMode === 'visual_only'
        const markSkippedVisualOnly = (r: SpecialistResult): SpecialistResult => {
          if (!visualOnly) return r
          return {
            ...r,
            status: 'skipped',
            direction: 'WAIT',
            technicalConfidence: 0,
            justification: '[Modo somente evidência visual] Indicador calculado desativado neste modo. ' + (r.justification || ''),
            missing: [...(r.missing || []), 'Modo somente evidência visual ativo: use o reconhecimento visual (cor/legenda/painéis).'],
            meta: { ...(r.meta || {}), skippedByVisualOnlyMode: true },
          }
        }

        const trendR = visualOnly ? markSkippedVisualOnly(trend.result) : trend.result
        const momentumR = visualOnly ? markSkippedVisualOnly(momentum.result) : momentum.result
        const bollR = visualOnly ? markSkippedVisualOnly(boll.result) : boll.result
        const advancedR = visualOnly ? markSkippedVisualOnly(advanced.result) : advanced.result
        const macdR = visualOnly ? markSkippedVisualOnly(macdRes.result) : macdRes.result
        const stochR = visualOnly ? markSkippedVisualOnly(stochRes.result) : stochRes.result
        const paR = visualOnly ? markSkippedVisualOnly(pa) : pa
        const structureR = visualOnly ? markSkippedVisualOnly(structure.result) : structure.result
        const regimeR = visualOnly ? markSkippedVisualOnly(regime.result) : regime.result
        const flowR = visualOnly ? markSkippedVisualOnly(flow.result) : flow.result
        const scalperR = visualOnly ? markSkippedVisualOnly(scalper.result) : scalper.result
        const masterR = visualOnly ? markSkippedVisualOnly(master.result) : master.result
        const nextCandleR = visualOnly ? markSkippedVisualOnly(nextCandle.result) : nextCandle.result
        const mlR = visualOnly ? markSkippedVisualOnly(ml) : ml
        const smolR = visualOnly ? markSkippedVisualOnly(smolvlm) : smolvlm
        const chronosR = visualOnly ? markSkippedVisualOnly(chronos) : chronos

        const preConsensusSpecialists: SpecialistResult[] = [
          dataIntegrity.result,
          visualSpecialist,
          trendR,
          momentumR,
          bollR,
          advancedR,
          macdR,
          stochR,
          paR,
          structureR,
          regimeR,
          flowR,
          scalperR,
          masterR,
          nextCandleR,
          mlR,
          smolR,
          chronosR,
        ]

        const bbLast = boll.series[boll.series.length - 1] ?? null
        const bbPercentB = typeof (boll.result.meta as any)?.percentB === 'number' ? (boll.result.meta as any).percentB : (bbLast?.percentB ?? null)
        const bbBandwidth = typeof (boll.result.meta as any)?.bandwidth === 'number' ? (boll.result.meta as any).bandwidth : (bbLast?.bandwidth ?? null)
        const preDirs = preConsensusSpecialists.filter(s => s.status === 'ok' && !['visual', 'confirmation', 'dataIntegrity', 'master'].includes(s.id))
        const preCalls = preDirs.filter(s => s.direction === 'CALL').length
        const prePuts = preDirs.filter(s => s.direction === 'PUT').length
        const preDominant = preCalls > prePuts ? 'CALL' : prePuts > preCalls ? 'PUT' : 'WAIT'
        const preAgree = preDirs.length > 0 ? Math.max(preCalls, prePuts) / preDirs.length : 0
        const preRR = computeRiskReward(preDominant as any, lastClose, structure.support, structure.resistance)
        const preRRRatio = (() => {
          if (!preRR || preRR === 'N/D') return null
          const m = preRR.match(/1\s*:\s*([0-9.]+)/)
          return m ? Number(m[1]) : null
        })()
        const paMeta: any = pa.meta || {}
        const paPatterns: any[] = Array.isArray(paMeta.patterns) ? paMeta.patterns : []
        const hasClearTrigger = nextCandle.projection.triggerConfirmed === true
          || paPatterns.some(p => p?.confirmed && p?.direction === preDominant && preDominant !== 'WAIT')
          || preAgree >= 0.6

        const confirmation = analyzeConfirmation({
          specialists: preConsensusSpecialists,
          candles,
          extraction,
          dataIntegrity: dataIntegrity.report,
          riskProfile: options.riskProfile ?? 'conservador',
          riskRewardRatio: preRRRatio,
          regimeAvoid: regimeContext.regimeAvoid || regimeContext.regimeChopStrong,
          regimeLabel: regimeContext.regimeLabel,
          adx14: regimeContext.adx14,
          bbPercentB,
          bbBandwidth,
          hasClearTrigger,
        })

        return { confirmation, preConsensusSpecialists }
      },
      onSuccessDetail: (v) => `${(v.confirmation.meta as any)?.verdict ?? 'OK'} • score ${v.confirmation.technicalConfidence}% • ${(v.confirmation.meta as any)?.riskProfile ?? 'conservador'}`,
    })

    const { confirmation: confirmationResult, preConsensusSpecialists } = confirmation

    // 8) Consensus
    const consensusBundle = await runStage({
      getStages: () => stages, id: 'consensus', detail: 'Combinando especialistas e gerando decisão final...', emit, setStages, timeoutMs: stageTimeoutMs, signal: options.signal,
      work: () => {
        const specialists: SpecialistResult[] = [...preConsensusSpecialists, confirmationResult]
        const consensus = buildConsensus({
          extraction,
          specialists,
          candles,
          support: structure.support,
          resistance: structure.resistance,
          analysisTime: analysisStartedAt,
          riskProfile: options.riskProfile ?? 'conservador',
        })
        return { specialists, consensus }
      },
      onSuccessDetail: (v) => `${v.consensus.direction} (confluência ${v.consensus.agreementCount}/${v.consensus.totalEvaluated}, qualidade ${v.consensus.setupQuality})`,
    })

    const { specialists, consensus } = consensusBundle

    // 9) Build result
    const signal = consensus.signal
    const trendLabel = signalToTrend(signal)

    const summary = buildSummary(consensus.direction, specialists, consensus.blockReasons, nextCandle.projection.direction, nextCandle.projection.confidence)
    const summaryNote = consensus.diagnostics?.recommendationReason
      ?? (consensus.blockReasons.length > 0 ? `Avisos: ${consensus.blockReasons[0]}` : (consensus.entryWindow ?? 'Aguardar confirmação de candle fechado.'))

    const recommendation = buildRecommendation(
      consensus.direction,
      consensus.diagnostics?.recommendationReason ?? consensus.reasons[0] ?? '',
      consensus.entryWindow,
      consensus.expirationSuggestion,
      consensus.setupQuality,
      nextCandle.projection.direction,
      nextCandle.projection.confidence,
      consensus.diagnostics?.recommendedAction,
    )

    const legacyPatterns = buildLegacyPatterns(pa, buildNextCandleLegacyPatterns(nextCandle.result))
    // Use the actual specialist results (possibly skipped in visual_only mode) for legacy indicators.
    const trendForLegacy = specialists.find(s => s.id === 'trend') ?? trend.result
    const momentumForLegacy = specialists.find(s => s.id === 'momentum') ?? momentum.result
    const bollForLegacy = specialists.find(s => s.id === 'bollinger') ?? boll.result
    const regimeForLegacy = specialists.find(s => s.id === 'regime') ?? regime.result
    const macdForLegacy = specialists.find(s => s.id === 'macd') ?? macdRes.result
    const stochForLegacy = specialists.find(s => s.id === 'stochastic') ?? stochRes.result
    const advForLegacy = specialists.find(s => s.id === 'advancedMomentum') ?? advanced.result
    const flowForLegacy = specialists.find(s => s.id === 'volumeFlow') ?? flow.result
    const legacyIndicatorsFinal = buildLegacyIndicators(trendForLegacy, momentumForLegacy, bollForLegacy, regimeForLegacy, visualRecognition, macdForLegacy, stochForLegacy, advForLegacy, flowForLegacy)

    const supportStr = structure.supportLabel && structure.supportLabel !== 'N/D'
      ? structure.supportLabel
      : formatLevel(structure.support, extraction.scale)
    const resistanceStr = structure.resistanceLabel && structure.resistanceLabel !== 'N/D'
      ? structure.resistanceLabel
      : formatLevel(structure.resistance, extraction.scale)

    const riskReward = computeRiskReward(consensus.direction, lastClose, structure.support, structure.resistance)

    stages = markStageDone(stages, 'done', `${consensus.direction} • Expiração: ${consensus.expirationSuggestion ?? 'N/D'}`)
    emit()

    const lastCandle = candles[candles.length - 1]
    const atr14 = (regime.result.meta as any)?.atr14 ?? null
    const atrPct = (typeof atr14 === 'number' && lastCandle) ? (atr14 / Math.max(Math.abs(lastCandle.close), 0.0001)) * 100 : null

    const result: AnalysisResult = {
      signal,
      confidence: consensus.setupQuality,
      trend: trendLabel,
      support: supportStr,
      resistance: resistanceStr,
      riskReward,
      breakout: pa.justification.toLowerCase().includes('rompimento') || (structure.result.evidences.some((e) => e.label === 'BOS' || e.label === 'Falso rompimento')),
      entryTime: getBrasiliaTimeFull(analysisStartedAt),
      duration: consensus.expirationSeconds ? (consensus.expirationSeconds === 60 ? '1 min' : `${consensus.expirationSeconds} seg`) : (consensus.expirationMinutes ? `${consensus.expirationMinutes} min` : (extraction.timeframe === 'M5' ? '5 min' : extraction.timeframe === 'M1' ? '1 min' : 'N/D')),
      durationLabel: consensus.expirationSuggestion ?? (extraction.timeframe === 'M5' ? '5 MINUTOS' : extraction.timeframe === 'M1' ? '1 MINUTO' : 'TIMEFRAME N/D'),
      recommendation,
      summary,
      summaryNote,
      patterns: legacyPatterns,
      indicators: legacyIndicatorsFinal,

      direction: consensus.direction,
      timeframe: extraction.timeframe,
      timeframeReason: extraction.timeframeReason,
      marketType: extraction.marketType,
      imageQuality: extraction.qualityScore,
      imageQualityIssues: extraction.qualityIssues,
      extraction: {
        candlesDetected: extraction.candles.length,
        scale: extraction.scale,
        chartAreaFound: !!extraction.chartArea,
        notes: extraction.notes,
        visionMeta: extraction.visionMeta,
      },
      visualRecognition,
      indicatorsSnapshot: {
        ema20: (trend.result.meta as any)?.ema20 ?? null,
        ema50: (trend.result.meta as any)?.ema50 ?? null,
        ema100: (trend.result.meta as any)?.ema100 ?? null,
        ema200: (trend.result.meta as any)?.ema200 ?? null,
        ema20Prev: (trend.result.meta as any)?.ema20Prev ?? null,
        ema50Prev: (trend.result.meta as any)?.ema50Prev ?? null,
        ema200Prev: (trend.result.meta as any)?.ema200Prev ?? null,
        emaSlope20: (trend.result.meta as any)?.slope20 ?? null,
        emaSlope50: (trend.result.meta as any)?.slope50 ?? null,
        emaSlope200: (trend.result.meta as any)?.slope200 ?? null,
        rsi14: (momentum.result.meta as any)?.rsi14 ?? null,
        rsi7: (momentum.result.meta as any)?.rsi7 ?? null,
        rsi14Prev: (momentum.result.meta as any)?.rsi14Prev ?? null,
        rsi7Prev: (momentum.result.meta as any)?.rsi7Prev ?? null,
        bb: boll.series[boll.series.length - 1] ? {
          period: 20,
          stdDev: 2,
          upper: (boll.result.meta as any)?.upper ?? boll.series[boll.series.length - 1]!.upper,
          middle: (boll.result.meta as any)?.middle ?? boll.series[boll.series.length - 1]!.middle,
          lower: (boll.result.meta as any)?.lower ?? boll.series[boll.series.length - 1]!.lower,
          bandwidth: (boll.result.meta as any)?.bandwidth ?? boll.series[boll.series.length - 1]!.bandwidth,
          percentB: (boll.result.meta as any)?.percentB ?? boll.series[boll.series.length - 1]!.percentB,
        } : null,
        atr14: (regime.result.meta as any)?.atr14 ?? null,
        adx14: (regime.result.meta as any)?.adx14 ?? null,
        macdHistogram: (macdRes.result.meta as any)?.histogram ?? null,
        macdSignal: (macdRes.result.meta as any)?.signal ?? null,
        macdLine: (macdRes.result.meta as any)?.macd ?? null,
        stochK: (stochRes.result.meta as any)?.k ?? null,
        stochD: (stochRes.result.meta as any)?.d ?? null,
        cci20: (advanced.result.meta as any)?.cci ?? null,
        williamsR: (advanced.result.meta as any)?.williamsR ?? null,
        vwap: (advanced.result.meta as any)?.vwap ?? null,
        atrPct: atrPct,
        atrPctOfRange: (regime.result.meta as any)?.atrPct ?? atrPct,
        priceZScore: (regime.result.meta as any)?.priceZScore ?? (advanced.result.meta as any)?.priceZScore ?? null,
        slopeNorm: (regime.result.meta as any)?.slopeNorm ?? (trend.result.meta as any)?.slopeNorm ?? null,
        efficiencyRatio: (regime.result.meta as any)?.efficiency ?? null,
        vwapIsProxy: true,
        obvIsProxy: (flow.result.meta as any)?.source !== 'real',
        volumeIsProxy: (flow.result.meta as any)?.source !== 'real',
      },
      specialists,
      consensus,
      nextCandleProjection: nextCandle.projection,
      stages: [...stages],
      generatedAt: analysisStartedAt.toISOString(),
      engineVersion: '3.12.0-auditoria-confiabilidade-contexto',
      schemaVersion: RESULT_SCHEMA_VERSION,
      isSimulated: false,
      dataIntegrity: dataIntegrity.report,
      confluence: consensus.confluence,
      diagnostics: consensus.diagnostics,
      engineWarnings: [...(consensus.blockReasons || []), ...(dataIntegrity.report.issues || []).slice(0, 4)].slice(0, 10),
      recognitionMode,
      userContext: normalizeUserContext(options, extraction),
      setupQualityScore: consensus.setupQuality,
      heuristicDirectionScore: consensus.direction === 'WAIT' ? 0 : consensus.setupQuality,
      calibratedProbability: consensus.statisticalProbability ?? null,
      executionProfile,
    }

    applyCanonicalScores(result)

    if (shouldSaveSnapshot) {
      snapshot = buildSnapshot({
        createdAt: result.generatedAt,
        inputMeta: input.inputMeta,
        extraction,
        visualRecognition,
        specialists,
        consensus,
        result: null,
        stages,
        options: { ...options, executionProfile },
      })
      // Evita referência circular (snapshot.result.snapshot)
      snapshot.result = { ...result, snapshot: undefined }
      result.snapshot = snapshot
    }

    return result
  } catch (error) {
    if (isAbortError(error) || (error && typeof error === 'object' && (error as any).name === 'TimeoutError')) {
      const msg = error instanceof Error ? error.message : String(error)
      // marca estágio running como erro, se houver
      const running = stages.find((s) => s.status === 'running')
      if (running) {
        stages = markStageError(stages, running.id, msg, (error as any)?.name === 'TimeoutError')
      }
      stages = markStageDone(stages, 'done', `Falha: ${msg}`, 'error')
      emit()
    }
    throw error
  }
}

/**
 * Wrapper browser: extrai da imagem (canvas/DOM) e delega ao pipeline puro.
 * 23.2: a lógica de decisão roda no pipeline puro; este wrapper só faz I/O de browser.
 * 23.3: suporta timeout/cancelamento por etapa.
 */
export async function analyzeChartImage(dataUrl: string, onStage?: StageCallback, options?: EngineAnalysisOptions): Promise<AnalysisResult> {
  // 23.2: caminho Node/teste quando extração já vem pronta.
  if (options?.precomputed?.extraction) {
    return analyzeChartFromExtraction({
      extraction: options.precomputed.extraction,
      visualRecognition: options.precomputed.visualRecognition ?? null,
      candles: options.precomputed.candles ?? options.precomputed.extraction.candles,
      onStage,
      options,
      analysisTime: new Date(),
      inputMeta: { imageDataUrl: dataUrl || null, fileName: null },
    })
  }

  const recognitionMode: RecognitionMode = options?.recognitionMode ?? 'hybrid'
  const platform = options?.platform ?? 'auto'
  const stageTimeoutMs = options?.stageTimeoutMs ?? 0
  const analysisStartedAt = new Date()
  let stages = makeStages()
  const emit = () => onStage?.([...stages])
  const setStages = (next: EngineStage[]) => { stages = next }
  emit()

  const runBrowserStage = async <T>(id: string, detail: string, work: () => Promise<T> | T, onSuccess?: (v: T) => { detail?: string; status?: EngineStage['status'] } | string | undefined): Promise<T> => {
    setStages(markStageRunning(stages, id, detail)); emit()
    try {
      const value = await withTimeoutAndSignal(work, { timeoutMs: stageTimeoutMs, signal: options?.signal, stageId: id })
      const success = onSuccess?.(value)
      const successDetail = typeof success === 'string' ? success : success?.detail
      const successStatus = typeof success === 'string' ? 'done' : (success?.status ?? 'done')
      setStages(markStageDone(stages, id, successDetail, successStatus))
      emit()
      return value
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error)
      const timedOut = !!error && typeof error === 'object' && (error as any).name === 'TimeoutError'
      setStages(markStageError(stages, id, msg, timedOut))
      emit()
      throw error
    }
  }

  // 1) Load / prepare image
  await runBrowserStage('loading', 'Carregando imagem e preparando análise...', async () => { await yieldToUI(); return true }, () => 'Imagem carregada')

  // 2) Visual extraction
  const extraction = await runBrowserStage('visual', 'Extraindo candles e estrutura visual...', () => extractChartFromImage(dataUrl), (ex) => ({
    detail: `${ex.candles.length} candles detectados`,
    status: ex.ok ? 'done' : 'error',
  }))
  await yieldToUI()
  if (!extraction.ok) {
    const reason = extraction.visionMeta?.rejectedReason || extraction.qualityIssues[0] || 'Não foi possível extrair candles da imagem.'
    throw new Error(`Imagem não reconhecida como gráfico de candles: ${reason}`)
  }

  // 2b) color recognition (browser-only)
  const visualRecognition = await runBrowserStage(
    'colors',
    `Reconhecendo cores e linhas de indicadores (${platform === 'auto' ? 'auto' : platform}, modo ${recognitionMode})...`,
    () => recognizeVisualIndicators(dataUrl, extraction, { platform, mode: recognitionMode }),
    (vr) => {
      const recognizedCount = vr.indicators.filter((i) => i.status === 'IDENTIFICADO').length
      const partialCount = vr.indicators.filter((i) => i.status === 'PARCIAL').length
      return {
        detail: `${recognizedCount} identificado(s), ${partialCount} parcial(is) | plataforma ${vr.platformUsed}${vr.platformAutoDetected ? ' (auto)' : ''} | ${recognitionMode === 'visual_only' ? 'modo visual' : 'modo híbrido'}`,
        status: vr.status === 'unavailable' ? 'error' : 'done',
      }
    },
  )
  await yieldToUI()

  // Delegate remaining stages to pure pipeline, but keep this function's stage objects for continuity.
  const baseStages = stages
  const mergedOnStage: StageCallback = (nextStages) => {
    const byId = new Map(nextStages.map(s => [s.id, s]))
    stages = baseStages.map(s => {
      if (s.id === 'loading' || s.id === 'visual' || s.id === 'colors') return s
      return byId.get(s.id) ?? s
    })
    for (const ns of nextStages) {
      if (!stages.some(s => s.id === ns.id)) stages.push(ns)
    }
    emit()
  }

  const result = await analyzeChartFromExtraction({
    extraction,
    visualRecognition,
    candles: extraction.candles,
    onStage: mergedOnStage,
    options: {
      ...options,
      platform,
      recognitionMode,
    },
    analysisTime: analysisStartedAt,
    inputMeta: {
      imageDataUrl: dataUrl,
      fileName: null,
    },
  })

  // Ensure loading/visual/colors stages from this wrapper are preserved in final result
  const finalById = new Map(result.stages.map(s => [s.id, s]))
  const mergedStages = stages.map(s => finalById.get(s.id) ?? s)
  result.stages = mergedStages
  return result
}

export { signalLabel } from '../analysis'
export { extractChartFromImage, extractChartFromImageData, buildVisualSpecialist } from './vision'
export { recognizeVisualIndicators, recognizeVisualIndicatorsFromPixels } from './colorRecognition'
export { buildDatasetFromCandles, trainModelFromDataset, saveModel, loadModel, loadDataset, saveDataset, clearModelAndDataset, exportModelBundle, importModelBundle, exportDatasetBundle, importDatasetBundle, detectDrift } from './ml'
export { classifyBlockReason, classifyBlockReasons, mergeBlockCodes } from './blockCodes'
export type { AnalysisResult } from './types'
