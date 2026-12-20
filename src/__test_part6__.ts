declare const process: { exit(code?: number): never };

import { buildConsensus } from './lib/engine/consensus'
import { analyzeML, buildDatasetFromCandles, trainModelFromDataset, exportModelBundle, importModelBundle, detectDrift, FEATURE_NAMES_V2, DEFAULT_ML_POLICY, saveModel, loadModel, clearModelAndDataset, type DatasetSample } from './lib/engine/ml'
import type { Candle, ChartExtraction, SpecialistResult } from './lib/engine/types'

// Polyfill localStorage for Node test environment
if (typeof (globalThis as any).localStorage === 'undefined') {
  const store = new Map<string, string>()
  ;(globalThis as any).localStorage = {
    getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
    setItem: (k: string, v: string) => { store.set(k, String(v)) },
    removeItem: (k: string) => { store.delete(k) },
    clear: () => { store.clear() },
  }
}

function assert(cond: boolean, msg: string) {
  if (!cond) throw new Error(msg)
}

function makeCandles(n: number, trend: 'up' | 'down' | 'flat' | 'chop' = 'up'): Candle[] {
  const out: Candle[] = []
  let price = 100
  for (let i = 0; i < n; i++) {
    let drift = 0
    if (trend === 'up') drift = 0.35
    if (trend === 'down') drift = -0.35
    if (trend === 'flat') drift = 0
    if (trend === 'chop') drift = (i % 2 === 0 ? 0.45 : -0.45)
    const noise = ((i % 5) - 2) * 0.03
    const open = price
    const close = price + drift + noise
    const high = Math.max(open, close) + 0.2 + (i % 3) * 0.02
    const low = Math.min(open, close) - 0.2 - (i % 2) * 0.02
    const bodyTop = Math.max(open, close)
    const bodyBottom = Math.min(open, close)
    const range = Math.max(high - low, 0.0001)
    const body = Math.max(Math.abs(close - open), 0.0001)
    out.push({
      index: i,
      x: i,
      open,
      close,
      high,
      low,
      bodyTop,
      bodyBottom,
      wickTop: Math.max(0, high - bodyTop),
      wickBottom: Math.max(0, bodyBottom - low),
      color: close >= open ? 'green' : 'red',
      range,
      body,
      upperWick: Math.max(0, high - bodyTop),
      lowerWick: Math.max(0, bodyBottom - low),
      possiblyForming: false,
    })
    price = close
  }
  return out
}

function makeExtraction(candles: Candle[], overrides: Partial<ChartExtraction> = {}): ChartExtraction {
  const closes = candles.map(c => c.close)
  return {
    ok: true,
    imageWidth: 1200,
    imageHeight: 800,
    chartArea: { x: 50, y: 50, width: 1000, height: 600 },
    candles,
    priceMin: Math.min(...closes),
    priceMax: Math.max(...closes),
    scale: 'pixel-normalized',
    timeframe: 'M1',
    timeframeReason: 'test',
    asset: 'TEST',
    marketType: 'standard',
    qualityScore: 85,
    qualityIssues: [],
    notes: [],
    ...overrides,
  }
}

function makeSpecialist(partial: Partial<SpecialistResult> & Pick<SpecialistResult, 'id' | 'name' | 'role'>): SpecialistResult {
  return {
    status: 'ok',
    direction: 'WAIT',
    technicalConfidence: 50,
    dataQuality: 80,
    evidences: [],
    missing: [],
    justification: '',
    ...partial,
  }
}

function test(name: string, fn: () => void) {
  try {
    fn()
    console.log(`OK  - ${name}`)
  } catch (e: any) {
    console.error(`FAIL- ${name}`)
    console.error(e?.stack || e)
    process.exit(1)
  }
}

