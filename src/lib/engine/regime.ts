import type { Candle, SpecialistResult, Evidence } from './types'
import { atr, atrPercent, adx, bollingerBands, ema, kaufmanEfficiencyRatio, lastValue, linearRegressionSlope, normalizedSlope, zScore } from './ta'
import { clamp, formatNum } from './utils'

export interface RegimeOptions {
  timeframe?: 'M1' | 'M5' | 'M15' | 'UNKNOWN' | string
}

export interface RegimeAnalysis {
  result: SpecialistResult
  atr14: number | null
  adx14: number | null
}

type TfKey = 'M1' | 'M5' | 'M15' | 'DEFAULT'

interface RegimeThresholds {
  adxStrong: number
  adxWeak: number
  bwHigh: number
  bwLow: number
  slopeNormStrong: number
  slopeNormWeak: number
  slopeAbsStrong: number
  slopeAbsWeak: number
  atrPctHigh: number
  atrPctLow: number
  chopErWeak: number
  chopErBorderline: number
  chopAdxBorderline: number
  zExtreme: number
}

const THRESHOLDS: Record<TfKey, RegimeThresholds> = {
  M1: {
    adxStrong: 24,
    adxWeak: 18,
    bwHigh: 3.2,
    bwLow: 0.75,
    slopeNormStrong: 0.055,
    slopeNormWeak: 0.02,
    slopeAbsStrong: 0.0011,
    slopeAbsWeak: 0.00035,
    atrPctHigh: 1.15,
    atrPctLow: 0.14,
    chopErWeak: 0.22,
    chopErBorderline: 0.28,
    chopAdxBorderline: 24,
    zExtreme: 2.2,
  },
  M5: {
    adxStrong: 25,
    adxWeak: 20,
    bwHigh: 3.8,
    bwLow: 0.9,
    slopeNormStrong: 0.05,
    slopeNormWeak: 0.018,
    slopeAbsStrong: 0.0012,
    slopeAbsWeak: 0.0004,
    atrPctHigh: 1.4,
    atrPctLow: 0.18,
    chopErWeak: 0.2,
    chopErBorderline: 0.26,
    chopAdxBorderline: 25,
    zExtreme: 2.1,
  },
  M15: {
    adxStrong: 27,
    adxWeak: 20,
    bwHigh: 4.2,
    bwLow: 1.0,
    slopeNormStrong: 0.045,
    slopeNormWeak: 0.015,
    slopeAbsStrong: 0.0013,
    slopeAbsWeak: 0.00045,
    atrPctHigh: 1.8,
    atrPctLow: 0.22,
    chopErWeak: 0.2,
    chopErBorderline: 0.25,
    chopAdxBorderline: 26,
    zExtreme: 2.0,
  },
  DEFAULT: {
    adxStrong: 25,
    adxWeak: 20,
    bwHigh: 3.5,
    bwLow: 0.8,
    slopeNormStrong: 0.05,
    slopeNormWeak: 0.02,
    slopeAbsStrong: 0.0012,
    slopeAbsWeak: 0.0004,
    atrPctHigh: 1.2,
    atrPctLow: 0.15,
    chopErWeak: 0.2,
    chopErBorderline: 0.26,
    chopAdxBorderline: 25,
    zExtreme: 2.2,
  },
}

function resolveTf(tf?: string): TfKey {
  if (tf === 'M1' || tf === 'M5' || tf === 'M15') return tf
  return 'DEFAULT'
}

function alternationCount(candles: Candle[], lookback = 6): number {
  const lastN = candles.slice(-Math.min(lookback, candles.length))
  let alternations = 0
  for (let i = 1; i < lastN.length; i++) {
    const a = lastN[i - 1].color
    const b = lastN[i].color
    if ((a === 'green' && b === 'red') || (a === 'red' && b === 'green')) alternations++
  }
  return alternations
}

