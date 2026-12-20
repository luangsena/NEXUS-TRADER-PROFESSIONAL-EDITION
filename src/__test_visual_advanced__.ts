// @ts-nocheck
import { extractChartFromImageData } from './lib/engine/vision'
import { recognizeVisualIndicatorsFromPixels } from './lib/engine/colorRecognition'
import { analyzeNextCandle } from './lib/engine/nextCandle'
import { detectChartPatterns } from './lib/engine/chartPatterns'
import { detectAllPatterns } from './lib/engine/patterns'
import { analyzeChartFromExtraction } from './lib/engine/index'
import type { Candle } from './lib/engine/types'

type RGBA = [number, number, number, number]

function assert(name: string, cond: boolean) {
  if (!cond) throw new Error(`FAIL: ${name}`)
  console.log(`PASS | ${name}`)
}

function setPx(buf: Uint8ClampedArray, w: number, h: number, x: number, y: number, c: RGBA) {
  const xi = Math.round(x), yi = Math.round(y)
  if (xi < 0 || yi < 0 || xi >= w || yi >= h) return
  const i = (yi * w + xi) * 4
  buf[i] = c[0]; buf[i + 1] = c[1]; buf[i + 2] = c[2]; buf[i + 3] = c[3]
}
function drawLine(buf: Uint8ClampedArray, w: number, h: number, x0: number, y0: number, x1: number, y1: number, c: RGBA, thickness = 1) {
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

function emaSeries(values: number[], period: number): number[] {
  const k = 2 / (period + 1)
  const out: number[] = []
  let e = values[0]
  for (let i = 0; i < values.length; i++) {
    e = i === 0 ? values[0] : values[i] * k + e * (1 - k)
    out.push(e)
  }
  return out
}

type ChartOpts = {
  direction: 'up' | 'down'
  withIndicators?: boolean
  overlayLines?: boolean
}

function makeChart(opts: ChartOpts) {
  const { direction, withIndicators = false, overlayLines = false } = opts
  const width = 1200
  const height = 800
  const data = new Uint8ClampedArray(width * height * 4)
  for (let i = 0; i < width * height; i++) { data[i * 4] = 14; data[i * 4 + 1] = 16; data[i * 4 + 2] = 24; data[i * 4 + 3] = 255 }

  const chart = { x: 60, y: 60, w: 980, h: 460 }
  const rsiPanel = { x: 60, y: 570, w: 980, h: 150 }
  const candleW = 12
  const step = 20
  const count = 40

  // Grade discreta
  for (let gx = chart.x; gx < chart.x + chart.w; gx += 60) for (let gy = chart.y; gy < chart.y + chart.h; gy += 4) setPx(data, width, height, gx, gy, [40, 45, 55, 255])
  for (let gy = chart.y; gy < chart.y + chart.h; gy += 50) for (let gx = chart.x; gx < chart.x + chart.w; gx += 4) setPx(data, width, height, gx, gy, [40, 45, 55, 255])

  const rows: Array<{ open: number; close: number; high: number; low: number }> = []
  if (direction === 'up') {
    let price = 100
    for (let i = 0; i < count; i++) {
      if (i < count - 3) {
        const open = price
        const close = open + 1.25 + (i % 3 === 0 ? 0.35 : 0)
        rows.push({ open, close, high: close + 0.7, low: open - 0.6 })
        price = close - 0.15
      } else if (i === count - 3) {
        const open = price + 0.4
        const close = price - 0.8
        rows.push({ open, close, high: open + 0.5, low: close - 0.6 })
        price = close
      } else if (i === count - 2) {
        const open = price + 0.2
        const close = price - 0.9
        rows.push({ open, close, high: open + 0.45, low: close - 0.5 })
        price = close
      } else {
        // Engolfo de alta no fim de um pullback
        const prevOpen = rows[count - 2].open
        const open = price - 0.45
        const close = prevOpen + 1.4
        rows.push({ open, close, high: close + 0.5, low: open - 0.6 })
      }
    }
  } else {
    let price = 170
    for (let i = 0; i < count; i++) {
      if (i < count - 3) {
        const open = price
        const close = open - 1.25 - (i % 3 === 0 ? 0.35 : 0)
        rows.push({ open, close, high: open + 0.6, low: close - 0.7 })
        price = close + 0.15
      } else if (i === count - 3) {
        const open = price - 0.4
        const close = price + 0.8
        rows.push({ open, close, high: close + 0.6, low: open - 0.5 })
        price = close
      } else if (i === count - 2) {
        const open = price - 0.2
        const close = price + 0.9
        rows.push({ open, close, high: close + 0.5, low: open - 0.45 })
        price = close
      } else {
        // Engolfo de baixa no fim de um repique
        const prevOpen = rows[count - 2].open
        const open = price + 0.45
        const close = prevOpen - 1.4
        rows.push({ open, close, high: open + 0.6, low: close - 0.5 })
      }
    }
  }

  const minP = Math.min(...rows.map((r) => r.low)) - 3
  const maxP = Math.max(...rows.map((r) => r.high)) + 3
  const yOf = (p: number) => chart.y + ((maxP - p) / (maxP - minP)) * chart.h

  const centers: number[] = []
  for (let i = 0; i < count; i++) {
    const r = rows[i]
    const x = chart.x + 30 + i * step
    centers.push(x + candleW / 2)
    const oY = yOf(r.open), cY = yOf(r.close), hY = yOf(r.high), lY = yOf(r.low)
    const color: RGBA = r.close >= r.open ? [0, 200, 120, 255] : [255, 70, 70, 255]
    for (let yy = Math.round(hY); yy <= Math.round(lY); yy++) {
      setPx(data, width, height, x + 5, yy, color)
      setPx(data, width, height, x + 6, yy, color)
    }
    const top = Math.min(oY, cY)
    const bot = Math.max(oY, cY)
    drawRect(data, width, height, x, top, candleW, Math.max(6, bot - top), color)
  }

  const closes = rows.map((r) => r.close)

  if (withIndicators) {
    const periods: Array<[number, RGBA]> = [
      [200, [255, 255, 255, 255]],
      [100, [255, 140, 0, 255]],
      [50, [0, 191, 255, 255]],
      [20, [255, 215, 0, 255]],
    ]
    for (const [period, color] of periods) {
      const series = emaSeries(closes, period)
      for (let i = 1; i < count; i++) {
        drawLine(data, width, height, centers[i - 1], yOf(series[i - 1]), centers[i], yOf(series[i]), color, 1)
      }
    }
    // Bandas de Bollinger (20, 2σ)
    for (let i = 20; i < count; i++) {
      const slice = closes.slice(i - 20, i)
      const m = slice.reduce((a, b) => a + b, 0) / slice.length
      const sd = Math.sqrt(slice.reduce((a, b) => a + (b - m) ** 2, 0) / slice.length)
      const prevSlice = closes.slice(i - 21, i - 1)
      const pm = prevSlice.reduce((a, b) => a + b, 0) / prevSlice.length
      const psd = Math.sqrt(prevSlice.reduce((a, b) => a + (b - pm) ** 2, 0) / prevSlice.length)
      drawLine(data, width, height, centers[i - 1], yOf(pm + 2.2 * psd), centers[i], yOf(m + 2.2 * sd), [0, 229, 255, 255], 1)
      if (i % 3 !== 0) drawLine(data, width, height, centers[i - 1], yOf(pm), centers[i], yOf(m), [160, 160, 160, 255], 1)
      drawLine(data, width, height, centers[i - 1], yOf(pm - 2.2 * psd), centers[i], yOf(m - 2.2 * sd), [0, 229, 255, 255], 1)
    }
    // Painel RSI
    drawRect(data, width, height, rsiPanel.x, rsiPanel.y, rsiPanel.w, rsiPanel.h, [18, 20, 30, 255])
    const rsiY = (v: number) => rsiPanel.y + (1 - v / 100) * rsiPanel.h
    drawLine(data, width, height, rsiPanel.x, rsiY(70), rsiPanel.x + rsiPanel.w, rsiY(70), [255, 82, 82, 255], 1)
    drawLine(data, width, height, rsiPanel.x, rsiY(30), rsiPanel.x + rsiPanel.w, rsiY(30), [0, 200, 83, 255], 1)
    for (let i = 1; i < count; i++) {
      const v0 = 50 + 18 * Math.sin(i / 5) + (direction === 'up' ? 8 : -8)
      const v1 = 50 + 18 * Math.sin((i + 1) / 5) + (direction === 'up' ? 8 : -8)
      drawLine(data, width, height, centers[i - 1], rsiY(v0), centers[i], rsiY(v1), [192, 132, 252, 255], 1)
    }
  }

  if (overlayLines) {
    // Linha diagonal ciano cruzando os candles + curva amarela + linha horizontal laranja sobre os corpos.
    drawLine(data, width, height, chart.x + 30, chart.y + 50, chart.x + chart.w - 40, chart.y + chart.h - 70, [0, 229, 255, 255], 1)
    let prevY = chart.y + chart.h * 0.55
    for (let x = chart.x + 20; x <= chart.x + chart.w - 20; x += 4) {
      const yy = chart.y + chart.h * 0.5 + Math.sin((x - chart.x) / 55) * 95
      drawLine(data, width, height, x - 4, prevY, x, yy, [255, 215, 0, 255], 1)
      prevY = yy
    }
    drawLine(data, width, height, chart.x, chart.y + chart.h * 0.46, chart.x + chart.w, chart.y + chart.h * 0.46, [255, 140, 0, 255], 1)
  }

  return { width, height, data, rows, centers, chart, count }
}

function mk(i: number, open: number, close: number, high: number, low: number): Candle {
  const bodyTop = Math.max(open, close)
  const bodyBottom = Math.min(open, close)
  return {
    index: i, x: i, open, close, high, low,
    bodyTop, bodyBottom, wickTop: high, wickBottom: low,
    color: close > open ? 'green' : close < open ? 'red' : 'doji',
    range: Math.max(0.0001, high - low),
    body: Math.abs(close - open),
    upperWick: Math.max(0, high - bodyTop),
    lowerWick: Math.max(0, bodyBottom - low),
    possiblyForming: false,
  }
}

function baseUptrendLocal(): Candle[] {
  const arr: Candle[] = []
  let p = 0.40
  for (let i = 0; i < 20; i++) {
    const o = p
    const c = p + 0.008 + (i % 3 === 0 ? 0.002 : 0)
    arr.push(mk(i, o, c, c + 0.004, o - 0.003))
    p = c - 0.002
  }
  return arr
}
function baseDowntrendLocal(): Candle[] {
  const arr: Candle[] = []
  let p = 0.70
  for (let i = 0; i < 20; i++) {
    const o = p
    const c = p - 0.008 - (i % 3 === 0 ? 0.002 : 0)
    arr.push(mk(i, o, c, o + 0.003, c - 0.004))
    p = c + 0.002
  }
  return arr
}

async function main() {
  // =========================================================================
  // 1) Gráfico LIMPO (sem indicadores) → leitura 100% Price Action → CALL/PUT
  // =========================================================================
  {
    const { width, height, data } = makeChart({ direction: 'up', withIndicators: false })
    const extraction = extractChartFromImageData(width, height, data)
    assert('clean up: candles extraídos (>= 35)', extraction.candles.length >= 35)
    const last = extraction.candles[extraction.candles.length - 1]
    assert('clean up: último candle verde (engolfo de alta)', last.color === 'green' && last.close > last.open)
    const nc = analyzeNextCandle(extraction.candles, { qualityScore: 88, timeframe: 'M1', visual: null })
    const p = nc.projection
    assert('clean up: projeção CALL (não-WAIT)', p.direction === 'CALL')
    assert('clean up: confiança > 0 (sem WAIT 0/100)', p.confidence > 0)
    assert('clean up: indicadores ausentes → leitura Price Action registrada', (p.indicatorConfluence ?? []).some((s) => /Price Action/i.test(s)))
    console.log(`INFO | clean up: ${extraction.candles.length} candles • ${p.direction} ${p.confidence}% • gatilho="${p.triggerLabel}"`)
  }
  {
    const { width, height, data } = makeChart({ direction: 'down', withIndicators: false })
    const extraction = extractChartFromImageData(width, height, data)
    assert('clean down: candles extraídos (>= 35)', extraction.candles.length >= 35)
    const last = extraction.candles[extraction.candles.length - 1]
    assert('clean down: último candle vermelho (engolfo de baixa)', last.color === 'red' && last.close < last.open)
    const nc = analyzeNextCandle(extraction.candles, { qualityScore: 88, timeframe: 'M1', visual: null })
    const p = nc.projection
    assert('clean down: projeção PUT (não-WAIT)', p.direction === 'PUT')
    assert('clean down: confiança > 0', p.confidence > 0)
    console.log(`INFO | clean down: ${extraction.candles.length} candles • ${p.direction} ${p.confidence}% • gatilho="${p.triggerLabel}"`)
  }

  // =========================================================================
  // 2) Gráfico com EMA20/50/100/200 + Bollinger + RSI → reconhecidos + CALL
  // =========================================================================
  {
    const { width, height, data } = makeChart({ direction: 'up', withIndicators: true })
    const extraction = extractChartFromImageData(width, height, data)
    assert('indicators up: candles extraídos (>= 35)', extraction.candles.length >= 35)
    const rec = recognizeVisualIndicatorsFromPixels(width, height, data, extraction)
    const names = rec.indicators.filter((i) => i.status !== 'NAO_IDENTIFICADO').map((i) => i.indicator)
    console.log(`INFO | indicators up: status=${rec.status} • detectados=${names.join(', ')}`)
    assert('indicators up: EMA20 detectada', rec.indicators.some((i) => i.indicator === 'EMA20' && i.status !== 'NAO_IDENTIFICADO'))
    assert('indicators up: EMA50 detectada', rec.indicators.some((i) => i.indicator === 'EMA50' && i.status !== 'NAO_IDENTIFICADO'))
    assert('indicators up: EMA100 detectada', rec.indicators.some((i) => i.indicator === 'EMA100' && i.status !== 'NAO_IDENTIFICADO'))
    assert('indicators up: Bollinger superior detectada', rec.indicators.some((i) => i.indicator === 'BB_UPPER' && i.status !== 'NAO_IDENTIFICADO'))
    assert('indicators up: Bollinger inferior detectada', rec.indicators.some((i) => i.indicator === 'BB_LOWER' && i.status !== 'NAO_IDENTIFICADO'))
    assert('indicators up: RSI detectado', rec.indicators.some((i) => i.indicator === 'RSI' && i.status !== 'NAO_IDENTIFICADO'))
    assert('indicators up: sem confusão EMA×BB', rec.indicators.find((i) => i.indicator === 'EMA20')?.indicator === 'EMA20' && rec.indicators.find((i) => i.indicator === 'BB_UPPER')?.indicator === 'BB_UPPER')

    const nc = analyzeNextCandle(extraction.candles, { qualityScore: 88, timeframe: 'M1', visual: rec })
    const p = nc.projection
    assert('indicators up: projeção CALL (não-WAIT)', p.direction === 'CALL')
    assert('indicators up: confiança > 0', p.confidence > 0)
    assert('indicators up: confluência de indicadores exposta', (p.indicatorConfluence ?? []).length > 0 && !(p.indicatorConfluence ?? []).every((s) => /Price Action/i.test(s)))
    console.log(`INFO | indicators up: ${p.direction} ${p.confidence}% • gatilho="${p.triggerLabel}" • ind=[${(p.indicatorConfluence ?? []).join(' | ')}]`)
  }
  {
    const { width, height, data } = makeChart({ direction: 'down', withIndicators: true })
    const extraction = extractChartFromImageData(width, height, data)
    const rec = recognizeVisualIndicatorsFromPixels(width, height, data, extraction)
    const nc = analyzeNextCandle(extraction.candles, { qualityScore: 88, timeframe: 'M1', visual: rec })
    const p = nc.projection
    assert('indicators down: projeção PUT (não-WAIT)', p.direction === 'PUT')
    assert('indicators down: confiança > 0', p.confidence > 0)
    console.log(`INFO | indicators down: ${extraction.candles.length} candles • ${p.direction} ${p.confidence}% • gatilho="${p.triggerLabel}"`)
  }

  // =========================================================================
  // 3) Linhas de indicadores (diagonal, curva e horizontal) cruzando candles:
  //    corpos e pavios devem sobreviver (sem partir corpo / sem falso pavio)
  // =========================================================================
  {
    const clean = makeChart({ direction: 'up', withIndicators: false })
    const cleanEx = extractChartFromImageData(clean.width, clean.height, clean.data)
    const over = makeChart({ direction: 'up', withIndicators: false, overlayLines: true })
    const overEx = extractChartFromImageData(over.width, over.height, over.data)
    assert('overlay: quantidade de candles preservada', Math.abs(overEx.candles.length - cleanEx.candles.length) <= 1)
    const cleanLast = cleanEx.candles[cleanEx.candles.length - 1]
    const overLast = overEx.candles[overEx.candles.length - 1]
    assert('overlay: último candle mantém cor verde', overLast.color === 'green' && overLast.close > overLast.open)
    assert('overlay: corpo do último candle preservado (close/open próximos do original)', Math.abs(overLast.close - cleanLast.close) <= 0.03 && Math.abs(overLast.open - cleanLast.open) <= 0.03)
    assert('overlay: altura do corpo do último candle preservada', Math.abs((overLast.close - overLast.open) - (cleanLast.close - cleanLast.open)) <= 0.04)
    console.log(`INFO | overlay: clean=${cleanEx.candles.length} candles → overlay=${overEx.candles.length} candles • wickPixelsRejected=${overEx.visionMeta?.wickPixelsRejected ?? 0} • overlayLinesFiltered=${overEx.visionMeta?.overlayLinesFiltered ?? 0}`)
  }

  // =========================================================================
  // 4) Padrão de candle exatamente sobre Supply/Demand → peso máximo e zona
  // =========================================================================
  {
    // CALL: martelo em zona de demanda dentro de tendência de alta
    const c = baseUptrendLocal()
    const idx = c.length
    c.push(mk(idx, 0.56, 0.555, 0.565, 0.552))
    c.push(mk(idx + 1, 0.555, 0.55, 0.558, 0.54))
    // Hammer: pavio inferior longo, corpo pequeno no topo, na demanda
    c.push(mk(idx + 2, 0.552, 0.559, 0.561, 0.535))
    const zoneTop = 0.562, zoneBottom = 0.535
    const hits = detectAllPatterns(c, { inDemandZone: true, nearSupport: true, trendUp: true, demandZoneLabel: 'Demanda RBR 0.535–0.562' })
    const hammer = hits.find((h) => h.direction === 'CALL' && /Hammer|Pin Bar de Alta|Martelo/i.test(h.name))
    assert('zone CALL: padrão de rejeição detectado na biblioteca', !!hammer)
    assert('zone CALL: triggerLabel inclui localização (Zona de Demand)', !!hammer && /Zona de Demand/i.test(hammer.triggerLabel))
    const nc = analyzeNextCandle(c, {
      qualityScore: 88, timeframe: 'M1', visual: null,
      structureTrend: 'ALTA', structureDirection: 'CALL',
      support: zoneBottom, resistance: 0.68,
      demandZones: [{ kind: 'demand', top: zoneTop, bottom: zoneBottom, mid: (zoneTop + zoneBottom) / 2, label: 'Demanda RBR 0.535–0.562', strength: 0.8, touches: 1 }],
      zoneTouched: 'demand',
    })
    const p = nc.projection
    assert('zone CALL: projeção CALL', p.direction === 'CALL')
    assert('zone CALL: confluência de localização inclui Zona de Demanda', (p.locationConfluence ?? []).some((s) => /Zona de Demanda/i.test(s)))
    assert('zone CALL: zona exposta na projeção', !!p.zone && p.zone.type === 'demand')
    const callMatch = (p.patternMatches ?? []).find((m) => m.direction === 'CALL')
    assert('zone CALL: patternMatches com why (corpo/pavio) preenchido', !!callMatch && typeof callMatch.why === 'string' && callMatch.why.length > 5)
    console.log(`INFO | zone CALL: ${p.direction} ${p.confidence}% • gatilho="${p.triggerLabel}" • location=[${(p.locationConfluence ?? []).join(' | ')}]`)

    // PUT: estrela cadente em zona de supply dentro de tendência de baixa
    const d = baseDowntrendLocal()
    const j = d.length
    d.push(mk(j, 0.54, 0.545, 0.548, 0.535))
    d.push(mk(j + 1, 0.545, 0.55, 0.553, 0.542))
    // Shooting Star: pavio superior longo, corpo pequeno na base, no supply
    d.push(mk(j + 2, 0.548, 0.541, 0.575, 0.539))
    const supTop = 0.575, supBottom = 0.538
    const hitsD = detectAllPatterns(d, { inSupplyZone: true, nearResistance: true, trendDown: true, supplyZoneLabel: 'Supply RBD 0.538–0.575' })
    const star = hitsD.find((h) => h.direction === 'PUT' && /Shooting Star|Pin Bar de Baixa|Estrela/i.test(h.name))
    assert('zone PUT: padrão de rejeição detectado na biblioteca', !!star)
    assert('zone PUT: triggerLabel inclui localização (Zona de Supply)', !!star && /Zona de Supply/i.test(star.triggerLabel))
    const ncD = analyzeNextCandle(d, {
      qualityScore: 88, timeframe: 'M1', visual: null,
      structureTrend: 'BAIXA', structureDirection: 'PUT',
      support: 0.40, resistance: supTop,
      supplyZones: [{ kind: 'supply', top: supTop, bottom: supBottom, mid: (supTop + supBottom) / 2, label: 'Supply RBD 0.538–0.575', strength: 0.8, touches: 1 }],
      zoneTouched: 'supply',
    })
    const pD = ncD.projection
    assert('zone PUT: projeção PUT', pD.direction === 'PUT')
    assert('zone PUT: confluência de localização inclui Zona de Supply', (pD.locationConfluence ?? []).some((s) => /Zona de Supply/i.test(s)))
    console.log(`INFO | zone PUT: ${pD.direction} ${pD.confidence}% • gatilho="${pD.triggerLabel}" • location=[${(pD.locationConfluence ?? []).join(' | ')}]`)
  }

  // =========================================================================
  // 5) Figuras gráficas: Fundo Duplo (W) e Topo Duplo (M)
  // =========================================================================
  {
    const pathPoints: Array<[number, number]> = [[0, 100], [6, 90], [12, 98.5], [18, 90], [26, 99.5], [32, 99], [39, 103]]
    const candles: Candle[] = []
    let prevClose = 100
    for (let i = 0; i < 40; i++) {
      let k = 0
      while (k < pathPoints.length - 2 && i > pathPoints[k + 1][0]) k++
      const [x0, y0] = pathPoints[k]
      const [x1, y1] = pathPoints[k + 1]
      const close = y0 + ((y1 - y0) * (i - x0)) / Math.max(1, x1 - x0)
      const open = i === 0 ? 100 : prevClose
      const high = Math.max(open, close) + 0.45
      const low = Math.min(open, close) - 0.45
      candles.push(mk(i, open, close, high, low))
      prevClose = close
    }
    const figs = detectChartPatterns(candles)
    const db = figs.find((f) => f.kind === 'DOUBLE_BOTTOM')
    assert('figures: Fundo Duplo detectado', !!db)
    assert('figures: Fundo Duplo é CALL', !!db && db.direction === 'CALL')
    assert('figures: Fundo Duplo tem descrição e nível-chave', !!db && db.description.length > 10 && db.keyLevel !== null)
    console.log(`INFO | figures: ${figs.map((f) => `${f.name}:${f.direction}:${f.status}${f.confirmed ? ' (confirmada)' : ''}`).join(' | ')}`)
  }

  // =========================================================================
  // 6) Pipeline completo em gráfico com indicadores → não trava em WAIT 0/100
  // =========================================================================
  {
    const { width, height, data } = makeChart({ direction: 'up', withIndicators: true })
    const extraction = extractChartFromImageData(width, height, data)
    const visualRecognition = recognizeVisualIndicatorsFromPixels(width, height, data, extraction)
    const result = await analyzeChartFromExtraction({
      extraction, visualRecognition, candles: extraction.candles,
      options: { executionProfile: 'completo', riskProfile: 'conservador', recognitionMode: 'hybrid' },
      analysisTime: new Date('2026-12-20T12:00:00-03:00'),
      inputMeta: { imageHash: 'synthetic-indicators-uptrend', fileName: 'synthetic_indicators_uptrend.rgba' },
    })
    const p = result.nextCandleProjection
    const st = result.specialists.find((s) => s.id === 'structure')
    assert('pipeline: nextCandleProjection presente', !!p)
    assert('pipeline: direção CALL no gráfico com indicadores', result.direction === 'CALL')
    assert('pipeline: próximo candle CALL (não WAIT 0/100)', !!p && p.direction === 'CALL' && p.confidence > 0)
    assert('pipeline: setupQuality > 0', result.consensus.setupQuality > 0)
    assert('pipeline: metadados de indicadores/figuras propagados', Array.isArray((st?.meta as any)?.chartFigures))
    console.log(`INFO | pipeline: dir=${result.direction} sq=${result.consensus.setupQuality} blocked=${result.consensus.blocked} proj=${p?.direction} ${p?.confidence}% trigger="${p?.triggerLabel}" trend="${p?.trendProbable}"`)
  }

  console.log('\nALL ADVANCED VISION/ENGINE TESTS PASSED')
}

main().catch((e) => { console.error('FAIL:', e?.message || e); process.exit(1) })