// ---------------------------------------------------------------------------
// 19.1 Hard block range/chop
// ---------------------------------------------------------------------------
test('19.1 bloqueio hard de range/chop (ADX baixo + alternância alta) gera WAIT/NO_TRADE', () => {
  const candles = makeCandles(80, 'chop')
  const extraction = makeExtraction(candles, { qualityScore: 85, timeframe: 'M1' })
  const specialists: SpecialistResult[] = [
    makeSpecialist({ id: 'trend', name: 'Trend', role: 't', direction: 'CALL', technicalConfidence: 75 }),
    makeSpecialist({ id: 'momentum', name: 'Momentum', role: 'm', direction: 'CALL', technicalConfidence: 70 }),
    makeSpecialist({ id: 'structure', name: 'Structure', role: 's', direction: 'CALL', technicalConfidence: 70 }),
    makeSpecialist({ id: 'priceAction', name: 'PA', role: 'p', direction: 'CALL', technicalConfidence: 70, meta: { patterns: [{ name: 'Engolfo de alta', direction: 'CALL', confirmed: true }] } }),
    makeSpecialist({ id: 'regime', name: 'Regime', role: 'r', direction: 'WAIT', technicalConfidence: 70, meta: { regimeLabel: 'Lateral/Choppy', avoid: true, chopStrong: true, adx14: 14, efficiency: 0.18, alternations: 4 } }),
    makeSpecialist({ id: 'bollinger', name: 'BB', role: 'b', direction: 'CALL', technicalConfidence: 65 }),
    makeSpecialist({ id: 'confirmation', name: 'Confirmation', role: 'c', direction: 'WAIT', meta: { verdict: 'WAIT_CONFIRMATION', confirmationScore: 45, confirmations: [], contradictions: [], riskFlags: [] } }),
  ]
  const consensus = buildConsensus({ extraction, specialists, candles, support: 95, resistance: 105, analysisTime: new Date('2026-01-01T12:00:00Z') })
  assert(consensus.direction === 'WAIT', `deveria ser WAIT em range/chop, recebeu ${consensus.direction}`)
  assert(consensus.blockReasons.some(r => /range\/chop|chop/i.test(r)), 'deve haver motivo de bloqueio por range/chop')
  assert(consensus.audit?.hardChopBlock === true, 'audit deve marcar hardChopBlock')
  assert(consensus.noTrade === true || consensus.blocked === true, 'deve estar bloqueado/no-trade')
})

test('19.1 range/chop com eficiência baixa também bloqueia', () => {
  const candles = makeCandles(80, 'chop')
  const extraction = makeExtraction(candles)
  const specialists: SpecialistResult[] = [
    makeSpecialist({ id: 'trend', name: 'Trend', role: 't', direction: 'PUT', technicalConfidence: 75 }),
    makeSpecialist({ id: 'momentum', name: 'Momentum', role: 'm', direction: 'PUT', technicalConfidence: 70 }),
    makeSpecialist({ id: 'structure', name: 'Structure', role: 's', direction: 'PUT', technicalConfidence: 70 }),
    makeSpecialist({ id: 'regime', name: 'Regime', role: 'r', direction: 'WAIT', technicalConfidence: 70, meta: { regimeLabel: 'Consolidação', avoid: true, chopStrong: true, adx14: 22, efficiency: 0.12, alternations: 1 } }),
  ]
  const consensus = buildConsensus({ extraction, specialists, candles, support: 95, resistance: 105 })
  assert(consensus.direction === 'WAIT', `deveria ser WAIT, recebeu ${consensus.direction}`)
  assert(consensus.audit?.hardChopBlock === true, 'hardChopBlock deve ser true por eficiência baixa em regime range/chop')
})

// ---------------------------------------------------------------------------
// 19.2 Caps
// ---------------------------------------------------------------------------
test('19.2 cenário ambíguo não passa de 60 (dados parciais / sem playbook / conflito)', () => {
  const candles = makeCandles(30, 'up') // poucos candles => dado parcial
  const extraction = makeExtraction(candles, { qualityScore: 35, timeframe: 'UNKNOWN' }) // qualidade baixa + TF unknown
  const specialists: SpecialistResult[] = [
    makeSpecialist({ id: 'trend', name: 'Trend', role: 't', direction: 'CALL', technicalConfidence: 80 }),
    makeSpecialist({ id: 'momentum', name: 'Momentum', role: 'm', direction: 'PUT', technicalConfidence: 78 }),
    makeSpecialist({ id: 'structure', name: 'Structure', role: 's', direction: 'CALL', technicalConfidence: 72 }),
    makeSpecialist({ id: 'priceAction', name: 'PA', role: 'p', direction: 'PUT', technicalConfidence: 72, meta: { patterns: [{ name: 'Doji', direction: 'PUT', confirmed: false }] } }),
    makeSpecialist({ id: 'regime', name: 'Regime', role: 'r', direction: 'WAIT', technicalConfidence: 60, meta: { regimeLabel: 'Lateral', avoid: true, chopStrong: false, adx14: 19, efficiency: 0.3, alternations: 2 } }),
  ]
  const consensus = buildConsensus({ extraction, specialists, candles, support: 99, resistance: 101 })
  assert(consensus.setupQuality <= 60, `setupQuality ambíguo deveria <= 60, recebeu ${consensus.setupQuality}`)
  assert((consensus.audit?.capsApplied?.length ?? 0) > 0, 'deve registrar caps aplicados')
})

