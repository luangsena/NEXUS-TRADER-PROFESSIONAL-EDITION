import type { Candle, ChartExtraction, Timeframe, VisualIndicatorRecognition } from './types'
import { clamp, median } from './utils'

/**
 * 0 = não é pixel de candle, 1 = verde, 2 = vermelho.
 * Classificação estrita por matiz (HSV) para não confundir:
 * - linhas/indicadores ciano ou azuis (matiz >= 180) com candles verdes;
 * - linha de preço laranja da IQ Option (matiz ~20-35) com candles vermelhos;
 * - textos, grades e fundo (baixa saturação / brilho).
 */
function classifyCandlePixel(r: number, g: number, b: number): 0 | 1 | 2 {
  const max = Math.max(r, g, b)
  const min = Math.min(r, g, b)
  if (max < 55) return 0
  const d = max - min
  if (d === 0) return 0
  const s = d / max
  if (s < 0.24) return 0
  let h: number
  if (max === r) h = ((g - b) / d) % 6
  else if (max === g) h = (b - r) / d + 2
  else h = (r - g) / d + 4
  h *= 60
  if (h < 0) h += 360
  // Verde de candle: faixa estreita de matiz, longe de ciano (180+) e amarelo/laranja (<90).
  if (h >= 92 && h <= 170 && s >= 0.26 && g > r + 10 && g > b + 6) return 1
  // Vermelho de candle: evita laranja da linha de preço (matiz ~24).
  if ((h >= 344 || h <= 15) && s >= 0.28 && r > g + 14 && r > b + 14) return 2
  return 0
}

function rgbHueSatVal(r: number, g: number, b: number): { h: number; s: number; v: number } {
  const max = Math.max(r, g, b)
  const min = Math.min(r, g, b)
  const d = max - min
  let h = 0
  if (d !== 0) {
    if (max === r) h = ((g - b) / d) % 6
    else if (max === g) h = (b - r) / d + 2
    else h = (r - g) / d + 4
    h *= 60
    if (h < 0) h += 360
  }
  return { h, s: max === 0 ? 0 : d / max, v: max }
}

// Corpo salmão/translúcido de candle vermelho em formação (matiz alargado ~15–22°;
// a linha laranja de preço tem matiz ~24°+ e fica de fora).
function isWarmRedBodyPixel(r: number, g: number, b: number): boolean {
  const { h, s, v } = rgbHueSatVal(r, g, b)
  if (v < 90 || s < 0.34) return false
  return (h >= 340 || h <= 22) && r > g + 28 && r > b + 45
}

// Pavio vermelho tingido pela linha de preço laranja/sobre fundo escuro (usado só no eixo do candle em formação).
function isTintedRedWickPixel(r: number, g: number, b: number): boolean {
  const { h, s, v } = rgbHueSatVal(r, g, b)
  if (v < 110 || s < 0.3) return false
  return (h >= 338 || h <= 35) && r > g + 18 && r > b + 40
}

function isBrightGreenPixel(r: number, g: number, b: number): boolean {
  return g > 120 && g > r + 10 && g > b + 6
}

interface CandleBuildMeta {
  color: 'green' | 'red' | 'doji'
  bodyX0: number
  bodyX1: number
}

function groupDominantColor(g: CandleGroup): 'green' | 'red' | 'doji' {
  if (g.green.pixels >= g.red.pixels * 1.08 && g.green.pixels > 0) return 'green'
  if (g.red.pixels >= g.green.pixels * 1.08 && g.red.pixels > 0) return 'red'
  return 'doji'
}

function groupColorBox(g: CandleGroup, color: 'green' | 'red' | 'doji'): ColorBox {
  if (color === 'green') return g.green
  if (color === 'red') return g.red
  return { pixels: g.totalPixels, x0: g.boxX0, x1: g.boxX1, y0: g.boxY0, y1: g.boxY1 }
}

function mergeGroupInto(host: CandleGroup, src: CandleGroup): void {
  host.boxX0 = Math.min(host.boxX0, src.boxX0)
  host.boxX1 = Math.max(host.boxX1, src.boxX1)
  host.boxY0 = Math.min(host.boxY0, src.boxY0)
  host.boxY1 = Math.max(host.boxY1, src.boxY1)
  host.totalPixels += src.totalPixels
  for (const key of ['green', 'red'] as const) {
    const from = src[key]
    if (from.pixels > 0) {
      const dst = host[key]
      dst.pixels += from.pixels
      dst.x0 = Math.min(dst.x0, from.x0)
      dst.x1 = Math.max(dst.x1, from.x1)
      dst.y0 = Math.min(dst.y0, from.y0)
      dst.y1 = Math.max(dst.y1, from.y1)
    }
  }
}

function loadImage(dataUrl: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.onload = () => resolve(img)
    img.onerror = () => reject(new Error('Falha ao carregar imagem para análise visual.'))
    img.src = dataUrl
  })
}

interface Area {
  x: number
  y: number
  width: number
  height: number
}

interface Comp {
  color: 1 | 2
  x0: number
  x1: number
  y0: number
  y1: number
  pixels: number
}

interface ColorBox {
  pixels: number
  x0: number
  x1: number
  y0: number
  y1: number
}

interface CandleGroup {
  // Caixa considerando todos os fragmentos sobrepostos em x (usada para filtros/estatística).
  boxX0: number
  boxX1: number
  boxY0: number
  boxY1: number
  totalPixels: number
  green: ColorBox
  red: ColorBox
}

/**
 * Detecta o layout escuro da IQ Option pela presença dos botões grandes e sólidos
 * ACIMA/ABAIXO no painel direito (colunas com longo preenchimento vertical verde/vermelho).
 * Retorna a ROI do gráfico (sem barra superior, toolbar esquerda, painel direito e taskbar).
 */
function detectIqOptionLayout(classified: Uint8Array, width: number, height: number): Area | null {
  const startX = Math.floor(width * 0.7)
  const minRun = Math.floor(height * 0.06)
  const cols: number[] = []
  for (let x = startX; x < width; x++) {
    let run = 0
    let best = 0
    for (let y = 0; y < height; y++) {
      if (classified[y * width + x]) {
        run++
        if (run > best) best = run
      } else {
        run = 0
      }
    }
    if (best >= minRun) cols.push(x)
  }
  if (cols.length === 0) return null

  // Agrupa colunas qualificadas em clusters (tolera buracos de texto/ícones do botão).
  interface Cluster { x0: number; x1: number; count: number; last: number }
  const clusters: Cluster[] = []
  let cur: Cluster = { x0: cols[0], x1: cols[0], count: 1, last: cols[0] }
  for (let i = 1; i < cols.length; i++) {
    if (cols[i] - cur.last <= 14) {
      cur.x1 = cols[i]
      cur.count++
      cur.last = cols[i]
    } else {
      clusters.push(cur)
      cur = { x0: cols[i], x1: cols[i], count: 1, last: cols[i] }
    }
  }
  clusters.push(cur)
  let best: Cluster | null = null
  for (const c of clusters) {
    if (!best || c.count > best.count) best = c
  }
  if (!best) return null
  const minCount = Math.max(16, Math.round(width * 0.01))
  const minSpan = Math.round(width * 0.032)
  if (best.count < minCount || best.x1 - best.x0 < minSpan) return null

  const rightCut = Math.max(Math.round(width * 0.5), best.x0 - 4)
  const leftCut = Math.max(0, Math.round(width * 0.088))
  const topCut = Math.max(0, Math.round(height * 0.16))
  const bottomCut = Math.min(height, Math.round(height * 0.845))
  if (rightCut - leftCut < 80 || bottomCut - topCut < 80) return null
  return { x: leftCut, y: topCut, width: rightCut - leftCut, height: bottomCut - topCut }
}

function fallbackChartArea(width: number, height: number): Area {
  const left = Math.round(width * 0.03)
  const top = Math.round(height * 0.05)
  const right = Math.round(width * 0.97)
  const bottom = Math.round(height * 0.90)
  return { x: left, y: top, width: Math.max(1, right - left), height: Math.max(1, bottom - top) }
}

