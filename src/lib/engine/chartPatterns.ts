import type { Candle } from './types'
import { clamp, formatNum } from './utils'

/**
 * Reconhecimento de figuras gráficas (chart patterns) clássicas em candles.
 * Figuras de continuação: Bandeira de Alta/Baixa, Triângulo Ascendente/Descendente.
 * Figuras de reversão: Cunha Descendente/Ascendente, Fundo Duplo, Topo Duplo, OCOI, OCO.
 */

export type ChartFigureKind =
  | 'BULLISH_FLAG'
  | 'BEARISH_FLAG'
  | 'ASCENDING_TRIANGLE'
  | 'DESCENDING_TRIANGLE'
  | 'FALLING_WEDGE'
  | 'RISING_WEDGE'
  | 'DOUBLE_BOTTOM'
  | 'DOUBLE_TOP'
  | 'INVERSE_HEAD_SHOULDERS'
  | 'HEAD_SHOULDERS'

export interface ChartFigureMatch {
  kind: ChartFigureKind
  name: string
  nameEn: string
  direction: 'CALL' | 'PUT'
  category: 'bullish' | 'bearish'
  patternType: 'continuation' | 'reversal'
  confirmed: boolean
  status: 'confirmado' | 'em_formacao'
  /** Força relativa 0–1 usada para ordenar figuras. */
  strength: number
  /** Peso sugerido para confluência (0.8–1.6). */
  score: number
  /** Nível-chave (neckline/linha de rompimento) em escala do gráfico. */
  keyLevel: number | null
  description: string
  startIndex: number
  endIndex: number
}

interface SwingPoint {
  idx: number
  price: number
}

const avg = (xs: number[]): number => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0)

function bodyPct(c: Candle): number {
  return c.range > 0 ? c.body / c.range : 0
}

function isGreen(c: Candle): boolean {
  return c.color === 'green' || (c.color !== 'red' && c.close > c.open)
}

function isRed(c: Candle): boolean {
  return c.color === 'red' || (c.color !== 'green' && c.close < c.open)
}

/** Regressão linear simples y = a + b*x (x = índice relativo 0..). */
function fitLine(points: SwingPoint[]): { slope: number; intercept: number; maxResidual: number; meanResidual: number; baseX: number } | null {
  if (points.length < 2) return null
  const baseX = points[0].idx
  const xs = points.map((p) => p.idx - baseX)
  const ys = points.map((p) => p.price)
  const mx = avg(xs)
  const my = avg(ys)
  let num = 0
  let den = 0
  for (let i = 0; i < xs.length; i++) {
    num += (xs[i] - mx) * (ys[i] - my)
    den += (xs[i] - mx) ** 2
  }
  const slope = den > 1e-12 ? num / den : 0
  const intercept = my - slope * mx
  let maxResidual = 0
  let sumResidual = 0
  for (const p of points) {
    const r = Math.abs(p.price - (intercept + slope * (p.idx - baseX)))
    if (r > maxResidual) maxResidual = r
    sumResidual += r
  }
  return { slope, intercept, maxResidual, meanResidual: sumResidual / points.length, baseX }
}

function valueAt(line: { slope: number; intercept: number; baseX: number }, idx: number): number {
  return line.intercept + line.slope * (idx - line.baseX)
}

/** Pivôs fractais (janela 2) com tolerância a topos/fundos planos. */
function findSwingPoints(candles: Candle[], lookback: number): { highs: SwingPoint[]; lows: SwingPoint[] } {
  const n = candles.length
  const start = Math.max(0, n - lookback)
  const highs: SwingPoint[] = []
  const lows: SwingPoint[] = []
  for (let i = Math.max(start, 2); i <= n - 3; i++) {
    const c = candles[i]
    let isHigh = true
    let highStrict = false
    let isLow = true
    let lowStrict = false
    for (let j = i - 2; j <= i + 2; j++) {
      if (j === i) continue
      const o = candles[j]
      if (o.high > c.high) isHigh = false
      else if (o.high < c.high) highStrict = true
      if (o.low < c.low) isLow = false
      else if (o.low > c.low) lowStrict = true
    }
    if (isHigh && highStrict) {
      const last = highs[highs.length - 1]
      if (last && i - last.idx <= 1) {
        if (c.high > last.price) highs[highs.length - 1] = { idx: i, price: c.high }
      } else {
        highs.push({ idx: i, price: c.high })
      }
    }
    if (isLow && lowStrict) {
      const last = lows[lows.length - 1]
      if (last && i - last.idx <= 1) {
        if (c.low < last.price) lows[lows.length - 1] = { idx: i, price: c.low }
      } else {
        lows.push({ idx: i, price: c.low })
      }
    }
  }
  return { highs, lows }
}