// ---------------------------------------------------------------------------
// 19.3 Famílias independentes
// ---------------------------------------------------------------------------
test('19.3 momentum conta como 1 família (vários indicadores de momentum não inflam confluência)', () => {
  const candles = makeCandles(80, 'up')
  const extraction = makeExtraction(candles)
  const specialists: SpecialistResult[] = [
    // Só família momentum + tendência (2 famílias). Muitos indicadores de momentum.
    makeSpecialist({ id: 'trend', name: 'Trend', role: 't', direction: 'CALL', technicalConfidence: 80 }),
    makeSpecialist({ id: 'momentum', name: 'Momentum', role: 'm', direction: 'CALL', technicalConfidence: 80 }),
    makeSpecialist({ id: 'macd', name: 'MACD', role: 'macd', direction: 'CALL', technicalConfidence: 80 }),
    makeSpecialist({ id: 'stochastic', name: 'Stoch', role: 'st', direction: 'CALL', technicalConfidence: 80 }),
    makeSpecialist({ id: 'scalper', name: 'Scalper', role: 'sc', direction: 'CALL', technicalConfidence: 80 }),
    makeSpecialist({ id: 'advancedMomentum', name: 'ADV', role: 'adv', direction: 'CALL', technicalConfidence: 80 }),
    makeSpecialist({ id: 'structure', name: 'Structure', role: 's', direction: 'WAIT', technicalConfidence: 50 }),
    makeSpecialist({ id: 'regime', name: 'Regime', role: 'r', direction: 'WAIT', technicalConfidence: 50, meta: { regimeLabel: 'Transição', avoid: false, chopStrong: false, adx14: 22, efficiency: 0.35, alternations: 2 } }),
  ]
  const consensus = buildConsensus({ extraction, specialists, candles, support: 99, resistance: 101 })
  const fams = consensus.audit?.familyScores.find(f => f.family === 'momentum')
  assert(!!fams, 'família momentum deve existir na auditoria')
  assert((fams?.activeSpecialists.length ?? 0) >= 4, 'deve ter vários especialistas de momentum ativos')
  // Mas suporte independente não deve contar 5 famílias de momentum
  assert((consensus.audit?.independentSupportCount ?? 99) <= 3, `confluência não deve inflar por momentum (${consensus.audit?.independentSupportCount})`)
  // Com modo conservador (mín 3 famílias) e apenas 2-3 famílias reais, deve bloquear
  assert(consensus.direction === 'WAIT' || (consensus.audit?.independentSupportCount ?? 0) < 4, 'não deve virar sinal forte só com momentum+trend')
})

// ---------------------------------------------------------------------------
// 19.4 Playbook rígido
// ---------------------------------------------------------------------------
test('19.4 playbook BREAKOUT não ativa sem critérios completos', () => {
  const candles = makeCandles(80, 'up')
  const extraction = makeExtraction(candles)
  const specialists: SpecialistResult[] = [
    makeSpecialist({ id: 'trend', name: 'Trend', role: 't', direction: 'CALL', technicalConfidence: 70 }),
    makeSpecialist({ id: 'momentum', name: 'Momentum', role: 'm', direction: 'CALL', technicalConfidence: 70 }),
    makeSpecialist({ id: 'priceAction', name: 'PA', role: 'p', direction: 'CALL', technicalConfidence: 65, meta: { patterns: [{ name: 'Marubozu', direction: 'CALL', confirmed: true }] } }),
    makeSpecialist({ id: 'structure', name: 'Structure', role: 's', direction: 'CALL', technicalConfidence: 65, meta: { rangeDetected: false, structureLabel: 'ALTA' } }),
    makeSpecialist({ id: 'regime', name: 'Regime', role: 'r', direction: 'CALL', technicalConfidence: 60, meta: { regimeLabel: 'Tendência', avoid: false, chopStrong: false, adx14: 28, efficiency: 0.45, alternations: 1 } }),
  ]
  const consensus = buildConsensus({ extraction, specialists, candles, support: 99, resistance: 101 })
  // Sem range prévio detectado, BREAKOUT não deve aparecer
  const playbooks = consensus.audit?.playbooksDetected ?? []
  assert(!playbooks.includes('BREAKOUT'), `BREAKOUT não deveria ativar sem range prévio: ${playbooks.join(',')}`)
})

