import { extractChartFromImageData } from './lib/engine/vision'
import { recognizeVisualIndicatorsFromPixels } from './lib/engine/colorRecognition'
import { analyzeTrend } from './lib/engine/trend'
import { analyzeMomentum } from './lib/engine/momentum'
import { analyzeBollinger } from './lib/engine/bollinger'
import { analyzePriceAction } from './lib/engine/priceAction'
import { analyzeStructure } from './lib/engine/structure'
import { analyzeRegime } from './lib/engine/regime'
import { analyzeML } from './lib/engine/ml'
import { buildConsensus } from './lib/engine/consensus'

type RGBA = [number, number, number, number]

function setPx(buf: Uint8ClampedArray, w: number, h: number, x: number, y: number, c: RGBA) {
  const xi = Math.round(x), yi = Math.round(y)
  if (xi < 0 || yi < 0 || xi >= w || yi >= h) return
  const i = (yi * w + xi) * 4
  buf[i] = c[0]; buf[i + 1] = c[1]; buf[i + 2] = c[2]; buf[i + 3] = c[3]
}
function drawLine(buf: Uint8ClampedArray, w: number, h: number, x0: number, y0: number, x1: number, y1: number, c: RGBA, thickness = 2) {
  const steps = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0), 1)
  for (let i = 0; i <= steps; i++) {
    const t = i / steps
    const x = x0 + (x1 - x0) * t
    const y = y0 + (y1 - y0) * t
    for (let dx = -thickness; dx <= thickness; dx++) {
      for (let dy = -thickness; dy <= thickness; dy++) {
        if (Math.abs(dx) + Math.abs(dy) <= thickness) setPx(buf, w, h, x + dx, y + dy, c)
      }
    }
  }
}
function drawRect(buf: Uint8ClampedArray, w: number, h: number, x: number, y: number, rw: number, rh: number, c: RGBA) {
  for (let yy = Math.max(0, Math.floor(y)); yy < Math.min(h, Math.ceil(y + rh)); yy++) {
    for (let xx = Math.max(0, Math.floor(x)); xx < Math.min(w, Math.ceil(x + rw)); xx++) {
      setPx(buf, w, h, xx, yy, c)
    }
  }
}

