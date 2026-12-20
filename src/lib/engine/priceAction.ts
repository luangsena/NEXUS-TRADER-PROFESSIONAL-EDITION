import type { Candle, SpecialistResult, Evidence, Timeframe, VisualIndicatorRecognition } from './types'
import { clamp, formatNum } from './utils'

interface PatternHit {
  name: string
  direction: 'CALL' | 'PUT' | 'WAIT'
  confidence: number
  confirmed: boolean
  detail: string
  quality: 'A' | 'B' | 'C'
  contextAdjusted?: boolean
  potential?: boolean
}

export interface PriceActionOptions {
  timeframe?: Timeframe
  regimeLabel?: string
  regimeAvoid?: boolean
  regimeChopStrong?: boolean
  support?: number | null
  resistance?: number | null
  marketCondition?: string
}

// 8.6: thresholds parametrizáveis
export const PRICE_ACTION_CONFIG = {
  dojiBodyMaxRatio: 0.12,
  dojiBodyMaxRatioLoose: 0.15,
  hammerLowerWickBodyMin: 2,
  hammerUpperWickBodyMax: 0.8,
  hammerBodyMinRatio: 0.08,
  hammerBodyMaxRatio: 0.45,
  shootingStarUpperWickBodyMin: 2.2,
  shootingStarLowerWickBodyMax: 0.6,
  strongBodyMinRatio: 0.65,
  strongWickMaxRatio: 0.2,
  marubozuBodyMinRatio: 0.82,
  marubozuWickMaxRatio: 0.1,
  engulfingBodyMultiplier: 1.05,
  rejectionWickMinRatio: 0.45,
  pinBarWickMinRatio: 0.6,
  pinBarBodyMaxRatio: 0.35,
  pinBarOppWickMaxRatio: 0.25,
  // 8.1 context
  nearLevelPct: 0.12, // % of local range to consider "near S/R"
  rangeExtremePct: 0.20, // top/bottom 20% = extreme
  // 8.2 cap
  maxFamilyContributionPoints: 2.5,
  // 8.4 fakeout
  fakeoutMinBreakPct: 0.05, // minimum breakout distance as % of local range
} as const

function isDoji(c: Candle, cfg = PRICE_ACTION_CONFIG): boolean {
  return c.range > 0 && c.body / c.range <= cfg.dojiBodyMaxRatio
}

function isDragonflyDoji(c: Candle, cfg = PRICE_ACTION_CONFIG): boolean {
  if (c.range <= 0) return false
  const bodyPct = c.body / c.range
  const upperPct = c.upperWick / c.range
  const lowerPct = c.lowerWick / c.range
  return bodyPct <= cfg.dojiBodyMaxRatioLoose && lowerPct >= 0.6 && upperPct <= 0.15
}

function isGravestoneDoji(c: Candle, cfg = PRICE_ACTION_CONFIG): boolean {
  if (c.range <= 0) return false
  const bodyPct = c.body / c.range
  const upperPct = c.upperWick / c.range
  const lowerPct = c.lowerWick / c.range
  return bodyPct <= cfg.dojiBodyMaxRatioLoose && upperPct >= 0.6 && lowerPct <= 0.15
}

function isHammer(c: Candle, cfg = PRICE_ACTION_CONFIG): boolean {
  if (c.range <= 0) return false
  return c.lowerWick >= c.body * cfg.hammerLowerWickBodyMin && c.upperWick <= c.body * cfg.hammerUpperWickBodyMax && c.body / c.range >= cfg.hammerBodyMinRatio && c.body / c.range <= cfg.hammerBodyMaxRatio
}

function isInvertedHammer(c: Candle, cfg = PRICE_ACTION_CONFIG): boolean {
  if (c.range <= 0) return false
  return c.upperWick >= c.body * cfg.hammerLowerWickBodyMin && c.lowerWick <= c.body * cfg.hammerUpperWickBodyMax && c.body / c.range >= cfg.hammerBodyMinRatio && c.body / c.range <= cfg.hammerBodyMaxRatio
}

function isShootingStar(c: Candle, cfg = PRICE_ACTION_CONFIG): boolean {
  if (c.range <= 0) return false
  return c.upperWick >= c.body * cfg.shootingStarUpperWickBodyMin && c.lowerWick <= c.body * cfg.shootingStarLowerWickBodyMax && c.close < c.open + c.range * 0.35
}

function isBullishEngulfing(prev: Candle, curr: Candle, cfg = PRICE_ACTION_CONFIG): boolean {
  return prev.color === 'red' && curr.color === 'green' && curr.open <= prev.close && curr.close >= prev.open && curr.body > prev.body * cfg.engulfingBodyMultiplier
}

function isBearishEngulfing(prev: Candle, curr: Candle, cfg = PRICE_ACTION_CONFIG): boolean {
  return prev.color === 'green' && curr.color === 'red' && curr.open >= prev.close && curr.close <= prev.open && curr.body > prev.body * cfg.engulfingBodyMultiplier
}

function isPinBarBull(c: Candle, cfg = PRICE_ACTION_CONFIG): boolean {
  if (c.range <= 0) return false
  return c.lowerWick >= c.range * cfg.pinBarWickMinRatio && c.body <= c.range * cfg.pinBarBodyMaxRatio && c.upperWick <= c.range * cfg.pinBarOppWickMaxRatio
}

