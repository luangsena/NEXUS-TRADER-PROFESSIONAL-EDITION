import type { Candle, SpecialistResult, Evidence } from './types'
import { ema, rsi, bollingerBands, atr, linearRegressionSlope, adx, atrPercent, kaufmanEfficiencyRatio, normalizedSlope } from './ta'
import { clamp, formatNum } from './utils'

/**
 * IA 08 - ML Estatístico (logística/ensemble local, JS puro)
 *
 * - Regressão logística real (treino/predict/serialize).
 * - Calibração de probabilidade (Platt scaling) em validação.
 * - Walk-forward temporal (janelas) para relatório.
 * - Critérios mínimos para produção (N, classes, regimes).
 * - Monitoramento de drift (distribuição de features).
 * - Export/import de modelo e dataset (JSON).
 * - Explicação por contribuição de features.
 * - Ensemble simples alternativo (bagged logistic) selecionado por Brier no holdout.
 *
 * HONESTIDADE: sem pesos pré-treinados, sem métricas inventadas.
 * Se não houver dados/modelo válido, status = NOT TRAINED / INSUFFICIENT.
 */

export type FeatureSchemaVersion = 'v1' | 'v2'

export interface MLFeatureContext {
  adx14?: number | null
  atrPct?: number | null
  efficiencyRatio?: number | null
  support?: number | null
  resistance?: number | null
  rrRatio?: number | null
  conflictScore?: number | null // 0-1
  confluenceFamilyScore?: number | null // -1..1 (CALL positivo, PUT negativo)
  regimeLabel?: string | null
  regimeChop?: boolean | null
  marketType?: 'standard' | 'otc' | 'unknown'
  timeframe?: string | null
  asset?: string | null
}

export interface FeatureVector {
  features: number[]
  label?: 1 | 0 // 1 = CALL/up, 0 = PUT/down
  meta?: Record<string, number>
}

export interface DatasetSample {
  features: number[]
  label: 1 | 0
  timeframe?: string
  timestamp?: number
  // 20.1 metadados mínimos
  marketType?: 'standard' | 'otc' | 'unknown'
  asset?: string
  source?: 'real_ohlc' | 'real_result' | 'manual' | 'unknown'
  regimeLabel?: string
  featureSchema?: FeatureSchemaVersion
}

export interface ModelMetrics {
  samples: number
  accuracy: number | null
  precision: number | null
  recall: number | null
  winRateCalls: number | null
  winRatePuts: number | null
  expectancy: number | null
  drawdown: number | null
  brierScore?: number | null
  logLoss?: number | null
  calibrationBins: { bin: string; predictedAvg: number; actualRate: number; count: number }[]
}

export interface PlattCalibration {
  a: number
  b: number
  fittedOn: number
  brierBefore: number | null
  brierAfter: number | null
  improved: boolean
}

export interface WalkForwardWindow {
  window: number
  trainStart: number
  trainEnd: number
  testStart: number
  testEnd: number
  trainSize: number
  testSize: number
  metrics: ModelMetrics
}

export interface DriftReport {
  status: 'ok' | 'warning' | 'high' | 'insufficient'
  score: number // 0-100 drift severity
  details: string[]
  comparedSamples: number
}

export interface FeatureContribution {
  name: string
  value: number
  weight: number
  contribution: number
  direction: 'CALL' | 'PUT' | 'NEUTRAL'
}

export interface TrainedLogisticModel {
  type: 'logistic_regression' | 'bagged_logistic_ensemble'
  version: 2
  featureSchema: FeatureSchemaVersion
  featureNames: string[]
  weights: number[] // includes bias at index 0 (primary model / average)
  // bagged ensemble (optional)
  ensembleWeights?: number[][]
  trainedAt: string
  datasetSize: number
  trainSize: number
  validationSize: number
  testSize: number
  metrics: ModelMetrics | null
  calibration?: PlattCalibration | null
  walkForward?: WalkForwardWindow[]
  trainingStats?: { mean: number[]; std: number[]; count: number }
  minCriteria?: { passed: boolean; reasons: string[] }
  selectedBy?: string
  notes: string[]
}

export interface MLPolicy {
  minSamplesTotal: number
  minSamplesPerClass: number
  minSamplesPerRegime: number
  minWalkForwardWindows: number
  maxDriftScoreForUse: number
  minCalibrationImprovement: number
}

export const DEFAULT_ML_POLICY: MLPolicy = {
  minSamplesTotal: 120,
  minSamplesPerClass: 30,
  minSamplesPerRegime: 15,
  minWalkForwardWindows: 2,
  maxDriftScoreForUse: 70,
  minCalibrationImprovement: 0.0,
}

const MODEL_STORAGE_KEY = 'nexus-trader-ml-model-v2'
const DATASET_STORAGE_KEY = 'nexus-trader-ml-dataset-v2'
const LEGACY_MODEL_STORAGE_KEY = 'nexus-trader-ml-model-v1'
const LEGACY_DATASET_STORAGE_KEY = 'nexus-trader-ml-dataset-v1'

export const FEATURE_NAMES_V1 = [
  'close_minus_ema20',
  'ema20_minus_ema50',
  'ema20_slope',
  'rsi14_norm',
  'rsi14_delta',
  'bb_percent_b',
  'bb_bandwidth',
  'body_pct',
  'upper_wick_pct',
  'lower_wick_pct',
  'return_1',
  'return_3',
  'atr_norm',
  'range_norm',
  'trend_slope_20',
]

export const FEATURE_NAMES_V2 = [
  ...FEATURE_NAMES_V1,
  // 20.2
  'adx_norm',
  'atr_pct_norm',
  'efficiency_ratio',
  'dist_support_norm',
  'dist_resistance_norm',
  'rr_ratio_norm',
  'conflict_score',
  'confluence_family_score',
  'regime_trend_flag',
  'regime_chop_flag',
]

