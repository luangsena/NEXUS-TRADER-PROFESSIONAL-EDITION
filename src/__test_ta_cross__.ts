declare const process: { exit(code?: number): never };
/**
 * Cross-validation with external TA library (offline / optional).
 *
 * Run:
 *   npm run test:ta:cross
 *
 * This test is OPTIONAL. If `technicalindicators` is not installed, it SKIPS
 * with a documented explanation. If installed, it compares outputs and reports
 * divergences.
 *
 * Known/expected divergences (documented):
 * - Bollinger stdDev: our implementation uses POPULATION stdDev (N). Some libs
 *   use sample stdDev (N-1). Small numeric difference is expected.
 * - RSI: our implementation uses Wilder smoothing (correct). Some libs differ in
 *   the first average initialization.
 * - ATR/ADX: Wilder smoothing; some libs use SMA for first value or different
 *   initialization details.
 * - MACD: signal EMA is computed over the MACD line series starting at first
 *   valid MACD value (standard). Some libs align differently.
 * - Stochastic: we use SMA smoothing for %K and %D (common).
 */

import { sma, ema, rsi, bollingerBands, atr, adx, macd, stochastic } from './lib/engine/ta'

type Num = number | null

function diff(a: Num, b: Num): number {
  if (a == null && b == null) return 0
  if (a == null || b == null) return Number.POSITIVE_INFINITY
  return Math.abs(a - b)
}