type FigureInput = Omit<ChartFigureMatch, 'status' | 'score'> & { scoreBase?: number; score?: number }

function makeFigure(params: FigureInput): ChartFigureMatch {
  const { scoreBase, score: scoreIgnored, ...rest } = params
  const strength = clamp(params.strength, 0, 1)
  const base = scoreBase ?? scoreIgnored ?? 1.25
  return {
    ...rest,
    strength,
    score: Number((base * (0.78 + strength * 0.42)).toFixed(2)),
    status: params.confirmed ? 'confirmado' : 'em_formacao',
  }
}

// ============================================================================
// Bandeiras (flags)
// ============================================================================
function detectFlags(candles: Candle[], avgRange: number): ChartFigureMatch[] {
  const out: ChartFigureMatch[] = []
  const n = candles.length
  if (n < 12) return out
  const last = candles[n - 1]
  const lookback = Math.min(n - 1, 48)
  let bestBull: ChartFigureMatch | null = null
  let bestBear: ChartFigureMatch | null = null

  for (let consLen = 3; consLen <= Math.min(14, n - 6); consLen++) {
    const consStart = n - 1 - consLen
    const cons = candles.slice(consStart, n - 1)
    if (cons.length < 3) continue
    const consHigh = Math.max(...cons.map((c) => c.high))
    const consLow = Math.min(...cons.map((c) => c.low))
    const consRange = Math.max(consHigh - consLow, 1e-9)
    const consAvgBody = avg(cons.map((c) => c.body))
    const consAvgRange = avg(cons.map((c) => c.range))
    // Consolidação precisa ser compacta (corpos pequenos em relação ao impulso).
    if (consAvgBody > avgRange * 0.8) continue

    for (let poleLen = 3; poleLen <= Math.min(12, lookback - consLen); poleLen++) {
      const poleStart = n - 1 - consLen - poleLen
      if (poleStart < 0) continue
      const pole = candles.slice(poleStart, poleStart + poleLen)
      const pOpen = pole[0].open
      const pClose = pole[pole.length - 1].close
      const pMove = pClose - pOpen
      const absMove = Math.abs(pMove)
      if (absMove < Math.max(avgRange * 1.8, consRange * 1.5)) continue
      const greenCount = pole.filter(isGreen).length
      const redCount = pole.filter(isRed).length
      const bodyShare = pole.filter((c) => bodyPct(c) >= 0.4).length / pole.length
      if (bodyShare < 0.5) continue
      const poleHigh = Math.max(...pole.map((c) => c.high))
      const poleLow = Math.min(...pole.map((c) => c.low))
      const poleRange = Math.max(poleHigh - poleLow, 1e-9)
      const consMid = (consHigh + consLow) / 2
      // Retração máxima da bandeira em relação ao impulso.
      const retrace = Math.abs(consMid - pClose) / absMove

      if (pMove > 0 && greenCount / pole.length >= 0.6) {
        // Bandeira de alta: consolidação próxima ao topo do mastro, sem devolver > 50%.
        if (consLow < pOpen + absMove * 0.45) continue
        if (retrace > 0.55 || consRange > poleRange * 0.62) continue
        const breakout = last.close > consHigh + avgRange * 0.05 && isGreen(last)
        const stillNear = last.close >= consLow - avgRange * 0.5
        if (!breakout && !stillNear) continue
        const poleQuality = clamp(absMove / (avgRange * 5), 0.35, 0.9)
        const tightness = clamp(1 - consRange / Math.max(poleRange, 1e-9), 0.15, 0.95)
        const strength = clamp(poleQuality * 0.6 + tightness * 0.45, 0.2, 0.98)
        const fig = makeFigure({
          kind: 'BULLISH_FLAG',
          name: 'Bandeira de Alta',
          nameEn: 'Bullish Flag',
          direction: 'CALL',
          category: 'bullish',
          patternType: 'continuation',
          confirmed: breakout,
          strength,
          scoreBase: 1.35,
          score: 1.35,
          keyLevel: consHigh,
          description: `Mastro de alta de ${formatNum(pMove, 4)} seguido de consolidação compacta (${consLen} candles) próxima ao topo; ${breakout ? 'rompimento confirmado acima de ' + formatNum(consHigh, 4) : 'aguardando rompimento de ' + formatNum(consHigh, 4)}.`,
          startIndex: poleStart,
          endIndex: n - 1,
        })
        if (!bestBull || fig.strength > bestBull.strength || (fig.confirmed && !bestBull.confirmed)) bestBull = fig
      } else if (pMove < 0 && redCount / pole.length >= 0.6) {
        // Bandeira de baixa: consolidação próxima à base do mastro.
        if (consHigh > pOpen - absMove * 0.45) continue
        if (retrace > 0.55 || consRange > poleRange * 0.62) continue
        const breakout = last.close < consLow - avgRange * 0.05 && isRed(last)
        const stillNear = last.close <= consHigh + avgRange * 0.5
        if (!breakout && !stillNear) continue
        const poleQuality = clamp(absMove / (avgRange * 5), 0.35, 0.9)
        const tightness = clamp(1 - consRange / Math.max(poleRange, 1e-9), 0.15, 0.95)
        const strength = clamp(poleQuality * 0.6 + tightness * 0.45, 0.2, 0.98)
        const fig = makeFigure({
          kind: 'BEARISH_FLAG',
          name: 'Bandeira de Baixa',
          nameEn: 'Bearish Flag',
          direction: 'PUT',
          category: 'bearish',
          patternType: 'continuation',
          confirmed: breakout,
          strength,
          scoreBase: 1.35,
          score: 1.35,
          keyLevel: consLow,
          description: `Mastro de baixa de ${formatNum(Math.abs(pMove), 4)} seguido de consolidação compacta (${consLen} candles) próxima à base; ${breakout ? 'rompimento confirmado abaixo de ' + formatNum(consLow, 4) : 'aguardando rompimento de ' + formatNum(consLow, 4)}.`,
          startIndex: poleStart,
          endIndex: n - 1,
        })
        if (!bestBear || fig.strength > bestBear.strength || (fig.confirmed && !bestBear.confirmed)) bestBear = fig
      }
    }
  }
  if (bestBull) out.push(bestBull)
  if (bestBear) out.push(bestBear)
  return out
}

