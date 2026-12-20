import type {
  Candle,
  ChartExtraction,
  ConsensusResult,
  Direction,
  Signal,
  SpecialistResult,
  ConfluenceSummary,
  DiagnosticSnapshot,
  ConfluenceFactor,
  DecisionAudit,
  DecisionCap,
  DecisionFamily,
  DecisionFamilyScore,
  RiskProfile,
} from './types'
import { clamp, formatNum } from './utils'

interface ConsensusInput {
  extraction: ChartExtraction
  specialists: SpecialistResult[]
  candles: Candle[]
  support: number | null
  resistance: number | null
  analysisTime?: Date
  /** 19.9: Modo de operação (default: conservador). */
  riskProfile?: RiskProfile
}

interface ModeConfig {
  mode: RiskProfile
  minFamilies: number
  minQuality: number
  minGap: number
  minRR: number
  maxOppositeRatio: number
  minSupportCountBase: number
}

function getModeConfig(mode: RiskProfile): ModeConfig {
  switch (mode) {
    case 'agressivo':
      return { mode, minFamilies: 2, minQuality: 42, minGap: 0.40, minRR: 0.8, maxOppositeRatio: 0.85, minSupportCountBase: 2 }
    case 'moderado':
      return { mode, minFamilies: 3, minQuality: 48, minGap: 0.55, minRR: 1.0, maxOppositeRatio: 0.75, minSupportCountBase: 2 }
    case 'conservador':
    default:
      return { mode: 'conservador', minFamilies: 3, minQuality: 55, minGap: 0.75, minRR: 1.2, maxOppositeRatio: 0.65, minSupportCountBase: 2 }
  }
}

function dirToSignal(direction: Direction): Signal {
  if (direction === 'CALL') return 'BUY'
  if (direction === 'PUT') return 'SELL'
  return 'HOLD'
}

function get(name: string, specialists: SpecialistResult[]): SpecialistResult | undefined {
  return specialists.find((s) => s.id === name)
}

function getMeta(meta: unknown): Record<string, unknown> {
  if (!meta || typeof meta !== 'object') return {}
  return meta as Record<string, unknown>
}

function addFactor(factors: ConfluenceFactor[], factor: ConfluenceFactor) {
  factors.push(factor)
}

function weightFor(r: SpecialistResult, opts?: { trendPenaltyFactor?: number; paCapFactor?: number; timeframe?: string; regimeLabel?: string; regimeAvoid?: boolean; regimeChopStrong?: boolean; adx14?: number | null }): number {
  const base: Record<string, number> = {
    trend: 1.2,
    momentum: 1.0,
    bollinger: 0.9,
    priceAction: 1.25,
    structure: 1.0,
    regime: 0.7,
    ml: 0.7,
    smolvlm: 0.35,
    chronos: 0.35,
    visual: 0.25,
    macd: 1.15,
    stochastic: 1.1,
    scalper: 1.25,
    master: 1.6,
    advancedMomentum: 1.1,
    volumeFlow: 1.0,
    nextCandle: 1.35,
    confirmation: 0,
    dataIntegrity: 0,
  }
  let b = base[r.id] ?? 0.5

  // 12.1: MACD peso por timeframe/regime (menor em M1 scalping; maior em tendência M5+)
  if (r.id === 'macd') {
    const tf = opts?.timeframe ?? 'UNKNOWN'
    const strongTrend = typeof opts?.adx14 === 'number' && opts.adx14 >= 25 && !opts?.regimeAvoid
    const chop = !!opts?.regimeChopStrong || !!opts?.regimeAvoid
    if (tf === 'M1') b *= 0.75
    else if (tf === 'M5') b *= strongTrend ? 1.1 : 0.95
    else b *= 0.9
    if (chop) b *= 0.8
    if (strongTrend && (tf === 'M5' || tf === 'M15')) b *= 1.05
  }

  // 13.2: estocástico peso reduzido em tendência forte (ADX alto)
  if (r.id === 'stochastic') {
    const strongTrend = typeof opts?.adx14 === 'number' && opts.adx14 >= 28
    const chop = !!opts?.regimeChopStrong
    if (strongTrend) b *= 0.75
    if (chop) b *= 0.85
  }

  // 11.3: fluxo (proxy) peso reduzido quando inconclusivo
  if (r.id === 'volumeFlow') {
    const inconclusive = !!(r.meta as any)?.inconclusiveProxy
    if (inconclusive) b *= 0.6
  }

  const qualityFactor = clamp(r.dataQuality / 100, 0.25, 1)
  const confFactor = clamp(r.technicalConfidence / 100, 0.2, 1)
  if (r.status !== 'ok') return 0
  let w = b * qualityFactor * (0.55 + confFactor * 0.45)
  // 5.1: tendência não deve dominar em regime lateral/choppy
  if (r.id === 'trend' && opts?.trendPenaltyFactor != null) {
    w *= clamp(opts.trendPenaltyFactor, 0.2, 1)
  }
  // 8.2: teto de contribuição da família PA no consenso
  if (r.id === 'priceAction' && opts?.paCapFactor != null) {
    w *= clamp(opts.paCapFactor, 0.2, 1)
  }
  return w
}

type FamilyId = DecisionFamily

function familyOf(specialistId: string): FamilyId | null {
  switch (specialistId) {
    case 'trend': return 'trend'
    case 'momentum':
    case 'macd':
    case 'stochastic':
    case 'advancedMomentum':
    case 'scalper':
      return 'momentum'
    case 'bollinger': return 'volatility'
    case 'structure': return 'structure'
    case 'priceAction': return 'priceAction'
    case 'volumeFlow': return 'flow'
    case 'regime': return 'regime'
    case 'confirmation': return 'confirmation'
    // nextCandle/ml/smolvlm/chronos/master/visual/dataIntegrity: não contam como família independente de confluência
    default: return null
  }
}

function computeRR(direction: Direction, price: number | null, support: number | null, resistance: number | null): number | null {
  if (price === null || support === null || resistance === null) return null
  if (direction === 'CALL') {
    const reward = resistance - price
    const risk = price - support
    if (risk <= 0 || reward <= 0) return null
    return reward / risk
  }
  if (direction === 'PUT') {
    const reward = price - support
    const risk = resistance - price
    if (risk <= 0 || reward <= 0) return null
    return reward / risk
  }
  return null
}

function formatRR(rr: number | null): string {
  if (rr === null || !Number.isFinite(rr)) return 'N/D'
  return `1:${formatNum(rr, 2)}`
}

function unique<T>(arr: T[]): T[] {
  return Array.from(new Set(arr))
}

function mean(values: number[]): number {
  if (values.length === 0) return 0
  return values.reduce((a, b) => a + b, 0) / values.length
}

function isFiniteNumber(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v)
}