export const FEATURE_NAMES = FEATURE_NAMES_V2

function sigmoid(z: number): number {
  if (z > 30) return 1
  if (z < -30) return 0
  return 1 / (1 + Math.exp(-z))
}

function dot(a: number[], b: number[]): number {
  let s = 0
  for (let i = 0; i < a.length; i++) s += (a[i] ?? 0) * (b[i] ?? 0)
  return s
}

function safeNum(v: unknown, fallback = 0): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : fallback
}

function clip(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v))
}

function hasStorage(): boolean {
  return typeof localStorage !== 'undefined'
}

function meanArr(values: number[]): number {
  if (values.length === 0) return 0
  return values.reduce((a, b) => a + b, 0) / values.length
}

function stdArr(values: number[]): number {
  if (values.length < 2) return 0
  const m = meanArr(values)
  const v = values.reduce((acc, x) => acc + (x - m) * (x - m), 0) / values.length
  return Math.sqrt(v)
}

function inferRegimeLabel(adx14: number | null, er: number | null, atrPct: number | null): string {
  if (adx14 !== null && adx14 < 18 && (er === null || er < 0.25)) return 'LATERAL_CHOP'
  if (adx14 !== null && adx14 >= 25) return 'TENDENCIA'
  if (atrPct !== null && atrPct > 1.2) return 'VOLATIL_ALTA'
  return 'TRANSICAO'
}

export function extractFeatures(candles: Candle[], context: MLFeatureContext = {}, schema: FeatureSchemaVersion = 'v2'): FeatureVector | null {
  if (candles.length < 60) return null
  const closes = candles.map((c) => c.close)
  const highs = candles.map((c) => c.high)
  const lows = candles.map((c) => c.low)

  const ema20Arr = ema(closes, 20)
  const ema50Arr = ema(closes, 50)
  const rsi14Arr = rsi(closes, 14)
  const bbArr = bollingerBands(closes, 20, 2)
  const atr14Arr = atr(highs, lows, closes, 14)

  const i = candles.length - 1
  const c = candles[i]
  const prev = candles[i - 1]
  const prev3 = candles[i - 3]
  const e20 = ema20Arr[i]
  const e50 = ema50Arr[i]
  const e20prev = ema20Arr[i - 1]
  const r = rsi14Arr[i]
  const rPrev = rsi14Arr[i - 1]
  const b = bbArr[i]
  const a = atr14Arr[i]
  const slope20 = linearRegressionSlope(closes, 20)

  if (
    e20 == null || e50 == null || e20prev == null || r == null || rPrev == null || !b || a == null ||
    !prev || !prev3 || slope20 == null
  ) {
    return null
  }

  const range = Math.max(c.range, 0.0001)
  const atrNorm = a / Math.max(Math.abs(c.close), 0.0001)
  const base = [
    clip((c.close - e20) / Math.max(Math.abs(e20), 0.0001), -0.2, 0.2),
    clip((e20 - e50) / Math.max(Math.abs(e50), 0.0001), -0.2, 0.2),
    clip((e20 - e20prev) / Math.max(Math.abs(e20prev), 0.0001), -0.05, 0.05),
    clip((r - 50) / 50, -1, 1),
    clip((r - rPrev) / 50, -1, 1),
    clip(b.percentB, -1.5, 2.5),
    clip(b.bandwidth / 10, -2, 2),
    clip(c.body / range, 0, 1),
    clip(c.upperWick / range, 0, 1),
    clip(c.lowerWick / range, 0, 1),
    clip((c.close - prev.close) / Math.max(Math.abs(prev.close), 0.0001), -0.1, 0.1),
    clip((c.close - prev3.close) / Math.max(Math.abs(prev3.close), 0.0001), -0.2, 0.2),
    clip(atrNorm, 0, 0.1),
    clip(range / Math.max(Math.abs(c.close), 0.0001), 0, 0.1),
    clip(slope20 / Math.max(Math.abs(c.close), 0.0001), -0.05, 0.05),
  ]

  if (schema === 'v1') {
    if (base.some((v) => !Number.isFinite(v))) return null
    return { features: base }
  }

  const adxArr = adx(highs, lows, closes, 14)
  const adx14 = context.adx14 ?? adxArr[i] ?? null
  const atrPctArr = atrPercent(atr14Arr, closes)
  const atrPctVal = context.atrPct ?? atrPctArr[i] ?? (atrNorm * 100)
  const er = context.efficiencyRatio ?? kaufmanEfficiencyRatio(closes, 10) ?? null
  const support = context.support ?? null
  const resistance = context.resistance ?? null
  const distSupportNorm = (support !== null && Number.isFinite(support)) ? clip((c.close - support) / Math.max(Math.abs(c.close), 0.0001), -0.2, 0.2) : 0
  const distResistanceNorm = (resistance !== null && Number.isFinite(resistance)) ? clip((resistance - c.close) / Math.max(Math.abs(c.close), 0.0001), -0.2, 0.2) : 0
  const rr = context.rrRatio ?? null
  const rrNorm = rr === null ? 0 : clip((rr - 1) / 2, -1, 2) // 1.0 -> 0, 3.0 -> 1
  const conflictScore = clip(safeNum(context.conflictScore, 0), 0, 1)
  const confluenceFamilyScore = clip(safeNum(context.confluenceFamilyScore, 0), -1, 1)
  const regimeLabel = context.regimeLabel ?? inferRegimeLabel(adx14, er, atrPctVal)
  const regimeTrendFlag = /tend|alta|baixa|bull|bear/i.test(regimeLabel) && !/chop|lateral|range/i.test(regimeLabel) ? (c.close >= (e20 ?? c.close) ? 1 : -1) : 0
  const regimeChopFlag = context.regimeChop ?? /chop|lateral|range|consolida/i.test(regimeLabel) ? 1 : 0

  const v2 = [
    ...base,
    clip(safeNum(adx14, 20) / 100, 0, 1),
    clip(safeNum(atrPctVal, 0) / 5, 0, 1),
    clip(safeNum(er, 0), 0, 1),
    distSupportNorm,
    distResistanceNorm,
    rrNorm,
    conflictScore,
    confluenceFamilyScore,
    regimeTrendFlag,
    regimeChopFlag,
  ]

  if (v2.some((v) => !Number.isFinite(v))) return null
  return {
    features: v2,
    meta: {
      adx14: safeNum(adx14, 0),
      atrPct: safeNum(atrPctVal, 0),
      efficiencyRatio: safeNum(er, 0),
      rrRatio: safeNum(rr, 0),
      conflictScore,
      confluenceFamilyScore,
      regimeTrendFlag,
      regimeChopFlag,
    },
  }
}