function computeDirectionalEfficiency(closes: number[], period: number): number {
  if (closes.length < 2) return 0
  const n = Math.min(period, closes.length - 1)
  const start = closes.length - 1 - n
  const end = closes.length - 1
  const net = Math.abs(closes[end] - closes[start])
  let sumMoves = 0
  for (let i = start + 1; i <= end; i++) {
    sumMoves += Math.abs(closes[i] - closes[i - 1])
  }
  if (sumMoves === 0) return net === 0 ? 0 : 1
  return net / sumMoves
}

function classifyBasicRegime(params: {
  closes: number[]
  highs: number[]
  lows: number[]
  candles: Candle[]
  t: RegimeThresholds
}): {
  label: string
  avoid: boolean
  chopStrong: boolean
  highVol: boolean
  lowVol: boolean
  adx14: number | null
  atr14: number | null
  atrPct: number | null
  bw: number
  slopeNorm: number | null
  linSlope: number | null
  er: number
  alternations: number
  directionHint: 'CALL' | 'PUT' | 'WAIT'
} {
  const { closes, highs, lows, candles, t } = params
  const atrSeries = atr(highs, lows, closes, 14)
  const adxSeries = adx(highs, lows, closes, 14)
  const bbSeries = bollingerBands(closes, 20, 2)
  const ema20 = ema(closes, 20)
  const ema50 = ema(closes, 50)
  const atrPctSeries = atrPercent(atrSeries, closes)
  const atr14 = lastValue(atrSeries)
  const adx14 = lastValue(adxSeries)
  const bb = bbSeries[bbSeries.length - 1] ?? null
  const ema20Last = lastValue(ema20)
  const ema50Last = lastValue(ema50)
  const linSlope = linearRegressionSlope(closes, Math.min(20, closes.length))
  const slopeNorm = normalizedSlope(closes, Math.min(20, closes.length))
  const atrPct = lastValue(atrPctSeries)
  const erTa = kaufmanEfficiencyRatio(closes, Math.min(10, Math.max(2, closes.length - 1)))
  const er = erTa ?? computeDirectionalEfficiency(closes, Math.min(10, Math.max(2, closes.length - 1)))
  const alternations = alternationCount(candles, 6)

  const recentRanges = candles.slice(-20).map((c) => c.range)
  const avgRange = recentRanges.length ? recentRanges.reduce((a, b) => a + b, 0) / recentRanges.length : 0
  const lastRange = candles[candles.length - 1]?.range ?? 0
  const relVol = avgRange > 0 ? lastRange / avgRange : 1

  const bw = bb?.bandwidth ?? 0
  const highVol = (bb ? bw > t.bwHigh : false) || relVol > 1.8 || (atrPct !== null && atrPct > t.atrPctHigh)
  const lowVol = (bb ? bw < t.bwLow : false) || relVol < 0.45 || (atrPct !== null && atrPct < t.atrPctLow)

  const adxStrong = adx14 !== null && adx14 >= t.adxStrong
  const adxWeak = adx14 !== null && adx14 < t.adxWeak
  const adxBorderline = adx14 !== null && adx14 >= t.adxWeak && adx14 < t.chopAdxBorderline
  const emaAlignedBull = ema20Last !== null && ema50Last !== null && ema20Last > ema50Last
  const emaAlignedBear = ema20Last !== null && ema50Last !== null && ema20Last < ema50Last
  const slopeStrong = (linSlope !== null && Math.abs(linSlope) > t.slopeAbsStrong) || (slopeNorm !== null && Math.abs(slopeNorm) > t.slopeNormStrong)
  const slopeWeak = (linSlope !== null && Math.abs(linSlope) < t.slopeAbsWeak) && (slopeNorm === null || Math.abs(slopeNorm) < t.slopeNormWeak)

  // 10.3: eficiência direcional reforçada (chop alto reduz score mesmo com ADX borderline)
  const chopStrong = (er < t.chopErWeak && (adxWeak || adxBorderline))
    || (alternations >= 4 && (adxWeak || adxBorderline))
    || (er < t.chopErBorderline && adxWeak)
    || (adxBorderline && er < t.chopErBorderline && alternations >= 3)

  let label = 'Transição / indefinido'
  let avoid = false

  if (highVol && !adxStrong) {
    label = 'Mercado altamente volátil / instável'
    avoid = true
  } else if (chopStrong) {
    label = 'Mercado lateral/chop (alto ruído)'
    avoid = true
  } else if (lowVol && adxWeak) {
    label = 'Mercado com baixa volatilidade / consolidação'
    avoid = true
  } else if (adxStrong && (emaAlignedBull || emaAlignedBear) && slopeStrong) {
    label = emaAlignedBull ? 'Tendência forte de alta' : 'Tendência forte de baixa'
  } else if ((emaAlignedBull || emaAlignedBear) && !adxWeak) {
    label = emaAlignedBull ? 'Tendência fraca/moderada de alta' : 'Tendência fraca/moderada de baixa'
  } else if (adxWeak && slopeWeak) {
    label = 'Mercado lateral'
    avoid = true
  } else {
    label = 'Região de transição'
    avoid = true
  }

  let directionHint: 'CALL' | 'PUT' | 'WAIT' = 'WAIT'
  if (!avoid && !chopStrong) {
    if (emaAlignedBull && (linSlope ?? 0) > 0) directionHint = 'CALL'
    else if (emaAlignedBear && (linSlope ?? 0) < 0) directionHint = 'PUT'
  }

  return { label, avoid, chopStrong, highVol, lowVol, adx14, atr14, atrPct, bw, slopeNorm, linSlope, er, alternations, directionHint }
}