// ============================================================================
// Triângulos e cunhas (linhas de topos e fundos)
// ============================================================================
function detectTrianglesAndWedges(candles: Candle[], avgRange: number): ChartFigureMatch[] {
  const out: ChartFigureMatch[] = []
  const n = candles.length
  if (n < 14) return out
  const lookback = Math.min(n, 44)
  const startIdx = n - lookback
  const last = candles[n - 1]
  const { highs, lows } = findSwingPoints(candles, lookback)
  // Pontos recentes (a partir de ~60% da janela para priorizar a formação atual), fallback para todos.
  let recentHighs = highs.filter((p) => p.idx >= startIdx + Math.floor(lookback * 0.35))
  let recentLows = lows.filter((p) => p.idx >= startIdx + Math.floor(lookback * 0.35))
  if (recentHighs.length < 2) recentHighs = highs.slice(-3)
  if (recentLows.length < 2) recentLows = lows.slice(-3)
  if (recentHighs.length < 2 || recentLows.length < 2) return out
  recentHighs = recentHighs.slice(-4)
  recentLows = recentLows.slice(-4)

  const hLine = fitLine(recentHighs)
  const lLine = fitLine(recentLows)
  if (!hLine || !lLine) return out

  const xStart = Math.min(recentHighs[0].idx, recentLows[0].idx)
  const xEnd = n - 1
  const gapStart = valueAt(hLine, xStart) - valueAt(lLine, xStart)
  const gapEnd = valueAt(hLine, xEnd) - valueAt(lLine, xEnd)
  if (gapStart <= 0 || gapEnd <= 0) return out
  const converging = gapEnd < gapStart * 0.82
  // Resíduos das linhas em relação ao range médio (evita ajustar ruído sem estrutura).
  const residualOk = hLine.meanResidual <= avgRange * 0.95 && lLine.meanResidual <= avgRange * 0.95
  if (!residualOk) return out

  const sH = hLine.slope / avgRange
  const sL = lLine.slope / avgRange
  const span = Math.max(1, xEnd - xStart)

  const makeTriangleOrWedge = (
    kind: ChartFigureKind,
    name: string,
    nameEn: string,
    direction: 'CALL' | 'PUT',
    patternType: 'continuation' | 'reversal',
    confirmed: boolean,
    strength: number,
    keyLevel: number,
    description: string,
  ) => {
    const fig = makeFigure({
      kind, name, nameEn, direction,
      category: direction === 'CALL' ? 'bullish' : 'bearish',
      patternType, confirmed, strength, scoreBase: patternType === 'reversal' ? 1.45 : 1.4, score: 1.4,
      keyLevel, description, startIndex: xStart, endIndex: n - 1,
    })
    out.push(fig)
  }

  // Cunha descendente: topos e fundos descendentes, com topos caindo mais rápido (convergência) → CALL.
  if (converging && sH <= -0.05 && sL <= 0.01 && sH < sL - 0.035 && sL > sH * 0.45) {
    const confirmed = isGreen(last) && bodyPct(last) >= 0.25 && last.close > candles[Math.max(0, n - 3)].close
    const strength = clamp(0.45 + Math.abs(sH - sL) * 1.8 + (1 - gapEnd / gapStart) * 0.35, 0.3, 0.95)
    makeTriangleOrWedge(
      'FALLING_WEDGE', 'Cunha Descendente', 'Falling Wedge', 'CALL', 'reversal', confirmed, strength,
      valueAt(hLine, xEnd),
      `Topos e fundos descendentes convergindo (topos caindo mais rápido); compressão vendedora com reação compradora ${confirmed ? 'confirmada no candle atual' : 'em formação'}.`,
    )
  }

  // Cunha ascendente: topos e fundos ascendentes, com fundos subindo mais rápido (convergência) → PUT.
  if (converging && sL >= 0.05 && sH >= -0.01 && sL > sH + 0.035 && sH < sL * 0.65) {
    const confirmed = isRed(last) && bodyPct(last) >= 0.25 && last.close < candles[Math.max(0, n - 3)].close
    const strength = clamp(0.45 + Math.abs(sL - sH) * 1.8 + (1 - gapEnd / gapStart) * 0.35, 0.3, 0.95)
    makeTriangleOrWedge(
      'RISING_WEDGE', 'Cunha Ascendente', 'Rising Wedge', 'PUT', 'reversal', confirmed, strength,
      valueAt(lLine, xEnd),
      `Topos e fundos ascendentes convergindo (fundos subindo mais rápido); avanço perde força ${confirmed ? 'e candle atual confirma pressão vendedora' : '— reversão em formação'}.`,
    )
  }

  // Triângulo ascendente: resistência horizontal + fundos ascendentes → CALL.
  if (sL >= 0.055 && Math.abs(sH) <= 0.075 && gapEnd < gapStart * 0.9) {
    const resistance = Math.max(valueAt(hLine, xEnd), valueAt(hLine, xStart))
    const confirmed = last.close > resistance + avgRange * 0.03
    const strength = clamp(0.45 + sL * 2.2 + (1 - gapEnd / gapStart) * 0.35, 0.3, 0.95)
    makeTriangleOrWedge(
      'ASCENDING_TRIANGLE', 'Triângulo Ascendente', 'Ascending Triangle', 'CALL', 'continuation', confirmed, strength,
      resistance,
      `Topos achatados em resistência (~${formatNum(resistance, 4)}) com fundos ascendentes; ${confirmed ? 'rompimento confirmado' : 'compressão compradora aguardando rompimento'}.`,
    )
  }

  // Triângulo descendente: suporte horizontal + topos descendentes → PUT.
  if (sH <= -0.055 && Math.abs(sL) <= 0.075 && gapEnd < gapStart * 0.9) {
    const support = Math.min(valueAt(lLine, xEnd), valueAt(lLine, xStart))
    const confirmed = last.close < support - avgRange * 0.03
    const strength = clamp(0.45 + Math.abs(sH) * 2.2 + (1 - gapEnd / gapStart) * 0.35, 0.3, 0.95)
    makeTriangleOrWedge(
      'DESCENDING_TRIANGLE', 'Triângulo Descendente', 'Descending Triangle', 'PUT', 'continuation', confirmed, strength,
      support,
      `Fundos achatados em suporte (~${formatNum(support, 4)}) com topos descendentes; ${confirmed ? 'rompimento confirmado' : 'compressão vendedora aguardando rompimento'}.`,
    )
  }

  // Mantém no máximo uma figura por família (triângulo/cunha) para evitar duplicidade.
  const seen = new Set<string>()
  const dedup: ChartFigureMatch[] = []
  for (const f of out.sort((a, b) => Number(b.confirmed) - Number(a.confirmed) || b.strength - a.strength)) {
    if (seen.has(f.kind)) continue
    // Cunha e triângulo podem coexistir por engano; prioriza a mais forte/confirmada.
    const sameDirFamily = dedup.find((d) => d.direction === f.direction && ((d.kind.includes('WEDGE') && f.kind.includes('TRIANGLE')) || (d.kind.includes('TRIANGLE') && f.kind.includes('WEDGE'))))
    if (sameDirFamily) continue
    seen.add(f.kind)
    dedup.push(f)
  }
  void span
  return dedup
}

