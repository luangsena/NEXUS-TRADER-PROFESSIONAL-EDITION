declare const process: { exit(code?: number): never };

import { analyzeAdvancedMomentum } from './lib/engine/advancedMomentum'
import { analyzeScalper } from './lib/engine/scalper'
import { analyzeMasterDecision } from './lib/engine/masterDecision'
import { analyzeNextCandle } from './lib/engine/nextCandle'
import { analyzeConfirmation } from './lib/engine/confirmation'
import { buildConsensus } from './lib/engine/consensus'
import type { Candle, ChartExtraction, DataIntegrityReport, SpecialistResult } from './lib/engine/types'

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
    qualityScore: 80,
    qualityIssues: [],
    notes: [],
    ...overrides,
  }
}

function makeIntegrity(overrides: Partial<DataIntegrityReport> = {}): DataIntegrityReport {
  return {
    status: 'ok',
    score: 90,
    issues: [],
    checks: [],
    recommendedAction: 'OK',
    severitySummary: { bloqueia: 0, alerta: 0, info: 0 },
    anomalies: [],
    moduleReadiness: [],
    dataClass: 'suficiente',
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

// 14.1 / 14.2
test('14.1/14.2 advancedMomentum marca VWAP como proxy limitado e aplica teto de família momentum', () => {
  const candles = makeCandles(80, 'up')
  const r = analyzeAdvancedMomentum(candles)
  const meta: any = r.result.meta || {}
  assert(meta.vwapIsProxy === true, 'VWAP deve ser marcado como proxy')
  assert(meta.vwapContribution?.proxy === true, 'contribuição VWAP deve ser proxy')
  assert(meta.vwapContribution?.cap === 0.35, 'cap VWAP proxy deve ser 0.35')
  assert(meta.familyMomentum?.cap === 2.5, 'cap família momentum deve ser 2.5')
  assert(meta.familyMomentum?.appliedBull <= 2.5 + 1e-9, 'appliedBull não pode ultrapassar cap')
  assert(meta.familyMomentum?.appliedBear <= 2.5 + 1e-9, 'appliedBear não pode ultrapassar cap')
  const text = r.result.evidences.map(e => `${e.label} ${e.value} ${e.detail || ''}`).join(' | ').toLowerCase()
  assert(text.includes('proxy'), 'evidências devem explicitar proxy')
  assert(text.includes('família momentum'), 'evidências devem mostrar família momentum')
})

// 15.1
test('15.1 scalper isolado sem contexto retorna WAIT (não decide sozinho)', () => {
  const candles = makeCandles(80, 'up')
  const r = analyzeScalper(candles)
  assert(r.result.direction === 'WAIT', `esperado WAIT, recebido ${r.result.direction}`)
  const meta: any = r.result.meta || {}
  assert(meta.blockedByIsolation === true || meta.hasContext === false, 'deve sinalizar bloqueio por isolamento')
})

// 15.3
test('15.3 scalper bloqueia em chop/alternância alta e retorna NEUTRAL', () => {
  const candles = makeCandles(80, 'chop')
  const r = analyzeScalper(candles, {
    trendDirection: 'CALL',
    structureDirection: 'CALL',
    regimeAvoid: true,
    regimeChopStrong: true,
    adx14: 12,
    efficiency: 0.1,
    alternations: 5,
    mode: 'conservador',
  })
  assert(r.result.direction === 'WAIT', `esperado WAIT em chop, recebido ${r.result.direction}`)
})

// 15.1/15.2
test('15.2 scalper conservador por padrão e mais restritivo que agressivo', () => {
  const candles = makeCandles(80, 'up')
  const conservative = analyzeScalper(candles, { trendDirection: 'CALL', structureDirection: 'CALL', regimeAvoid: false, regimeChopStrong: false, adx14: 28, efficiency: 0.6, alternations: 1, mode: 'conservador' })
  const aggressive = analyzeScalper(candles, { trendDirection: 'CALL', structureDirection: 'CALL', regimeAvoid: false, regimeChopStrong: false, adx14: 28, efficiency: 0.6, alternations: 1, mode: 'agressivo' })
  assert((conservative.result.meta as any).mode === 'conservador', 'modo conservador esperado')
  assert((aggressive.result.meta as any).mode === 'agressivo', 'modo agressivo esperado')
  // agressivo não pode ser mais bloqueado que conservador quando contexto é bom
  const cBlocked = conservative.result.direction === 'WAIT' ? 1 : 0
  const aBlocked = aggressive.result.direction === 'WAIT' ? 1 : 0
  assert(aBlocked <= cBlocked, 'agressivo não deve ser mais restritivo que conservador no mesmo contexto bom')
})

// 16.1 / 16.2 / 16.4
test('16.1/16.2/16.4 master usa rótulo não-probabilístico, limita opportunity por bloqueios e evita expiração determinística sem TF', () => {
  const candles = makeCandles(80, 'up')
  const bad = analyzeMasterDecision(candles, {
    timeframe: 'UNKNOWN',
    regimeAvoid: true,
    regimeChopStrong: true,
    regimeLabel: 'Lateral/Chop',
    conflictStructural: true,
    dataPartial: true,
    qualityScore: 30,
  })
  assert(bad.opportunityScore <= 55, `opportunityScore deve ser limitado (<=55), recebido ${bad.opportunityScore}`)
  const meta: any = bad.result.meta || {}
  assert(String(meta.opportunityLabel || '').toLowerCase().includes('não é probabilidade'), 'label deve deixar claro que não é probabilidade')
  assert(bad.expirationMinutes === null, 'TF desconhecido não deve gerar minutos determinísticos')
  assert(typeof bad.expirationAlt === 'string' && bad.expirationAlt.toLowerCase().includes('curta'), 'TF desconhecido deve sugerir faixa curta/média')
})

// 17.1 / 17.5
test('17.1/17.5 nextCandle em chop forte fica NEUTRAL com baixa confiança e sem gatilho acionável', () => {
  const candles = makeCandles(80, 'chop')
  const r = analyzeNextCandle(candles, { qualityScore: 80, timeframe: 'M1', lastCandleForming: false })
  // força contexto de chop: função já calcula alternância/eficiência; pelo menos deve não promover ação forte
  assert(r.projection.direction === 'WAIT', `direção acionável deve ser WAIT em chop, recebido ${r.projection.direction}`)
  assert(r.projection.triggerConfirmed === false, 'gatilho não deve estar confirmado em chop')
  assert(r.projection.confidence <= 60, `confiança deve ser baixa/moderada em chop, recebido ${r.projection.confidence}`)
  assert(r.projection.outputLabel === 'SCORE_HEURISTICO', 'rótulo deve ser SCORE_HEURISTICO')
})

// 17.3
test('17.3 nextCandle limita projeção quando candle está formando / qualidade baixa', () => {
  const candles = makeCandles(80, 'up')
  candles[candles.length - 1] = { ...candles[candles.length - 1], possiblyForming: true }
  const r = analyzeNextCandle(candles, { qualityScore: 30, timeframe: 'M1', lastCandleForming: true })
  assert(r.projection.direction === 'WAIT', 'candle formando não deve gerar direção acionável')
  assert(r.projection.triggerConfirmed === false, 'sem gatilho com candle formando')
  assert(r.projection.confidence <= 55, 'confiança deve ser limitada com candle formando/qualidade baixa')
})

// 18.2 / 18.3 / 18.4
test('18.2/18.3/18.4 confirmation gera checklist, taxonomia de risco e no-trade zone', () => {
  const candles = makeCandles(80, 'chop')
  const extraction = makeExtraction(candles, { qualityScore: 80, timeframe: 'M1' })
  const integrity = makeIntegrity()
  const specs: SpecialistResult[] = [
    makeSpecialist({ id: 'trend', name: 'Trend', role: 't', direction: 'CALL' }),
    makeSpecialist({ id: 'structure', name: 'Structure', role: 's', direction: 'PUT' }),
    makeSpecialist({ id: 'priceAction', name: 'PA', role: 'p', direction: 'CALL' }),
  ]
  const conf = analyzeConfirmation({
    specialists: specs,
    candles,
    extraction,
    dataIntegrity: integrity,
    riskProfile: 'conservador',
    adx14: 12,
    bbPercentB: 0.5,
    bbBandwidth: 0.005,
    hasClearTrigger: false,
    regimeAvoid: true,
    regimeLabel: 'Lateral/Chop',
  })
  const meta: any = conf.meta || {}
  assert(Array.isArray(meta.checklist) && meta.checklist.length >= 5, 'checklist deve existir')
  assert(Array.isArray(meta.riskItems) && meta.riskItems.length > 0, 'riskItems deve existir')
  const cats = new Set((meta.riskItems as any[]).map(r => r.type))
  assert(cats.has('RISCO_MERCADO') || cats.has('RISCO_CONFLITO') || cats.has('RISCO_DADO') || cats.has('RISCO_EXECUCAO'), 'taxonomia deve estar presente')
  assert(meta.noTradeZone === true, 'no-trade zone deve ser detectada neste cenário')
  assert(meta.verdict === 'NO_TRADE' || meta.verdict === 'WAIT_CONFIRMATION', 'veredito deve bloquear operação')
})

// 18.1 (integração): NO_TRADE soberano
test('18.1 integração: NO_TRADE da confirmação não vira CALL no consenso', () => {
  const candles = makeCandles(80, 'up')
  const extraction = makeExtraction(candles, { qualityScore: 85, timeframe: 'M1' })
  const integrity = makeIntegrity()

  const specialists: SpecialistResult[] = [
    makeSpecialist({ id: 'trend', name: 'Trend', role: 't', direction: 'CALL', technicalConfidence: 85 }),
    makeSpecialist({ id: 'momentum', name: 'Momentum', role: 'm', direction: 'CALL', technicalConfidence: 82 }),
    makeSpecialist({ id: 'structure', name: 'Structure', role: 's', direction: 'CALL', technicalConfidence: 80 }),
    makeSpecialist({ id: 'priceAction', name: 'PA', role: 'p', direction: 'CALL', technicalConfidence: 80 }),
    makeSpecialist({ id: 'bollinger', name: 'BB', role: 'b', direction: 'CALL', technicalConfidence: 75 }),
    makeSpecialist({ id: 'macd', name: 'MACD', role: 'macd', direction: 'CALL', technicalConfidence: 78 }),
    makeSpecialist({ id: 'stochastic', name: 'Stoch', role: 'st', direction: 'CALL', technicalConfidence: 74 }),
    makeSpecialist({ id: 'volumeFlow', name: 'Flow', role: 'f', direction: 'CALL', technicalConfidence: 70 }),
    makeSpecialist({ id: 'regime', name: 'Regime', role: 'r', direction: 'CALL', technicalConfidence: 70, meta: { regimeLabel: 'Tendência', avoid: false, adx14: 28 } }),
    makeSpecialist({ id: 'nextCandle', name: 'Next', role: 'n', direction: 'CALL', technicalConfidence: 75, meta: { nextCandleConfidence: 75, nextCandleBias: 'CALL' } }),
    makeSpecialist({
      id: 'confirmation', name: 'Confirmation', role: 'c', direction: 'WAIT', status: 'ok', technicalConfidence: 20,
      meta: { verdict: 'NO_TRADE', confirmationScore: 20, confirmations: [], contradictions: ['x'], riskFlags: ['y'], blocksExecution: true, sovereign: true }
    }),
  ]

  const consensus = buildConsensus({ extraction, specialists, candles, support: 99, resistance: 101, analysisTime: new Date('2026-01-01T12:00:00Z') })
  assert(consensus.direction === 'WAIT', `NO_TRADE não pode virar ${consensus.direction}`)
  assert(consensus.signal === 'HOLD', `sinal deve ser HOLD, recebido ${consensus.signal}`)
  assert(consensus.noTrade === true, 'noTrade deve ser true')
  assert(consensus.blocked === true, 'blocked deve ser true')
  assert(consensus.entryTimeExact === null, 'não deve haver horário de entrada')
  assert(consensus.expirationSeconds === null && consensus.expirationMinutes === null, 'não deve haver expiração determinística')
})

// 18.1 (integração): WAIT_CONFIRMATION soberano
test('18.1 integração: WAIT_CONFIRMATION da confirmação não vira PUT no consenso', () => {
  const candles = makeCandles(80, 'down')
  const extraction = makeExtraction(candles, { qualityScore: 85, timeframe: 'M1' })
  const specialists: SpecialistResult[] = [
    makeSpecialist({ id: 'trend', name: 'Trend', role: 't', direction: 'PUT', technicalConfidence: 85 }),
    makeSpecialist({ id: 'momentum', name: 'Momentum', role: 'm', direction: 'PUT', technicalConfidence: 82 }),
    makeSpecialist({ id: 'structure', name: 'Structure', role: 's', direction: 'PUT', technicalConfidence: 80 }),
    makeSpecialist({ id: 'priceAction', name: 'PA', role: 'p', direction: 'PUT', technicalConfidence: 80 }),
    makeSpecialist({ id: 'bollinger', name: 'BB', role: 'b', direction: 'PUT', technicalConfidence: 75 }),
    makeSpecialist({ id: 'macd', name: 'MACD', role: 'macd', direction: 'PUT', technicalConfidence: 78 }),
    makeSpecialist({ id: 'stochastic', name: 'Stoch', role: 'st', direction: 'PUT', technicalConfidence: 74 }),
    makeSpecialist({ id: 'volumeFlow', name: 'Flow', role: 'f', direction: 'PUT', technicalConfidence: 70 }),
    makeSpecialist({ id: 'regime', name: 'Regime', role: 'r', direction: 'PUT', technicalConfidence: 70, meta: { regimeLabel: 'Tendência', avoid: false, adx14: 28 } }),
    makeSpecialist({ id: 'nextCandle', name: 'Next', role: 'n', direction: 'PUT', technicalConfidence: 75, meta: { nextCandleConfidence: 75, nextCandleBias: 'PUT' } }),
    makeSpecialist({
      id: 'confirmation', name: 'Confirmation', role: 'c', direction: 'WAIT', status: 'ok', technicalConfidence: 35,
      meta: { verdict: 'WAIT_CONFIRMATION', confirmationScore: 35, confirmations: [], contradictions: ['x'], riskFlags: ['y'], blocksExecution: true, sovereign: true }
    }),
  ]

  const consensus = buildConsensus({ extraction, specialists, candles, support: 99, resistance: 101, analysisTime: new Date('2026-01-01T12:00:00Z') })
  assert(consensus.direction === 'WAIT', `WAIT_CONFIRMATION não pode virar ${consensus.direction}`)
  assert(consensus.signal === 'HOLD', `sinal deve ser HOLD, recebido ${consensus.signal}`)
  assert(consensus.blocked === true, 'blocked deve ser true')
  assert(consensus.entryTimeExact === null, 'não deve haver horário de entrada')
})

// 18.1 (integridade): dados corrompidos => NO_TRADE soberano
test('18.1 integração: integridade NO_TRADE/corrompido bloqueia sinal', () => {
  const candles = makeCandles(80, 'up')
  const extraction = makeExtraction(candles, { qualityScore: 85, timeframe: 'M1' })
  const specialists: SpecialistResult[] = [
    makeSpecialist({ id: 'trend', name: 'Trend', role: 't', direction: 'CALL', technicalConfidence: 85 }),
    makeSpecialist({ id: 'momentum', name: 'Momentum', role: 'm', direction: 'CALL', technicalConfidence: 82 }),
    makeSpecialist({ id: 'structure', name: 'Structure', role: 's', direction: 'CALL', technicalConfidence: 80 }),
    makeSpecialist({ id: 'priceAction', name: 'PA', role: 'p', direction: 'CALL', technicalConfidence: 80 }),
    makeSpecialist({ id: 'dataIntegrity', name: 'Integrity', role: 'd', direction: 'WAIT', technicalConfidence: 10, meta: { report: { recommendedAction: 'NO_TRADE', dataClass: 'corrompido', score: 10 } } }),
    makeSpecialist({ id: 'confirmation', name: 'Confirmation', role: 'c', direction: 'WAIT', status: 'ok', technicalConfidence: 10, meta: { verdict: 'NO_TRADE', confirmationScore: 10, confirmations: [], contradictions: [], riskFlags: ['dados'], blocksExecution: true, sovereign: true } }),
  ]
  const consensus = buildConsensus({ extraction, specialists, candles, support: 99, resistance: 101, analysisTime: new Date('2026-01-01T12:00:00Z') })
  assert(consensus.direction === 'WAIT', `dados corrompidos não podem virar ${consensus.direction}`)
  assert(consensus.noTrade === true, 'noTrade deve ser true')
})

console.log('\nAll part 5 tests passed.')