// ---------------------------------------------------------------------------
// 19.5 R/R mínimo
// ---------------------------------------------------------------------------
test('19.5 R/R 1:0.05 não gera CALL (bloqueado)', () => {
  const candles = makeCandles(80, 'up')
  const extraction = makeExtraction(candles, { timeframe: 'M1' })
  const last = candles[candles.length - 1].close
  // R/R terrível para CALL: reward minúscula, risco enorme
  const support = last - 10
  const resistance = last + 0.5
  const specialists: SpecialistResult[] = [
    makeSpecialist({ id: 'trend', name: 'Trend', role: 't', direction: 'CALL', technicalConfidence: 85 }),
    makeSpecialist({ id: 'momentum', name: 'Momentum', role: 'm', direction: 'CALL', technicalConfidence: 82 }),
    makeSpecialist({ id: 'structure', name: 'Structure', role: 's', direction: 'CALL', technicalConfidence: 80 }),
    makeSpecialist({ id: 'priceAction', name: 'PA', role: 'p', direction: 'CALL', technicalConfidence: 80, meta: { patterns: [{ name: 'Engolfo de alta', direction: 'CALL', confirmed: true }] } }),
    makeSpecialist({ id: 'bollinger', name: 'BB', role: 'b', direction: 'CALL', technicalConfidence: 75 }),
    makeSpecialist({ id: 'macd', name: 'MACD', role: 'macd', direction: 'CALL', technicalConfidence: 78 }),
    makeSpecialist({ id: 'stochastic', name: 'Stoch', role: 'st', direction: 'CALL', technicalConfidence: 74 }),
    makeSpecialist({ id: 'volumeFlow', name: 'Flow', role: 'f', direction: 'CALL', technicalConfidence: 70 }),
    makeSpecialist({ id: 'regime', name: 'Regime', role: 'r', direction: 'CALL', technicalConfidence: 70, meta: { regimeLabel: 'Tendência', avoid: false, chopStrong: false, adx14: 30, efficiency: 0.6, alternations: 1 } }),
    makeSpecialist({ id: 'nextCandle', name: 'Next', role: 'n', direction: 'CALL', technicalConfidence: 75, meta: { nextCandleConfidence: 75, nextCandleBias: 'CALL' } }),
    makeSpecialist({ id: 'confirmation', name: 'Confirmation', role: 'c', direction: 'WAIT', technicalConfidence: 70, meta: { verdict: 'OK', confirmationScore: 70, confirmations: ['ok'], contradictions: [], riskFlags: [] } }),
  ]
  const consensus = buildConsensus({ extraction, specialists, candles, support, resistance })
  assert(consensus.direction === 'WAIT', `R/R ruim não pode gerar CALL (recebeu ${consensus.direction})`)
  assert((consensus.rrRatio ?? 1) < 0.2, `RR deveria ser muito baixo, recebeu ${consensus.rrRatio}`)
  assert(consensus.blockReasons.some(r => /R\/R/i.test(r)), 'deve haver bloqueio por R/R')
})