export function buildDatasetFromCandles(candles: Candle[], horizon = 3, context: MLFeatureContext = {}): DatasetSample[] {
  const samples: DatasetSample[] = []
  for (let i = 60; i < candles.length - horizon; i++) {
    const slice = candles.slice(0, i + 1)
    const fv = extractFeatures(slice, context, 'v2')
    if (!fv) continue
    const future = candles[i + horizon].close
    const now = candles[i].close
    if (future === now) continue
    samples.push({
      features: fv.features,
      label: future > now ? 1 : 0,
      timeframe: context.timeframe ?? undefined,
      timestamp: Date.now(),
      marketType: context.marketType ?? 'unknown',
      asset: context.asset ?? undefined,
      source: 'real_ohlc',
      regimeLabel: context.regimeLabel ?? inferRegimeLabel(fv.meta?.adx14 ?? null, fv.meta?.efficiencyRatio ?? null, fv.meta?.atrPct ?? null),
      featureSchema: 'v2',
    })
  }
  return samples
}

function predictProbabilityRaw(weights: number[], features: number[]): number {
  const x = [1, ...features]
  return sigmoid(dot(weights, x))
}

function trainLogisticRegression(
  samples: DatasetSample[],
  opts?: { epochs?: number; learningRate?: number; l2?: number; featureCount?: number },
): { weights: number[] } {
  const featureCount = opts?.featureCount ?? samples[0]?.features.length ?? FEATURE_NAMES_V2.length
  const epochs = opts?.epochs ?? 400
  const learningRate = opts?.learningRate ?? 0.03
  const l2 = opts?.l2 ?? 0.001
  const weights = Array(featureCount + 1).fill(0)
  for (let epoch = 0; epoch < epochs; epoch++) {
    for (const s of samples) {
      const x = [1, ...s.features]
      const pred = sigmoid(dot(weights, x))
      const error = pred - s.label
      for (let j = 0; j < weights.length; j++) {
        const reg = j === 0 ? 0 : l2 * weights[j]
        weights[j] -= learningRate * (error * (x[j] ?? 0) + reg)
      }
    }
  }
  return { weights }
}

function evaluatePredictions(preds: Array<{ p: number; y: number }>): ModelMetrics {
  if (preds.length === 0) {
    return { samples: 0, accuracy: null, precision: null, recall: null, winRateCalls: null, winRatePuts: null, expectancy: null, drawdown: null, brierScore: null, logLoss: null, calibrationBins: [] }
  }
  let correct = 0
  let tp = 0
  let fp = 0
  let fn = 0
  let callWins = 0
  let callTotal = 0
  let putWins = 0
  let putTotal = 0
  let brierSum = 0
  let logSum = 0
  let equity = 0
  let peak = 0
  let maxDd = 0
  const payout = 0.8

  for (const { p, y } of preds) {
    const pred = p >= 0.5 ? 1 : 0
    if (pred === y) correct++
    if (pred === 1 && y === 1) tp++
    if (pred === 1 && y === 0) fp++
    if (pred === 0 && y === 1) fn++
    if (pred === 1) { callTotal++; if (y === 1) callWins++ }
    if (pred === 0) { putTotal++; if (y === 0) putWins++ }
    const pClamp = Math.min(0.999999, Math.max(0.000001, p))
    brierSum += (pClamp - y) * (pClamp - y)
    logSum += -(y * Math.log(pClamp) + (1 - y) * Math.log(1 - pClamp))
    equity += pred === y ? payout : -1
    if (equity > peak) peak = equity
    const dd = peak - equity
    if (dd > maxDd) maxDd = dd
  }

  const bins: { bin: string; predictedAvg: number; actualRate: number; count: number }[] = []
  for (let b = 0; b < 5; b++) {
    const lo = b * 0.2
    const hi = (b + 1) * 0.2
    const inBin = preds.filter((x) => x.p >= lo && (b === 4 ? x.p <= hi : x.p < hi))
    if (inBin.length === 0) continue
    bins.push({
      bin: `${Math.round(lo * 100)}-${Math.round(hi * 100)}%`,
      predictedAvg: inBin.reduce((a, x) => a + x.p, 0) / inBin.length,
      actualRate: inBin.reduce((a, x) => a + x.y, 0) / inBin.length,
      count: inBin.length,
    })
  }

  return {
    samples: preds.length,
    accuracy: preds.length ? correct / preds.length : null,
    precision: tp + fp > 0 ? tp / (tp + fp) : null,
    recall: tp + fn > 0 ? tp / (tp + fn) : null,
    winRateCalls: callTotal > 0 ? callWins / callTotal : null,
    winRatePuts: putTotal > 0 ? putWins / putTotal : null,
    expectancy: preds.length ? equity / preds.length : null,
    drawdown: maxDd,
    brierScore: preds.length > 0 ? brierSum / preds.length : null,
    logLoss: preds.length > 0 ? logSum / preds.length : null,
    calibrationBins: bins,
  }
}

