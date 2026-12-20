import { analyzeChartFromExtraction, analyzeChartImage } from './lib/engine/index'
import { computeBacktestStats, exportAuditRecordsJson, importAuditRecordsJson, exportAuditRecordsCsv, importAuditRecordsCsv, simulateOfflineBacktest, appendAuditRecord, loadAuditRecords, saveAuditRecords } from './lib/engine/backtest'
import type { AnalysisResult, Candle, ChartExtraction, HistoryEntry } from './types'

function makeCandles(n = 80): Candle[] {
  const out: Candle[] = []
  let price = 100
  for (let i = 0; i < n; i++) {
    const drift = Math.sin(i / 6) * 0.3 + 0.05
    const open = price
    const close = price + drift
    const high = Math.max(open, close) + 0.2
    const low = Math.min(open, close) - 0.2
    const range = Math.max(high - low, 0.0001)
    const body = Math.abs(close - open)
    out.push({
      index: i,
      x: i,
      open,
      high,
      low,
      close,
      bodyTop: Math.max(open, close),
      bodyBottom: Math.min(open, close),
      wickTop: high,
      wickBottom: low,
      color: close >= open ? 'green' : 'red',
      range,
      body,
      upperWick: high - Math.max(open, close),
      lowerWick: Math.min(open, close) - low,
      possiblyForming: false,
    })
    price = close
  }
  return out
}

function makeExtraction(candles: Candle[]): ChartExtraction {
  const highs = candles.map(c => c.high)
  const lows = candles.map(c => c.low)
  return {
    ok: true,
    imageWidth: 1280,
    imageHeight: 720,
    chartArea: { x: 0, y: 0, width: 1280, height: 720 },
    candles,
    priceMin: Math.min(...lows),
    priceMax: Math.max(...highs),
    scale: 'axis-estimated',
    timeframe: 'M1',
    timeframeReason: 'Teste sintético',
    asset: 'EURUSD',
    marketType: 'standard',
    qualityScore: 92,
    qualityIssues: [],
    notes: ['synthetic test'],
  }
}

function assert(cond: any, msg: string) {
  if (!cond) throw new Error(`ASSERT FAIL: ${msg}`)
}

