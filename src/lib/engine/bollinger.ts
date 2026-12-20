import type { Candle, SpecialistResult, Timeframe, VisualIndicatorRecognition } from './types'
import { bollingerBands, lastValue } from './ta'
import { clamp, formatNum } from './utils'

export interface BollingerAnalysis {
  result: SpecialistResult
  series: ReturnType<typeof bollingerBands>
}

export interface BollingerOptions {
  timeframe?: Timeframe
  regimeLabel?: string
  regimeAvoid?: boolean
  regimeChopStrong?: boolean
  marketCondition?: string
}

function percentileRank(values: number[], value: number): number {
  if (values.length === 0) return 50
  const sorted = [...values].sort((a, b) => a - b)
  let count = 0
  for (const v of sorted) {
    if (v <= value) count++
  }
  return (count / sorted.length) * 100
}

export function analyzeBollinger(candles: Candle[], visual?: VisualIndicatorRecognition | null, options?: BollingerOptions): BollingerAnalysis {
  const closes = candles.map((c) => c.close)
  const series = bollingerBands(closes, 20, 2)
  const altSeries = bollingerBands(closes, 20, 2.5)
  const narrowSeries = bollingerBands(closes, 20, 1.5)
  const last = series[series.length - 1] ?? null
  const prev = series[series.length - 2] ?? null
  const lastAlt = altSeries[altSeries.length - 1] ?? null
  const lastNarrow = narrowSeries[narrowSeries.length - 1] ?? null
  const candle = candles[candles.length - 1]
  const prevCandle = candles[candles.length - 2]

  const regimeLabel = String(options?.regimeLabel ?? '')
  const regimeAvoid = !!options?.regimeAvoid
  const regimeChopStrong = !!options?.regimeChopStrong
  const marketCondition = String(options?.marketCondition ?? '')
  const isRangeRegime = regimeChopStrong || regimeAvoid || /lateral|range|consolida|chop/i.test(regimeLabel)
  const isStrongTrendUp = /tend[eê]ncia forte de alta/i.test(regimeLabel) || marketCondition === 'TREND_UP'
  const isStrongTrendDown = /tend[eê]ncia forte de baixa/i.test(regimeLabel) || marketCondition === 'TREND_DOWN'
  const isStrongTrend = isStrongTrendUp || isStrongTrendDown

  const evidences: SpecialistResult['evidences'] = []
  const missing: string[] = []
  const reasons: string[] = []

  if (!last || !candle) {
    missing.push('Bandas de Bollinger indisponíveis (poucos candles).')
    return {
      series,
      result: {
        id: 'bollinger',
        name: 'IA 04 — Bollinger Bands',
        role: 'Volatilidade, toque/rejeição nas bandas, squeeze e expansão',
        status: 'blocked',
        direction: 'WAIT',
        technicalConfidence: 0,
        dataQuality: 20,
        evidences,
        missing,
        justification: 'Bandas de Bollinger não puderam ser calculadas com segurança.',
      },
    }
  }

  evidences.push({ label: 'Banda superior (20,2)', value: formatNum(last.upper, 4) })
  evidences.push({ label: 'Banda média (20)', value: formatNum(last.middle, 4) })
  evidences.push({ label: 'Banda inferior (20,2)', value: formatNum(last.lower, 4) })
  evidences.push({ label: '%B', value: formatNum(last.percentB, 3) })
  evidences.push({ label: 'Bandwidth', value: formatNum(last.bandwidth, 4) })
  if (lastNarrow) {
    evidences.push({ label: 'Bandas (20,1.5) contexto', value: `${formatNum(lastNarrow.lower, 4)} / ${formatNum(lastNarrow.upper, 4)}` })
  }
  if (lastAlt) {
    evidences.push({ label: 'Bandas (20,2.5) contexto', value: `${formatNum(lastAlt.lower, 4)} / ${formatNum(lastAlt.upper, 4)}` })
  }

  const close = candle.close
  const high = candle.high
  const low = candle.low
  const range = Math.max(candle.range, 0.0001)

  const touchedUpper = high >= last.upper
  const touchedLower = low <= last.lower
  const closedAboveUpper = close > last.upper
  const closedBelowLower = close < last.lower
  const closedInside = close <= last.upper && close >= last.lower

  const prevTouchedUpper = prevCandle && prev ? prevCandle.high >= prev.upper : false
  const prevTouchedLower = prevCandle && prev ? prevCandle.low <= prev.lower : false
  const prevClosedOutsideUpper = prevCandle && prev ? prevCandle.close > prev.upper : false
  const prevClosedOutsideLower = prevCandle && prev ? prevCandle.close < prev.lower : false

  let bullPoints = 0
  let bearPoints = 0

  // 7.2: Squeeze real por percentil histórico
  const historicalBandwidths = series
    .map((v) => v?.bandwidth)
    .filter((v): v is number => typeof v === 'number')
  const lookbackBw = historicalBandwidths.slice(-80) // últimos ~80 candles
  const bwPercentile = percentileRank(lookbackBw, last.bandwidth)
  const recentBandwidths = historicalBandwidths.slice(-10)
  const avgBandwidth = recentBandwidths.length ? recentBandwidths.reduce((a, b) => a + b, 0) / recentBandwidths.length : last.bandwidth
  const squeezeByPercentile = lookbackBw.length >= 20 ? bwPercentile <= 20 : (last.bandwidth < avgBandwidth * 0.75)
  const squeeze = squeezeByPercentile
  const expansion = last.bandwidth > avgBandwidth * 1.25

  evidences.push({ label: 'Percentil de Bandwidth (7.2)', value: lookbackBw.length >= 20 ? `${formatNum(bwPercentile, 1)}%` : 'N/D (histórico insuficiente)' })
  if (squeeze) reasons.push(`Bandas comprimidas (squeeze real por percentil${lookbackBw.length >= 20 ? ` ${formatNum(bwPercentile, 1)}%` : ''}): volatilidade historicamente baixa, possível movimento forte.`)
  if (expansion) reasons.push('Bandas expandidas: volatilidade elevada; rompimentos podem ser continuação, não reversão automática.')
  if (!squeeze && !expansion) reasons.push('Volatilidade das bandas em faixa intermediária.')

  // 7.3: Rejeição confirmada por candle de rejeição (pavio + fechamento de volta na banda/região)
  const upperWickRatio = (high - Math.max(candle.open, candle.close)) / range
  const lowerWickRatio = (Math.min(candle.open, candle.close) - low) / range
  const closedBackInsideUpper = close < last.upper
  const closedBackInsideLower = close > last.lower
  const upperRejection = touchedUpper && closedBackInsideUpper && upperWickRatio >= 0.25
  const lowerRejection = touchedLower && closedBackInsideLower && lowerWickRatio >= 0.25

  if (touchedUpper) reasons.push('Preço tocou/rompeu a banda superior.')
  if (touchedLower) reasons.push('Preço tocou/rompeu a banda inferior.')

  // 7.1: Condicionar uso por regime
  const regimeNoteParts: string[] = []
  if (isRangeRegime) regimeNoteParts.push('Regime lateral/range: priorizar retorno à média com confirmação.')
  if (isStrongTrendUp) regimeNoteParts.push('Regime tendência forte de alta: priorizar walk/follow-through; bloquear reversão precoce em topo.')
  if (isStrongTrendDown) regimeNoteParts.push('Regime tendência forte de baixa: priorizar walk/follow-through; bloquear reversão precoce em fundo.')
  if (regimeNoteParts.length > 0) {
    reasons.push(`Contexto por regime (7.1): ${regimeNoteParts.join(' ')}`)
    evidences.push({ label: 'Regime BB (7.1)', value: isRangeRegime ? 'Range (mean-reversion)' : isStrongTrend ? 'Tendência forte (follow-through)' : 'Neutro' })
  } else {
    evidences.push({ label: 'Regime BB (7.1)', value: 'Neutro/indefinido' })
  }

  // Rejeições (com confirmação) — ponderadas pelo regime
  if (upperRejection) {
    // 7.1: em tendência forte de alta, rejeição no topo é contra-tendência -> bloquear/penalizar fortemente
    if (isStrongTrendUp) {
      bearPoints += 0.2
      reasons.push('Rejeição na banda superior detectada, mas BLOQUEADA para reversão por regime de tendência forte de alta (evitar top-picking precoce).')
    } else {
      const weight = isRangeRegime ? 1.8 : 1.2
      bearPoints += weight
      reasons.push(`Rejeição confirmada na banda superior (pavio ${(upperWickRatio * 100).toFixed(0)}% + fechamento de volta na banda).${isRangeRegime ? ' Contexto de range favorece retorno à média.' : ''}`)
    }
  }
  if (lowerRejection) {
    if (isStrongTrendDown) {
      bullPoints += 0.2
      reasons.push('Rejeição na banda inferior detectada, mas BLOQUEADA para reversão por regime de tendência forte de baixa (evitar bottom-picking precoce).')
    } else {
      const weight = isRangeRegime ? 1.8 : 1.2
      bullPoints += weight
      reasons.push(`Rejeição confirmada na banda inferior (pavio ${(lowerWickRatio * 100).toFixed(0)}% + fechamento de volta na banda).${isRangeRegime ? ' Contexto de range favorece retorno à média.' : ''}`)
    }
  }

  // 7.3: toque simples sem rejeição não vira sinal
  if (touchedUpper && !upperRejection) {
    reasons.push('Toque na banda superior SEM rejeição confirmada: não é gatilho de reversão (7.3).')
  }
  if (touchedLower && !lowerRejection) {
    reasons.push('Toque na banda inferior SEM rejeição confirmada: não é gatilho de reversão (7.3).')
  }

  // Return inside after outside
  if (prevClosedOutsideUpper && closedInside && close < (prevCandle?.close ?? close)) {
    if (isStrongTrendUp) {
      bearPoints += 0.3
      reasons.push('Retorno para dentro da banda superior após fechamento fora, mas em tendência forte de alta conta pouco (pode ser só pausa).')
    } else {
      bearPoints += isRangeRegime ? 1.4 : 1.0
      reasons.push('Preço retornou para dentro da banda superior após fechar fora (possível exaustão de alta / retorno à média).')
    }
  }
  if (prevClosedOutsideLower && closedInside && close > (prevCandle?.close ?? close)) {
    if (isStrongTrendDown) {
      bullPoints += 0.3
      reasons.push('Retorno para dentro da banda inferior após fechamento fora, mas em tendência forte de baixa conta pouco (pode ser só pausa).')
    } else {
      bullPoints += isRangeRegime ? 1.4 : 1.0
      reasons.push('Preço retornou para dentro da banda inferior após fechar fora (possível exaustão de baixa / retorno à média).')
    }
  }

  // Continuation / walking the band (7.1: favorecido em tendência forte)
  const strongBullBody = candle.color === 'green' && candle.body > range * 0.55
  const strongBearBody = candle.color === 'red' && candle.body > range * 0.55
  const walkingUpper = touchedUpper && strongBullBody && close >= last.upper * 0.999
  const walkingLower = touchedLower && strongBearBody && close <= last.lower * 1.001
  if (walkingUpper) {
    const w = isStrongTrendUp ? 1.0 : 0.4
    bullPoints += w
    reasons.push(`Walking the band superior (continuação de alta)${isStrongTrendUp ? ' — favorecido pelo regime de tendência forte.' : '.'}`)
    if (isStrongTrendUp) {
      // explicitly suppress counter-trend reversal pressure
      bearPoints = Math.min(bearPoints, 0.4)
    }
  }
  if (walkingLower) {
    const w = isStrongTrendDown ? 1.0 : 0.4
    bearPoints += w
    reasons.push(`Walking the band inferior (continuação de baixa)${isStrongTrendDown ? ' — favorecido pelo regime de tendência forte.' : '.'}`)
    if (isStrongTrendDown) {
      bullPoints = Math.min(bullPoints, 0.4)
    }
  }

  // Middle band context
  if (close > last.middle) {
    reasons.push('Preço acima da banda média (viés comprador no contexto das bandas).')
  } else if (close < last.middle) {
    reasons.push('Preço abaixo da banda média (viés vendedor no contexto das bandas).')
  }

  if (prevTouchedUpper && !touchedUpper && close < last.middle) {
    bearPoints += isRangeRegime ? 0.5 : 0.2
    reasons.push('Preço se afastou da banda superior em direção à média.')
  }
  if (prevTouchedLower && !touchedLower && close > last.middle) {
    bullPoints += isRangeRegime ? 0.5 : 0.2
    reasons.push('Preço se afastou da banda inferior em direção à média.')
  }

  // 7.4: posição relativa às bandas 1.5/2.0/2.5 (contexto, sem voto extra)
  const bandPositionParts: string[] = []
  bandPositionParts.push(close > last.upper ? 'acima BB(2.0)' : close < last.lower ? 'abaixo BB(2.0)' : close >= last.middle ? 'entre média e BB superior (2.0)' : 'entre média e BB inferior (2.0)')
  if (lastNarrow) {
    bandPositionParts.push(close > lastNarrow.upper ? 'acima BB(1.5)' : close < lastNarrow.lower ? 'abaixo BB(1.5)' : 'dentro BB(1.5)')
  }
  if (lastAlt) {
    bandPositionParts.push(close > lastAlt.upper ? 'acima BB(2.5)' : close < lastAlt.lower ? 'abaixo BB(2.5)' : 'dentro BB(2.5)')
  }
  evidences.push({ label: 'Posição relativa às bandas (7.4)', value: bandPositionParts.join(' | ') })

  // Visual Bollinger recognition (complementary evidence from color/geometry)
  if (visual) {
    const vb = visual.bollingerVisual
    const upperLine = visual.indicators.find((i) => i.indicator === 'BB_UPPER')
    const middleLine = visual.indicators.find((i) => i.indicator === 'BB_MIDDLE')
    const lowerLine = visual.indicators.find((i) => i.indicator === 'BB_LOWER')
    const bbVisualCount = [upperLine, middleLine, lowerLine].filter((l) => l && l.status !== 'NAO_IDENTIFICADO').length
    if (bbVisualCount > 0) {
      evidences.push({ label: 'BB reconhecidas visualmente', value: [upperLine, middleLine, lowerLine].filter((l) => l && l.status !== 'NAO_IDENTIFICADO').map((l) => `${l!.name} (${l!.status})`).join(', ') })
      reasons.push(`Reconhecimento visual de Bollinger: ${bbVisualCount}/3 linhas identificadas.`)
    } else {
      missing.push('Bandas de Bollinger não identificadas visualmente por cor/posição (usando BB calculada pelos candles extraídos).')
    }

    if (vb.rejectionLower) {
      if (isStrongTrendDown) { bullPoints += 0.2; reasons.push('Visual: rejeição na banda inferior, mas regime de tendência forte de baixa limita reversão.') }
      else { bullPoints += isRangeRegime ? 1.0 : 0.7; reasons.push('Visual: rejeição confirmada na banda inferior (preço tocou/região inferior e fechou para dentro).') }
    }
    if (vb.rejectionUpper) {
      if (isStrongTrendUp) { bearPoints += 0.2; reasons.push('Visual: rejeição na banda superior, mas regime de tendência forte de alta limita reversão.') }
      else { bearPoints += isRangeRegime ? 1.0 : 0.7; reasons.push('Visual: rejeição confirmada na banda superior (preço tocou/região superior e fechou para dentro).') }
    }
    if (vb.priceOutsideLower && !vb.rejectionLower) { reasons.push('Visual: preço fora/abaixo da banda inferior (sem rejeição confirmada; pode ser continuação).') }
    if (vb.priceOutsideUpper && !vb.rejectionUpper) { reasons.push('Visual: preço fora/acima da banda superior (sem rejeição confirmada; pode ser continuação).') }
    if (vb.walkingLower) { bearPoints += isStrongTrendDown ? 0.4 : 0.1; reasons.push('Visual: preço caminhando junto à banda inferior (continuação baixista possível).') }
    if (vb.walkingUpper) { bullPoints += isStrongTrendUp ? 0.4 : 0.1; reasons.push('Visual: preço caminhando junto à banda superior (continuação altista possível).') }
    if (vb.squeeze === true) { reasons.push('Visual: possível squeeze/contração das bandas.') }
    if (vb.expansion === true) { reasons.push('Visual: possível expansão das bandas.') }
    if (vb.priceNearUpper) evidences.push({ label: 'Visual: preço perto banda superior', value: 'Sim' })
    if (vb.priceNearLower) evidences.push({ label: 'Visual: preço perto banda inferior', value: 'Sim' })
  }

  const diff = Math.abs(bullPoints - bearPoints)
  let direction: SpecialistResult['direction'] = 'WAIT'
  if (diff < 0.8) {
    direction = 'WAIT'
    reasons.push('Sem sinal de reversão/continuação suficientemente claro pelas bandas.')
  } else if (bullPoints > bearPoints) {
    direction = 'CALL'
  } else {
    direction = 'PUT'
  }

  // Safety: no automatic entry on touch alone
  if ((touchedUpper || touchedLower) && diff < 1.2) {
    reasons.push('Toque na banda sozinho não é gatilho; é necessária confirmação adicional (rejeição/retorno/estrutura).')
  }

  // 7.1 extra: in strong trend, never let BB alone suggest counter-trend reversal
  if (isStrongTrendUp && direction === 'PUT' && !upperRejection) {
    direction = 'WAIT'
    reasons.push('Regime de tendência forte de alta: BB não confirma reversão para PUT sem rejeição forte.')
  }
  if (isStrongTrendDown && direction === 'CALL' && !lowerRejection) {
    direction = 'WAIT'
    reasons.push('Regime de tendência forte de baixa: BB não confirma reversão para CALL sem rejeição forte.')
  }

  const dataQuality = clamp(Math.round(candles.length >= 30 ? 95 : candles.length >= 20 ? 75 : 35), 0, 100)
  let technicalConfidence = clamp(Math.round(44 + diff * 12 + (dataQuality - 50) * 0.15), 0, 92)
  // 7.1: penalize confidence when range regime and signal is weak/contradictory
  if (isRangeRegime && diff < 1.5) technicalConfidence = clamp(technicalConfidence - 8, 0, 92)
  if (isStrongTrend && ((isStrongTrendUp && direction === 'PUT') || (isStrongTrendDown && direction === 'CALL'))) {
    technicalConfidence = clamp(technicalConfidence - 10, 0, 92)
  }

  evidences.push({ label: 'Toque banda superior', value: touchedUpper ? 'Sim' : 'Não' })
  evidences.push({ label: 'Toque banda inferior', value: touchedLower ? 'Sim' : 'Não' })
  evidences.push({ label: 'Rejeição superior confirmada (7.3)', value: upperRejection ? 'Sim' : 'Não' })
  evidences.push({ label: 'Rejeição inferior confirmada (7.3)', value: lowerRejection ? 'Sim' : 'Não' })
  evidences.push({ label: 'Squeeze (percentil)', value: squeeze ? `Sim (${formatNum(bwPercentile, 1)}%)` : 'Não' })
  evidences.push({ label: 'Expansão', value: expansion ? 'Sim' : 'Não' })

  return {
    series,
    result: {
      id: 'bollinger',
      name: 'IA 04 — Bollinger Bands',
      role: 'Volatilidade, rejeição nas bandas e contexto de continuação/reversão',
      status: 'ok',
      direction,
      technicalConfidence,
      dataQuality,
      evidences,
      missing,
      justification: reasons.join(' '),
      meta: {
        upper: last.upper,
        middle: last.middle,
        lower: last.lower,
        percentB: last.percentB,
        bandwidth: last.bandwidth,
        upper15: lastNarrow?.upper ?? null,
        lower15: lastNarrow?.lower ?? null,
        upper25: lastAlt?.upper ?? null,
        lower25: lastAlt?.lower ?? null,
        touchedUpper,
        touchedLower,
        upperRejection,
        lowerRejection,
        squeeze,
        expansion,
        bandwidthPercentile: bwPercentile,
        squeezeByPercentile,
        walkingUpper,
        walkingLower,
        regimeLabel: regimeLabel || null,
        marketCondition: marketCondition || null,
        isRangeRegime,
        isStrongTrendUp,
        isStrongTrendDown,
        visual: visual?.bollingerVisual ?? null,
      },
    },
  }
}