function evaluateModel(weights: number[], samples: DatasetSample[]): ModelMetrics {
  const preds = samples.map((s) => ({ p: predictProbabilityRaw(weights, s.features), y: s.label }))
  return evaluatePredictions(preds)
}

function fitPlattScaling(preds: Array<{ p: number; y: number }>): PlattCalibration | null {
  if (preds.length < 20) return null
  // Fit p_cal = sigmoid(A*logit(p)+B)
  let A = 1
  let B = 0
  const lr = 0.01
  const epochs = 500
  const eps = 1e-6
  const logit = (p: number) => Math.log(Math.min(1 - eps, Math.max(eps, p)) / (1 - Math.min(1 - eps, Math.max(eps, p))))
  const baseBrier = preds.reduce((acc, x) => acc + (x.p - x.y) ** 2, 0) / preds.length

  for (let e = 0; e < epochs; e++) {
    let gA = 0
    let gB = 0
    for (const { p, y } of preds) {
      const z = A * logit(p) + B
      const pc = sigmoid(z)
      const err = pc - y
      gA += err * logit(p)
      gB += err
    }
    gA /= preds.length
    gB /= preds.length
    A -= lr * gA
    B -= lr * gB
  }

  const afterBrier = preds.reduce((acc, x) => {
    const pc = sigmoid(A * logit(x.p) + B)
    return acc + (pc - x.y) ** 2
  }, 0) / preds.length

  return {
    a: A,
    b: B,
    fittedOn: preds.length,
    brierBefore: baseBrier,
    brierAfter: afterBrier,
    improved: afterBrier <= baseBrier - 0.0005,
  }
}

function applyCalibration(p: number, cal?: PlattCalibration | null): number {
  if (!cal) return p
  const eps = 1e-6
  const logit = Math.log(Math.min(1 - eps, Math.max(eps, p)) / (1 - Math.min(1 - eps, Math.max(eps, p))))
  return sigmoid(cal.a * logit + cal.b)
}

function buildWalkForward(samples: DatasetSample[], windows = 3): WalkForwardWindow[] {
  const out: WalkForwardWindow[] = []
  if (samples.length < 100) return out
  const total = samples.length
  // expanding window walk-forward
  const minTrain = Math.floor(total * 0.5)
  const testSize = Math.max(15, Math.floor(total * 0.15))
  let startTrain = 0
  let cursor = minTrain
  let w = 0
  while (cursor + testSize <= total && w < windows) {
    const train = samples.slice(startTrain, cursor)
    const test = samples.slice(cursor, cursor + testSize)
    if (train.length >= 60 && test.length >= 15) {
      const { weights } = trainLogisticRegression(train, { epochs: 250, learningRate: 0.03, l2: 0.001 })
      out.push({
        window: w + 1,
        trainStart: startTrain,
        trainEnd: cursor - 1,
        testStart: cursor,
        testEnd: cursor + testSize - 1,
        trainSize: train.length,
        testSize: test.length,
        metrics: evaluateModel(weights, test),
      })
      w++
    }
    cursor += testSize
  }
  return out
}

function checkMinCriteria(samples: DatasetSample[], policy: MLPolicy): { passed: boolean; reasons: string[] } {
  const reasons: string[] = []
  const total = samples.length
  const calls = samples.filter((s) => s.label === 1).length
  const puts = samples.filter((s) => s.label === 0).length
  if (total < policy.minSamplesTotal) reasons.push(`Amostras totais insuficientes (${total}/${policy.minSamplesTotal}).`)
  if (calls < policy.minSamplesPerClass) reasons.push(`Amostras CALL insuficientes (${calls}/${policy.minSamplesPerClass}).`)
  if (puts < policy.minSamplesPerClass) reasons.push(`Amostras PUT insuficientes (${puts}/${policy.minSamplesPerClass}).`)

  // Por regime
  const byRegime = new Map<string, number>()
  for (const s of samples) {
    const key = String(s.regimeLabel || 'UNKNOWN')
    byRegime.set(key, (byRegime.get(key) ?? 0) + 1)
  }
  const regimeCounts = Array.from(byRegime.entries())
  if (regimeCounts.length === 0) {
    reasons.push('Sem metadados de regime no dataset.')
  } else {
    const weak = regimeCounts.filter(([, n]) => n < policy.minSamplesPerRegime)
    if (weak.length > 0 && regimeCounts.length > 1) {
      // Warning-level but keep as reason (doesn't hard-fail if total is strong)
      reasons.push(`Regimes com poucas amostras: ${weak.map(([k, n]) => `${k}:${n}`).join(', ')} (mín. ${policy.minSamplesPerRegime}).`)
    }
  }

  // Critical failures: total/class
  const critical = total < policy.minSamplesTotal || calls < policy.minSamplesPerClass || puts < policy.minSamplesPerClass
  return { passed: !critical, reasons }
}

function computeTrainingStats(samples: DatasetSample[]): { mean: number[]; std: number[]; count: number } {
  const n = samples[0]?.features.length ?? 0
  const means = Array(n).fill(0)
  for (const s of samples) for (let i = 0; i < n; i++) means[i] += s.features[i] ?? 0
  for (let i = 0; i < n; i++) means[i] /= Math.max(1, samples.length)
  const stds = Array(n).fill(0)
  for (const s of samples) for (let i = 0; i < n; i++) stds[i] += ((s.features[i] ?? 0) - means[i]) ** 2
  for (let i = 0; i < n; i++) stds[i] = Math.sqrt(stds[i] / Math.max(1, samples.length))
  return { mean: means, std: stds, count: samples.length }
}