async function main() {
  const candles = makeCandles(90)
  const extraction = makeExtraction(candles)

  // 23.2: pipeline puro executável em Node
  const result = await analyzeChartFromExtraction({
    extraction,
    candles,
    options: {
      riskProfile: 'conservador',
      executionProfile: 'auditoria',
      userContext: { asset: 'EURUSD', payout: 87, marketType: 'standard', platform: 'generic' },
      saveSnapshot: true,
    },
  })

  assert(result.schemaVersion === '2.0.0', 'schemaVersion presente')
  assert(typeof result.setupQualityScore === 'number', 'setupQualityScore presente')
  assert(typeof result.heuristicDirectionScore === 'number', 'heuristicDirectionScore presente')
  assert(result.calibratedProbability === null || typeof result.calibratedProbability === 'number', 'calibratedProbability presente')
  assert(result.userContext?.asset === 'EURUSD', 'userContext.asset flui')
  assert(result.userContext?.payout === 87, 'userContext.payout flui')
  assert(result.executionProfile === 'auditoria', 'executionProfile presente')
  assert(result.snapshot?.snapshotVersion === '1.0', 'snapshot salvo em modo auditoria')
  assert(Array.isArray(result.consensus.blockCodes), 'blockCodes presentes')
  assert(result.consensus.setupQualityScore === result.consensus.setupQuality, 'alias setupQualityScore sincronizado')

  // 23.2 literal: analyzeChartImage executa em ambiente de teste com precomputed
  const result2 = await analyzeChartImage('', undefined, {
    precomputed: { extraction, candles },
    riskProfile: 'moderado',
    executionProfile: 'completo',
    userContext: { asset: 'BTCUSDT', payout: 80, marketType: 'otc', platform: 'generic' },
  })
  assert(result2.userContext?.asset === 'BTCUSDT', 'analyzeChartImage precomputed funciona')
  assert(result2.schemaVersion === '2.0.0', 'schemaVersion no wrapper')
  assert(Array.isArray(result2.consensus.blockCodes), 'motor local preserva blockCodes')

  // 21.4 export/import round-trip JSON
  // Isolar storage mock
  const mem: Record<string, string> = {}
  ;(globalThis as any).localStorage = {
    getItem: (k: string) => (k in mem ? mem[k] : null),
    setItem: (k: string, v: string) => { mem[k] = String(v) },
    removeItem: (k: string) => { delete mem[k] },
    clear: () => { for (const k of Object.keys(mem)) delete mem[k] },
  }

  saveAuditRecords([])
  appendAuditRecord(result, { asset: 'EURUSD', userContext: result.userContext ?? null, payoutPercent: 87 })
  const records = loadAuditRecords()
  assert(records.length === 1, 'audit record salvo')
  assert(records[0].asset === 'EURUSD', 'audit asset')
  assert(records[0].payoutPercent === 87, 'audit payout')
  assert(records[0].engineVersion === result.engineVersion, 'audit engineVersion')

  const json = exportAuditRecordsJson(records)
  const imported = importAuditRecordsJson(json)
  assert(imported.ok === true, 'import json ok')
  assert((imported as any).imported === 1, 'import json count')
  const csv = exportAuditRecordsCsv(records)
  const importedCsv = importAuditRecordsCsv(csv)
  assert(importedCsv.ok === true, 'import csv ok')
  assert((importedCsv as any).imported === 1, 'import csv count')

  // 21.2/21.3/21.6 stats
  const entries: HistoryEntry[] = [
    { id: '1', createdAt: new Date().toISOString(), asset: 'EURUSD', signal: 'BUY', confidence: 70, trend: 'ALTA', support: '1', resistance: '2', riskReward: '1:2', outcome: 'win', profitLossValue: '+80', notes: '', imageUrl: '', direction: 'CALL', timeframe: 'M1', marketType: 'standard', engineVersion: 'v1', payoutPercent: 87, regime: 'TENDÊNCIA', setupName: 'pullback', directionalHit: true },
    { id: '2', createdAt: new Date().toISOString(), asset: 'EURUSD', signal: 'SELL', confidence: 60, trend: 'BAIXA', support: '1', resistance: '2', riskReward: '1:1', outcome: 'loss', profitLossValue: '-100', notes: '', imageUrl: '', direction: 'PUT', timeframe: 'M1', marketType: 'standard', engineVersion: 'v1', payoutPercent: 87, regime: 'CHOP', setupName: 'reversao', directionalHit: false },
    { id: '3', createdAt: new Date().toISOString(), asset: 'BTCUSDT', signal: 'BUY', confidence: 65, trend: 'ALTA', support: '1', resistance: '2', riskReward: '1:1.5', outcome: 'win', profitLossValue: '+87', notes: '', imageUrl: '', direction: 'CALL', timeframe: 'M5', marketType: 'otc', engineVersion: 'v2', payoutPercent: 87, regime: 'TENDÊNCIA', setupName: 'pullback', directionalHit: true },
  ]
  const stats = computeBacktestStats(entries, { minSampleSize: 30 })
  assert(stats.total === 3, 'stats total')
  assert(stats.winRate !== null, 'winRate calculado')
  assert(stats.directionalAccuracy !== null, 'directionalAccuracy calculado')
  assert(stats.financialWinRate !== null, 'financialWinRate calculado')
  assert(stats.sampleSufficient === false, 'amostra insuficiente detectada')
  assert(typeof stats.sampleWarning === 'string' && stats.sampleWarning.includes('insuficiente'), 'warning de amostra')
  assert(stats.byAsset['EURUSD'].total === 2, 'breakdown por ativo')
  assert(stats.byEngineVersion['v2'].total === 1, 'breakdown por versão')
  assert(stats.maxLossStreak !== null, 'maxLossStreak presente')

  // 21.5 filtro por versão
  const statsV1 = computeBacktestStats(entries, { engineVersion: 'v1', minSampleSize: 1 })
  assert(statsV1.total === 2, 'filtro por versão funciona')

  // 21.7 simulação offline reproduzível
  const ohlc = Array.from({ length: 120 }).map((_, i) => {
    const base = 100 + Math.sin(i / 8) * 2 + i * 0.01
    const open = base
    const close = base + (Math.cos(i / 5) * 0.3)
    return { open, close, high: Math.max(open, close) + 0.2, low: Math.min(open, close) - 0.2, timestamp: i }
  })
  const sim = await simulateOfflineBacktest(ohlc, {
    timeframe: 'M1',
    marketType: 'standard',
    payoutPercent: 87,
    windowSize: 60,
    step: 5,
    runner: async ({ extraction: ex, candles: cs }) => analyzeChartFromExtraction({ extraction: ex, candles: cs, options: { executionProfile: 'rapido' } }),
  })
  assert(sim.reproducible === true, 'simulação reproduzível')
  assert(sim.totalBars === 120, 'simulação totalBars')
  assert(sim.evaluated + sim.skipped + sim.pushes > 0, 'simulação avaliou trades')
  assert(typeof sim.winRate === 'number' || sim.winRate === null, 'simulação winRate')

  console.log(JSON.stringify({
    ok: true,
    schemaVersion: result.schemaVersion,
    setupQualityScore: result.setupQualityScore,
    heuristicDirectionScore: result.heuristicDirectionScore,
    calibratedProbability: result.calibratedProbability,
    hasSnapshot: !!result.snapshot,
    blockCodes: result.consensus.blockCodes,
    auditRecords: records.length,
    stats: {
      total: stats.total,
      winRate: stats.winRate,
      directionalAccuracy: stats.directionalAccuracy,
      financialWinRate: stats.financialWinRate,
      expectancy: stats.expectancy,
      profitFactor: stats.profitFactor,
      sampleSufficient: stats.sampleSufficient,
      sampleWarning: stats.sampleWarning,
    },
    sim: {
      evaluated: sim.evaluated,
      wins: sim.wins,
      losses: sim.losses,
      skipped: sim.skipped,
      winRate: sim.winRate,
    }
  }, null, 2))
}

main().catch((e) => {
  console.error(e)
  ;(globalThis as any).process?.exit?.(1)
})