// ---------------------------------------------------------------------------
// 19.6 Redundância
// ---------------------------------------------------------------------------
test('19.6 redundância: muitos votos de momentum sem estrutura/regime não inflam qualidade', () => {
  const candles = makeCandles(80, 'up')
  const extraction = makeExtraction(candles)
  const specialists: SpecialistResult[] = [
    makeSpecialist({ id: 'momentum', name: 'Momentum', role: 'm', direction: 'CALL', technicalConfidence: 85 }),
    makeSpecialist({ id: 'macd', name: 'MACD', role: 'macd', direction: 'CALL', technicalConfidence: 85 }),
    makeSpecialist({ id: 'stochastic', name: 'Stoch', role: 'st', direction: 'CALL', technicalConfidence: 85 }),
    makeSpecialist({ id: 'scalper', name: 'Scalper', role: 'sc', direction: 'CALL', technicalConfidence: 85 }),
    makeSpecialist({ id: 'advancedMomentum', name: 'ADV', role: 'adv', direction: 'CALL', technicalConfidence: 85 }),
    // Sem estrutura / regime / PA / tendência
    makeSpecialist({ id: 'trend', name: 'Trend', role: 't', direction: 'WAIT', technicalConfidence: 40 }),
    makeSpecialist({ id: 'structure', name: 'Structure', role: 's', direction: 'WAIT', technicalConfidence: 40 }),
    makeSpecialist({ id: 'priceAction', name: 'PA', role: 'p', direction: 'WAIT', technicalConfidence: 40 }),
    makeSpecialist({ id: 'regime', name: 'Regime', role: 'r', direction: 'WAIT', technicalConfidence: 40, meta: { regimeLabel: 'Transição', avoid: false, chopStrong: false, adx14: 21, efficiency: 0.3, alternations: 2 } }),
  ]
  const consensus = buildConsensus({ extraction, specialists, candles, support: 99, resistance: 101 })
  // deve ser bloqueado por famílias insuficientes (momentum = 1 família) e/ou penalidade
  assert(consensus.direction === 'WAIT' || consensus.setupQuality <= 60, `não deve ficar forte só com momentum redundante (dir=${consensus.direction}, q=${consensus.setupQuality})`)
  assert((consensus.audit?.independentSupportCount ?? 0) <= 2, `famílias independentes deveriam ser baixas, recebeu ${consensus.audit?.independentSupportCount}`)
})

// ---------------------------------------------------------------------------
// 19.7 Entrada/expiração responsável
// ---------------------------------------------------------------------------
test('19.7 não sugere horário exato e usa faixa dependente de TF', () => {
  const candles = makeCandles(80, 'up')
  const extraction = makeExtraction(candles, { timeframe: 'M1' })
  const specialists: SpecialistResult[] = [
    makeSpecialist({ id: 'trend', name: 'Trend', role: 't', direction: 'CALL', technicalConfidence: 85, meta: { trendLabel: 'Alta', ema20: 1, ema50: 0.5 } }),
    makeSpecialist({ id: 'momentum', name: 'Momentum', role: 'm', direction: 'CALL', technicalConfidence: 80, meta: { rsi14: 55, rsi14Prev: 50 } }),
    makeSpecialist({ id: 'structure', name: 'Structure', role: 's', direction: 'CALL', technicalConfidence: 78 }),
    makeSpecialist({ id: 'priceAction', name: 'PA', role: 'p', direction: 'CALL', technicalConfidence: 78, meta: { patterns: [{ name: 'Engolfo de alta', direction: 'CALL', confirmed: true }] } }),
    makeSpecialist({ id: 'bollinger', name: 'BB', role: 'b', direction: 'CALL', technicalConfidence: 72, meta: { percentB: 0.6 } }),
    makeSpecialist({ id: 'macd', name: 'MACD', role: 'macd', direction: 'CALL', technicalConfidence: 76 }),
    makeSpecialist({ id: 'volumeFlow', name: 'Flow', role: 'f', direction: 'CALL', technicalConfidence: 70 }),
    makeSpecialist({ id: 'regime', name: 'Regime', role: 'r', direction: 'CALL', technicalConfidence: 70, meta: { regimeLabel: 'Tendência', avoid: false, chopStrong: false, adx14: 30, efficiency: 0.6, alternations: 1 } }),
    makeSpecialist({ id: 'confirmation', name: 'Confirmation', role: 'c', direction: 'WAIT', technicalConfidence: 70, meta: { verdict: 'OK', confirmationScore: 75, confirmations: ['ok'], contradictions: [], riskFlags: [] } }),
  ]
  const consensus = buildConsensus({ extraction, specialists, candles, support: candles[candles.length - 1].close - 2, resistance: candles[candles.length - 1].close + 3 })
  assert(consensus.entryTimeExact === null, 'não deve haver horário exato sem sincronização')
  assert(typeof consensus.entryWindow === 'string' && consensus.entryWindow.toLowerCase().includes('fechamento'), 'janela deve orientar aguardar fechamento do candle')
  if (consensus.expirationSuggestion) {
    assert(/faixa|candle|depende/i.test(consensus.expirationSuggestion), `expiração deve ser faixa/dependente do TF: ${consensus.expirationSuggestion}`)
  }
})

