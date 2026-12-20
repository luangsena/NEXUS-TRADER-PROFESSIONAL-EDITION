/**
 * Local technical indicator calculations (pure JS/TS, no dependencies).
 *
 * The API shape is intentionally simple and compatible with common ta.js usage.
 * Reference project (MIT): https://github.com/Bitvested/ta.js
 * This module is an independent implementation for transparency/auditability.
 *
 * CONVENÃ‡Ã•ES NUMÃ‰RICAS (Parte 2 / 4.3)
 * - stdDev: POPULACIONAL (divide por N). Isso Ã© consistente com Bollinger clÃ¡ssico
 *   em muitas implementaÃ§Ãµes de trading (incluindo ta.js). Difere levemente do
 *   desvio-padrÃ£o amostral (N-1). A diferenÃ§a Ã© pequena para N>=20.
 * - SMA: mÃ©dia aritmÃ©tica simples da janela.
 * - EMA: semente = SMA(period) no primeiro valor vÃ¡lido; k = 2/(period+1).
 * - RSI: Wilder smoothing (mÃ©dia exponencial de ganhos/perdas com alpha=1/period).
 * - ATR: Wilder smoothing do True Range (mesma fÃ³rmula do RSI smoothing).
 * - ADX: Wilder smoothing (DM/TR) com DX mÃ©dio no perÃ­odo.
 * - MACD: EMA(fast) - EMA(slow), signal = EMA(macdLine, signalPeriod).
 * - Bollinger: middle=SMA(period), upper/lower = middle Â± mult*stdDev(pop).
 * - Stochastic: %K = (close-LL)/(HH-LL)*100, suavizado por SMA(smoothK), %D = SMA(%K,smoothD).
 * - CCI: (TP - SMA(TP)) / (0.015 * meanDeviation).
 * - Williams %R: ((HH - close)/(HH-LL)) * -100.
 * - VWAP/OBV aqui sÃ£o PROXIES (sem volume real da corretora): ver nomes/funÃ§Ãµes *Proxy.
 *
 * PARÃ‚METROS PADRÃƒO
 * - RSI: 14 (tambÃ©m 7 para curto prazo no motor)
 * - Bollinger: period=20, mult=2
 * - MACD: fast=12, slow=26, signal=9
 * - Stochastic: period=14, smoothK=3, smoothD=3
 * - ATR: 14 | ADX: 14 | CCI: 20 | Williams %R: 14
 */

import { avg, stdDev, sum } from './utils'

export function sma(values: number[], period: number): Array<number | null> {
  const out: Array<number | null> = Array(values.length).fill(null)
  if (period <= 0) return out
  for (let i = period - 1; i < values.length; i++) {
    const slice = values.slice(i - period + 1, i + 1)
    out[i] = avg(slice)
  }
  return out
}

export function ema(values: number[], period: number): Array<number | null> {
  const out: Array<number | null> = Array(values.length).fill(null)
  if (period <= 0 || values.length < period) return out
  const k = 2 / (period + 1)
  let prev = avg(values.slice(0, period))
  out[period - 1] = prev
  for (let i = period; i < values.length; i++) {
    prev = values[i] * k + prev * (1 - k)
    out[i] = prev
  }
  return out
}

export function rsi(values: number[], period = 14): Array<number | null> {
  const out: Array<number | null> = Array(values.length).fill(null)
  if (values.length < period + 1 || period <= 0) return out

  let gain = 0
  let loss = 0
  for (let i = 1; i <= period; i++) {
    const diff = values[i] - values[i - 1]
    if (diff >= 0) gain += diff
    else loss -= diff
  }
  let avgGain = gain / period
  let avgLoss = loss / period
  out[period] = calcRsi(avgGain, avgLoss)

  for (let i = period + 1; i < values.length; i++) {
    const diff = values[i] - values[i - 1]
    const g = diff > 0 ? diff : 0
    const l = diff < 0 ? -diff : 0
    avgGain = (avgGain * (period - 1) + g) / period
    avgLoss = (avgLoss * (period - 1) + l) / period
    out[i] = calcRsi(avgGain, avgLoss)
  }
  return out
}

