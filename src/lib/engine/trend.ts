import type { Candle, SpecialistResult, Timeframe, VisualIndicatorRecognition } from './types'
import { ema, lastValue, prevValue, slope, linearRegressionSlope } from './ta'
import { clamp, formatNum } from './utils'

export interface TrendAnalysis {
  result: SpecialistResult
  closes: number[]
  ema9Series: Array<number | null>
  ema20Series: Array<number | null>
  ema50Series: Array<number | null>
  ema100Series: Array<number | null>
  ema200Series: Array<number | null>
}

export interface TrendOptions {
  timeframe?: Timeframe
  regimeLabel?: string
  regimeAvoid?: boolean
  regimeChopStrong?: boolean
  adx14?: number | null
  atrPct?: number | null
}

interface TfThresholds {
  minCrossDisplacementPct: number
  slope9Strong: number
  slope20Strong: number
  slope50Strong: number
  slope100Strong: number
  slope200Strong: number
  slopeFlat20: number
  linShort: number
  linLong: number
  extEma20Pct: number
}

function getTfThresholds(tf?: Timeframe): TfThresholds {
  // 5.4: M1 tolera mais ruído; M5 exige deslocamento maior.
  if (tf === 'M5') {
    return {
      minCrossDisplacementPct: 0.06,
      slope9Strong: 0.0010,
      slope20Strong: 0.0008,
      slope50Strong: 0.00045,
      slope100Strong: 0.00030,
      slope200Strong: 0.00022,
      slopeFlat20: 0.00025,
      linShort: 0.0010,
      linLong: 0.0007,
      extEma20Pct: 1.0,
    }
  }
  if (tf === 'M1') {
    return {
      minCrossDisplacementPct: 0.03,
      slope9Strong: 0.0005,
      slope20Strong: 0.00035,
      slope50Strong: 0.0002,
      slope100Strong: 0.00012,
      slope200Strong: 0.00010,
      slopeFlat20: 0.00015,
      linShort: 0.0006,
      linLong: 0.00035,
      extEma20Pct: 1.4,
    }
  }
  // UNKNOWN: balanced defaults (legacy behavior close to original)
  return {
    minCrossDisplacementPct: 0.04,
    slope9Strong: 0.0007,
    slope20Strong: 0.0005,
    slope50Strong: 0.0003,
    slope100Strong: 0.0002,
    slope200Strong: 0.00015,
    slopeFlat20: 0.00015,
    linShort: 0.0008,
    linLong: 0.0005,
    extEma20Pct: 1.2,
  }
}

function pctDistance(a: number, b: number): number {
  if (!Number.isFinite(a) || !Number.isFinite(b) || b === 0) return 0
  return ((a - b) / Math.abs(b)) * 100
}

function barsSinceEmaCross(fast: Array<number | null>, slow: Array<number | null>): number | null {
  // Counts how many bars ago the last fast/slow cross occurred.
  let lastDiff: number | null = null
  let bars = 0
  let seen = 0
  for (let i = fast.length - 1; i >= 0; i--) {
    const f = fast[i]
    const s = slow[i]
    if (f === null || s === null) continue
    const diff = f - s
    if (lastDiff === null) {
      lastDiff = diff
      seen++
      continue
    }
    bars++
    seen++
    if ((lastDiff > 0 && diff <= 0) || (lastDiff < 0 && diff >= 0) || (lastDiff === 0 && diff !== 0)) {
      return bars
    }
    lastDiff = diff
  }
  return seen > 0 ? null : null
}

function barsSinceAlignmentStart(
  ema20Series: Array<number | null>,
  ema50Series: Array<number | null>,
  ema100Series: Array<number | null>,
  ema200Series: Array<number | null>,
  direction: 'bull' | 'bear',
): number | null {
  let bars = 0
  let any = false
  for (let i = ema20Series.length - 1; i >= 0; i--) {
    const e20 = ema20Series[i]
    const e50 = ema50Series[i]
    const e100 = ema100Series[i]
    const e200 = ema200Series[i]
    if (e20 === null || e50 === null || e100 === null || e200 === null) continue
    const aligned = direction === 'bull'
      ? (e20 > e50 && e50 > e100 && e100 > e200)
      : (e20 < e50 && e50 < e100 && e100 < e200)
    if (!aligned) break
    any = true
    bars++
  }
  return any ? bars : null
}