export function detectDrift(model: TrainedLogisticModel | null, recentSamples: DatasetSample[]): DriftReport {
  if (!model?.trainingStats || recentSamples.length < 20) {
    return { status: 'insufficient', score: 0, details: ['Amostras recentes insuficientes para drift.'], comparedSamples: recentSamples.length }
  }
  const stats = model.trainingStats
  const n = Math.min(stats.mean.length, recentSamples[0].features.length)
  let accum = 0
  let counted = 0
  const details: string[] = []
  for (let i = 0; i < n; i++) {
    const recentMean = meanArr(recentSamples.map((s) => s.features[i] ?? 0))
    const baseStd = stats.std[i] || 1e-6
    const z = Math.abs((recentMean - stats.mean[i]) / baseStd)
    accum += z
    counted++
    if (z >= 2) {
      const name = model.featureNames[i] ?? `f${i}`
      details.push(`${name}: z=${formatNum(z, 2)}`)
    }
  }
  const avgZ = counted > 0 ? accum / counted : 0
  const score = clamp(Math.round(avgZ * 35), 0, 100)
  const status: DriftReport['status'] = score >= 70 ? 'high' : score >= 40 ? 'warning' : 'ok'
  if (details.length === 0) details.push('Sem drift relevante por feature.')
  return { status, score, details: details.slice(0, 8), comparedSamples: recentSamples.length }
}

function trainBaggedEnsemble(samples: DatasetSample[], bags = 3): { ensembleWeights: number[][]; avgWeights: number[] } {
  const n = samples[0]?.features.length ?? FEATURE_NAMES_V2.length
  const ensembleWeights: number[][] = []
  const windowSize = Math.max(60, Math.floor(samples.length * 0.8))
  for (let b = 0; b < bags; b++) {
    // temporal slices (bootstrap temporal) to preserve some chronology diversity
    const maxStart = Math.max(0, samples.length - windowSize)
    const start = Math.floor((maxStart * b) / Math.max(1, bags - 1))
    const slice = samples.slice(start, Math.min(samples.length, start + windowSize))
    const { weights } = trainLogisticRegression(slice, { epochs: 300, learningRate: 0.03, l2: 0.0015, featureCount: n })
    ensembleWeights.push(weights)
  }
  const avg = Array(n + 1).fill(0)
  for (const w of ensembleWeights) for (let i = 0; i < avg.length; i++) avg[i] += (w[i] ?? 0)
  for (let i = 0; i < avg.length; i++) avg[i] /= Math.max(1, ensembleWeights.length)
  return { ensembleWeights, avgWeights: avg }
}

function predictEnsemble(model: TrainedLogisticModel, features: number[]): number {
  if (model.ensembleWeights && model.ensembleWeights.length > 0) {
    const probs = model.ensembleWeights.map((w) => predictProbabilityRaw(w, features))
    return probs.reduce((a, b) => a + b, 0) / probs.length
  }
  return predictProbabilityRaw(model.weights, features)
}

export function trainModelFromDataset(samples: DatasetSample[], policy: MLPolicy = DEFAULT_ML_POLICY): { model: TrainedLogisticModel | null; error?: string; report?: any } {
  const min = checkMinCriteria(samples, policy)
  if (!min.passed) {
    return { model: null, error: `Dataset insuficiente para treino confiável. ${min.reasons.join(' ')}` }
  }
  // Chronological split (no shuffle): 70% train, 15% validation, 15% test
  const trainEnd = Math.floor(samples.length * 0.7)
  const valEnd = Math.floor(samples.length * 0.85)
  const train = samples.slice(0, trainEnd)
  const val = samples.slice(trainEnd, valEnd)
  const test = samples.slice(valEnd)
  if (train.length < 60 || val.length < 15 || test.length < 20) {
    return { model: null, error: 'Split cronológico insuficiente (treino/validação/teste).' }
  }

  // Baseline logistic
  const baseline = trainLogisticRegression(train, { epochs: 400, learningRate: 0.03, l2: 0.001 })
  const baselineValPreds = val.map((s) => ({ p: predictProbabilityRaw(baseline.weights, s.features), y: s.label }))
  const baselineValMetrics = evaluatePredictions(baselineValPreds)

  // Alternative: bagged logistic ensemble (20.9)
  const bagged = trainBaggedEnsemble(train, 3)
  const baggedValPreds = val.map((s) => ({ p: s.features ? (bagged.ensembleWeights.reduce((acc, w) => acc + predictProbabilityRaw(w, s.features), 0) / bagged.ensembleWeights.length) : 0.5, y: s.label }))
  const baggedValMetrics = evaluatePredictions(baggedValPreds)

  const baselineBrier = baselineValMetrics.brierScore ?? Number.POSITIVE_INFINITY
  const baggedBrier = baggedValMetrics.brierScore ?? Number.POSITIVE_INFINITY
  const useBagged = baggedBrier < baselineBrier - 0.002 // exige melhora real pequena
  const chosenWeights = useBagged ? bagged.avgWeights : baseline.weights
  const chosenEnsemble = useBagged ? bagged.ensembleWeights : undefined
  const chosenType: TrainedLogisticModel['type'] = useBagged ? 'bagged_logistic_ensemble' : 'logistic_regression'

  // Calibration on validation (20.3)
  const valPredsChosen = val.map((s) => ({ p: useBagged ? (bagged.ensembleWeights.reduce((acc, w) => acc + predictProbabilityRaw(w, s.features), 0) / bagged.ensembleWeights.length) : predictProbabilityRaw(chosenWeights, s.features), y: s.label }))
  const calibration = fitPlattScaling(valPredsChosen)

  // Test metrics (calibrated when calibration improved)
  const useCal = !!(calibration && (calibration.improved || (calibration.brierAfter ?? 1) <= (calibration.brierBefore ?? 1)))
  const testPreds = test.map((s) => {
    const raw = useBagged ? (bagged.ensembleWeights.reduce((acc, w) => acc + predictProbabilityRaw(w, s.features), 0) / bagged.ensembleWeights.length) : predictProbabilityRaw(chosenWeights, s.features)
    return { p: useCal ? applyCalibration(raw, calibration) : raw, y: s.label }
  })
  const metrics = evaluatePredictions(testPreds)

  // Walk-forward report (20.4)
  const walkForward = buildWalkForward(samples, 3)
  if (walkForward.length < policy.minWalkForwardWindows) {
    min.reasons.push(`Walk-forward insuficiente (${walkForward.length}/${policy.minWalkForwardWindows} janelas).`)
  }

  const trainingStats = computeTrainingStats(train)

  const model: TrainedLogisticModel = {
    type: chosenType,
    version: 2,
    featureSchema: 'v2',
    featureNames: FEATURE_NAMES_V2,
    weights: chosenWeights,
    ensembleWeights: chosenEnsemble,
    trainedAt: new Date().toISOString(),
    datasetSize: samples.length,
    trainSize: train.length,
    validationSize: val.length,
    testSize: test.length,
    metrics,
    calibration: useCal ? calibration : (calibration ?? null),
    walkForward,
    trainingStats,
    minCriteria: min,
    selectedBy: useBagged ? `bagged_logistic_ensemble (Brier validação ${formatNum(baggedBrier, 4)} < ${formatNum(baselineBrier, 4)})` : `logistic_regression (baseline melhor/igual no holdout; Brier validação ${formatNum(baselineBrier, 4)})`,
    notes: [
      'Modelo estatístico local (JS puro), sem pesos pré-treinados.',
      'Split cronológico 70/15/15 (treino/validação/teste) sem embaralhamento.',
      'Calibração Platt ajustada no conjunto de validação; só usada se melhorar Brier.',
      'Walk-forward temporal calculado para auditoria (sem vazamento futuro).',
      '20.9: baseline logística vs ensemble bagged; escolhe o melhor por Brier em validação.',
      'Probabilidade só deve ser exibida quando critérios mínimos e calibração/qualidade forem atendidos.',
    ],
  }

  return { model, report: { baselineValMetrics, baggedValMetrics, chosenType, walkForwardWindows: walkForward.length, criteria: min } }
}

