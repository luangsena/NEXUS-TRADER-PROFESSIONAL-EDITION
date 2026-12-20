import type { Candle, SpecialistResult, Evidence, VisualIndicatorRecognition } from './types'
import { atr, lastValue, linearRegressionSlope } from './ta'
import { clamp, formatNum } from './utils'
import { detectAllPatterns, type CandlePatternMatch, type PatternDetectionContext } from './patterns'
import { detectChartPatterns, summarizeChartFigures, type ChartFigureMatch } from './chartPatterns'

interface Pivot {
  index: number
  price: number
  type: 'high' | 'low'
}

export type TrendClassification =
  | 'ALTA_FORTE'
  | 'BAIXA_FORTE'
  | 'REVERSAO_TOPO'
  | 'REVERSAO_FUNDO'
  | 'PULLBACK_ALTA'
  | 'PULLBACK_BAIXA'
  | 'LATERAL'
  | 'INDEFINIDO'

export type TrendProbableLabel =
  | 'CONTINUAÇÃO DE ALTA'
  | 'CONTINUAÇÃO DE BAIXA'
  | 'REVERSÃO DE BAIXA'
  | 'REVERSÃO DE ALTA'
  | 'PULLBACK EM TENDÊNCIA DE ALTA'
  | 'PULLBACK EM TENDÊNCIA DE BAIXA'
  | 'LATERAL'
  | 'INDEFINIDO'

export interface SupplyDemandZone {
  kind: 'supply' | 'demand'
  /** Padrão base: Drop-Base-Drop, Rally-Base-Rally, Drop-Base-Rally, Rally-Base-Drop. */
  patternType: 'DBD' | 'RBR' | 'DBR' | 'RBD'
  top: number
  bottom: number
  mid: number
  createdIndex: number
  touches: number
  strength: number
  label: string
}

export interface ZoneSignal {
  direction: 'CALL' | 'PUT'
  zoneKind: 'supply' | 'demand'
  zoneLabel: string
  pattern: string
  patternLabel: string
  score: number
  explanation: string
}

interface LevelCluster {
  price: number
  touches: number
  strength: number
  lastIndex: number
  indices: number[]
  type: 'support' | 'resistance'
}

export interface StructureOptions {
  scale?: 'pixel-normalized' | 'axis-estimated'
  timeframe?: 'M1' | 'M5' | 'M15' | 'UNKNOWN'
  higherTFBias?: 'CALL' | 'PUT' | 'WAIT' | null
  higherTFStructureLabel?: string | null
}

export interface StructureAnalysis {
  result: SpecialistResult
  support: number | null
  resistance: number | null
  supportLabel: string
  resistanceLabel: string
  pivots: Pivot[]
  structureLabel: 'ALTA' | 'BAIXA' | 'RANGE' | 'INDEFINIDO'
  rangeDetected: boolean
  isRelativeScale: boolean
  trendClassification: TrendClassification
  trendProbable: TrendProbableLabel
  trendExplanation: string
  /** Estrutura mista/volátil (ex.: HH + LL simultâneos, sem direção consolidada). */
  structureConflict: boolean
  supplyZones: SupplyDemandZone[]
  demandZones: SupplyDemandZone[]
  zoneSignal: ZoneSignal | null
  zoneTouched: 'supply' | 'demand' | null
  /** Figuras gráficas clássicas detectadas no trecho recente (bandeiras, triângulos, cunhas, duplos, OCO/OCOI). */
  chartFigures: ChartFigureMatch[]
}

function findPivots(candles: Candle[], left = 2, right = 2): Pivot[] {
  const pivots: Pivot[] = []
  for (let i = left; i < candles.length - right; i++) {
    const c = candles[i]
    let isHigh = true
    let isLow = true
    for (let j = i - left; j <= i + right; j++) {
      if (j === i) continue
      if (candles[j].high >= c.high) isHigh = false
      if (candles[j].low <= c.low) isLow = false
    }
    if (isHigh && isLow) {
      // rare; pick dominant
      if (c.close >= c.open) pivots.push({ index: i, price: c.high, type: 'high' })
      else pivots.push({ index: i, price: c.low, type: 'low' })
    } else if (isHigh) {
      pivots.push({ index: i, price: c.high, type: 'high' })
    } else if (isLow) {
      pivots.push({ index: i, price: c.low, type: 'low' })
    }
  }
  // dedupe close pivots of same type
  const filtered: Pivot[] = []
  for (const p of pivots) {
    const last = filtered[filtered.length - 1]
    if (!last) { filtered.push(p); continue }
    if (last.type === p.type) {
      // keep more extreme
      if ((p.type === 'high' && p.price > last.price) || (p.type === 'low' && p.price < last.price)) {
        filtered[filtered.length - 1] = p
      }
    } else {
      filtered.push(p)
    }
  }
  return filtered
}

export function aggregateCandles(candles: Candle[], groupSize: number): Candle[] {
  if (groupSize <= 1 || candles.length < groupSize) return candles.map((c, i) => ({ ...c, index: i }))
  const out: Candle[] = []
  for (let i = 0; i < candles.length; i += groupSize) {
    const chunk = candles.slice(i, i + groupSize)
    if (chunk.length === 0) continue
    const open = chunk[0].open
    const close = chunk[chunk.length - 1].close
    const high = Math.max(...chunk.map((c) => c.high))
    const low = Math.min(...chunk.map((c) => c.low))
    const bodyTop = Math.max(open, close)
    const bodyBottom = Math.min(open, close)
    const color: Candle['color'] = close > open ? 'green' : close < open ? 'red' : 'doji'
    const last = chunk[chunk.length - 1]
    const isLastChunk = i + groupSize >= candles.length
    out.push({
      index: out.length,
      x: chunk[Math.floor(chunk.length / 2)]?.x ?? chunk[0].x,
      open,
      high,
      low,
      close,
      bodyTop,
      bodyBottom,
      wickTop: high,
      wickBottom: low,
      color,
      range: high - low,
      body: Math.abs(close - open),
      upperWick: high - bodyTop,
      lowerWick: bodyBottom - low,
      possiblyForming: isLastChunk ? (last.possiblyForming || chunk.length < groupSize) : false,
    })
  }
  return out
}

function clusterPivots(
  pivots: Pivot[],
  tolerance: number,
  type: 'support' | 'resistance',
  totalCandles: number,
  candles?: Candle[],
): LevelCluster[] {
  const sorted = [...pivots].sort((a, b) => a.price - b.price)
  const clusters: Array<{ pivots: Pivot[] }> = []
  for (const p of sorted) {
    const last = clusters[clusters.length - 1]
    if (!last || Math.abs(p.price - last.pivots[last.pivots.length - 1].price) > tolerance) {
      clusters.push({ pivots: [p] })
    } else {
      last.pivots.push(p)
    }
  }

  return clusters.map((c) => {
    const touches = c.pivots.length
    const avgPrice = c.pivots.reduce((a, p) => a + p.price, 0) / touches
    const lastIndex = Math.max(...c.pivots.map((p) => p.index))
    const recency = totalCandles > 1 ? 0.6 + 0.4 * (lastIndex / Math.max(1, totalCandles - 1)) : 1
    // touch weight grows but saturates (diminishing returns)
    const touchWeight = 1 + Math.min(2.5, (touches - 1) * 0.6)

    // 9.2: reforço por rejeições (pivôs com pavio de rejeição no nível)
    let rejectionBonus = 0
    if (candles && candles.length > 0) {
      for (const p of c.pivots) {
        const candle = candles[p.index]
        if (!candle) continue
        if (type === 'support') {
          const rejected = candle.lowerWick > Math.max(candle.body * 0.5, candle.range * 0.2)
          if (rejected) rejectionBonus += 0.12
        } else {
          const rejected = candle.upperWick > Math.max(candle.body * 0.5, candle.range * 0.2)
          if (rejected) rejectionBonus += 0.12
        }
      }
      rejectionBonus = Math.min(0.8, rejectionBonus)
    }

    const strength = (touchWeight + rejectionBonus) * recency
    return {
      price: avgPrice,
      touches,
      strength,
      lastIndex,
      indices: c.pivots.map((p) => p.index),
      type,
    }
  })
}

