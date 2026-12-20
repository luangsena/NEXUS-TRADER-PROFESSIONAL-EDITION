declare const process: { exit(code?: number): never };

import { analyzeNextCandle } from './lib/engine/nextCandle'
import { analyzeChartFromExtraction } from './lib/engine/index'
import { extractChartFromImageData } from './lib/engine/vision'
import { recognizeVisualIndicatorsFromPixels } from './lib/engine/colorRecognition'
import type { Candle } from './lib/engine/types'
import fs from 'node:fs'
import path from 'node:path'

function assert(cond: boolean, msg: string) {
  if (!cond) throw new Error(msg)
}

function makeCandle(i: number, base: number, step: number, spread: number): Candle {
  const open = base + i * step
  const close = open + step * 0.8
  const high = Math.max(open, close) + spread
  const low = Math.min(open, close) - spread * 0.6
  return {
    index: i,
    x: i * 10,
    open,
    high,
    low,
    close,
    bodyTop: Math.max(open, close),
    bodyBottom: Math.min(open, close),
    wickTop: high,
    wickBottom: low,
    color: close >= open ? 'green' : 'red',
    range: Math.max(0.0001, high - low),
    body: Math.abs(close - open),
    upperWick: high - Math.max(open, close),
    lowerWick: Math.min(open, close) - low,
    possiblyForming: false,
  }
}

function syntheticUptrend(): Candle[] {
  const out: Candle[] = []
  for (let i = 0; i < 60; i++) out.push(makeCandle(i, 100 + (i % 3) * 0.05, 0.25, 0.15))
  return out
}

async function runFixture(name: string) {
  const manifestPath = path.resolve(process.cwd(), 'test-charts/_rgba/manifest.json')
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as Array<{ file: string; rgbaPath: string; width: number; height: number }>
  const item = manifest.find((m) => m.file === name)
  assert(!!item, `fixture not found: ${name}`)
  const rgba = fs.readFileSync(item!.rgbaPath)
  const data = new Uint8ClampedArray(rgba.buffer, rgba.byteOffset, rgba.byteLength)
  const extraction = extractChartFromImageData(item!.width, item!.height, data)
  const visualRecognition = recognizeVisualIndicatorsFromPixels(item!.width, item!.height, data, extraction)
  return analyzeChartFromExtraction({
    extraction,
    visualRecognition,
    candles: extraction.candles,
    options: { executionProfile: 'completo', riskProfile: 'conservador', recognitionMode: 'hybrid' },
    analysisTime: new Date('2026-12-04T12:00:00-03:00'),
    inputMeta: { imageHash: item!.file, fileName: item!.file },
  })
}

async function main() {
  // 1) nextCandle transparency fields
  const nc = analyzeNextCandle(syntheticUptrend(), { qualityScore: 80, timeframe: 'M1' })
  assert(Array.isArray(nc.projection.observed) && nc.projection.observed.length > 0, 'nextCandle.observed ausente')
  assert(Array.isArray(nc.projection.interpretation) && nc.projection.interpretation.length > 0, 'nextCandle.interpretation ausente')
  assert(Array.isArray(nc.projection.hypothesis) && nc.projection.hypothesis.length >= 3, 'nextCandle.hypothesis insuficiente')
  assert(Array.isArray(nc.projection.whatConfirms) && nc.projection.whatConfirms.length > 0, 'nextCandle.whatConfirms ausente')
  assert(Array.isArray(nc.projection.whatInvalidates) && nc.projection.whatInvalidates.length > 0, 'nextCandle.whatInvalidates ausente')
  assert(!!nc.projection.scenarios.bull.confirmation && !!nc.projection.scenarios.bull.invalidation, 'cenário bull sem confirmação/invalidação')
  assert(!!nc.projection.scenarios.bear.confirmation && !!nc.projection.scenarios.bear.invalidation, 'cenário bear sem confirmação/invalidação')
  assert(!!nc.projection.scenarios.neutral.confirmation && !!nc.projection.scenarios.neutral.invalidation, 'cenário neutral sem confirmação/invalidação')
  assert(nc.projection.outputLabel === 'SCORE_HEURISTICO', 'nextCandle deve declarar SCORE_HEURISTICO')
  console.log('OK  - nextCandle inclui cenários condicionais com confirmação/invalidação e separação observado/interpretação/hipótese')

  // 2) score composition explanation is exposed in reasons
  const up = await runFixture('01_uptrend_clear.png')
  const hasComposition = up.consensus.reasons.some((r) => r.toLowerCase().includes('composi') && r.toLowerCase().includes('score'))
  assert(hasComposition, 'motivo da composição do score não encontrado em consensus.reasons')
  console.log('OK  - consenso expõe composição do score (o que aumentou/reduziu)')

  // 3) ambiguous case remains capped and WAIT/blocked (case 5 / 03_range_lateral)
  const range = await runFixture('03_range_lateral.png')
  assert(range.direction === 'WAIT', `caso ambíguo deveria WAIT, veio ${range.direction}`)
  assert(range.consensus.setupQuality <= 60, `caso ambíguo deveria ter score <= 60, veio ${range.consensus.setupQuality}`)
  assert(range.consensus.blocked === true, 'caso ambíguo deveria estar bloqueado')
  console.log('OK  - caso ambíguo (range) permanece WAIT com score limitado')

  // 4) invalid/non-chart remains NO_TRADE/WAIT safe
  const w = 320, h = 240
  const pixels = new Uint8ClampedArray(w * h * 4)
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = (y*w+x)*4; const n=(x*13+y*29+(x*y)%17)%255; pixels[i]=n; pixels[i+1]=255-n; pixels[i+2]=(n*3)%255; pixels[i+3]=255 }
  const extraction = extractChartFromImageData(w, h, pixels)
  const visualRecognition = recognizeVisualIndicatorsFromPixels(w, h, pixels, extraction)
  const invalid = await analyzeChartFromExtraction({ extraction, visualRecognition, candles: extraction.candles, options: { executionProfile: 'completo', riskProfile: 'conservador', recognitionMode: 'hybrid' }, analysisTime: new Date('2026-12-04T12:00:00-03:00'), inputMeta: { imageHash: 'invalid', fileName: 'invalid.rgba' } })
  assert(invalid.direction === 'WAIT', 'imagem inválida deve WAIT')
  assert(invalid.consensus.blocked === true, 'imagem inválida deve bloquear')
  assert((invalid.consensus.noTrade === true) || invalid.consensus.setupQuality <= 45, 'imagem inválida deve ser NO_TRADE ou score muito baixo')
  console.log('OK  - imagem inválida/não-gráfico permanece segura (WAIT/bloqueado)')

  // 5) recommendation reason is explicit for WAIT/NO_TRADE
  assert((invalid.consensus.diagnostics?.recommendationReason || '').includes('NO_TRADE') || (invalid.consensus.diagnostics?.recommendationReason || '').includes('WAIT'), 'recommendationReason deve ser explícito')
  console.log('OK  - recommendationReason explícito para WAIT/NO_TRADE')

  console.log('\nALL TESTS PASSED (audit v4)')
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