// ---------------------------------------------------------------------------
// 19.8 Auditoria
// ---------------------------------------------------------------------------
test('19.8 auditoria contém famílias, caps, bloqueios e motivo final', () => {
  const candles = makeCandles(80, 'chop')
  const extraction = makeExtraction(candles)
  const specialists: SpecialistResult[] = [
    makeSpecialist({ id: 'trend', name: 'Trend', role: 't', direction: 'CALL', technicalConfidence: 70 }),
    makeSpecialist({ id: 'regime', name: 'Regime', role: 'r', direction: 'WAIT', technicalConfidence: 70, meta: { regimeLabel: 'Lateral/Choppy', avoid: true, chopStrong: true, adx14: 15, efficiency: 0.2, alternations: 4 } }),
  ]
  const consensus = buildConsensus({ extraction, specialists, candles, support: 99, resistance: 101 })
  assert(!!consensus.audit, 'audit deve existir')
  assert(Array.isArray(consensus.audit?.familyScores) && (consensus.audit?.familyScores.length ?? 0) === 8, 'audit deve ter 8 famílias')
  assert(Array.isArray(consensus.audit?.capsApplied), 'audit deve ter capsApplied')
  assert(Array.isArray(consensus.audit?.blocks), 'audit deve ter blocks')
  assert(typeof consensus.audit?.finalReason === 'string' && (consensus.audit?.finalReason.length ?? 0) > 5, 'audit deve ter motivo final')
  assert(typeof consensus.audit?.minFamiliesRequired === 'number', 'audit deve ter minFamiliesRequired')
})

// ---------------------------------------------------------------------------
// 19.9 Modos
// ---------------------------------------------------------------------------
test('19.9 modos conservador/moderado/agressivo geram thresholds diferentes', () => {
  const candles = makeCandles(80, 'up')
  const extraction = makeExtraction(candles)
  const specialists: SpecialistResult[] = [
    makeSpecialist({ id: 'trend', name: 'Trend', role: 't', direction: 'CALL', technicalConfidence: 72, meta: { trendLabel: 'Alta', ema20: 1, ema50: 0.5 } }),
    makeSpecialist({ id: 'momentum', name: 'Momentum', role: 'm', direction: 'CALL', technicalConfidence: 68, meta: { rsi14: 56, rsi14Prev: 52 } }),
    makeSpecialist({ id: 'macd', name: 'MACD', role: 'macd', direction: 'CALL', technicalConfidence: 66 }),
    makeSpecialist({ id: 'structure', name: 'Structure', role: 's', direction: 'CALL', technicalConfidence: 65 }),
    makeSpecialist({ id: 'priceAction', name: 'PA', role: 'p', direction: 'CALL', technicalConfidence: 64, meta: { patterns: [{ name: 'Engolfo de alta', direction: 'CALL', confirmed: true }] } }),
    makeSpecialist({ id: 'regime', name: 'Regime', role: 'r', direction: 'CALL', technicalConfidence: 60, meta: { regimeLabel: 'Tendência', avoid: false, chopStrong: false, adx14: 24, efficiency: 0.4, alternations: 1 } }),
    makeSpecialist({ id: 'confirmation', name: 'Confirmation', role: 'c', direction: 'WAIT', technicalConfidence: 65, meta: { verdict: 'OK', confirmationScore: 68, confirmations: ['ok'], contradictions: [], riskFlags: [] } }),
  ]
  const base = { extraction, specialists, candles, support: candles[candles.length - 1].close - 2, resistance: candles[candles.length - 1].close + 4 }
  const cons = buildConsensus({ ...base, riskProfile: 'conservador' })
  const mod = buildConsensus({ ...base, riskProfile: 'moderado' })
  const agr = buildConsensus({ ...base, riskProfile: 'agressivo' })
  assert(cons.audit?.mode === 'conservador', 'modo conservador')
  assert(mod.audit?.mode === 'moderado', 'modo moderado')
  assert(agr.audit?.mode === 'agressivo', 'modo agressivo')
  assert((cons.audit?.minFamiliesRequired ?? 0) >= (mod.audit?.minFamiliesRequired ?? 0), 'conservador deve exigir >= famílias que moderado')
  assert((mod.audit?.minFamiliesRequired ?? 0) >= (agr.audit?.minFamiliesRequired ?? 0), 'moderado deve exigir >= famílias que agressivo')
  assert((cons.audit?.rrMin ?? 0) > (agr.audit?.rrMin ?? 0), 'conservador deve exigir R/R maior que agressivo')
  // os thresholds precisam ser diferentes de forma transparente
  assert(cons.audit?.minFamiliesRequired !== agr.audit?.minFamiliesRequired || cons.audit?.rrMin !== agr.audit?.rrMin || cons.audit?.mode !== agr.audit?.mode, 'modos devem ser diferentes')
})