function calcRsi(avgGain: number, avgLoss: number): number {
  if (avgLoss === 0 && avgGain === 0) return 50
  if (avgLoss === 0) return 100
  const rs = avgGain / avgLoss
  return 100 - 100 / (1 + rs)
}

export interface BollingerValue {
  upper: number
  middle: number
  lower: number
  bandwidth: number
  percentB: number
  stdDev: number
}

export function bollingerBands(values: number[], period = 20, mult = 2): Array<BollingerValue | null> {
  const out: Array<BollingerValue | null> = Array(values.length).fill(null)
  if (period <= 0 || values.length < period) return out
  for (let i = period - 1; i < values.length; i++) {
    const slice = values.slice(i - period + 1, i + 1)
    const middle = avg(slice)
    const sd = stdDev(slice)
    const upper = middle + mult * sd
    const lower = middle - mult * sd
    const bandwidth = middle === 0 ? 0 : ((upper - lower) / middle) * 100
    const denom = upper - lower
    const percentB = denom === 0 ? 0.5 : (values[i] - lower) / denom
    out[i] = { upper, middle, lower, bandwidth, percentB, stdDev: sd }
  }
  return out
}

export function trueRange(highs: number[], lows: number[], closes: number[]): number[] {
  const out: number[] = []
  for (let i = 0; i < highs.length; i++) {
    if (i === 0) {
      out.push(highs[i] - lows[i])
      continue
    }
    const hl = highs[i] - lows[i]
    const hc = Math.abs(highs[i] - closes[i - 1])
    const lc = Math.abs(lows[i] - closes[i - 1])
    out.push(Math.max(hl, hc, lc))
  }
  return out
}

export function atr(highs: number[], lows: number[], closes: number[], period = 14): Array<number | null> {
  const tr = trueRange(highs, lows, closes)
  const out: Array<number | null> = Array(tr.length).fill(null)
  if (tr.length < period) return out
  let prev = avg(tr.slice(0, period))
  out[period - 1] = prev
  for (let i = period; i < tr.length; i++) {
    prev = (prev * (period - 1) + tr[i]) / period
    out[i] = prev
  }
  return out
}

export function adx(highs: number[], lows: number[], closes: number[], period = 14): Array<number | null> {
  const len = highs.length
  const out: Array<number | null> = Array(len).fill(null)
  if (len < period * 2) return out

  const plusDM: number[] = [0]
  const minusDM: number[] = [0]
  for (let i = 1; i < len; i++) {
    const upMove = highs[i] - highs[i - 1]
    const downMove = lows[i - 1] - lows[i]
    plusDM.push(upMove > downMove && upMove > 0 ? upMove : 0)
    minusDM.push(downMove > upMove && downMove > 0 ? downMove : 0)
  }

  const tr = trueRange(highs, lows, closes)
  let trSmooth = sum(tr.slice(1, period + 1))
  let plusSmooth = sum(plusDM.slice(1, period + 1))
  let minusSmooth = sum(minusDM.slice(1, period + 1))
  const dxValues: number[] = []

  for (let i = period + 1; i < len; i++) {
    trSmooth = trSmooth - trSmooth / period + tr[i]
    plusSmooth = plusSmooth - plusSmooth / period + plusDM[i]
    minusSmooth = minusSmooth - minusSmooth / period + minusDM[i]
    const plusDI = trSmooth === 0 ? 0 : (100 * plusSmooth) / trSmooth
    const minusDI = trSmooth === 0 ? 0 : (100 * minusSmooth) / trSmooth
    const denom = plusDI + minusDI
    const dx = denom === 0 ? 0 : (100 * Math.abs(plusDI - minusDI)) / denom
    dxValues.push(dx)
    if (dxValues.length >= period) {
      const slice = dxValues.slice(-period)
      out[i] = avg(slice)
    }
  }
  return out
}