// ============================================================================
// Figuras de reversão por pivôs (Fundo/Topo Duplo, OCOI/OCO)
// ============================================================================
function detectDoublePatterns(candles: Candle[], avgRange: number): ChartFigureMatch[] {
  const out: ChartFigureMatch[] = []
  const n = candles.length
  if (n < 14) return out
  const lookback = Math.min(n, 64)
  const { highs, lows } = findSwingPoints(candles, lookback)
  const last = candles[n - 1]
  const lastIdx = n - 1

  // Fundo Duplo (W)
  let bestBottom: ChartFigureMatch | null = null
  for (let a = 0; a < lows.length; a++) {
    for (let b = a + 1; b < lows.length; b++) {
      const l1 = lows[a]
      const l2 = lows[b]
      const sep = l2.idx - l1.idx
      if (sep < 4 || sep > 36) continue
      if (lastIdx - l2.idx > 28) continue
      const diff = Math.abs(l1.price - l2.price)
      const tol = Math.max(avgRange * 1.1, (l1.price + l2.price) * 0.5 * 0.025)
      if (diff > tol) continue
      let neckline = -Infinity
      for (let k = l1.idx + 1; k < l2.idx; k++) if (candles[k].high > neckline) neckline = candles[k].high
      if (!Number.isFinite(neckline)) continue
      const avgLow = (l1.price + l2.price) / 2
      const depth = neckline - avgLow
      if (depth < avgRange * 2.0) continue
      // Preço não pode ter rompido o fundo com folga após o 2º toque.
      let minAfter = Infinity
      for (let k = l2.idx; k <= lastIdx; k++) if (candles[k].low < minAfter) minAfter = candles[k].low
      if (minAfter < avgLow - Math.max(avgRange * 0.9, depth * 0.25)) continue
      // Maturidade: precisa estar acima do fundo e próxima/acima da neckline.
      if (last.close < avgLow + depth * 0.35) continue
      const confirmed = last.close > neckline + avgRange * 0.05
      const similarity = 1 - diff / Math.max(tol, 1e-9)
      const strength = clamp(0.35 + similarity * 0.25 + clamp(depth / (avgRange * 5), 0, 0.4), 0.25, 0.95)
      const fig = makeFigure({
        kind: 'DOUBLE_BOTTOM',
        name: 'Fundo Duplo',
        nameEn: 'Double Bottom',
        direction: 'CALL',
        category: 'bullish',
        patternType: 'reversal',
        confirmed,
        strength,
        scoreBase: 1.45,
        score: 1.45,
        keyLevel: neckline,
        description: `Dois fundos equivalentes (~${formatNum(avgLow, 4)}) com pico intermediário (neckline ${formatNum(neckline, 4)}); ${confirmed ? 'rompimento confirmado da neckline' : 'reversão em formação, aguardando rompimento da neckline'}.`,
        startIndex: l1.idx,
        endIndex: lastIdx,
      })
      if (!bestBottom || fig.strength > bestBottom.strength || (fig.confirmed && !bestBottom.confirmed)) bestBottom = fig
    }
  }
  if (bestBottom) out.push(bestBottom)

  // Topo Duplo (M)
  let bestTop: ChartFigureMatch | null = null
  for (let a = 0; a < highs.length; a++) {
    for (let b = a + 1; b < highs.length; b++) {
      const h1 = highs[a]
      const h2 = highs[b]
      const sep = h2.idx - h1.idx
      if (sep < 4 || sep > 36) continue
      if (lastIdx - h2.idx > 28) continue
      const diff = Math.abs(h1.price - h2.price)
      const tol = Math.max(avgRange * 1.1, (h1.price + h2.price) * 0.5 * 0.025)
      if (diff > tol) continue
      let neckline = Infinity
      for (let k = h1.idx + 1; k < h2.idx; k++) if (candles[k].low < neckline) neckline = candles[k].low
      if (!Number.isFinite(neckline)) continue
      const avgHigh = (h1.price + h2.price) / 2
      const depth = avgHigh - neckline
      if (depth < avgRange * 2.0) continue
      let maxAfter = -Infinity
      for (let k = h2.idx; k <= lastIdx; k++) if (candles[k].high > maxAfter) maxAfter = candles[k].high
      if (maxAfter > avgHigh + Math.max(avgRange * 0.9, depth * 0.25)) continue
      if (last.close > avgHigh - depth * 0.35) continue
      const confirmed = last.close < neckline - avgRange * 0.05
      const similarity = 1 - diff / Math.max(tol, 1e-9)
      const strength = clamp(0.35 + similarity * 0.25 + clamp(depth / (avgRange * 5), 0, 0.4), 0.25, 0.95)
      const fig = makeFigure({
        kind: 'DOUBLE_TOP',
        name: 'Topo Duplo',
        nameEn: 'Double Top',
        direction: 'PUT',
        category: 'bearish',
        patternType: 'reversal',
        confirmed,
        strength,
        scoreBase: 1.45,
        score: 1.45,
        keyLevel: neckline,
        description: `Dois topos equivalentes (~${formatNum(avgHigh, 4)}) com vale intermediário (neckline ${formatNum(neckline, 4)}); ${confirmed ? 'rompimento confirmado da neckline' : 'reversão em formação, aguardando perda da neckline'}.`,
        startIndex: h1.idx,
        endIndex: lastIdx,
      })
      if (!bestTop || fig.strength > bestTop.strength || (fig.confirmed && !bestTop.confirmed)) bestTop = fig
    }
  }
  if (bestTop) out.push(bestTop)
  return out
}