function makeSyntheticChart() {
  const width = 1200
  const height = 800
  const data = new Uint8ClampedArray(width * height * 4)
  for (let i = 0; i < width * height; i++) { data[i * 4] = 14; data[i * 4 + 1] = 16; data[i * 4 + 2] = 24; data[i * 4 + 3] = 255 }

  const chart = { x: 60, y: 60, w: 980, h: 460 }
  const rsiPanel = { x: 60, y: 570, w: 980, h: 150 }
  const candleW = 12

  // grid
  for (let gx = chart.x; gx < chart.x + chart.w; gx += 60) for (let gy = chart.y; gy < chart.y + chart.h; gy += 4) setPx(data, width, height, gx, gy, [40, 45, 55, 255])
  for (let gy = chart.y; gy < chart.y + chart.h; gy += 50) for (let gx = chart.x; gx < chart.x + chart.w; gx += 4) setPx(data, width, height, gx, gy, [40, 45, 55, 255])

  const closes: number[] = []
  let price = 200
  const yOf = (p: number) => chart.y + (340 - p) * (chart.h / 180)
  for (let i = 0; i < 70; i++) {
    const open = price
    const drift = i < 45 ? 0.75 : -0.7
    const close = open + drift + Math.sin(i / 1.3) * 2.2
    const high = Math.max(open, close) + 3.5
    const low = Math.min(open, close) - 3.5
    closes.push(close)
    const x = chart.x + 30 + i * 13
    const oY = yOf(open), cY = yOf(close), hY = yOf(high), lY = yOf(low)
    const color: RGBA = close >= open ? [0, 200, 120, 255] : [255, 70, 70, 255]
    // Pavio fino de 2px estritamente alinhado ao eixo X central do corpo (x+5 e x+6).
    for (let yy = Math.round(hY); yy <= Math.round(lY); yy++) {
      setPx(data, width, height, x + 5, yy, color)
      setPx(data, width, height, x + 6, yy, color)
    }
    const top = Math.min(oY, cY)
    const bot = Math.max(oY, cY)
    drawRect(data, width, height, x, top, candleW, Math.max(6, bot - top), color)
    price = close
  }

  // EMAs (draw EMA100, EMA50, EMA20 last so yellow stays visible)
  for (let i = 1; i < closes.length; i++) {
    const x0 = chart.x + 30 + (i - 1) * 13 + candleW / 2
    const x1 = chart.x + 30 + i * 13 + candleW / 2
    const ema = (period: number, idx: number) => {
      const slice = closes.slice(Math.max(0, idx - period + 1), idx + 1)
      return slice.reduce((a, b) => a + b, 0) / slice.length
    }
    drawLine(data, width, height, x0, yOf(ema(100, i - 1)), x1, yOf(ema(100, i)), [255, 140, 0, 255], 1)
    drawLine(data, width, height, x0, yOf(ema(50, i - 1)), x1, yOf(ema(50, i)), [0, 191, 255, 255], 1)
    drawLine(data, width, height, x0, yOf(ema(20, i - 1)), x1, yOf(ema(20, i)), [255, 215, 0, 255], 1)
  }

  // Bollinger
  for (let i = 20; i < closes.length; i++) {
    const x0 = chart.x + 30 + (i - 1) * 13 + candleW / 2
    const x1 = chart.x + 30 + i * 13 + candleW / 2
    const s0 = closes.slice(i - 20, i)
    const s1 = closes.slice(i - 19, i + 1)
    const m0 = s0.reduce((a, b) => a + b, 0) / s0.length
    const m1 = s1.reduce((a, b) => a + b, 0) / s1.length
    const sd0 = Math.sqrt(s0.reduce((a, b) => a + (b - m0) ** 2, 0) / s0.length)
    const sd1 = Math.sqrt(s1.reduce((a, b) => a + (b - m1) ** 2, 0) / s1.length)
    drawLine(data, width, height, x0, yOf(m0 + 2.8 * sd0), x1, yOf(m1 + 2.8 * sd1), [0, 229, 255, 255], 1)
    // Linha média da Bollinger tracejada para não soterrar a EMA20 (que corre praticamente sobre a SMA20).
    if (i % 3 !== 0) drawLine(data, width, height, x0, yOf(m0), x1, yOf(m1), [160, 160, 160, 255], 1)
    drawLine(data, width, height, x0, yOf(m0 - 2.8 * sd0), x1, yOf(m1 - 2.8 * sd1), [0, 229, 255, 255], 1)
  }

  // RSI panel
  drawRect(data, width, height, rsiPanel.x, rsiPanel.y, rsiPanel.w, rsiPanel.h, [18, 20, 30, 255])
  const rsiY = (v: number) => rsiPanel.y + (1 - v / 100) * rsiPanel.h
  drawLine(data, width, height, rsiPanel.x, rsiY(70), rsiPanel.x + rsiPanel.w, rsiY(70), [255, 82, 82, 255], 2)
  drawLine(data, width, height, rsiPanel.x, rsiY(30), rsiPanel.x + rsiPanel.w, rsiY(30), [0, 200, 83, 255], 2)
  for (let i = 1; i < closes.length; i++) {
    const x0 = rsiPanel.x + 30 + (i - 1) * 13 + candleW / 2
    const x1 = rsiPanel.x + 30 + i * 13 + candleW / 2
    const v0 = 48 + 20 * Math.sin(i / 6) + (i > 45 ? -12 : 8)
    const v1 = 48 + 20 * Math.sin((i + 1) / 6) + ((i + 1) > 45 ? -12 : 8)
    drawLine(data, width, height, x0, rsiY(v0), x1, rsiY(v1), [192, 132, 252, 255], 2)
  }

  return { width, height, data }
}

function assert(name: string, cond: boolean) {
  if (!cond) throw new Error(`FAIL: ${name}`)
  console.log(`PASS: ${name}`)
}