export function slope(values: Array<number | null>, lookback = 3): number | null {
  const valid: { x: number; y: number }[] = []
  for (let i = Math.max(0, values.length - lookback); i < values.length; i++) {
    const v = values[i]
    if (v !== null && Number.isFinite(v)) valid.push({ x: i, y: v })
  }
  if (valid.length < 2) return null
  const n = valid.length
  const meanX = avg(valid.map((p) => p.x))
  const meanY = avg(valid.map((p) => p.y))
  let num = 0
  let den = 0
  for (const p of valid) {
    num += (p.x - meanX) * (p.y - meanY)
    den += (p.x - meanX) ** 2
  }
  if (den === 0) return 0
  return num / den
}

export function lastValue(values: Array<number | null>): number | null {
  for (let i = values.length - 1; i >= 0; i--) {
    const v = values[i]
    if (v !== null && Number.isFinite(v)) return v
  }
  return null
}

export function prevValue(values: Array<number | null>, lookback = 1): number | null {
  let seen = 0
  for (let i = values.length - 1; i >= 0; i--) {
    const v = values[i]
    if (v !== null && Number.isFinite(v)) {
      if (seen === lookback) return v
      seen++
    }
  }
  return null
}

export function highest(values: number[], period: number): number | null {
  if (values.length < period) return null
  return Math.max(...values.slice(-period))
}

export function lowest(values: number[], period: number): number | null {
  if (values.length < period) return null
  return Math.min(...values.slice(-period))
}

export function linearRegressionSlope(values: number[], period: number): number | null {
  if (values.length < period || period < 2) return null
  const slice = values.slice(-period)
  const n = slice.length
  const meanX = (n - 1) / 2
  const meanY = avg(slice)
  let num = 0
  let den = 0
  for (let i = 0; i < n; i++) {
    num += (i - meanX) * (slice[i] - meanY)
    den += (i - meanX) ** 2
  }
  if (den === 0) return 0
  return num / den
}

export interface MacdPoint {
  macd: number
  signal: number
  histogram: number
}

export function macd(
  values: number[],
  fastPeriod = 12,
  slowPeriod = 26,
  signalPeriod = 9,
): Array<MacdPoint | null> {
  const out: Array<MacdPoint | null> = Array(values.length).fill(null)
  if (values.length < slowPeriod + signalPeriod) return out
  const fast = ema(values, fastPeriod)
  const slow = ema(values, slowPeriod)
  const macdLine: Array<number | null> = Array(values.length).fill(null)
  for (let i = 0; i < values.length; i++) {
    const f = fast[i]
    const s = slow[i]
    if (f === null || s === null) continue
    macdLine[i] = f - s
  }
  // signal line is EMA of macdLine values (only valid ones)
  const validMacd: number[] = []
  const validIdx: number[] = []
  for (let i = 0; i < macdLine.length; i++) {
    if (macdLine[i] !== null) {
      validMacd.push(macdLine[i] as number)
      validIdx.push(i)
    }
  }
  if (validMacd.length < signalPeriod) return out
  const signalEma = ema(validMacd, signalPeriod)
  for (let j = 0; j < validIdx.length; j++) {
    const sig = signalEma[j]
    const m = validMacd[j]
    if (sig === null) continue
    out[validIdx[j]] = { macd: m, signal: sig, histogram: m - sig }
  }
  return out
}

export interface StochasticPoint {
  k: number
  d: number
}

