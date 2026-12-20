import type { Candle, Direction, SpecialistResult } from './types'
import { ema, rsi, bollingerBands, lastValue, prevValue, linearRegressionSlope, roc, adx } from './ta'
import { clamp, formatNum } from './utils'

export interface ScalperAnalysis {
  result: SpecialistResult
}

export type ScalperMode = 'conservador' | 'agressivo'

export interface ScalperContext {
  /** Direção de tendência (ex.: trend specialist). */
  trendDirection?: Direction
  /** Direção de estrutura (ex.: structure specialist). */
  structureDirection?: Direction
  /** Regime desfavorável (lateral/chop). */
  regimeAvoid?: boolean
  /** Regime em chop forte. */
  regimeChopStrong?: boolean
  /** ADX 14 (se disponível). */
  adx14?: number | null
  /** Eficiência direcional (0-1) se disponível. */
  efficiency?: number | null
  /** Alternância recente se disponível. */
  alternations?: number | null
  /** Modo de sensibilidade. */
  mode?: ScalperMode
}

export function analyzeScalper(candles: Candle[], context: ScalperContext = {}): ScalperAnalysis {
  const evidences: SpecialistResult['evidences'] = []
  const missing: string[] = []
  const reasons: string[] = []
  const mode: ScalperMode = context.mode ?? 'conservador'
  const minDiff = mode === 'agressivo' ? 0.6 : 0.8
  const minAlignedDiff = mode === 'agressivo' ? 0.8 : 1.0

  if (candles.length < 12) {
    return {
      result: {
        id: 'scalper',
        name: 'IA 11 — Scalper Rápido',
        role: 'Leitura rápida de micro-tendência (EMA 9/21, RSI 7, momentum e candle atual) — apenas confirma setup alinhado',
        status: 'blocked',
        direction: 'WAIT',
        technicalConfidence: 0,
        dataQuality: 20,
        evidences,
        missing: ['Poucos candles para análise rápida.'],
        justification: 'Dados insuficientes para o módulo scalper.',
        meta: { mode, isolated: true },
      },
    }
  }

  const closes = candles.map((c) => c.close)
  const highs = candles.map((c) => c.high)
  const lows = candles.map((c) => c.low)
  const last = candles[candles.length - 1]
  const prev = candles[candles.length - 2]
  const prev2 = candles[candles.length - 3]
  const recent3 = candles.slice(-3)
  const recent5 = candles.slice(-5)

  const ema9 = ema(closes, 9)
  const ema21 = ema(closes, 21)
  const rsi7 = rsi(closes, 7)
  const bb = bollingerBands(closes, 20, 2)
  const e9 = lastValue(ema9)
  const e9Prev = prevValue(ema9, 1)
  const e21 = lastValue(ema21)
  const e21Prev = prevValue(ema21, 1)
  const r7 = lastValue(rsi7)
  const r7Prev = prevValue(rsi7, 1)
  const bbLast = bb[bb.length - 1] ?? null
  const microSlope = linearRegressionSlope(closes, Math.min(8, closes.length))
  const roc3 = roc(closes, 3)
  const roc3Last = lastValue(roc3)
  const adx14 = lastValue(adx(highs, lows, closes, 14))

  // Métricas locais de chop/eficiência (15.3)
  const effWindow = closes.slice(-10)
  let pathSum = 0
  for (let i = 1; i < effWindow.length; i++) pathSum += Math.abs(effWindow[i] - effWindow[i - 1])
  const netMove = effWindow.length > 1 ? Math.abs(effWindow[effWindow.length - 1] - effWindow[0]) : 0
  const localEfficiency = pathSum > 0 ? netMove / pathSum : 0
  const efficiency = typeof context.efficiency === 'number' ? context.efficiency : localEfficiency

  const last6 = candles.slice(-6)
  let localAlternations = 0
  for (let i = 1; i < last6.length; i++) {
    const a = last6[i - 1].color
    const b = last6[i].color
    if ((a === 'green' && b === 'red') || (a === 'red' && b === 'green')) localAlternations++
  }
  const alternations = typeof context.alternations === 'number' ? context.alternations : localAlternations
  const adxVal = typeof context.adx14 === 'number' ? context.adx14 : adx14
  const chopByEfficiency = efficiency < 0.2
  const chopByAlternation = alternations >= 4
  const chopByAdx = adxVal !== null ? adxVal < 18 : false
  const isChoppy = context.regimeChopStrong === true || chopByEfficiency || (chopByAlternation && chopByAdx) || (alternations >= 4 && chopByEfficiency)

  evidences.push({ label: 'Modo scalper', value: mode.toUpperCase() })
  evidences.push({ label: 'Eficiência direcional (10)', value: `${formatNum(efficiency * 100, 1)}%` })
  evidences.push({ label: 'Alternância recente (6 candles)', value: String(alternations) })
  if (adxVal !== null) evidences.push({ label: 'ADX 14 (contexto)', value: formatNum(adxVal, 2) })

  if (isChoppy) {
    reasons.push(`Scalper bloqueado em chop: eficiência ${formatNum(efficiency * 100, 1)}%, alternância ${alternations}${adxVal !== null ? `, ADX ${formatNum(adxVal, 1)}` : ''}.`)
  }

  let bull = 0
  let bear = 0

  // Fast EMA cross
  if (e9 !== null && e21 !== null) {
    evidences.push({ label: 'EMA 9', value: formatNum(e9, 4) })
    evidences.push({ label: 'EMA 21', value: formatNum(e21, 4) })
    if (e9 > e21) { bull += 1; reasons.push('EMA 9 acima da EMA 21 (micro-tendência de alta).') }
    else if (e9 < e21) { bear += 1; reasons.push('EMA 9 abaixo da EMA 21 (micro-tendência de baixa).') }

    if (e9Prev !== null && e21Prev !== null) {
      if (e9Prev <= e21Prev && e9 > e21) { bull += 1.8; reasons.push('Cruzamento rápido bullish EMA 9 x EMA 21 (gatilho de CALL).') }
      if (e9Prev >= e21Prev && e9 < e21) { bear += 1.8; reasons.push('Cruzamento rápido bearish EMA 9 x EMA 21 (gatilho de PUT).') }
    }

    if (last.close > e9 && e9 > e21) { bull += 0.5; reasons.push('Preço acima da EMA 9 em alinhamento comprador.') }
    if (last.close < e9 && e9 < e21) { bear += 0.5; reasons.push('Preço abaixo da EMA 9 em alinhamento vendedor.') }
  } else {
    missing.push('EMA 9/21 indisponível para leitura rápida.')
  }

  // RSI 7 quick
  if (r7 !== null) {
    evidences.push({ label: 'RSI 7', value: formatNum(r7, 2) })
    if (r7Prev !== null) {
      if (r7Prev < 35 && r7 > r7Prev) { bull += 1.4; reasons.push('RSI 7 saindo de zona baixa (recuperação rápida para CALL).') }
      if (r7Prev > 65 && r7 < r7Prev) { bear += 1.4; reasons.push('RSI 7 saindo de zona alta (queda rápida para PUT).') }
      if (r7 > r7Prev && r7 >= 45 && r7 <= 70) { bull += 0.4; reasons.push('RSI 7 subindo em zona favorável.') }
      if (r7 < r7Prev && r7 <= 55 && r7 >= 30) { bear += 0.4; reasons.push('RSI 7 caindo em zona favorável.') }
    }
    if (r7 > 75) { reasons.push('RSI 7 em sobrecompra extrema (cautela para CALL).'); if (directionHint(r7, r7Prev) !== 'up') bear += 0.3 }
    if (r7 < 25) { reasons.push('RSI 7 em sobrevenda extrema (cautela para PUT).'); if (directionHint(r7, r7Prev) !== 'down') bull += 0.3 }
  } else {
    missing.push('RSI 7 indisponível.')
  }

  // Micro slope
  if (microSlope !== null) {
    evidences.push({ label: 'Inclinação micro (8 candles)', value: formatNum(microSlope, 6) })
    if (microSlope > 0.0004) { bull += 0.7; reasons.push('Micro-tendência inclinada para cima.') }
    else if (microSlope < -0.0004) { bear += 0.7; reasons.push('Micro-tendência inclinada para baixo.') }
  }

  // Momentum ROC
  if (roc3Last !== null) {
    evidences.push({ label: 'ROC 3', value: `${formatNum(roc3Last, 3)}%` })
    if (roc3Last > 0.05) { bull += 0.5; reasons.push('ROC(3) positivo (pressão compradora recente).') }
    if (roc3Last < -0.05) { bear += 0.5; reasons.push('ROC(3) negativo (pressão vendedora recente).') }
  }

  // Last candle behavior
  const lastBodyPct = last.range > 0 ? last.body / last.range : 0
  evidences.push({ label: 'Último candle', value: `${last.color.toUpperCase()} corpo ${formatNum(lastBodyPct * 100, 1)}%` })
  if (last.color === 'green' && lastBodyPct >= 0.55) { bull += 0.8; reasons.push('Último candle verde de força (corpo dominante).') }
  if (last.color === 'red' && lastBodyPct >= 0.55) { bear += 0.8; reasons.push('Último candle vermelho de força (corpo dominante).') }
  if (last.color === 'green' && last.lowerWick > last.body * 0.8) { bull += 0.5; reasons.push('Rejeição inferior no último candle (pavio comprador).') }
  if (last.color === 'red' && last.upperWick > last.body * 0.8) { bear += 0.5; reasons.push('Rejeição superior no último candle (pavio vendedor).') }

  // Last 3 candles sequence
  const green3 = recent3.filter((c) => c.color === 'green').length
  const red3 = recent3.filter((c) => c.color === 'red').length
  evidences.push({ label: 'Últimos 3 candles', value: `${green3} verdes / ${red3} vermelhos` })
  if (green3 >= 2 && last.color === 'green') { bull += 0.6; reasons.push('Sequência recente favorável a CALL (maioria verde).') }
  if (red3 >= 2 && last.color === 'red') { bear += 0.6; reasons.push('Sequência recente favorável a PUT (maioria vermelha).') }

  // Last 5 candles momentum
  const green5 = recent5.filter((c) => c.color === 'green').length
  const red5 = recent5.filter((c) => c.color === 'red').length
  if (green5 >= 4) { bull += 0.4; reasons.push('Pressão compradora dominante nos últimos 5 candles.') }
  if (red5 >= 4) { bear += 0.4; reasons.push('Pressão vendedora dominante nos últimos 5 candles.') }

  // Bollinger quick reaction
  if (bbLast) {
    const pb = bbLast.percentB
    evidences.push({ label: 'BB %B (rápido)', value: formatNum(pb, 3) })
    if (pb <= 0.15 && last.close > prev.close) { bull += 0.8; reasons.push('Preço reagindo na região inferior da Bollinger (%B baixo) — oportunidade de CALL.') }
    if (pb >= 0.85 && last.close < prev.close) { bear += 0.8; reasons.push('Preço reagindo na região superior da Bollinger (%B alto) — oportunidade de PUT.') }
  }

  // Engulfing quick
  if (prev2) {
    if (prev.color === 'red' && last.color === 'green' && last.close >= prev.open && last.open <= prev.close) {
      bull += 1.0
      reasons.push('Engolfo de alta no candle atual/anterior (gatilho rápido).')
    }
    if (prev.color === 'green' && last.color === 'red' && last.close <= prev.open && last.open >= prev.close) {
      bear += 1.0
      reasons.push('Engolfo de baixa no candle atual/anterior (gatilho rápido).')
    }
  }

  // 15.3: modo conservador reduz um pouco a agressividade em contexto ruidoso
  if (mode === 'conservador') {
    const noisePenalty = (alternations >= 3 ? 0.15 : 0) + (efficiency < 0.35 ? 0.1 : 0)
    if (noisePenalty > 0) {
      bull = Math.max(0, bull - noisePenalty)
      bear = Math.max(0, bear - noisePenalty)
      reasons.push(`Modo conservador: penalidade de ruído aplicada (${formatNum(noisePenalty, 2)}).`)
    }
  }

  const diff = Math.abs(bull - bear)
  let rawDirection: SpecialistResult['direction'] = 'WAIT'
  if (diff < minDiff) {
    rawDirection = 'WAIT'
    reasons.push('Micro-sinal insuficiente para entrada rápida.')
  } else if (bull > bear) {
    rawDirection = 'CALL'
  } else {
    rawDirection = 'PUT'
  }

  // 15.1: scalper NUNCA decide sozinho — só confirma setup alinhado por estrutura/tendência/regime.
  const trendDir = context.trendDirection ?? 'WAIT'
  const structureDir = context.structureDirection ?? 'WAIT'
  const hasContext = context.trendDirection !== undefined || context.structureDirection !== undefined || context.regimeAvoid !== undefined || context.regimeChopStrong !== undefined
  const alignedByTrend = rawDirection !== 'WAIT' && trendDir === rawDirection
  const alignedByStructure = rawDirection !== 'WAIT' && structureDir === rawDirection
  const conflictingByTrend = rawDirection !== 'WAIT' && trendDir !== 'WAIT' && trendDir !== rawDirection
  const conflictingByStructure = rawDirection !== 'WAIT' && structureDir !== 'WAIT' && structureDir !== rawDirection
  const hasAlignment = alignedByTrend || alignedByStructure
  const hasConflict = conflictingByTrend || conflictingByStructure
  const regimeBad = context.regimeAvoid === true || context.regimeChopStrong === true

  let direction: SpecialistResult['direction'] = rawDirection
  let blockedByIsolation = false

  if (rawDirection !== 'WAIT') {
    if (!hasContext) {
      direction = 'WAIT'
      blockedByIsolation = true
      reasons.push('Scalper isolado sem contexto de tendência/estrutura/regime: WAIT (não decide sozinho).')
    } else if (regimeBad) {
      direction = 'WAIT'
      blockedByIsolation = true
      reasons.push('Regime desfavorável/chop: scalper não confirma entrada.')
    } else if (isChoppy) {
      direction = 'WAIT'
      blockedByIsolation = true
      reasons.push('Contexto de chop detectado: scalper retorna NEUTRAL.')
    } else if (!hasAlignment) {
      direction = 'WAIT'
      blockedByIsolation = true
      reasons.push('Sem alinhamento com tendência/estrutura: scalper não confirma setup isolado.')
    } else if (hasConflict && mode === 'conservador') {
      direction = 'WAIT'
      blockedByIsolation = true
      reasons.push('Conflito com tendência/estrutura em modo conservador: scalper aguarda.')
    } else if (diff < minAlignedDiff && mode === 'conservador') {
      direction = 'WAIT'
      blockedByIsolation = true
      reasons.push(`Sinal rápido insuficiente para confirmação no modo conservador (diff ${formatNum(diff, 2)} < ${minAlignedDiff}).`)
    }
  }

  if (isChoppy && rawDirection !== 'WAIT') {
    // reforço explícito do 15.3
    direction = 'WAIT'
    blockedByIsolation = true
  }

  const dataQuality = clamp(Math.round(candles.length >= 40 ? 95 : candles.length >= 20 ? 75 : 50), 0, 100)
  const technicalConfidence = direction === 'WAIT'
    ? clamp(Math.round(35 + Math.min(diff, 1.2) * 8), 0, 55)
    : clamp(Math.round(48 + diff * 10 + (dataQuality - 50) * 0.1), 0, 94)

  return {
    result: {
      id: 'scalper',
      name: 'IA 11 — Scalper Rápido',
      role: 'Detecção rápida de micro-sinal (EMA 9/21, RSI 7, ROC, sequência) — confirma apenas setup alinhado',
      status: 'ok',
      direction,
      technicalConfidence,
      dataQuality,
      evidences,
      missing,
      justification: reasons.join(' '),
      meta: {
        bull,
        bear,
        ema9: e9,
        ema21: e21,
        rsi7: r7,
        microSlope,
        roc3: roc3Last,
        mode,
        rawDirection,
        alignedByTrend,
        alignedByStructure,
        hasAlignment,
        hasContext,
        regimeBad,
        isChoppy,
        efficiency,
        alternations,
        adx14: adxVal,
        blockedByIsolation,
      },
    },
  }
}

function directionHint(curr: number, prev: number | null): 'up' | 'down' | 'flat' {
  if (prev === null) return 'flat'
  if (curr > prev + 0.2) return 'up'
  if (curr < prev - 0.2) return 'down'
  return 'flat'
}