/**
 * Classificadores mais permissivos usados apenas para delimitar a ROI em imagens sem layout IQ Option
 * (incluem linhas de indicadores, como no detector original), sem afetar a máscara estrita de candles.
 */
function isLooseChartGreen(r: number, g: number, b: number): boolean {
  if (g < 55) return false
  const max = Math.max(r, g, b)
  const min = Math.min(r, g, b)
  const sat = max === 0 ? 0 : (max - min) / max
  const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b
  if (luma < 25 || sat < 0.16) return false
  return g > r * 1.12 && g >= b * 0.95 && (g - r) >= 8
}

function isLooseChartRed(r: number, g: number, b: number): boolean {
  if (r < 55) return false
  const max = Math.max(r, g, b)
  const min = Math.min(r, g, b)
  const sat = max === 0 ? 0 : (max - min) / max
  const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b
  if (luma < 25 || sat < 0.16) return false
  return r > g * 1.15 && r > b * 1.08 && (r - g) >= 8
}

/**
 * Para imagens sem o layout IQ Option: encontra a faixa vertical principal de pixels coloridos
 * (gráfico principal), separando painéis inferiores como RSI/MACD.
 */
function detectMainBandArea(fullData: Uint8ClampedArray, width: number, height: number): Area | null {
  const step = 2
  const rowCount = Math.ceil(height / step)
  const rowCounts: number[] = new Array(rowCount).fill(0)
  const rowMinX: number[] = new Array(rowCount).fill(width)
  const rowMaxX: number[] = new Array(rowCount).fill(0)
  let found = 0
  for (let y = 0; y < height; y += step) {
    const ri = Math.floor(y / step)
    for (let x = 0; x < width; x += step) {
      const i = (y * width + x) * 4
      const r = fullData[i]
      const g = fullData[i + 1]
      const b = fullData[i + 2]
      if (isLooseChartGreen(r, g, b) || isLooseChartRed(r, g, b)) {
        found++
        rowCounts[ri]++
        if (x < rowMinX[ri]) rowMinX[ri] = x
        if (x > rowMaxX[ri]) rowMaxX[ri] = x
      }
    }
  }
  if (found <= 80) return null

  interface Band { y0: number; y1: number; total: number; minX: number; maxX: number }
  const bands: Band[] = []
  let cur: Band | null = null
  for (let ri = 0; ri < rowCount; ri++) {
    if (rowCounts[ri] > 0) {
      const y = Math.min(height - 1, ri * step)
      if (!cur) {
        cur = { y0: y, y1: y, total: rowCounts[ri], minX: rowMinX[ri], maxX: rowMaxX[ri] }
      } else {
        cur.y1 = y
        cur.total += rowCounts[ri]
        cur.minX = Math.min(cur.minX, rowMinX[ri])
        cur.maxX = Math.max(cur.maxX, rowMaxX[ri])
      }
    } else if (cur) {
      bands.push(cur)
      cur = null
    }
  }
  if (cur) bands.push(cur)
  if (bands.length === 0) return null

  const merged: Band[] = []
  for (const b of bands) {
    const last = merged[merged.length - 1]
    if (last && b.y0 - last.y1 <= Math.max(12, height * 0.025)) {
      last.y1 = b.y1
      last.total += b.total
      last.minX = Math.min(last.minX, b.minX)
      last.maxX = Math.max(last.maxX, b.maxX)
    } else {
      merged.push({ ...b })
    }
  }

  let chosen = merged[0]
  for (const b of merged) {
    const areaB = (b.y1 - b.y0) * Math.max(1, b.maxX - b.minX)
    const areaC = (chosen.y1 - chosen.y0) * Math.max(1, chosen.maxX - chosen.minX)
    const scoreB = b.total + areaB * 0.02 + (b.y0 < height * 0.55 ? b.total * 0.25 : 0)
    const scoreC = chosen.total + areaC * 0.02 + (chosen.y0 < height * 0.55 ? chosen.total * 0.25 : 0)
    if (scoreB > scoreC) chosen = b
  }
  if (!chosen || chosen.maxX - chosen.minX < 40 || chosen.y1 - chosen.y0 < 30) return null

  const padX = Math.round(width * 0.03)
  const padY = Math.round(height * 0.04)
  const x = clamp(chosen.minX - padX, 0, width - 1)
  const y = clamp(chosen.y0 - padY, 0, height - 1)
  const right = clamp(chosen.maxX + padX, 0, width - 1)
  const bottom = clamp(chosen.y1 + padY, y + 40, height - 1)
  return { x, y, width: Math.max(1, right - x), height: Math.max(1, bottom - y) }
}

function detectChartArea(
  fullData: Uint8ClampedArray,
  classified: Uint8Array,
  width: number,
  height: number,
): { area: Area; source: 'iq-option-layout' | 'main-band' | 'fallback' } {
  const iq = detectIqOptionLayout(classified, width, height)
  if (iq) return { area: iq, source: 'iq-option-layout' }
  const main = detectMainBandArea(fullData, width, height)
  if (main) return { area: main, source: 'main-band' }
  return { area: fallbackChartArea(width, height), source: 'fallback' }
}

function detectTimeframeHint(_width: number, _height: number): { timeframe: Timeframe; reason: string } {
  // Sem OCR não é possível ler com segurança o rótulo de timeframe da imagem.
  return {
    timeframe: 'UNKNOWN',
    reason: 'O timeframe não pôde ser lido automaticamente da imagem (OCR de UI não integrado). O motor analisa a estrutura visível dos candles sem assumir M1/M5.',
  }
}

function detectMarketTypeFromPixels(_data: Uint8ClampedArray, _width: number, _height: number, _area: Area): 'standard' | 'otc' | 'unknown' {
  return 'unknown'
}

function collectComponents(mask: Uint8Array, w: number, h: number): Comp[] {
  const visited = new Uint8Array(w * h)
  const stack = new Int32Array(w * h)
  const comps: Comp[] = []
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const start = y * w + x
      const color = mask[start]
      if (!color || visited[start]) continue
      let sp = 0
      stack[sp++] = start
      visited[start] = 1
      let minX = x
      let maxX = x
      let minY = y
      let maxY = y
      let pixels = 0
      while (sp > 0) {
        const p = stack[--sp]
        const py = Math.floor(p / w)
        const px = p - py * w
        pixels++
        if (px < minX) minX = px
        if (px > maxX) maxX = px
        if (py < minY) minY = py
        if (py > maxY) maxY = py
        for (let dy = -1; dy <= 1; dy++) {
          const ny = py + dy
          if (ny < 0 || ny >= h) continue
          for (let dx = -1; dx <= 1; dx++) {
            if (dx === 0 && dy === 0) continue
            const nx = px + dx
            if (nx < 0 || nx >= w) continue
            const np = ny * w + nx
            if (!visited[np] && mask[np] === color) {
              visited[np] = 1
              stack[sp++] = np
            }
          }
        }
      }
      comps.push({ color: color as 1 | 2, x0: minX, x1: maxX, y0: minY, y1: maxY, pixels })
    }
  }
  return comps
}

function emptyColorBox(): ColorBox {
  return { pixels: 0, x0: Infinity, x1: -Infinity, y0: Infinity, y1: -Infinity }
}

function addToColorBox(box: ColorBox, comp: Comp) {
  box.pixels += comp.pixels
  if (comp.x0 < box.x0) box.x0 = comp.x0
  if (comp.x1 > box.x1) box.x1 = comp.x1
  if (comp.y0 < box.y0) box.y0 = comp.y0
  if (comp.y1 > box.y1) box.y1 = comp.y1
}