export function saveModel(model: TrainedLogisticModel): void {
  if (!hasStorage()) return
  localStorage.setItem(MODEL_STORAGE_KEY, JSON.stringify(model))
}

export function loadModel(): TrainedLogisticModel | null {
  try {
    if (!hasStorage()) return null
    const raw = localStorage.getItem(MODEL_STORAGE_KEY) || localStorage.getItem(LEGACY_MODEL_STORAGE_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw)
    if (!parsed || !Array.isArray(parsed?.weights)) return null
    // migrate legacy v1 shape
    if (parsed.version !== 2) {
      return {
        type: 'logistic_regression',
        version: 2,
        featureSchema: Array.isArray(parsed.featureNames) && parsed.featureNames.length === FEATURE_NAMES_V2.length ? 'v2' : 'v1',
        featureNames: Array.isArray(parsed.featureNames) ? parsed.featureNames : FEATURE_NAMES_V1,
        weights: parsed.weights,
        trainedAt: parsed.trainedAt || new Date().toISOString(),
        datasetSize: parsed.datasetSize || 0,
        trainSize: parsed.trainSize || 0,
        validationSize: parsed.validationSize || 0,
        testSize: parsed.testSize || 0,
        metrics: parsed.metrics || null,
        calibration: null,
        walkForward: [],
        trainingStats: undefined,
        minCriteria: { passed: false, reasons: ['Modelo legado sem critérios mínimos v2.'] },
        notes: [...(parsed.notes || []), 'Modelo legado migrado para leitura; retreinar recomendado.'],
      }
    }
    return parsed as TrainedLogisticModel
  } catch {
    return null
  }
}

export function saveDataset(samples: DatasetSample[]): void {
  if (!hasStorage()) return
  localStorage.setItem(DATASET_STORAGE_KEY, JSON.stringify(samples.slice(-5000)))
}