export function stochastic(
  highs: number[],
  lows: number[],
  closes: number[],
  period = 14,
  smoothK = 3,
  smoothD = 3,
): Array<StochasticPoint | null> {
  const out: Array<StochasticPoint | null> = Array(closes.length).fill(null)
  if (closes.length < period) return out
  const rawK: Array<number | null> = Array(closes.length).fill(null)
  for (let i = period - 1; i < closes.length; i++) {
    let hh = -Infinity
    let ll = Infinity
    for (let j = i - period + 1; j <= i; j++) {
      if (highs[j] > hh) hh = highs[j]
      if (lows[j] < ll) ll = lows[j]
    }
    const denom = hh - ll
    rawK[i] = denom === 0 ? 50 : ((closes[i] - ll) / denom) * 100
  }
  // smooth K
  const kSmoothed: Array<number | null> = Array(closes.length).fill(null)
  for (let i = 0; i < rawK.length; i++) {
    if (i < smoothK - 1) continue
    const window: number[] = []
    for (let j = i - smoothK + 1; j <= i; j++) {
      const v = rawK[j]
      if (v === null) { window.length = 0; break }
      window.push(v)
    }
    if (window.length === smoothK) kSmoothed[i] = avg(window)
  }
  // D is SMA of K
  for (let i = 0; i < kSmoothed.length; i++) {
    if (i < smoothD - 1) continue
    const window: number[] = []
    for (let j = i - smoothD + 1; j <= i; j++) {
      const v = kSmoothed[j]
      if (v === null) { window.length = 0; break }
      window.push(v)
    }
    if (window.length === smoothD && kSmoothed[i] !== null) {
      out[i] = { k: kSmoothed[i] as number, d: avg(window) }
    }
  }
  return out
}

export function roc(values: number[], period = 5): Array<number | null> {
  const out: Array<number | null> = Array(values.length).fill(null)
  for (let i = period; i < values.length; i++) {
    const base = values[i - period]
    if (base === 0) { out[i] = 0; continue }
    out[i] = ((values[i] - base) / Math.abs(base)) * 100
  }
  return out
}

export function momentum(values: number[], period = 10): Array<number | null> {
  const out: Array<number | null> = Array(values.length).fill(null)
  for (let i = period; i < values.length; i++) {
    out[i] = values[i] - values[i - period]
  }
  return out
}

export function highestIndex(values: number[], period: number): number | null {
  if (values.length < period) return null
  const slice = values.slice(-period)
  let max = -Infinity
  let idx = -1
  for (let i = 0; i < slice.length; i++) {
    if (slice[i] >= max) { max = slice[i]; idx = i }
  }
  return idx
}

export function lowestIndex(values: number[], period: number): number | null {
  if (values.length < period) return null
  const slice = values.slice(-period)
  let min = Infinity
  let idx = -1
  for (let i = 0; i < slice.length; i++) {
    if (slice[i] <= min) { min = slice[i]; idx = i }
  }
  return idx
}

export function smaValues(values: number[], period: number): Array<number | null> {
  return sma(values, period)
}

export function cci(highs: number[], lows: number[], closes: number[], period = 20): Array<number | null> {
  const out: Array<number | null> = Array(closes.length).fill(null)
  if (closes.length < period) return out
  const tp = closes.map((c, i) => (highs[i] + lows[i] + c) / 3)
  for (let i = period - 1; i < closes.length; i++) {
    const slice = tp.slice(i - period + 1, i + 1)
    const mean = avg(slice)
    const meanDev = avg(slice.map((v) => Math.abs(v - mean)))
    out[i] = meanDev === 0 ? 0 : (tp[i] - mean) / (0.015 * meanDev)
  }
  return out
}

export function williamsR(highs: number[], lows: number[], closes: number[], period = 14): Array<number | null> {
  const out: Array<number | null> = Array(closes.length).fill(null)
  if (closes.length < period) return out
  for (let i = period - 1; i < closes.length; i++) {
    let hh = -Infinity
    let ll = Infinity
    for (let j = i - period + 1; j <= i; j++) {
      if (highs[j] > hh) hh = highs[j]
      if (lows[j] < ll) ll = lows[j]
    }
    const denom = hh - ll
    out[i] = denom === 0 ? -50 : ((hh - closes[i]) / denom) * -100
  }
  return out
}

export function vwapProxy(highs: number[], lows: number[], closes: number[], period = 20): Array<number | null> {
  const out: Array<number | null> = Array(closes.length).fill(null)
  if (closes.length < period) return out
  // volume proxy: range * body pressure approximated by abs(close-open) not available here; use range as weight
  const typical = closes.map((c, i) => (highs[i] + lows[i] + c) / 3)
  const weights = closes.map((_, i) => Math.max(0.0001, highs[i] - lows[i]))
  for (let i = period - 1; i < closes.length; i++) {
    let num = 0
    let den = 0
    for (let j = i - period + 1; j <= i; j++) {
      num += typical[j] * weights[j]
      den += weights[j]
    }
    out[i] = den === 0 ? typical[i] : num / den
  }
  return out
}