function fmtRelativeLevel(price: number, min: number, max: number): string {
  const range = Math.max(0.0001, max - min)
  const pct = clamp(((price - min) / range) * 100, 0, 100)
  return `Zona relativa ${formatNum(pct, 1)}% (escala visual)`
}

function fmtLevel(price: number, min: number, max: number, isRelativeScale: boolean): string {
  if (isRelativeScale) return fmtRelativeLevel(price, min, max)
  return formatNum(price, 4)
}

function isNearLevel(price: number, level: number, tolerance: number): boolean {
  return Math.abs(price - level) <= tolerance
}

function detectRangeStructure(highs: Pivot[], lows: Pivot[], tolerance: number): { rangeDetected: boolean; detail: string } {
  const recentHighs = highs.slice(-4)
  const recentLows = lows.slice(-4)
  if (recentHighs.length < 2 || recentLows.length < 2) {
    return { rangeDetected: false, detail: 'Pivôs insuficientes para confirmar range.' }
  }
  const highMin = Math.min(...recentHighs.map((p) => p.price))
  const highMax = Math.max(...recentHighs.map((p) => p.price))
  const lowMin = Math.min(...recentLows.map((p) => p.price))
  const lowMax = Math.max(...recentLows.map((p) => p.price))
  const highsClustered = (highMax - highMin) <= tolerance * 1.4
  const lowsClustered = (lowMax - lowMin) <= tolerance * 1.4
  const rangeDetected = highsClustered && lowsClustered
  if (rangeDetected) {
    return { rangeDetected: true, detail: `Topos e fundos equivalentes (${recentHighs.length} topos / ${recentLows.length} fundos) dentro de tolerância dinâmica.` }
  }
  if (highsClustered) return { rangeDetected: false, detail: 'Topos relativamente equivalentes, mas fundos não confirmam caixa lateral.' }
  if (lowsClustered) return { rangeDetected: false, detail: 'Fundos relativamente equivalentes, mas topos não confirmam caixa lateral.' }
  return { rangeDetected: false, detail: 'Sem caixa lateral clara.' }
}

function classifyStructure(lastHigh: Pivot | undefined, prevHigh: Pivot | undefined, lastLow: Pivot | undefined, prevLow: Pivot | undefined, rangeDetected: boolean): 'ALTA' | 'BAIXA' | 'RANGE' | 'INDEFINIDO' {
  if (rangeDetected) return 'RANGE'
  const hh = !!(lastHigh && prevHigh && lastHigh.price > prevHigh.price)
  const lh = !!(lastHigh && prevHigh && lastHigh.price < prevHigh.price)
  const hl = !!(lastLow && prevLow && lastLow.price > prevLow.price)
  const ll = !!(lastLow && prevLow && lastLow.price < prevLow.price)

  if ((hh && hl) || (hh && !ll) || (hl && !lh)) return 'ALTA'
  if ((lh && ll) || (ll && !hh) || (lh && !hl)) return 'BAIXA'
  if ((hh && ll) || (lh && hl)) return 'RANGE'
  return 'INDEFINIDO'
}

function trendLabelOf(classification: TrendClassification): TrendProbableLabel {
  switch (classification) {
    case 'ALTA_FORTE': return 'CONTINUAÇÃO DE ALTA'
    case 'BAIXA_FORTE': return 'CONTINUAÇÃO DE BAIXA'
    case 'REVERSAO_TOPO': return 'REVERSÃO DE BAIXA'
    case 'REVERSAO_FUNDO': return 'REVERSÃO DE ALTA'
    case 'PULLBACK_ALTA': return 'PULLBACK EM TENDÊNCIA DE ALTA'
    case 'PULLBACK_BAIXA': return 'PULLBACK EM TENDÊNCIA DE BAIXA'
    case 'LATERAL': return 'LATERAL'
    default: return 'INDEFINIDO'
  }
}

