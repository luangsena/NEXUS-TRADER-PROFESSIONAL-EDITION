import type { Candle, SpecialistResult, Timeframe, VisualIndicatorRecognition } from './types'
import { rsi, lastValue, prevValue } from './ta'
import { clamp, formatNum } from './utils'

export interface MomentumAnalysis {
  result: SpecialistResult
  rsi14Series: Array<number | null>
  rsi7Series: Array<number | null>
}

export interface MomentumOptions {
  timeframe?: Timeframe
  regimeLabel?: string
  regimeAvoid?: boolean
  regimeChopStrong?: boolean
}

interface DivergenceHit {
  type: 'regular_bullish' | 'regular_bearish' | 'hidden_bullish' | 'hidden_bearish'
  strength: 'forte' | 'fraca'
  priceDelta: number
  rsiDelta: number
  barsApart: number
}

function findSwingLows(values: number[], lookback = 40): number[] {
  const start = Math.max(2, values.length - lookback)
  const idx: number[] = []
  // 6.1: pivô mais claro (2 barras de cada lado quando possível)
  for (let i = start; i < values.length - 2; i++) {
    const left1 = values[i - 1]
    const left2 = values[i - 2] ?? left1
    const right1 = values[i + 1]
    const right2 = values[i + 2] ?? right1
    const isPivot = values[i] < left1 && values[i] < right1 && values[i] <= left2 && values[i] <= right2
    if (isPivot) idx.push(i)
  }
  // fallback to 1-bar pivot if none found (keeps some sensitivity)
  if (idx.length < 2) {
    const idx1: number[] = []
    for (let i = Math.max(1, values.length - lookback); i < values.length - 1; i++) {
      if (values[i] < values[i - 1] && values[i] < values[i + 1]) idx1.push(i)
    }
    return idx1
  }
  return idx
}

function findSwingHighs(values: number[], lookback = 40): number[] {
  const start = Math.max(2, values.length - lookback)
  const idx: number[] = []
  for (let i = start; i < values.length - 2; i++) {
    const left1 = values[i - 1]
    const left2 = values[i - 2] ?? left1
    const right1 = values[i + 1]
    const right2 = values[i + 2] ?? right1
    const isPivot = values[i] > left1 && values[i] > right1 && values[i] >= left2 && values[i] >= right2
    if (isPivot) idx.push(i)
  }
  if (idx.length < 2) {
    const idx1: number[] = []
    for (let i = Math.max(1, values.length - lookback); i < values.length - 1; i++) {
      if (values[i] > values[i - 1] && values[i] > values[i + 1]) idx1.push(i)
    }
    return idx1
  }
  return idx
}

function classifyDivergenceStrength(priceDeltaAbs: number, rsiDeltaAbs: number, barsApart: number, localRange: number): 'forte' | 'fraca' {
  const priceDeltaPct = localRange > 0 ? (priceDeltaAbs / localRange) * 100 : 0
  const strong = barsApart >= 8 && rsiDeltaAbs >= 6 && priceDeltaPct >= 8
  const medium = barsApart >= 5 && rsiDeltaAbs >= 3 && priceDeltaPct >= 3
  return strong || (medium && rsiDeltaAbs >= 8) ? 'forte' : 'fraca'
}