export function obvProxy(closes: number[], ranges: number[]): Array<number | null> {
  const out: Array<number | null> = Array(closes.length).fill(null)
  if (closes.length < 2) return out
  let acc = 0
  out[0] = 0
  for (let i = 1; i < closes.length; i++) {
    const vol = Math.max(0.0001, ranges[i] || 0.0001)
    if (closes[i] > closes[i - 1]) acc += vol
    else if (closes[i] < closes[i - 1]) acc -= vol
    out[i] = acc
  }
  return out
}



// ---------- 4.4 Calibration / regime filters ----------

export function atrPercent(atrValues: Array<number | null>, closes: number[]): Array<number | null> {
  const out: Array<number | null> = Array(closes.length).fill(null)
  for (let i = 0; i < closes.length; i++) {
    const a = atrValues[i]
    const c = closes[i]
    if (a === null || !Number.isFinite(a) || !Number.isFinite(c) || c === 0) continue
    out[i] = (a / Math.abs(c)) * 100
  }
  return out
}

export function zScore(values: number[], period: number): Array<number | null> {
  const out: Array<number | null> = Array(values.length).fill(null)
  if (period <= 1 || values.length < period) return out
  for (let i = period - 1; i < values.length; i++) {
    const slice = values.slice(i - period + 1, i + 1)
    const mean = avg(slice)
    const sd = stdDev(slice)
    out[i] = sd === 0 ? 0 : (values[i] - mean) / sd
  }
  return out
}

/**
 * Slope normalized by mean price (approx % change per bar).
 * Useful for comparing slope across different price scales.
 */
export function normalizedSlope(values: number[], lookback: number): number | null {
  if (values.length < lookback || lookback < 2) return null
  const slice = values.slice(-lookback)
  const n = slice.length
  const meanX = (n - 1) / 2
  const meanY = avg(slice)
  let num = 0
  let den = 0
  for (let i = 0; i < n; i++) {
    num += (i - meanX) * (slice[i] - meanY)
    den += (i - meanX) ** 2
  }
  if (den === 0) return 0
  const rawSlope = num / den
  if (meanY === 0) return rawSlope
  return (rawSlope / Math.abs(meanY)) * 100
}

/**
 * Kaufman Efficiency Ratio (ER): |change| / sum(|diffs|) over period.
 * 1 = straight line (trend), 0 = noisy/choppy.
 */
export function kaufmanEfficiencyRatio(values: number[], period: number): number | null {
  if (values.length < period + 1 || period <= 0) return null
  const start = values.length - period - 1
  const end = values.length - 1
  const change = Math.abs(values[end] - values[start])
  let volatility = 0
  for (let i = start + 1; i <= end; i++) {
    volatility += Math.abs(values[i] - values[i - 1])
  }
  if (volatility === 0) return change === 0 ? 0 : 1
  return change / volatility
}

// ---------- 4.5 Performance helpers (derived series cache) ----------

export interface DerivedSeriesCache {
  closes: number[]
  highs: number[]
  lows: number[]
  opens: number[]
  ranges: number[]
  bodies: number[]
  returns: number[]
  typicalPrices: number[]
}

export function buildDerivedSeriesCache(candles: Array<{ open: number; high: number; low: number; close: number }>): DerivedSeriesCache {
  const closes = candles.map(c => c.close)
  const highs = candles.map(c => c.high)
  const lows = candles.map(c => c.low)
  const opens = candles.map(c => c.open)
  const ranges = candles.map(c => Math.max(0, c.high - c.low))
  const bodies = candles.map(c => Math.abs(c.close - c.open))
  const returns = closes.map((c, i) => i === 0 ? 0 : (closes[i - 1] === 0 ? 0 : (c - closes[i - 1]) / Math.abs(closes[i - 1])))
  const typicalPrices = candles.map(c => (c.high + c.low + c.close) / 3)
  return { closes, highs, lows, opens, ranges, bodies, returns, typicalPrices }
}