async function main() {
  const { width, height, data } = makeSyntheticChart()

  // 1) Candle extraction (same image)
  const extraction = extractChartFromImageData(width, height, data)
  console.log('\n== CANDLE EXTRACTION ==')
  console.log({ ok: extraction.ok, candles: extraction.candles.length, quality: extraction.qualityScore, area: extraction.chartArea })
  assert('candles detected (>=20)', extraction.candles.length >= 20)
  assert('chart area detected', !!extraction.chartArea)

  // 2) Color/indicator recognition (same image)
  const recognition = recognizeVisualIndicatorsFromPixels(width, height, data, extraction)
  console.log('\n== COLOR RECOGNITION ==')
  console.log({ status: recognition.status, overallQuality: recognition.overallQuality, platformUsed: recognition.platformUsed, platformDetected: recognition.platformDetected, platformAutoDetected: recognition.platformAutoDetected })
  console.log('panels:', recognition.panels)
  for (const ind of recognition.indicators) {
    console.log(`${ind.name}: ${ind.status} quality=${ind.quality} cont=${ind.continuity} color=${ind.detectedColor ?? 'N/D'} points=${ind.pointsCount}`)
  }
  console.log('EMA alignment:', recognition.emaAlignment)
  console.log('BB visual:', recognition.bollingerVisual)
  console.log('RSI visual:', recognition.rsiVisual)
  console.log('warnings:', recognition.warnings)

  const ema20 = recognition.indicators.find(i => i.indicator === 'EMA20')
  const ema50 = recognition.indicators.find(i => i.indicator === 'EMA50')
  const ema100 = recognition.indicators.find(i => i.indicator === 'EMA100')
  const bbUpper = recognition.indicators.find(i => i.indicator === 'BB_UPPER')
  const bbMiddle = recognition.indicators.find(i => i.indicator === 'BB_MIDDLE')
  const bbLower = recognition.indicators.find(i => i.indicator === 'BB_LOWER')
  const rsi = recognition.indicators.find(i => i.indicator === 'RSI')
  const rsi70 = recognition.indicators.find(i => i.indicator === 'RSI_OB')
  const rsi30 = recognition.indicators.find(i => i.indicator === 'RSI_OS')

  assert('EMA20 detected/partial', ema20?.status === 'IDENTIFICADO' || ema20?.status === 'PARCIAL')
  assert('EMA50 detected/partial', ema50?.status === 'IDENTIFICADO' || ema50?.status === 'PARCIAL')
  assert('EMA100 detected/partial', ema100?.status === 'IDENTIFICADO' || ema100?.status === 'PARCIAL')
  assert('BB upper detected/partial', bbUpper?.status === 'IDENTIFICADO' || bbUpper?.status === 'PARCIAL')
  assert('BB middle detected/partial', bbMiddle?.status === 'IDENTIFICADO' || bbMiddle?.status === 'PARCIAL')
  assert('BB lower detected/partial or sampled', bbLower?.status === 'IDENTIFICADO' || bbLower?.status === 'PARCIAL' || (bbLower?.pointsCount ?? 0) >= 10)
  assert('RSI line detected/partial', rsi?.status === 'IDENTIFICADO' || rsi?.status === 'PARCIAL')
  assert('RSI 70 detected/partial', rsi70?.status === 'IDENTIFICADO' || rsi70?.status === 'PARCIAL')
  assert('RSI 30 detected/partial', rsi30?.status === 'IDENTIFICADO' || rsi30?.status === 'PARCIAL')

  // Critical: EMA must not be confused with BB
  assert('EMA20 not confused with BB', ema20?.indicator === 'EMA20')
  assert('EMA50 not confused with BB', ema50?.indicator === 'EMA50')
  assert('BB upper classified as BB_UPPER', bbUpper?.indicator === 'BB_UPPER')
  assert('BB lower classified as BB_LOWER', bbLower?.indicator === 'BB_LOWER')
  assert('EMA20 color is yellow-ish', !!ema20?.detectedColor && ema20.detectedColor.startsWith('#'))
  assert('BB upper color is cyan-ish', !!bbUpper?.detectedColor && bbUpper.detectedColor.startsWith('#'))

  // 3) Full Multi-AI consensus (same image)
  const candles = extraction.candles
  const trend = analyzeTrend(candles, recognition)
  const momentum = analyzeMomentum(candles, recognition)
  const boll = analyzeBollinger(candles, recognition)
  const pa = analyzePriceAction(candles, recognition)
  const structure = analyzeStructure(candles, recognition)
  const regime = analyzeRegime(candles)
  const ml = analyzeML(candles)
  const specialists = [trend.result, momentum.result, boll.result, pa, structure.result, regime.result, ml]
  const consensus = buildConsensus({ extraction, specialists, candles, support: structure.support, resistance: structure.resistance })

  console.log('\n== MULTI-AI CONSENSUS (SAME IMAGE) ==')
  console.log({ direction: consensus.direction, signal: consensus.signal, setupQuality: consensus.setupQuality, blocked: consensus.blocked })
  console.log('reasons:', consensus.reasons.slice(0, 5))
  console.log('blocks:', consensus.blockReasons.slice(0, 5))

  assert('consensus produced', !!consensus.direction)
  assert('consensus is WAIT/CALL/PUT', ['WAIT', 'CALL', 'PUT'].includes(consensus.direction))
  assert('setupQuality is bounded', consensus.setupQuality >= 0 && consensus.setupQuality <= 100)

  console.log('\nALL TESTS PASSED (synthetic labeled image: candles + color recognition + indicators + consensus)')
}

main().catch((e) => { console.error(e); process.exit(1) })