function detectHeadShoulders(candles: Candle[], avgRange: number): ChartFigureMatch[] {
  const out: ChartFigureMatch[] = []
  const n = candles.length
  if (n < 20) return out
  const lookback = Math.min(n, 72)
  const { highs, lows } = findSwingPoints(candles, lookback)
  const last = candles[n - 1]
  const lastIdx = n - 1

  const pickTriple = <T extends SwingPoint>(pts: T[], isHead: (a: T, b: T, c: T) => boolean): [T, T, T] | null => {
    if (pts.length < 3) return null
    const recent = pts.slice(-5)
    let best: [T, T, T] | null = null
    let bestScore = -Infinity
    for (let i = 0; i < recent.length - 2; i++) {
      for (let j = i + 1; j < recent.length - 1; j++) {
        for (let k = j + 1; k < recent.length; k++) {
          const a = recent[i], b = recent[j], c = recent[k]
          if (b.idx - a.idx < 4 || c.idx - b.idx < 4) continue
          if (lastIdx - c.idx > 30) continue
          if (!isHead(a, b, c)) continue
          const shoulderDiff = Math.abs(a.price - c.price)
          const tol = Math.max(avgRange * 1.5, Math.max(Math.abs(b.price - a.price), 1e-9) * 0.45)
          if (shoulderDiff > tol) continue
          const sc = Math.abs(b.price - a.price) + Math.abs(b.price - c.price) - shoulderDiff * 0.8
          if (sc > bestScore) { bestScore = sc; best = [a, b, c] }
        }
      }
    }
    return best
  }

  // OCO (Head and Shoulders) — topos: ombro esquerdo, cabeça mais alta, ombro direito.
  const topTriple = pickTriple(highs, (a, b, c) => b.price > a.price + avgRange * 0.9 && b.price > c.price + avgRange * 0.9 && Math.abs(a.price - c.price) <= avgRange * 2.2)
  if (topTriple) {
    const [ls, head, rs] = topTriple
    let n1 = Infinity, n2 = Infinity
    for (let k = ls.idx + 1; k < head.idx; k++) if (candles[k].low < n1) n1 = candles[k].low
    for (let k = head.idx + 1; k < rs.idx; k++) if (candles[k].low < n2) n2 = candles[k].low
    if (Number.isFinite(n1) && Number.isFinite(n2)) {
      const neckline = (n1 + n2) / 2
      const headHeight = head.price - neckline
      const shoulderAvg = (ls.price + rs.price) / 2
      let maxAfter = -Infinity
      for (let k = rs.idx; k <= lastIdx; k++) if (candles[k].high > maxAfter) maxAfter = candles[k].high
      const invalidated = maxAfter > rs.price + avgRange * 1.3 || last.close > shoulderAvg + avgRange * 0.5
      if (!invalidated && headHeight >= avgRange * 2.0 && last.close < shoulderAvg - avgRange * 0.3) {
        const confirmed = last.close < neckline - avgRange * 0.05
        const sym = 1 - Math.abs(ls.price - rs.price) / Math.max(avgRange * 2.2, 1e-9)
        const strength = clamp(0.4 + clamp(headHeight / (avgRange * 6), 0, 0.35) + sym * 0.2, 0.25, 0.96)
        out.push(makeFigure({
          kind: 'HEAD_SHOULDERS',
          name: 'OCO (Ombro-Cabeça-Ombro)',
          nameEn: 'Head and Shoulders',
          direction: 'PUT',
          category: 'bearish',
          patternType: 'reversal',
          confirmed,
          strength,
          scoreBase: 1.5,
          score: 1.5,
          keyLevel: neckline,
          description: `Ombro esquerdo (~${formatNum(ls.price, 4)}), cabeça mais alta (~${formatNum(head.price, 4)}) e ombro direito (~${formatNum(rs.price, 4)}); ${confirmed ? 'neckline perdida, reversão confirmada' : 'aguardando perda da neckline ' + formatNum(neckline, 4)}.`,
          startIndex: ls.idx,
          endIndex: lastIdx,
        }))
      }
    }
  }

  // OCOI (Inverse Head and Shoulders) — fundos: ombro esquerdo, cabeça mais baixa, ombro direito.
  const bottomTriple = pickTriple(lows, (a, b, c) => b.price < a.price - avgRange * 0.9 && b.price < c.price - avgRange * 0.9 && Math.abs(a.price - c.price) <= avgRange * 2.2)
  if (bottomTriple) {
    const [ls, head, rs] = bottomTriple
    let n1 = -Infinity, n2 = -Infinity
    for (let k = ls.idx + 1; k < head.idx; k++) if (candles[k].high > n1) n1 = candles[k].high
    for (let k = head.idx + 1; k < rs.idx; k++) if (candles[k].high > n2) n2 = candles[k].high
    if (Number.isFinite(n1) && Number.isFinite(n2)) {
      const neckline = (n1 + n2) / 2
      const headDepth = neckline - head.price
      const shoulderAvg = (ls.price + rs.price) / 2
      let minAfter = Infinity
      for (let k = rs.idx; k <= lastIdx; k++) if (candles[k].low < minAfter) minAfter = candles[k].low
      const invalidated = minAfter < rs.price - avgRange * 1.3 || last.close < shoulderAvg - avgRange * 0.5
      if (!invalidated && headDepth >= avgRange * 2.0 && last.close > shoulderAvg + avgRange * 0.3) {
        const confirmed = last.close > neckline + avgRange * 0.05
        const sym = 1 - Math.abs(ls.price - rs.price) / Math.max(avgRange * 2.2, 1e-9)
        const strength = clamp(0.4 + clamp(headDepth / (avgRange * 6), 0, 0.35) + sym * 0.2, 0.25, 0.96)
        out.push(makeFigure({
          kind: 'INVERSE_HEAD_SHOULDERS',
          name: 'OCOI (Ombro-Cabeça-Ombro Invertido)',
          nameEn: 'Inverse Head and Shoulders',
          direction: 'CALL',
          category: 'bullish',
          patternType: 'reversal',
          confirmed,
          strength,
          scoreBase: 1.5,
          score: 1.5,
          keyLevel: neckline,
          description: `Ombro esquerdo (~${formatNum(ls.price, 4)}), cabeça mais baixa (~${formatNum(head.price, 4)}) e ombro direito (~${formatNum(rs.price, 4)}); ${confirmed ? 'neckline rompida, reversão confirmada' : 'aguardando rompimento da neckline ' + formatNum(neckline, 4)}.`,
          startIndex: ls.idx,
          endIndex: lastIdx,
        }))
      }
    }
  }
  return out
}