export function buildConsensus(input: ConsensusInput): ConsensusResult {
  const { extraction, specialists, candles } = input
  const modeConfig = getModeConfig(input.riskProfile ?? 'conservador')
  const blockReasons: string[] = []
  const reasons: string[] = []
  const conflicts: string[] = []

  // Hard blocks (only truly critical)
  if (!extraction.ok || extraction.candles.length < 5) {
    blockReasons.push('Imagem/gráfico insuficiente: não foi possível extrair candles suficientes para análise confiável.')
  }
  if (extraction.qualityScore < 20) {
    blockReasons.push(`Qualidade da imagem muito baixa (${extraction.qualityScore}%).`)
  }

  // Soft warnings (do not hard-block by themselves)
  const softWarnings: string[] = []
  if (extraction.qualityScore < 35) softWarnings.push(`Qualidade da imagem baixa (${extraction.qualityScore}%).`)
  if (extraction.candles.length < 20) softWarnings.push(`Poucos candles detectados (${extraction.candles.length}) - análise com menor confirmação histórica.`)
  if (extraction.marketType === 'otc') softWarnings.push('Mercado OTC: maior imprevisibilidade/manipulação possível. Operar com cautela redobrada.')
  if (extraction.timeframe === 'UNKNOWN') softWarnings.push('Timeframe não identificado automaticamente; confirme o tempo gráfico antes de executar.')

  const lastCandle = candles[candles.length - 1]
  if (lastCandle?.possiblyForming) {
    softWarnings.push('Último candle possivelmente em formação; priorize confirmação no fechamento.')
  }

  // Data sufficiency by indicators
  const trend = get('trend', specialists)
  const momentum = get('momentum', specialists)
  const boll = get('bollinger', specialists)
  const pa = get('priceAction', specialists)
  const structure = get('structure', specialists)
  const regime = get('regime', specialists)
  const ml = get('ml', specialists)
  const macdSpec = get('macd', specialists)
  const stochSpec = get('stochastic', specialists)
  const scalperSpec = get('scalper', specialists)
  const masterSpec = get('master', specialists)
  const advSpec = get('advancedMomentum', specialists)
  const flowSpec = get('volumeFlow', specialists)
  const nextCandleSpec = get('nextCandle', specialists)
  const confirmationSpec = get('confirmation', specialists)
  const dataIntegritySpec = get('dataIntegrity', specialists)
  const dataIntegrityMeta = getMeta(dataIntegritySpec?.meta)
  const integrityReport = (dataIntegrityMeta.report as any) || null
  const integrityAction = String(integrityReport?.recommendedAction ?? '')
  const integrityDataClass = String(integrityReport?.dataClass ?? '')
  if (integrityAction === 'NO_TRADE' || integrityDataClass === 'corrompido') {
    blockReasons.push(`Integridade dos dados bloqueou operação (${integrityAction || 'NO_TRADE'} / ${integrityDataClass || 'corrompido'}).`)
  }

  const essentialOk = [trend, momentum, boll, pa, structure, regime, macdSpec, stochSpec, scalperSpec, masterSpec, advSpec, flowSpec, nextCandleSpec]
    .filter((s) => s && s.status === 'ok').length
  if (essentialOk < 3) {
    blockReasons.push('Especialistas essenciais insuficientes com dados válidos para formar consenso.')
  }

  // Regime context
  const regimeMeta = getMeta(regime?.meta)
  const regimeAvoid = !!regimeMeta?.avoid
  const regimeLabel = String(regimeMeta?.regimeLabel ?? '')
  const regimeChopStrong = !!regimeMeta?.chopStrong || /lateral|chop|consolida|baixa volatilidade/i.test(regimeLabel)
  const regimeEfficiency = isFiniteNumber(regimeMeta?.efficiency) ? (regimeMeta.efficiency as number)
    : (isFiniteNumber(regimeMeta?.directionalEfficiency) ? (regimeMeta.directionalEfficiency as number) : null)
  const regimeAlternations = isFiniteNumber(regimeMeta?.alternations) ? (regimeMeta.alternations as number) : null
  const adx14 = isFiniteNumber(regimeMeta?.adx14) ? (regimeMeta.adx14 as number) : null
  const regimeSlopeNorm = isFiniteNumber(regimeMeta?.slopeNorm) ? (regimeMeta.slopeNorm as number) : null
  const regimeAtrPct = isFiniteNumber(regimeMeta?.atrPct) ? (regimeMeta.atrPct as number) : null
  const regimeZScore = isFiniteNumber(regimeMeta?.priceZScore) ? (regimeMeta.priceZScore as number) : null
  const regimeExtremeZ = !!regimeMeta?.extremeZ || (regimeZScore !== null && Math.abs(regimeZScore) >= 2.2)
  const microTrendInMacroRange = !!regimeMeta?.microTrendInMacroRange
  const regimeTransition = typeof regimeMeta?.regimeTransition === 'string' ? (regimeMeta.regimeTransition as string) : null

  if (regimeAvoid) {
    softWarnings.push(`Regime desfavorável: ${String(regimeMeta?.avoidReason ?? regimeMeta?.regimeLabel ?? 'condição de mercado não ideal')}.`)
  }
  if (microTrendInMacroRange) {
    softWarnings.push(`Microtendência dentro de macro lateral (${String(regimeMeta?.microTrendDirection ?? 'N/D')}): risco maior, exigir confirmação extra.`)
  }
  if (regimeTransition && regimeTransition !== 'STABLE') {
    softWarnings.push(`Transição de regime: ${regimeTransition}.`)
  }

  // 9.5 / 19.1: estrutura RANGE / chop
  const structureMeta = getMeta(structure?.meta)
  const structureRangeDetected = !!structureMeta?.rangeDetected
  const structureLabelMeta = typeof structureMeta?.structureLabel === 'string' ? (structureMeta.structureLabel as string) : null
  const structureAmbiguousRange = !structureRangeDetected && structureLabelMeta === 'RANGE'
  if (structureRangeDetected) {
    softWarnings.push(`Estrutura em RANGE/consolidação (${structureLabelMeta ?? 'RANGE'}): priorizar WAIT ou reação nos limites com confirmação.`)
  } else if (structureAmbiguousRange) {
    softWarnings.push(`Estrutura ambígua (RANGE sem caixa confirmada): reduzir convicção e exigir confirmação extra.`)
  }

  // 19.1 Hard block de range/chop (explícito)
  const regimeIsRangeOrChop = regimeChopStrong
    || structureRangeDetected
    || /lateral|range|chop|consolida/i.test(regimeLabel)
  const adxLow = adx14 !== null ? adx14 < 20 : false
  const efficiencyLow = regimeEfficiency !== null ? regimeEfficiency < 0.25 : false
  const alternationHigh = regimeAlternations !== null ? regimeAlternations >= 3 : false
  const hardChopBlock = regimeIsRangeOrChop && (adxLow || efficiencyLow || alternationHigh)
  let hardChopReason: string | null = null
  if (hardChopBlock) {
    const chopReasons: string[] = []
    if (adxLow) chopReasons.push(`ADX baixo (${formatNum(adx14 as number, 1)})`)
    if (efficiencyLow) chopReasons.push(`eficiência direcional baixa (${formatNum((regimeEfficiency as number) * 100, 1)}%)`)
    if (alternationHigh) chopReasons.push(`alternância alta (${regimeAlternations})`)
    if (chopReasons.length === 0) chopReasons.push('condição de chop/range detectada')
    hardChopReason = `Bloqueio P0 (range/chop): regime ${regimeLabel || 'range/chop'} com ${chopReasons.join(' + ')}. WAIT/NO_TRADE.`
  }

  // 5.1: tendência não deve dominar em regime lateral/choppy
  const trendMetaEarly = getMeta(trend?.meta)
  const trendRegimePenaltyFromTrend = typeof trendMetaEarly?.regimePenaltyFactor === 'number' ? (trendMetaEarly.regimePenaltyFactor as number) : null
  const isRegimeChoppyOrRange = regimeChopStrong || regimeAvoid || regimeIsRangeOrChop
  const trendPenaltyFactor = regimeChopStrong
    ? Math.min(0.45, trendRegimePenaltyFromTrend ?? 0.45)
    : (isRegimeChoppyOrRange ? Math.min(0.65, trendRegimePenaltyFromTrend ?? 0.65) : 1)

  // 8.2: teto de contribuição da família PA no consenso
  const paMetaEarly = getMeta(pa?.meta)
  const paRawBull = isFiniteNumber(paMetaEarly?.rawBullPoints) ? (paMetaEarly.rawBullPoints as number) : null
  const paRawBear = isFiniteNumber(paMetaEarly?.rawBearPoints) ? (paMetaEarly.rawBearPoints as number) : null
  const paBull = isFiniteNumber(paMetaEarly?.bullPoints) ? (paMetaEarly.bullPoints as number) : null
  const paBear = isFiniteNumber(paMetaEarly?.bearPoints) ? (paMetaEarly.bearPoints as number) : null
  const paRawMax = Math.max(paRawBull ?? 0, paRawBear ?? 0)
  const paCappedMax = Math.max(paBull ?? 0, paBear ?? 0)
  const paCapFactor = paRawMax > 0 ? clamp((paCappedMax > 0 ? paCappedMax : 2.5) / paRawMax, 0.2, 1) : 1

  // Evaluate directional agreement
  const evaluable = specialists.filter((s) => s.status === 'ok' && !['visual', 'confirmation', 'dataIntegrity', 'master'].includes(s.id))
  // 5.2: consenso usa macro + micro tendência
  const macroTrend = (trendMetaEarly?.macroTrend as any) || null
  const microTrend = (trendMetaEarly?.microTrend as any) || null
  const macroDir = macroTrend?.direction as Direction | undefined
  const microDir = microTrend?.direction as Direction | undefined
  const macroMicroConflict = !!(macroDir && microDir && macroDir !== 'WAIT' && microDir !== 'WAIT' && macroDir !== microDir)
  const macroMicroAligned = !!(macroDir && microDir && macroDir !== 'WAIT' && macroDir === microDir)
  let trendPenaltyFinal = trendPenaltyFactor
  if (macroMicroConflict) {
    trendPenaltyFinal = Math.min(trendPenaltyFinal, 0.7)
    reasons.push(`Tendência macro (${macroDir}) x micro (${microDir}) em conflito: peso da tendência reduzido no consenso.`)
  } else if (macroMicroAligned) {
    reasons.push(`Tendência macro/micro alinhadas (${macroDir}).`)
  } else {
    reasons.push(`Tendência macro/micro sem alinhamento forte (macro=${macroDir ?? 'N/D'}, micro=${microDir ?? 'N/D'}).`)
  }
  const weightCtx = { trendPenaltyFactor: trendPenaltyFinal, paCapFactor, timeframe: extraction.timeframe, regimeLabel, regimeAvoid, regimeChopStrong, adx14 }
  if (trendPenaltyFinal < 1) {
    reasons.push(`Peso da tendência reduzido no consenso (fator ${formatNum(trendPenaltyFinal, 2)})${isRegimeChoppyOrRange ? ' por regime lateral/choppy' : ''}${macroMicroConflict ? ' + conflito macro/micro' : ''}.`)
  }
  if (paCapFactor < 1) {
    reasons.push(`Contribuição de Price Action limitada no consenso (fator ${formatNum(paCapFactor, 2)}; teto de família aplicado).`)
  }

  const callVotes = evaluable.filter((s) => s.direction === 'CALL')
  const putVotes = evaluable.filter((s) => s.direction === 'PUT')
  const waitVotes = evaluable.filter((s) => s.direction === 'WAIT')

  // 19.6 Redundância: pontuação com retorno decrescente por família
  function scoreDirectionByFamily(dir: Direction) {
    let score = 0
    const localSeen: Record<string, number> = {}
    for (const s of evaluable) {
      const fid = familyOf(s.id) || s.id
      const seen = localSeen[fid] ?? 0
      const redundancyFactor = seen === 0 ? 1 : seen === 1 ? 0.55 : seen === 2 ? 0.35 : 0.2
      localSeen[fid] = seen + 1
      const w = weightFor(s, weightCtx) * redundancyFactor
      if (s.direction === dir) score += w
      else if (s.direction === 'WAIT') score += w * 0.1
      else score -= w * 0.18
    }
    const seenConf: Record<string, number> = {}
    for (const s of evaluable) {
      const fid = familyOf(s.id) || s.id
      const seen = seenConf[fid] ?? 0
      seenConf[fid] = seen + 1
      const red = seen === 0 ? 1 : seen === 1 ? 0.5 : 0.25
      if (s.direction === dir) score += (s.technicalConfidence / 100) * 0.45 * red
      else if (s.direction !== 'WAIT') score -= (s.technicalConfidence / 100) * 0.08 * red
    }
    return score
  }

  const callScore = scoreDirectionByFamily('CALL')
  const putScore = scoreDirectionByFamily('PUT')

  // Próximo candle (Price Action puro): metadados lidos antes da direção para permitir o fast-path de PA.
  const nextBull = nextCandleSpec?.direction === 'CALL'
  const nextBear = nextCandleSpec?.direction === 'PUT'
  const nextMeta = getMeta(nextCandleSpec?.meta)
  const nextConf = isFiniteNumber(nextMeta?.nextCandleConfidence) ? (nextMeta.nextCandleConfidence as number) : (nextCandleSpec?.technicalConfidence ?? 0)
  const nextTriggerConfirmed = nextMeta?.triggerConfirmed === true
  const nextLastForming = nextMeta?.lastCandleForming === true
  const nextBiasMeta = (typeof nextMeta?.nextCandleBias === 'string' ? (nextMeta.nextCandleBias as any) : (nextCandleSpec?.direction ?? 'WAIT'))
  const nextStrongBull = nextBull && nextConf >= 60
  const nextStrongBear = nextBear && nextConf >= 60
  const nextStagnation = nextMeta?.stagnation === true
  const nextTriggerLabel = typeof nextMeta?.triggerLabel === 'string' ? nextMeta.triggerLabel : null
  const nextTrendProbable = typeof nextMeta?.trendProbable === 'string' ? nextMeta.trendProbable : null
  const nextPaStrong = nextCandleSpec?.status === 'ok' && nextTriggerConfirmed
    && (nextBull || nextBear) && !nextStagnation && nextConf >= 60
  const nextPaDir: Direction = nextPaStrong ? (nextBull ? 'CALL' : 'PUT') : 'WAIT'

  // Bloqueio P0 de chop só é empurrado se NÃO houver gatilho forte de Price Action do próximo candle.
  if (hardChopReason && !nextPaStrong) blockReasons.push(hardChopReason)

  // Determine leading direction (small margin to avoid random flips)
  let direction: Direction = 'WAIT'
  if (callScore > putScore + 0.35) direction = 'CALL'
  else if (putScore > callScore + 0.35) direction = 'PUT'
  if (nextPaStrong) {
    if (direction !== nextPaDir) {
      reasons.push(`Direção ${nextPaDir} definida pelo gatilho forte de Próximo Candle (Price Action puro${nextTriggerLabel ? `: ${nextTriggerLabel}` : ''}, ${nextConf}%). Indicadores externos ausentes/divergentes não bloqueiam.`)
    }
    direction = nextPaDir
  }
  const paOverride = nextPaStrong && direction === nextPaDir

  let supportScore = 0
  let opposeScore = 0
  let neutralScore = 0
  for (const s of callVotes) {
    if (direction === 'CALL') supportScore += weightFor(s, weightCtx)
    else if (direction === 'PUT') opposeScore += weightFor(s, weightCtx)
  }
  for (const s of putVotes) {
    if (direction === 'PUT') supportScore += weightFor(s, weightCtx)
    else if (direction === 'CALL') opposeScore += weightFor(s, weightCtx)
  }
  for (const s of waitVotes) neutralScore += weightFor(s, weightCtx)

  const dominantCount = direction === 'CALL' ? callVotes.length : direction === 'PUT' ? putVotes.length : 0
  const oppositeCount = direction === 'CALL' ? putVotes.length : direction === 'PUT' ? callVotes.length : 0

  if (oppositeCount > 0 && dominantCount > 0) {
    conflicts.push(`Conflito direcional: ${callVotes.length} especialista(s) apontam CALL, ${putVotes.length} apontam PUT, ${waitVotes.length} aguardam.`)
  }

  const supportingIds = evaluable.filter((s) => s.direction === direction && direction !== 'WAIT').map((s) => s.id)
  const hasTrend = supportingIds.includes('trend')
  const hasMomentum = supportingIds.includes('momentum')
  const hasBB = supportingIds.includes('bollinger')
  const hasPA = supportingIds.includes('priceAction')
  const hasStructure = supportingIds.includes('structure')
  const hasMacd = supportingIds.includes('macd')
  const hasStoch = supportingIds.includes('stochastic')
  const hasScalper = supportingIds.includes('scalper')
  const hasAdv = supportingIds.includes('advancedMomentum')
  const hasFlow = supportingIds.includes('volumeFlow')
  const hasNextCandle = supportingIds.includes('nextCandle')

  // 19.3 Famílias independentes (8 famílias)
  const hasTrendFam = hasTrend
  const hasMomentumFam = hasMomentum || hasAdv || hasMacd || hasStoch || hasScalper
  const hasVolBBFam = hasBB
  const hasStructureFam = hasStructure
  const hasPAFam = hasPA
  const hasFlowFam = hasFlow
  const hasRegimeFam = supportingIds.includes('regime') && direction !== 'WAIT' && !regimeAvoid
  const hasConfFam = confirmationSpec?.status === 'ok' && confirmationSpec.direction === direction && direction !== 'WAIT'
  const familiesSupporting: DecisionFamily[] = []
  if (hasTrendFam) familiesSupporting.push('trend')
  if (hasMomentumFam) familiesSupporting.push('momentum')
  if (hasVolBBFam) familiesSupporting.push('volatility')
  if (hasStructureFam) familiesSupporting.push('structure')
  if (hasPAFam) familiesSupporting.push('priceAction')
  if (hasFlowFam) familiesSupporting.push('flow')
  if (hasRegimeFam) familiesSupporting.push('regime')
  if (hasConfFam) familiesSupporting.push('confirmation')
  const familyCount = familiesSupporting.length
  const independentSupportCount = familyCount

  // Context indicators
  const trendMeta = getMeta(trend?.meta)
  const momMeta = getMeta(momentum?.meta)
  const bbMeta = getMeta(boll?.meta)
  const paMeta = getMeta(pa?.meta)
  const masterMeta = getMeta(masterSpec?.meta)

  const ema20 = isFiniteNumber(trendMeta.ema20) ? (trendMeta.ema20 as number) : null
  const ema50 = isFiniteNumber(trendMeta.ema50) ? (trendMeta.ema50 as number) : null
  const rsi14 = isFiniteNumber(momMeta.rsi14) ? (momMeta.rsi14 as number) : null
  const rsi14Prev = isFiniteNumber(momMeta.rsi14Prev) ? (momMeta.rsi14Prev as number) : null
  const price = candles[candles.length - 1]?.close ?? null

  const callTrendOk = price !== null && ema20 !== null && ema50 !== null ? (price > ema20 && ema20 >= ema50 * 0.999) : false
  const putTrendOk = price !== null && ema20 !== null && ema50 !== null ? (price < ema20 && ema20 <= ema50 * 1.001) : false

  // More permissive momentum triggers (faster)
  const callMomentumOk = rsi14 !== null && rsi14Prev !== null ? (rsi14 > rsi14Prev && rsi14 < 72 && rsi14 > 28) : false
  const putMomentumOk = rsi14 !== null && rsi14Prev !== null ? (rsi14 < rsi14Prev && rsi14 > 28 && rsi14 < 72) : false

  const lastClose = candles[candles.length - 1]?.close ?? null
  const bbLower = isFiniteNumber(bbMeta.lower) ? (bbMeta.lower as number) : null
  const bbUpper = isFiniteNumber(bbMeta.upper) ? (bbMeta.upper as number) : null
  const bbPercentB = isFiniteNumber(bbMeta.percentB) ? (bbMeta.percentB as number) : null
  const bbBandwidth = isFiniteNumber(bbMeta.bandwidth) ? (bbMeta.bandwidth as number) : null
  const callBBok = !!bbMeta.lowerRejection || (!!bbMeta.touchedLower && lastClose !== null && bbLower !== null && lastClose >= bbLower) || (bbPercentB !== null && bbPercentB <= 0.25)
  const putBBok = !!bbMeta.upperRejection || (!!bbMeta.touchedUpper && lastClose !== null && bbUpper !== null && lastClose <= bbUpper) || (bbPercentB !== null && bbPercentB >= 0.75)

  const paPatterns = Array.isArray(paMeta.patterns) ? (paMeta.patterns as any[]) : []
  const callPAok = paPatterns.some((p: any) => p.direction === 'CALL')
  const putPAok = paPatterns.some((p: any) => p.direction === 'PUT')
  const callPAConfirmed = paPatterns.some((p: any) => p.direction === 'CALL' && p.confirmed)
  const putPAConfirmed = paPatterns.some((p: any) => p.direction === 'PUT' && p.confirmed)

  const macdBull = macdSpec?.direction === 'CALL'
  const macdBear = macdSpec?.direction === 'PUT'
  const stochBull = stochSpec?.direction === 'CALL'
  const stochBear = stochSpec?.direction === 'PUT'
  const scalperBull = scalperSpec?.direction === 'CALL'
  const scalperBear = scalperSpec?.direction === 'PUT'
  const advBull = advSpec?.direction === 'CALL'
  const advBear = advSpec?.direction === 'PUT'
  const flowBull = flowSpec?.direction === 'CALL'
  const flowBear = flowSpec?.direction === 'PUT'
  // ---------- 19.4 Strategy playbooks (rigorosos) ----------
  const prevCandle = candles.length >= 2 ? candles[candles.length - 2] : null
  const avgBody = mean(candles.slice(-20).map((c) => c.body))
  const avgRange = mean(candles.slice(-20).map((c) => c.range))
  const lastRange = lastCandle?.range ?? 0
  const lastBody = lastCandle?.body ?? 0
  const isExpansion = avgRange > 0 ? lastRange > avgRange * 1.25 : false
  const isStrongBody = avgBody > 0 ? lastBody > avgBody * 1.1 : lastBody > 0
  const closedOutsideUpper = lastClose !== null && input.resistance !== null && lastClose > input.resistance
  const closedOutsideLower = lastClose !== null && input.support !== null && lastClose < input.support
  const returnedInsideUpper = lastClose !== null && input.resistance !== null && prevCandle !== null ? (prevCandle.close > input.resistance && lastClose <= input.resistance) : false
  const returnedInsideLower = lastClose !== null && input.support !== null && prevCandle !== null ? (prevCandle.close < input.support && lastClose >= input.support) : false
  const fakeoutDetected = !!structureMeta?.fakeoutDetected
  const bbSqueeze = !!bbMeta?.squeeze || !!bbMeta?.bandwidthSqueeze
  const bbExpansion = !!bbMeta?.expansion || (bbBandwidth !== null && bbBandwidth > 0.01)

  // BREAKOUT
  const breakoutCall = structureRangeDetected && isExpansion && closedOutsideUpper && !returnedInsideUpper && !fakeoutDetected && (macdBull || scalperBull || hasFlow) && (isStrongBody || bbExpansion)
  const breakoutPut = structureRangeDetected && isExpansion && closedOutsideLower && !returnedInsideLower && !fakeoutDetected && (macdBear || scalperBear || hasFlow) && (isStrongBody || bbExpansion)

  // PULLBACK
  const pullbackCall = callTrendOk && !isRegimeChoppyOrRange && (rsi14 !== null ? rsi14 >= 40 && rsi14 <= 60 : true) && (callMomentumOk || macdBull || stochBull) && (callPAConfirmed || callBBok || hasStructure)
  const pullbackPut = putTrendOk && !isRegimeChoppyOrRange && (rsi14 !== null ? rsi14 >= 40 && rsi14 <= 60 : true) && (putMomentumOk || macdBear || stochBear) && (putPAConfirmed || putBBok || hasStructure)

  // REVERSAL
  const rsiOversold = rsi14 !== null && rsi14 <= 32
  const rsiOverbought = rsi14 !== null && rsi14 >= 68
  const nearSupport = lastClose !== null && input.support !== null ? Math.abs(lastClose - input.support) <= Math.max(lastRange * 0.8, Math.abs(lastClose) * 0.0015) : !!bbMeta.lowerRejection
  const nearResistance = lastClose !== null && input.resistance !== null ? Math.abs(lastClose - input.resistance) <= Math.max(lastRange * 0.8, Math.abs(lastClose) * 0.0015) : !!bbMeta.upperRejection
  const reversalPatternCall = paPatterns.some((p: any) => p.direction === 'CALL' && p.confirmed && /engolfo|martelo|hammer|pin.?bar|morning|estrela.*manh|harami.*alta|piercing/i.test(String(p.name ?? '')))
  const reversalPatternPut = paPatterns.some((p: any) => p.direction === 'PUT' && p.confirmed && /engolfo|shooting|estrela.*cadente|pin.?bar|evening|estrela.*noite|harami.*baixa|dark.?cloud|enforcad/i.test(String(p.name ?? '')))
  const exhaustionCall = rsiOversold || !!bbMeta.lowerRejection || (bbPercentB !== null && bbPercentB <= 0.1)
  const exhaustionPut = rsiOverbought || !!bbMeta.upperRejection || (bbPercentB !== null && bbPercentB >= 0.9)
  const confirmCall = callMomentumOk || macdBull || stochBull || confirmationSpec?.direction === 'CALL'
  const confirmPut = putMomentumOk || macdBear || stochBear || confirmationSpec?.direction === 'PUT'
  const reversalCall = exhaustionCall && nearSupport && reversalPatternCall && confirmCall
  const reversalPut = exhaustionPut && nearResistance && reversalPatternPut && confirmPut

  // Keep additional context playbooks (only as bonus/confirmers, but still strict)
  const trendFollowCall = callTrendOk && (macdBull || callMomentumOk || hasFlow) && (hasStructure || callBBok || callPAok)
  const trendFollowPut = putTrendOk && (macdBear || putMomentumOk || hasFlow) && (hasStructure || putBBok || putPAok)
  const rsiBbCall = (callBBok && (rsiOversold || callMomentumOk)) || (!!bbMeta.lowerRejection && (rsiOversold || (rsi14 !== null && rsi14 < 50)))
  const rsiBbPut = (putBBok && (rsiOverbought || putMomentumOk)) || (!!bbMeta.upperRejection && (rsiOverbought || (rsi14 !== null && rsi14 > 50)))
  // Playbook NEXT_CANDLE_CONFIRMED: gatilho forte de Price Action puro (não exige indicadores externos).
  const nextCandleCall = nextBull && nextTriggerConfirmed && nextConf >= 60
  const nextCandlePut = nextBear && nextTriggerConfirmed && nextConf >= 60

  const playbooksCall = unique([
    breakoutCall && 'BREAKOUT',
    pullbackCall && 'PULLBACK',
    reversalCall && 'REVERSAL',
    trendFollowCall && 'TREND_FOLLOWING',
    rsiBbCall && 'RSI_BB_REVERSION',
    nextCandleCall && 'NEXT_CANDLE_CONFIRMED',
  ].filter(Boolean) as string[])
  const playbooksPut = unique([
    breakoutPut && 'BREAKOUT',
    pullbackPut && 'PULLBACK',
    reversalPut && 'REVERSAL',
    trendFollowPut && 'TREND_FOLLOWING',
    rsiBbPut && 'RSI_BB_REVERSION',
    nextCandlePut && 'NEXT_CANDLE_CONFIRMED',
  ].filter(Boolean) as string[])

  // Reasons
  reasons.push(`Especialistas avaliáveis: ${evaluable.length}. CALL: ${callVotes.length}, PUT: ${putVotes.length}, WAIT: ${waitVotes.length}.`)
  reasons.push(`Famílias independentes suportando (${direction || 'WAIT'}): ${independentSupportCount}/8 [${familiesSupporting.join(', ') || 'nenhuma'}].`)
  reasons.push(`Score ponderado: CALL ${formatNum(callScore, 2)} x PUT ${formatNum(putScore, 2)} (gap ${formatNum(Math.abs(callScore - putScore), 2)}).`)
  reasons.push(`Modo de operação: ${modeConfig.mode} (mín. famílias=${modeConfig.minFamilies}, mín. qualidade=${modeConfig.minQuality}, mín. gap=${modeConfig.minGap}, mín. R/R=${modeConfig.minRR}).`)
  reasons.push('Calendário econômico: não verificado (sem integração de notícias nesta análise). Não assumir ausência de evento de alto impacto.')

  if (nextCandleSpec && nextCandleSpec.status === 'ok') {
    reasons.push(`Próximo candle projetado: ${nextCandleSpec.direction} (${nextConf}% confiança técnica).`)
  }

  // 19.6 redundância: reportar
  const momentumFamilyMembers = evaluable.filter((s) => familyOf(s.id) === 'momentum')
  const momentumAgree = momentumFamilyMembers.filter((s) => direction !== 'WAIT' && s.direction === direction)
  const momentumOppose = momentumFamilyMembers.filter((s) => direction !== 'WAIT' && s.direction !== 'WAIT' && s.direction !== direction)
  const momentumRedundant = momentumAgree.length >= 3 && !hasStructureFam && !hasRegimeFam
  const redundancyPenalty = momentumRedundant ? 8 : (momentumAgree.length >= 4 && (!hasStructureFam || !hasRegimeFam) ? 5 : 0)
  if (momentumRedundant) {
    reasons.push(`Penalidade por redundância: ${momentumAgree.length} votos de momentum concordam (${momentumAgree.map((s) => s.id).join(', ')}), mas estrutura/regime não confirmam.`)
  }

  if (direction === 'CALL') {
    reasons.push(`Confluência CALL: tendência=${callTrendOk ? 'ok' : 'fraca'}, momentum=${callMomentumOk ? 'ok' : 'fraco'}, BB=${callBBok ? 'ok' : 'neutra'}, PA=${callPAok ? (callPAConfirmed ? 'confirmada' : 'sinal') : 'sem gatilho'}, MACD=${macdBull ? 'ok' : 'neutro'}, Estocástico=${stochBull ? 'ok' : 'neutro'}, ADV=${advBull ? 'ok' : 'neutro'}, Fluxo=${flowBull ? 'ok' : 'neutro'}, Scalper=${scalperBull ? 'ok' : 'neutro'}, Estrutura=${hasStructure ? 'ok' : 'neutra'}, Regime=${hasRegimeFam ? 'ok' : 'neutro'}.`)
  } else if (direction === 'PUT') {
    reasons.push(`Confluência PUT: tendência=${putTrendOk ? 'ok' : 'fraca'}, momentum=${putMomentumOk ? 'ok' : 'fraco'}, BB=${putBBok ? 'ok' : 'neutra'}, PA=${putPAok ? (putPAConfirmed ? 'confirmada' : 'sinal') : 'sem gatilho'}, MACD=${macdBear ? 'ok' : 'neutro'}, Estocástico=${stochBear ? 'ok' : 'neutro'}, ADV=${advBear ? 'ok' : 'neutro'}, Fluxo=${flowBear ? 'ok' : 'neutro'}, Scalper=${scalperBear ? 'ok' : 'neutro'}, Estrutura=${hasStructure ? 'ok' : 'neutra'}, Regime=${hasRegimeFam ? 'ok' : 'neutro'}.`)
  }
  if (playbooksCall.length > 0) reasons.push(`Playbooks CALL detectados (critérios completos): ${playbooksCall.join(', ')}.`)
  if (playbooksPut.length > 0) reasons.push(`Playbooks PUT detectados (critérios completos): ${playbooksPut.join(', ')}.`)

  // 12.2: MACD atrasado / conflito de latência
  const fastBull = callMomentumOk || stochBull || scalperBull || callPAok || nextBull
  const fastBear = putMomentumOk || stochBear || scalperBear || putPAok || nextBear
  const macdLagConflict = (macdBear && fastBull && !macdBull) || (macdBull && fastBear && !macdBear)
  if (macdLagConflict) {
    const msg = `MACD atrasado / conflito de latência: MACD (${macdSpec?.direction ?? 'N/D'}) diverge de gatilhos rápidos (${fastBull ? 'CALL' : 'PUT'}). Em M1, priorizar PA/estrutura/fluxo com confirmação.`
    reasons.push(msg)
    conflicts.push(msg)
    if (macdSpec) {
      macdSpec.evidences = [...(macdSpec.evidences || []), { label: 'MACD atrasado (latência)', value: 'Sim', detail: `MACD ${macdSpec.direction} vs gatilho rápido ${fastBull ? 'CALL' : 'PUT'}` }]
      macdSpec.justification = `${macdSpec.justification} ${msg}`
      macdSpec.meta = { ...(macdSpec.meta || {}), latencyConflict: true, latencyConflictSide: fastBull ? 'CALL' : 'PUT', macdLagging: true }
    }
  } else if (macdSpec) {
    macdSpec.meta = { ...(macdSpec.meta || {}), latencyConflict: false, macdLagging: false }
  }
  if (scalperSpec && regimeMeta) {
    scalperSpec.meta = { ...(scalperSpec.meta || {}), regimeEfficiency, regimeAlternations }
  }

  // Fast decision logic
  let blocked = blockReasons.length > 0
  let finalDirection: Direction = 'WAIT'

  // 19.5 R/R mínimo configurável (pré-cálculo para a direção candidata)
  let rrRatio: number | null = null
  if (direction === 'CALL' || direction === 'PUT') {
    rrRatio = computeRR(direction, lastClose, input.support, input.resistance)
  }

  if (!blocked) {
    const confirmationMetaEarly = getMeta(confirmationSpec?.meta)
    const confirmationVerdictEarly = typeof confirmationMetaEarly.verdict === 'string' ? confirmationMetaEarly.verdict : null
    const confirmationOk = confirmationVerdictEarly === 'OK'

    // Regime chop forte = bloqueio mais forte (19.1 já adicionou hard block; aqui reforço para casos marginais)
    const dirPlaybooks = direction === 'CALL' ? playbooksCall : direction === 'PUT' ? playbooksPut : []
    const exceptionalConfluence = dirPlaybooks.length >= 2 && independentSupportCount >= Math.max(4, modeConfig.minFamilies + 1) && confirmationOk && !microTrendInMacroRange && oppositeCount <= 1
    if (paOverride) {
      softWarnings.push(`Gatilho forte de Próximo Candle (Price Action puro${nextTriggerLabel ? `: ${nextTriggerLabel}` : ''}) prevalece sobre bloqueios de indicadores/regime; confirme no fechamento do candle.`)
    } else if (regimeChopStrong && !hardChopBlock) {
      // Se chop forte mas sem os 3 gatilhos da 19.1, ainda bloquear salvo confluência excepcional
      if (!exceptionalConfluence) {
        blockReasons.push('Regime em lateral/chop forte: operação bloqueada (evitar sinais falsos em mercado sem direção).')
      } else {
        softWarnings.push('Regime lateral/chop forte, mas confluência excepcional detectada - apenas com confirmação e cautela máxima.')
      }
    }
    // 9.5: estrutura RANGE alimenta o bloqueio
    if (!paOverride && structureRangeDetected && !regimeChopStrong && !exceptionalConfluence) {
      blockReasons.push('Estrutura em RANGE (caixa lateral) sem rompimento confirmado: aguardar reação nos limites com confirmação.')
    }

    // 10.4: microtendência em macro lateral => sinal só com qualidade/confirmacao excepcional
    if (microTrendInMacroRange && !regimeChopStrong) {
      softWarnings.push('Microtendência em macro lateral: qualidade limitada e confirmação obrigatória.')
      if (!paOverride && (dirPlaybooks.length < 2 || !confirmationOk || independentSupportCount < Math.max(3, modeConfig.minFamilies))) {
        blockReasons.push('Microtendência em macro lateral sem confluência/confirmação excepcional: aguardar.')
      }
    }

    if (regimeExtremeZ && regimeZScore !== null) {
      softWarnings.push(`Z-score de preço extremo (${formatNum(regimeZScore, 2)}): risco de estiramento/mean reversion.`)
    }
    if (regimeSlopeNorm !== null && Math.abs(regimeSlopeNorm) < 0.01 && (adx14 !== null && adx14 < 18)) {
      softWarnings.push(`Slope normalizado muito baixo (${formatNum(regimeSlopeNorm, 4)}%/bar): mercado sem inclinação direcional clara.`)
    }
    if (regimeEfficiency !== null && regimeEfficiency < 0.2 && (adx14 !== null && adx14 < 22)) {
      if (paOverride) softWarnings.push('Eficiência direcional baixa/ADX baixo (indicador externo): aviso, não bloqueia o gatilho de Price Action.')
      else blockReasons.push('Eficiência direcional muito baixa com ADX baixo: contexto de chop, não operar.')
    }

    // 16.3: master excluído dos gatilhos rápidos
    const callFast = [callMomentumOk, callBBok, callPAok, macdBull, stochBull, scalperBull, advBull, flowBull, nextBull].filter(Boolean).length
    const putFast = [putMomentumOk, putBBok, putPAok, macdBear, stochBear, scalperBear, advBear, flowBear, nextBear].filter(Boolean).length
    const callContext = [callTrendOk, hasStructure, hasBB, hasMacd, hasAdv, hasFlow, hasNextCandle].filter(Boolean).length
    const putContext = [putTrendOk, hasStructure, hasBB, hasMacd, hasAdv, hasFlow, hasNextCandle].filter(Boolean).length

    // extra no-trade checks
    const noTradeChop = bbPercentB !== null && bbPercentB > 0.4 && bbPercentB < 0.6 && !callPAConfirmed && !putPAConfirmed && !macdBull && !macdBear
    const weakConsensus = Math.abs(callScore - putScore) < 0.35

    if (direction === 'CALL') {
      const hasFastTrigger = callFast >= 2
      const hasContext = callContext >= 1 || independentSupportCount >= modeConfig.minSupportCountBase
      const hasPlaybook = playbooksCall.length >= 1
      const strongContradiction = putTrendOk && putPAConfirmed && putBBok && oppositeCount >= 3
      const softContradiction = oppositeCount >= Math.max(3, dominantCount) || (dominantCount > 0 && (oppositeCount / dominantCount) > modeConfig.maxOppositeRatio)

      if (paOverride) {
        if (strongContradiction || softContradiction) softWarnings.push('Indicadores externos divergentes do gatilho de Price Action: divergência registrada, sem bloquear (decisão soberana do próximo candle).')
        if (rrRatio !== null && rrRatio < modeConfig.minRR) softWarnings.push(`R/R insuficiente para CALL (${formatRR(rrRatio)} < 1:${formatNum(modeConfig.minRR, 2)}): aviso, não bloqueia o gatilho de Price Action.`)
        if (independentSupportCount < modeConfig.minFamilies) softWarnings.push(`Poucas famílias independentes (${independentSupportCount}/${modeConfig.minFamilies}), mas gatilho de Próximo Candle confirmado por Price Action.`)
      } else {
        if (!hasFastTrigger && !hasPlaybook) blockReasons.push('CALL sem gatilho rápido suficiente (mínimo 2 confirmações rápidas) ou playbook válido.')
        if (!hasContext) blockReasons.push('CALL sem contexto mínimo (tendência/estrutura/BB/MACD/próximo candle).')
        if (independentSupportCount < modeConfig.minFamilies) blockReasons.push(`Confluência independente insuficiente para CALL (${independentSupportCount}/${modeConfig.minFamilies} famílias mínimas).`)
        if (strongContradiction) blockReasons.push('Contradição forte contra CALL (tendência/PA/BB opostos).')
        if (softContradiction) blockReasons.push('Muitos especialistas/famílias em direção oposta para CALL.')
        if (regimeAvoid && !hasFastTrigger && playbooksCall.length < 2) blockReasons.push('Regime desfavorável e sem gatilho rápido forte para CALL.')
        if (noTradeChop && weakConsensus && playbooksCall.length === 0) blockReasons.push('Zona de indecisão (meio da Bollinger + sem gatilho claro).')
        if (playbooksCall.length === 0 && callFast < 3) blockReasons.push('Nenhum playbook CALL com critérios completos detectado (ex.: BREAKOUT, PULLBACK, REVERSAL).')
        // 19.5 R/R mínimo
        if (rrRatio !== null && rrRatio < modeConfig.minRR) blockReasons.push(`R/R insuficiente para CALL (${formatRR(rrRatio)} < 1:${formatNum(modeConfig.minRR, 2)}).`)
      }
      if (rrRatio === null && (input.support === null || input.resistance === null)) softWarnings.push('R/R não calculável (suporte/resistência ausentes): reduzir convicção.')
      if (blockReasons.length === 0) finalDirection = 'CALL'
    } else if (direction === 'PUT') {
      const hasFastTrigger = putFast >= 2
      const hasContext = putContext >= 1 || independentSupportCount >= modeConfig.minSupportCountBase
      const hasPlaybook = playbooksPut.length >= 1
      const strongContradiction = callTrendOk && callPAConfirmed && callBBok && oppositeCount >= 3
      const softContradiction = oppositeCount >= Math.max(3, dominantCount) || (dominantCount > 0 && (oppositeCount / dominantCount) > modeConfig.maxOppositeRatio)

      if (paOverride) {
        if (strongContradiction || softContradiction) softWarnings.push('Indicadores externos divergentes do gatilho de Price Action: divergência registrada, sem bloquear (decisão soberana do próximo candle).')
        if (rrRatio !== null && rrRatio < modeConfig.minRR) softWarnings.push(`R/R insuficiente para PUT (${formatRR(rrRatio)} < 1:${formatNum(modeConfig.minRR, 2)}): aviso, não bloqueia o gatilho de Price Action.`)
        if (independentSupportCount < modeConfig.minFamilies) softWarnings.push(`Poucas famílias independentes (${independentSupportCount}/${modeConfig.minFamilies}), mas gatilho de Próximo Candle confirmado por Price Action.`)
      } else {
        if (!hasFastTrigger && !hasPlaybook) blockReasons.push('PUT sem gatilho rápido suficiente (mínimo 2 confirmações rápidas) ou playbook válido.')
        if (!hasContext) blockReasons.push('PUT sem contexto mínimo (tendência/estrutura/BB/MACD/próximo candle).')
        if (independentSupportCount < modeConfig.minFamilies) blockReasons.push(`Confluência independente insuficiente para PUT (${independentSupportCount}/${modeConfig.minFamilies} famílias mínimas).`)
        if (strongContradiction) blockReasons.push('Contradição forte contra PUT (tendência/PA/BB opostos).')
        if (softContradiction) blockReasons.push('Muitos especialistas/famílias em direção oposta para PUT.')
        if (regimeAvoid && !hasFastTrigger && playbooksPut.length < 2) blockReasons.push('Regime desfavorável e sem gatilho rápido forte para PUT.')
        if (noTradeChop && weakConsensus && playbooksPut.length === 0) blockReasons.push('Zona de indecisão (meio da Bollinger + sem gatilho claro).')
        if (playbooksPut.length === 0 && putFast < 3) blockReasons.push('Nenhum playbook PUT com critérios completos detectado (ex.: BREAKOUT, PULLBACK, REVERSAL).')
        // 19.5 R/R mínimo
        if (rrRatio !== null && rrRatio < modeConfig.minRR) blockReasons.push(`R/R insuficiente para PUT (${formatRR(rrRatio)} < 1:${formatNum(modeConfig.minRR, 2)}).`)
      }
      if (rrRatio === null && (input.support === null || input.resistance === null)) softWarnings.push('R/R não calculável (suporte/resistência ausentes): reduzir convicção.')
      if (blockReasons.length === 0) finalDirection = 'PUT'
    } else {
      blockReasons.push('Sem direção dominante entre os especialistas.')
    }
  }

  // 19.5 guarda final de R/R (mesmo se outros bloqueios não foram avaliados no branch)
  // Com gatilho forte de Próximo Candle (Price Action puro), R/R é aviso, não bloqueio.
  if (finalDirection !== 'WAIT' && rrRatio !== null && rrRatio < modeConfig.minRR && !paOverride) {
    const rrMsg = `R/R insuficiente (${formatRR(rrRatio)} < 1:${formatNum(modeConfig.minRR, 2)}).`
    if (!blockReasons.some((b) => b.includes('R/R insuficiente'))) blockReasons.push(rrMsg)
    finalDirection = 'WAIT'
  }
  // Fast-path PA: remove bloqueios de indicadores externos/regras auxiliares; mantém apenas bloqueios duros de dados/integridade.
  if (paOverride && finalDirection !== 'WAIT') {
    const hardBlockRe = /Imagem\/gráfico insuficiente|Qualidade da imagem muito baixa|Integridade dos dados bloqueou|Especialistas essenciais insuficientes/i
    const kept = blockReasons.filter((b) => hardBlockRe.test(b))
    blockReasons.length = 0
    blockReasons.push(...kept)
  }

  blocked = blockReasons.length > 0 || finalDirection === 'WAIT'
  if (finalDirection === 'WAIT' && !reasons.some((r) => r.includes('WAIT'))) {
    reasons.push('Decisão final: WAIT (aguardar). Melhor não operar sem confluência validada.')
  }

  // Setup quality (NOT win probability)
  const supportTotal = supportScore + opposeScore + neutralScore
  const agreementRatio = supportTotal > 0 ? supportScore / supportTotal : 0
  const conflictPenalty = oppositeCount * 6 + conflicts.length * 4 + (regimeAvoid ? 6 : 0)
  const qualityPenalty = clamp((40 - extraction.qualityScore) * 0.5, 0, 18) + (extraction.candles.length < 20 ? 6 : 0) + (extraction.marketType === 'otc' ? 8 : 0)

  // Bônus por diversidade de FAMÍLIAS (não por indicador isolado). Isso evita inflação por indicadores correlacionados.
  const alignmentBonus =
    (hasTrendFam ? 2.0 : 0) +
    (hasMomentumFam ? 1.5 : 0) +
    (hasVolBBFam ? 0.8 : 0) +
    (hasStructureFam ? 1.5 : 0) +
    (hasPAFam ? 1.5 : 0) +
    (hasFlowFam ? 0.8 : 0) +
    (hasRegimeFam ? 1.0 : 0) +
    (hasConfFam ? 1.2 : 0)

  const scoreGap = Math.abs(callScore - putScore)
  const gapBonus = clamp(scoreGap * 3.2, 0, 10)
  const playbookBonus = finalDirection === 'CALL'
    ? Math.min(12, playbooksCall.length * 6)
    : finalDirection === 'PUT'
      ? Math.min(12, playbooksPut.length * 6)
      : 0
  const noPlaybookNow = finalDirection !== 'WAIT' && ((finalDirection === 'CALL' && playbooksCall.length === 0) || (finalDirection === 'PUT' && playbooksPut.length === 0))
  const noPlaybookPenalty = noPlaybookNow ? 10 : 0

  const chopPenalty = (adx14 !== null && adx14 < 18 && familyCount <= 3) ? 10 : 0
  const weakGapPenalty = scoreGap < 0.6 ? 10 : scoreGap < 1.0 ? 5 : 0

  // 19.5 R/R penalty
  let rrPenalty = 0
  if (rrRatio !== null) {
    if (rrRatio < 1) rrPenalty += 14
    else if (rrRatio < modeConfig.minRR) rrPenalty += 10
    else if (rrRatio < 1.5) rrPenalty += 3
  } else if (finalDirection !== 'WAIT') {
    rrPenalty += 5 // unknown RR
  }

  // Penalidade por falta de confirmação estrutural / falso rompimento / contexto ambíguo
  const fakeoutPenalty = fakeoutDetected ? 8 : 0
  const formingCandlePenalty = lastCandle?.possiblyForming ? 6 : 0
  const unknownTfPenalty = extraction.timeframe === 'UNKNOWN' ? 4 : 0
  const ambiguousStructurePenalty = (structureAmbiguousRange && !structureRangeDetected) ? 4 : 0
  const transitionPenalty = (regimeTransition && regimeTransition !== 'STABLE') ? 4 : 0
  const macroMicroConflictPenalty = macroMicroConflict ? 6 : 0
  const lowFamilyPenalty = independentSupportCount <= 2 ? 6 : independentSupportCount === 3 ? 2 : 0

  let setupQuality = Math.round(
    16 +
      agreementRatio * 24 +
      familyCount * 3.8 +
      alignmentBonus +
      gapBonus +
      playbookBonus +
      (finalDirection !== 'WAIT' ? 6 : 0) -
      conflictPenalty -
      qualityPenalty -
      chopPenalty -
      weakGapPenalty -
      noPlaybookPenalty -
      redundancyPenalty -
      rrPenalty -
      fakeoutPenalty -
      formingCandlePenalty -
      unknownTfPenalty -
      ambiguousStructurePenalty -
      transitionPenalty -
      macroMicroConflictPenalty -
      lowFamilyPenalty,
  )
  setupQuality = clamp(setupQuality, 0, 99)
  const rawSetupQuality = setupQuality

  // 19.2 Caps por condição (P0)
  const caps: DecisionCap[] = []
  const dataPartial = extraction.qualityScore < 40 || extraction.candles.length < 20 || extraction.ok === false
  caps.push({ code: 'DATA_PARTIAL', maxScore: 60, applied: dataPartial, reason: 'Dados parciais (qualidade/candles insuficientes).' })
  const conflictStructural = conflicts.length >= 1 || oppositeCount >= Math.max(3, dominantCount) || (regimeChopStrong && oppositeCount >= 1) || macroMicroConflict
  caps.push({ code: 'CONFLICT_STRUCTURAL', maxScore: 55, applied: conflictStructural, reason: 'Conflito estrutural (direções opostas/macro-micro/regime conflitante).' })
  caps.push({ code: 'REGIME_UNFAVORABLE', maxScore: 50, applied: regimeAvoid, reason: 'Regime desfavorável (chop/lateral/volatilidade hostil).' })
  caps.push({ code: 'CANDLE_FORMING', maxScore: 55, applied: !!lastCandle?.possiblyForming, reason: 'Último candle possivelmente em formação.' })
  caps.push({ code: 'NO_PLAYBOOK', maxScore: 60, applied: noPlaybookNow, reason: 'Sem playbook com critérios completos.' })

  // 19.2 "Nenhum cenário ambíguo passa de 60"
  const ambiguous = dataPartial || conflictStructural || regimeAvoid || !!lastCandle?.possiblyForming || noPlaybookNow
    || extraction.timeframe === 'UNKNOWN' || rrRatio === null || hardChopBlock || structureAmbiguousRange || independentSupportCount < modeConfig.minFamilies
  caps.push({ code: 'AMBIGUOUS_CONTEXT', maxScore: 60, applied: ambiguous && !dataPartial && !conflictStructural && !regimeAvoid && !lastCandle?.possiblyForming && !noPlaybookNow, reason: 'Contexto ambíguo (TF desconhecido, R/R ausente, chop, suporte fraco ou estrutura ambígua).' })

  // Fast-path PA: caps de indicadores externos/contexto não derrubam a qualidade do setup de Price Action.
  const capApplies = (cap: DecisionCap): boolean => cap.applied && (!paOverride || cap.code === 'DATA_PARTIAL')
  for (const cap of caps) {
    if (capApplies(cap)) setupQuality = Math.min(setupQuality, cap.maxScore)
  }
  // Hard chop também limita forte (salvo gatilho forte de PA)
  if (hardChopBlock && !paOverride) setupQuality = Math.min(setupQuality, 45)
  if (microTrendInMacroRange && !paOverride) setupQuality = Math.min(setupQuality, 55)

  // Blocked => teto extra
  if (blocked) setupQuality = Math.min(setupQuality, 55)

  // Confirmation specialist influence
  const confirmationMeta = getMeta(confirmationSpec?.meta)
  const confirmationVerdict = typeof confirmationMeta.verdict === 'string' ? (confirmationMeta.verdict as string) : null
  const confirmationScore = isFiniteNumber(confirmationMeta.confirmationScore) ? (confirmationMeta.confirmationScore as number) : null
  const confirmationRiskFlags = Array.isArray(confirmationMeta.riskFlags) ? (confirmationMeta.riskFlags as string[]) : []
  const confirmationContradictions = Array.isArray(confirmationMeta.contradictions) ? (confirmationMeta.contradictions as string[]) : []
  const confirmationConfirmations = Array.isArray(confirmationMeta.confirmations) ? (confirmationMeta.confirmations as string[]) : []
  if (confirmationScore !== null) {
    const delta = Math.round((confirmationScore - 50) * 0.12)
    setupQuality = clamp(setupQuality + delta, 0, 99)
    // Reaplicar caps após delta
    for (const cap of caps) {
      if (capApplies(cap)) setupQuality = Math.min(setupQuality, cap.maxScore)
    }
    if (hardChopBlock && !paOverride) setupQuality = Math.min(setupQuality, 45)
    if (blocked) setupQuality = Math.min(setupQuality, 55)
  }
  if (confirmationVerdict === 'NO_TRADE') {
    blockReasons.push('Módulo de confirmação recomendou NÃO OPERAR devido a risco/qualidade de dados.')
    if (finalDirection !== 'WAIT') {
      finalDirection = 'WAIT'
      setupQuality = Math.min(setupQuality, 45)
    }
  } else if (confirmationVerdict === 'WAIT_CONFIRMATION' && finalDirection !== 'WAIT') {
    blockReasons.push('Módulo de confirmação recomendou AGUARDAR CONFIRMAÇÃO antes de entrar.')
    finalDirection = 'WAIT'
    setupQuality = Math.min(setupQuality, 55)
  }

  // 19.5 + 19.3 + 19.2: downgrade final se sinal fraco
  if (!blocked && finalDirection !== 'WAIT') {
    if (paOverride) {
      // Price Action puro: qualidade/gap/famílias são consultivos; piso de qualidade para o setup PA forte.
      const paFloor = clamp(Math.round(52 + nextConf * 0.36), 62, 86)
      setupQuality = Math.max(setupQuality, paFloor)
      softWarnings.push(`Sinal ${finalDirection} sustentado por gatilho forte de Próximo Candle (Price Action puro${nextTriggerLabel ? `: ${nextTriggerLabel}` : ''}, confiança ${nextConf}%).`)
    } else {
      const minQuality = regimeAvoid ? Math.max(modeConfig.minQuality, 60) : modeConfig.minQuality
      const minGap = regimeAvoid ? Math.max(modeConfig.minGap, 1.0) : modeConfig.minGap
      if (setupQuality < minQuality || scoreGap < minGap) {
        blockReasons.push(`Sinal ${finalDirection} fraco após calibração (qualidade ${setupQuality}/100, gap ${formatNum(scoreGap, 2)}, mínimos ${minQuality}/${formatNum(minGap, 2)}). WAIT recomendado.`)
        finalDirection = 'WAIT'
        blocked = true
        setupQuality = Math.min(setupQuality, 50)
      }
      // 19.3 mínimo de famílias
      if (finalDirection !== 'WAIT' && independentSupportCount < modeConfig.minFamilies) {
        blockReasons.push(`Confluência por famílias insuficiente (${independentSupportCount}/${modeConfig.minFamilies}). WAIT recomendado.`)
        finalDirection = 'WAIT'
        blocked = true
        setupQuality = Math.min(setupQuality, 50)
      }
    }
  }

  blocked = blockReasons.length > 0 || finalDirection === 'WAIT'
  // Reaplicar caps finais
  for (const cap of caps) {
    if (capApplies(cap)) setupQuality = Math.min(setupQuality, cap.maxScore)
  }
  if (hardChopBlock && !paOverride) setupQuality = Math.min(setupQuality, 45)
  if (blocked) setupQuality = Math.min(setupQuality, 55)
  if (paOverride && !blocked) {
    setupQuality = clamp(Math.max(setupQuality, Math.round(52 + nextConf * 0.36)), 60, 88)
  }

  // Regra de honestidade: 90+ só com evidência excepcional e independente (nunca por indicadores alinhados isoladamente).
    // Regra de honestidade: 90+ só com evidência excepcional e independente (nunca por indicadores alinhados isoladamente).
  if (setupQuality >= 90) {
    const hasPlaybookForDir = (finalDirection === 'CALL' && playbooksCall.length > 0) || (finalDirection === 'PUT' && playbooksPut.length > 0)
    const exceptional = !ambiguous && !blocked && !dataPartial && !conflictStructural && !regimeAvoid && !macroMicroConflict
      && !fakeoutDetected && !lastCandle?.possiblyForming && extraction.timeframe !== 'UNKNOWN'
      && independentSupportCount >= 5 && hasPlaybookForDir && conflicts.length === 0
      && rrRatio != null && rrRatio >= 1.5 && scoreGap >= 1.4
      && confirmationVerdict === 'OK'
    if (!exceptional) {
      setupQuality = Math.min(setupQuality, 84)
    }
  }

  // Statistical probability only from ML when trained, calibrated and ready for production
  const mlMeta = getMeta(ml?.meta)
  const pUp = isFiniteNumber(mlMeta.pUp) ? (mlMeta.pUp as number) : null
  const mlReady = !!mlMeta.readyForProduction
  const statisticalProbability = ml && ml.status === 'ok' && pUp != null && mlReady
    ? (finalDirection === 'CALL' ? pUp : finalDirection === 'PUT' ? 1 - pUp : null)
    : null

  const confidenceLabel = statisticalProbability != null
    ? `Qualidade do setup ${setupQuality}/100; probabilidade estatística calibrada do modelo local ${(statisticalProbability * 100).toFixed(1)}% (não é garantia).`
    : `Qualidade do setup ${setupQuality}/100 (sem probabilidade estatística calibrada validada).`

  // Opportunity / speed / expiration
  // "Oportunidade" = qualidade heurística do setup (NÃO probabilidade de acerto). Derivada do consenso calibrado.
  const masterOpportunity = isFiniteNumber(masterMeta.opportunityScore) ? (masterMeta.opportunityScore as number) : null
  const familyAlignmentScore = clamp(Math.round((familyCount / 8) * 100), 0, 100)
  const derivedOpportunity = clamp(Math.round(setupQuality * 0.75 + familyAlignmentScore * 0.15 + (agreementRatio * 100) * 0.10), 0, 98)
  // Se o master estiver disponível, usa apenas como ajuste leve (não como fonte primária), para evitar inflação.
  let opportunityScore = masterOpportunity !== null
    ? clamp(Math.round(derivedOpportunity * 0.8 + Math.min(masterOpportunity, 85) * 0.2), 0, 98)
    : derivedOpportunity
  // 16.2: limitar opportunityScore por bloqueios
  const regimeBad = regimeAvoid || regimeChopStrong
  if (blocked) opportunityScore = Math.min(opportunityScore, 45)
  if (regimeBad) opportunityScore = Math.min(opportunityScore, 50)
  if (conflictStructural) opportunityScore = Math.min(opportunityScore, 45)
  if (dataPartial) opportunityScore = Math.min(opportunityScore, 55)
  if (finalDirection === 'WAIT') opportunityScore = Math.min(opportunityScore, 55)
  if (ambiguous) opportunityScore = Math.min(opportunityScore, 58)
  if (noPlaybookNow) opportunityScore = Math.min(opportunityScore, 55)

  let signalSpeed: 'RAPIDO' | 'MODERADO' | 'LENTO' = 'LENTO'
  const hasFastTriggerSignal = (finalDirection === 'CALL' && [macdBull, stochBull, scalperBull, callPAok, callMomentumOk].filter(Boolean).length >= 2)
    || (finalDirection === 'PUT' && [macdBear, stochBear, scalperBear, putPAok, putMomentumOk].filter(Boolean).length >= 2)
  if (finalDirection !== 'WAIT' && hasFastTriggerSignal && setupQuality >= Math.max(55, modeConfig.minQuality)) signalSpeed = 'RAPIDO'
  else if (finalDirection !== 'WAIT' && setupQuality >= Math.max(45, modeConfig.minQuality - 5)) signalSpeed = 'MODERADO'
  else signalSpeed = 'LENTO'

  // 19.7 Entrada/expiração responsáveis
  let entryWindow: string | null = null
  let expirationSuggestion: string | null = null
  let expirationBasis: string | null = null
  let expirationMinutes: number | null = null
  let expirationSeconds: number | null = null
  let expirationAlt: string | null = null
  let entryTimeExact: string | null = null
  let entryTimeBasis: string | null = null

  if (!blocked && finalDirection !== 'WAIT') {
    // Padrão: aguardar fechamento do candle atual (sem horário exato - sem sincronização)
    const tf = extraction.timeframe
    if (tf === 'UNKNOWN') {
      entryWindow = 'Aguardar fechamento do candle atual e confirmar gatilho no próximo candle fechado. Confirmar timeframe antes de executar.'
      expirationSuggestion = 'Faixa curta/média (1-2 candles) dependente do timeframe real. Confirmar TF antes de definir expiração.'
      expirationAlt = 'Sem expiração determinística enquanto o timeframe não estiver confirmado.'
      expirationBasis = `Base: análise local (qualidade ${setupQuality}/100, famílias ${independentSupportCount}/8, velocidade ${signalSpeed}). TF desconhecido => usar faixa, não valor fixo.`
      expirationMinutes = null
      expirationSeconds = null
    } else {
      const tfLabel = tf
      const candlesHorizon = signalSpeed === 'RAPIDO' ? 1 : signalSpeed === 'MODERADO' ? 2 : 2
      const minMin = tf === 'M1' ? candlesHorizon : tf === 'M5' ? candlesHorizon * 5 : 15 * candlesHorizon
      const maxMin = tf === 'M1' ? candlesHorizon + 1 : tf === 'M5' ? (candlesHorizon + 1) * 5 : 15 * (candlesHorizon + 1)
      entryWindow = `Aguardar fechamento do candle atual (${tfLabel}) e confirmar gatilho antes de entrar.`
      expirationSuggestion = `Faixa: ${minMin}-${maxMin} min (${candlesHorizon}-${candlesHorizon + 1} candles em ${tfLabel}), conforme confirmação.`
      expirationAlt = tf === 'M1' ? 'Alternativa conservadora: 2-3 min (2-3 candles).' : tf === 'M5' ? 'Alternativa conservadora: 10-15 min.' : 'Alternativa conservadora: 30-45 min.'
      expirationMinutes = minMin
      expirationSeconds = minMin * 60
      expirationBasis = `Base: análise local (qualidade ${setupQuality}/100, famílias ${independentSupportCount}/8, velocidade ${signalSpeed}, R/R ${formatRR(rrRatio)}, TF ${tfLabel}). Faixa dependente do TF informado, sem sincronização de relógio com a corretora.`
    }
    entryTimeExact = null // 19.7: sem horário exato sem sincronização
    entryTimeBasis = 'Sem horário exato: não há sincronização de relógio com a corretora. Use o fechamento do candle atual como referência.'
  } else {
    entryWindow = 'Sem entrada: aguardar fechamento do candle atual e nova confirmação.'
    expirationSuggestion = null
    expirationAlt = null
    expirationBasis = null
    expirationMinutes = null
    expirationSeconds = null
    entryTimeExact = null
    entryTimeBasis = null
  }

  // If master provided explicit expiration and we don't have a better one, use it as range context
  const masterExpMin = isFiniteNumber(masterMeta.expirationMinutes) ? (masterMeta.expirationMinutes as number) : null
  const masterExpAlt = typeof masterMeta.expirationAlt === 'string' ? (masterMeta.expirationAlt as string) : null
  if (!blocked && finalDirection !== 'WAIT' && masterExpMin && !expirationMinutes && extraction.timeframe !== 'UNKNOWN') {
    expirationMinutes = masterExpMin
    expirationSeconds = masterExpMin * 60
    expirationSuggestion = `Faixa sugerida: ~${masterExpMin} min (referência master, dependente do TF ${extraction.timeframe}).`
    expirationAlt = masterExpAlt || expirationAlt
  }

  const matchedPlaybooks = finalDirection === 'CALL' ? playbooksCall : finalDirection === 'PUT' ? playbooksPut : []
  if (matchedPlaybooks.length > 0) {
    reasons.push(`Playbooks confirmados (${finalDirection}): ${matchedPlaybooks.join(', ')}.`)
  } else if (finalDirection !== 'WAIT') {
    reasons.push(`Nenhum playbook clássico com critérios completos para ${finalDirection} (sinal baseado em confluência parcial).`)
  }

  // 18.1 soberania confirmação/integridade
  const confirmationBlocks = confirmationVerdict === 'NO_TRADE' || confirmationVerdict === 'WAIT_CONFIRMATION'
  const integrityBlocks = integrityAction === 'NO_TRADE' || integrityDataClass === 'corrompido'
  if (confirmationBlocks || integrityBlocks) {
    if (finalDirection !== 'WAIT') {
      blockReasons.push(`Bloqueio soberano: ${confirmationBlocks ? `confirmação=${confirmationVerdict}` : `integridade=${integrityAction || integrityDataClass}`}. Direção ${finalDirection} rebaixada para WAIT.`)
      finalDirection = 'WAIT'
    }
    blocked = true
    if (confirmationVerdict === 'NO_TRADE' || integrityBlocks) setupQuality = Math.min(setupQuality, 45)
    else setupQuality = Math.min(setupQuality, 55)
    entryWindow = 'Sem entrada: bloqueio soberano (confirmação/integridade). Aguardar nova análise.'
    expirationSuggestion = null
    expirationBasis = null
    expirationMinutes = null
    expirationSeconds = null
    expirationAlt = null
    entryTimeExact = null
    entryTimeBasis = null
    signalSpeed = 'LENTO'
    opportunityScore = Math.min(opportunityScore, confirmationVerdict === 'NO_TRADE' || integrityBlocks ? 45 : 55)
  }

  // 19.7 / TF desconhecido => sem expiração determinística
  if (!blocked && finalDirection !== 'WAIT' && extraction.timeframe === 'UNKNOWN') {
    expirationSeconds = null
    expirationMinutes = null
    expirationSuggestion = 'Faixa curta/média (1-2 candles) após confirmação do TF real - sem expiração determinística.'
    expirationAlt = 'Aguardar confirmação do timeframe antes de definir expiração.'
    expirationBasis = `Base: análise local (qualidade ${setupQuality}/100, famílias ${independentSupportCount}/8, velocidade ${signalSpeed}) com TF desconhecido.`
  }

  // Confluence summary
  const confluenceFactors: ConfluenceFactor[] = []
  addFactor(confluenceFactors, { name: 'Tendência (EMAs)', direction: trend?.direction ?? 'WAIT', weight: 1.2, active: trend?.status === 'ok', detail: `${String(trendMeta.trendLabel ?? trend?.justification ?? '—')} | Macro: ${String((trendMeta?.macroTrend as any)?.label ?? 'N/D')} | Micro: ${String((trendMeta?.microTrend as any)?.label ?? 'N/D')}`, category: 'trend' })
  addFactor(confluenceFactors, { name: 'RSI/Momentum', direction: momentum?.direction ?? 'WAIT', weight: 1.0, active: momentum?.status === 'ok', detail: `RSI ${rsi14 != null ? formatNum(rsi14, 2) : 'N/D'}`, category: 'momentum' })
  addFactor(confluenceFactors, { name: 'Bollinger', direction: boll?.direction ?? 'WAIT', weight: 0.9, active: boll?.status === 'ok', detail: `%B ${bbPercentB != null ? formatNum(bbPercentB, 3) : 'N/D'}`, category: 'volatility' })
  addFactor(confluenceFactors, { name: 'MACD', direction: macdSpec?.direction ?? 'WAIT', weight: 1.15, active: macdSpec?.status === 'ok', detail: 'Convergência/divergência de médias', category: 'momentum' })
  addFactor(confluenceFactors, { name: 'Estocástico', direction: stochSpec?.direction ?? 'WAIT', weight: 1.1, active: stochSpec?.status === 'ok', detail: 'Oscilador estocástico', category: 'momentum' })
  addFactor(confluenceFactors, { name: 'Price Action', direction: pa?.direction ?? 'WAIT', weight: 1.25, active: pa?.status === 'ok', detail: `${paPatterns.length} padrão(ões)`, category: 'priceAction' })
  addFactor(confluenceFactors, { name: 'Estrutura S/R', direction: structure?.direction ?? 'WAIT', weight: 1.0, active: structure?.status === 'ok', detail: `${structureLabelMeta ?? 'N/D'}${structureRangeDetected ? ' (RANGE)' : ''} | MTF: ${String(structureMeta?.mtfConflict ?? 'unknown')}`, category: 'structure' })
  addFactor(confluenceFactors, { name: 'Fluxo/Volume (proxy quando aplicável)', direction: flowSpec?.direction ?? 'WAIT', weight: 1.0, active: flowSpec?.status === 'ok', detail: `Fluxo${(flowSpec?.meta as any)?.source === 'real' ? ' (fonte: volume)' : ' (proxy)'}${(flowSpec?.meta as any)?.inconclusiveProxy ? ' - inconclusivo' : ''}`, category: 'flow' })
  addFactor(confluenceFactors, { name: 'Próximo Candle', direction: nextCandleSpec?.direction ?? 'WAIT', weight: 1.35, active: nextCandleSpec?.status === 'ok', detail: `${nextCandleSpec?.direction ?? 'WAIT'} ${nextConf}%`, category: 'trend' })
  addFactor(confluenceFactors, { name: 'Regime/Volatilidade', direction: regime?.direction ?? 'WAIT', weight: 0.7, active: regime?.status === 'ok', detail: String(regimeMeta.regimeLabel ?? '—'), category: 'volatility' })

  const buyFactors = confluenceFactors.filter(f => f.active && f.direction === 'CALL')
  const sellFactors = confluenceFactors.filter(f => f.active && f.direction === 'PUT')
  const buyStrength = clamp(Math.round((buyFactors.reduce((a, f) => a + f.weight, 0) / Math.max(1, confluenceFactors.filter(f => f.active).reduce((a, f) => a + f.weight, 0))) * 100), 0, 100)
  const sellStrength = clamp(Math.round((sellFactors.reduce((a, f) => a + f.weight, 0) / Math.max(1, confluenceFactors.filter(f => f.active).reduce((a, f) => a + f.weight, 0))) * 100), 0, 100)
  const confluenceScore = clamp(Math.round(Math.max(buyStrength, sellStrength) * 0.7 + independentSupportCount * 3 + (agreementRatio * 20)), 0, 100)
  const confluenceLabel: ConfluenceSummary['label'] = confluenceScore >= 70 ? 'ALTA' : confluenceScore >= 45 ? 'MEDIA' : 'BAIXA'

  const confluence: ConfluenceSummary = {
    score: confluenceScore,
    label: confluenceLabel,
    buyStrength,
    sellStrength,
    confirmations: confirmationConfirmations.length > 0 ? confirmationConfirmations.slice(0, 12) : reasons.filter(r => /confirm|alinhad|concorda/i.test(r)).slice(0, 8),
    contradictions: [...conflicts, ...confirmationContradictions].slice(0, 12),
    riskFlags: [...softWarnings, ...confirmationRiskFlags].slice(0, 12),
    factors: confluenceFactors,
  }

  // Diagnostics
  const trendState = String(trendMeta.trendLabel ?? (direction === 'CALL' ? 'Alta' : direction === 'PUT' ? 'Baixa' : 'Lateral/indefinida'))
  const volatilityState = String(regimeMeta.regimeLabel ?? 'Indefinido')
  const regimeTransitionInfo = (regimeTransition && regimeTransition !== 'STABLE') ? ` | Transição: ${regimeTransition}` : ''
  const rsiState = rsi14 == null ? 'N/D' : rsi14 >= 70 ? 'Sobrecompra' : rsi14 <= 30 ? 'Sobrevenda' : rsi14 >= 55 ? 'Força compradora' : rsi14 <= 45 ? 'Força vendedora' : 'Neutro'
  const emaState = trendMeta.emaStackBull ? 'Alinhamento perfeito de alta' : trendMeta.emaStackBear ? 'Alinhamento perfeito de baixa' : (ema20 != null && ema50 != null ? (ema20 > ema50 ? 'EMA20 acima da EMA50' : ema20 < ema50 ? 'EMA20 abaixo da EMA50' : 'EMAs próximas') : 'Indisponível')
  const bbState = typeof bbMeta.percentB === 'number'
    ? (bbMeta.percentB >= 0.85 ? 'Topo da banda / sobre-extensão' : bbMeta.percentB <= 0.15 ? 'Fundo da banda / sobre-extensão' : bbMeta.percentB >= 0.55 ? 'Região superior' : bbMeta.percentB <= 0.45 ? 'Região inferior' : 'Região média')
    : 'Indisponível'
  const buyerPressure = flowSpec?.direction === 'CALL' ? 'Dominante' : flowSpec?.direction === 'PUT' ? 'Fraca' : 'Equilibrada'
  const sellerPressure = flowSpec?.direction === 'PUT' ? 'Dominante' : flowSpec?.direction === 'CALL' ? 'Fraca' : 'Equilibrada'

  const regimeNoTrade = (regimeAvoid || regimeChopStrong) && blocked
  let noTrade = confirmationVerdict === 'NO_TRADE' || integrityAction === 'NO_TRADE' || integrityDataClass === 'corrompido' || (extraction.qualityScore < 20) || (extraction.candles.length < 5) || regimeNoTrade || (hardChopBlock && !paOverride)
  const recommendedAction: DiagnosticSnapshot['recommendedAction'] = noTrade
    ? 'NO_TRADE'
    : blocked
      ? (confirmationVerdict === 'WAIT_CONFIRMATION' ? 'WAIT_CONFIRMATION' : 'WAIT')
      : finalDirection

  const recommendationReason = noTrade
    ? `NO_TRADE — ${blockReasons.slice(0, 2).join(' ') || 'Dados/contexto insuficientes ou risco elevado.'}`
    : blocked
      ? `WAIT — ${blockReasons.slice(0, 2).join(' ') || conflicts.slice(0, 1).join(' ') || 'Aguardar confirmação adicional.'}`
      : `${finalDirection} — cenário com qualidade ${setupQuality}/100 e confluência ${confluenceLabel.toLowerCase()}.`

  const explanation = [
    `O mercado apresenta ${trendState.toLowerCase()} (${volatilityState.toLowerCase()}${regimeTransitionInfo.toLowerCase()}).`,
    ema20 != null && ema50 != null ? `EMA 20 ${ema20 > ema50 ? 'acima' : ema20 < ema50 ? 'abaixo' : 'próxima'} da EMA 50, indicando ${ema20 > ema50 ? 'viés comprador' : ema20 < ema50 ? 'viés vendedor' : 'equilíbrio'} no curto prazo.` : 'EMAs insuficientes para contexto completo.',
    rsi14 != null ? `RSI(14) em ${formatNum(rsi14, 2)} (${rsiState.toLowerCase()}).` : 'RSI indisponível.',
    `Bollinger: ${bbState.toLowerCase()}.`,
    `Pressão compradora ${buyerPressure.toLowerCase()} / vendedora ${sellerPressure.toLowerCase()}.`,
    regimeTransition && regimeTransition !== 'STABLE' ? `Transição de regime: ${regimeTransition}.` : 'Regime sem transição recente relevante.',
    nextCandleSpec?.status === 'ok' ? `Projeção do próximo candle: ${nextCandleSpec.direction === 'WAIT' ? 'neutra' : nextCandleSpec.direction} (${nextConf}%).` : 'Projeção do próximo candle indisponível.',
    `Recomendação: ${recommendedAction === 'NO_TRADE' ? 'NÃO OPERAR' : recommendedAction === 'WAIT_CONFIRMATION' ? 'AGUARDAR CONFIRMAÇÃO' : recommendedAction}.${(blocked || noTrade) && blockReasons[0] ? ` Motivo: ${blockReasons[0]}` : ''}`,
  ].join(' ')

  const diagnostics: DiagnosticSnapshot = {
    marketState: `${volatilityState}${regimeTransitionInfo}`,
    trendState,
    buyerPressure,
    sellerPressure,
    volatilityState,
    rsiState,
    emaState,
    bbState,
    topRisks: [...(blockReasons.slice(0, 3)), ...softWarnings.slice(0, 2), ...confirmationRiskFlags.slice(0, 2)].slice(0, 6),
    recommendedAction,
    recommendationReason,
    explanation,
  }

  // 19.8 audit matrix
  const familyScores: DecisionFamilyScore[] = (['trend', 'momentum', 'volatility', 'structure', 'priceAction', 'flow', 'regime', 'confirmation'] as DecisionFamily[]).map((fam) => {
    const famMembers = evaluable.filter((s) => familyOf(s.id) === fam)
    const supporting = famMembers.filter((s) => finalDirection !== 'WAIT' && s.direction === finalDirection)
    const opposing = famMembers.filter((s) => finalDirection !== 'WAIT' && s.direction !== 'WAIT' && s.direction !== finalDirection)
    const active = fam === 'confirmation'
      ? (confirmationSpec?.status === 'ok')
      : famMembers.length > 0
    const dir: Direction = fam === 'confirmation'
      ? (confirmationSpec?.direction ?? 'WAIT')
      : (supporting.length > opposing.length ? (finalDirection !== 'WAIT' ? finalDirection : 'WAIT') : opposing.length > supporting.length ? (finalDirection === 'CALL' ? 'PUT' : finalDirection === 'PUT' ? 'CALL' : 'WAIT') : 'WAIT')
    const score = famMembers.reduce((acc, s) => acc + (s.direction === finalDirection && finalDirection !== 'WAIT' ? 1 : s.direction !== 'WAIT' && finalDirection !== 'WAIT' && s.direction !== finalDirection ? -1 : 0), 0)
    const weighted = famMembers.reduce((acc, s, idx) => {
      const red = idx === 0 ? 1 : idx === 1 ? 0.55 : 0.35
      const base = weightFor(s, weightCtx)
      if (finalDirection !== 'WAIT' && s.direction === finalDirection) return acc + base * red
      if (finalDirection !== 'WAIT' && s.direction !== 'WAIT' && s.direction !== finalDirection) return acc - base * red * 0.5
      return acc
    }, 0)
    return {
      family: fam,
      direction: dir,
      score,
      weightedScore: Number(weighted.toFixed(3)),
      activeSpecialists: famMembers.map((s) => s.id),
      supportingSpecialists: supporting.map((s) => s.id),
      opposingSpecialists: opposing.map((s) => s.id),
      note: fam === 'momentum' ? `${famMembers.length} indicador(es) contam como 1 família.` : undefined,
    }
  })

  const familiesOpposing = familyScores.filter((f) => f.direction !== 'WAIT' && finalDirection !== 'WAIT' && f.direction !== finalDirection && f.opposingSpecialists.length > 0).map((f) => f.family)
  const familiesNeutral = (['trend', 'momentum', 'volatility', 'structure', 'priceAction', 'flow', 'regime', 'confirmation'] as DecisionFamily[]).filter((f) => !familiesSupporting.includes(f) && !familiesOpposing.includes(f))

  const finalReason = noTrade
    ? (blockReasons[0] || 'NO_TRADE por risco/contexto.')
    : blocked
      ? (blockReasons[0] || 'WAIT por falta de confluência/confirmacao.')
      : `${finalDirection} com ${independentSupportCount}/8 famílias, qualidade ${setupQuality}/100, R/R ${formatRR(rrRatio)}.`

  const audit: DecisionAudit = {
    mode: modeConfig.mode,
    familyScores,
    familiesSupporting,
    familiesOpposing,
    familiesNeutral,
    independentSupportCount,
    minFamiliesRequired: modeConfig.minFamilies,
    rawSetupQuality,
    finalSetupQuality: setupQuality,
    capsApplied: caps.filter((c) => c.applied),
    redundancyPenalty,
    rrRatio,
    rrMin: modeConfig.minRR,
    scoreGap: Number(scoreGap.toFixed(3)),
    blocks: unique(blockReasons),
    finalReason,
    hardChopBlock,
    paFastPath: paOverride,
    paTriggerLabel: nextTriggerLabel,
    paTrendProbable: nextTrendProbable,
    playbooksDetected: finalDirection === 'CALL' ? playbooksCall : finalDirection === 'PUT' ? playbooksPut : unique([...playbooksCall, ...playbooksPut]),
  }

  // attach soft warnings to reasons for transparency
  for (const w of softWarnings) reasons.push(`Aviso: ${w}`)
  for (const w of confirmationContradictions.slice(0, 4)) reasons.push(`Confirmação/contradição: ${w}`)
  for (const w of confirmationRiskFlags.slice(0, 4)) reasons.push(`Risco (confirmação): ${w}`)

  // Transparência do score (o que subiu / o que reduziu)
  const scoreExplainParts: string[] = []
  scoreExplainParts.push(`concordância=${formatNum(agreementRatio * 100, 0)}%`)
  scoreExplainParts.push(`famílias independentes=${familyCount}/8`)
  if (alignmentBonus > 0) scoreExplainParts.push(`alinhamento familiar=+${formatNum(alignmentBonus, 1)}`)
  if (gapBonus > 0) scoreExplainParts.push(`gap direção=+${formatNum(gapBonus, 1)}`)
  if (playbookBonus > 0) scoreExplainParts.push(`playbook=+${playbookBonus}`)
  if (conflictPenalty > 0) scoreExplainParts.push(`conflitos=-${formatNum(conflictPenalty, 1)}`)
  if (qualityPenalty > 0) scoreExplainParts.push(`qualidade/dados=-${formatNum(qualityPenalty, 1)}`)
  if (chopPenalty > 0) scoreExplainParts.push(`chop/lateral=-${chopPenalty}`)
  if (weakGapPenalty > 0) scoreExplainParts.push(`gap fraco=-${weakGapPenalty}`)
  if (noPlaybookPenalty > 0) scoreExplainParts.push(`sem playbook=-${noPlaybookPenalty}`)
  if (redundancyPenalty > 0) scoreExplainParts.push(`redundância=-${redundancyPenalty}`)
  if (rrPenalty > 0) scoreExplainParts.push(`R/R=-${rrPenalty}`)
  if (fakeoutPenalty > 0) scoreExplainParts.push(`fakeout=-${fakeoutPenalty}`)
  if (formingCandlePenalty > 0) scoreExplainParts.push(`candle em formação=-${formingCandlePenalty}`)
  if (unknownTfPenalty > 0) scoreExplainParts.push(`TF desconhecido=-${unknownTfPenalty}`)
  if (ambiguousStructurePenalty > 0) scoreExplainParts.push(`estrutura ambígua=-${ambiguousStructurePenalty}`)
  if (transitionPenalty > 0) scoreExplainParts.push(`transição de regime=-${transitionPenalty}`)
  if (macroMicroConflictPenalty > 0) scoreExplainParts.push(`conflito macro/micro=-${macroMicroConflictPenalty}`)
  if (lowFamilyPenalty > 0) scoreExplainParts.push(`poucas famílias=-${lowFamilyPenalty}`)
  if (rawSetupQuality !== setupQuality) scoreExplainParts.push(`cap aplicado: ${rawSetupQuality}->${setupQuality}`)
  if (blocked) scoreExplainParts.push('bloqueio final aplicado')
  reasons.push(`Composição do score (${setupQuality}/100, qualidade técnica; NÃO é probabilidade de acerto): ${scoreExplainParts.join(', ')}.`)

  const nextDir = nextCandleSpec?.direction ?? 'WAIT'
  const nextConfDisplay = nextConf
  const nextBias = (typeof nextMeta?.nextCandleBias === 'string' ? (nextMeta.nextCandleBias as Direction) : nextDir)

  const aiSummary = finalDirection === 'WAIT'
    ? `Sem entrada clara agora. ${recommendedAction === 'NO_TRADE' ? 'NÃO OPERAR' : 'Aguardar confirmação'} (${independentSupportCount}/8 famílias, qualidade ${setupQuality}/100). Próximo candle: viés ${nextBias} (${nextConfDisplay}%)${nextBias !== 'WAIT' ? ' - sem gatilho/confluência suficiente para entrada.' : '.'}`
    : `${finalDirection} detectado com ${independentSupportCount}/8 famílias, qualidade ${setupQuality}/100, modo ${signalSpeed}${matchedPlaybooks.length ? `, playbooks: ${matchedPlaybooks.join('+')}` : ''}. R/R ${formatRR(rrRatio)}. Entrada: aguardar fechamento do candle atual.`

  const consensus: ConsensusResult = {
    signal: dirToSignal(finalDirection),
    direction: finalDirection,
    setupQuality,
    statisticalProbability,
    confidenceLabel,
    blocked,
    blockReasons: blocked ? unique(blockReasons) : [],
    reasons,
    conflicts,
    agreementCount: dominantCount,
    totalEvaluated: evaluable.length,
    supportScore: Number(supportScore.toFixed(2)),
    opposeScore: Number(opposeScore.toFixed(2)),
    neutralScore: Number(neutralScore.toFixed(2)),
    entryWindow,
    expirationSuggestion,
    expirationBasis,
    opportunityScore,
    opportunityLabel: 'Qualidade do setup (não é probabilidade de acerto)',
    signalSpeed,
    expirationMinutes,
    expirationSeconds,
    expirationAlt,
    aiSummary,
    entryTimeExact,
    entryTimeBasis,
    nextCandleDirection: nextDir,
    nextCandleConfidence: nextConfDisplay,
    nextCandleBias: nextBias,
    confluence,
    diagnostics,
    noTrade,
    noTradeReason: noTrade ? (blockReasons[0] || 'Contexto desfavorável/qualidade insuficiente.') : null,
    confirmationChecklist: Array.isArray(confirmationMeta.checklist) ? (confirmationMeta.checklist as any) : [],
    riskItems: Array.isArray(confirmationMeta.riskItems) ? (confirmationMeta.riskItems as any) : [],
    riskProfile: modeConfig.mode,
    audit,
    rrRatio,
    mode: modeConfig.mode,
  }

  return consensus
}