export function analyzeMomentum(candles: Candle[], visual?: VisualIndicatorRecognition | null, options?: MomentumOptions): MomentumAnalysis {
  const closes = candles.map((c) => c.close)
  const rsi14Series = rsi(closes, 14)
  const rsi7Series = rsi(closes, 7)
  const rsi14 = lastValue(rsi14Series)
  const rsi7 = lastValue(rsi7Series)
  const rsi14Prev = prevValue(rsi14Series, 1)
  const rsi7Prev = prevValue(rsi7Series, 1)

  const regimeLabel = String(options?.regimeLabel ?? '')
  const regimeChopStrong = !!options?.regimeChopStrong
  const regimeAvoid = !!options?.regimeAvoid
  const isChoppyRegime = regimeChopStrong || regimeAvoid || /lateral|chop|consolida|range/i.test(regimeLabel)

  const evidences: SpecialistResult['evidences'] = []
  const missing: string[] = []
  const reasons: string[] = []

  // 6.3: fonte do RSI
  const hasCalculatedRsi = rsi14 !== null
  const hasVisualRsi = !!visual?.rsiVisual?.rsiLineDetected
  const rsiSource: 'calculated' | 'visual' | 'both' | 'none' =
    hasCalculatedRsi && hasVisualRsi ? 'both' :
    hasCalculatedRsi ? 'calculated' :
    hasVisualRsi ? 'visual' : 'none'

  if (rsi14 === null) missing.push('RSI 14 indisponível (poucos candles).')
  if (rsi7 === null) missing.push('RSI 7 indisponível (poucos candles).')
  if (rsi14 !== null) evidences.push({ label: 'RSI 14 (calculado)', value: formatNum(rsi14, 2) })
  if (rsi7 !== null) evidences.push({ label: 'RSI 7 (rápido, calculado)', value: formatNum(rsi7, 2) })
  evidences.push({ label: 'Fonte RSI (6.3)', value: rsiSource === 'both' ? 'Calculado + Visual confirmado' : rsiSource === 'calculated' ? 'Calculado (local)' : rsiSource === 'visual' ? 'Visual (sem numérico confiável)' : 'Indisponível' })

  let bullPoints = 0
  let bearPoints = 0

  // 6.2: regra explícita - extremo sozinho não é gatilho
  reasons.push('Regra (6.2): RSI em sobrecompra/sobrevenda NÃO é gatilho isolado; só contexto + confirmação.')

  if (rsi14 !== null) {
    if (rsi14 < 30) {
      reasons.push('RSI 14 em sobrevenda (< 30) — contexto, não gatilho de compra.')
      evidences.push({ label: 'Zona RSI 14', value: 'Sobrevenda (contexto, sem gatilho)' })
    } else if (rsi14 > 70) {
      reasons.push('RSI 14 em sobrecompra (> 70) — contexto, não gatilho de venda.')
      evidences.push({ label: 'Zona RSI 14', value: 'Sobrecompra (contexto, sem gatilho)' })
    } else {
      evidences.push({ label: 'Zona RSI 14', value: 'Neutra' })
    }

    if (rsi14Prev !== null) {
      const delta = rsi14 - rsi14Prev
      if (delta > 0.5) { bullPoints += 1; reasons.push('RSI 14 subindo (momentum comprador aumentando).') }
      else if (delta < -0.5) { bearPoints += 1; reasons.push('RSI 14 caindo (momentum vendedor aumentando).') }
      else reasons.push('RSI 14 praticamente estável.')

      // Leaving oversold/overbought = gatilho (com confirmação de movimento), não o extremo em si
      if (rsi14Prev < 30 && rsi14 >= 30) { bullPoints += 1.5; reasons.push('RSI 14 saindo da sobrevenda (gatilho de recuperação confirmado por movimento).') }
      if (rsi14Prev > 70 && rsi14 <= 70) { bearPoints += 1.5; reasons.push('RSI 14 saindo da sobrecompra (gatilho de perda de força confirmado por movimento).') }
      if (rsi14Prev <= 35 && rsi14 > rsi14Prev && rsi14 < 50) { bullPoints += 0.5; reasons.push('RSI 14 recuperando a partir de zona baixa.') }
      if (rsi14Prev >= 65 && rsi14 < rsi14Prev && rsi14 > 50) { bearPoints += 0.5; reasons.push('RSI 14 recuando a partir de zona alta.') }
    }

    // RSI midline context
    if (rsi14 > 50 && rsi14 <= 70) { bullPoints += 0.2; reasons.push('RSI 14 acima de 50 (viés comprador).') }
    if (rsi14 < 50 && rsi14 >= 30) { bearPoints += 0.2; reasons.push('RSI 14 abaixo de 50 (viés vendedor).') }
  }

  if (rsi7 !== null && rsi7Prev !== null) {
    const delta7 = rsi7 - rsi7Prev
    if (delta7 > 0.5) { bullPoints += 0.5; reasons.push('RSI 7 (rápido) confirma aceleração para cima.') }
    else if (delta7 < -0.5) { bearPoints += 0.5; reasons.push('RSI 7 (rápido) confirma aceleração para baixo.') }
  }

  // 6.1: Divergence detection com exigência maior
  let bullishDivergence = false
  let bearishDivergence = false
  let hiddenBullishDivergence = false
  let hiddenBearishDivergence = false
  let bullishDivergenceStrength: 'forte' | 'fraca' | null = null
  let bearishDivergenceStrength: 'forte' | 'fraca' | null = null
  let hiddenBullishDivergenceStrength: 'forte' | 'fraca' | null = null
  let hiddenBearishDivergenceStrength: 'forte' | 'fraca' | null = null
  const divergenceNotes: string[] = []
  const lookback = 40
  const closesSliceStart = Math.max(0, closes.length - lookback)
  const closesSlice = closes.slice(closesSliceStart)
  const rsiSlice = rsi14Series.slice(closesSliceStart).map((v) => v ?? 50)
  const localRange = closesSlice.length > 0 ? (Math.max(...closesSlice) - Math.min(...closesSlice)) : 0
  const minBarsApart = 5
  const minRsiDelta = 3

  if (isChoppyRegime) {
    reasons.push(`Regime ${regimeLabel || 'lateral/choppy'}: divergências RSI serão ignoradas/reduzidas por alto risco de falso positivo.`)
  }

  if (closesSlice.length >= 12 && !isChoppyRegime) {
    const lows = findSwingLows(closesSlice, lookback)
    const highs = findSwingHighs(closesSlice, lookback)

    if (lows.length >= 2) {
      const a = lows[lows.length - 2]
      const b = lows[lows.length - 1]
      const barsApart = Math.abs(b - a)
      const priceDelta = closesSlice[b] - closesSlice[a]
      const rsiDelta = rsiSlice[b] - rsiSlice[a]
      const priceDeltaAbs = Math.abs(priceDelta)
      const rsiDeltaAbs = Math.abs(rsiDelta)
      const clearEnough = barsApart >= minBarsApart && rsiDeltaAbs >= minRsiDelta && (localRange <= 0 || (priceDeltaAbs / localRange) * 100 >= 2)

      // Regular bullish: price lower low, RSI higher low
      if (clearEnough && priceDelta < 0 && rsiDelta > 0) {
        const strength = classifyDivergenceStrength(priceDeltaAbs, rsiDeltaAbs, barsApart, localRange)
        bullishDivergence = true
        bullishDivergenceStrength = strength
        bullPoints += strength === 'forte' ? 2.0 : 0.8
        divergenceNotes.push(`Bullish regular (${strength}) barras=${barsApart}, ΔRSI=${formatNum(rsiDelta, 2)}, ΔPreço=${formatNum(priceDelta, 5)}`)
        reasons.push(`Divergência de alta REGULAR (${strength}): preço fez fundo mais baixo enquanto RSI fez fundo mais alto (pivôs claros, distância ${barsApart} barras).`)
      }
      // Hidden bullish: price higher low, RSI lower low
      if (clearEnough && priceDelta > 0 && rsiDelta < 0) {
        const strength = classifyDivergenceStrength(priceDeltaAbs, rsiDeltaAbs, barsApart, localRange)
        hiddenBullishDivergence = true
        hiddenBullishDivergenceStrength = strength
        bullPoints += strength === 'forte' ? 1.2 : 0.5
        divergenceNotes.push(`Bullish oculta (${strength}) barras=${barsApart}, ΔRSI=${formatNum(rsiDelta, 2)}, ΔPreço=${formatNum(priceDelta, 5)}`)
        reasons.push(`Divergência de alta OCULTA (${strength}): preço fez fundo mais alto enquanto RSI fez fundo mais baixo (continuação possível).`)
      }
    }

    if (highs.length >= 2) {
      const a = highs[highs.length - 2]
      const b = highs[highs.length - 1]
      const barsApart = Math.abs(b - a)
      const priceDelta = closesSlice[b] - closesSlice[a]
      const rsiDelta = rsiSlice[b] - rsiSlice[a]
      const priceDeltaAbs = Math.abs(priceDelta)
      const rsiDeltaAbs = Math.abs(rsiDelta)
      const clearEnough = barsApart >= minBarsApart && rsiDeltaAbs >= minRsiDelta && (localRange <= 0 || (priceDeltaAbs / localRange) * 100 >= 2)

      // Regular bearish: price higher high, RSI lower high
      if (clearEnough && priceDelta > 0 && rsiDelta < 0) {
        const strength = classifyDivergenceStrength(priceDeltaAbs, rsiDeltaAbs, barsApart, localRange)
        bearishDivergence = true
        bearishDivergenceStrength = strength
        bearPoints += strength === 'forte' ? 2.0 : 0.8
        divergenceNotes.push(`Bearish regular (${strength}) barras=${barsApart}, ΔRSI=${formatNum(rsiDelta, 2)}, ΔPreço=${formatNum(priceDelta, 5)}`)
        reasons.push(`Divergência de baixa REGULAR (${strength}): preço fez topo mais alto enquanto RSI fez topo mais baixo (pivôs claros, distância ${barsApart} barras).`)
      }
      // Hidden bearish: price lower high, RSI higher high
      if (clearEnough && priceDelta < 0 && rsiDelta > 0) {
        const strength = classifyDivergenceStrength(priceDeltaAbs, rsiDeltaAbs, barsApart, localRange)
        hiddenBearishDivergence = true
        hiddenBearishDivergenceStrength = strength
        bearPoints += strength === 'forte' ? 1.2 : 0.5
        divergenceNotes.push(`Bearish oculta (${strength}) barras=${barsApart}, ΔRSI=${formatNum(rsiDelta, 2)}, ΔPreço=${formatNum(priceDelta, 5)}`)
        reasons.push(`Divergência de baixa OCULTA (${strength}): preço fez topo mais baixo enquanto RSI fez topo mais alto (continuação possível).`)
      }
    }
  } else if (closesSlice.length >= 12 && isChoppyRegime) {
    divergenceNotes.push('Divergências suprimidas por regime lateral/choppy (6.1).')
  }

  evidences.push({ label: 'Divergência de alta (regular)', value: bullishDivergence ? `Detectada (${bullishDivergenceStrength})` : 'Não detectada' })
  evidences.push({ label: 'Divergência de baixa (regular)', value: bearishDivergence ? `Detectada (${bearishDivergenceStrength})` : 'Não detectada' })
  evidences.push({ label: 'Divergência alta oculta', value: hiddenBullishDivergence ? `Detectada (${hiddenBullishDivergenceStrength})` : 'Não detectada' })
  evidences.push({ label: 'Divergência baixa oculta', value: hiddenBearishDivergence ? `Detectada (${hiddenBearishDivergenceStrength})` : 'Não detectada' })
  if (divergenceNotes.length > 0) evidences.push({ label: 'Detalhe divergências (6.1)', value: divergenceNotes.slice(0, 2).join(' | ') })

  // Visual RSI recognition (complementary; NO numeric RSI fabricated from pixels)
  if (visual) {
    const rv = visual.rsiVisual
    const rsiLine = visual.indicators.find((i) => i.indicator === 'RSI')
    const obLine = visual.indicators.find((i) => i.indicator === 'RSI_OB')
    const osLine = visual.indicators.find((i) => i.indicator === 'RSI_OS')
    if (rsiLine?.status !== 'NAO_IDENTIFICADO') {
      evidences.push({ label: 'RSI visual (linha)', value: `${rsiLine?.status ?? 'N/D'}${rsiLine?.detectedColor ? ` (${rsiLine.detectedColor})` : ''}` })
    } else {
      missing.push('Linha RSI não identificada visualmente no painel (usando RSI calculado pelos candles extraídos quando disponível).')
    }
    if (obLine && obLine.status !== 'NAO_IDENTIFICADO') evidences.push({ label: 'Linha sobrecompra (70) visual', value: obLine.status })
    if (osLine && osLine.status !== 'NAO_IDENTIFICADO') evidences.push({ label: 'Linha sobrevenda (30) visual', value: osLine.status })

    if (rv.rsiLineDetected) {
      const posMap: Record<string, string> = { above_70: 'Acima de 70 (sobrecompra)', near_70: 'Próximo de 70', between: 'Entre 30 e 70', near_30: 'Próximo de 30', below_30: 'Abaixo de 30 (sobrevenda)', unknown: 'Indeterminada' }
      evidences.push({ label: 'Posição visual do RSI', value: posMap[rv.position] ?? rv.position })
      evidences.push({ label: 'Direção visual do RSI', value: rv.direction === 'up' ? 'Subindo' : rv.direction === 'down' ? 'Caindo' : rv.direction === 'flat' ? 'Estável' : 'Indeterminada' })
      reasons.push(`RSI visual: posição ${posMap[rv.position] ?? rv.position}, direção ${rv.direction} (confirmação visual).`)

      if (rv.direction === 'up') { bullPoints += 0.4; reasons.push('RSI visual subindo (confirmação visual de momentum).') }
      if (rv.direction === 'down') { bearPoints += 0.4; reasons.push('RSI visual caindo (confirmação visual de momentum).') }
      if (rv.leavingOversold) { bullPoints += 0.8; reasons.push('RSI visual saindo de região de sobrevenda/30.') }
      if (rv.leavingOverbought) { bearPoints += 0.8; reasons.push('RSI visual saindo de região de sobrecompra/70.') }

      // 6.2 explicit: extreme alone is not a trigger
      if (rv.position === 'below_30' && !rv.leavingOversold && rv.direction !== 'up') reasons.push('RSI visual em sobrevenda, mas sem gatilho de recuperação (não antecipar CALL).')
      if (rv.position === 'above_70' && !rv.leavingOverbought && rv.direction !== 'down') reasons.push('RSI visual em sobrecompra, mas sem gatilho de perda de força (não antecipar PUT).')
    }
  }

  const diff = Math.abs(bullPoints - bearPoints)
  let direction: SpecialistResult['direction'] = 'WAIT'
  if (rsi14 === null && !(visual?.rsiVisual.rsiLineDetected)) {
    direction = 'WAIT'
  } else if (diff < 0.8) {
    direction = 'WAIT'
    reasons.push('Momentum sem confirmação direcional suficiente.')
  } else if (bullPoints > bearPoints) {
    direction = 'CALL'
  } else {
    direction = 'PUT'
  }

  // IMPORTANT (6.2): do not auto-interpret overbought/oversold as signal.
  if (rsi14 !== null && rsi14 < 30 && direction === 'PUT') {
    reasons.push('RSI está em sobrevenda, mas a direção do momentum ainda não confirmou reversão para CALL; sinal não deve ser antecipado.')
  }
  if (rsi14 !== null && rsi14 > 70 && direction === 'CALL') {
    reasons.push('RSI está em sobrecompra, mas a direção do momentum ainda não confirmou reversão para PUT; sinal não deve ser antecipado.')
  }
  // Extra guard: if extreme and no leaving trigger, do not let a weak residual direction stand as a strong RSI-driven trade.
  if (rsi14 !== null && rsi14 < 30 && direction === 'CALL' && !(rsi14Prev !== null && rsi14Prev < 30 && rsi14 >= 30)) {
    // keep CALL only if supported by other momentum evidence (diff already accounted); just annotate
    reasons.push('CALL em contexto de sobrevenda: só é válido por confirmação de recuperação/outros gatilhos, nunca por sobrevenda isolada.')
  }
  if (rsi14 !== null && rsi14 > 70 && direction === 'PUT' && !(rsi14Prev !== null && rsi14Prev > 70 && rsi14 <= 70)) {
    reasons.push('PUT em contexto de sobrecompra: só é válido por confirmação de perda de força/outros gatilhos, nunca por sobrecompra isolada.')
  }

  const dataQuality = clamp(Math.round((candles.length >= 30 ? 95 : candles.length >= 20 ? 70 : 35) - missing.length * 15), 0, 100)
  const technicalConfidence = clamp(Math.round(45 + diff * 11 + (dataQuality - 50) * 0.15), 0, 94)

  return {
    rsi14Series,
    rsi7Series,
    result: {
      id: 'momentum',
      name: 'IA 03 — Momentum (RSI)',
      role: 'RSI 14/7, sobrecompra/sobrevenda, divergências regulares/ocultas e direção do momentum',
      status: (rsi14 === null && !(visual?.rsiVisual.rsiLineDetected)) ? 'blocked' : 'ok',
      direction,
      technicalConfidence,
      dataQuality,
      evidences,
      missing,
      justification: reasons.join(' '),
      meta: {
        rsi14, rsi7, rsi14Prev, rsi7Prev,
        bullishDivergence, bearishDivergence, hiddenBullishDivergence, hiddenBearishDivergence,
        bullishDivergenceStrength, bearishDivergenceStrength, hiddenBullishDivergenceStrength, hiddenBearishDivergenceStrength,
        divergenceNotes,
        bullPoints, bearPoints,
        rsiVisual: visual?.rsiVisual ?? null,
        // 6.2
        overboughtOversoldIsTrigger: false,
        // 6.3
        rsiSource,
        rsiCalculatedAvailable: hasCalculatedRsi,
        rsiVisualAvailable: hasVisualRsi,
        // 6.4
        stochRsiUsed: false,
        stochRsiNote: 'StochRSI não aplicado ao consenso (aguarda calibração A/B).',
        regimeLabel: regimeLabel || null,
        isChoppyRegime,
      },
    },
  }
}