export function extractChartFromImageData(width: number, height: number, fullData: Uint8ClampedArray): ChartExtraction {
  // 1) Classifica todos os pixels da imagem completa (necessário para achar o layout IQ).
  const classified = new Uint8Array(width * height)
  for (let p = 0, i = 0; p < width * height; p++, i += 4) {
    if (fullData[i + 3] < 10) continue
    classified[p] = classifyCandlePixel(fullData[i], fullData[i + 1], fullData[i + 2])
  }

  const areaInfo = detectChartArea(fullData, classified, width, height)
  const area = areaInfo.area
  const areaW = area.width
  const areaH = area.height

  // 2) Recorta a máscara para a ROI do gráfico.
  const mask = new Uint8Array(areaW * areaH)
  for (let y = 0; y < areaH; y++) {
    const srcRow = (area.y + y) * width + area.x
    const dstRow = y * areaW
    for (let x = 0; x < areaW; x++) {
      mask[dstRow + x] = classified[srcRow + x]
    }
  }

  // 2.1) Ignora a barra vertical de sentimento (ACIMA/ABAIXO %) na margem esquerda da ROI:
  //      colunas com pixels coloridos ocupando mais de 55% da altura do gráfico são UI, não candles.
  let excludedSentimentBar = false
  const sentimentLimitX = Math.floor(areaW * 0.16)
  const sentimentCols: number[] = []
  for (let x = 0; x < sentimentLimitX; x++) {
    let colored = 0
    for (let y = 0; y < areaH; y++) {
      if (mask[y * areaW + x]) colored++
    }
    if (colored >= areaH * 0.55) sentimentCols.push(x)
  }
  if (sentimentCols.length > 0) {
    excludedSentimentBar = true
    let cMin = Math.min(...sentimentCols) - 2
    let cMax = Math.max(...sentimentCols) + 2
    // Expande para colunas vizinhas com alguma cor (borda/antialias da barra)
    for (let x = Math.max(0, cMin - 3); x <= Math.min(areaW - 1, cMax + 3); x++) {
      let colored = 0
      for (let y = 0; y < areaH; y++) if (mask[y * areaW + x]) colored++
      if (colored > areaH * 0.1) { cMin = Math.min(cMin, x); cMax = Math.max(cMax, x) }
    }
    cMin = Math.max(0, cMin)
    cMax = Math.min(areaW - 1, cMax)
    for (let y = 0; y < areaH; y++) {
      const row = y * areaW
      for (let x = cMin; x <= cMax; x++) mask[row + x] = 0
    }
  }

  // 2.2) Detecta a linha temporal vertical branca pontilhada (marca o candle em formação/atual).
  let dottedLineX: number | null = null
  {
    const scanStart = Math.floor(areaW * 0.38)
    let bestX: number | null = null
    let bestCount = 0
    for (let x = scanStart; x < areaW; x++) {
      let count = 0
      let firstY = -1
      let lastY = -1
      for (let y = 0; y < areaH; y++) {
        const i = ((area.y + y) * width + (area.x + x)) * 4
        const r = fullData[i]
        const g = fullData[i + 1]
        const b = fullData[i + 2]
        const a = fullData[i + 3]
        if (a < 10) continue
        if (r >= 205 && g >= 205 && b >= 205 && Math.max(r, g, b) - Math.min(r, g, b) <= 35) {
          count++
          if (firstY === -1) firstY = y
          lastY = y
        }
      }
      if (count === 0 || firstY === -1) continue
      const span = lastY - firstY + 1
      const density = count / Math.max(1, span)
      const minCount = Math.max(12, Math.round(areaH * 0.08))
      const minSpan = Math.round(areaH * 0.35)
      // Pontilhada/tracejada: densidade intermediária (a linha sólida branca tem densidade ~1.0).
      if (count >= minCount && span >= minSpan && density >= 0.08 && density <= 0.85) {
        if (bestX === null || x > bestX || (x === bestX && count > bestCount)) {
          bestX = x
          bestCount = count
        }
      }
    }
    if (bestX !== null) {
      // Escolhe a coluna central de um pequeno agrupamento (linha pode ter 1-2px de largura)
      dottedLineX = bestX
      for (let dx = 1; dx <= 2; dx++) {
        const nx = bestX - dx
        if (nx < scanStart) break
        let cnt = 0
        for (let y = 0; y < areaH; y++) {
          const i = ((area.y + y) * width + (area.x + nx)) * 4
          const r = fullData[i]; const g = fullData[i + 1]; const b = fullData[i + 2]
          if (r >= 205 && g >= 205 && b >= 205 && Math.max(r, g, b) - Math.min(r, g, b) <= 35) cnt++
        }
        if (cnt >= Math.max(8, Math.round(areaH * 0.05))) dottedLineX = nx
        else break
      }
    }
  }

  // 3) Remove linhas horizontais longas e finas (ex.: linhas de RSI 70/30, faixas de preço),
  //    preservando pixels de candle que tenham corrida vertical espessa.
  const vrun = new Int32Array(areaW * areaH)
  for (let x = 0; x < areaW; x++) {
    let y = 0
    while (y < areaH) {
      const c = mask[y * areaW + x]
      if (!c) {
        y++
        continue
      }
      let y2 = y
      while (y2 + 1 < areaH && mask[(y2 + 1) * areaW + x] === c) y2++
      const len = y2 - y + 1
      for (let k = y; k <= y2; k++) vrun[k * areaW + x] = len
      y = y2 + 1
    }
  }
  const maxHorizontalRun = Math.max(40, Math.round(areaW * 0.06))
  const minVerticalKeep = 8
  for (let y = 0; y < areaH; y++) {
    let x = 0
    while (x < areaW) {
      const c = mask[y * areaW + x]
      if (!c) {
        x++
        continue
      }
      let x2 = x
      while (x2 + 1 < areaW && mask[y * areaW + x2 + 1] === c) x2++
      const len = x2 - x + 1
      if (len > maxHorizontalRun) {
        for (let k = x; k <= x2; k++) {
          if (vrun[y * areaW + k] < minVerticalKeep) mask[y * areaW + k] = 0
        }
      }
      x = x2 + 1
    }
  }

  // 4) Componentes conectados (8-vizinhos, mesma cor) e remoção de grandes Blobs de UI.
  const rawComps = collectComponents(mask, areaW, areaH)
  let overlayLinesFiltered = 0
  const comps = rawComps.filter((c) => {
    const w = c.x1 - c.x0 + 1
    const hh = c.y1 - c.y0 + 1
    if (w > areaW * 0.35) return false
    if (c.pixels > areaW * areaH * 0.08) return false
    // Filtra linhas curvas finas de indicadores sobrepostos (Bandas de Bollinger, EMAs, médias):
    // componentes largos e de baixa densidade, ou faixas horizontais finas (não são corpos/pavios de candle).
    const fill = c.pixels / Math.max(1, w * hh)
    const pixelsPerWidth = c.pixels / Math.max(1, w)
    if (w > 14 && fill < 0.12 && pixelsPerWidth <= 3.5) { overlayLinesFiltered++; return false }
    if (w > 18 && hh <= 6 && c.pixels <= w * 3) { overlayLinesFiltered++; return false }
    return true
  })

  // 5) Agrupa fragmentos do mesmo candle: sobreposição horizontal + proximidade vertical
  //    (pavios pontilhados/brilho do candle em formação). Linhas distantes no mesmo x (ex.: RSI) não fundem.
  comps.sort((a, b) => a.x0 - b.x0 || a.x1 - b.x1)
  const parent = comps.map((_, i) => i)
  const findRoot = (i: number): number => {
    let r = i
    while (parent[r] !== r) r = parent[r]
    let c = i
    while (parent[c] !== r) {
      const next = parent[c]
      parent[c] = r
      c = next
    }
    return r
  }
  const union = (a: number, b: number) => {
    const ra = findRoot(a)
    const rb = findRoot(b)
    if (ra !== rb) parent[rb] = ra
  }
  const vProx = Math.max(6, Math.round(areaH * 0.012))
  for (let i = 0; i < comps.length; i++) {
    const a = comps[i]
    for (let j = i + 1; j < comps.length; j++) {
      const b = comps[j]
      if (b.x0 > a.x1) break
      if (a.x0 <= b.x1 && b.x0 <= a.x1 && a.y0 <= b.y1 + vProx && b.y0 <= a.y1 + vProx) {
        union(i, j)
      }
    }
  }
  const groupMap = new Map<number, CandleGroup>()
  for (let i = 0; i < comps.length; i++) {
    const comp = comps[i]
    const root = findRoot(i)
    let grp = groupMap.get(root)
    if (!grp) {
      grp = {
        boxX0: comp.x0,
        boxX1: comp.x1,
        boxY0: comp.y0,
        boxY1: comp.y1,
        totalPixels: 0,
        green: emptyColorBox(),
        red: emptyColorBox(),
      }
      groupMap.set(root, grp)
    }
    grp.boxX0 = Math.min(grp.boxX0, comp.x0)
    grp.boxX1 = Math.max(grp.boxX1, comp.x1)
    grp.boxY0 = Math.min(grp.boxY0, comp.y0)
    grp.boxY1 = Math.max(grp.boxY1, comp.y1)
    grp.totalPixels += comp.pixels
    addToColorBox(comp.color === 1 ? grp.green : grp.red, comp)
  }
  const groups = [...groupMap.values()]

  // Fragmentos na mesma coluna (centro dentro do span do grupo) e próximos na vertical
  // complementam o candle (pavio colorido por tick, brilho do candle em formação).
  const vMerge = Math.max(10, Math.round(areaH * 0.022))
  let mergedPass = true
  while (mergedPass) {
    mergedPass = false
    outer: for (let i = 0; i < groups.length; i++) {
      for (let j = i + 1; j < groups.length; j++) {
        const a = groups[i]
        const b = groups[j]
        const aCx = (a.boxX0 + a.boxX1) / 2
        const bCx = (b.boxX0 + b.boxX1) / 2
        const xOverlap = Math.min(a.boxX1, b.boxX1) >= Math.max(a.boxX0, b.boxX0)
        const xInside = (bCx >= a.boxX0 && bCx <= a.boxX1) || (aCx >= b.boxX0 && aCx <= b.boxX1)
        if (!xOverlap && !xInside) continue
        const vGap = Math.max(0, Math.max(a.boxY0, b.boxY0) - Math.min(a.boxY1, b.boxY1) - 1)
        if (vGap > vMerge) continue
        a.boxX0 = Math.min(a.boxX0, b.boxX0)
        a.boxX1 = Math.max(a.boxX1, b.boxX1)
        a.boxY0 = Math.min(a.boxY0, b.boxY0)
        a.boxY1 = Math.max(a.boxY1, b.boxY1)
        a.totalPixels += b.totalPixels
        for (const key of ['green', 'red'] as const) {
          const src = b[key]
          if (src.pixels > 0) {
            const dst = a[key]
            dst.pixels += src.pixels
            dst.x0 = Math.min(dst.x0, src.x0)
            dst.x1 = Math.max(dst.x1, src.x1)
            dst.y0 = Math.min(dst.y0, src.y0)
            dst.y1 = Math.max(dst.y1, src.y1)
          }
        }
        groups.splice(j, 1)
        mergedPass = true
        break outer
      }
    }
  }

  // 6) Banda vertical principal de candles (descarta painéis auxiliares, ex.: linhas tracejadas de RSI
  //    e ícones/selos no cabeçalho, que ficam separados verticalmente do gráfico principal).
  const gapTol = Math.max(12, Math.round(areaH * 0.05))
  const byY = [...groups].sort((a, b) => a.boxY0 - b.boxY0)
  const bands: Array<{ groups: CandleGroup[]; maxY1: number; pixels: number }> = []
  for (const g of byY) {
    const lastBand = bands[bands.length - 1]
    if (!lastBand || g.boxY0 > lastBand.maxY1 + gapTol) {
      bands.push({ groups: [g], maxY1: g.boxY1, pixels: g.totalPixels })
    } else {
      lastBand.groups.push(g)
      if (g.boxY1 > lastBand.maxY1) lastBand.maxY1 = g.boxY1
      lastBand.pixels += g.totalPixels
    }
  }
  let mainBand: (typeof bands)[number] | null = null
  for (const b of bands) {
    if (!mainBand || b.groups.length > mainBand.groups.length || (b.groups.length === mainBand.groups.length && b.pixels > mainBand.pixels)) {
      mainBand = b
    }
  }
  const bandGroups = mainBand ? mainBand.groups : []

  // 6.1) Absorve "blob" de preço ao vivo/brilho do candle em formação no candle hospedeiro:
  //      grupo estreito, de cor diferente, centrado no mesmo eixo X de um candle completo e logo abaixo dele.
  //      (Ex.: na IQ Option o preço vivo aparece como bolinha verde sobre o corpo do candle vermelho em formação.)
  {
    const widthsPrelim = bandGroups.map((g) => g.boxX1 - g.boxX0 + 1)
    const typicalPrelim = widthsPrelim.length ? median(widthsPrelim) : 1
    const absorbTolY = Math.max(16, Math.round(areaH * 0.04))
    const maxCenterDx = Math.max(2.5, typicalPrelim * 0.12)
    const hosts = [...bandGroups].sort((a, b) => (b.boxX1 - b.boxX0) - (a.boxX1 - a.boxX0))
    const absorbed = new Set<CandleGroup>()
    for (const host of hosts) {
      if (absorbed.has(host)) continue
      const hostW = host.boxX1 - host.boxX0 + 1
      if (hostW < typicalPrelim * 0.75) continue
      const hostColor = groupDominantColor(host)
      if (hostColor === 'doji') continue
      const hostBox = groupColorBox(host, hostColor)
      const hostCx = (hostBox.x0 + hostBox.x1) / 2
      for (const g of bandGroups) {
        if (g === host || absorbed.has(g) || g.boxX0 < host.boxX0) continue
        const gColor = groupDominantColor(g)
        const gW = g.boxX1 - g.boxX0 + 1
        if (gW > hostW * 0.75) continue
        const gBox = groupColorBox(g, gColor)
        const gCx = (gBox.x0 + gBox.x1) / 2
        if (Math.abs(gCx - hostCx) > maxCenterDx) continue
        const vGap = Math.max(0, g.boxY0 - host.boxY1 - 1, host.boxY0 - g.boxY1 - 1)
        if (vGap > absorbTolY) continue
        mergeGroupInto(host, g)
        absorbed.add(g)
      }
    }
    if (absorbed.size > 0) {
      const remaining = bandGroups.filter((g) => !absorbed.has(g))
      bandGroups.length = 0
      bandGroups.push(...remaining)
    }
  }

  // 6.2) Une fragmentos do MESMO candle separados por linha de grade vertical:
  //      mesma cor dominante, adjacentes em X (gap <= 3px), forte sobreposição vertical e largura
  //      combinada compatível com um único candle. Não une candles vizinhos (ex.: 30/31 com faixas Y disjuntas).
  {
    const widthsPrelim = bandGroups.map((g) => g.boxX1 - g.boxX0 + 1)
    let typicalMerge = widthsPrelim.length ? median(widthsPrelim) : 1
    let changed = true
    while (changed) {
      changed = false
      outerMerge: for (let i = 0; i < bandGroups.length; i++) {
        for (let j = 0; j < bandGroups.length; j++) {
          if (i === j) continue
          const a = bandGroups[i]
          const b = bandGroups[j]
          const ca = groupDominantColor(a)
          const cb = groupDominantColor(b)
          if (ca === 'doji' || ca !== cb) continue
          const ba = groupColorBox(a, ca)
          const bb = groupColorBox(b, cb)
          if (bb.x0 < ba.x0) continue // apenas da esquerda para a direita
          const wA = ba.x1 - ba.x0 + 1
          const wB = bb.x1 - bb.x0 + 1
          if (Math.min(wA, wB) > typicalMerge * 0.75) continue // ambos já têm largura de candle completo
          const gap = bb.x0 - ba.x1 - 1
          if (gap > 3) continue
          const overlap = Math.min(ba.y1, bb.y1) - Math.max(ba.y0, bb.y0) + 1
          const minHeight = Math.min(ba.y1 - ba.y0 + 1, bb.y1 - bb.y0 + 1)
          if (minHeight <= 0 || overlap / minHeight < 0.6) continue
          const combinedWidth = Math.max(ba.x1, bb.x1) - Math.min(ba.x0, bb.x0) + 1
          if (combinedWidth > typicalMerge * 1.75) continue
          mergeGroupInto(a, b)
          bandGroups.splice(j, 1)
          const after = bandGroups.map((g) => g.boxX1 - g.boxX0 + 1)
          typicalMerge = after.length ? median(after) : typicalMerge
          changed = true
          break outerMerge
        }
      }
    }
  }

  // 7) Largura típica (robusta a ruídos) e filtro de slivers cortados à esquerda / fragmentos minúsculos.
  const widths = bandGroups.map((g) => g.boxX1 - g.boxX0 + 1)
  const typicalWidth = widths.length ? median(widths) : 1
  const fullRef = Math.max(2, typicalWidth * 0.75)
  const fullGroups = bandGroups.filter((g) => g.boxX1 - g.boxX0 + 1 >= fullRef)
  const firstFullX0 = fullGroups.length ? Math.min(...fullGroups.map((g) => g.boxX0)) : 0

  const kept = bandGroups.filter((g) => {
    const w = g.boxX1 - g.boxX0 + 1
    if (w >= fullRef) return true
    if (g.totalPixels < 5) return false
    // Slivers cortados na borda esquerda (ou fragmentos estreitos antes do primeiro candle real).
    if (g.boxX1 < firstFullX0 - 1) return false
    return true
  }).sort((a, b) => a.boxX0 - b.boxX0)

  // 7) Constrói candles: o corpo nasce da maior faixa contínua de linhas densas e da faixa de
  //    colunas com preenchimento vertical do corpo. Os pavios são extraídos APENAS nas colunas
  //    centrais finas (1–2px) alinhadas ao eixo X do corpo, com continuidade a partir do corpo:
  //    pixels de linhas diagonais/curvas que cruzam o candle lateralmente são ignorados.
  const rawCandles: Candle[] = []
  const candleMeta = new Map<Candle, CandleBuildMeta>()
  let wickPixelsRejected = 0
  for (let idx = 0; idx < kept.length; idx++) {
    const g = kept[idx]
    let color: Candle['color']
    let x0: number, x1: number, y0: number, y1: number
    const gPix = g.green.pixels
    const rPix = g.red.pixels
    if (gPix >= rPix * 1.08 && gPix > 0) {
      color = 'green'
      x0 = g.green.x0; x1 = g.green.x1; y0 = g.green.y0; y1 = g.green.y1
    } else if (rPix >= gPix * 1.08 && rPix > 0) {
      color = 'red'
      x0 = g.red.x0; x1 = g.red.x1; y0 = g.red.y0; y1 = g.red.y1
    } else {
      color = 'doji'
      x0 = g.boxX0; x1 = g.boxX1; y0 = g.boxY0; y1 = g.boxY1
    }
    const groupWidth = x1 - x0 + 1
    if (groupWidth < 2) continue

    const isDomPixel = (x: number, y: number): boolean => {
      if (x < 0 || x >= areaW || y < 0 || y >= areaH) return false
      const c = mask[y * areaW + x]
      if (!c) return false
      if (color === 'green') return c === 1
      if (color === 'red') return c === 2
      return true
    }

    const boxH = y1 - y0 + 1
    const rowHits = new Int32Array(boxH)
    for (let y = y0; y <= y1; y++) {
      let hits = 0
      for (let x = x0; x <= x1; x++) {
        if (isDomPixel(x, y)) hits++
      }
      rowHits[y - y0] = hits
    }
    let maxHits = 0
    for (let i = 0; i < boxH; i++) if (rowHits[i] > maxHits) maxHits = rowHits[i]
    if (maxHits === 0) continue

    // Corpo por linhas: agrupa linhas densas (>= 55% do pico) tolerando pequenas interrupções
    // de 1–3px causadas por linhas de indicadores/grade cruzando o corpo horizontalmente.
    // Escolhe o agrupamento com maior quantidade de linhas densas (empate: maior extensão).
    const bodyThreshold = Math.max(2, Math.ceil(maxHits * 0.55))
    const bodyGapTol = Math.max(2, Math.min(4, Math.round(boxH * 0.05)))
    let bodyMinY = -1
    let bodyMaxY = -1
    let bestDense = 0
    let bestSpan = 0
    let segStart = -1
    let segEnd = -1
    let segDense = 0
    let gap = 0
    const flushSegment = () => {
      if (segStart === -1) return
      const span = segEnd - segStart + 1
      if (segDense > bestDense || (segDense === bestDense && span > bestSpan)) {
        bestDense = segDense
        bestSpan = span
        bodyMinY = y0 + segStart
        bodyMaxY = y0 + segEnd
      }
      segStart = -1
      segEnd = -1
      segDense = 0
      gap = 0
    }
    for (let i = 0; i < boxH; i++) {
      if (rowHits[i] >= bodyThreshold) {
        if (segStart === -1) {
          segStart = i
          segDense = 0
        } else if (gap > bodyGapTol) {
          flushSegment()
          segStart = i
        }
        segEnd = i
        segDense++
        gap = 0
      } else if (segStart !== -1) {
        gap++
      }
    }
    flushSegment()
    if (bodyMinY === -1 || bodyMaxY === -1) {
      bodyMinY = y0
      bodyMaxY = y1
    }

    // Colunas do corpo: colunas com preenchimento vertical relevante dentro das linhas do corpo.
    const bodyH = bodyMaxY - bodyMinY + 1
    const colMin = Math.max(1, Math.ceil(bodyH * 0.6))
    let bodyX0 = x1
    let bodyX1 = x0
    for (let x = x0; x <= x1; x++) {
      let colHits = 0
      for (let y = bodyMinY; y <= bodyMaxY; y++) if (isDomPixel(x, y)) colHits++
      if (colHits >= colMin) {
        if (x < bodyX0) bodyX0 = x
        if (x > bodyX1) bodyX1 = x
      }
    }
    if (bodyX0 > bodyX1) { bodyX0 = x0; bodyX1 = x1 }
    const bodyWidth = bodyX1 - bodyX0 + 1
    if (bodyWidth < 2) continue

    // Eixo X central do corpo: janela de 3 colunas em torno do eixo aceita pavio de 1–2px.
    const axisX = (bodyX0 + bodyX1) / 2
    const centralCols: number[] = []
    for (let x = x0; x <= x1; x++) {
      if (Math.abs(x - axisX) <= 1.25) centralCols.push(x)
    }
    const rowWickWidth = (y: number): number => {
      let w = 0
      for (const x of centralCols) if (isDomPixel(x, y)) w++
      return w
    }

    let wickTopY = bodyMinY
    let wickBottomY = bodyMaxY
    if (centralCols.length > 0) {
      // Pavio superior: sobe a partir do topo do corpo; linhas vazias toleram até 2px de falha
      // (pavio pontilhado/antialias); linha espessa (>2px) no eixo é ruído e interrompe.
      let gap = 0
      for (let y = bodyMinY - 1; y >= y0; y--) {
        const w = rowWickWidth(y)
        if (w >= 1 && w <= 2) {
          wickTopY = y
          gap = 0
        } else if (w === 0) {
          gap++
          if (gap > 2) break
        } else {
          gap++
          if (gap > 1) break
        }
      }
      gap = 0
      for (let y = bodyMaxY + 1; y <= y1; y++) {
        const w = rowWickWidth(y)
        if (w >= 1 && w <= 2) {
          wickBottomY = y
          gap = 0
        } else if (w === 0) {
          gap++
          if (gap > 2) break
        } else {
          gap++
          if (gap > 1) break
        }
      }
    }

    // Pixels de interferência descartados (fora do corpo e fora dos pavios centrais válidos).
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        if (!isDomPixel(x, y)) continue
        if (y >= bodyMinY && y <= bodyMaxY && x >= bodyX0 && x <= bodyX1) continue
        if ((y >= wickTopY && y < bodyMinY) || (y > bodyMaxY && y <= wickBottomY)) {
          if (Math.abs(x - axisX) <= 1.25) continue
        }
        wickPixelsRejected++
      }
    }

    const yToPrice = (y: number) => 1 - y / Math.max(1, areaH - 1)
    const wickTop = yToPrice(wickTopY)
    const wickBottom = yToPrice(wickBottomY)
    const bodyTop = yToPrice(bodyMinY)
    const bodyBottom = yToPrice(bodyMaxY)

    let open: number
    let close: number
    if (color === 'green') {
      open = bodyBottom
      close = bodyTop
    } else if (color === 'red') {
      open = bodyTop
      close = bodyBottom
    } else {
      open = (bodyTop + bodyBottom) / 2
      close = open
    }

    const high = Math.max(wickTop, wickBottom, bodyTop, bodyBottom)
    const low = Math.min(wickTop, wickBottom, bodyTop, bodyBottom)
    let body = Math.abs(close - open)
    const range = Math.max(0.0001, high - low)
    let upperWick = high - Math.max(open, close)
    let lowerWick = Math.min(open, close) - low

    // Regra de segurança: corpo minúsculo em relação ao range é tratado como doji.
    if (body / range <= 0.07 && color !== 'doji') {
      color = 'doji'
      const mid = (open + close) / 2
      open = mid
      close = mid
      body = 0
      upperWick = high - mid
      lowerWick = mid - low
    }

    const narrow = bodyWidth < typicalWidth * 0.7
    const touchesRightEdge = bodyX1 >= areaW - 2

    const candle: Candle = {
      index: idx,
      x: (bodyX0 + bodyX1) / 2,
      open,
      high,
      low,
      close,
      bodyTop,
      bodyBottom,
      wickTop: high,
      wickBottom: low,
      color,
      range,
      body,
      upperWick,
      lowerWick,
      // Conservador: sinaliza apenas candle estreito/incompleto ou cortado na borda direita da ROI.
      possiblyForming: narrow || touchesRightEdge,
    }
    candleMeta.set(candle, { color, bodyX0, bodyX1 })
    rawCandles.push(candle)
  }

  rawCandles.sort((a, b) => a.x - b.x)
  const filtered = rawCandles.filter((c) => c.range > 0.0005)

  // 7.1) Refino do candle em formação (imediatamente à esquerda da linha temporal branca pontilhada).
  //      Candle vermelho em formação na IQ Option tem corpo salmão/translúcido (matiz alargado) e pavios
  //      tingidos pela linha laranja de preço; o blob verde de preço vivo fica sobre o corpo e não é pavio.
  const yPxToPrice = (y: number) => 1 - y / Math.max(1, areaH - 1)
  const refineFormingCandle = (c: Candle, meta: CandleBuildMeta | undefined) => {
    if (!meta || c.color === 'doji') return
    const bx0 = meta.bodyX0
    const bx1 = meta.bodyX1
    const bodyW = bx1 - bx0 + 1
    if (bodyW < 3) return
    const rawPixel = (x: number, y: number): [number, number, number] => {
      const gx = clamp(area.x + x, 0, width - 1)
      const gy = clamp(area.y + y, 0, height - 1)
      const off = (gy * width + gx) * 4
      return [fullData[off], fullData[off + 1], fullData[off + 2]]
    }
    const axisCols: number[] = []
    for (let x = Math.max(bx0, Math.ceil(c.x - 1.5)); x <= Math.min(bx1, Math.floor(c.x + 1.5)); x++) axisCols.push(x)
    if (axisCols.length === 0) return

    let bodyTopY = Math.round((1 - Math.max(c.open, c.close)) * (areaH - 1))
    let bodyBotY = Math.round((1 - Math.min(c.open, c.close)) * (areaH - 1))
    let wickTopY = Math.round((1 - c.wickTop) * (areaH - 1))
    let wickBotY = Math.round((1 - c.wickBottom) * (areaH - 1))

    if (c.color === 'red') {
      // (a) Corpo: estende pelas linhas com quantidade relevante de pixels vermelho-alaranjados quentes
      //     (a linha laranja de preço no centro não conta como corpo).
      let warmCountRow = 0
      const denseWarmRow = (y: number): boolean => {
        if (y < 0 || y >= areaH) return false
        let n = 0
        for (let x = bx0; x <= bx1; x++) {
          const [r, g, b] = rawPixel(x, y)
          if (isWarmRedBodyPixel(r, g, b)) n++
        }
        warmCountRow = n
        return n >= Math.max(3, Math.ceil(bodyW * 0.22))
      }
      const maxBodyExtend = Math.max(8, Math.round(areaH * 0.08))
      let miss = 0
      for (let y = bodyBotY + 1, steps = 0; y < areaH && steps < maxBodyExtend; y++, steps++) {
        if (denseWarmRow(y)) { bodyBotY = y; miss = 0 }
        else if (++miss > 1) break
      }
      miss = 0
      for (let y = bodyTopY - 1, steps = 0; y >= 0 && steps < maxBodyExtend; y--, steps++) {
        if (denseWarmRow(y)) { bodyTopY = y; miss = 0 }
        else if (++miss > 1) break
      }
      void warmCountRow

      // (b) Pavios no eixo do candle: aceita vermelho estrito ou tingido pela linha laranja;
      //     atravessa o blob verde de preço vivo no eixo sem tratá-lo como pavio.
      const axisWickCount = (y: number): number => {
        let n = 0
        for (const x of axisCols) {
          const [r, g, b] = rawPixel(x, y)
          if (isTintedRedWickPixel(r, g, b)) n++
        }
        return n
      }
      const axisHasBrightGreen = (y: number): boolean => axisCols.some((x) => {
        const [r, g, b] = rawPixel(x, y)
        return isBrightGreenPixel(r, g, b)
      })
      let idle = 0
      let missed = 0
      for (let y = bodyTopY - 1; y >= 0; y--) {
        const n = axisWickCount(y)
        if (n >= 1 && n <= 2) { wickTopY = Math.min(wickTopY, y); idle = 0; missed = 0 }
        else if (n > 2) break
        else if (axisHasBrightGreen(y)) { idle = 0; missed++; if (missed > 10) break }
        else { idle++; missed++; if (idle > 2 || missed > 10) break }
      }
      idle = 0
      missed = 0
      for (let y = bodyBotY + 1; y < areaH; y++) {
        const n = axisWickCount(y)
        if (n >= 1 && n <= 2) { wickBotY = Math.max(wickBotY, y); idle = 0; missed = 0 }
        else if (n > 2) break
        else if (axisHasBrightGreen(y)) { idle = 0; missed++; if (missed > 10) break }
        else { idle++; missed++; if (idle > 2 || missed > 10) break }
      }
    }

    const wickTop = yPxToPrice(wickTopY)
    const wickBottom = yPxToPrice(wickBotY)
    const bodyTop = yPxToPrice(bodyTopY)
    const bodyBottom = yPxToPrice(bodyBotY)
    let open: number
    let close: number
    if (c.color === 'green') { open = bodyBottom; close = bodyTop }
    else { open = bodyTop; close = bodyBottom }
    const high = Math.max(wickTop, wickBottom, bodyTop, bodyBottom)
    const low = Math.min(wickTop, wickBottom, bodyTop, bodyBottom)
    c.open = open
    c.close = close
    c.high = high
    c.low = low
    c.bodyTop = bodyTop
    c.bodyBottom = bodyBottom
    c.wickTop = high
    c.wickBottom = low
    c.range = Math.max(0.0001, high - low)
    c.body = Math.abs(close - open)
    c.upperWick = high - Math.max(open, close)
    c.lowerWick = Math.min(open, close) - low
  }

  // 8) Candle em formação: o candle atual fica sobre/junto à linha temporal branca pontilhada
  //    (a linha cruza o centro do candle em formação na IQ Option). Apenas UM candle — o atual —
  //    pode ser marcado como possiblyForming; candles antigos estreitos (ex.: corpo fino) não são
  //    "em formação".
  let formingCandleIndex: number | null = null
  {
    let currentIdx = -1
    if (dottedLineX !== null && filtered.length > 0) {
      let candidate = -1
      for (let i = filtered.length - 1; i >= 0; i--) {
        if (filtered[i].x <= dottedLineX + 2) { candidate = i; break }
      }
      if (candidate >= 0) {
        const c = filtered[candidate]
        // Só marca como em formação se o candle estiver próximo da linha (dentro de ~3 espaçamentos típicos).
        const spacings: number[] = []
        for (let i = Math.max(1, candidate - 5); i <= candidate; i++) spacings.push(filtered[i].x - filtered[i - 1].x)
        const typicalSpacing = spacings.length ? median(spacings) : typicalWidth * 1.4
        if (dottedLineX - c.x <= Math.max(typicalWidth * 2.2, typicalSpacing * 3)) {
          currentIdx = candidate
        }
      }
    }
    if (currentIdx === -1 && dottedLineX === null && filtered.length > 0) {
      // Sem linha pontilhada: heurística conservadora apenas para o último candle (estreito/borda).
      if (filtered[filtered.length - 1].possiblyForming) currentIdx = filtered.length - 1
    }
    for (let i = 0; i < filtered.length; i++) filtered[i].possiblyForming = i === currentIdx
    if (currentIdx >= 0) {
      formingCandleIndex = currentIdx
      const c = filtered[currentIdx]
      if (dottedLineX !== null) refineFormingCandle(c, candleMeta.get(c))
    }
  }
  // 8.1) Validação anti-não-gráfico: capturas de sites/UI (texto, anúncios, logotipos, anotações)
  //      também contêm pixels vermelhos/verdes, mas geram "candles" de UMA só cor, sem linha temporal
  //      pontilhada e empilhados em poucas faixas horizontais (linhas de texto), fora do layout IQ Option.
  let nonChartReason: string | null = null
  if (filtered.length >= 8 && areaInfo.source !== 'iq-option-layout' && dottedLineX === null) {
    const colorSet = new Set(filtered.map((c) => c.color))
    const binBand = Math.max(3, Math.round(areaH * 0.025))
    const binCounts = new Map<number, number>()
    for (const c of filtered) {
      const cenY = (((1 - c.bodyTop) + (1 - c.bodyBottom)) / 2) * (areaH - 1)
      const bin = Math.round(cenY / binBand)
      binCounts.set(bin, (binCounts.get(bin) ?? 0) + 1)
    }
    const top3 = [...binCounts.values()].sort((a, b) => b - a).slice(0, 3).reduce((s, v) => s + v, 0)
    const top3Coverage = top3 / filtered.length
    if (colorSet.size === 1 && filtered.length >= 10 && top3Coverage >= 0.7) {
      nonChartReason = 'A imagem não parece ser um gráfico de candles: os elementos coloridos detectados têm uma única cor e estão alinhados como texto/UI em poucas linhas horizontais.'
    }
  }
  filtered.forEach((c, i) => {
    c.index = i
  })
  const validCandles: Candle[] = nonChartReason ? [] : filtered
  const candlesBeforeTrim = validCandles.length

  // Mantém os candles mais recentes (estabilidade em gráficos muito longos).
  const maxCandles = 140
  let candles = validCandles.length > maxCandles ? validCandles.slice(-maxCandles) : validCandles
  candles = candles.map((c, i) => ({ ...c, index: i }))

  const coloredRatio = foundColoredPixelRatioFromMask(mask)

  // Quality assessment
  const qualityIssues: string[] = []
  const notes: string[] = []
  if (nonChartReason) {
    qualityIssues.push(nonChartReason)
  } else {
    if (candles.length < 10) qualityIssues.push('Poucos candles detectados (mínimo recomendado: 10).')
    if (candles.length < 20) qualityIssues.push('Quantidade limitada de candles pode reduzir a confiabilidade dos indicadores.')
    if (candles.length === 0) qualityIssues.push('Nenhum candle foi detectado na imagem.')
    if (coloredRatio < 0.002) qualityIssues.push('Poucos pixels de candle (verde/vermelho) detectados; a imagem pode não ser um gráfico de candles padrão.')
    if (coloredRatio > 0.35) qualityIssues.push('Muitos pixels coloridos detectados; pode haver ruído/elementos de UI afetando a extração.')
  }

  const last = candles[candles.length - 1]
  if (last?.possiblyForming) {
    notes.push(
      formingCandleIndex !== null && candles.length - 1 === formingCandleIndex
        ? 'Candle em formação identificado imediatamente à esquerda da linha temporal branca pontilhada (leitura provisória até o fechamento).'
        : 'O último candle parece estar incompleto/estreito (possivelmente em formação).',
    )
  }
  if (excludedSentimentBar) notes.push('Barra lateral de sentimento (ACIMA/ABAIXO %) excluída da leitura de candles.')
  if (overlayLinesFiltered > 0) notes.push(`${overlayLinesFiltered} fragmento(s) de linhas de indicadores sobrepostos filtrados da máscara de candles.`)
  if (wickPixelsRejected > 0) notes.push(`${wickPixelsRejected} pixel(s) laterais fora do eixo central do corpo foram descartados na leitura de pavios (linhas/ruído cruzando candles).`)
  if (dottedLineX !== null) notes.push('Linha temporal vertical branca pontilhada detectada para localizar o candle atual/em formação.')
  notes.push('OHLC extraído por análise visual geométrica (coordenadas normalizadas). Não é leitura de feed de preços da corretora.')
  notes.push('Quando a escala de preço/tempo da UI não é legível por OCR, a análise usa normalização visual e indicadores derivados da sequência extraída.')

  const timeframeInfo = detectTimeframeHint(width, height)
  const marketType = detectMarketTypeFromPixels(fullData, width, height, area)

  let qualityScore = 100
  if (nonChartReason) qualityScore = 0
  else if (candles.length === 0) qualityScore = 5
  else {
    if (candles.length < 10) qualityScore -= 45
    else if (candles.length < 20) qualityScore -= 25
    else if (candles.length < 40) qualityScore -= 10
    if (coloredRatio < 0.002) qualityScore -= 30
    if (coloredRatio > 0.35) qualityScore -= 20
  }
  qualityScore = clamp(Math.round(qualityScore), 0, 100)

  const prices = candles.flatMap((c) => [c.high, c.low])
  const priceMin = prices.length ? Math.min(...prices) : 0
  const priceMax = prices.length ? Math.max(...prices) : 1

  return {
    ok: candles.length >= 5 && !nonChartReason,
    imageWidth: width,
    imageHeight: height,
    chartArea: area,
    candles,
    priceMin,
    priceMax,
    scale: 'pixel-normalized',
    timeframe: timeframeInfo.timeframe,
    timeframeReason: timeframeInfo.reason,
    asset: null,
    marketType,
    qualityScore,
    qualityIssues,
    notes,
    visionMeta: {
      roiSource: areaInfo.source,
      dottedLineX,
      formingCandleIndex: formingCandleIndex !== null && !nonChartReason ? Math.max(0, formingCandleIndex - (candlesBeforeTrim - candles.length)) : (last?.possiblyForming && !nonChartReason ? candles.length - 1 : null),
      formingCandleDetected: formingCandleIndex !== null && !nonChartReason,
      excludedSentimentBar,
      overlayLinesFiltered,
      wickPixelsRejected,
      candlesBeforeTrim,
      rejectedReason: nonChartReason,
    },
  }
}

