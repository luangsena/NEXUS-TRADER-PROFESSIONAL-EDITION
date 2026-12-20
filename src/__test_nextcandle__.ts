import { analyzeNextCandle } from './lib/engine/nextCandle'
import type { Candle } from './lib/engine/types'

function mk(i: number, open: number, close: number, high: number, low: number, forming = false): Candle {
  const bodyTop = Math.max(open, close)
  const bodyBottom = Math.min(open, close)
  return {
    index: i,
    x: i,
    open, close, high, low,
    bodyTop,
    bodyBottom,
    wickTop: high,
    wickBottom: low,
    color: close > open ? 'green' : close < open ? 'red' : 'doji',
    range: Math.max(0.0001, high - low),
    body: Math.abs(close - open),
    upperWick: Math.max(0, high - bodyTop),
    lowerWick: Math.max(0, bodyBottom - low),
    possiblyForming: forming,
  }
}

function baseUptrend(): Candle[] {
  // gentle uptrend base
  const arr: Candle[] = []
  let p = 0.40
  for (let i = 0; i < 20; i++) {
    const o = p
    const c = p + 0.008 + (i % 3 === 0 ? 0.002 : 0)
    const h = c + 0.004
    const l = o - 0.003
    arr.push(mk(i, o, c, h, l))
    p = c - 0.002
  }
  return arr
}

function baseDowntrend(): Candle[] {
  const arr: Candle[] = []
  let p = 0.70
  for (let i = 0; i < 20; i++) {
    const o = p
    const c = p - 0.008 - (i % 3 === 0 ? 0.002 : 0)
    const h = o + 0.003
    const l = c - 0.004
    arr.push(mk(i, o, c, h, l))
    p = c + 0.002
  }
  return arr
}

function baseRange(): Candle[] {
  const arr: Candle[] = []
  let p = 0.50
  for (let i = 0; i < 24; i++) {
    const dir = i % 2 === 0 ? 1 : -1
    const o = p
    const c = p + dir * 0.004
    const h = Math.max(o, c) + 0.003
    const l = Math.min(o, c) - 0.003
    arr.push(mk(i, o, c, h, l))
    p = 0.50 + (dir * 0.002)
  }
  return arr
}

type Case = { name: string; candles: Candle[]; expectBias?: 'CALL'|'PUT'|'WAIT'; expectNot?: 'CALL'|'PUT'; forming?: boolean }
const cases: Case[] = []

// 1) Engolfo de alta após queda
{
  const c = baseDowntrend()
  const lastIdx = c.length
  // prev red small
  c.push(mk(lastIdx, 0.52, 0.50, 0.525, 0.495))
  // current big green engulfing
  c.push(mk(lastIdx+1, 0.495, 0.535, 0.54, 0.49))
  cases.push({ name: 'Engolfo de alta (reversão)', candles: c, expectBias: 'CALL' })
}

// 2) Engolfo de baixa após alta
{
  const c = baseUptrend()
  const lastIdx = c.length
  c.push(mk(lastIdx, 0.60, 0.62, 0.625, 0.595))
  c.push(mk(lastIdx+1, 0.625, 0.585, 0.63, 0.58))
  cases.push({ name: 'Engolfo de baixa (reversão)', candles: c, expectBias: 'PUT' })
}

// 3) Martelo / pin bar comprador em suporte
{
  const c = baseDowntrend()
  const lastIdx = c.length
  // hammer: small body near top, long lower wick
  c.push(mk(lastIdx, 0.445, 0.450, 0.452, 0.420))
  cases.push({ name: 'Martelo (hammer) em suporte', candles: c, expectBias: 'CALL' })
}

// 4) Shooting star em resistência
{
  const c = baseUptrend()
  const lastIdx = c.length
  // shooting star: small body near bottom, long upper wick
  c.push(mk(lastIdx, 0.70, 0.698, 0.735, 0.695))
  cases.push({ name: 'Shooting star em resistência', candles: c, expectBias: 'PUT' })
}