function classifyTrendProbable(
  candles: Candle[],
  highs: Pivot[],
  lows: Pivot[],
  structureLabel: 'ALTA' | 'BAIXA' | 'RANGE' | 'INDEFINIDO',
  rangeDetected: boolean,
  tol: number,
  priceRange: number,
): { classification: TrendClassification; label: TrendProbableLabel; direction: 'CALL' | 'PUT' | 'WAIT'; explanation: string; conflict: boolean } {
  const n = candles.length
  const closes = candles.map((c) => c.close)
  const w10 = Math.min(10, n)
  const w20 = Math.min(20, n)
  const slope10 = linearRegressionSlope(closes, w10) ?? 0
  const slope20 = linearRegressionSlope(closes, w20) ?? 0
  const s10 = priceRange > 0 ? (slope10 * w10) / priceRange : 0
  const s20 = priceRange > 0 ? (slope20 * w20) / priceRange : 0
  const recentMove = n >= 6 && priceRange > 0 ? (closes[n - 1] - closes[n - 6]) / priceRange : s10 * 0.5
  const priorMove = n >= 16 && priceRange > 0 ? (closes[n - 6] - closes[n - 16]) / priceRange : s20

  const hi = highs[highs.length - 1]
  const hiPrev = highs[highs.length - 2]
  const lo = lows[lows.length - 1]
  const loPrev = lows[lows.length - 2]
  const hh = !!(hi && hiPrev && hi.price > hiPrev.price + tol * 0.15)
  const lh = !!(hi && hiPrev && hi.price < hiPrev.price - tol * 0.15)
  const hl = !!(lo && loPrev && lo.price > loPrev.price + tol * 0.15)
  const ll = !!(lo && loPrev && lo.price < loPrev.price - tol * 0.15)
  // Estrutura mista/expansão volátil: topo e fundo andam em direções opostas (HH+LL ou LH+HL).
  const mixedStructure = (hh && ll) || (lh && hl)

  // Estrutura anterior (para diferenciar continuação de reversão)
  const hi2 = highs[highs.length - 2]
  const hi3 = highs[highs.length - 3]
  const lo2 = lows[lows.length - 2]
  const lo3 = lows[lows.length - 3]
  const priorBull = !!(hi2 && hi3 && lo2 && lo3 && hi2.price > hi3.price && lo2.price > lo3.price)
  const priorBear = !!(hi2 && hi3 && lo2 && lo3 && hi2.price < hi3.price && lo2.price < lo3.price)
  const bearishBreak = lh || ll || (recentMove <= -0.10 && slope10 < 0)
  const bullishBreak = hh || hl || (recentMove >= 0.10 && slope10 > 0)

  let classification: TrendClassification = 'INDEFINIDO'

  const strongUp = s10 > 0.045 || s20 > 0.045 || (s10 > 0.02 && recentMove > 0.05)
  const strongDown = s10 < -0.045 || s20 < -0.045 || (s10 < -0.02 && recentMove < -0.05)

  // Reversões: tendência anterior + quebra estrutural/giro recente
  if (priorBull && bearishBreak && (s10 < -0.005 || recentMove < -0.04) && !hl) {
    classification = 'REVERSAO_TOPO'
  } else if (priorBear && bullishBreak && (s10 > 0.005 || recentMove > 0.04) && !lh) {
    classification = 'REVERSAO_FUNDO'
  } else if (structureLabel === 'ALTA' && (lh || ll) && recentMove < -0.06 && s10 < 0) {
    classification = 'REVERSAO_TOPO'
  } else if (structureLabel === 'BAIXA' && (hh || hl) && recentMove > 0.06 && s10 > 0) {
    classification = 'REVERSAO_FUNDO'
  } else if (
    !rangeDetected && s20 > 0.03 && s10 < -0.012 && (hl || !ll || structureLabel === 'ALTA') &&
    recentMove > -0.28 && recentMove < 0.02 && (priorMove > 0.03 || s20 > 0.05)
  ) {
    classification = 'PULLBACK_ALTA'
  } else if (
    !rangeDetected && s20 < -0.03 && s10 > 0.012 && (lh || !hh || structureLabel === 'BAIXA') &&
    recentMove < 0.28 && recentMove > -0.02 && (priorMove < -0.03 || s20 < -0.05)
  ) {
    classification = 'PULLBACK_BAIXA'
  } else if (
    (strongUp || (s10 > 0.025 && s20 > 0.03)) &&
    (hh || hl || structureLabel === 'ALTA') && !(lh && ll) && !mixedStructure && recentMove > -0.02
  ) {
    classification = 'ALTA_FORTE'
  } else if (
    (strongDown || (s10 < -0.025 && s20 < -0.03)) &&
    (lh || ll || structureLabel === 'BAIXA') && !(hh && hl) && !mixedStructure && recentMove < 0.02
  ) {
    classification = 'BAIXA_FORTE'
  } else if (
    rangeDetected || structureLabel === 'RANGE' ||
    (Math.abs(s10) < 0.025 && Math.abs(s20) < 0.03 && !(hh && hl) && !(lh && ll))
  ) {
    classification = 'LATERAL'
  } else if (structureLabel === 'ALTA' && s10 > 0.005) {
    classification = 'ALTA_FORTE'
  } else if (structureLabel === 'BAIXA' && s10 < -0.005) {
    classification = 'BAIXA_FORTE'
  } else {
    classification = 'INDEFINIDO'
  }

  const direction: 'CALL' | 'PUT' | 'WAIT' =
    classification === 'ALTA_FORTE' || classification === 'PULLBACK_ALTA' || classification === 'REVERSAO_FUNDO' ? 'CALL'
      : classification === 'BAIXA_FORTE' || classification === 'PULLBACK_BAIXA' || classification === 'REVERSAO_TOPO' ? 'PUT'
        : 'WAIT'

  const topoDesc = hh ? 'topos ascendentes (HH)' : lh ? 'topos descendentes (LH)' : 'topos equivalentes'
  const fundoDesc = hl ? 'fundos ascendentes (HL)' : ll ? 'fundos descendentes (LL)' : 'fundos equivalentes'
  const explanation =
    `${topoDesc.charAt(0).toUpperCase()}${topoDesc.slice(1)} e ${fundoDesc}; ` +
    `inclinação dos últimos ${w10} candles ${formatNum(s10 * 100, 1)}% do range e dos últimos ${w20} candles ${formatNum(s20 * 100, 1)}%; ` +
    `movimento recente (5 candles) ${formatNum(recentMove * 100, 1)}% do range` +
    (priorBull && classification === 'REVERSAO_TOPO' ? '; estrutura anterior de alta perdeu sustentação' : '') +
    (priorBear && classification === 'REVERSAO_FUNDO' ? '; estrutura anterior de baixa perdeu sustentação' : '') +
    (classification === 'PULLBACK_ALTA' || classification === 'PULLBACK_BAIXA' ? '; correção contra a tendência principal sem quebra estrutural' : '') +
    (mixedStructure && (classification === 'LATERAL' || classification === 'INDEFINIDO') ? '; estrutura mista/volátil (topo e fundo em expansão sem direção consolidada)' : '') +
    '.'
  const conflict = mixedStructure && (classification === 'LATERAL' || classification === 'INDEFINIDO')
  return { classification, label: trendLabelOf(classification), direction, explanation, conflict }
}

function zoneLabelOf(zone: { kind: 'supply' | 'demand'; top: number; bottom: number; mid: number }, minPrice: number, maxPrice: number, isRelativeScale: boolean): string {
  const mid = fmtLevel(zone.mid, minPrice, maxPrice, isRelativeScale)
  return `${zone.kind === 'supply' ? 'Zona de Supply' : 'Zona de Demanda'} (${mid})`
}

function detectSupplyDemandZones(
  candles: Candle[],
  minPrice: number,
  maxPrice: number,
  isRelativeScale: boolean,
  tol: number,
): { supplyZones: SupplyDemandZone[]; demandZones: SupplyDemandZone[]; zoneTouched: 'supply' | 'demand' | null; touchedZone: SupplyDemandZone | null } {
  const n = candles.length
  const raw: Array<Omit<SupplyDemandZone, 'touches' | 'strength' | 'label'> & { outIndex: number }> = []
  const avgRange = candles.slice(-20).reduce((a, c) => a + c.range, 0) / Math.max(1, Math.min(20, n))
  const avgBody = candles.slice(-20).reduce((a, c) => a + c.body, 0) / Math.max(1, Math.min(20, n))
  const isBullC = (c: Candle) => c.color === 'green' || (c.color !== 'red' && c.close > c.open)
  const isBearC = (c: Candle) => c.color === 'red' || (c.color !== 'green' && c.close < c.open)
  const bodyPct = (c: Candle) => (c.range > 0 ? c.body / c.range : 0)

  for (let start = 1; start < n - 1; start++) {
    for (const len of [1, 2]) {
      const end = start + len - 1
      const outIdx = end + 1
      if (outIdx >= n) continue
      const base = candles.slice(start, end + 1)
      const baseHigh = Math.max(...base.map((c) => c.high))
      const baseLow = Math.min(...base.map((c) => c.low))
      const baseRange = baseHigh - baseLow
      if (base.some((c) => bodyPct(c) > (len === 1 ? 0.55 : 0.5))) continue
      if (baseRange > avgRange * (len === 1 ? 1.2 : 1.8)) continue
      const inC = candles[start - 1]
      const outC = candles[outIdx]
      const inImpulse = bodyPct(inC) >= 0.45 && (inC.body >= avgBody * 0.85 || inC.range >= avgRange * 1.05)
      const outImpulse = bodyPct(outC) >= 0.45 && (outC.body >= avgBody * 0.85 || outC.range >= avgRange * 1.0)
      if (!inImpulse || !outImpulse) continue
      const inBull = isBullC(inC)
      const outBull = isBullC(outC)
      let kind: 'supply' | 'demand' | null = null
      let patternType: 'DBD' | 'RBR' | 'DBR' | 'RBD' | null = null
      if (inBull && outBull && outC.close > baseHigh) { kind = 'demand'; patternType = 'RBR' }
      else if (!inBull && !outBull && outC.close < baseLow) { kind = 'supply'; patternType = 'DBD' }
      else if (!inBull && outBull && outC.close > baseHigh) { kind = 'demand'; patternType = 'DBR' }
      else if (inBull && !outBull && outC.close < baseLow) { kind = 'supply'; patternType = 'RBD' }
      if (!kind || !patternType) continue
      // Evita zonas muito antigas
      if (start < Math.max(1, n - 45)) continue
      const mid = (baseHigh + baseLow) / 2
      const duplicate = raw.find((z) => z.kind === kind && Math.abs(z.mid - mid) <= Math.max(tol * 1.2, baseRange * 0.6) && Math.abs(z.createdIndex - start) <= 3)
      if (duplicate) continue
      raw.push({ kind, patternType, top: baseHigh, bottom: baseLow, mid, createdIndex: start, outIndex: outIdx })
    }
  }

  // Conta toques posteriores (exclui candles que formaram a zona) e descarta zonas violadas/exauridas
  const withStats: SupplyDemandZone[] = []
  for (const z of raw) {
    let touches = 0
    let broken = false
    const zTol = Math.max(tol * 0.35, (z.top - z.bottom) * 0.15)
    for (let i = z.outIndex + 1; i < n; i++) {
      const c = candles[i]
      // Fechamento além do lado oposto invalida a zona (demanda perdida / supply rompido).
      if (z.kind === 'demand' && c.close < z.bottom - zTol) { broken = true; break }
      if (z.kind === 'supply' && c.close > z.top + zTol) { broken = true; break }
      if (c.low <= z.top + zTol && c.high >= z.bottom - zTol) touches++
    }
    if (broken) continue
    // Zona com muitos toques já foi consumida (não é mais oferta/demanda fresca).
    if (touches > 4) continue
    const recency = 0.7 + 0.3 * (z.createdIndex / Math.max(1, n - 1))
    const touchQuality = touches === 0 ? 1.15 : touches === 1 ? 1.3 : touches === 2 ? 1.15 : touches === 3 ? 0.85 : 0.5
    const impulseQuality = z.patternType === 'RBR' || z.patternType === 'DBD' ? 1.15 : 1.0
    const strength = touchQuality * recency * impulseQuality
    const base = { kind: z.kind, patternType: z.patternType, top: z.top, bottom: z.bottom, mid: z.mid, createdIndex: z.createdIndex, touches, strength }
    withStats.push({ ...base, label: zoneLabelOf(base, minPrice, maxPrice, isRelativeScale) })
  }

  const supplyZones = withStats.filter((z) => z.kind === 'supply').sort((a, b) => b.strength - a.strength).slice(0, 4)
  const demandZones = withStats.filter((z) => z.kind === 'demand').sort((a, b) => b.strength - a.strength).slice(0, 4)

  // Toque do candle atual em zona pré-existente (sem contar violação/fechamento além da zona)
  let zoneTouched: 'supply' | 'demand' | null = null
  let touchedZone: SupplyDemandZone | null = null
  const last = candles[n - 1]
  if (last && n >= 4) {
    const candidates = [...supplyZones, ...demandZones]
      .filter((z) => z.createdIndex <= n - 3)
      .sort((a, b) => b.strength - a.strength)
    for (const z of candidates) {
      const zTol = Math.max(tol * 0.5, (z.top - z.bottom) * 0.25)
      // Se o candle atual fechou além da zona, houve rompimento (não é rejeição).
      if (z.kind === 'demand' && last.close < z.bottom - zTol) continue
      if (z.kind === 'supply' && last.close > z.top + zTol) continue
      if (last.low <= z.top + zTol && last.high >= z.bottom - zTol) {
        zoneTouched = z.kind
        touchedZone = z
        break
      }
    }
  }
  return { supplyZones, demandZones, zoneTouched, touchedZone }
}