/**
 * Detecta figuras gráficas clássicas no trecho recente do gráfico.
 * Retorna apenas as figuras mais fortes (até 4), ordenadas por confirmação/força.
 */
export function detectChartPatterns(candles: Candle[]): ChartFigureMatch[] {
  const n = candles.length
  if (n < 12) return []
  const recent = candles.slice(-Math.min(n, 72))
  const avgRange = avg(recent.slice(-20).map((c) => c.range)) || 0.0001
  const all: ChartFigureMatch[] = [
    ...detectFlags(candles, avgRange),
    ...detectTrianglesAndWedges(candles, avgRange),
    ...detectDoublePatterns(candles, avgRange),
    ...detectHeadShoulders(candles, avgRange),
  ]
  if (all.length === 0) return []
  // Ordena: confirmadas primeiro, maior score/força; limita 4 e evita direções opostas duplicadas no topo.
  const sorted = all.sort((a, b) => Number(b.confirmed) - Number(a.confirmed) || b.score - a.score || b.strength - a.strength)
  const picked: ChartFigureMatch[] = []
  for (const f of sorted) {
    if (picked.length >= 4) break
    // Evita duas figuras do mesmo tipo com direções opostas.
    if (picked.some((p) => p.kind === f.kind && p.direction !== f.direction)) continue
    picked.push(f)
  }
  return picked
}

/** Resumo textual curto das figuras detectadas para diagnóstico/UI. */
export function summarizeChartFigures(figures: ChartFigureMatch[]): string[] {
  return figures.map((f) => `${f.name} (${f.direction}, ${f.status === 'confirmado' ? 'confirmada' : 'em formação'})`)
}