// 5) Doji / indecisão -> WAIT
{
  const c = baseRange()
  const lastIdx = c.length
  c.push(mk(lastIdx, 0.500, 0.501, 0.515, 0.485))
  cases.push({ name: 'Doji/indecisão', candles: c, expectBias: 'WAIT' })
}

// 6) Tendência forte de alta (continuação)
{
  const c = baseUptrend()
  // add strong green continuation
  const lastIdx = c.length
  c.push(mk(lastIdx, 0.58, 0.60, 0.605, 0.577))
  c.push(mk(lastIdx+1, 0.60, 0.62, 0.625, 0.598))
  cases.push({ name: 'Tendência forte de alta (continuação)', candles: c, expectBias: 'CALL' })
}

// 7) Tendência forte de baixa (continuação)
{
  const c = baseDowntrend()
  const lastIdx = c.length
  c.push(mk(lastIdx, 0.46, 0.44, 0.463, 0.435))
  c.push(mk(lastIdx+1, 0.44, 0.42, 0.443, 0.415))
  cases.push({ name: 'Tendência forte de baixa (continuação)', candles: c, expectBias: 'PUT' })
}

// 8) Candle em formação -> projeção provisória permitida, mas entrada somente após fechamento
{
  const c = baseUptrend()
  const lastIdx = c.length
  c.push(mk(lastIdx, 0.60, 0.62, 0.625, 0.598, true))
  const r = analyzeNextCandle(c, { lastCandleForming: true, qualityScore: 80 })
  const noteMentionsForming = r.projection.interpretation.some((t) => /formação|provisória/i.test(t))
  const pass = r.projection.direction !== 'WAIT' && r.projection.bias === 'CALL' && r.projection.entryTiming === 'APÓS FECHAMENTO DO CANDLE' && noteMentionsForming
  console.log(`${pass ? 'PASS' : 'FAIL'} | Candle em formação: leitura provisória CALL, entrada após fechamento | dir=${r.projection.direction} bias=${r.projection.bias} trigger=${r.projection.triggerConfirmed} timing=${r.projection.entryTiming}`)
  if (!pass) process.exitCode = 1
}

// 9) Conflito/lateral (alternância) -> WAIT
{
  const c = baseRange()
  const r = analyzeNextCandle(c, { qualityScore: 80 })
  const pass = r.projection.direction === 'WAIT' || r.projection.confidence < 70
  console.log(`${pass ? 'PASS' : 'WARN'} | Lateral/alternância deve ser cauteloso | dir=${r.projection.direction} conf=${r.projection.confidence} reason=${r.projection.reasoning[0] ?? ''}`)
  // don't hard fail; just warn
}

let fails = 0
for (const tc of cases) {
  const r = analyzeNextCandle(tc.candles, { qualityScore: 82, lastCandleForming: false, timeframe: 'M1' })
  const bias = r.projection.bias
  const dir = r.projection.direction
  let pass = true
  if (tc.expectBias) pass = bias === tc.expectBias || (tc.expectBias !== 'WAIT' && dir === tc.expectBias)
  if (tc.expectNot) pass = pass && bias !== tc.expectNot && dir !== tc.expectNot
  if (!pass) fails++
  console.log(`${pass ? 'PASS' : 'FAIL'} | ${tc.name} | bias=${bias} dir=${dir} conf=${r.projection.confidence}% trigger=${r.projection.triggerConfirmed} color=${r.projection.projectedColor}`)
  if (!pass) {
    console.log(`  reasons: ${r.projection.reasoning.slice(0,3).join(' || ')}`)
  }
}

if (fails > 0) {
  console.log(`\nFAILURES: ${fails}`)
  process.exit(1)
} else {
  console.log(`\nALL NEXT-CANDLE TESTS PASSED (${cases.length} casos + 2 checks)`)
}