// Confirmações fortes de reversão em zona (padrões de rejeição/engolfo/harami/força).
// Sombras isoladas (Long Lower/Upper Shadow) e Doji simples NÃO disparam reversão imediata: exigem candle de confirmação.
const ZONE_CONFIRM_CALL = /bullish engulfing|hammer|martelo|pin bar de alta|inverted hammer|bullish harami|dragonfly|morning star|morning doji|piercing|tweezer bottoms|bullish kicking|matching low|three white soldiers|three inside up|three outside up|bullish belt hold|double hammer|bullish 3 continues|separating line/i
const ZONE_CONFIRM_PUT = /bearish engulfing|shooting star|pin bar de baixa|hanging man|bearish harami|gravestone|evening star|evening doji|dark cloud|tweezer tops|bearish kicking|three black crows|three inside down|three outside down|advance block|double shooting star|bearish 3 continues|separating line/i

function confirmZoneSignal(
  candles: Candle[],
  zoneTouched: 'supply' | 'demand' | null,
  touchedZone: SupplyDemandZone | null,
  ctxBase: { nearSupport: boolean; nearResistance: boolean; trendUp: boolean; trendDown: boolean },
): ZoneSignal | null {
  if (!zoneTouched || !touchedZone) return null
  const n = candles.length
  if (n < 2) return null
  const last = candles[n - 1]
  const prev = candles[n - 2]
  const patternCtx: PatternDetectionContext = {
    nearSupport: ctxBase.nearSupport || zoneTouched === 'demand',
    nearResistance: ctxBase.nearResistance || zoneTouched === 'supply',
    inDemandZone: zoneTouched === 'demand',
    inSupplyZone: zoneTouched === 'supply',
    trendUp: ctxBase.trendUp,
    trendDown: ctxBase.trendDown,
    demandZoneLabel: zoneTouched === 'demand' ? touchedZone.label : null,
    supplyZoneLabel: zoneTouched === 'supply' ? touchedZone.label : null,
  }
  const matches = detectAllPatterns(candles, patternCtx)
  const desired: 'CALL' | 'PUT' = zoneTouched === 'demand' ? 'CALL' : 'PUT'
  const confirmRe = desired === 'CALL' ? ZONE_CONFIRM_CALL : ZONE_CONFIRM_PUT
  const bodyPct = (c: Candle) => (c.range > 0 ? c.body / c.range : 0)
  const upperPct = (c: Candle) => (c.range > 0 ? c.upperWick / c.range : 0)
  const lowerPct = (c: Candle) => (c.range > 0 ? c.lowerWick / c.range : 0)

  // Confirmações adicionais exigidas: Double Doji / Double Hammer (ou topo duplo de pavio)
  const isDojiLike = (c: Candle) => bodyPct(c) <= 0.13
  const doubleDoji = isDojiLike(last) && isDojiLike(prev)
  const doubleHammer = desired === 'CALL'
    ? lowerPct(last) >= 0.38 && lowerPct(prev) >= 0.38 && bodyPct(last) <= 0.4 && bodyPct(prev) <= 0.4 && Math.abs(last.low - prev.low) <= Math.max(last.range, prev.range) * 0.35
    : upperPct(last) >= 0.38 && upperPct(prev) >= 0.38 && bodyPct(last) <= 0.4 && bodyPct(prev) <= 0.4 && Math.abs(last.high - prev.high) <= Math.max(last.range, prev.range) * 0.35

  let bestMatch: CandlePatternMatch | null = null
  for (const m of matches) {
    if (m.direction !== desired) continue
    if (!m.confirmed) continue
    if (!confirmRe.test(m.name)) continue
    if (m.name === 'Doji' && !doubleDoji) continue
    if (!bestMatch || m.score > bestMatch.score) bestMatch = m
  }

  let patternName = bestMatch?.name ?? ''
  let patternScore = bestMatch?.score ?? 0
  if (doubleHammer && patternScore < 1.15) {
    patternName = desired === 'CALL' ? 'Double Hammer' : 'Double Shooting Star'
    patternScore = 1.15
  } else if (doubleDoji && !bestMatch) {
    patternName = 'Double Doji'
    patternScore = 1.05
  }
  if (!patternName || patternScore < 0.85) return null

  const zoneText = zoneTouched === 'supply' ? 'Zona de Supply' : 'Zona de Demanda'
  const patternLabel = `${patternName} em ${zoneText}`
  return {
    direction: desired,
    zoneKind: zoneTouched,
    zoneLabel: touchedZone.label,
    pattern: patternName,
    patternLabel,
    score: patternScore,
    explanation: `${patternName} com rejeição na ${zoneText} (${touchedZone.label}, ${touchedZone.patternType}) — reversão imediata com confirmação de Price Action.`,
  }
}