export async function extractChartFromImage(dataUrl: string): Promise<ChartExtraction> {
  const img = await loadImage(dataUrl)
  const maxDim = 1600
  const scale = Math.min(1, maxDim / Math.max(img.width, img.height))
  const width = Math.max(1, Math.round(img.width * scale))
  const height = Math.max(1, Math.round(img.height * scale))

  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  if (!ctx) {
    return {
      ok: false,
      imageWidth: width,
      imageHeight: height,
      chartArea: null,
      candles: [],
      priceMin: 0,
      priceMax: 1,
      scale: 'pixel-normalized',
      timeframe: 'UNKNOWN',
      timeframeReason: 'Canvas 2D indisponível para análise visual.',
      asset: null,
      marketType: 'unknown',
      qualityScore: 0,
      qualityIssues: ['Canvas 2D indisponível.'],
      notes: [],
    }
  }

  ctx.drawImage(img, 0, 0, width, height)
  const full = ctx.getImageData(0, 0, width, height)
  return extractChartFromImageData(width, height, full.data)
}

function foundColoredPixelRatioFromMask(mask: Uint8Array): number {
  let colored = 0
  for (let i = 0; i < mask.length; i += 4) {
    if (mask[i]) colored++
  }
  return mask.length === 0 ? 0 : colored / (mask.length / 4)
}