export function analyzeRegime(candles: Candle[], options?: RegimeOptions): RegimeAnalysis {
  const evidences: Evidence[] = []
  const missing: string[] = []
  const reasons: string[] = []

  const tf = resolveTf(options?.timeframe)
  const t = THRESHOLDS[tf]

  const closes = candles.map((c) => c.close)
  const highs = candles.map((c) => c.high)
  const lows = candles.map((c) => c.low)

  const current = classifyBasicRegime({ closes, highs, lows, candles, t })
  const {
    label: regimeLabel,
    avoid,
    chopStrong,
    highVol,
    lowVol,
    adx14,
    atr14,
    atrPct,
    bw,
    slopeNorm,
    linSlope,
    er,
    alternations,
    directionHint,
  } = current

  const z20 = lastValue(zScore(closes, 20))
  const extremeZ = z20 !== null && Math.abs(z20) >= t.zExtreme

  if (atr14 === null) missing.push('ATR 14 indisponível.')
  if (adx14 === null) missing.push('ADX 14 indisponível (pode exigir mais candles).')
  if (bw === 0) missing.push('Bandwidth de Bollinger indisponível ou zero.')

  if (atr14 !== null) evidences.push({ label: 'ATR 14', value: formatNum(atr14, 5) })
  if (atrPct !== null) evidences.push({ label: 'ATR% (normalizado)', value: `${formatNum(atrPct, 4)}%` })
  if (adx14 !== null) evidences.push({ label: 'ADX 14', value: formatNum(adx14, 2) })
  evidences.push({ label: 'BB Bandwidth', value: formatNum(bw, 4) })
  if (slopeNorm !== null) evidences.push({ label: 'Slope normalizado (20)', value: `${formatNum(slopeNorm, 5)}%/bar` })
  if (z20 !== null) evidences.push({ label: 'Z-score preço (20)', value: formatNum(z20, 3) })
  evidences.push({ label: 'Eficiência direcional (ER)', value: `${formatNum(er * 100, 1)}%` })
  evidences.push({ label: 'Alternâncias (6)', value: String(alternations) })
  evidences.push({ label: 'Timeframe (regime)', value: options?.timeframe ?? 'UNKNOWN' })

  // 10.4: Microtendência em macro lateral
  let microTrendInMacroRange = false
  let microTrendDirection: 'CALL' | 'PUT' | 'WAIT' = 'WAIT'
  let macroRegimeLabel = regimeLabel
  if (candles.length >= 28) {
    const microSlice = candles.slice(-12)
    const macroSlice = candles.slice(-Math.min(40, candles.length))
    const micro = classifyBasicRegime({
      closes: microSlice.map((c) => c.close),
      highs: microSlice.map((c) => c.high),
      lows: microSlice.map((c) => c.low),
      candles: microSlice,
      t,
    })
    const macro = classifyBasicRegime({
      closes: macroSlice.map((c) => c.close),
      highs: macroSlice.map((c) => c.high),
      lows: macroSlice.map((c) => c.low),
      candles: macroSlice,
      t,
    })
    macroRegimeLabel = macro.label
    const macroLateral = /lateral|chop|consolida/i.test(macro.label) || (macro.avoid && !/tendência forte/i.test(macro.label))
    const microTrending = /tendência/i.test(micro.label) && !/transição/i.test(micro.label)
    microTrendInMacroRange = macroLateral && microTrending
    microTrendDirection = micro.directionHint
    if (microTrendInMacroRange) {
      reasons.push(`Microtendência em macro lateral detectada: macro="${macro.label}" | micro="${micro.label}". Scalping apenas com cautela.`)
      evidences.push({ label: 'Micro vs Macro', value: `Micro ${micro.label} dentro de macro ${macro.label}` })
    }
  }

  // 10.5: Histórico/transição de regime
  let regimeTransition = 'STABLE'
  let previousRegimeLabel = regimeLabel
  if (candles.length >= 30) {
    const prevSlice = candles.slice(0, -8)
    if (prevSlice.length >= 20) {
      const prev = classifyBasicRegime({
        closes: prevSlice.map((c) => c.close),
        highs: prevSlice.map((c) => c.high),
        lows: prevSlice.map((c) => c.low),
        candles: prevSlice,
        t,
      })
      previousRegimeLabel = prev.label
      if (prev.label !== regimeLabel) {
        regimeTransition = `${prev.label} -> ${regimeLabel}`
        reasons.push(`Transição de regime detectada: ${regimeTransition}.`)
      } else {
        regimeTransition = 'STABLE'
      }
    }
  }
  evidences.push({ label: 'Regime anterior', value: previousRegimeLabel })
  evidences.push({ label: 'Transição de regime', value: regimeTransition })

  let regimeLabelFinal = regimeLabel
  let avoidFinal = avoid
  let avoidReason = ''

  if (highVol && !/tendência forte/i.test(regimeLabel)) {
    avoidReason = 'Volatilidade alta sem tendência clara (risco de ruído).'
  } else if (chopStrong) {
    avoidReason = 'Chop/lateral forte: baixa eficiência direcional e/ou alternância alta (evitar entradas agressivas).'
  } else if (lowVol && (adx14 === null || adx14 < t.adxWeak)) {
    avoidReason = 'Baixa volatilidade e baixa força direcional (consolidação).'
  } else if (adx14 !== null && adx14 < t.adxWeak && (slopeNorm === null || Math.abs(slopeNorm) < t.slopeNormWeak)) {
    avoidReason = 'Mercado lateral sem direção definida.'
  } else if (avoid) {
    avoidReason = 'Condição de transição: sinais tendem a ter baixa confiabilidade.'
  }

  // 10.1: se microtendência em macro lateral, manter bloqueio de agressividade (não liberar como tendência forte)
  if (microTrendInMacroRange) {
    avoidFinal = true
    avoidReason = avoidReason || 'Microtendência em macro lateral: operar só com confluência excepcional e confirmação.'
    // mantém label atual, mas adiciona aviso
  }

  // 10.3: mesmo com ADX borderline, ER baixa penaliza
  const erChopPressure = er < t.chopErBorderline && (adx14 !== null && adx14 < t.chopAdxBorderline)
  if (erChopPressure && !/tendência forte/i.test(regimeLabelFinal)) {
    avoidFinal = true
    if (!avoidReason) avoidReason = 'Eficiência direcional baixa com ADX borderline: contexto de chop/ruído.'
    if (!/chop|lateral/i.test(regimeLabelFinal)) {
      regimeLabelFinal = 'Mercado lateral/chop (baixo ER)'
    }
  }

  reasons.push(`Regime identificado: ${regimeLabelFinal}.`)
  if (highVol) reasons.push('Volatilidade relativa elevada.')
  if (lowVol) reasons.push('Volatilidade relativa comprimida.')
  if (adx14 !== null) reasons.push(adx14 >= t.adxStrong ? 'ADX indica força direcional.' : adx14 < t.adxWeak ? 'ADX baixo indica falta de força direcional.' : 'ADX em zona intermediária.')
  if (linSlope !== null) reasons.push(`Inclinação linear (20 candles): ${formatNum(linSlope, 6)}.`)
  if (slopeNorm !== null) reasons.push(`Slope normalizado (20): ${formatNum(slopeNorm, 5)}%/bar.`)
  if (atrPct !== null) reasons.push(`ATR%: ${formatNum(atrPct, 4)}%.`)
  if (z20 !== null) reasons.push(`Z-score preço (20): ${formatNum(z20, 3)}.`)
  if (er < t.chopErBorderline) reasons.push(`Eficiência direcional baixa (${formatNum(er * 100, 1)}%).`)
  if (alternations >= 3) reasons.push(`Alternância alta nos últimos candles (${alternations}).`)
  if (extremeZ) reasons.push(`Z-score extremo (${formatNum(z20 as number, 2)}) indica possível estiramento/mean reversion.`)
  if (avoidFinal) reasons.push(`Condição de cautela: ${avoidReason}`)

  evidences.push({ label: 'Regime', value: regimeLabelFinal })
  evidences.push({ label: 'Evitar operação', value: avoidFinal ? 'Sim' : 'Não' })
  if (avoidFinal) evidences.push({ label: 'Motivo de cautela', value: avoidReason })

  // Directional hint (weak) - regime is more of a filter than a signal
  let direction: SpecialistResult['direction'] = 'WAIT'
  if (!avoidFinal && !chopStrong) {
    direction = directionHint
  }

  const dataQuality = clamp(Math.round((candles.length >= 40 ? 95 : candles.length >= 25 ? 70 : 40) - missing.length * 10), 0, 100)
  // 10.1/10.3: confiança menor em chop/ER baixa
  const chopPenalty = chopStrong ? 18 : er < t.chopErBorderline ? 10 : 0
  const technicalConfidence = clamp(Math.round((avoidFinal ? 34 : 56) + (adx14 ? Math.min(adx14, 40) : 0) * 0.55 - (extremeZ ? 5 : 0) - chopPenalty), 0, 90)

  const avoidNoTrade = avoidFinal && (chopStrong || (/lateral|chop|consolidação|baixa volatilidade/i.test(regimeLabelFinal)))

  return {
    atr14,
    adx14,
    result: {
      id: 'regime',
      name: 'IA 07 - Regime de Mercado',
      role: 'Classificação de tendência/volatilidade e filtro de condições ruins',
      status: candles.length < 20 ? 'blocked' : 'ok',
      direction,
      technicalConfidence,
      dataQuality,
      evidences,
      missing,
      justification: reasons.join(' '),
      meta: {
        regimeLabel: regimeLabelFinal,
        previousRegimeLabel,
        regimeTransition,
        avoid: avoidFinal,
        avoidReason,
        avoidNoTrade,
        tradePermission: avoidFinal ? (microTrendInMacroRange ? 'CAUTELA_EXTREMA' : 'BLOQUEAR_AGRESSIVO') : 'PERMITIR_COM_CONFIRMACAO',
        highVol,
        lowVol,
        adx14,
        atr14,
        atrPct,
        bw,
        linSlope,
        slopeNorm,
        priceZScore: z20,
        efficiency: er,
        directionalEfficiency: er,
        alternations,
        chopStrong: chopStrong || erChopPressure,
        extremeZ,
        timeframe: options?.timeframe ?? 'UNKNOWN',
        thresholds: t,
        microTrendInMacroRange,
        microTrendDirection,
        macroRegimeLabel,
      },
    },
  }
}