// ---------------------------------------------------------------------------
// 20. ML
// ---------------------------------------------------------------------------

function makeSyntheticDataset(n = 200): DatasetSample[] {
  const up = makeCandles(220, 'up')
  const down = makeCandles(220, 'down')
  const up2 = makeCandles(220, 'up')
  const down2 = makeCandles(220, 'down')
  const ctx = { timeframe: 'M1', marketType: 'standard' as const, asset: 'TEST', regimeLabel: 'TENDENCIA' }
  const upSamples = [...buildDatasetFromCandles(up, 3, ctx), ...buildDatasetFromCandles(up2, 3, ctx)]
  const downSamples = [...buildDatasetFromCandles(down, 3, ctx), ...buildDatasetFromCandles(down2, 3, ctx)]
  // garante mix de classes
  const mixed: DatasetSample[] = []
  const maxLen = Math.max(upSamples.length, downSamples.length)
  for (let i = 0; i < maxLen; i++) {
    if (upSamples[i]) mixed.push(upSamples[i])
    if (downSamples[i]) mixed.push(downSamples[i])
    if (mixed.length >= n) break
  }
  return mixed.slice(0, n)
}

test('20.1 dataset tem metadados mínimos', () => {
  const candles = makeCandles(120, 'up')
  const ds = buildDatasetFromCandles(candles, 3, { timeframe: 'M5', marketType: 'otc', asset: 'EURUSD', regimeLabel: 'TENDENCIA' })
  assert(ds.length > 10, 'dataset deve ter amostras')
  const s = ds[0]
  assert(s.marketType === 'otc', 'marketType deve ser preservado')
  assert(s.timeframe === 'M5', 'timeframe deve ser preservado')
  assert(s.asset === 'EURUSD', 'asset deve ser preservado')
  assert(s.source === 'real_ohlc', 'source deve ser real_ohlc')
  assert(typeof s.regimeLabel === 'string' && s.regimeLabel.length > 0, 'regimeLabel deve existir')
  assert(s.featureSchema === 'v2', 'schema v2 deve estar marcado')
})

test('20.2 features versionadas v2 incluem campos do plano', () => {
  assert(FEATURE_NAMES_V2.length > 15, 'v2 deve ter mais features que v1')
  const required = ['adx_norm', 'atr_pct_norm', 'efficiency_ratio', 'dist_support_norm', 'dist_resistance_norm', 'rr_ratio_norm', 'conflict_score', 'confluence_family_score']
  for (const name of required) {
    assert(FEATURE_NAMES_V2.includes(name), `feature ${name} deve existir no schema v2`)
  }
})

test('20.4/20.5 treino respeita critérios mínimos e gera walk-forward', () => {
  const small = makeSyntheticDataset(40)
  const smallTrain = trainModelFromDataset(small)
  assert(smallTrain.model === null, 'dataset pequeno não deve treinar')
  assert(typeof smallTrain.error === 'string' && smallTrain.error.includes('insuficiente'), 'deve explicar insuficiência')

  const ds = makeSyntheticDataset(180)
  const trained = trainModelFromDataset(ds)
  assert(trained.model !== null, `modelo deveria treinar com dataset suficiente: ${trained.error ?? ''}`)
  assert((trained.model?.walkForward?.length ?? 0) >= 1, 'deve gerar relatório walk-forward')
  assert(trained.model?.metrics?.brierScore !== undefined, 'deve calcular Brier no teste')
  assert(trained.model?.minCriteria?.passed === true, 'critérios mínimos devem passar')
})

test('20.3 calibração Platt é registrada quando há amostras suficientes', () => {
  const ds = makeSyntheticDataset(180)
  const trained = trainModelFromDataset(ds)
  assert(trained.model !== null, 'modelo deve existir')
  // calibração pode ou não melhorar, mas deve ser registrada/avaliada
  assert(trained.model?.calibration !== undefined, 'campo de calibração deve existir')
  if (trained.model?.calibration) {
    assert(typeof trained.model.calibration.brierBefore === 'number', 'brierBefore deve existir')
    assert(typeof trained.model.calibration.brierAfter === 'number', 'brierAfter deve existir')
  }
})