function isPinBarBear(c: Candle, cfg = PRICE_ACTION_CONFIG): boolean {
  if (c.range <= 0) return false
  return c.upperWick >= c.range * cfg.pinBarWickMinRatio && c.body <= c.range * cfg.pinBarBodyMaxRatio && c.lowerWick <= c.range * cfg.pinBarOppWickMaxRatio
}

function isInsideBar(prev: Candle, curr: Candle): boolean {
  return curr.high <= prev.high && curr.low >= prev.low
}

function isOutsideBar(prev: Candle, curr: Candle): boolean {
  return curr.high >= prev.high && curr.low <= prev.low && curr.range > prev.range * 1.05
}

function isStrongBull(c: Candle, cfg = PRICE_ACTION_CONFIG): boolean {
  return c.color === 'green' && c.range > 0 && c.body / c.range >= cfg.strongBodyMinRatio && c.upperWick / c.range <= cfg.strongWickMaxRatio
}

function isStrongBear(c: Candle, cfg = PRICE_ACTION_CONFIG): boolean {
  return c.color === 'red' && c.range > 0 && c.body / c.range >= cfg.strongBodyMinRatio && c.lowerWick / c.range <= cfg.strongWickMaxRatio
}

function isMarubozuBull(c: Candle, cfg = PRICE_ACTION_CONFIG): boolean {
  return c.color === 'green' && c.range > 0 && c.body / c.range >= cfg.marubozuBodyMinRatio && c.upperWick / c.range <= cfg.marubozuWickMaxRatio && c.lowerWick / c.range <= cfg.marubozuWickMaxRatio
}

function isMarubozuBear(c: Candle, cfg = PRICE_ACTION_CONFIG): boolean {
  return c.color === 'red' && c.range > 0 && c.body / c.range >= cfg.marubozuBodyMinRatio && c.upperWick / c.range <= cfg.marubozuWickMaxRatio && c.lowerWick / c.range <= cfg.marubozuWickMaxRatio
}

function recentRange(candles: Candle[], n: number): { high: number; low: number } | null {
  const slice = candles.slice(-n)
  if (slice.length < 3) return null
  return { high: Math.max(...slice.map((c) => c.high)), low: Math.min(...slice.map((c) => c.low)) }
}

function distancePctFromLevel(price: number, level: number): number {
  const ref = Math.max(Math.abs(level), 0.0001)
  return (Math.abs(price - level) / ref) * 100
}