export function analyzeTrend(candles: Candle[], visual?: VisualIndicatorRecognition | null, options?: TrendOptions): TrendAnalysis {
  const closes = candles.map((c) => c.close)
  const ema9Series = ema(closes, 9)
  const ema20Series = ema(closes, 20)
  const ema50Series = ema(closes, 50)
  const ema100Series = ema(closes, 100)
  const ema200Series = ema(closes, 200)

  const ema9 = lastValue(ema9Series)
  const ema20 = lastValue(ema20Series)
  const ema50 = lastValue(ema50Series)
  const ema100 = lastValue(ema100Series)
  const ema200 = lastValue(ema200Series)
  const ema20Prev = prevValue(ema20Series, 1)
  const ema50Prev = prevValue(ema50Series, 1)
  const ema100Prev = prevValue(ema100Series, 1)
  const ema200Prev = prevValue(ema200Series, 1)
  const slope9 = slope(ema9Series, 3)
  const slope20 = slope(ema20Series, 4)
  const slope50 = slope(ema50Series, 4)
  const slope100 = slope(ema100Series, 5)
  const slope200 = slope(ema200Series, 6)
  const price = closes[closes.length - 1] ?? null
  const pricePrev = closes[closes.length - 2] ?? null
  const linSlope = linearRegressionSlope(closes, Math.min(20, closes.length))
  const linSlopeLong = linearRegressionSlope(closes, Math.min(60, closes.length))
  const linSlopeMicro = linearRegressionSlope(closes, Math.min(8, closes.length))

  const tf = options?.timeframe
  const th = getTfThresholds(tf)
  const regimeLabel = String(options?.regimeLabel ?? '')
  const regimeAvoid = !!options?.regimeAvoid
  const regimeChopStrong = !!options?.regimeChopStrong
  const isChoppyRegime = regimeChopStrong || regimeAvoid || /lateral|chop|consolida|range/i.test(regimeLabel)

  const evidences: SpecialistResult['evidences'] = []
  const missing: string[] = []
  const reasons: string[] = []

  if (price === null) missing.push('Preço de fechamento indisponível.')
  if (ema20 === null) missing.push('EMA 20 indisponível (poucos candles).')
  if (ema50 === null) missing.push('EMA 50 indisponível (poucos candles).')
  if (ema100 === null) missing.push('EMA 100 indisponível (poucos candles) — contexto de tendência mais longa limitado.')
  if (ema200 === null) missing.push('EMA 200 indisponível (poucos candles) — viés estrutural de longo prazo limitado.')

  if (ema9 !== null) evidences.push({ label: 'EMA 9', value: formatNum(ema9, 4), detail: slope9 !== null ? `Inclinação: ${formatNum(slope9, 6)}` : undefined })
  if (ema20 !== null) evidences.push({ label: 'EMA 20', value: formatNum(ema20, 4), detail: slope20 !== null ? `Inclinação: ${formatNum(slope20, 6)}` : undefined })
  if (ema50 !== null) evidences.push({ label: 'EMA 50', value: formatNum(ema50, 4), detail: slope50 !== null ? `Inclinação: ${formatNum(slope50, 6)}` : undefined })
  if (ema100 !== null) evidences.push({ label: 'EMA 100', value: formatNum(ema100, 4), detail: slope100 !== null ? `Inclinação: ${formatNum(slope100, 6)}` : undefined })
  if (ema200 !== null) evidences.push({ label: 'EMA 200', value: formatNum(ema200, 4), detail: slope200 !== null ? `Inclinação: ${formatNum(slope200, 6)}` : undefined })
  if (price !== null) evidences.push({ label: 'Preço (close normalizado)', value: formatNum(price, 4) })

  // 5.2: separar macro e micro
  let macroBull = 0
  let macroBear = 0
  let microBull = 0
  let microBear = 0

  // --- MICRO (EMA9/20 + últimas 5-10 velas) ---
  if (price !== null && ema20 !== null) {
    if (price > ema20) { microBull += 1; reasons.push('Preço acima da EMA 20.') }
    else if (price < ema20) { microBear += 1; reasons.push('Preço abaixo da EMA 20.') }
  }
  if (ema9 !== null && ema20 !== null) {
    if (ema9 > ema20) { microBull += 0.6; reasons.push('EMA 9 acima da EMA 20 (impulso comprador de curto prazo).') }
    else if (ema9 < ema20) { microBear += 0.6; reasons.push('EMA 9 abaixo da EMA 20 (impulso vendedor de curto prazo).') }
  }
  if (price !== null && ema9 !== null) {
    if (price > ema9) { microBull += 0.3; reasons.push('Preço acima da EMA 9 (suporte dinâmico curto).') }
    else if (price < ema9) { microBear += 0.3; reasons.push('Preço abaixo da EMA 9 (pressão vendedora curta).') }
  }
  if (slope9 !== null) {
    if (slope9 > th.slope9Strong) { microBull += 0.4; reasons.push('Inclinação da EMA 9 positiva (aceleração curta).') }
    else if (slope9 < -th.slope9Strong) { microBear += 0.4; reasons.push('Inclinação da EMA 9 negativa (aceleração curta para baixo).') }
  }
  if (slope20 !== null) {
    if (slope20 > th.slope20Strong) { microBull += 1; reasons.push('Inclinação da EMA 20 positiva.') }
    else if (slope20 < -th.slope20Strong) { microBear += 1; reasons.push('Inclinação da EMA 20 negativa.') }
    else reasons.push('EMA 20 sem inclinação relevante (lateralização curta).')
  }
  if (linSlope !== null) {
    if (linSlope > th.linShort) { microBull += 0.5; reasons.push('Regressão linear dos fechamentos (curta) aponta para cima.') }
    else if (linSlope < -th.linShort) { microBear += 0.5; reasons.push('Regressão linear dos fechamentos (curta) aponta para baixo.') }
  }
  if (linSlopeMicro !== null) {
    if (linSlopeMicro > th.linShort) { microBull += 0.25; reasons.push('Micro-regressão (últimas 5-10 velas) confirma impulso de alta.') }
    else if (linSlopeMicro < -th.linShort) { microBear += 0.25; reasons.push('Micro-regressão (últimas 5-10 velas) confirma impulso de baixa.') }
  }

  // --- MACRO (EMA50/100/200 + slope) ---
  if (price !== null && ema50 !== null) {
    if (price > ema50) { macroBull += 1; reasons.push('Preço acima da EMA 50.') }
    else if (price < ema50) { macroBear += 1; reasons.push('Preço abaixo da EMA 50.') }
  }
  if (price !== null && ema100 !== null) {
    if (price > ema100) { macroBull += 0.6; reasons.push('Preço acima da EMA 100 (viés de médio prazo comprador).') }
    else if (price < ema100) { macroBear += 0.6; reasons.push('Preço abaixo da EMA 100 (viés de médio prazo vendedor).') }
  }
  if (price !== null && ema200 !== null) {
    if (price > ema200) { macroBull += 0.8; reasons.push('Preço acima da EMA 200 (viés estrutural comprador).') }
    else if (price < ema200) { macroBear += 0.8; reasons.push('Preço abaixo da EMA 200 (viés estrutural vendedor).') }
  }
  if (slope50 !== null) {
    if (slope50 > th.slope50Strong) { macroBull += 0.5; reasons.push('Inclinação da EMA 50 positiva.') }
    else if (slope50 < -th.slope50Strong) { macroBear += 0.5; reasons.push('Inclinação da EMA 50 negativa.') }
  }
  if (slope100 !== null) {
    if (slope100 > th.slope100Strong) { macroBull += 0.3; reasons.push('Inclinação da EMA 100 positiva.') }
    else if (slope100 < -th.slope100Strong) { macroBear += 0.3; reasons.push('Inclinação da EMA 100 negativa.') }
  }
  if (slope200 !== null) {
    if (slope200 > th.slope200Strong) { macroBull += 0.25; reasons.push('Inclinação da EMA 200 positiva.') }
    else if (slope200 < -th.slope200Strong) { macroBear += 0.25; reasons.push('Inclinação da EMA 200 negativa.') }
  }
  if (linSlopeLong !== null) {
    if (linSlopeLong > th.linLong) { macroBull += 0.25; reasons.push('Regressão linear mais longa confirma viés de alta.') }
    else if (linSlopeLong < -th.linLong) { macroBear += 0.25; reasons.push('Regressão linear mais longa confirma viés de baixa.') }
  }

  // --- Crosses / structure (mixed) + 5.3 minimum displacement ---
  let cross20_50DisplacementPct: number | null = null
  let cross20_50Weak = false
  let cross50_100DisplacementPct: number | null = null
  let cross50_100Weak = false
  let cross100_200DisplacementPct: number | null = null
  let cross100_200Weak = false

  if (ema20 !== null && ema50 !== null) {
    if (ema20 > ema50) { microBull += 0.75; macroBull += 0.75; reasons.push('EMA 20 acima da EMA 50 (estrutura de alta).') }
    else if (ema20 < ema50) { microBear += 0.75; macroBear += 0.75; reasons.push('EMA 20 abaixo da EMA 50 (estrutura de baixa).') }

    if (ema20Prev !== null && ema50Prev !== null) {
      const prevDiff = ema20Prev - ema50Prev
      const currDiff = ema20 - ema50
      const ref = Math.max(Math.abs((ema20 + ema50) / 2), 0.0001)
      cross20_50DisplacementPct = Math.abs(currDiff / ref) * 100
      const crossUp = prevDiff <= 0 && currDiff > 0
      const crossDown = prevDiff >= 0 && currDiff < 0
      if (crossUp || crossDown) {
        const weak = cross20_50DisplacementPct < th.minCrossDisplacementPct
        cross20_50Weak = weak
        const bonus = weak ? 0.25 : 1.0
        if (crossUp) { microBull += bonus; macroBull += bonus * 0.4; reasons.push(weak ? `Cruzamento de alta EMA 20/50 detectado, mas deslocamento fraco (${formatNum(cross20_50DisplacementPct, 4)}%) — risco de whipsaw.` : 'Cruzamento recente de alta (EMA 20 cruzou acima da EMA 50) com deslocamento válido.') }
        if (crossDown) { microBear += bonus; macroBear += bonus * 0.4; reasons.push(weak ? `Cruzamento de baixa EMA 20/50 detectado, mas deslocamento fraco (${formatNum(cross20_50DisplacementPct, 4)}%) — risco de whipsaw.` : 'Cruzamento recente de baixa (EMA 20 cruzou abaixo da EMA 50) com deslocamento válido.') }
      }
      if (Math.abs(currDiff) < Math.abs(prevDiff)) reasons.push('EMAs 20/50 se aproximando (possível perda de força / transição).')
      else if (Math.abs(currDiff) > Math.abs(prevDiff)) reasons.push('EMAs 20/50 se afastando (tendência ganhando força).')
    }
  }

  if (ema50 !== null && ema100 !== null) {
    if (ema50 > ema100) { macroBull += 0.8; reasons.push('EMA 50 acima da EMA 100.') }
    else if (ema50 < ema100) { macroBear += 0.8; reasons.push('EMA 50 abaixo da EMA 100.') }
    if (ema50Prev !== null && ema100Prev !== null) {
      const prevDiff = ema50Prev - ema100Prev
      const currDiff = ema50 - ema100
      const ref = Math.max(Math.abs((ema50 + ema100) / 2), 0.0001)
      cross50_100DisplacementPct = Math.abs(currDiff / ref) * 100
      const crossUp = prevDiff <= 0 && currDiff > 0
      const crossDown = prevDiff >= 0 && currDiff < 0
      if (crossUp || crossDown) {
        const weak = cross50_100DisplacementPct < th.minCrossDisplacementPct
        cross50_100Weak = weak
        const bonus = weak ? 0.15 : 0.6
        if (crossUp) { macroBull += bonus; reasons.push(weak ? `Cruzamento bullish EMA 50/100 com deslocamento fraco (${formatNum(cross50_100DisplacementPct, 4)}%).` : 'Cruzamento bullish EMA 50 x EMA 100.') }
        if (crossDown) { macroBear += bonus; reasons.push(weak ? `Cruzamento bearish EMA 50/100 com deslocamento fraco (${formatNum(cross50_100DisplacementPct, 4)}%).` : 'Cruzamento bearish EMA 50 x EMA 100.') }
      }
    }
  }

  if (ema100 !== null && ema200 !== null) {
    if (ema100 > ema200) { macroBull += 0.6; reasons.push('EMA 100 acima da EMA 200 (viés macro comprador).') }
    else if (ema100 < ema200) { macroBear += 0.6; reasons.push('EMA 100 abaixo da EMA 200 (viés macro vendedor).') }
    if (ema100Prev !== null && ema200Prev !== null) {
      const prevDiff = ema100Prev - ema200Prev
      const currDiff = ema100 - ema200
      const ref = Math.max(Math.abs((ema100 + ema200) / 2), 0.0001)
      cross100_200DisplacementPct = Math.abs(currDiff / ref) * 100
      const crossUp = prevDiff <= 0 && currDiff > 0
      const crossDown = prevDiff >= 0 && currDiff < 0
      if (crossUp || crossDown) {
        const weak = cross100_200DisplacementPct < th.minCrossDisplacementPct
        cross100_200Weak = weak
        const bonus = weak ? 0.1 : 0.4
        if (crossUp) { macroBull += bonus; reasons.push(weak ? `Cruzamento macro bullish EMA 100/200 com deslocamento fraco (${formatNum(cross100_200DisplacementPct, 4)}%).` : 'Cruzamento macro bullish EMA 100 x EMA 200.') }
        if (crossDown) { macroBear += bonus; reasons.push(weak ? `Cruzamento macro bearish EMA 100/200 com deslocamento fraco (${formatNum(cross100_200DisplacementPct, 4)}%).` : 'Cruzamento macro bearish EMA 100 x EMA 200.') }
      }
    }
  }

  // Distance / extension
  const distEma20Pct = (price !== null && ema20 !== null) ? pctDistance(price, ema20) : null
  if (distEma20Pct !== null) {
    evidences.push({ label: 'Distância preço x EMA 20', value: `${formatNum(distEma20Pct, 3)}%` })
    if (distEma20Pct > th.extEma20Pct) reasons.push('Preço esticado acima da EMA 20 (risco de correção/pullback).')
    if (distEma20Pct < -th.extEma20Pct) reasons.push('Preço esticado abaixo da EMA 20 (risco de correção/pullback).')
  }

  // Pullback/correction hint
  if (price !== null && pricePrev !== null && ema20 !== null && ema50 !== null) {
    if (ema20 > ema50 && price < ema20 && price > ema50) reasons.push('Possível pullback de alta (preço entre EMA 20 e EMA 50 em tendência de alta).')
    if (ema20 < ema50 && price > ema20 && price < ema50) reasons.push('Possível pullback de baixa (preço entre EMA 20 e EMA 50 em tendência de baixa).')
  }

  // Alignment of 4 main EMAs (20/50/100/200)
  const emaStackBull = ema20 !== null && ema50 !== null && ema100 !== null && ema200 !== null && ema20 > ema50 && ema50 > ema100 && ema100 > ema200
  const emaStackBear = ema20 !== null && ema50 !== null && ema100 !== null && ema200 !== null && ema20 < ema50 && ema50 < ema100 && ema100 < ema200
  if (emaStackBull) { macroBull += 0.8; microBull += 0.4; reasons.push('Alinhamento perfeito de alta (EMA20 > EMA50 > EMA100 > EMA200).') }
  if (emaStackBear) { macroBear += 0.8; microBear += 0.4; reasons.push('Alinhamento perfeito de baixa (EMA20 < EMA50 < EMA100 < EMA200).') }
  evidences.push({ label: 'Alinhamento EMAs 20/50/100/200', value: emaStackBull ? 'Alta perfeita' : emaStackBear ? 'Baixa perfeita' : 'Misto/parcial' })

  // Acceleration / exhaustion heuristics
  let acceleration: 'up' | 'down' | 'neutral' = 'neutral'
  if (slope20 !== null && slope9 !== null) {
    if (slope20 > 0 && slope9 > slope20) { acceleration = 'up'; reasons.push('Aceleração de alta (EMA 9 mais inclinada que EMA 20).') }
    else if (slope20 < 0 && slope9 < slope20) { acceleration = 'down'; reasons.push('Aceleração de baixa (EMA 9 mais inclinada para baixo que EMA 20).') }
  }
  let exhaustionRisk = false
  if (price !== null && ema20 !== null && ema50 !== null && distEma20Pct !== null) {
    if (emaStackBull && distEma20Pct > th.extEma20Pct + 0.3 && slope20 !== null && slope20 <= 0) { exhaustionRisk = true; reasons.push('Risco de exaustão/correção de alta: preço esticado e EMA20 perdendo inclinação.') }
    if (emaStackBear && distEma20Pct < -(th.extEma20Pct + 0.3) && slope20 !== null && slope20 >= 0) { exhaustionRisk = true; reasons.push('Risco de exaustão/correção de baixa: preço esticado e EMA20 perdendo inclinação.') }
  }

  // 5.5: idade da tendência
  const barsSinceCross20_50 = barsSinceEmaCross(ema20Series, ema50Series)
  const alignmentBars = emaStackBull
    ? barsSinceAlignmentStart(ema20Series, ema50Series, ema100Series, ema200Series, 'bull')
    : emaStackBear
      ? barsSinceAlignmentStart(ema20Series, ema50Series, ema100Series, ema200Series, 'bear')
      : null
  const trendAgeBars = barsSinceCross20_50 ?? alignmentBars ?? null
  let trendAgeLabel: 'jovem' | 'madura' | 'exausta' | 'indefinida' = 'indefinida'
  if (exhaustionRisk) {
    trendAgeLabel = 'exausta'
  } else if (trendAgeBars === null) {
    trendAgeLabel = 'indefinida'
  } else if (trendAgeBars <= 6) {
    trendAgeLabel = 'jovem'
  } else if (trendAgeBars <= 20) {
    trendAgeLabel = 'madura'
  } else {
    const decelerating = (emaStackBull && slope20 !== null && slope20 < th.slope20Strong * 0.3) || (emaStackBear && slope20 !== null && slope20 > -th.slope20Strong * 0.3)
    trendAgeLabel = decelerating ? 'exausta' : 'madura'
  }
  evidences.push({ label: 'Idade da tendência (barras desde cruzamento 20/50)', value: trendAgeBars === null ? 'N/D' : `${trendAgeBars} barra(s)` })
  evidences.push({ label: 'Maturidade da tendência', value: trendAgeLabel === 'jovem' ? 'Jovem' : trendAgeLabel === 'madura' ? 'Madura' : trendAgeLabel === 'exausta' ? 'Exausta' : 'Indefinida' })
  reasons.push(`Idade da tendência: ${trendAgeLabel}${trendAgeBars !== null ? ` (${trendAgeBars} barras desde último cruzamento 20/50)` : ''}.`)

  // Visual EMA recognition (complementary evidence from color/geometry, same indicator family).
  if (visual) {
    const ema20Line = visual.indicators.find((i) => i.indicator === 'EMA20')
    const ema50Line = visual.indicators.find((i) => i.indicator === 'EMA50')
    const ema100Line = visual.indicators.find((i) => i.indicator === 'EMA100')
    const ema200Line = visual.indicators.find((i) => i.indicator === 'EMA200')
    const visualEmas = [ema20Line, ema50Line, ema100Line, ema200Line].filter((l) => l && l.status !== 'NAO_IDENTIFICADO')
    if (visualEmas.length > 0) {
      evidences.push({ label: 'EMAs reconhecidas visualmente', value: visualEmas.map((l) => `${l!.name} (${l!.status})`).join(', ') })
      reasons.push(`Reconhecimento visual de EMAs: ${visualEmas.map((l) => l!.name).join(', ')}.`)
    } else {
      missing.push('Nenhuma EMA identificada visualmente por cor/posição (análise usa EMAs calculadas pelos candles extraídos).')
    }

    const va = visual.emaAlignment
    if (va.ema20AboveEma50 !== null) {
      if (va.ema20AboveEma50) { microBull += 0.3; macroBull += 0.3; reasons.push('Visual: EMA 20 acima da EMA 50.') }
      else { microBear += 0.3; macroBear += 0.3; reasons.push('Visual: EMA 20 abaixo da EMA 50.') }
      evidences.push({ label: 'Visual EMA20 vs EMA50', value: va.ema20AboveEma50 ? 'EMA 20 acima' : 'EMA 20 abaixo' })
    }
    if (va.ema50AboveEma100 !== null) {
      if (va.ema50AboveEma100) { macroBull += 0.3; reasons.push('Visual: EMA 50 acima da EMA 100.') }
      else { macroBear += 0.3; reasons.push('Visual: EMA 50 abaixo da EMA 100.') }
      evidences.push({ label: 'Visual EMA50 vs EMA100', value: va.ema50AboveEma100 ? 'EMA 50 acima' : 'EMA 50 abaixo' })
    }
    if (va.priceAboveEma20 !== null) {
      if (va.priceAboveEma20) { microBull += 0.4; reasons.push('Visual: preço acima da EMA 20.') }
      else { microBear += 0.4; reasons.push('Visual: preço abaixo da EMA 20.') }
    }
    if (va.priceAboveEma50 !== null) {
      if (va.priceAboveEma50) { macroBull += 0.3; reasons.push('Visual: preço acima da EMA 50.') }
      else { macroBear += 0.3; reasons.push('Visual: preço abaixo da EMA 50.') }
    }
    if (va.ema20Slope === 'up') { microBull += 0.3; reasons.push('Visual: inclinação da EMA 20 para cima.') }
    if (va.ema20Slope === 'down') { microBear += 0.3; reasons.push('Visual: inclinação da EMA 20 para baixo.') }
    if (va.ema50Slope === 'up') { macroBull += 0.2; reasons.push('Visual: inclinação da EMA 50 para cima.') }
    if (va.ema50Slope === 'down') { macroBear += 0.2; reasons.push('Visual: inclinação da EMA 50 para baixo.') }
    if (va.cross20_50 === 'bullish') { microBull += 0.4; macroBull += 0.2; reasons.push('Visual: cruzamento bullish EMA 20 x EMA 50.') }
    if (va.cross20_50 === 'bearish') { microBear += 0.4; macroBear += 0.2; reasons.push('Visual: cruzamento bearish EMA 20 x EMA 50.') }
    if (va.cross50_100 === 'bullish') { macroBull += 0.5; reasons.push('Visual: cruzamento bullish EMA 50 x EMA 100.') }
    if (va.cross50_100 === 'bearish') { macroBear += 0.5; reasons.push('Visual: cruzamento bearish EMA 50 x EMA 100.') }
    if (va.separation) evidences.push({ label: 'Separação visual das EMAs', value: va.separation === 'wide' ? 'Ampla' : va.separation === 'moderate' ? 'Moderada' : 'Apertada' })
    if (va.cross20_50 && va.cross20_50 !== 'none') evidences.push({ label: 'Cruzamento EMA20/50 (visual)', value: va.cross20_50 === 'bullish' ? 'Bullish' : 'Bearish' })
    if (va.cross50_100 && va.cross50_100 !== 'none') evidences.push({ label: 'Cruzamento EMA50/100 (visual)', value: va.cross50_100 === 'bullish' ? 'Bullish' : 'Bearish' })
  }

  // 5.1: penalizar tendência em regime lateral/choppy (não dominar consenso)
  let regimePenaltyFactor = 1
  if (isChoppyRegime) {
    regimePenaltyFactor = regimeChopStrong ? 0.45 : 0.65
    microBull *= regimePenaltyFactor
    microBear *= regimePenaltyFactor
    macroBull *= regimePenaltyFactor
    macroBear *= regimePenaltyFactor
    reasons.push(`Regime ${regimeLabel || 'lateral/choppy'} detectado: confiança de tendência reduzida (fator ${formatNum(regimePenaltyFactor, 2)}) para evitar domínio indevido em range.`)
    evidences.push({ label: 'Penalidade por regime (5.1)', value: `Ativa x${formatNum(regimePenaltyFactor, 2)}` })
  } else {
    evidences.push({ label: 'Penalidade por regime (5.1)', value: 'Não aplicada' })
  }

  const bullPoints = microBull + macroBull
  const bearPoints = microBear + macroBear

  // 5.2: macro/micro direction labels
  const macroDiff = Math.abs(macroBull - macroBear)
  const microDiff = Math.abs(microBull - microBear)
  const macroDirection: SpecialistResult['direction'] = macroDiff < 0.6 ? 'WAIT' : (macroBull > macroBear ? 'CALL' : 'PUT')
  const microDirection: SpecialistResult['direction'] = microDiff < 0.5 ? 'WAIT' : (microBull > microBear ? 'CALL' : 'PUT')
  const macroTrendLabel = macroDirection === 'CALL'
    ? (macroDiff >= 2.2 ? 'Macro alta forte' : macroDiff >= 1.1 ? 'Macro alta moderada' : 'Macro alta fraca')
    : macroDirection === 'PUT'
      ? (macroDiff >= 2.2 ? 'Macro baixa forte' : macroDiff >= 1.1 ? 'Macro baixa moderada' : 'Macro baixa fraca')
      : 'Macro lateral/indefinido'
  const microTrendLabel = microDirection === 'CALL'
    ? (microDiff >= 1.6 ? 'Micro alta forte' : microDiff >= 0.9 ? 'Micro alta moderada' : 'Micro alta fraca')
    : microDirection === 'PUT'
      ? (microDiff >= 1.6 ? 'Micro baixa forte' : microDiff >= 0.9 ? 'Micro baixa moderada' : 'Micro baixa fraca')
      : 'Micro lateral/indefinido'

  evidences.push({ label: 'Tendência MACRO (5.2)', value: macroTrendLabel, detail: `CALL ${formatNum(macroBull, 2)} / PUT ${formatNum(macroBear, 2)}` })
  evidences.push({ label: 'Tendência MICRO (5.2)', value: microTrendLabel, detail: `CALL ${formatNum(microBull, 2)} / PUT ${formatNum(microBear, 2)}` })
  reasons.push(`Macro: ${macroTrendLabel}. Micro: ${microTrendLabel}.`)

  const dataQuality = clamp(Math.round((candles.length >= 60 ? 100 : candles.length >= 50 ? 85 : candles.length >= 20 ? 60 : 30) - missing.length * 8), 0, 100)

  // Final direction after visual evidence + regime penalty
  const diff = Math.abs(bullPoints - bearPoints)
  let direction: SpecialistResult['direction'] = 'WAIT'
  let trendLabel = 'Lateral / sem direção definida'
  let marketCondition: 'TREND_UP' | 'TREND_DOWN' | 'RANGE' | 'TRANSITION' = 'RANGE'
  if (bullPoints + bearPoints === 0 || diff < 0.8) {
    direction = 'WAIT'
    trendLabel = 'Lateral / sem direção definida'
    marketCondition = 'RANGE'
  } else if (bullPoints > bearPoints) {
    direction = 'CALL'
    const strong = diff >= 3.0 || emaStackBull
    trendLabel = strong ? 'Tendência de alta forte' : diff >= 1.6 ? 'Tendência de alta moderada' : 'Tendência de alta fraca / transição'
    marketCondition = strong ? 'TREND_UP' : 'TRANSITION'
  } else {
    direction = 'PUT'
    const strong = diff >= 3.0 || emaStackBear
    trendLabel = strong ? 'Tendência de baixa forte' : diff >= 1.6 ? 'Tendência de baixa moderada' : 'Tendência de baixa fraca / transição'
    marketCondition = strong ? 'TREND_DOWN' : 'TRANSITION'
  }

  // 5.1: if regime is choppy/lateral, trend must not emit strong directional conviction alone
  if (isChoppyRegime && direction !== 'WAIT') {
    // demote strong to moderate/weak label when in range
    if (marketCondition === 'TREND_UP' || marketCondition === 'TREND_DOWN') {
      marketCondition = 'TRANSITION'
      trendLabel = direction === 'CALL' ? 'Viés de alta fraco (regime lateral/choppy)' : 'Viés de baixa fraco (regime lateral/choppy)'
    }
    // when both macro and micro disagree or are weak, force WAIT
    if (macroDirection === 'WAIT' || microDirection === 'WAIT' || macroDirection !== microDirection) {
      direction = 'WAIT'
      trendLabel = 'Lateral / regime choppy (tendência não confiável)'
      marketCondition = 'RANGE'
      reasons.push('Regime lateral/choppy: tendência rebaixada para WAIT por falta de alinhamento macro/micro confiável.')
    }
  }

  // Secondary/correction context
  let movementPhase: 'IMPULSO' | 'CORRECAO' | 'CONTINUACAO' | 'REVERSAO_POSSIVEL' | 'LATERAL' = 'LATERAL'
  if (marketCondition === 'TREND_UP') {
    if (price !== null && ema20 !== null && price < ema20 && price > (ema50 ?? -Infinity)) movementPhase = 'CORRECAO'
    else if (acceleration === 'up') movementPhase = 'IMPULSO'
    else movementPhase = 'CONTINUACAO'
  } else if (marketCondition === 'TREND_DOWN') {
    if (price !== null && ema20 !== null && price > ema20 && price < (ema50 ?? Infinity)) movementPhase = 'CORRECAO'
    else if (acceleration === 'down') movementPhase = 'IMPULSO'
    else movementPhase = 'CONTINUACAO'
  } else if (marketCondition === 'TRANSITION') {
    movementPhase = exhaustionRisk ? 'REVERSAO_POSSIVEL' : 'CORRECAO'
  }

  if (movementPhase === 'CORRECAO') reasons.push(`Fase do movimento: correção dentro de contexto ${direction === 'CALL' ? 'altista' : direction === 'PUT' ? 'baixista' : 'neutro'}.`)
  if (movementPhase === 'REVERSAO_POSSIVEL') reasons.push('Fase de movimento: possível reversão (não confirmada).')
  if (movementPhase === 'IMPULSO') reasons.push('Fase do movimento: impulso direcional.')

  evidences.push({ label: 'Leitura de tendência', value: trendLabel })
  evidences.push({ label: 'Condição de mercado', value: marketCondition })
  evidences.push({ label: 'Fase do movimento', value: movementPhase })
  evidences.push({ label: 'Aceleração', value: acceleration === 'up' ? 'Alta' : acceleration === 'down' ? 'Baixa' : 'Neutra' })
  evidences.push({ label: 'Risco de exaustão', value: exhaustionRisk ? 'Sim' : 'Não' })
  evidences.push({ label: 'Pontos alta/baixa', value: `${bullPoints.toFixed(1)} / ${bearPoints.toFixed(1)}` })

  let technicalConfidence = clamp(Math.round(45 + diff * 11 + (dataQuality - 50) * 0.2 + (emaStackBull || emaStackBear ? 6 : 0) - (exhaustionRisk ? 4 : 0)), 0, 96)
  // 5.1 + 5.3: extra confidence penalty for choppy regime and weak crosses
  if (isChoppyRegime) technicalConfidence = clamp(Math.round(technicalConfidence * (regimeChopStrong ? 0.6 : 0.75)), 0, 72)
  if (cross20_50Weak || cross50_100Weak || cross100_200Weak) technicalConfidence = clamp(technicalConfidence - 4, 0, 96)
  if (macroDirection !== 'WAIT' && microDirection !== 'WAIT' && macroDirection !== microDirection) {
    technicalConfidence = clamp(technicalConfidence - 8, 0, 96)
    reasons.push('Conflito macro x micro: confiança reduzida.')
  }

  return {
    closes,
    ema9Series,
    ema20Series,
    ema50Series,
    ema100Series,
    ema200Series,
    result: {
      id: 'trend',
      name: 'IA 02 — Tendência',
      role: 'EMAs (9/20/50/100/200), inclinação, cruzamentos, alinhamento e contexto direcional (macro/micro)',
      status: ema20 === null || ema50 === null ? 'blocked' : 'ok',
      direction,
      technicalConfidence,
      dataQuality,
      evidences,
      missing,
      justification: reasons.join(' '),
      meta: {
        trendLabel,
        marketCondition,
        movementPhase,
        acceleration,
        exhaustionRisk,
        bullPoints,
        bearPoints,
        ema9,
        ema20,
        ema50,
        ema100,
        ema200,
        ema20Prev,
        ema50Prev,
        ema100Prev,
        ema200Prev,
        slope9,
        slope20,
        slope50,
        slope100,
        slope200,
        linSlope,
        linSlopeLong,
        linSlopeMicro,
        distEma20Pct,
        emaStackBull,
        emaStackBear,
        visualEmas: visual?.emaAlignment ?? null,
        // 5.1
        regimePenaltyFactor,
        regimeLabel: regimeLabel || null,
        regimeChopStrong,
        isChoppyRegime,
        // 5.2
        macroTrend: { direction: macroDirection, label: macroTrendLabel, bullPoints: macroBull, bearPoints: macroBear, diff: macroDiff },
        microTrend: { direction: microDirection, label: microTrendLabel, bullPoints: microBull, bearPoints: microBear, diff: microDiff },
        // 5.3
        cross20_50DisplacementPct,
        cross20_50Weak,
        cross50_100DisplacementPct,
        cross50_100Weak,
        cross100_200DisplacementPct,
        cross100_200Weak,
        minCrossDisplacementPct: th.minCrossDisplacementPct,
        // 5.4
        timeframe: tf ?? 'UNKNOWN',
        timeframeThresholds: th,
        // 5.5
        trendAgeBars,
        trendAgeLabel,
        barsSinceCross20_50,
        alignmentBars,
      },
    },
  }
}