export function summarizeExtraction(extraction: ChartExtraction): string[] {
  const lines: string[] = []
  lines.push(`Candles detectados: ${extraction.candles.length}`)
  lines.push(`Área do gráfico: ${extraction.chartArea ? `${extraction.chartArea.width}x${extraction.chartArea.height}px` : 'não identificada'}`)
  lines.push(`Escala: ${extraction.scale === 'pixel-normalized' ? 'normalizada por pixels (estimativa visual)' : 'estimada por eixo'}`)
  lines.push(`Qualidade da imagem: ${extraction.qualityScore}%`)
  if (extraction.timeframe !== 'UNKNOWN') lines.push(`Timeframe: ${extraction.timeframe}`)
  lines.push(...extraction.notes)
  lines.push(...extraction.qualityIssues)
  return lines
}

export function buildVisualSpecialist(extraction: ChartExtraction, recognition?: VisualIndicatorRecognition | null) {
  const candles = extraction.candles
  const last = candles[candles.length - 1]
  const green = candles.filter((c) => c.color === 'green').length
  const red = candles.filter((c) => c.color === 'red').length
  const doji = candles.filter((c) => c.color === 'doji').length

  // Simple visual bias: last 5 candles + overall
  const recent = candles.slice(-5)
  const recentGreen = recent.filter((c) => c.color === 'green').length
  const recentRed = recent.filter((c) => c.color === 'red').length

  let direction: 'CALL' | 'PUT' | 'WAIT' = 'WAIT'
  if (recentGreen >= 4 && recentRed <= 1) direction = 'CALL'
  else if (recentRed >= 4 && recentGreen <= 1) direction = 'PUT'
  else if (last?.color === 'green' && recentGreen > recentRed + 1) direction = 'CALL'
  else if (last?.color === 'red' && recentRed > recentGreen + 1) direction = 'PUT'

  const evidences = [
    { label: 'Candles detectados', value: String(candles.length) },
    { label: 'Verdes / Vermelhos / Doji', value: `${green} / ${red} / ${doji}` },
    { label: 'Últimos 5 candles', value: `${recentGreen} verdes, ${recentRed} vermelhos` },
    { label: 'Escala', value: extraction.scale === 'pixel-normalized' ? 'Normalizada por pixels (estimativa visual)' : 'Estimada por eixo' },
    { label: 'Área do gráfico', value: extraction.chartArea ? `${extraction.chartArea.width}x${extraction.chartArea.height}px` : 'Não identificada' },
  ]

  if (last) {
    evidences.push({ label: 'Último candle', value: `${last.color.toUpperCase()} (O:${last.open.toFixed(4)} H:${last.high.toFixed(4)} L:${last.low.toFixed(4)} C:${last.close.toFixed(4)})` })
    evidences.push({ label: 'Último candle em formação', value: last.possiblyForming ? 'Possível' : 'Não aparente' })
  }

  const missing: string[] = []
  if (candles.length < 10) missing.push('Poucos candles detectados para leitura visual confiável.')
  if (extraction.scale === 'pixel-normalized') missing.push('Escala de preço real não confirmada por OCR/eixo (usando normalização visual).')
  if (extraction.timeframe === 'UNKNOWN') missing.push('Timeframe não identificado automaticamente na imagem.')
  if (extraction.marketType === 'unknown') missing.push('Tipo de mercado (OTC/standard) não identificado automaticamente.')

  if (recognition) {
    const identified = recognition.indicators.filter((i) => i.status === 'IDENTIFICADO')
    const partial = recognition.indicators.filter((i) => i.status === 'PARCIAL')
    evidences.push({ label: 'Reconhecimento de indicadores (cores)', value: `${identified.length} identificado(s), ${partial.length} parcial(is)` })
    evidences.push({ label: 'Plataforma (paleta)', value: `${recognition.platformUsed}${recognition.platformAutoDetected ? ' (auto)' : ' (manual)'}` })
    if (recognition.platformDetected && recognition.platformDetected !== 'unknown') {
      evidences.push({ label: 'Plataforma detectada', value: recognition.platformDetected })
    }
    evidences.push({ label: 'Legenda detectada', value: recognition.legend.detected ? `Sim (${recognition.legend.entries.length} entrada(s))` : 'Não' })
    if (recognition.panels.length > 0) {
      evidences.push({ label: 'Painéis detectados', value: recognition.panels.map(p => p.kind).join(', ') })
    }

    for (const ind of recognition.indicators) {
      const conf = ind.confidenceReasons?.length
        ? ` | motivos: ${ind.confidenceReasons.filter(r => r.impact !== 0).slice(0, 3).map(r => `${r.factor}:${r.impact > 0 ? '+' : ''}${r.impact}`).join(', ')}`
        : ''
      const legend = ind.legendMatch?.matched ? ` | legenda:${ind.legendMatch.text ?? 'ok'}` : ''
      const amb = ind.ambiguous ? ' | ambíguo/candidato' : ''
      evidences.push({ label: `${ind.name}`, value: `${ind.status}${ind.detectedColor ? ` (${ind.detectedColor})` : ''}${legend}${amb}${conf}` })
    }

    if (recognition.warnings.length > 0) {
      missing.push(...recognition.warnings.slice(0, 4))
    }
  }

  return {
    id: 'visual' as const,
    name: 'IA 01 - Visão do Gráfico',
    role: 'Extração visual de candles, OHLC aproximado e reconhecimento de indicadores por cor/posição/geometria/legenda',
    status: extraction.ok ? ('ok' as const) : ('blocked' as const),
    direction,
    technicalConfidence: clamp(Math.round((extraction.qualityScore * 0.55) + ((recognition?.overallQuality ?? 0) * 0.2)), 0, 85),
    dataQuality: clamp(Math.round((extraction.qualityScore * 0.75) + ((recognition?.overallQuality ?? 0) * 0.25)), 0, 100),
    evidences,
    missing,
    justification: [
      `Extração visual concluiu com ${candles.length} candles detectados.`,
      recognition ? `Reconhecimento de indicadores por cor: ${recognition.indicators.filter((i) => i.status === 'IDENTIFICADO').length} identificado(s), ${recognition.indicators.filter((i) => i.status === 'PARCIAL').length} parcial(is).` : '',
      recognition ? `Plataforma: ${recognition.platformUsed}${recognition.platformAutoDetected ? ' (auto)' : ' (manual)'}; legenda: ${recognition.legend.detected ? 'detectada' : 'não detectada'}.` : '',
      extraction.notes[0] ?? '',
      extraction.qualityIssues[0] ?? '',
      'A direção visual isolada não é confirmação de entrada; serve como base para os demais especialistas.',
    ].filter(Boolean).join(' '),
    meta: {
      imageWidth: extraction.imageWidth,
      imageHeight: extraction.imageHeight,
      candlesDetected: candles.length,
      qualityScore: extraction.qualityScore,
      colorRecognition: recognition ?? null,
    },
  }
}