export function analyzePriceAction(candles: Candle[], visual?: VisualIndicatorRecognition | null, options?: PriceActionOptions): SpecialistResult {
  const evidences: Evidence[] = []
  const missing: string[] = []
  const patterns: PatternHit[] = []
  const cfg = PRICE_ACTION_CONFIG

  if (candles.length < 3) {
    return {
      id: 'priceAction',
      name: 'IA 05 — Price Action',
      role: 'Leitura de candles, rejeições e padrões geométricos',
      status: 'blocked',
      direction: 'WAIT',
      technicalConfidence: 0,
      dataQuality: 10,
      evidences,
      missing: ['Poucos candles para análise de price action.'],
      justification: 'Candles insuficientes para identificar padrões com segurança.',
    }
  }

  const curr = candles[candles.length - 1]
  const prev = candles[candles.length - 2]
  const beforePrev = candles[candles.length - 3]
  const context = candles.slice(-8, -1)
  const local = recentRange(candles.slice(-20, -1), 10)
  const formingCandle = !!curr.possiblyForming

  // 8.1: contexto de localização (S/R / extremo de range)
  const localRangeFull = recentRange(candles.slice(-30), 30) ?? local
  const localHigh = localRangeFull?.high ?? curr.high
  const localLow = localRangeFull?.low ?? curr.low
  const localSpan = Math.max(localHigh - localLow, 0.0001)
  const closePosInRange = clamp((curr.close - localLow) / localSpan, 0, 1) // 0=low,1=high
  const atRangeExtremeLow = closePosInRange <= cfg.rangeExtremePct
  const atRangeExtremeHigh = closePosInRange >= (1 - cfg.rangeExtremePct)
  const inMiddleRange = !atRangeExtremeLow && !atRangeExtremeHigh

  const support = typeof options?.support === 'number' ? options.support : null
  const resistance = typeof options?.resistance === 'number' ? options.resistance : null
  const nearSupport = support !== null ? (Math.abs(curr.low - support) / localSpan) * 100 <= (cfg.nearLevelPct * 100) || Math.abs(curr.close - support) / localSpan <= 0.15 : atRangeExtremeLow
  const nearResistance = resistance !== null ? (Math.abs(curr.high - resistance) / localSpan) * 100 <= (cfg.nearLevelPct * 100) || Math.abs(curr.close - resistance) / localSpan <= 0.15 : atRangeExtremeHigh
  const hasStrongLocationForBull = nearSupport || atRangeExtremeLow
  const hasStrongLocationForBear = nearResistance || atRangeExtremeHigh

  evidences.push({ label: 'Posição no range local (8.1)', value: `${formatNum(closePosInRange * 100, 1)}% (0%=mín, 100%=máx)` })
  evidences.push({ label: 'Contexto de localização', value: inMiddleRange ? 'Meio do range' : atRangeExtremeLow ? 'Extremo inferior do range' : 'Extremo superior do range' })
  evidences.push({ label: 'Próximo a suporte (S/R)', value: nearSupport ? 'Sim' : 'Não' })
  evidences.push({ label: 'Próximo a resistência (S/R)', value: nearResistance ? 'Sim' : 'Não' })
  if (formingCandle) {
    evidences.push({ label: 'Candle atual (8.5)', value: 'Em formação (padrões tratados como POTENCIAIS)' })
  }

  // Context helpers
  const recentDown = context.length >= 3 && context[context.length - 1].close < context[0].close
  const recentUp = context.length >= 3 && context[context.length - 1].close > context[0].close
  const marketCondition = String(options?.marketCondition ?? '')
  const strongTrendUp = marketCondition === 'TREND_UP' || /tend[eê]ncia forte de alta/i.test(String(options?.regimeLabel ?? ''))
  const strongTrendDown = marketCondition === 'TREND_DOWN' || /tend[eê]ncia forte de baixa/i.test(String(options?.regimeLabel ?? ''))

  // Candle anatomy (current)
  const currBodyPct = curr.range > 0 ? curr.body / curr.range : 0
  const currUpperPct = curr.range > 0 ? curr.upperWick / curr.range : 0
  const currLowerPct = curr.range > 0 ? curr.lowerWick / curr.range : 0
  evidences.push({ label: 'Candle atual (OHLC norm.)', value: `O:${formatNum(curr.open, 4)} H:${formatNum(curr.high, 4)} L:${formatNum(curr.low, 4)} C:${formatNum(curr.close, 4)}` })
  evidences.push({ label: 'Cor / direção', value: curr.color === 'green' ? 'Verde (alta)' : curr.color === 'red' ? 'Vermelha (baixa)' : 'Doji (indecisão)' })
  evidences.push({ label: 'Corpo / pavios', value: `Corpo ${formatNum(currBodyPct * 100, 1)}% • Pav. sup. ${formatNum(currUpperPct * 100, 1)}% • Pav. inf. ${formatNum(currLowerPct * 100, 1)}%` })
  evidences.push({ label: 'Abertura/Fechamento relativo', value: curr.close >= curr.open ? 'Fechou acima/igual à abertura' : 'Fechou abaixo da abertura' })

  // 8.5 helper: marca potencial se candle em formação
  const markForming = (p: PatternHit): PatternHit => {
    if (!formingCandle) return p
    return {
      ...p,
      confirmed: false,
      potential: true,
      confidence: clamp(p.confidence - 12, 20, 95),
      detail: `${p.detail} [POTENCIAL: candle ainda em formação, não confirmado]`,
    }
  }

  // 8.1 helper: ajusta padrão fraco por contexto
  const applyWeakPatternContext = (p: PatternHit, side: 'bull' | 'bear' | 'neutral'): PatternHit => {
    const strongLocation = side === 'bull' ? hasStrongLocationForBull : side === 'bear' ? hasStrongLocationForBear : (hasStrongLocationForBull || hasStrongLocationForBear)
    if (strongLocation) return p
    if (!inMiddleRange) return p
    // no meio do range -> reduz peso/confiança
    return {
      ...p,
      confidence: clamp(p.confidence - 18, 20, 95),
      confirmed: false,
      contextAdjusted: true,
      detail: `${p.detail} [Contexto fraco: meio do range / longe de S-R relevante]`,
    }
  }

  // Doji family (weak patterns)
  if (isDragonflyDoji(curr, cfg)) {
    let p: PatternHit = {
      name: 'Dragonfly Doji',
      direction: recentDown ? 'CALL' : 'WAIT',
      confidence: recentDown ? 68 : 55,
      confirmed: recentDown && hasStrongLocationForBull,
      quality: 'C',
      detail: `Doji com pavio inferior longo (${formatNum(currLowerPct * 100, 1)}%) e quase sem pavio superior. ${recentDown ? 'Contexto de queda aumenta chance de reação.' : 'Sem contexto claro de queda; indecisão.'}`,
    }
    p = applyWeakPatternContext(p, 'bull')
    patterns.push(markForming(p))
  } else if (isGravestoneDoji(curr, cfg)) {
    let p: PatternHit = {
      name: 'Gravestone Doji',
      direction: recentUp ? 'PUT' : 'WAIT',
      confidence: recentUp ? 68 : 55,
      confirmed: recentUp && hasStrongLocationForBear,
      quality: 'C',
      detail: `Doji com pavio superior longo (${formatNum(currUpperPct * 100, 1)}%) e quase sem pavio inferior. ${recentUp ? 'Contexto de alta aumenta chance de rejeição.' : 'Sem contexto claro de alta; indecisão.'}`,
    }
    p = applyWeakPatternContext(p, 'bear')
    patterns.push(markForming(p))
  } else if (isDoji(curr, cfg)) {
    let p: PatternHit = {
      name: 'Doji',
      direction: 'WAIT',
      confidence: 55,
      confirmed: false,
      quality: 'C',
      detail: 'Corpo muito pequeno em relação ao range (indecisão). Não é gatilho direcional sozinho.',
    }
    p = applyWeakPatternContext(p, 'neutral')
    patterns.push(markForming(p))
  }

  if (isHammer(curr, cfg)) {
    const strongContext = hasStrongLocationForBull || recentDown
    let p: PatternHit = {
      name: 'Martelo (Hammer)',
      direction: 'CALL',
      confidence: strongContext ? 72 : 56,
      confirmed: strongContext && !inMiddleRange,
      quality: strongContext && hasStrongLocationForBull ? 'B' : 'C',
      detail: `Sombra inferior longa (${formatNum(curr.lowerWick / Math.max(curr.body, 0.0001), 2)}x corpo) com pequena sombra superior.${strongContext ? ' Contexto de suporte/queda presente.' : ' Contexto de confirmação limitado.'}`,
    }
    p = applyWeakPatternContext(p, 'bull')
    patterns.push(markForming(p))
  }

  if (isInvertedHammer(curr, cfg)) {
    const strongContext = hasStrongLocationForBull || recentDown
    let p: PatternHit = {
      name: 'Martelo invertido',
      direction: 'CALL',
      confidence: strongContext ? 60 : 48,
      confirmed: false, // precisa confirmação no próximo candle
      quality: 'C',
      detail: `Sombra superior longa com corpo pequeno próximo à mínima.${strongContext ? ' Pode sinalizar rejeição de baixa após queda, mas precisa confirmação no próximo candle.' : ' Sem contexto de queda claro; formação fraca.'}`,
    }
    p = applyWeakPatternContext(p, 'bull')
    patterns.push(markForming(p))
  }

  if (isShootingStar(curr, cfg)) {
    const strongContext = hasStrongLocationForBear || recentUp
    let p: PatternHit = {
      name: 'Estrela cadente (Shooting Star)',
      direction: 'PUT',
      confidence: strongContext ? 72 : 56,
      confirmed: strongContext && !inMiddleRange,
      quality: strongContext && hasStrongLocationForBear ? 'B' : 'C',
      detail: `Sombra superior longa (${formatNum(curr.upperWick / Math.max(curr.body, 0.0001), 2)}x corpo) com fechamento próximo à mínima.${strongContext ? ' Contexto de resistência/alta presente.' : ' Contexto de confirmação limitado.'}`,
    }
    p = applyWeakPatternContext(p, 'bear')
    patterns.push(markForming(p))
  }

  if (isBullishEngulfing(prev, curr, cfg)) {
    let p: PatternHit = {
      name: 'Engolfo de alta',
      direction: 'CALL',
      confidence: 78,
      confirmed: true,
      quality: 'A',
      detail: 'Candle verde atual engolfa o corpo do candle vermelho anterior. Sinal mais forte após queda ou em suporte.',
    }
    if (inMiddleRange && !recentDown && !nearSupport) {
      p = { ...p, confidence: 68, quality: 'B', contextAdjusted: true, detail: p.detail + ' [Menos forte no meio do range].' }
    }
    patterns.push(markForming(p))
  }

  if (isBearishEngulfing(prev, curr, cfg)) {
    let p: PatternHit = {
      name: 'Engolfo de baixa',
      direction: 'PUT',
      confidence: 78,
      confirmed: true,
      quality: 'A',
      detail: 'Candle vermelho atual engolfa o corpo do candle verde anterior. Sinal mais forte após alta ou em resistência.',
    }
    if (inMiddleRange && !recentUp && !nearResistance) {
      p = { ...p, confidence: 68, quality: 'B', contextAdjusted: true, detail: p.detail + ' [Menos forte no meio do range].' }
    }
    patterns.push(markForming(p))
  }

  // Harami
  const prevBodyHigh = Math.max(prev.open, prev.close)
  const prevBodyLow = Math.min(prev.open, prev.close)
  const currBodyHigh = Math.max(curr.open, curr.close)
  const currBodyLow = Math.min(curr.open, curr.close)
  const bodyInsidePrev = currBodyHigh <= prevBodyHigh && currBodyLow >= prevBodyLow && curr.body < prev.body * 0.85
  if (bodyInsidePrev && prev.color === 'red' && curr.color === 'green') {
    let p: PatternHit = { name: 'Harami de alta', direction: 'CALL', confidence: recentDown ? 68 : 58, confirmed: recentDown && hasStrongLocationForBull, quality: 'B', detail: 'Corpo verde pequeno dentro do corpo vermelho anterior, após contexto de queda (possível desaceleração vendedora).' }
    if (inMiddleRange && !nearSupport) p = { ...p, confidence: clamp(p.confidence - 10, 20, 95), confirmed: false, quality: 'C', contextAdjusted: true, detail: p.detail + ' [Contexto fraco: meio do range].' }
    patterns.push(markForming(p))
  }
  if (bodyInsidePrev && prev.color === 'green' && curr.color === 'red') {
    let p: PatternHit = { name: 'Harami de baixa', direction: 'PUT', confidence: recentUp ? 68 : 58, confirmed: recentUp && hasStrongLocationForBear, quality: 'B', detail: 'Corpo vermelho pequeno dentro do corpo verde anterior, após contexto de alta (possível desaceleração compradora).' }
    if (inMiddleRange && !nearResistance) p = { ...p, confidence: clamp(p.confidence - 10, 20, 95), confirmed: false, quality: 'C', contextAdjusted: true, detail: p.detail + ' [Contexto fraco: meio do range].' }
    patterns.push(markForming(p))
  }

  // Piercing Line / Dark Cloud Cover
  if (prev.color === 'red' && curr.color === 'green' && recentDown) {
    const prevMid = (prev.open + prev.close) / 2
    if (curr.open <= prev.low && curr.close > prevMid && curr.close < prev.open) {
      let p: PatternHit = { name: 'Piercing Line', direction: 'CALL', confidence: 72, confirmed: true, quality: 'A', detail: 'Candle verde abriu abaixo/na mínima e fechou acima da metade do candle vermelho anterior (reversão potencial).' }
      if (inMiddleRange && !nearSupport) p = { ...p, confidence: 62, quality: 'B', contextAdjusted: true, detail: p.detail + ' [Menos forte no meio do range].' }
      patterns.push(markForming(p))
    }
  }
  if (prev.color === 'green' && curr.color === 'red' && recentUp) {
    const prevMid = (prev.open + prev.close) / 2
    if (curr.open >= prev.high && curr.close < prevMid && curr.close > prev.open) {
      let p: PatternHit = { name: 'Dark Cloud Cover', direction: 'PUT', confidence: 72, confirmed: true, quality: 'A', detail: 'Candle vermelho abriu acima/na máxima e fechou abaixo da metade do candle verde anterior (reversão potencial).' }
      if (inMiddleRange && !nearResistance) p = { ...p, confidence: 62, quality: 'B', contextAdjusted: true, detail: p.detail + ' [Menos forte no meio do range].' }
      patterns.push(markForming(p))
    }
  }

  if (isPinBarBull(curr, cfg)) {
    const strongContext = recentDown || hasStrongLocationForBull
    let p: PatternHit = { name: 'Pin Bar comprador', direction: 'CALL', confidence: strongContext ? 75 : 60, confirmed: strongContext && !inMiddleRange, quality: strongContext && hasStrongLocationForBull ? 'B' : 'C', detail: 'Longa rejeição inferior com corpo pequeno na parte superior do candle.' }
    p = applyWeakPatternContext(p, 'bull')
    patterns.push(markForming(p))
  }
  if (isPinBarBear(curr, cfg)) {
    const strongContext = recentUp || hasStrongLocationForBear
    let p: PatternHit = { name: 'Pin Bar vendedor', direction: 'PUT', confidence: strongContext ? 75 : 60, confirmed: strongContext && !inMiddleRange, quality: strongContext && hasStrongLocationForBear ? 'B' : 'C', detail: 'Longa rejeição superior com corpo pequeno na parte inferior do candle.' }
    p = applyWeakPatternContext(p, 'bear')
    patterns.push(markForming(p))
  }

  if (isInsideBar(prev, curr)) {
    patterns.push(markForming({
      name: 'Inside Bar',
      direction: 'WAIT',
      confidence: 55,
      confirmed: false,
      quality: 'C',
      detail: 'Candle atual contido no range do anterior (compressão/indecisão). Aguardar rompimento confirmado.',
    }))
  }
  if (isOutsideBar(prev, curr)) {
    const dir = curr.color === 'green' ? 'CALL' : curr.color === 'red' ? 'PUT' : 'WAIT'
    patterns.push(markForming({
      name: 'Outside Bar',
      direction: dir,
      confidence: 60,
      confirmed: curr.body > prev.body && !formingCandle,
      quality: 'B',
      detail: 'Candle atual rompeu máximas e mínimas do anterior (expansão de volatilidade).',
    }))
  }

  if (isStrongBull(curr, cfg)) {
    let p: PatternHit = { name: 'Candle de força compradora', direction: 'CALL', confidence: 68, confirmed: true, quality: 'B', detail: 'Corpo verde dominante com fechamento próximo à máxima.' }
    if (isMarubozuBull(curr, cfg)) { /* marubozu handled separately */ }
    patterns.push(markForming(p))
  }
  if (isStrongBear(curr, cfg)) {
    let p: PatternHit = { name: 'Candle de força vendedora', direction: 'PUT', confidence: 68, confirmed: true, quality: 'B', detail: 'Corpo vermelho dominante com fechamento próximo à mínima.' }
    patterns.push(markForming(p))
  }

  // Marubozu
  if (isMarubozuBull(curr, cfg)) {
    patterns.push(markForming({ name: 'Marubozu de alta', direction: 'CALL', confidence: 74, confirmed: true, quality: 'A', detail: 'Candle verde quase sem pavios (domínio comprador forte).' }))
  }
  if (isMarubozuBear(curr, cfg)) {
    patterns.push(markForming({ name: 'Marubozu de baixa', direction: 'PUT', confidence: 74, confirmed: true, quality: 'A', detail: 'Candle vermelho quase sem pavios (domínio vendedor forte).' }))
  }

  // Tweezer patterns
  const tol = Math.max(curr.range, prev.range) * 0.08
  if (Math.abs(curr.low - prev.low) <= tol && curr.lowerWick > curr.body * 0.6 && prev.lowerWick > prev.body * 0.6) {
    let p: PatternHit = { name: 'Tweezer Bottom', direction: 'CALL', confidence: recentDown ? 70 : 58, confirmed: recentDown && hasStrongLocationForBull, quality: recentDown ? 'B' : 'C', detail: 'Dois candles com mínimas próximas e rejeição inferior (possível reversão de alta).' }
    p = applyWeakPatternContext(p, 'bull')
    patterns.push(markForming(p))
  }
  if (Math.abs(curr.high - prev.high) <= tol && curr.upperWick > curr.body * 0.6 && prev.upperWick > prev.body * 0.6) {
    let p: PatternHit = { name: 'Tweezer Top', direction: 'PUT', confidence: recentUp ? 70 : 58, confirmed: recentUp && hasStrongLocationForBear, quality: recentUp ? 'B' : 'C', detail: 'Dois candles com máximas próximas e rejeição superior (possível reversão de baixa).' }
    p = applyWeakPatternContext(p, 'bear')
    patterns.push(markForming(p))
  }

  // Morning / Evening Star (3 candles)
  if (beforePrev) {
    const smallMiddle = beforePrev.range > 0 && prev.body / Math.max(prev.range, 0.0001) <= 0.35
    const morningStar = beforePrev.color === 'red' && smallMiddle && curr.color === 'green' && curr.close > (beforePrev.open + beforePrev.close) / 2
    const eveningStar = beforePrev.color === 'green' && smallMiddle && curr.color === 'red' && curr.close < (beforePrev.open + beforePrev.close) / 2
    if (morningStar) patterns.push(markForming({ name: 'Morning Star', direction: 'CALL', confidence: 76, confirmed: true, quality: 'A', detail: 'Padrão de reversão de alta em 3 candles (queda + indecisão + recuperação).' }))
    if (eveningStar) patterns.push(markForming({ name: 'Evening Star', direction: 'PUT', confidence: 76, confirmed: true, quality: 'A', detail: 'Padrão de reversão de baixa em 3 candles (alta + indecisão + perda).' }))
  }

  // Three soldiers / crows
  const last3 = candles.slice(-3)
  if (last3.length === 3) {
    const allGreen = last3.every(c => c.color === 'green')
    const allRed = last3.every(c => c.color === 'red')
    const risingCloses = last3[1].close > last3[0].close && last3[2].close > last3[1].close
    const fallingCloses = last3[1].close < last3[0].close && last3[2].close < last3[1].close
    const strongBodies = last3.every(c => c.range > 0 && c.body / c.range >= 0.55)
    if (allGreen && risingCloses && strongBodies) patterns.push(markForming({ name: 'Três Soldados Brancos', direction: 'CALL', confidence: 75, confirmed: true, quality: 'A', detail: 'Três candles verdes consecutivos com fechamentos ascendentes e corpos fortes.' }))
    if (allRed && fallingCloses && strongBodies) patterns.push(markForming({ name: 'Três Corvos Negros', direction: 'PUT', confidence: 75, confirmed: true, quality: 'A', detail: 'Três candles vermelhos consecutivos com fechamentos descendentes e corpos fortes.' }))
  }

  // Rising/Falling Three Methods (5 candles)
  const last5 = candles.slice(-5)
  if (last5.length === 5) {
    const [c1, c2, c3, c4, c5] = last5
    const smallMiddle3 = [c2, c3, c4].every(c => c.range > 0 && c.body / c.range <= 0.7 && c.high <= c1.high * 1.001 && c.low >= c1.low * 0.999)
    const risingThree = c1.color === 'green' && c5.color === 'green' && c5.close > c1.close && smallMiddle3 && c2.color !== 'green' && c3.color !== 'green' && c4.color !== 'green'
    const fallingThree = c1.color === 'red' && c5.color === 'red' && c5.close < c1.close && smallMiddle3 && c2.color !== 'red' && c3.color !== 'red' && c4.color !== 'red'
    // relaxed detection (common in real charts)
    const risingThreeRelaxed = c1.color === 'green' && c5.color === 'green' && c5.close > c1.close && [c2, c3, c4].every(c => c.body <= c1.body * 0.9 && c.high <= c1.high && c.low >= c1.low)
    const fallingThreeRelaxed = c1.color === 'red' && c5.color === 'red' && c5.close < c1.close && [c2, c3, c4].every(c => c.body <= c1.body * 0.9 && c.high <= c1.high && c.low >= c1.low)
    if (risingThree || risingThreeRelaxed) patterns.push(markForming({ name: 'Rising Three Methods', direction: 'CALL', confidence: 72, confirmed: true, quality: 'A', detail: 'Continuação de alta: candle forte verde, 3 candles menores de correção, seguido por novo candle verde de rompimento.' }))
    if (fallingThree || fallingThreeRelaxed) patterns.push(markForming({ name: 'Falling Three Methods', direction: 'PUT', confidence: 72, confirmed: true, quality: 'A', detail: 'Continuação de baixa: candle forte vermelho, 3 candles menores de correção, seguido por novo candle vermelho de rompimento.' }))
  }

  // 8.4: Rejection / false breakout heuristics (melhorado)
  if (local) {
    const rangeSpan = Math.max(local.high - local.low, 0.0001)
    const brokeAbove = prev.high > local.high + rangeSpan * cfg.fakeoutMinBreakPct
    const brokeBelow = prev.low < local.low - rangeSpan * cfg.fakeoutMinBreakPct
    const prevClosedOutsideUp = prev.close > local.high
    const prevClosedOutsideDown = prev.close < local.low
    const currClosedBackInsideUp = curr.close < local.high
    const currClosedBackInsideDown = curr.close > local.low
    const currOppositeUp = curr.close < curr.open || curr.close < prev.close // fechamento do lado oposto
    const currOppositeDown = curr.close > curr.open || curr.close > prev.close

    if (brokeAbove && prevClosedOutsideUp && currClosedBackInsideUp && currOppositeUp) {
      let p: PatternHit = {
        name: 'Falso rompimento de alta',
        direction: 'PUT',
        confidence: 72,
        confirmed: true,
        quality: 'A',
        detail: 'Rompimento prévio acima da máxima recente + retorno + fechamento de volta para dentro no lado oposto (fakeout).',
      }
      // 8.4: menos falsos em tendência limpa
      if (strongTrendUp) {
        p = { ...p, confidence: 58, confirmed: false, quality: 'B', contextAdjusted: true, detail: p.detail + ' [Atenção: tendência de alta limpa reduz confiabilidade do fakeout].' }
      }
      patterns.push(markForming(p))
    }
    if (brokeBelow && prevClosedOutsideDown && currClosedBackInsideDown && currOppositeDown) {
      let p: PatternHit = {
        name: 'Falso rompimento de baixa',
        direction: 'CALL',
        confidence: 72,
        confirmed: true,
        quality: 'A',
        detail: 'Rompimento prévio abaixo da mínima recente + retorno + fechamento de volta para dentro no lado oposto (fakeout).',
      }
      if (strongTrendDown) {
        p = { ...p, confidence: 58, confirmed: false, quality: 'B', contextAdjusted: true, detail: p.detail + ' [Atenção: tendência de baixa limpa reduz confiabilidade do fakeout].' }
      }
      patterns.push(markForming(p))
    }
  }

  // Rejection candles
  if (curr.upperWick > curr.range * cfg.rejectionWickMinRatio && curr.close < curr.open + curr.range * 0.45) {
    let p: PatternHit = { name: 'Rejeição superior', direction: 'PUT', confidence: 60, confirmed: curr.upperWick > curr.body * 1.5 && hasStrongLocationForBear, quality: hasStrongLocationForBear ? 'B' : 'C', detail: 'Sombra superior relevante indicando rejeição de preços altos.' }
    p = applyWeakPatternContext(p, 'bear')
    patterns.push(markForming(p))
  }
  if (curr.lowerWick > curr.range * cfg.rejectionWickMinRatio && curr.close > curr.open - curr.range * 0.45) {
    let p: PatternHit = { name: 'Rejeição inferior', direction: 'CALL', confidence: 60, confirmed: curr.lowerWick > curr.body * 1.5 && hasStrongLocationForBull, quality: hasStrongLocationForBull ? 'B' : 'C', detail: 'Sombra inferior relevante indicando rejeição de preços baixos.' }
    p = applyWeakPatternContext(p, 'bull')
    patterns.push(markForming(p))
  }

  // Visual indicator context (complementary): combine candle patterns with EMA/BB regions
  if (visual) {
    const vb = visual.bollingerVisual
    const va = visual.emaAlignment
    if (vb.rejectionLower && (isHammer(curr, cfg) || isPinBarBull(curr, cfg) || isBullishEngulfing(prev, curr, cfg))) {
      patterns.push(markForming({ name: 'Confluência visual: rejeição BB inferior + candle comprador', direction: 'CALL', confidence: 78, confirmed: true, quality: 'A', detail: 'Rejeição visual na banda inferior combinada com padrão de candle comprador.' }))
    }
    if (vb.rejectionUpper && (isShootingStar(curr, cfg) || isPinBarBear(curr, cfg) || isBearishEngulfing(prev, curr, cfg))) {
      patterns.push(markForming({ name: 'Confluência visual: rejeição BB superior + candle vendedor', direction: 'PUT', confidence: 78, confirmed: true, quality: 'A', detail: 'Rejeição visual na banda superior combinada com padrão de candle vendedor.' }))
    }
    if (va.priceAboveEma20 === true && va.priceAboveEma50 === true && isBullishEngulfing(prev, curr, cfg)) {
      patterns.push(markForming({ name: 'Confluência visual: engolfo de alta acima das EMAs', direction: 'CALL', confidence: 74, confirmed: true, quality: 'A', detail: 'Engolfo de alta com preço acima das EMAs reconhecidas visualmente.' }))
    }
    if (va.priceAboveEma20 === false && va.priceAboveEma50 === false && isBearishEngulfing(prev, curr, cfg)) {
      patterns.push(markForming({ name: 'Confluência visual: engolfo de baixa abaixo das EMAs', direction: 'PUT', confidence: 74, confirmed: true, quality: 'A', detail: 'Engolfo de baixa com preço abaixo das EMAs reconhecidas visualmente.' }))
    }
  }

  // Deduplicate by name keeping highest confidence
  const dedup = new Map<string, PatternHit>()
  for (const p of patterns) {
    const existing = dedup.get(p.name)
    if (!existing || p.confidence > existing.confidence) dedup.set(p.name, p)
  }
  const finalPatterns = Array.from(dedup.values())

  evidences.push({ label: 'Padrões detectados', value: finalPatterns.length > 0 ? finalPatterns.map((p) => `${p.name} [${p.quality}]${p.potential ? ' (potencial)' : ''}`).join(', ') : 'Nenhum padrão forte' })

  // 8.2: limitar contribuição total de price action (teto por família)
  let bullPoints = 0
  let bearPoints = 0
  for (const p of finalPatterns) {
    const qualityMult = p.quality === 'A' ? 1.0 : p.quality === 'B' ? 0.75 : 0.5
    const weight = (p.confidence / 100) * (p.confirmed ? 1 : 0.55) * qualityMult
    if (p.direction === 'CALL') bullPoints += weight
    if (p.direction === 'PUT') bearPoints += weight
  }
  const rawBullPoints = bullPoints
  const rawBearPoints = bearPoints
  bullPoints = Math.min(bullPoints, cfg.maxFamilyContributionPoints)
  bearPoints = Math.min(bearPoints, cfg.maxFamilyContributionPoints)
  if (rawBullPoints !== bullPoints || rawBearPoints !== bearPoints) {
    evidences.push({ label: 'Teto de contribuição PA (8.2)', value: `Aplicado (máx ${cfg.maxFamilyContributionPoints} pts/família) | bruto CALL ${formatNum(rawBullPoints, 2)} / PUT ${formatNum(rawBearPoints, 2)} → capped ${formatNum(bullPoints, 2)} / ${formatNum(bearPoints, 2)}` })
  } else {
    evidences.push({ label: 'Teto de contribuição PA (8.2)', value: `Dentro do limite (${formatNum(bullPoints, 2)}/${formatNum(bearPoints, 2)} de máx ${cfg.maxFamilyContributionPoints})` })
  }

  const diff = Math.abs(bullPoints - bearPoints)
  let direction: SpecialistResult['direction'] = 'WAIT'
  if (finalPatterns.length === 0 || diff < 0.35) {
    direction = 'WAIT'
  } else if (bullPoints > bearPoints) {
    direction = 'CALL'
  } else {
    direction = 'PUT'
  }

  // If doji/inside bar dominates without confirmation, keep WAIT
  const hasIndecision = finalPatterns.some((p) => p.name === 'Doji' || p.name === 'Dragonfly Doji' || p.name === 'Gravestone Doji' || p.name === 'Inside Bar')
  const hasConfirmedDirectional = finalPatterns.some((p) => p.confirmed && (p.direction === 'CALL' || p.direction === 'PUT') && !p.potential)
  if (hasIndecision && !hasConfirmedDirectional) {
    direction = 'WAIT'
  }
  if (formingCandle && !hasConfirmedDirectional) {
    // 8.5: forming candle -> no confirmed directional signal
    if (direction !== 'WAIT') {
      direction = 'WAIT'
      evidences.push({ label: 'Gate candle em formação (8.5)', value: 'Ativo: direção rebaixada para WAIT por candle não fechado' })
    }
  }

  if (visual) {
    const recognized = visual.indicators.filter(i => i.status !== 'NAO_IDENTIFICADO').length
    evidences.push({ label: 'Contexto visual de indicadores', value: `${recognized} indicador(es) reconhecido(s)` })
  }

  const dataQuality = clamp(Math.round(candles.length >= 20 ? 95 : candles.length >= 10 ? 75 : 45) - (formingCandle ? 10 : 0), 0, 100)
  const technicalConfidence = clamp(Math.round(45 + diff * 18 + (hasConfirmedDirectional ? 8 : 0) - (formingCandle ? 8 : 0)), 0, 95)

  const justification = finalPatterns.length === 0
    ? 'Nenhum padrão de candle com critério geométrico suficiente foi confirmado no candle atual.'
    : finalPatterns.map((p) => `${p.name} [${p.quality}]${p.potential ? ' (potencial)' : ''}: ${p.detail}`).join(' | ')

  return {
    id: 'priceAction',
    name: 'IA 05 — Price Action',
    role: 'Padrões de candles, rejeições, estrutura local e rompimentos falsos',
    status: 'ok',
    direction,
    technicalConfidence,
    dataQuality,
    evidences,
    missing,
    justification,
    meta: {
      patterns: finalPatterns,
      bullPoints,
      bearPoints,
      rawBullPoints,
      rawBearPoints,
      familyCap: cfg.maxFamilyContributionPoints,
      formingCandle,
      locationContext: {
        closePosInRange,
        inMiddleRange,
        atRangeExtremeLow,
        atRangeExtremeHigh,
        nearSupport,
        nearResistance,
        support,
        resistance,
      },
      config: cfg,
      current: {
        color: curr.color,
        bodyPct: currBodyPct,
        upperWickPct: currUpperPct,
        lowerWickPct: currLowerPct,
        open: curr.open,
        high: curr.high,
        low: curr.low,
        close: curr.close,
      },
      context: { recentUp, recentDown, strongTrendUp, strongTrendDown, marketCondition: marketCondition || null },
    },
  }
}