async function main() {
  let ti: any
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    // @ts-ignore - optional offline dependency
    ti = await import('technicalindicators')
  } catch {
    console.log('SKIP test:ta:cross - biblioteca `technicalindicators` não instalada (teste offline opcional).')
    console.log('Como executar:')
    console.log('  npm i -D technicalindicators')
    console.log('  npm run test:ta:cross')
    console.log('')
    console.log('Divergências esperadas/documentadas:')
    console.log('- Bollinger: stdDev populacional (nosso) vs amostral (algumas libs) => pequena diferença numérica.')
    console.log('- RSI/ATR/ADX: inicialização Wilder pode variar entre libs; diferença pequena no início da série.')
    console.log('- MACD: alinhamento da série de sinal pode variar conforme implementação.')
    console.log('- Stochastic: convenção de suavização (%K/%D) pode variar (SMA vs EMA).')
    process.exit(0)
  }

  const closes = [44.34,44.09,44.15,43.61,44.33,44.83,45.10,45.42,45.84,46.08,45.89,46.03,45.61,46.28,46.28,46.00,46.03,46.41,46.22,45.64,46.21,46.25,45.71,46.45,45.78,45.35,44.03,44.18,44.22,44.57,43.42,42.66,43.13]
  const highs =  [48.70,48.72,48.90,48.87,48.82,49.05,49.20,49.35,49.92,50.19,50.12,49.66,49.88,50.19,50.36,50.57,50.65,50.43,49.63,50.33,50.29,50.17,49.32,48.50,48.32,46.80,47.80,48.39,48.66,48.79]
  const lows =   [47.79,48.14,48.39,48.37,48.24,48.64,48.94,48.86,49.50,49.87,49.20,48.90,49.43,49.73,49.26,50.09,50.30,49.21,48.98,49.61,49.20,49.43,48.08,47.64,41.55,44.28,47.31,47.20,47.90,47.73]
  const closes2 = [48.16,48.61,48.75,48.63,48.74,49.03,49.07,49.32,49.91,50.13,49.53,49.50,49.75,50.03,50.31,50.52,50.41,49.34,49.37,50.23,49.24,49.93,48.43,48.18,46.57,45.41,47.77,47.72,48.62,47.85]

  const report: string[] = []

  // SMA
  if (ti.SMA) {
    const ours = sma(closes, 14)
    const ext = ti.SMA.calculate({ period: 14, values: closes })
    const ourLast = ours[ours.length - 1]
    const extLast = ext[ext.length - 1]
    report.push(`SMA(14) last ours=${ourLast} ext=${extLast} diff=${diff(ourLast, extLast)}`)
  }

  // EMA
  if (ti.EMA) {
    const ours = ema(closes, 14)
    const ext = ti.EMA.calculate({ period: 14, values: closes })
    const ourLast = ours[ours.length - 1]
    const extLast = ext[ext.length - 1]
    report.push(`EMA(14) last ours=${ourLast} ext=${extLast} diff=${diff(ourLast, extLast)}`)
  }

  // RSI
  if (ti.RSI) {
    const ours = rsi(closes, 14)
    const ext = ti.RSI.calculate({ period: 14, values: closes })
    const ourLast = ours[ours.length - 1]
    const extLast = ext[ext.length - 1]
    report.push(`RSI(14) last ours=${ourLast} ext=${extLast} diff=${diff(ourLast, extLast)}`)
  }

  // Bollinger
  if (ti.BollingerBands) {
    const ours = bollingerBands(closes, 20, 2)
    const ext = ti.BollingerBands.calculate({ period: 20, values: closes, stdDev: 2 })
    const ourLast = ours[ours.length - 1]
    const extLast = ext[ext.length - 1]
    report.push(`BB(20,2) last middle ours=${ourLast?.middle} ext=${extLast?.middle} diff=${diff(ourLast?.middle ?? null, extLast?.middle ?? null)}`)
    report.push(`BB(20,2) last upper ours=${ourLast?.upper} ext=${extLast?.upper} diff=${diff(ourLast?.upper ?? null, extLast?.upper ?? null)}`)
    report.push(`BB(20,2) last lower ours=${ourLast?.lower} ext=${extLast?.lower} diff=${diff(ourLast?.lower ?? null, extLast?.lower ?? null)}`)
    report.push('Nota: divergência de BB pode ocorrer por stdDev populacional (nosso) vs amostral (lib).')
  }

  // ATR
  if (ti.ATR) {
    const ours = atr(highs, lows, closes2, 14)
    const ext = ti.ATR.calculate({ period: 14, high: highs, low: lows, close: closes2 })
    report.push(`ATR(14) last ours=${ours[ours.length - 1]} ext=${ext[ext.length - 1]} diff=${diff(ours[ours.length - 1], ext[ext.length - 1])}`)
  }

  // ADX
  if (ti.ADX) {
    const ours = adx(highs, lows, closes2, 14)
    const ext = ti.ADX.calculate({ period: 14, high: highs, low: lows, close: closes2 })
    const ourLast = ours[ours.length - 1]
    const extLast = ext[ext.length - 1]?.adx ?? null
    report.push(`ADX(14) last ours=${ourLast} ext=${extLast} diff=${diff(ourLast, extLast)}`)
  }

  // MACD
  if (ti.MACD) {
    const ours = macd(closes, 12, 26, 9)
    const ext = ti.MACD.calculate({ values: closes, fastPeriod: 12, slowPeriod: 26, signalPeriod: 9, SimpleMAOscillator: false, SimpleMASignal: false })
    const ourLast = [...ours].reverse().find(Boolean) as any
    const extLast = ext[ext.length - 1]
    report.push(`MACD last ours=${JSON.stringify(ourLast)} ext=${JSON.stringify(extLast)}`)
  }

  // Stochastic
  if (ti.Stochastic) {
    const ours = stochastic(highs, lows, closes2, 14, 3, 3)
    const ext = ti.Stochastic.calculate({ high: highs, low: lows, close: closes2, period: 14, signalPeriod: 3 })
    const ourLast = [...ours].reverse().find(Boolean) as any
    const extLast = ext[ext.length - 1]
    report.push(`Stoch last ours=${JSON.stringify(ourLast)} ext=${JSON.stringify(extLast)}`)
  }

  console.log('CROSS-VALIDATION REPORT (technicalindicators)')
  for (const line of report) console.log('- ' + line)
  console.log('\nDivergências esperadas: stdDev BB (pop vs sample), inicialização Wilder (RSI/ATR/ADX), alinhamento MACD/Stoch.')
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