export function analyzeStructure(candles: Candle[], visual?: VisualIndicatorRecognition | null, options?: StructureOptions): StructureAnalysis {
  const evidences: Evidence[] = []
  const missing: string[] = []
  const reasons: string[] = []

  const isRelativeScale = options?.scale !== 'axis-estimated'

  if (candles.length < 5) {
    return {
      support: null,
      resistance: null,
      supportLabel: 'N/D',
      resistanceLabel: 'N/D',
      pivots: [],
      structureLabel: 'INDEFINIDO',
      rangeDetected: false,
      isRelativeScale,
      trendClassification: 'INDEFINIDO',
      trendProbable: 'INDEFINIDO',
      trendExplanation: 'Candles insuficientes para classificar tendência provável.',
      structureConflict: false,
      supplyZones: [],
      demandZones: [],
      zoneSignal: null,
      zoneTouched: null,
      chartFigures: [],
      result: {
        id: 'structure',
        name: 'IA 06 — Estrutura de Mercado',
        role: 'HH/HL/LH/LL, BOS/CHoCH, tendência provável e zonas de S/R e Supply/Demand',
        status: 'blocked',
        direction: 'WAIT',
        technicalConfidence: 0,
        dataQuality: 15,
        evidences,
        missing: ['Poucos candles para mapear estrutura de mercado.'],
        justification: 'Estrutura de mercado não confiável com menos de 5 candles.',
        meta: { isRelativeScale, structureLabel: 'INDEFINIDO', rangeDetected: false, trendClassification: 'INDEFINIDO', trendProbable: 'INDEFINIDO', structureConflict: false, supplyZones: [], demandZones: [], zoneSignal: null, zoneTouched: null },
      },
    }
  }

  const highsAll = candles.map((c) => c.high)
  const lowsAll = candles.map((c) => c.low)
  const closes = candles.map((c) => c.close)
  const minPrice = Math.min(...lowsAll)
  const maxPrice = Math.max(...highsAll)
  const priceRange = Math.max(0.0001, maxPrice - minPrice)

  // 9.2: tolerância dinâmica (ATR%) com fallback por range
  const atrSeries = atr(highsAll, lowsAll, closes, 14)
  const atr14 = lastValue(atrSeries)
  const atrTol = atr14 !== null ? atr14 * 0.35 : 0
  const pctTol = priceRange * 0.012
  const tol = clamp(Math.max(pctTol, atrTol), priceRange * 0.006, priceRange * 0.03)

  const pivots = findPivots(candles, 2, 2)
  const highs = pivots.filter((p) => p.type === 'high')
  const lows = pivots.filter((p) => p.type === 'low')

  const lastHigh = highs[highs.length - 1]
  const prevHigh = highs[highs.length - 2]
  const lastLow = lows[lows.length - 1]
  const prevLow = lows[lows.length - 2]

  let bullPoints = 0
  let bearPoints = 0

  // HH/HL/LH/LL
  if (lastHigh && prevHigh) {
    if (lastHigh.price > prevHigh.price + tol * 0.15) {
      bullPoints += 1
      reasons.push('Higher High (HH) detectado.')
      evidences.push({ label: 'Topo', value: 'HH (topo mais alto)' })
    } else if (lastHigh.price < prevHigh.price - tol * 0.15) {
      bearPoints += 1
      reasons.push('Lower High (LH) detectado.')
      evidences.push({ label: 'Topo', value: 'LH (topo mais baixo)' })
    } else {
      evidences.push({ label: 'Topo', value: 'Topos equivalentes (range)' })
    }
  } else {
    missing.push('Topos pivô insuficientes para classificar HH/LH.')
  }

  if (lastLow && prevLow) {
    if (lastLow.price > prevLow.price + tol * 0.15) {
      bullPoints += 1
      reasons.push('Higher Low (HL) detectado.')
      evidences.push({ label: 'Fundo', value: 'HL (fundo mais alto)' })
    } else if (lastLow.price < prevLow.price - tol * 0.15) {
      bearPoints += 1
      reasons.push('Lower Low (LL) detectado.')
      evidences.push({ label: 'Fundo', value: 'LL (fundo mais baixo)' })
    } else {
      evidences.push({ label: 'Fundo', value: 'Fundos equivalentes (range)' })
    }
  } else {
    missing.push('Fundos pivô insuficientes para classificar HL/LL.')
  }

  // 9.5: Range/consolidação explícita
  const rangeInfo = detectRangeStructure(highs, lows, tol)
  const boxRangeDetected = rangeInfo.rangeDetected
  const structureLabel = classifyStructure(lastHigh, prevHigh, lastLow, prevLow, boxRangeDetected)
  const rangeDetected = boxRangeDetected
  evidences.push({ label: 'Estrutura', value: structureLabel })
  if (rangeDetected) {
    reasons.push(`Range/consolidação detectado: ${rangeInfo.detail}`)
    evidences.push({ label: 'Range', value: 'Sim (caixa lateral)' })
  } else {
    evidences.push({ label: 'Range', value: 'Não confirmado' })
    if (structureLabel === 'RANGE') {
      reasons.push('Estrutura ambígua (topos/fundos mistos) sugere range possível, sem caixa lateral confirmada.')
    } else {
      reasons.push(rangeInfo.detail)
    }
  }

  // 9.2: clusterização dinâmica com força por toques/recência/rejeições
  const supportClusters = clusterPivots(lows, tol, 'support', candles.length, candles)
  const resistanceClusters = clusterPivots(highs, tol, 'resistance', candles.length, candles)

  const current = candles[candles.length - 1]
  const currentClose = current.close

  const pickBestLevel = (clusters: LevelCluster[], side: 'below' | 'above'): LevelCluster | null => {
    if (clusters.length === 0) return null
    const eligible = clusters.filter((c) => (side === 'below' ? c.price <= currentClose + tol * 0.3 : c.price >= currentClose - tol * 0.3))
    // Sem cluster do lado certo do preço => fallback estrutural (mínima/máxima recente),
    // nunca reaproveitar nível antigo que já foi rompido.
    if (eligible.length === 0) return null
    const scored = eligible.map((c) => {
      const distance = Math.abs(currentClose - c.price)
      const proximity = 1 - clamp(distance / Math.max(priceRange, 0.0001), 0, 1)
      const recency = candles.length > 1 ? c.lastIndex / Math.max(1, candles.length - 1) : 1
      // 9.2: equilíbrio entre força (toques), recência e proximidade — S/R acionáveis para o preço atual.
      const score = c.strength * 0.3 + recency * 0.35 + proximity * 0.35
      return { c, score, distance }
    })
    scored.sort((a, b) => b.score - a.score || a.distance - b.distance)
    return scored[0]?.c ?? null
  }

  const bestSupport = pickBestLevel(supportClusters, 'below')
  const bestResistance = pickBestLevel(resistanceClusters, 'above')
  let support: number | null = bestSupport?.price ?? null
  let resistance: number | null = bestResistance?.price ?? null

  // Fallback garantido: com candles válidos, S/R nunca ficam "N/D".
  // Usa mínima/máxima do range recente quando não há cluster de pivôs do lado certo do preço.
  if (support === null || resistance === null) {
    const refSlice = candles.slice(-Math.min(candles.length, 20))
    const fallbackLow = Math.min(...refSlice.map((c) => c.low))
    const fallbackHigh = Math.max(...refSlice.map((c) => c.high))
    const pad = Math.max(tol, priceRange * 0.01)
    if (support === null) support = fallbackLow <= currentClose ? fallbackLow : Math.max(0, Math.min(fallbackLow, currentClose - pad))
    if (resistance === null) resistance = fallbackHigh >= currentClose ? fallbackHigh : Math.min(1, Math.max(fallbackHigh, currentClose + pad))
    if (support >= resistance) {
      support = Math.max(0, Math.min(support, resistance) - pad)
      resistance = Math.min(1, Math.max(support, resistance) + pad)
    }
    reasons.push('Nível de S/R obtido por fallback estrutural (mínima/máxima do range recente) por ausência de cluster de pivôs suficiente.')
    evidences.push({ label: 'Fallback S/R', value: `Suporte ${fmtLevel(support, minPrice, maxPrice, isRelativeScale)} / Resistência ${fmtLevel(resistance, minPrice, maxPrice, isRelativeScale)}` })
  }

  // 9.1: marcar S/R como zona relativa quando não houver escala real
  const supportLabel = support !== null ? fmtLevel(support, minPrice, maxPrice, isRelativeScale) : 'N/D'
  const resistanceLabel = resistance !== null ? fmtLevel(resistance, minPrice, maxPrice, isRelativeScale) : 'N/D'

  if (support !== null) {
    evidences.push({
      label: 'Suporte (pivot)',
      value: supportLabel,
      detail: `Toques: ${bestSupport?.touches ?? 1}, força: ${formatNum(bestSupport?.strength ?? 0, 2)}, recência: ${bestSupport?.lastIndex ?? 0}/${Math.max(0, candles.length - 1)}`,
    })
  }
  if (resistance !== null) {
    evidences.push({
      label: 'Resistência (pivot)',
      value: resistanceLabel,
      detail: `Toques: ${bestResistance?.touches ?? 1}, força: ${formatNum(bestResistance?.strength ?? 0, 2)}, recência: ${bestResistance?.lastIndex ?? 0}/${Math.max(0, candles.length - 1)}`,
    })
  }
  if (support === null) missing.push('Suporte não identificado com clareza.')
  if (resistance === null) missing.push('Resistência não identificada com clareza.')

  // 9.3: BOS / CHoCH com regras mais rígidas (fechamento além do pivô + deslocamento mínimo)
  const lastClosed = candles[candles.length - 1]
  const lastIsForming = lastClosed.possiblyForming
  const referenceCandles = lastIsForming ? candles.slice(0, -1) : candles
  const refCandle = referenceCandles[referenceCandles.length - 1]
  const refClose = refCandle?.close
  const minDisplacement = Math.max(tol * 0.35, atr14 !== null ? atr14 * 0.15 : 0, priceRange * 0.002)

  if (refClose !== undefined && refCandle && lastHigh && prevHigh) {
    // Bullish BOS: fechamento (não pavio) acima do topo anterior + deslocamento mínimo
    const displacedAbove = refClose > (lastHigh.price + minDisplacement)
    const bodyConfirmed = refCandle.close >= refCandle.open || refClose > lastHigh.price + minDisplacement * 0.5
    if (displacedAbove && bodyConfirmed && lastLow && prevLow && lastLow.price > prevLow.price) {
      bullPoints += 1.5
      reasons.push('Break of Structure (BOS) de alta validado: fechamento além do topo anterior com deslocamento mínimo e fundos ascendentes.')
      evidences.push({ label: 'BOS', value: 'BOS de alta (confirmado por fechamento)' })
    } else if (refClose > lastHigh.price && displacedAbove === false) {
      reasons.push('Rompimento acima do topo anterior sem deslocamento mínimo suficiente (não contado como BOS).')
      evidences.push({ label: 'BOS', value: 'Rompimento fraco (sem deslocamento mínimo)' })
    }
  }

  if (refClose !== undefined && refCandle && lastLow && prevLow) {
    // Bearish BOS: fechamento (não pavio) abaixo do fundo anterior + deslocamento mínimo
    const displacedBelow = refClose < (lastLow.price - minDisplacement)
    const bodyConfirmed = refCandle.close <= refCandle.open || refClose < lastLow.price - minDisplacement * 0.5
    if (displacedBelow && bodyConfirmed && lastHigh && prevHigh && lastHigh.price < prevHigh.price) {
      bearPoints += 1.5
      reasons.push('Break of Structure (BOS) de baixa validado: fechamento além do fundo anterior com deslocamento mínimo e topos descendentes.')
      evidences.push({ label: 'BOS', value: 'BOS de baixa (confirmado por fechamento)' })
    } else if (refClose < lastLow.price && displacedBelow === false) {
      reasons.push('Rompimento abaixo do fundo anterior sem deslocamento mínimo suficiente (não contado como BOS).')
      evidences.push({ label: 'BOS', value: 'Rompimento fraco (sem deslocamento mínimo)' })
    }
  }

  // CHoCH: break against previous bias (também exige deslocamento mínimo por fechamento)
  if (refClose !== undefined && refCandle && lastHigh && lastLow && prevHigh && prevLow) {
    const wasBull = prevLow.price < lastLow.price && prevHigh.price <= lastHigh.price
    const wasBear = prevHigh.price > lastHigh.price && prevLow.price >= lastLow.price
    const brokeDown = refClose < (prevLow.price - minDisplacement)
    const brokeUp = refClose > (prevHigh.price + minDisplacement)
    if (wasBull && brokeDown) {
      bearPoints += 1.5
      reasons.push('Change of Character (CHoCH) para baixa: fechamento além do fundo estrutural anterior com deslocamento mínimo.')
      evidences.push({ label: 'CHoCH', value: 'CHoCH para baixa (confirmado por fechamento)' })
    }
    if (wasBear && brokeUp) {
      bullPoints += 1.5
      reasons.push('Change of Character (CHoCH) para alta: fechamento além do topo estrutural anterior com deslocamento mínimo.')
      evidences.push({ label: 'CHoCH', value: 'CHoCH para alta (confirmado por fechamento)' })
    }
    if ((wasBull && refClose < prevLow.price && !brokeDown) || (wasBear && refClose > prevHigh.price && !brokeUp)) {
      reasons.push('Possível CHoCH sem deslocamento mínimo suficiente: tratado como alerta, não confirmação.')
    }
  }

  // False breakout check on last closed candle (mantém, mas com tolerância)
  if (referenceCandles.length >= 3 && lastHigh) {
    const c = referenceCandles[referenceCandles.length - 1]
    const p = referenceCandles[referenceCandles.length - 2]
    if (p.high > lastHigh.price + minDisplacement * 0.3 && c.close < lastHigh.price) {
      bearPoints += 0.8
      reasons.push('Possível falso rompimento acima da resistência (fechou de volta abaixo).')
      evidences.push({ label: 'Falso rompimento', value: 'Acima da resistência' })
    }
  }
  if (referenceCandles.length >= 3 && lastLow) {
    const c = referenceCandles[referenceCandles.length - 1]
    const p = referenceCandles[referenceCandles.length - 2]
    if (p.low < lastLow.price - minDisplacement * 0.3 && c.close > lastLow.price) {
      bullPoints += 0.8
      reasons.push('Possível falso rompimento abaixo do suporte (fechou de volta acima).')
      evidences.push({ label: 'Falso rompimento', value: 'Abaixo do suporte' })
    }
  }

  // 9.4: Reteste com pontuação de qualidade (toque + rejeição + confirmação)
  const retestTolerance = Math.max(tol * 0.9, priceRange * 0.01)
  const scoreRetest = (level: number, side: 'support' | 'resistance') => {
    const idx = referenceCandles.length - 1
    if (idx < 1) return null
    const c = referenceCandles[idx]
    const prevC = referenceCandles[idx - 1]
    const touched = Math.min(Math.abs(c.low - level), Math.abs(c.high - level), Math.abs(c.close - level)) <= retestTolerance || (c.low <= level + retestTolerance && c.high >= level - retestTolerance)
    if (!touched) return null

    const rejection = side === 'support'
      ? (c.lowerWick > c.body * 0.6 && c.close >= level - retestTolerance * 0.5)
      : (c.upperWick > c.body * 0.6 && c.close <= level + retestTolerance * 0.5)
    const confirmation = side === 'support'
      ? (c.close > c.open && c.close >= prevC.close)
      : (c.close < c.open && c.close <= prevC.close)
    const closeBackInside = side === 'support' ? c.close > level : c.close < level

    let quality = 0
    if (touched) quality += 35
    if (rejection) quality += 35
    if (confirmation) quality += 20
    if (closeBackInside) quality += 10
    quality = clamp(quality, 0, 100)

    const grade = quality >= 75 ? 'A' : quality >= 55 ? 'B' : 'C'
    return { quality, grade, touched, rejection, confirmation, closeBackInside }
  }

  if (support !== null) {
    const r = scoreRetest(support, 'support')
    if (r) {
      evidences.push({ label: 'Reteste de suporte', value: `Qualidade ${r.quality}/100 (${r.grade})`, detail: `toque=${r.touched ? 'sim' : 'não'} | rejeição=${r.rejection ? 'sim' : 'não'} | confirmação=${r.confirmation ? 'sim' : 'não'}` })
      if (r.quality >= 70) {
        bullPoints += 0.8
        reasons.push('Reteste de suporte válido (toque + rejeição + confirmação).')
      } else if (r.quality >= 50) {
        bullPoints += 0.35
        reasons.push('Reteste de suporte moderado (confirmação parcial).')
      } else {
        reasons.push('Reteste de suporte fraco (sem confirmação suficiente) — peso reduzido.')
      }
    } else {
      const dist = Math.abs(currentClose - support) / Math.max(priceRange, 0.0001)
      if (dist < 0.03) {
        reasons.push('Preço próximo ao suporte (possível região de reação), sem reteste confirmado.')
        evidences.push({ label: 'Proximidade do suporte', value: `${formatNum(dist * 100, 2)}% do range` })
      }
    }
  }

  if (resistance !== null) {
    const r = scoreRetest(resistance, 'resistance')
    if (r) {
      evidences.push({ label: 'Reteste de resistência', value: `Qualidade ${r.quality}/100 (${r.grade})`, detail: `toque=${r.touched ? 'sim' : 'não'} | rejeição=${r.rejection ? 'sim' : 'não'} | confirmação=${r.confirmation ? 'sim' : 'não'}` })
      if (r.quality >= 70) {
        bearPoints += 0.8
        reasons.push('Reteste de resistência válido (toque + rejeição + confirmação).')
      } else if (r.quality >= 50) {
        bearPoints += 0.35
        reasons.push('Reteste de resistência moderado (confirmação parcial).')
      } else {
        reasons.push('Reteste de resistência fraco (sem confirmação suficiente) — peso reduzido.')
      }
    } else {
      const dist = Math.abs(currentClose - resistance) / Math.max(priceRange, 0.0001)
      if (dist < 0.03) {
        reasons.push('Preço próximo à resistência (possível região de reação), sem reteste confirmado.')
        evidences.push({ label: 'Proximidade da resistência', value: `${formatNum(dist * 100, 2)}% do range` })
      }
    }
  }

  if (lastIsForming) {
    reasons.push('Último candle possivelmente em formação: rompimentos não foram tratados como confirmação definitiva.')
    missing.push('Confirmação do candle atual (possível candle em formação).')
  }

  // 9.6: Multi-timeframe estrutural (quando disponível)
  let mtfConflict: 'aligned' | 'conflict' | 'unknown' = 'unknown'
  if (options?.higherTFBias && options.higherTFBias !== 'WAIT') {
    const localBias = bullPoints > bearPoints + 0.5 ? 'CALL' : bearPoints > bullPoints + 0.5 ? 'PUT' : 'WAIT'
    if (localBias === 'WAIT') {
      mtfConflict = 'unknown'
      reasons.push(`MTF: viés local indefinido vs ${options.higherTFBias} (${options.higherTFStructureLabel ?? 'TF maior'}).`)
    } else if (localBias === options.higherTFBias) {
      mtfConflict = 'aligned'
      bullPoints += localBias === 'CALL' ? 0.3 : 0
      bearPoints += localBias === 'PUT' ? 0.3 : 0
      reasons.push(`MTF alinhado: estrutura local e ${options.higherTFStructureLabel ?? 'TF maior'} concordam (${options.higherTFBias}).`)
    } else {
      mtfConflict = 'conflict'
      reasons.push(`Conflito MTF: estrutura local (${localBias}) diverge do ${options.higherTFStructureLabel ?? 'TF maior'} (${options.higherTFBias}).`)
      evidences.push({ label: 'Conflito MTF', value: `Local ${localBias} x TF maior ${options.higherTFBias}` })
      missing.push('Conflito multi-timeframe estrutural (M1 vs M5/maior) sem resolução.')
    }
  } else {
    evidences.push({ label: 'MTF estrutural', value: 'Não disponível (análise em timeframe único)' })
  }

  // Visual indicator positions as complementary structural context (not a separate confirmation)
  if (visual) {
    const va = visual.emaAlignment
    const vb = visual.bollingerVisual
    const recognized = visual.indicators.filter(i => i.status !== 'NAO_IDENTIFICADO').length
    evidences.push({ label: 'Contexto visual de indicadores', value: `${recognized} indicador(es) reconhecido(s)` })
    if (va.priceAboveEma20 === true && va.priceAboveEma50 === true) {
      reasons.push('Visual: preço sustentado acima das EMAs (contexto estrutural comprador).')
      bullPoints += 0.2
    } else if (va.priceAboveEma20 === false && va.priceAboveEma50 === false) {
      reasons.push('Visual: preço sustentado abaixo das EMAs (contexto estrutural vendedor).')
      bearPoints += 0.2
    }
    if (vb.rejectionLower) { reasons.push('Visual: rejeição na banda inferior reforça zona de suporte/reação.'); bullPoints += 0.2 }
    if (vb.rejectionUpper) { reasons.push('Visual: rejeição na banda superior reforça zona de resistência/reação.'); bearPoints += 0.2 }
  }

  // === Classificação real de tendência provável + zonas Supply/Demand ===
  const trendInfo = classifyTrendProbable(candles, highs, lows, structureLabel, rangeDetected, tol, priceRange)
  const zoneInfo = detectSupplyDemandZones(candles, minPrice, maxPrice, isRelativeScale, tol)
  const chartFigures = detectChartPatterns(candles)
  const lastRef = candles[candles.length - 1]
  const nearSupForPatterns = support !== null && (lastRef.low <= support + tol || Math.abs(lastRef.close - support) <= tol * 1.5)
  const nearResForPatterns = resistance !== null && (lastRef.high >= resistance - tol || Math.abs(lastRef.close - resistance) <= tol * 1.5)
  const zoneSignal = confirmZoneSignal(candles, zoneInfo.zoneTouched, zoneInfo.touchedZone, {
    nearSupport: nearSupForPatterns,
    nearResistance: nearResForPatterns,
    trendUp: trendInfo.classification === 'ALTA_FORTE' || trendInfo.classification === 'PULLBACK_ALTA',
    trendDown: trendInfo.classification === 'BAIXA_FORTE' || trendInfo.classification === 'PULLBACK_BAIXA',
  })

  evidences.push({ label: 'Tendência provável', value: `${trendInfo.label} (${trendInfo.classification})`, detail: trendInfo.explanation })
  reasons.push(`Tendência provável: ${trendInfo.label}. ${trendInfo.explanation}`)

  // Pontuação adicional pela classificação de tendência
  switch (trendInfo.classification) {
    case 'ALTA_FORTE': bullPoints += 1.2; break
    case 'BAIXA_FORTE': bearPoints += 1.2; break
    case 'REVERSAO_FUNDO': bullPoints += 1.3; break
    case 'REVERSAO_TOPO': bearPoints += 1.3; break
    case 'PULLBACK_ALTA': bullPoints += 0.6; break
    case 'PULLBACK_BAIXA': bearPoints += 0.6; break
    default: break
  }

  if (zoneInfo.demandZones.length > 0) {
    evidences.push({ label: 'Zonas de Demanda', value: zoneInfo.demandZones.slice(0, 3).map((z) => `${z.label} [${z.patternType}, ${z.touches} toque(s)]`).join(' | ') })
  }
  if (zoneInfo.supplyZones.length > 0) {
    evidences.push({ label: 'Zonas de Supply', value: zoneInfo.supplyZones.slice(0, 3).map((z) => `${z.label} [${z.patternType}, ${z.touches} toque(s)]`).join(' | ') })
  }
  if (zoneSignal) {
    if (zoneSignal.direction === 'CALL') bullPoints += 1.9
    else bearPoints += 1.9
    reasons.push(`Sinal de reversão imediata: ${zoneSignal.explanation}`)
    evidences.push({ label: 'Gatilho em zona S/D', value: `${zoneSignal.patternLabel} → ${zoneSignal.direction} (score ${formatNum(zoneSignal.score, 2)})`, detail: zoneSignal.zoneLabel })
  } else if (zoneInfo.zoneTouched) {
    reasons.push(`Preço tocou ${zoneInfo.zoneTouched === 'supply' ? 'Zona de Supply' : 'Zona de Demanda'} sem padrão de confirmação suficiente (aguardar candle de confirmação).`)
    evidences.push({ label: 'Toque em zona S/D', value: `${zoneInfo.zoneTouched === 'supply' ? 'Supply' : 'Demanda'} (sem confirmação)` })
  }
  const trendExplanation = `${trendInfo.explanation}` +
    (zoneInfo.demandZones[0] ? ` Demanda de referência: ${zoneInfo.demandZones[0].label}.` : '') +
    (zoneInfo.supplyZones[0] ? ` Supply de referência: ${zoneInfo.supplyZones[0].label}.` : '')

  // Figuras gráficas (bandeiras, triângulos, cunhas, duplos, OCO/OCOI): confluência estrutural complementar.
  if (chartFigures.length > 0) {
    reasons.push(`Figuras gráficas: ${summarizeChartFigures(chartFigures).join('; ')}.`)
    evidences.push({ label: 'Figuras gráficas', value: chartFigures.map((f) => `${f.name} (${f.direction}, ${f.status})`).join(' | ') })
    if (!rangeDetected) {
      for (const fig of chartFigures) {
        const weight = fig.confirmed ? 0.45 : 0.18
        if (fig.direction === 'CALL') bullPoints += weight
        else bearPoints += weight
      }
      const aligned = chartFigures.find((f) => f.confirmed && f.direction === 'CALL')
      if (aligned && (zoneSignal?.direction === 'CALL' || trendInfo.classification === 'ALTA_FORTE' || trendInfo.classification === 'PULLBACK_ALTA')) bullPoints += 0.25
      const alignedBear = chartFigures.find((f) => f.confirmed && f.direction === 'PUT')
      if (alignedBear && (zoneSignal?.direction === 'PUT' || trendInfo.classification === 'BAIXA_FORTE' || trendInfo.classification === 'PULLBACK_BAIXA')) bearPoints += 0.25
    }
  }

  if (rangeDetected) {
    // range reduz convicção direcional
    reasons.push('Estrutura em RANGE: viés direcional reduzido; priorizar limites da caixa e confirmação.')
  }

  const diff = Math.abs(bullPoints - bearPoints)
  let direction: SpecialistResult['direction'] = 'WAIT'
  if (zoneSignal) {
    direction = zoneSignal.direction
    reasons.push(`Direção definida pelo gatilho de zona: ${zoneSignal.direction} (${zoneSignal.patternLabel}).`)
  } else if (rangeDetected && diff < 1.2 && trendInfo.classification !== 'REVERSAO_FUNDO' && trendInfo.classification !== 'REVERSAO_TOPO') {
    direction = 'WAIT'
    reasons.push('Range detectado sem rompimento confirmado: aguardar reação em suporte/resistência.')
  } else if (diff < 0.8) {
    direction = 'WAIT'
    reasons.push('Estrutura sem viés direcional claro.')
  } else if (bullPoints > bearPoints) {
    direction = 'CALL'
  } else {
    direction = 'PUT'
  }

  const dataQuality = clamp(Math.round((pivots.length >= 6 ? 90 : pivots.length >= 4 ? 72 : 48) - missing.length * 5 + (bestSupport && bestResistance ? 4 : 0)), 0, 100)
  const technicalConfidence = clamp(Math.round(44 + diff * 12 + (dataQuality - 50) * 0.15 - (rangeDetected ? 6 : 0) - (mtfConflict === 'conflict' ? 8 : 0)), 0, 92)

  const hasEnoughStructure = candles.length >= 5 && (pivots.length >= 3 || candles.length >= 8)
  return {
    support,
    resistance,
    supportLabel,
    resistanceLabel,
    pivots,
    structureLabel,
    rangeDetected,
    isRelativeScale,
    trendClassification: trendInfo.classification,
    trendProbable: trendInfo.label,
    trendExplanation,
    structureConflict: trendInfo.conflict,
    supplyZones: zoneInfo.supplyZones,
    demandZones: zoneInfo.demandZones,
    zoneSignal,
    zoneTouched: zoneInfo.zoneTouched,
    chartFigures,
    result: {
      id: 'structure',
      name: 'IA 06 — Estrutura de Mercado',
      role: 'Pivôs, HH/HL/LH/LL, BOS/CHoCH, tendência provável e zonas de S/R e Supply/Demand',
      status: hasEnoughStructure ? 'ok' : 'blocked',
      direction,
      technicalConfidence,
      dataQuality,
      evidences,
      missing,
      justification: reasons.join(' '),
      meta: {
        bullPoints,
        bearPoints,
        pivotCount: pivots.length,
        support,
        resistance,
        supportLabel,
        resistanceLabel,
        isRelativeScale,
        structureLabel,
        rangeDetected,
        minDisplacement,
        atr14,
        tolerance: tol,
        mtfConflict,
        higherTFBias: options?.higherTFBias ?? null,
        supportCluster: bestSupport ? { touches: bestSupport.touches, strength: bestSupport.strength, lastIndex: bestSupport.lastIndex } : null,
        resistanceCluster: bestResistance ? { touches: bestResistance.touches, strength: bestResistance.strength, lastIndex: bestResistance.lastIndex } : null,
        visualContext: visual?.emaAlignment ?? null,
        trendClassification: trendInfo.classification,
        trendProbable: trendInfo.label,
        trendExplanation,
        structureConflict: trendInfo.conflict,
        supplyZones: zoneInfo.supplyZones,
        demandZones: zoneInfo.demandZones,
        zoneSignal,
        zoneTouched: zoneInfo.zoneTouched,
        lastCandleZoneTouch: !!zoneInfo.zoneTouched,
        chartFigures,
        chartFiguresSummary: summarizeChartFigures(chartFigures),
      },
    },
  }
}