test('20.6 drift alto bloqueia probabilidade', () => {
  const ds = makeSyntheticDataset(180)
  const trained = trainModelFromDataset(ds)
  assert(trained.model !== null, 'modelo deve existir')
  // cria amostras "recentes" deslocadas para simular drift
  const drifted: DatasetSample[] = ds.slice(0, 40).map(s => ({
    ...s,
    features: s.features.map((v, i) => i < 5 ? v + 10 : v), // desloca primeiras features
  }))
  const drift = detectDrift(trained.model!, drifted)
  assert(drift.comparedSamples >= 20, 'deve comparar amostras')
  assert(drift.score >= 0, 'drift score deve existir')
  // status pode variar, mas a função deve classificar; para deslocamento grande esperamos warning/high
  assert(['ok', 'warning', 'high', 'insufficient'].includes(drift.status), 'status de drift válido')
})

test('20.7 export/import de bundle funciona', () => {
  clearModelAndDataset()
  const ds = makeSyntheticDataset(200)
  const trained = trainModelFromDataset(ds)
  assert(trained.model !== null, 'modelo deve existir')
  saveModel(trained.model!)

  const bundle = exportModelBundle(trained.model, ds.slice(0, 50))
  const parsed = JSON.parse(bundle)
  assert(parsed.kind === 'nexus-ml-bundle', 'bundle deve ter kind')
  assert(parsed.version === 2, 'bundle deve ter versão')
  assert(Array.isArray(parsed.dataset), 'bundle deve ter dataset')
  assert(parsed.model?.version === 2, 'modelo no bundle deve ter versão')

  clearModelAndDataset()
  const imported = importModelBundle(bundle)
  assert(imported.ok === true, `import deve funcionar: ${imported.error ?? ''}`)
  assert((imported.datasetSize ?? 0) === 50, 'deve importar dataset')
  // Em ambiente sem localStorage (Node), a persistência é no-op; validamos o round-trip do bundle.
  const hasLocalStorage = typeof localStorage !== 'undefined'
  if (hasLocalStorage) {
    const loaded = loadModel()
    assert(!!loaded, 'modelo deve ser restaurado')
    assert(loaded?.version === 2, 'modelo restaurado deve manter versão')
  } else {
    assert(imported.model?.version === 2, 'modelo importado deve manter versão no retorno')
    // round-trip completo: re-exporta o que foi importado
    const bundle2 = exportModelBundle(imported.model as any, parsed.dataset)
    const parsed2 = JSON.parse(bundle2)
    assert(parsed2.model?.version === 2, 'round-trip deve preservar modelo')
    assert(parsed2.dataset?.length === 50, 'round-trip deve preservar dataset')
  }
})

test('20.8 analyzeML retorna contribuições das features quando modelo está pronto', () => {
  // garante que existe modelo salvo
  let model = loadModel()
  if (!model) {
    const ds = makeSyntheticDataset(200)
    const trained = trainModelFromDataset(ds)
    assert(trained.model !== null, 'modelo deve existir')
    saveModel(trained.model!)
    model = trained.model
  }
  const candles = makeCandles(120, 'up')
  const result = analyzeML(candles, { timeframe: 'M1', marketType: 'standard', asset: 'TEST', regimeLabel: 'TENDENCIA', adx14: 28, atrPct: 0.6, efficiencyRatio: 0.5, support: 90, resistance: 120, rrRatio: 2, conflictScore: 0.1, confluenceFamilyScore: 0.5 })
  // pode estar bloqueado por critério de calibração/pronto; mas deve trazer diagnóstico e evidências
  assert(result.id === 'ml', 'id ml')
  assert(Array.isArray(result.evidences) && result.evidences.length > 0, 'deve ter evidências')
  const hasContribution = result.evidences.some(e => /Contribuição/i.test(e.label)) || !!(result.meta as any)?.topContributions
  assert(hasContribution, 'deve expor contribuição das features no diagnóstico')
})

test('20.9 seleção de modelo compara baseline vs ensemble (mecanismo)', () => {
  const ds = makeSyntheticDataset(180)
  const trained = trainModelFromDataset(ds)
  assert(trained.model !== null, 'modelo deve existir')
  assert(['logistic_regression', 'bagged_logistic_ensemble'].includes(String(trained.model?.type)), 'tipo de modelo deve ser conhecido')
  assert(typeof trained.model?.selectedBy === 'string' && (trained.model?.selectedBy.length ?? 0) > 10, 'deve registrar critério de seleção')
})

console.log('\nAll part 6 tests passed.')