export function loadDataset(): DatasetSample[] {
  try {
    if (!hasStorage()) return []
    const raw = localStorage.getItem(DATASET_STORAGE_KEY) || localStorage.getItem(LEGACY_DATASET_STORAGE_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return (parsed as DatasetSample[]).map((s) => ({
      ...s,
      marketType: s.marketType ?? 'unknown',
      source: s.source ?? 'unknown',
      featureSchema: s.featureSchema ?? ((s.features?.length ?? 0) >= FEATURE_NAMES_V2.length ? 'v2' : 'v1'),
    }))
  } catch {
    return []
  }
}

export function clearModelAndDataset(): void {
  if (!hasStorage()) return
  localStorage.removeItem(MODEL_STORAGE_KEY)
  localStorage.removeItem(DATASET_STORAGE_KEY)
  localStorage.removeItem(LEGACY_MODEL_STORAGE_KEY)
  localStorage.removeItem(LEGACY_DATASET_STORAGE_KEY)
}

// 20.7 Export/import
export function exportModelBundle(model?: TrainedLogisticModel | null, dataset?: DatasetSample[]): string {
  const payload = {
    kind: 'nexus-ml-bundle',
    version: 2,
    exportedAt: new Date().toISOString(),
    model: model ?? loadModel(),
    dataset: dataset ?? loadDataset(),
  }
  return JSON.stringify(payload)
}

export function importModelBundle(json: string): { ok: boolean; error?: string; model?: TrainedLogisticModel | null; datasetSize?: number } {
  try {
    const parsed = JSON.parse(json)
    if (!parsed || parsed.kind !== 'nexus-ml-bundle') return { ok: false, error: 'Arquivo inválido (bundle ML não reconhecido).' }
    const model = parsed.model ?? null
    const dataset = Array.isArray(parsed.dataset) ? parsed.dataset as DatasetSample[] : []
    if (model) saveModel(model as TrainedLogisticModel)
    if (dataset.length) saveDataset(dataset)
    return { ok: true, model, datasetSize: dataset.length }
  } catch (e: any) {
    return { ok: false, error: e?.message || 'Falha ao importar bundle.' }
  }
}

export function exportDatasetBundle(dataset?: DatasetSample[]): string {
  return JSON.stringify({ kind: 'nexus-ml-dataset', version: 2, exportedAt: new Date().toISOString(), dataset: dataset ?? loadDataset() })
}

export function importDatasetBundle(json: string): { ok: boolean; error?: string; datasetSize?: number } {
  try {
    const parsed = JSON.parse(json)
    const dataset = Array.isArray(parsed?.dataset) ? parsed.dataset as DatasetSample[] : (Array.isArray(parsed) ? parsed as DatasetSample[] : null)
    if (!dataset) return { ok: false, error: 'JSON de dataset inválido.' }
    saveDataset(dataset)
    return { ok: true, datasetSize: dataset.length }
  } catch (e: any) {
    return { ok: false, error: e?.message || 'Falha ao importar dataset.' }
  }
}

function topContributions(model: TrainedLogisticModel, features: number[], topN = 6): FeatureContribution[] {
  const names = model.featureNames || FEATURE_NAMES_V2
  const weights = model.weights || []
  const items: FeatureContribution[] = []
  for (let i = 0; i < Math.min(features.length, names.length); i++) {
    const value = features[i] ?? 0
    const weight = weights[i + 1] ?? 0 // +1 bias
    const contribution = weight * value
    items.push({
      name: names[i],
      value,
      weight,
      contribution,
      direction: contribution > 0.0005 ? 'CALL' : contribution < -0.0005 ? 'PUT' : 'NEUTRAL',
    })
  }
  return items.sort((a, b) => Math.abs(b.contribution) - Math.abs(a.contribution)).slice(0, topN)
}

function featureVectorForModel(model: TrainedLogisticModel, candles: Candle[], context: MLFeatureContext): FeatureVector | null {
  // Prefer schema declared by model
  const schema = model.featureSchema || (model.featureNames?.length === FEATURE_NAMES_V2.length ? 'v2' : 'v1')
  const fv = extractFeatures(candles, context, schema)
  if (!fv) return null
  // If model expects a different feature count, pad/trim safely
  const expected = (model.weights?.length ?? (fv.features.length + 1)) - 1
  if (expected === fv.features.length) return fv
  if (expected > fv.features.length) {
    return { ...fv, features: [...fv.features, ...Array(expected - fv.features.length).fill(0)] }
  }
  return { ...fv, features: fv.features.slice(0, expected) }
}

function predictionFromModel(model: TrainedLogisticModel, features: number[]): { pUpRaw: number; pUp: number; calibrated: boolean } {
  const pUpRaw = clamp(predictEnsemble(model, features), 0.000001, 0.999999)
  const canCalibrate = !!(model.calibration && (model.calibration.improved || (model.calibration.brierAfter ?? 1) <= (model.calibration.brierBefore ?? 1)))
  const pUp = canCalibrate ? clamp(applyCalibration(pUpRaw, model.calibration), 0.000001, 0.999999) : pUpRaw
  return { pUpRaw, pUp, calibrated: canCalibrate }
}

export function analyzeML(candles: Candle[], context: MLFeatureContext = {}): SpecialistResult & { probability: number | null } {
  const evidences: Evidence[] = []
  const missing: string[] = []
  const reasons: string[] = []

  const fv = extractFeatures(candles, context, 'v2')
  if (!fv) {
    return {
      probability: null,
      id: 'ml',
      name: 'IA 08 - ML Estatístico',
      role: 'Classificador estatístico (regressão logística / calibração / walk-forward)',
      status: 'blocked',
      direction: 'WAIT',
      technicalConfidence: 0,
      dataQuality: 15,
      evidences,
      missing: ['Não foi possível extrair features suficientes (mínimo ~60 candles com indicadores válidos).'],
      justification: 'Features insuficientes para classificação estatística.',
      meta: { trained: false, featureSchema: 'v2', featureNames: FEATURE_NAMES_V2 },
    }
  }

  evidences.push({ label: 'Features extraídas', value: `${fv.features.length} (${ 'v2' })` })
  evidences.push({ label: 'Modelo', value: 'Regressão Logística (JS puro) + calibração Platt' })

  const model = loadModel()
  if (!model) {
    reasons.push('Nenhum modelo treinado foi encontrado no ambiente local.')
    reasons.push('Política: só usar dados reais rotulados (OHLC/resultado real), separados por ativo/timeframe/OTC-real.')
    reasons.push('Enquanto não houver treino válido, nenhuma probabilidade estatística calibrada será emitida.')
    evidences.push({ label: 'Estado do modelo', value: 'NÃO TREINADO' })
    missing.push('Modelo não treinado (sem dados históricos rotulados suficientes).')
    return {
      probability: null,
      id: 'ml',
      name: 'IA 08 - ML Estatístico',
      role: 'Classificador estatístico (regressão logística / calibração / walk-forward)',
      status: 'not_trained',
      direction: 'WAIT',
      technicalConfidence: 0,
      dataQuality: clamp(Math.round((candles.length / 80) * 100), 0, 100),
      evidences,
      missing,
      justification: reasons.join(' '),
      meta: { trained: false, featureSchema: 'v2', featureNames: FEATURE_NAMES_V2, policy: DEFAULT_ML_POLICY },
    }
  }

  // Model exists: check criteria (20.5) and drift (20.6)
  const criteria = model.minCriteria ?? { passed: model.datasetSize >= DEFAULT_ML_POLICY.minSamplesTotal, reasons: [] }
  const dataset = loadDataset()
  const recent = dataset.slice(-Math.min(120, dataset.length))
  const drift = detectDrift(model, recent)
  const driftBlocks = drift.status === 'high' && drift.comparedSamples >= 20

  if (!criteria.passed) {
    evidences.push({ label: 'Estado do modelo', value: 'INSUFICIENTE (critérios mínimos)' })
    missing.push(...(criteria.reasons.length ? criteria.reasons : ['Critérios mínimos não atendidos.']))
    return {
      probability: null,
      id: 'ml',
      name: 'IA 08 - ML Estatístico',
      role: 'Classificador estatístico (regressão logística / calibração / walk-forward)',
      status: 'not_trained',
      direction: 'WAIT',
      technicalConfidence: 0,
      dataQuality: clamp(Math.round((candles.length / 80) * 100), 0, 100),
      evidences,
      missing,
      justification: `Modelo existente, mas critérios mínimos não atendidos. ${criteria.reasons.join(' ')}`,
      meta: { trained: true, readyForProduction: false, criteria, drift, featureSchema: model.featureSchema, modelVersion: model.version },
    }
  }

  const modelFv = featureVectorForModel(model, candles, context) || fv
  const { pUpRaw, pUp, calibrated } = predictionFromModel(model, modelFv.features)
  const pDown = 1 - pUp
  const direction = pUp >= 0.55 ? 'CALL' : pDown >= 0.55 ? 'PUT' : 'WAIT'
  const probability = Math.max(pUp, pDown)
  const contributions = topContributions(model, modelFv.features, 6)

  evidences.push({ label: 'Estado do modelo', value: driftBlocks ? 'DRIFT ALTO (probabilidade bloqueada)' : 'TREINADO (local)' })
  evidences.push({ label: 'Schema de features', value: model.featureSchema })
  evidences.push({ label: 'Prob. alta (CALL)', value: `${formatNum(pUp * 100, 2)}%${calibrated ? ' (calibrada)' : ' (bruta)'}` })
  evidences.push({ label: 'Prob. baixa (PUT)', value: `${formatNum(pDown * 100, 2)}%${calibrated ? ' (calibrada)' : ' (bruta)'}` })
  evidences.push({ label: 'Amostras treino/val/teste', value: `${model.trainSize}/${model.validationSize}/${model.testSize}` })
  if (model.metrics?.accuracy != null) evidences.push({ label: 'Acurácia (teste)', value: `${formatNum(model.metrics.accuracy * 100, 2)}%` })
  if (model.metrics?.brierScore != null) evidences.push({ label: 'Brier (teste)', value: formatNum(model.metrics.brierScore, 4) })
  if (model.metrics?.logLoss != null) evidences.push({ label: 'LogLoss (teste)', value: formatNum(model.metrics.logLoss, 4) })
  evidences.push({ label: 'Calibração', value: calibrated ? `Platt ativa (A=${formatNum(model.calibration?.a ?? 0, 3)}, B=${formatNum(model.calibration?.b ?? 0, 3)})` : 'Não aplicada/sem melhora' })
  evidences.push({ label: 'Drift', value: `${drift.status} (${drift.score}/100)` })
  if (model.walkForward?.length) evidences.push({ label: 'Walk-forward', value: `${model.walkForward.length} janela(s)` })
  if (model.selectedBy) evidences.push({ label: 'Modelo selecionado', value: model.selectedBy })

  // 20.8 explicação
  for (const c of contributions.slice(0, 4)) {
    evidences.push({ label: `Contribuição ${c.name}`, value: `${c.direction} (${formatNum(c.contribution, 4)})`, detail: `peso=${formatNum(c.weight, 4)} valor=${formatNum(c.value, 4)}` })
  }

  reasons.push(`Modelo local ${model.type} treinado em ${model.datasetSize} amostras (split cronológico).`)
  reasons.push(`Probabilidade estimada (bruta): CALL ${formatNum(pUpRaw * 100, 2)}% / PUT ${formatNum((1 - pUpRaw) * 100, 2)}%.`)
  reasons.push(calibrated ? `Probabilidade calibrada (Platt): CALL ${formatNum(pUp * 100, 2)}% / PUT ${formatNum(pDown * 100, 2)}%.` : 'Calibração indisponível ou sem melhora; usando probabilidade bruta apenas internamente.')
  if (drift.status !== 'ok') reasons.push(`Drift ${drift.status} (score ${drift.score}/100): ${drift.details.slice(0, 2).join(' | ')}`)
  if (direction === 'WAIT') reasons.push('Probabilidade abaixo do limiar mínimo de decisão (55%) - saída WAIT.')
  reasons.push('Esta probabilidade é estatística do modelo local e depende da qualidade/representatividade dos dados de treino.')

  const readyForProduction = criteria.passed && calibrated && !driftBlocks && (model.testSize >= 20)
  const status: SpecialistResult['status'] = driftBlocks ? 'blocked' : 'ok'

  if (driftBlocks) {
    missing.push('Drift alto detectado: probabilidade bloqueada até retreino/revalidação.')
  }
  if (!calibrated) {
    missing.push('Calibração não validada: probabilidade calibrada não disponível para exibição.')
  }

  return {
    probability: readyForProduction ? probability : null,
    id: 'ml',
    name: 'IA 08 - ML Estatístico',
    role: 'Classificador estatístico (regressão logística / calibração / walk-forward)',
    status,
    direction: driftBlocks ? 'WAIT' : direction,
    technicalConfidence: readyForProduction ? clamp(Math.round(probability * 100), 0, 95) : 0,
    dataQuality: clamp(Math.round((candles.length / 80) * 100), 0, 100),
    evidences,
    missing,
    justification: reasons.join(' '),
    meta: {
      trained: true,
      pUp,
      pDown,
      pUpRaw,
      calibrated,
      readyForProduction,
      criteria,
      drift,
      featureSchema: model.featureSchema,
      featureNames: model.featureNames,
      topContributions: contributions,
      trainedAt: model.trainedAt,
      metrics: model.metrics,
      walkForward: model.walkForward,
      calibration: model.calibration,
      selectedBy: model.selectedBy,
      modelType: model.type,
      modelVersion: model.version,
    },
  }
}
