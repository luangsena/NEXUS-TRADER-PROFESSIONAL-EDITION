import type {
  Candle,
  ChartExtraction,
  ChartPlatform,
  ChartPlatformSelection,
  ColorRecognitionOptions,
  DetectedPanel,
  IndicatorConfidenceReason,
  IndicatorRecognitionStatus,
  LegendEntry,
  LegendMap,
  RecognizedIndicatorLine,
  RecognitionMode,
  VisualIndicatorRecognition,
} from './types'
import { clamp } from './utils'

/**
 * NEXUS COLOR RECOGNITION ENGINE (v2 - Part 2 plan)
 *
 * Real pixel-based indicator recognition (Canvas + RGB/HSV heuristics).
 * - Uses color + position + continuity + geometry (+ legend when available).
 * - Marks indicators as IDENTIFICADO / PARCIAL / NAO_IDENTIFICADO.
 * - Does NOT fabricate numeric indicator values from pixels.
 * - Supports platform palettes (auto + manual), panel separation, legend mapping,
 *   calibrated confidence reasons, and visual-only mode flag.
 */

interface RGB { r: number; g: number; b: number }
interface HSV { h: number; s: number; v: number }
interface Pt { x: number; y: number }

interface LineSample {
  points: Pt[]
  minX: number
  maxX: number
  meanY: number
  lastY: number | null
  slope: number | null
  continuity: number
  colorSample: RGB | null
  verticalSpread: number
}

interface Area { x: number; y: number; width: number; height: number }

type ColorMatcher = (rgb: RGB) => boolean

interface PaletteColorSpec {
  key: string
  target: RGB
  hex: string
  matcher: (rgb: RGB, platform: ChartPlatform) => boolean
}

interface PlatformPalette {
  platform: ChartPlatform
  label: string
  theme: 'dark' | 'light'
  // base colors (can be overridden per matcher)
  ema20: RGB
  ema50: RGB
  ema100: RGB
  ema200: RGB
  bb: RGB
  bbMiddle: RGB
  rsi: RGB
  rsiOb: RGB
  rsiOs: RGB
  macdLine: RGB
  macdSignal: RGB
  macdHistUp: RGB
  macdHistDown: RGB
  stochK: RGB
  stochD: RGB
  vwap: RGB
  volumeUp: RGB
  volumeDown: RGB
}

const PALETTES: Record<ChartPlatform, PlatformPalette> = {
  iq_option: {
    platform: 'iq_option',
    label: 'IQ Option',
    theme: 'dark',
    ema20: { r: 255, g: 215, b: 0 },
    ema50: { r: 0, g: 191, b: 255 },
    ema100: { r: 255, g: 140, b: 0 },
    ema200: { r: 255, g: 255, b: 255 },
    bb: { r: 0, g: 229, b: 255 },
    bbMiddle: { r: 160, g: 160, b: 160 },
    rsi: { r: 192, g: 132, b: 252 },
    rsiOb: { r: 255, g: 82, b: 82 },
    rsiOs: { r: 0, g: 200, b: 83 },
    macdLine: { r: 0, g: 188, b: 212 },
    macdSignal: { r: 255, g: 152, b: 0 },
    macdHistUp: { r: 38, g: 166, b: 154 },
    macdHistDown: { r: 239, g: 83, b: 80 },
    stochK: { r: 33, g: 150, b: 243 },
    stochD: { r: 255, g: 152, b: 0 },
    vwap: { r: 156, g: 39, b: 176 },
    volumeUp: { r: 38, g: 166, b: 154 },
    volumeDown: { r: 239, g: 83, b: 80 },
  },
  tradingview_dark: {
    platform: 'tradingview_dark',
    label: 'TradingView (Dark)',
    theme: 'dark',
    ema20: { r: 255, g: 235, b: 59 },
    ema50: { r: 33, g: 150, b: 243 },
    ema100: { r: 255, g: 152, b: 0 },
    ema200: { r: 242, g: 54, b: 69 },
    bb: { r: 33, g: 150, b: 243 },
    bbMiddle: { r: 156, g: 39, b: 176 },
    rsi: { r: 126, g: 87, b: 194 },
    rsiOb: { r: 242, g: 54, b: 69 },
    rsiOs: { r: 8, g: 153, b: 129 },
    macdLine: { r: 41, g: 98, b: 255 },
    macdSignal: { r: 255, g: 109, b: 0 },
    macdHistUp: { r: 38, g: 166, b: 154 },
    macdHistDown: { r: 239, g: 83, b: 80 },
    stochK: { r: 41, g: 98, b: 255 },
    stochD: { r: 255, g: 109, b: 0 },
    vwap: { r: 255, g: 152, b: 0 },
    volumeUp: { r: 38, g: 166, b: 154 },
    volumeDown: { r: 239, g: 83, b: 80 },
  },
  tradingview_light: {
    platform: 'tradingview_light',
    label: 'TradingView (Light)',
    theme: 'light',
    ema20: { r: 245, g: 166, b: 35 },
    ema50: { r: 33, g: 150, b: 243 },
    ema100: { r: 255, g: 109, b: 0 },
    ema200: { r: 216, g: 27, b: 96 },
    bb: { r: 33, g: 150, b: 243 },
    bbMiddle: { r: 156, g: 39, b: 176 },
    rsi: { r: 126, g: 87, b: 194 },
    rsiOb: { r: 242, g: 54, b: 69 },
    rsiOs: { r: 8, g: 153, b: 129 },
    macdLine: { r: 41, g: 98, b: 255 },
    macdSignal: { r: 255, g: 109, b: 0 },
    macdHistUp: { r: 38, g: 166, b: 154 },
    macdHistDown: { r: 239, g: 83, b: 80 },
    stochK: { r: 41, g: 98, b: 255 },
    stochD: { r: 255, g: 109, b: 0 },
    vwap: { r: 255, g: 152, b: 0 },
    volumeUp: { r: 38, g: 166, b: 154 },
    volumeDown: { r: 239, g: 83, b: 80 },
  },
  mt4_mt5: {
    platform: 'mt4_mt5',
    label: 'MT4/MT5',
    theme: 'dark',
    ema20: { r: 255, g: 255, b: 0 },
    ema50: { r: 0, g: 255, b: 255 },
    ema100: { r: 255, g: 165, b: 0 },
    ema200: { r: 255, g: 255, b: 255 },
    bb: { r: 0, g: 255, b: 255 },
    bbMiddle: { r: 192, g: 192, b: 192 },
    rsi: { r: 255, g: 0, b: 255 },
    rsiOb: { r: 255, g: 0, b: 0 },
    rsiOs: { r: 0, g: 255, b: 0 },
    macdLine: { r: 192, g: 192, b: 192 },
    macdSignal: { r: 255, g: 0, b: 0 },
    macdHistUp: { r: 0, g: 128, b: 0 },
    macdHistDown: { r: 255, g: 0, b: 0 },
    stochK: { r: 0, g: 255, b: 0 },
    stochD: { r: 255, g: 0, b: 0 },
    vwap: { r: 255, g: 255, b: 0 },
    volumeUp: { r: 0, g: 255, b: 0 },
    volumeDown: { r: 255, g: 0, b: 0 },
  },
  binance: {
    platform: 'binance',
    label: 'Binance',
    theme: 'dark',
    ema20: { r: 240, g: 185, b: 11 },
    ema50: { r: 41, g: 98, b: 255 },
    ema100: { r: 255, g: 152, b: 0 },
    ema200: { r: 255, g: 255, b: 255 },
    bb: { r: 130, g: 87, b: 229 },
    bbMiddle: { r: 183, g: 189, b: 198 },
    rsi: { r: 240, g: 185, b: 11 },
    rsiOb: { r: 246, g: 70, b: 93 },
    rsiOs: { r: 14, g: 203, b: 129 },
    macdLine: { r: 41, g: 98, b: 255 },
    macdSignal: { r: 240, g: 185, b: 11 },
    macdHistUp: { r: 14, g: 203, b: 129 },
    macdHistDown: { r: 246, g: 70, b: 93 },
    stochK: { r: 41, g: 98, b: 255 },
    stochD: { r: 240, g: 185, b: 11 },
    vwap: { r: 130, g: 87, b: 229 },
    volumeUp: { r: 14, g: 203, b: 129 },
    volumeDown: { r: 246, g: 70, b: 93 },
  },
  generic: {
    platform: 'generic',
    label: 'GenÃ©rico',
    theme: 'dark',
    ema20: { r: 255, g: 215, b: 0 },
    ema50: { r: 0, g: 191, b: 255 },
    ema100: { r: 255, g: 140, b: 0 },
    ema200: { r: 240, g: 240, b: 240 },
    bb: { r: 0, g: 229, b: 255 },
    bbMiddle: { r: 160, g: 160, b: 160 },
    rsi: { r: 192, g: 132, b: 252 },
    rsiOb: { r: 255, g: 82, b: 82 },
    rsiOs: { r: 0, g: 200, b: 83 },
    macdLine: { r: 0, g: 188, b: 212 },
    macdSignal: { r: 255, g: 152, b: 0 },
    macdHistUp: { r: 38, g: 166, b: 154 },
    macdHistDown: { r: 239, g: 83, b: 80 },
    stochK: { r: 66, g: 165, b: 245 },
    stochD: { r: 255, g: 167, b: 38 },
    vwap: { r: 156, g: 39, b: 176 },
    volumeUp: { r: 38, g: 166, b: 154 },
    volumeDown: { r: 239, g: 83, b: 80 },
  },
}

// ---------- color utils ----------

function rgbToHsv(r: number, g: number, b: number): HSV {
  const rn = r / 255
  const gn = g / 255
  const bn = b / 255
  const max = Math.max(rn, gn, bn)
  const min = Math.min(rn, gn, bn)
  const d = max - min
  let h = 0
  if (d !== 0) {
    switch (max) {
      case rn: h = ((gn - bn) / d) % 6; break
      case gn: h = (bn - rn) / d + 2; break
      default: h = (rn - gn) / d + 4; break
    }
    h *= 60
    if (h < 0) h += 360
  }
  const s = max === 0 ? 0 : d / max
  return { h, s, v: max }
}

function colorDistance(a: RGB, b: RGB): number {
  return Math.sqrt((a.r - b.r) ** 2 + (a.g - b.g) ** 2 + (a.b - b.b) ** 2)
}

function matchesTarget(rgb: RGB, target: RGB, opts?: { maxDist?: number; hueTol?: number; minS?: number; minV?: number; maxV?: number; sRange?: [number, number] }): boolean {
  const maxDist = opts?.maxDist ?? 90
  const dist = colorDistance(rgb, target)
  if (dist <= maxDist) return true

  const hsv = rgbToHsv(rgb.r, rgb.g, rgb.b)
  const th = rgbToHsv(target.r, target.g, target.b)
  const minS = opts?.minS ?? 0.25
  const minV = opts?.minV ?? 0.2
  const maxV = opts?.maxV ?? 1
  if (hsv.s < minS || hsv.v < minV || hsv.v > maxV) return false

  if (th.s < 0.1) {
    return hsv.s <= (opts?.sRange?.[1] ?? 0.2) && hsv.v >= (opts?.minV ?? 0.55)
  }

  const hueTol = opts?.hueTol ?? 18
  const hueDiff = Math.min(Math.abs(hsv.h - th.h), 360 - Math.abs(hsv.h - th.h))
  if (hueDiff > hueTol) return false
  if (opts?.sRange && (hsv.s < opts.sRange[0] || hsv.s > opts.sRange[1])) return false
  return dist <= maxDist * 1.8
}

function hueOf(rgb: RGB): number { return rgbToHsv(rgb.r, rgb.g, rgb.b).h }
function satOf(rgb: RGB): number { return rgbToHsv(rgb.r, rgb.g, rgb.b).s }
function valOf(rgb: RGB): number { return rgbToHsv(rgb.r, rgb.g, rgb.b).v }

function isWhiteish(rgb: RGB): boolean {
  const hsv = rgbToHsv(rgb.r, rgb.g, rgb.b)
  return hsv.s <= 0.12 && hsv.v >= 0.78 && rgb.r >= 180 && rgb.g >= 180 && rgb.b >= 180
}

function isGrayish(rgb: RGB): boolean {
  const hsv = rgbToHsv(rgb.r, rgb.g, rgb.b)
  return hsv.s <= 0.15 && hsv.v >= 0.35 && hsv.v <= 0.85 && Math.abs(rgb.r - rgb.g) < 18 && Math.abs(rgb.g - rgb.b) < 18
}

function colorNearHue(rgb: RGB, targetHue: number, tol: number, minS = 0.25, minV = 0.25): boolean {
  const hsv = rgbToHsv(rgb.r, rgb.g, rgb.b)
  if (hsv.s < minS || hsv.v < minV) return false
  const diff = Math.min(Math.abs(hsv.h - targetHue), 360 - Math.abs(hsv.h - targetHue))
  return diff <= tol
}

function platformTol(platform: ChartPlatform): number {
  if (platform === 'mt4_mt5') return 28
  if (platform === 'tradingview_light') return 22
  return 20
}

function makeColorMatcher(target: RGB, platform: ChartPlatform, kind: string): ColorMatcher {
  const tol = platformTol(platform)
  const th = hueOf(target)
  const ts = satOf(target)
  if (kind === 'white') {
    return (rgb: RGB) => {
      const hsv = rgbToHsv(rgb.r, rgb.g, rgb.b)
      const white = hsv.s <= 0.14 && hsv.v >= 0.72 && rgb.r >= 170 && rgb.g >= 170 && rgb.b >= 170
      if (white) return true
      // TradingView dark EMA200 is red-ish in our palette; handle by hue
      if (th > 340 || th < 20) return matchesTarget(rgb, target, { maxDist: 110, hueTol: 18, minS: 0.25, minV: 0.35 })
      return matchesTarget(rgb, target, { maxDist: 110, hueTol: tol, minS: 0.2, minV: 0.3 })
    }
  }
  if (kind === 'gray') {
    return (rgb: RGB) => isGrayish(rgb) || (satOf(target) < 0.12 && matchesTarget(rgb, target, { maxDist: 90, hueTol: tol, minS: 0, minV: 0.35, sRange: [0, 0.25] }))
  }
  return (rgb: RGB) => {
    if (ts < 0.12) return isGrayish(rgb)
    return matchesTarget(rgb, target, { maxDist: 115, hueTol: tol, minS: 0.22, minV: 0.22 }) || colorNearHue(rgb, th, tol, 0.22, 0.22)
  }
}

function buildMatchers(palette: PlatformPalette): Record<string, ColorMatcher> {
  const p = palette.platform
  // Alvos cromáticos da paleta. Um pixel cromático pertence ao(s) alvo(s) mais próximo(s) em RGB:
  // impede que o laranja da EMA100 seja aceito como EMA20 amarela e que o ciano da Bollinger
  // seja aceito como EMA50 (e vice-versa). Cores idênticas na mesma paleta (ex.: MT4) seguem empatadas.
  const chromaticTargets: Array<{ key: string; target: RGB }> = (
    [
      { key: 'ema20', target: palette.ema20 },
      { key: 'ema50', target: palette.ema50 },
      { key: 'ema100', target: palette.ema100 },
      { key: 'ema200', target: palette.ema200 },
      { key: 'bb', target: palette.bb },
      { key: 'rsi', target: palette.rsi },
      { key: 'rsiOb', target: palette.rsiOb },
      { key: 'rsiOs', target: palette.rsiOs },
      { key: 'macdLine', target: palette.macdLine },
      { key: 'macdSignal', target: palette.macdSignal },
      { key: 'stochK', target: palette.stochK },
      { key: 'stochD', target: palette.stochD },
      { key: 'vwap', target: palette.vwap },
    ] as Array<{ key: string; target: RGB }>
  ).filter((t) => satOf(t.target) >= 0.12)
  const ownsColor = (rgb: RGB, key: string): boolean => {
    const entry = chromaticTargets.find((t) => t.key === key)
    if (!entry) return true
    const dSelf = colorDistance(rgb, entry.target)
    let minDist = dSelf
    for (const t of chromaticTargets) {
      if (t.key === key) continue
      const d = colorDistance(rgb, t.target)
      if (d < minDist) minDist = d
    }
    return dSelf <= minDist + 4
  }
  const own = (key: string, matcher: ColorMatcher): ColorMatcher => (rgb) => ownsColor(rgb, key) && matcher(rgb)
  return {
    ema20: own('ema20', (rgb) => makeColorMatcher(palette.ema20, p, 'ema')(rgb) && isHueBand(rgb, palette.ema20, 28)),
    ema50: own('ema50', (rgb) => makeColorMatcher(palette.ema50, p, 'ema')(rgb) && isHueBand(rgb, palette.ema50, 30)),
    ema100: own('ema100', (rgb) => makeColorMatcher(palette.ema100, p, 'ema')(rgb) && isHueBand(rgb, palette.ema100, 28)),
    ema200: (rgb) => {
      // Special: white/gray EMA200 vs grid - require "whitish" but keep platform target too
      const targetIsWhite = satOf(palette.ema200) < 0.12
      if (targetIsWhite) return isWhiteish(rgb)
      return ownsColor(rgb, 'ema200') && makeColorMatcher(palette.ema200, p, 'white')(rgb)
    },
    bb: own('bb', (rgb) => makeColorMatcher(palette.bb, p, 'bb')(rgb) && isHueBand(rgb, palette.bb, 30)),
    bbMiddle: (rgb) => isGrayish(rgb) || makeColorMatcher(palette.bbMiddle, p, 'gray')(rgb),
    rsi: own('rsi', (rgb) => makeColorMatcher(palette.rsi, p, 'rsi')(rgb) && isHueBand(rgb, palette.rsi, 35)),
    rsiOb: own('rsiOb', (rgb) => makeColorMatcher(palette.rsiOb, p, 'rsiob')(rgb) && isHueBand(rgb, palette.rsiOb, 28)),
    rsiOs: own('rsiOs', (rgb) => makeColorMatcher(palette.rsiOs, p, 'rsios')(rgb) && isHueBand(rgb, palette.rsiOs, 32)),
    macdLine: own('macdLine', (rgb) => makeColorMatcher(palette.macdLine, p, 'macd')(rgb) && isHueBand(rgb, palette.macdLine, 30)),
    macdSignal: own('macdSignal', (rgb) => makeColorMatcher(palette.macdSignal, p, 'macd')(rgb) && isHueBand(rgb, palette.macdSignal, 30)),
    macdHistUp: (rgb) => makeColorMatcher(palette.macdHistUp, p, 'macd')(rgb) && isHueBand(rgb, palette.macdHistUp, 35),
    macdHistDown: (rgb) => makeColorMatcher(palette.macdHistDown, p, 'macd')(rgb) && isHueBand(rgb, palette.macdHistDown, 35),
    stochK: own('stochK', (rgb) => makeColorMatcher(palette.stochK, p, 'stoch')(rgb) && isHueBand(rgb, palette.stochK, 30)),
    stochD: own('stochD', (rgb) => makeColorMatcher(palette.stochD, p, 'stoch')(rgb) && isHueBand(rgb, palette.stochD, 30)),
    vwap: own('vwap', (rgb) => makeColorMatcher(palette.vwap, p, 'vwap')(rgb) && isHueBand(rgb, palette.vwap, 35)),
    volumeUp: (rgb) => makeColorMatcher(palette.volumeUp, p, 'vol')(rgb) && isHueBand(rgb, palette.volumeUp, 35),
    volumeDown: (rgb) => makeColorMatcher(palette.volumeDown, p, 'vol')(rgb) && isHueBand(rgb, palette.volumeDown, 35),
  }
}

function isHueBand(rgb: RGB, target: RGB, tol: number): boolean {
  const th = hueOf(target)
  const ts = satOf(target)
  if (ts < 0.12) return true // gray/white target, hue not meaningful
  const hsv = rgbToHsv(rgb.r, rgb.g, rgb.b)
  if (hsv.s < 0.2 || hsv.v < 0.2) return false
  const diff = Math.min(Math.abs(hsv.h - th), 360 - Math.abs(hsv.h - th))
  // Special case: red wraps around 0
  if (th < 15 || th > 345) return hsv.h <= tol || hsv.h >= 360 - tol
  return diff <= tol
}


// ---------- generic helpers ----------

function loadImage(dataUrl: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.onload = () => resolve(img)
    img.onerror = () => reject(new Error('Falha ao carregar imagem para reconhecimento de cores.'))
    img.src = dataUrl
  })
}

function averageColor(colors: RGB[]): RGB | null {
  if (colors.length === 0) return null
  const sum = colors.reduce((acc, c) => ({ r: acc.r + c.r, g: acc.g + c.g, b: acc.b + c.b }), { r: 0, g: 0, b: 0 })
  return { r: Math.round(sum.r / colors.length), g: Math.round(sum.g / colors.length), b: Math.round(sum.b / colors.length) }
}

function rgbToHex(c: RGB | null): string | null {
  if (!c) return null
  const h = (n: number) => n.toString(16).padStart(2, '0').toUpperCase()
  return `#${h(clamp(c.r, 0, 255))}${h(clamp(c.g, 0, 255))}${h(clamp(c.b, 0, 255))}`
}

function median(values: number[]): number {
  if (values.length === 0) return 0
  const sorted = [...values].sort((a, b) => a - b)
  const m = Math.floor(sorted.length / 2)
  return sorted.length % 2 === 0 ? (sorted[m - 1] + sorted[m]) / 2 : sorted[m]
}

function linearSlope(points: Pt[]): number | null {
  if (points.length < 5) return null
  const n = points.length
  let sumX = 0, sumY = 0, sumXY = 0, sumXX = 0
  for (const p of points) { sumX += p.x; sumY += p.y; sumXY += p.x * p.y; sumXX += p.x * p.x }
  const den = n * sumXX - sumX * sumX
  if (den === 0) return 0
  return (n * sumXY - sumX * sumY) / den
}

function sampleLineFromMask(
  mask: Uint8Array,
  width: number,
  height: number,
  area: Area,
  opts?: { xStep?: number; minPixelsPerColumn?: number; maxJump?: number; band?: { yMin: number; yMax: number } }
): LineSample {
  const xStep = opts?.xStep ?? 2
  const minPixelsPerColumn = opts?.minPixelsPerColumn ?? 1
  const maxJump = opts?.maxJump ?? Math.max(12, Math.round(area.height * 0.08))
  const yMinBand = opts?.band?.yMin ?? 0
  const yMaxBand = opts?.band?.yMax ?? (height - 1)
  const points: Pt[] = []
  let prevY: number | null = null
  const spreads: number[] = []

  for (let x = area.x; x < area.x + area.width; x += xStep) {
    const ys: number[] = []
    for (let y = Math.max(area.y, yMinBand); y < Math.min(area.y + area.height, yMaxBand + 1); y++) {
      const idx = y * width + x
      if (mask[idx]) ys.push(y)
    }
    if (ys.length < minPixelsPerColumn) continue
    const y = median(ys)
    spreads.push(ys[ys.length - 1] - ys[0])
    if (prevY !== null && Math.abs(y - prevY) > maxJump) {
      const closest = ys.reduce((best, cur) => Math.abs(cur - prevY!) < Math.abs(best - prevY!) ? cur : best, ys[0])
      if (Math.abs(closest - prevY) <= maxJump) {
        points.push({ x, y: closest })
        prevY = closest
      }
      continue
    }
    points.push({ x, y })
    prevY = y
  }

  const scannedCols = Math.max(1, Math.floor(area.width / xStep))
  const continuity = clamp((points.length / scannedCols) * 100, 0, 100)
  const meanY = points.length ? points.reduce((a, p) => a + p.y, 0) / points.length : 0
  const lastY = points.length ? points[points.length - 1].y : null
  const slope = linearSlope(points)
  const verticalSpread = spreads.length ? median(spreads) : 0
  return { points, minX: points[0]?.x ?? 0, maxX: points[points.length - 1]?.x ?? 0, meanY, lastY, slope, continuity, colorSample: null, verticalSpread }
}

function sampleLineFromMaskWithColor(
  imgData: Uint8ClampedArray,
  mask: Uint8Array,
  width: number,
  height: number,
  area: Area,
  opts?: { xStep?: number; minPixelsPerColumn?: number; maxJump?: number; band?: { yMin: number; yMax: number } }
): LineSample {
  const base = sampleLineFromMask(mask, width, height, area, opts)
  const colors: RGB[] = []
  for (let i = 0; i < base.points.length; i += Math.max(1, Math.floor(base.points.length / 30))) {
    const p = base.points[i]
    const off = (Math.round(p.y) * width + Math.round(p.x)) * 4
    colors.push({ r: imgData[off], g: imgData[off + 1], b: imgData[off + 2] })
  }
  base.colorSample = averageColor(colors)
  return base
}

function splitMaskByHorizontalBands(
  mask: Uint8Array,
  width: number,
  height: number,
  area: Area,
  maxBands = 4
): { yMin: number; yMax: number; pixelCount: number }[] {
  const hist = new Array(area.height).fill(0)
  for (let y = area.y; y < area.y + area.height; y++) {
    let row = 0
    for (let x = area.x; x < area.x + area.width; x++) {
      if (mask[y * width + x]) row++
    }
    hist[y - area.y] = row
  }
  const smooth: number[] = hist.map((_, i) => {
    let s = 0, n = 0
    for (let k = i - 2; k <= i + 2; k++) { if (k >= 0 && k < hist.length) { s += hist[k]; n++ } }
    return n ? s / n : 0
  })
  const maxVal = Math.max(1, ...smooth)
  const threshold = Math.max(3, maxVal * 0.2)

  const bands: { yMin: number; yMax: number; pixelCount: number }[] = []
  let inBand = false
  let start = 0
  let sum = 0
  for (let i = 0; i < smooth.length; i++) {
    const on = smooth[i] >= threshold
    if (on && !inBand) { inBand = true; start = i; sum = smooth[i] }
    else if (on && inBand) { sum += smooth[i] }
    else if (!on && inBand) {
      inBand = false
      const end = i - 1
      if (end - start >= 2) bands.push({ yMin: area.y + start, yMax: area.y + end, pixelCount: sum })
      sum = 0
    }
  }
  if (inBand) {
    const end = smooth.length - 1
    if (end - start >= 2) bands.push({ yMin: area.y + start, yMax: area.y + end, pixelCount: sum })
  }
  const merged: typeof bands = []
  for (const b of bands) {
    const last = merged[merged.length - 1]
    if (last && b.yMin - last.yMax < Math.max(4, area.height * 0.01)) {
      last.yMax = b.yMax
      last.pixelCount += b.pixelCount
    } else merged.push({ ...b })
  }
  merged.sort((a, b) => a.yMin - b.yMin)
  return merged.slice(0, maxBands)
}

function statusFromQuality(quality: number, continuity: number, pointsCount: number): IndicatorRecognitionStatus {
  if (quality >= 65 && continuity >= 35 && pointsCount >= 20) return 'IDENTIFICADO'
  if (quality >= 35 && continuity >= 15 && pointsCount >= 8) return 'PARCIAL'
  return 'NAO_IDENTIFICADO'
}

function slopeLabel(slope: number | null): 'up' | 'down' | 'flat' | null {
  if (slope === null) return null
  if (slope < -0.02) return 'up'
  if (slope > 0.02) return 'down'
  return 'flat'
}

function makeMask(width: number, height: number, image: Uint8ClampedArray, predicate: (rgb: RGB, x: number, y: number) => boolean, area: Area): Uint8Array {
  const mask = new Uint8Array(width * height)
  for (let y = area.y; y < area.y + area.height; y++) {
    for (let x = area.x; x < area.x + area.width; x++) {
      const off = (y * width + x) * 4
      const rgb = { r: image[off], g: image[off + 1], b: image[off + 2] }
      if (predicate(rgb, x, y)) mask[y * width + x] = 1
    }
  }
  return mask
}

function yFromPrice(price: number, priceMin: number, priceMax: number, area: Area): number {
  const range = Math.max(0.0001, priceMax - priceMin)
  const norm = (price - priceMin) / range
  return area.y + (1 - norm) * (area.height - 1)
}

function buildConfidenceReasons(args: {
  colorMatched: boolean
  continuity: number
  pointsCount: number
  legendMatched: boolean
  inExpectedPanel: boolean
  ambiguous: boolean
  geometryOk: boolean
  notes?: string[]
}): IndicatorConfidenceReason[] {
  const reasons: IndicatorConfidenceReason[] = []
  reasons.push({ factor: 'color', impact: args.colorMatched ? 30 : -20, detail: args.colorMatched ? 'Cor compatÃ­vel com a paleta/plataforma.' : 'Cor nÃ£o compatÃ­vel com a paleta esperada.' })
  reasons.push({ factor: 'continuity', impact: Math.round(clamp(args.continuity - 30, -30, 35)), detail: `Continuidade ${Math.round(args.continuity)}%.` })
  reasons.push({ factor: 'geometry', impact: args.geometryOk ? 15 : -10, detail: args.geometryOk ? 'Geometria de linha consistente.' : 'Geometria fraca/ruidosa.' })
  reasons.push({ factor: 'position', impact: args.inExpectedPanel ? 10 : -10, detail: args.inExpectedPanel ? 'PosiÃ§Ã£o dentro do painel esperado.' : 'Fora do painel esperado.' })
  reasons.push({ factor: 'legend', impact: args.legendMatched ? 25 : 0, detail: args.legendMatched ? 'Cor/linha associada Ã  legenda detectada.' : 'Sem confirmaÃ§Ã£o por legenda (ou legenda indisponÃ­vel).' })
  if (args.ambiguous) reasons.push({ factor: 'ambiguity', impact: -20, detail: 'PadrÃ£o ambÃ­guo (pode confundir com grade/eixo/outro elemento).' })
  if (args.notes?.length) {
    for (const n of args.notes.slice(0, 2)) reasons.push({ factor: 'geometry', impact: 0, detail: n })
  }
  return reasons
}

function confidenceFromReasons(baseQuality: number, reasons: IndicatorConfidenceReason[]): number {
  const delta = reasons.reduce((s, r) => s + r.impact, 0)
  return clamp(Math.round(baseQuality * 0.6 + (50 + delta) * 0.4), 0, 100)
}

function buildIndicatorLine(args: {
  name: string
  indicator: RecognizedIndicatorLine['indicator']
  expectedColor: string
  detectedColor: string | null
  region: RecognizedIndicatorLine['region']
  sample: LineSample | null
  extraNotes?: string[]
  forceStatus?: IndicatorRecognitionStatus
  legendMatch?: RecognizedIndicatorLine['legendMatch']
  ambiguous?: boolean
  candidate?: boolean
  inExpectedPanel?: boolean
  crossingIndex?: number | null
  panelId?: string | null
}): RecognizedIndicatorLine {
  const sample = args.sample
  const pointsCount = sample?.points.length ?? 0
  const continuity = sample?.continuity ?? 0
  const geometryOk = pointsCount >= 10 && continuity >= 20 && (sample?.verticalSpread ?? 999) <= Math.max(8, pointsCount * 0.15)
  const baseQuality = pointsCount === 0 ? 0 : clamp(Math.round(continuity * 0.7 + Math.min(pointsCount, 80) * 0.3), 0, 100)
  const reasons = buildConfidenceReasons({
    colorMatched: pointsCount > 0,
    continuity,
    pointsCount,
    legendMatched: !!args.legendMatch?.matched,
    inExpectedPanel: args.inExpectedPanel ?? true,
    ambiguous: !!args.ambiguous,
    geometryOk,
    notes: args.extraNotes,
  })
  const calibratedQuality = confidenceFromReasons(baseQuality, reasons)
  let status = args.forceStatus ?? statusFromQuality(calibratedQuality, continuity, pointsCount)
  if (args.legendMatch?.matched && status === 'PARCIAL' && calibratedQuality >= 50) status = 'IDENTIFICADO'
  if (args.ambiguous && status === 'IDENTIFICADO' && calibratedQuality < 72) status = 'PARCIAL'
  const notes = [...(args.extraNotes ?? [])]
  if (pointsCount === 0) notes.push('Nenhuma linha contÃ­nua detectada para esta cor/regiÃ£o.')
  if (args.legendMatch?.matched) notes.push(`Legenda associada (${args.legendMatch.source ?? 'heuristic'}): ${args.legendMatch.text ?? 'cor correspondente'}.`)
  if (args.ambiguous) notes.push('Marcado como ambÃ­guo/candidato: evidÃªncia visual insuficiente para confianÃ§a plena.')

  return {
    name: args.name,
    indicator: args.indicator,
    expectedColor: args.expectedColor,
    detectedColor: args.detectedColor,
    region: args.region,
    continuity: Math.round(continuity),
    quality: calibratedQuality,
    status,
    pointsCount,
    slope: sample?.slope ?? null,
    yMean: sample ? Number(sample.meanY.toFixed(2)) : null,
    yLast: sample?.lastY != null ? Number(sample.lastY.toFixed(2)) : null,
    notes,
    confidenceReasons: reasons,
    legendMatch: args.legendMatch ?? null,
    ambiguous: !!args.ambiguous,
    candidate: !!args.candidate,
    crossingIndex: args.crossingIndex ?? null,
    panelId: args.panelId ?? null,
  }
}


// ---------- panel detection (2.3) ----------

function detectPanelByColors(
  width: number,
  height: number,
  image: Uint8ClampedArray,
  searchArea: Area,
  predicate: (rgb: RGB) => boolean,
  opts?: { minCount?: number; padY?: number; padX?: number; maxHeightRatio?: number; minHeight?: number }
): Area | null {
  const minCount = opts?.minCount ?? 30
  const padY = opts?.padY ?? 12
  const padX = opts?.padX ?? 8
  const maxHeightRatio = opts?.maxHeightRatio ?? 0.75
  const minHeight = opts?.minHeight ?? 18
  let minY = height, maxY = 0, minX = width, maxX = 0, count = 0
  for (let y = searchArea.y; y < searchArea.y + searchArea.height; y += 2) {
    for (let x = searchArea.x; x < searchArea.x + searchArea.width; x += 2) {
      const off = (y * width + x) * 4
      const rgb = { r: image[off], g: image[off + 1], b: image[off + 2] }
      if (predicate(rgb)) {
        count++
        if (y < minY) minY = y
        if (y > maxY) maxY = y
        if (x < minX) minX = x
        if (x > maxX) maxX = x
      }
    }
  }
  if (count < minCount) return null
  const ay = clamp(minY - padY, 0, height - 10)
  const by = clamp(maxY + padY, ay + 10, height - 1)
  const ax = clamp(minX - padX, 0, width - 10)
  const bx = clamp(maxX + padX, ax + 10, width - 1)
  const area = { x: ax, y: ay, width: bx - ax, height: by - ay }
  if (area.height > searchArea.height * maxHeightRatio) return null
  if (area.height < minHeight) return null
  return area
}

function emptyLineSample(): LineSample {
  return { points: [], minX: 0, maxX: 0, meanY: 0, lastY: null, slope: null, continuity: 0, colorSample: null, verticalSpread: 0 }
}

// Linha horizontal perfeita cruzando o gráfico (ex.: linha laranja de preço atual da IQ Option)
// casa com o matcher de EMA (laranja = EMA100) mas não é média móvel.
function isFlatPriceLikeLine(sample: LineSample, area: Area): boolean {
  if (sample.points.length < 20) return false
  // A linha de preço atual da IQ Option é horizontal e segue até o eixo direito (onde fica o rótulo
  // de preço); já as EMAs reais terminam no último candle, antes da margem direita do gráfico.
  const rightEdgeGap = area.x + area.width - sample.maxX
  if (rightEdgeGap > Math.max(6, area.width * 0.02)) return false
  const minSpan = Math.max(80, area.width * 0.18)
  const med = median(sample.points.map((p) => p.y))
  // Pontos no mesmo nível horizontal (a linha pode ter pequenos trechos tingidos/cobertos pelo
  // candle atual ou pelo texto do rótulo de preço, por isso exigimos a fração dominante, não 100%).
  const inliers = sample.points.filter((p) => Math.abs(p.y - med) <= 1.5)
  if (inliers.length < 20) return false
  if (inliers.length / sample.points.length < 0.6) return false
  const inlierSpan = inliers[inliers.length - 1].x - inliers[0].x
  return inlierSpan >= minSpan
}

function hasPanelLineGeometry(sample: LineSample, panel: { width: number }): boolean {
  if (sample.points.length < 10) return false
  if (sample.continuity < 30) return false
  const span = sample.points.length >= 2 ? sample.maxX - sample.minX : 0
  return span >= panel.width * 0.25
}

function detectRsiPanelArea(
  width: number,
  height: number,
  image: Uint8ClampedArray,
  mainArea: Area,
  matchers: Record<string, ColorMatcher>
): Area | null {
  // O painel RSI fica ABAIXO do gráfico principal. Buscar dentro do mainArea fazia os candles
  // vermelhos/verdes casarem com RSI_OB/RSI_OS e inflava o bounding box até falhar o limite de altura.
  const yStart = mainArea.y + mainArea.height + 4
  if (yStart >= height - 18) return null
  const search = { x: mainArea.x, y: yStart, width: mainArea.width, height: Math.max(20, height - yStart - 4) }
  // Painel de indicador real tem altura suficiente para níveis/linhas (>= 56px); faixas finas
  // no rodapé (taskbar do Windows, barra de status) não devem ser confundidas com painel RSI/MACD/Stoch.
  const area = detectPanelByColors(width, height, image, search, (rgb) => matchers.rsi(rgb) || matchers.rsiOb(rgb) || matchers.rsiOs(rgb), { minCount: 25, maxHeightRatio: 0.7, minHeight: 56 })
  if (area) return area
  return null
}

function detectMacdPanelArea(
  width: number,
  height: number,
  image: Uint8ClampedArray,
  mainArea: Area,
  matchers: Record<string, ColorMatcher>,
  rsiArea: Area | null
): Area | null {
  const yStart = Math.min(height - 20, (rsiArea ? rsiArea.y + rsiArea.height + 4 : mainArea.y + Math.floor(mainArea.height * 0.65)))
  const search = { x: mainArea.x, y: yStart, width: mainArea.width, height: Math.max(20, height - yStart - 5) }
  return detectPanelByColors(width, height, image, search, (rgb) => matchers.macdLine(rgb) || matchers.macdSignal(rgb) || matchers.macdHistUp(rgb) || matchers.macdHistDown(rgb), { minCount: 25, maxHeightRatio: 0.7, minHeight: 56 })
}

function detectStochPanelArea(
  width: number,
  height: number,
  image: Uint8ClampedArray,
  mainArea: Area,
  matchers: Record<string, ColorMatcher>,
  occupied: Area[]
): Area | null {
  const lowestOccupiedBottom = occupied.reduce((m, a) => Math.max(m, a.y + a.height), mainArea.y + Math.floor(mainArea.height * 0.65))
  const yStart = Math.min(height - 20, lowestOccupiedBottom + 4)
  const search = { x: mainArea.x, y: yStart, width: mainArea.width, height: Math.max(20, height - yStart - 5) }
  return detectPanelByColors(width, height, image, search, (rgb) => matchers.stochK(rgb) || matchers.stochD(rgb), { minCount: 20, maxHeightRatio: 0.7, minHeight: 56 })
}

function detectVolumePanelArea(
  width: number,
  height: number,
  image: Uint8ClampedArray,
  mainArea: Area,
  matchers: Record<string, ColorMatcher>,
  occupied: Area[] = []
): Area | null {
  // Volume exige painel dedicado ABAIXO do gráfico de preços e abaixo dos painéis já ocupados
  // (RSI/MACD/Stoch). Sem espaço dedicado → sem volume (evita casar com corpos de candles).
  const occupiedBottom = occupied.reduce((m, a) => Math.max(m, a.y + a.height), mainArea.y + mainArea.height)
  const yStart = occupiedBottom + 4
  if (yStart >= height - 18) return null
  const search = { x: mainArea.x, y: yStart, width: mainArea.width, height: Math.max(20, height - yStart - 4) }
  const area = detectPanelByColors(width, height, image, search, (rgb) => {
    if (!(matchers.volumeUp(rgb) || matchers.volumeDown(rgb))) return false
    const hsv = rgbToHsv(rgb.r, rgb.g, rgb.b)
    return hsv.s > 0.25 && hsv.v > 0.2
  }, { minCount: 40, maxHeightRatio: 0.6, padY: 4, minHeight: 56 })
  if (!area) return null
  if (area.width < mainArea.width * 0.25) return null
  return area
}

function buildPanels(mainArea: Area, rsiArea: Area | null, macdArea: Area | null, stochArea: Area | null, volumeArea: Area | null): DetectedPanel[] {
  const panels: DetectedPanel[] = [{ kind: 'price', area: mainArea, confidence: 0.9 }]
  if (rsiArea) panels.push({ kind: 'rsi', area: rsiArea, confidence: 0.75 })
  if (macdArea) panels.push({ kind: 'macd', area: macdArea, confidence: 0.7 })
  if (stochArea) panels.push({ kind: 'stochastic', area: stochArea, confidence: 0.7 })
  if (volumeArea) panels.push({ kind: 'volume', area: volumeArea, confidence: 0.65 })
  return panels
}

function isInsidePanel(p: Pt, area: Area): boolean {
  return p.x >= area.x && p.x <= area.x + area.width && p.y >= area.y && p.y <= area.y + area.height
}


// ---------- legend detection (2.2) ----------

interface ColorSwatch {
  color: RGB
  hex: string
  x: number
  y: number
  width: number
  height: number
  pixelCount: number
}

function detectLegendSwatches(
  width: number,
  height: number,
  image: Uint8ClampedArray,
  mainArea: Area,
  palette: PlatformPalette
): ColorSwatch[] {
  // Legend is commonly in the top band (inside chart or just above). Scan top 18% of mainArea + a bit above.
  const yStart = clamp(mainArea.y - Math.round(mainArea.height * 0.06), 0, height - 10)
  const yEnd = clamp(mainArea.y + Math.round(mainArea.height * 0.18), yStart + 10, height - 1)
  const xStart = mainArea.x
  const xEnd = Math.min(width - 1, mainArea.x + mainArea.width)

  // Collect pixels by hue bucket that are saturated (indicator-like), excluding background grays
  const mask = new Uint8Array(width * height)
  for (let y = yStart; y <= yEnd; y++) {
    for (let x = xStart; x <= xEnd; x++) {
      const off = (y * width + x) * 4
      const rgb = { r: image[off], g: image[off + 1], b: image[off + 2] }
      const hsv = rgbToHsv(rgb.r, rgb.g, rgb.b)
      const isNeutral = hsv.s < 0.18 || hsv.v < 0.2
      if (isNeutral) continue
      // exclude very large contiguous candle areas by requiring small local neighborhood? skip for now
      mask[y * width + x] = 1
    }
  }

  // Find connected-ish horizontal swatches by scanning rows for runs
  const swatches: ColorSwatch[] = []
  const visited = new Uint8Array(width * height)
  for (let y = yStart; y <= yEnd; y++) {
    for (let x = xStart; x <= xEnd; x++) {
      const idx = y * width + x
      if (!mask[idx] || visited[idx]) continue
      // flood-fill bounded small region (swatch-like)
      const q: number[] = [idx]
      visited[idx] = 1
      let minX = x, maxX = x, minY = y, maxY = y
      let count = 0
      const colors: RGB[] = []
      while (q.length > 0 && count < 2000) {
        const cur = q.pop()!
        const cy = Math.floor(cur / width)
        const cx = cur % width
        count++
        if (cx < minX) minX = cx
        if (cx > maxX) maxX = cx
        if (cy < minY) minY = cy
        if (cy > maxY) maxY = cy
        const off = cur * 4
        colors.push({ r: image[off], g: image[off + 1], b: image[off + 2] })
        const neighbors = [cur - 1, cur + 1, cur - width, cur + width]
        for (const n of neighbors) {
          if (n < 0 || n >= width * height) continue
          const ny = Math.floor(n / width)
          const nx = n % width
          if (nx < xStart || nx > xEnd || ny < yStart || ny > yEnd) continue
          if (visited[n] || !mask[n]) continue
          // color similarity check to avoid merging different legend items
          const noff = n * 4
          const nrgb = { r: image[noff], g: image[noff + 1], b: image[noff + 2] }
          const crgb = { r: image[off], g: image[off + 1], b: image[off + 2] }
          if (colorDistance(nrgb, crgb) > 60) continue
          visited[n] = 1
          q.push(n)
        }
      }
      const w = maxX - minX + 1
      const h = maxY - minY + 1
      // Legend swatches are small-ish horizontal blobs/lines (not huge candle bodies)
      if (count < 8) continue
      if (w > mainArea.width * 0.45) continue
      if (h > Math.max(30, mainArea.height * 0.12)) continue
      if (w < 4 && h < 4) continue
      const avg = averageColor(colors)
      if (!avg) continue
      const hsv = rgbToHsv(avg.r, avg.g, avg.b)
      if (hsv.s < 0.2 || hsv.v < 0.25) continue
      swatches.push({ color: avg, hex: rgbToHex(avg) || '#FFFFFF', x: minX, y: minY, width: w, height: h, pixelCount: count })
    }
  }

  // Deduplicate overlapping swatches
  const filtered: ColorSwatch[] = []
  for (const s of swatches.sort((a, b) => b.pixelCount - a.pixelCount)) {
    if (filtered.some(f => Math.abs(f.x - s.x) < 10 && Math.abs(f.y - s.y) < 10 && colorDistance(f.color, s.color) < 30)) continue
    filtered.push(s)
  }
  return filtered.slice(0, 12)
}

function indicatorFromColor(rgb: RGB, palette: PlatformPalette): LegendEntry['indicator'] {
  const matchers = buildMatchers(palette)
  const tests: Array<[LegendEntry['indicator'], ColorMatcher]> = [
    ['EMA20', matchers.ema20],
    ['EMA50', matchers.ema50],
    ['EMA100', matchers.ema100],
    ['EMA200', matchers.ema200],
    ['BB_UPPER', matchers.bb],
    ['RSI', matchers.rsi],
    ['MACD', matchers.macdLine],
    ['STOCH', matchers.stochK],
    ['VWAP', matchers.vwap],
  ]
  for (const [name, fn] of tests) {
    if (fn(rgb)) return name
  }
  // Fallback by nearest palette color
  const candidates: Array<[LegendEntry['indicator'], RGB]> = [
    ['EMA20', palette.ema20],
    ['EMA50', palette.ema50],
    ['EMA100', palette.ema100],
    ['EMA200', palette.ema200],
    ['BB_UPPER', palette.bb],
    ['RSI', palette.rsi],
    ['MACD', palette.macdLine],
    ['STOCH', palette.stochK],
    ['VWAP', palette.vwap],
  ]
  let best: LegendEntry['indicator'] = 'UNKNOWN'
  let bestDist = Infinity
  for (const [name, c] of candidates) {
    const d = colorDistance(rgb, c)
    if (d < bestDist) { bestDist = d; best = name }
  }
  return bestDist <= 140 ? best : 'UNKNOWN'
}

function parseLegendTextToIndicator(text: string): LegendEntry['indicator'] | null {
  const t = text.toLowerCase().normalize('NFD').replace(/\p{Diacritic}/gu, '').trim()
  if (!t) return null
  if (/\bema\s*20\b|\bema20\b|\bmm\s*20\b/.test(t)) return 'EMA20'
  if (/\bema\s*50\b|\bema50\b|\bmm\s*50\b/.test(t)) return 'EMA50'
  if (/\bema\s*100\b|\bema100\b|\bmm\s*100\b/.test(t)) return 'EMA100'
  if (/\bema\s*200\b|\bema200\b|\bmm\s*200\b/.test(t)) return 'EMA200'
  if (/\bbollinger\b|\bbb\b|\bbandas?\b/.test(t)) return 'BB_UPPER'
  if (/\brsi\b/.test(t)) return 'RSI'
  if (/\bmacd\b/.test(t)) return 'MACD'
  if (/\bstoch\b|\bestoc/.test(t)) return 'STOCH'
  if (/\bvwap\b/.test(t)) return 'VWAP'
  if (/\bvol(ume)?\b/.test(t)) return 'VOLUME'
  return null
}

function buildLegendMap(
  width: number,
  height: number,
  image: Uint8ClampedArray,
  mainArea: Area,
  palette: PlatformPalette,
  options?: ColorRecognitionOptions
): LegendMap {
  const notes: string[] = []
  const entries: LegendEntry[] = []
  const swatches = detectLegendSwatches(width, height, image, mainArea, palette)

  // From swatches (color evidence in legend zone)
  for (const sw of swatches) {
    const ind = indicatorFromColor(sw.color, palette)
    entries.push({
      text: ind !== 'UNKNOWN' ? ind : 'swatch',
      indicator: ind,
      color: sw.hex,
      confidence: ind !== 'UNKNOWN' ? 58 : 25,
      source: 'color_swatch',
      area: { x: sw.x, y: sw.y, width: sw.width, height: sw.height },
    })
  }

  // From explicit hints
  for (const hint of options?.legendHints ?? []) {
    entries.push({ ...hint, source: hint.source ?? 'manual' })
  }

  // From OCR texts (if provided)
  const ocrTexts = options?.legendOcrTexts ?? []
  for (const t of ocrTexts) {
    const ind = parseLegendTextToIndicator(t.text)
    if (!ind) continue
    // associate with nearest swatch
    let nearest: ColorSwatch | null = null
    let bestDist = Infinity
    for (const sw of swatches) {
      const cx = sw.x + sw.width / 2
      const cy = sw.y + sw.height / 2
      const tx = t.x + t.width / 2
      const ty = t.y + t.height / 2
      const d = Math.hypot(cx - tx, cy - ty)
      if (d < bestDist) { bestDist = d; nearest = sw }
    }
    entries.push({
      text: t.text,
      indicator: ind,
      color: nearest?.hex ?? null,
      confidence: nearest && bestDist < 120 ? 85 : 65,
      source: 'ocr',
      area: { x: t.x, y: t.y, width: t.width, height: t.height },
    })
  }

  // Deduplicate by indicator keeping highest confidence
  const byIndicator = new Map<string, LegendEntry>()
  for (const e of entries) {
    const key = e.indicator
    const prev = byIndicator.get(key)
    if (!prev || e.confidence > prev.confidence || (e.source === 'ocr' && prev.source !== 'ocr')) {
      byIndicator.set(key, e)
    }
  }
  const deduped = Array.from(byIndicator.values()).filter(e => e.indicator !== 'UNKNOWN' || e.source !== 'color_swatch')

  if (swatches.length > 0) notes.push(`${swatches.length} swatch(es) de cor detectado(s) na faixa de legenda.`)
  if (ocrTexts.length > 0) notes.push(`${ocrTexts.length} texto(s) OCR recebidos para mapeamento de legenda.`)
  if (deduped.some(e => e.source === 'ocr')) notes.push('Legenda textual (OCR) usada com prioridade para associaÃ§Ã£o cor-indicador.')
  if (deduped.length === 0) notes.push('Nenhuma legenda detectada; reconhecimento usarÃ¡ cor+posiÃ§Ã£o+continuidade.')

  return { detected: deduped.length > 0, entries: deduped, notes }
}

function legendMatchFor(indicator: RecognizedIndicatorLine['indicator'] | LegendEntry['indicator'], legend: LegendMap): { matched: boolean; text?: string; source?: LegendEntry['source']; confidence?: number } {
  // Map BB_UPPER/LOWER/MIDDLE to BB legend entry
  const candidates: string[] = [indicator]
  if (indicator.startsWith('BB_')) candidates.push('BB_UPPER')
  if (indicator === 'RSI_OB' || indicator === 'RSI_OS') candidates.push('RSI')
  if (indicator === 'MACD_LINE' || indicator === 'MACD_SIGNAL' || indicator === 'MACD_HIST') candidates.push('MACD')
  if (indicator === 'STOCH_K' || indicator === 'STOCH_D' || indicator === 'STOCH_OB' || indicator === 'STOCH_OS') candidates.push('STOCH')
  for (const c of candidates) {
    const e = legend.entries.find(x => String(x.indicator) === c)
    if (e) return { matched: true, text: e.text, source: e.source, confidence: e.confidence }
  }
  return { matched: false }
}


// ---------- platform auto-detection (2.1) ----------

function detectTheme(width: number, height: number, image: Uint8ClampedArray, area: Area): 'dark' | 'light' {
  let sum = 0
  let n = 0
  const step = 4
  for (let y = area.y; y < area.y + area.height; y += step) {
    for (let x = area.x; x < area.x + area.width; x += step) {
      const off = (y * width + x) * 4
      const luma = 0.2126 * image[off] + 0.7152 * image[off + 1] + 0.0722 * image[off + 2]
      sum += luma
      n++
    }
  }
  const avg = n ? sum / n : 0
  return avg > 140 ? 'light' : 'dark'
}

function detectPlatform(
  width: number,
  height: number,
  image: Uint8ClampedArray,
  mainArea: Area
): { detected: ChartPlatform | 'unknown'; scores: Record<string, number>; theme: 'dark' | 'light' } {
  const theme = detectTheme(width, height, image, mainArea)
  const scores: Record<string, number> = {}
  const platforms: ChartPlatform[] = ['iq_option', 'tradingview_dark', 'tradingview_light', 'mt4_mt5', 'binance', 'generic']

  for (const p of platforms) {
    const pal = PALETTES[p]
    let score = 0
    // theme compatibility
    if (pal.theme === theme) score += 20
    else score -= 10

    const matchers = buildMatchers(pal)
    const keys: Array<keyof typeof matchers> = ['ema20', 'ema50', 'ema100', 'bb', 'rsi']
    // Amostragem densa o suficiente para atingir linhas finas (1–3px) com confiabilidade.
    const stepX = Math.max(2, Math.floor(mainArea.width / 120))
    const stepY = Math.max(2, Math.floor(mainArea.height / 70))
    const belowY = Math.min(height - 4, mainArea.y + mainArea.height + 4)
    for (const k of keys) {
      const fn = matchers[k]
      const area: Area = k === 'rsi' && belowY < height - 8
        ? { x: mainArea.x, y: belowY, width: mainArea.width, height: height - belowY - 1 }
        : mainArea
      let hits = 0
      for (let y = area.y; y < area.y + area.height; y += stepY) {
        for (let x = area.x; x < area.x + area.width; x += stepX) {
          const off = (y * width + x) * 4
          const rgb = { r: image[off], g: image[off + 1], b: image[off + 2] }
          if (fn(rgb)) hits++
        }
      }
      score += Math.min(18, hits)
    }
    scores[p] = score
  }

  // small bias: if strong IQ Option signature (yellow + cyan + purple RSI) present, prefer it
  const iq = scores['iq_option'] ?? 0
  const tvd = scores['tradingview_dark'] ?? 0
  const bin = scores['binance'] ?? 0
  // generic fallback
  let best: ChartPlatform | 'unknown' = 'unknown'
  let bestScore = -Infinity
  for (const p of platforms) {
    if (scores[p] > bestScore) { bestScore = scores[p]; best = p }
  }
  // if scores are too close / low, return unknown
  if (bestScore < 35) return { detected: 'unknown', scores, theme }
  // disambiguate tv dark vs iq: both dark; prefer the one with higher score
  if (best === 'generic' && (iq > 40 || tvd > 40 || bin > 40)) {
    best = iq >= tvd && iq >= bin ? 'iq_option' : tvd >= bin ? 'tradingview_dark' : 'binance'
  }
  // ensure theme consistency
  if (best === 'tradingview_light' && theme === 'dark') best = tvd >= iq ? 'tradingview_dark' : 'iq_option'
  if (best === 'tradingview_dark' && theme === 'light') best = 'tradingview_light'
  return { detected: best, scores, theme }
}

// ---------- EMA200 grid ambiguity (2.4) ----------

function detectGridPattern(width: number, height: number, image: Uint8ClampedArray, area: Area): { isGridLike: boolean; score: number; reason: string } {
  // Grid lines are long, straight, evenly spaced, and often low-contrast gray/white.
  // Sample horizontal and vertical runs of whiteish pixels.
  let horizontalRuns = 0
  let verticalRuns = 0
  const stepY = Math.max(2, Math.floor(area.height / 60))
  const stepX = Math.max(2, Math.floor(area.width / 60))

  for (let y = area.y; y < area.y + area.height; y += stepY) {
    let run = 0
    let maxRun = 0
    for (let x = area.x; x < area.x + area.width; x++) {
      const off = (y * width + x) * 4
      const rgb = { r: image[off], g: image[off + 1], b: image[off + 2] }
      if (isWhiteish(rgb) || isGrayish(rgb)) { run++; maxRun = Math.max(maxRun, run) }
      else run = 0
    }
    if (maxRun > area.width * 0.55) horizontalRuns++
  }

  for (let x = area.x; x < area.x + area.width; x += stepX) {
    let run = 0
    let maxRun = 0
    for (let y = area.y; y < area.y + area.height; y++) {
      const off = (y * width + x) * 4
      const rgb = { r: image[off], g: image[off + 1], b: image[off + 2] }
      if (isWhiteish(rgb) || isGrayish(rgb)) { run++; maxRun = Math.max(maxRun, run) }
      else run = 0
    }
    if (maxRun > area.height * 0.55) verticalRuns++
  }

  const score = horizontalRuns * 2 + verticalRuns
  const isGridLike = horizontalRuns >= 3 || score >= 6
  const reason = isGridLike
    ? `PadrÃ£o de grade detectado (linhas horizontais longas=${horizontalRuns}, verticais=${verticalRuns}).`
    : `Sem padrÃ£o forte de grade (h=${horizontalRuns}, v=${verticalRuns}).`
  return { isGridLike, score, reason }
}

function isSingleLinePattern(sample: LineSample, area: Area): { ok: boolean; reason: string } {
  // A real EMA line should have a narrow vertical spread per column and consistent continuity
  const spreadOk = sample.verticalSpread <= Math.max(3, area.height * 0.015)
  const pointsOk = sample.points.length >= 20
  const continuityOk = sample.continuity >= 40
  const ok = spreadOk && pointsOk && continuityOk
  return {
    ok,
    reason: ok
      ? `PadrÃ£o de linha Ãºnica (spread vertical ${sample.verticalSpread.toFixed(1)}px, continuidade ${sample.continuity.toFixed(0)}%).`
      : `PadrÃ£o nÃ£o confirmado como linha Ãºnica (spread ${sample.verticalSpread.toFixed(1)}px, continuidade ${sample.continuity.toFixed(0)}%, pontos ${sample.points.length}).`,
  }
}

// ---------- crossing with temporal window (2.5) ----------

function detectCrossWithWindow(
  a: LineSample | null,
  b: LineSample | null,
  windowSize = 8
): { cross: 'bullish' | 'bearish' | 'none' | null; index: number | null; confidence: number; reason: string } {
  if (!a || !b || a.points.length < 10 || b.points.length < 10) {
    return { cross: null, index: null, confidence: 0, reason: 'Pontos insuficientes para validar cruzamento.' }
  }
  const mapB = new Map<number, number>()
  for (const p of b.points) mapB.set(p.x, p.y)
  const diffs: { x: number; d: number; idx: number }[] = []
  for (let i = 0; i < a.points.length; i++) {
    const p = a.points[i]
    let yb: number | undefined = mapB.get(p.x)
    if (yb === undefined) {
      let best: Pt | null = null
      for (const pb of b.points) { if (!best || Math.abs(pb.x - p.x) < Math.abs(best.x - p.x)) best = pb }
      if (best && Math.abs(best.x - p.x) <= 3) yb = best.y
    }
    if (yb !== undefined) diffs.push({ x: p.x, d: p.y - yb, idx: i })
  }
  if (diffs.length < windowSize * 2) return { cross: null, index: null, confidence: 0, reason: 'SobreposiÃ§Ã£o insuficiente entre linhas para cruzamento.' }

  // scan for sign change that persists
  const minPersist = Math.max(3, Math.floor(windowSize / 2))
  for (let i = minPersist; i < diffs.length - minPersist; i++) {
    const prevWindow = diffs.slice(Math.max(0, i - windowSize), i)
    const nextWindow = diffs.slice(i, Math.min(diffs.length, i + windowSize))
    const prevAvg = prevWindow.reduce((s, p) => s + p.d, 0) / prevWindow.length
    const nextAvg = nextWindow.reduce((s, p) => s + p.d, 0) / nextWindow.length
    const prevNeg = prevWindow.filter(p => p.d < -0.5).length
    const prevPos = prevWindow.filter(p => p.d > 0.5).length
    const nextNeg = nextWindow.filter(p => p.d < -0.5).length
    const nextPos = nextWindow.filter(p => p.d > 0.5).length

    // bullish: was below (d >= 0, A below B in image coords) then goes above (d < 0)
    if (prevAvg >= 0 && nextAvg < -0.5 && prevPos >= minPersist && nextNeg >= minPersist) {
      const confidence = clamp(Math.round(55 + Math.min(prevPos, nextNeg) * 5), 0, 95)
      return { cross: 'bullish', index: diffs[i].x, confidence, reason: `Cruzamento bullish confirmado em janela temporal (prevAvg=${prevAvg.toFixed(2)}, nextAvg=${nextAvg.toFixed(2)}, persistÃªncia=${minPersist}+).` }
    }
    // bearish: was above then goes below
    if (prevAvg <= 0 && nextAvg > 0.5 && prevNeg >= minPersist && nextPos >= minPersist) {
      const confidence = clamp(Math.round(55 + Math.min(prevNeg, nextPos) * 5), 0, 95)
      return { cross: 'bearish', index: diffs[i].x, confidence, reason: `Cruzamento bearish confirmado em janela temporal (prevAvg=${prevAvg.toFixed(2)}, nextAvg=${nextAvg.toFixed(2)}, persistÃªncia=${minPersist}+).` }
    }
  }

  // No persistent cross; report none but with info
  const last = diffs[diffs.length - 1]
  return { cross: 'none', index: null, confidence: 60, reason: `Sem cruzamento persistente na janela analisada (Ãºltimo delta=${last?.d.toFixed(2) ?? 'N/D'}).` }
}


// ---------- helpers for 2.6 indicators ----------

function detectVolumeBars(
  width: number,
  height: number,
  image: Uint8ClampedArray,
  area: Area,
  matchers: Record<string, ColorMatcher>
): { bars: number; dominant: 'green' | 'red' | 'mixed' | 'unknown'; increasing: boolean | null; status: IndicatorRecognitionStatus; notes: string[] } {
  let up = 0
  let down = 0
  const xStep = 2
  const colTotals: number[] = []
  for (let x = area.x; x < area.x + area.width; x += xStep) {
    let col = 0
    for (let y = area.y; y < area.y + area.height; y += 2) {
      const off = (y * width + x) * 4
      const rgb = { r: image[off], g: image[off + 1], b: image[off + 2] }
      if (matchers.volumeUp(rgb)) { up++; col++ }
      else if (matchers.volumeDown(rgb)) { down++; col++ }
    }
    if (col > 0) colTotals.push(col)
  }
  const bars = Math.round((up + down) / Math.max(1, area.height / 4))
  let dominant: 'green' | 'red' | 'mixed' | 'unknown' = 'unknown'
  if (up + down < 20) dominant = 'unknown'
  else if (up > down * 1.3) dominant = 'green'
  else if (down > up * 1.3) dominant = 'red'
  else dominant = 'mixed'

  let increasing: boolean | null = null
  if (colTotals.length >= 8) {
    const first = colTotals.slice(0, Math.floor(colTotals.length / 2)).reduce((a, b) => a + b, 0)
    const second = colTotals.slice(Math.floor(colTotals.length / 2)).reduce((a, b) => a + b, 0)
    if (second > first * 1.2) increasing = true
    else if (second < first * 0.8) increasing = false
    else increasing = false
  }

  const status: IndicatorRecognitionStatus = bars >= 10 ? 'IDENTIFICADO' : bars >= 4 ? 'PARCIAL' : 'NAO_IDENTIFICADO'
  const notes: string[] = []
  notes.push(`Barras de volume detectadas (aprox.): ${bars}.`)
  notes.push(`DominÃ¢ncia: ${dominant}.`)
  if (increasing !== null) notes.push(`TendÃªncia de volume: ${increasing ? 'aumentando' : 'estÃ¡vel/caindo'}.`)
  return { bars, dominant, increasing, status, notes }
}

function detectMacdVisual(
  width: number,
  height: number,
  image: Uint8ClampedArray,
  area: Area,
  matchers: Record<string, ColorMatcher>
): VisualIndicatorRecognition['macdVisual'] {
  const macdMask = makeMask(width, height, image, (rgb) => matchers.macdLine(rgb), area)
  const sigMask = makeMask(width, height, image, (rgb) => matchers.macdSignal(rgb), area)
  const histUpMask = makeMask(width, height, image, (rgb) => matchers.macdHistUp(rgb), area)
  const histDownMask = makeMask(width, height, image, (rgb) => matchers.macdHistDown(rgb), area)

  const macdSample = sampleLineFromMask(macdMask, width, height, area, { maxJump: Math.max(10, Math.round(area.height * 0.2)) })
  const sigSample = sampleLineFromMask(sigMask, width, height, area, { maxJump: Math.max(10, Math.round(area.height * 0.2)) })
  const cross = detectCrossWithWindow(macdSample.points.length ? macdSample : null, sigSample.points.length ? sigSample : null, 6)

  // histogram presence
  let histUp = 0, histDown = 0
  for (let y = area.y; y < area.y + area.height; y += 2) {
    for (let x = area.x; x < area.x + area.width; x += 2) {
      const idx = y * width + x
      if (histUpMask[idx]) histUp++
      if (histDownMask[idx]) histDown++
    }
  }
  const histTotal = histUp + histDown
  const histogramDetected = histTotal > 20

  // histogram direction: compare left/right half intensity
  let histDirection: 'increasing' | 'decreasing' | 'flat' | 'unknown' = 'unknown'
  if (histogramDetected) {
    const mid = area.x + Math.floor(area.width / 2)
    let left = 0, right = 0
    for (let y = area.y; y < area.y + area.height; y += 2) {
      for (let x = area.x; x < area.x + area.width; x += 2) {
        const idx = y * width + x
        if (!(histUpMask[idx] || histDownMask[idx])) continue
        if (x < mid) left++; else right++
      }
    }
    if (right > left * 1.2) histDirection = 'increasing'
    else if (right < left * 0.8) histDirection = 'decreasing'
    else histDirection = 'flat'
  }

  const lineDetected = macdSample.points.length >= 10
  const signalDetected = sigSample.points.length >= 10
  const detected = lineDetected || signalDetected || histogramDetected
  let status: IndicatorRecognitionStatus = 'NAO_IDENTIFICADO'
  if ((lineDetected && signalDetected) || (lineDetected && histogramDetected) || (signalDetected && histogramDetected)) status = 'IDENTIFICADO'
  else if (detected) status = 'PARCIAL'

  const notes: string[] = []
  if (lineDetected) notes.push(`Linha MACD detectada (${macdSample.points.length} pts, cont. ${macdSample.continuity.toFixed(0)}%).`)
  if (signalDetected) notes.push(`Linha de sinal detectada (${sigSample.points.length} pts, cont. ${sigSample.continuity.toFixed(0)}%).`)
  if (histogramDetected) notes.push(`Histograma detectado (up=${histUp}, down=${histDown}, direÃ§Ã£o ${histDirection}).`)
  if (!detected) notes.push('MACD nÃ£o identificado visualmente no painel.')

  return { detected, lineDetected, signalDetected, histogramDetected, histogramDirection: histDirection, crossover: cross.cross, status, notes }
}

function detectStochasticVisual(
  width: number,
  height: number,
  image: Uint8ClampedArray,
  area: Area,
  matchers: Record<string, ColorMatcher>
): VisualIndicatorRecognition['stochasticVisual'] {
  const kMask = makeMask(width, height, image, (rgb) => matchers.stochK(rgb), area)
  const dMask = makeMask(width, height, image, (rgb) => matchers.stochD(rgb), area)
  // reference levels (reuse RSI-like detection? stoch uses 20/80 similar)
  const obMask = makeMask(width, height, image, (rgb) => matchers.rsiOb(rgb), area)
  const osMask = makeMask(width, height, image, (rgb) => matchers.rsiOs(rgb), area)

  const kSample = sampleLineFromMask(kMask, width, height, area, { maxJump: Math.max(10, Math.round(area.height * 0.25)) })
  const dSample = sampleLineFromMask(dMask, width, height, area, { maxJump: Math.max(10, Math.round(area.height * 0.25)) })
  const obSample = sampleLineFromMask(obMask, width, height, area, { maxJump: 6 })
  const osSample = sampleLineFromMask(osMask, width, height, area, { maxJump: 6 })

  const kDetected = kSample.points.length >= 10
  const dDetected = dSample.points.length >= 10
  const detected = kDetected || dDetected

  let position: 'above_80' | 'near_80' | 'between' | 'near_20' | 'below_20' | 'unknown' = 'unknown'
  const yLast = kSample.points[kSample.points.length - 1]?.y
  const obY = obSample.points.length >= 8 ? obSample.meanY : null
  const osY = osSample.points.length >= 8 ? osSample.meanY : null
  if (yLast != null && obY != null && osY != null) {
    const range = Math.max(1, osY - obY)
    const near = range * 0.12
    if (yLast < obY - near) position = 'above_80'
    else if (Math.abs(yLast - obY) <= near) position = 'near_80'
    else if (yLast > osY + near) position = 'below_20'
    else if (Math.abs(yLast - osY) <= near) position = 'near_20'
    else position = 'between'
  }

  const cross = detectCrossWithWindow(kDetected ? kSample : null, dDetected ? dSample : null, 6)
  let status: IndicatorRecognitionStatus = 'NAO_IDENTIFICADO'
  if (kDetected && dDetected) status = 'IDENTIFICADO'
  else if (detected) status = 'PARCIAL'

  const notes: string[] = []
  if (kDetected) notes.push(`%K detectado (${kSample.points.length} pts).`)
  if (dDetected) notes.push(`%D detectado (${dSample.points.length} pts).`)
  if (!detected) notes.push('EstocÃ¡stico nÃ£o identificado visualmente.')
  if (position !== 'unknown') notes.push(`PosiÃ§Ã£o visual aproximada: ${position}.`)

  return { detected, kDetected, dDetected, position, crossover: cross.cross, status, notes }
}

function detectVwapVisual(
  width: number,
  height: number,
  image: Uint8ClampedArray,
  mainArea: Area,
  matchers: Record<string, ColorMatcher>,
  extraction: ChartExtraction
): VisualIndicatorRecognition['vwapVisual'] {
  const mask = makeMask(width, height, image, (rgb) => matchers.vwap(rgb), mainArea)
  const sample = sampleLineFromMask(mask, width, height, mainArea, { maxJump: Math.max(10, Math.round(mainArea.height * 0.05)) })
  const detected = sample.points.length >= 12 && sample.continuity >= 18
  const status: IndicatorRecognitionStatus = detected && sample.continuity >= 35 ? 'IDENTIFICADO' : detected ? 'PARCIAL' : 'NAO_IDENTIFICADO'
  const slope = slopeLabel(sample.slope)
  let priceAbove: boolean | null = null
  const lastCandle = extraction.candles[extraction.candles.length - 1]
  if (lastCandle && sample.lastY != null) {
    const lastCloseY = yFromPrice(lastCandle.close, extraction.priceMin, extraction.priceMax, mainArea)
    priceAbove = lastCloseY < sample.lastY
  }
  const notes: string[] = []
  if (detected) notes.push(`VWAP detectado (${sample.points.length} pts, cont. ${sample.continuity.toFixed(0)}%).`)
  else notes.push('VWAP nÃ£o identificado visualmente.')
  return { detected, slope, priceAbove, status, notes }
}


// ---------- main recognition ----------

function detectCross(a: LineSample | null, b: LineSample | null): { cross: 'bullish' | 'bearish' | 'none' | null; index: number | null } {
  const r = detectCrossWithWindow(a, b, 8)
  return { cross: r.cross, index: r.index }
}

export function recognizeVisualIndicatorsFromPixels(
  width: number,
  height: number,
  data: Uint8ClampedArray,
  extraction: ChartExtraction,
  options?: ColorRecognitionOptions
): VisualIndicatorRecognition {
  const mode: RecognitionMode = options?.mode ?? 'hybrid'
  const requestedPlatform = options?.platform ?? 'auto'
  const earlyPlatform: ChartPlatform = requestedPlatform === 'auto' ? 'iq_option' : requestedPlatform
  // Imagem rejeitada pela extração (não-gráfico, sem candles): não faz sentido reconhecer
  // indicadores por cor em texto/UI; devolve reconhecimento vazio e explicita o motivo.
  if (!extraction || !extraction.ok || !Array.isArray(extraction.candles) || extraction.candles.length === 0) {
    const reason = extraction?.visionMeta?.rejectedReason || extraction?.qualityIssues?.[0] || 'Nenhum candle válido extraído da imagem.'
    const base = unavailableRecognition(`Reconhecimento de indicadores não aplicado: ${reason}`, earlyPlatform, mode)
    return { ...base, notes: [`Extração rejeitada: ${reason}`] }
  }
  const mainArea = extraction.chartArea ?? { x: Math.round(width * 0.04), y: Math.round(height * 0.1), width: Math.round(width * 0.9), height: Math.round(height * 0.72) }

  // 2.1 platform detection
  const auto = detectPlatform(width, height, data, mainArea)
  const platformUsed: ChartPlatform = requestedPlatform === 'auto'
    ? (auto.detected !== 'unknown' ? auto.detected : 'iq_option')
    : requestedPlatform
  const platformAutoDetected = requestedPlatform === 'auto'
  const palette = PALETTES[platformUsed]
  const matchers = buildMatchers(palette)

  // 2.2 legend
  const legend = buildLegendMap(width, height, data, mainArea, palette, options)

  // 2.3 panels — fallback do RSI sempre ABAIXO do gráfico principal (nunca dentro dele).
  const belowChartY = clamp(mainArea.y + mainArea.height + 4, 0, Math.max(0, height - 24))
  const fallbackRsiHeight = Math.max(10, Math.min(Math.floor(height * 0.22), height - belowChartY))
  const rsiAreaDetected = detectRsiPanelArea(width, height, data, mainArea, matchers)
  const rsiArea = rsiAreaDetected ?? {
    x: mainArea.x,
    y: belowChartY,
    width: mainArea.width,
    height: fallbackRsiHeight,
  }
  const macdArea = detectMacdPanelArea(width, height, data, mainArea, matchers, rsiArea)
  const stochArea = detectStochPanelArea(width, height, data, mainArea, matchers, [rsiArea, ...(macdArea ? [macdArea] : [])].filter(Boolean) as Area[])
  const volumeArea = detectVolumePanelArea(width, height, data, mainArea, matchers, [rsiArea, ...(macdArea ? [macdArea] : []), ...(stochArea ? [stochArea] : [])].filter(Boolean) as Area[])
  const panels = buildPanels(mainArea, rsiArea, macdArea, stochArea, volumeArea)

  const warnings: string[] = []
  const notes: string[] = []
  notes.push('Reconhecimento baseado em cor + posiÃ§Ã£o + continuidade + geometria (e legenda quando disponÃ­vel).')
  if (platformAutoDetected) notes.push(`Plataforma detectada automaticamente: ${palette.label}${auto.detected === 'unknown' ? ' (fallback IQ Option por baixa confianÃ§a)' : ''}.`)
  else notes.push(`Plataforma selecionada manualmente: ${palette.label}.`)
  notes.push(`Tema detectado: ${auto.theme}.`)
  if (legend.detected) notes.push('Legenda detectada: associaÃ§Ã£o cor+legenda aplicada com prioridade.')
  else notes.push('Sem legenda textual confirmada: usando heurÃ­stica de cor/posiÃ§Ã£o.')

  // EMA masks in main chart
  const ema20Mask = makeMask(width, height, data, (rgb) => matchers.ema20(rgb), mainArea)
  const ema50Mask = makeMask(width, height, data, (rgb) => matchers.ema50(rgb), mainArea)
  const ema100Mask = makeMask(width, height, data, (rgb) => matchers.ema100(rgb), mainArea)
  const ema200Mask = makeMask(width, height, data, (rgb) => matchers.ema200(rgb), mainArea)

  const rawEma20Sample = sampleLineFromMaskWithColor(data, ema20Mask, width, height, mainArea, { maxJump: Math.max(14, Math.round(mainArea.height * 0.06)) })
  const rawEma50Sample = sampleLineFromMaskWithColor(data, ema50Mask, width, height, mainArea, { maxJump: Math.max(14, Math.round(mainArea.height * 0.06)) })
  const rawEma100Sample = sampleLineFromMaskWithColor(data, ema100Mask, width, height, mainArea, { maxJump: Math.max(14, Math.round(mainArea.height * 0.06)) })
  const ema20Sample = isFlatPriceLikeLine(rawEma20Sample, mainArea) ? emptyLineSample() : rawEma20Sample
  const ema50Sample = isFlatPriceLikeLine(rawEma50Sample, mainArea) ? emptyLineSample() : rawEma50Sample
  const ema100Sample = isFlatPriceLikeLine(rawEma100Sample, mainArea) ? emptyLineSample() : rawEma100Sample

  const ema200Sample = sampleLineFromMaskWithColor(data, ema200Mask, width, height, mainArea, { maxJump: Math.max(10, Math.round(mainArea.height * 0.04)), minPixelsPerColumn: 1 })

  // 2.4 EMA200 ambiguity / grid check
  const grid = detectGridPattern(width, height, data, mainArea)
  const ema200Single = isSingleLinePattern(ema200Sample, mainArea)
  const ema200Ambiguous = !ema200Single.ok || (grid.isGridLike && ema200Sample.continuity < 75)
  const ema200Candidate = ema200Ambiguous && ema200Sample.points.length >= 20 && ema200Sample.continuity >= 25 && ema200Sample.verticalSpread <= Math.max(4, mainArea.height * 0.02)
  if (grid.isGridLike) warnings.push(`EMA200: ${grid.reason}`)
  if (ema200Sample.points.length > 0) notes.push(`EMA200: ${ema200Single.reason}`)

  // Bollinger cyan bands
  const bbMask = makeMask(width, height, data, (rgb) => matchers.bb(rgb), mainArea)
  const bbGrayMask = makeMask(width, height, data, (rgb) => matchers.bbMiddle(rgb), mainArea)
  const bbBands = splitMaskByHorizontalBands(bbMask, width, height, mainArea, 4)
  let upperBand: { yMin: number; yMax: number } | null = null
  let lowerBand: { yMin: number; yMax: number } | null = null
  if (bbBands.length >= 2) {
    const sortedByStrength = [...bbBands].sort((a, b) => b.pixelCount - a.pixelCount).slice(0, 3)
    const sortedByPos = [...sortedByStrength].sort((a, b) => a.yMin - b.yMin)
    upperBand = { yMin: sortedByPos[0].yMin, yMax: sortedByPos[0].yMax }
    lowerBand = { yMin: sortedByPos[sortedByPos.length - 1].yMin, yMax: sortedByPos[sortedByPos.length - 1].yMax }
  } else if (bbBands.length === 1) {
    upperBand = { yMin: bbBands[0].yMin, yMax: bbBands[0].yMax }
  }

  const bbUpperSample = upperBand ? sampleLineFromMaskWithColor(data, bbMask, width, height, mainArea, { band: upperBand, maxJump: 10 }) : null
  const bbLowerSample = lowerBand ? sampleLineFromMaskWithColor(data, bbMask, width, height, mainArea, { band: lowerBand, maxJump: 10 }) : null
  const middleBandArea = upperBand && lowerBand
    ? { yMin: upperBand.yMax + 2, yMax: Math.max(upperBand.yMax + 3, lowerBand.yMin - 2) }
    : undefined
  const bbMiddleSample = sampleLineFromMaskWithColor(data, bbGrayMask, width, height, mainArea, { band: middleBandArea, maxJump: 10, minPixelsPerColumn: 1 })

  // RSI panel lines (2.3: RSI only in RSI panel)
  const rsiMask = makeMask(width, height, data, (rgb) => matchers.rsi(rgb), rsiArea)
  const rsiObMask = makeMask(width, height, data, (rgb) => matchers.rsiOb(rgb), rsiArea)
  const rsiOsMask = makeMask(width, height, data, (rgb) => matchers.rsiOs(rgb), rsiArea)
  const rsiSample = sampleLineFromMaskWithColor(data, rsiMask, width, height, rsiArea, { maxJump: Math.max(10, Math.round(rsiArea.height * 0.25)), minPixelsPerColumn: 1 })
  const rsiObSample = sampleLineFromMaskWithColor(data, rsiObMask, width, height, rsiArea, { maxJump: 6, minPixelsPerColumn: 1 })
  const rsiOsSample = sampleLineFromMaskWithColor(data, rsiOsMask, width, height, rsiArea, { maxJump: 6, minPixelsPerColumn: 1 })

  // Build indicator results
  const indicators: RecognizedIndicatorLine[] = []

  indicators.push(buildIndicatorLine({
    name: 'EMA 20', indicator: 'EMA20', expectedColor: rgbToHex(palette.ema20) || '#FFD700', detectedColor: rgbToHex(ema20Sample.colorSample), region: 'main_chart',
    sample: ema20Sample.points.length ? ema20Sample : null,
    extraNotes: ['Cor alvo EMA20 + linha contÃ­nua no grÃ¡fico principal.'],
    legendMatch: legendMatchFor('EMA20', legend),
    inExpectedPanel: true,
  }))
  indicators.push(buildIndicatorLine({
    name: 'EMA 50', indicator: 'EMA50', expectedColor: rgbToHex(palette.ema50) || '#00BFFF', detectedColor: rgbToHex(ema50Sample.colorSample), region: 'main_chart',
    sample: ema50Sample.points.length ? ema50Sample : null,
    extraNotes: ['Cor alvo EMA50 + linha contÃ­nua no grÃ¡fico principal.'],
    legendMatch: legendMatchFor('EMA50', legend),
    inExpectedPanel: true,
  }))
  indicators.push(buildIndicatorLine({
    name: 'EMA 100', indicator: 'EMA100', expectedColor: rgbToHex(palette.ema100) || '#FF8C00', detectedColor: rgbToHex(ema100Sample.colorSample), region: 'main_chart',
    sample: ema100Sample.points.length ? ema100Sample : null,
    extraNotes: ['Cor alvo EMA100 + linha contÃ­nua no grÃ¡fico principal.'],
    legendMatch: legendMatchFor('EMA100', legend),
    inExpectedPanel: true,
  }))

  // 2.4 EMA200 stricter
  const ema200Legend = legendMatchFor('EMA200', legend)
  const ema200ForceStatus: IndicatorRecognitionStatus | undefined = ema200Sample.points.length
    ? (ema200Ambiguous && !ema200Legend.matched ? (ema200Candidate ? 'PARCIAL' : 'NAO_IDENTIFICADO') : undefined)
    : 'NAO_IDENTIFICADO'
  indicators.push(buildIndicatorLine({
    name: 'EMA 200', indicator: 'EMA200', expectedColor: rgbToHex(palette.ema200) || '#FFFFFF', detectedColor: rgbToHex(ema200Sample.colorSample), region: 'main_chart',
    sample: ema200Sample.points.length ? ema200Sample : null,
    extraNotes: [
      'Linha branca/clara Ã© ambÃ­gua (pode confundir com grade/eixo).',
      ema200Single.reason,
      grid.reason,
      ema200Legend.matched ? 'Legenda confirmou EMA200.' : 'Sem confirmaÃ§Ã£o por legenda para EMA200.',
    ],
    legendMatch: ema200Legend,
    ambiguous: ema200Ambiguous,
    candidate: ema200Candidate,
    forceStatus: ema200ForceStatus,
    inExpectedPanel: true,
  }))

  // BB
  const bbUpperOk = !!bbUpperSample && bbUpperSample.points.length >= 10
  const bbLowerOk = !!bbLowerSample && bbLowerSample.points.length >= 10 && lowerBand !== upperBand
  const bbMiddleOk = !!bbMiddleSample && bbMiddleSample.points.length >= 10
  if (bbBands.length === 1) warnings.push('Apenas uma faixa da cor de Bollinger detectada; bandas superior/inferior podem estar parciais/ambÃ­guas.')
  if (bbBands.length === 0) warnings.push('Nenhuma banda de Bollinger detectada com a paleta atual.')

  const bbLegend = legendMatchFor('BB_UPPER', legend)
  indicators.push(buildIndicatorLine({ name: 'Bollinger Superior', indicator: 'BB_UPPER', expectedColor: rgbToHex(palette.bb) || '#00E5FF', detectedColor: rgbToHex(bbUpperSample?.colorSample ?? null), region: 'main_chart', sample: bbUpperOk ? bbUpperSample : null, extraNotes: ['Linha superior da banda (cor + posiÃ§Ã£o geomÃ©trica + continuidade).'], legendMatch: bbLegend, inExpectedPanel: true }))
  indicators.push(buildIndicatorLine({ name: 'Bollinger MÃ©dia', indicator: 'BB_MIDDLE', expectedColor: rgbToHex(palette.bbMiddle) || '#A0A0A0', detectedColor: rgbToHex(bbMiddleSample?.colorSample ?? null), region: 'main_chart', sample: bbMiddleOk ? bbMiddleSample : null, extraNotes: ['Linha mÃ©dia (posiÃ§Ã£o entre bandas quando disponÃ­vel).'], legendMatch: bbLegend, inExpectedPanel: true }))
  indicators.push(buildIndicatorLine({ name: 'Bollinger Inferior', indicator: 'BB_LOWER', expectedColor: rgbToHex(palette.bb) || '#00E5FF', detectedColor: rgbToHex(bbLowerSample?.colorSample ?? null), region: 'main_chart', sample: bbLowerOk ? bbLowerSample : null, extraNotes: ['Linha inferior da banda (cor + posiÃ§Ã£o geomÃ©trica + continuidade).'], legendMatch: bbLegend, inExpectedPanel: true }))

  // RSI line/levels (only in RSI panel)
  const rsiDetected = hasPanelLineGeometry(rsiSample, rsiArea)
  const rsiObDetected = hasPanelLineGeometry(rsiObSample, rsiArea)
  const rsiOsDetected = hasPanelLineGeometry(rsiOsSample, rsiArea)
  const rsiLegend = legendMatchFor('RSI', legend)
  indicators.push(buildIndicatorLine({ name: 'RSI (linha)', indicator: 'RSI', expectedColor: rgbToHex(palette.rsi) || '#C084FC', detectedColor: rgbToHex(rsiSample.colorSample), region: 'rsi_panel', sample: rsiDetected ? rsiSample : null, extraNotes: ['Linha RSI detectada apenas dentro do painel RSI (painel inferior).'], legendMatch: rsiLegend, inExpectedPanel: true, panelId: 'rsi_panel' }))
  indicators.push(buildIndicatorLine({ name: 'RSI Sobrecompra (70)', indicator: 'RSI_OB', expectedColor: rgbToHex(palette.rsiOb) || '#FF5252', detectedColor: rgbToHex(rsiObSample.colorSample), region: 'rsi_panel', sample: rsiObDetected ? rsiObSample : null, extraNotes: ['Linha de referÃªncia 70 (painel RSI).'], legendMatch: rsiLegend, inExpectedPanel: true, panelId: 'rsi_panel' }))
  indicators.push(buildIndicatorLine({ name: 'RSI Sobrevenda (30)', indicator: 'RSI_OS', expectedColor: rgbToHex(palette.rsiOs) || '#00C853', detectedColor: rgbToHex(rsiOsSample.colorSample), region: 'rsi_panel', sample: rsiOsDetected ? rsiOsSample : null, extraNotes: ['Linha de referÃªncia 30 (painel RSI).'], legendMatch: rsiLegend, inExpectedPanel: true, panelId: 'rsi_panel' }))


  // 2.6 MACD visual (only in MACD panel when detected)
  const macdVisual: NonNullable<VisualIndicatorRecognition['macdVisual']> = (macdArea ? detectMacdVisual(width, height, data, macdArea, matchers) : { detected: false, lineDetected: false, signalDetected: false, histogramDetected: false, histogramDirection: 'unknown' as const, crossover: null, status: 'NAO_IDENTIFICADO' as const, notes: ['Painel MACD nÃ£o detectado.'] }) as NonNullable<VisualIndicatorRecognition['macdVisual']>
  if (macdArea) {
    const macdLegend = legendMatchFor('MACD_LINE', legend)
    // Add line indicators to list for transparency
    const macdLineMask = makeMask(width, height, data, (rgb) => matchers.macdLine(rgb), macdArea)
    const macdSigMask = makeMask(width, height, data, (rgb) => matchers.macdSignal(rgb), macdArea)
    const macdLineSample = sampleLineFromMaskWithColor(data, macdLineMask, width, height, macdArea, { maxJump: Math.max(8, Math.round(macdArea.height * 0.2)) })
    const macdSigSample = sampleLineFromMaskWithColor(data, macdSigMask, width, height, macdArea, { maxJump: Math.max(8, Math.round(macdArea.height * 0.2)) })
    const macdCross = detectCrossWithWindow(macdLineSample.points.length ? macdLineSample : null, macdSigSample.points.length ? macdSigSample : null, 6)
    indicators.push(buildIndicatorLine({ name: 'MACD Linha', indicator: 'MACD_LINE', expectedColor: rgbToHex(palette.macdLine) || '#00BCD4', detectedColor: rgbToHex(macdLineSample.colorSample), region: 'macd_panel', sample: macdLineSample.points.length >= 8 ? macdLineSample : null, extraNotes: ['Detectado apenas no painel MACD.'], legendMatch: macdLegend, inExpectedPanel: true, panelId: 'macd_panel', crossingIndex: macdCross.index }))
    indicators.push(buildIndicatorLine({ name: 'MACD Sinal', indicator: 'MACD_SIGNAL', expectedColor: rgbToHex(palette.macdSignal) || '#FF9800', detectedColor: rgbToHex(macdSigSample.colorSample), region: 'macd_panel', sample: macdSigSample.points.length >= 8 ? macdSigSample : null, extraNotes: ['Detectado apenas no painel MACD.'], legendMatch: macdLegend, inExpectedPanel: true, panelId: 'macd_panel', crossingIndex: macdCross.index }))
    // Histogram as indicator status (no line sample)
    indicators.push({
      name: 'MACD Histograma',
      indicator: 'MACD_HIST',
      expectedColor: `${rgbToHex(palette.macdHistUp) || '#26A69A'}/${rgbToHex(palette.macdHistDown) || '#EF5350'}`,
      detectedColor: macdVisual.histogramDetected ? (rgbToHex(palette.macdHistUp) || '#26A69A') : null,
      region: 'macd_panel',
      continuity: macdVisual.histogramDetected ? 60 : 0,
      quality: macdVisual.histogramDetected ? 60 : 0,
      status: macdVisual.histogramDetected ? 'PARCIAL' : 'NAO_IDENTIFICADO',
      pointsCount: macdVisual.histogramDetected ? 1 : 0,
      slope: null,
      yMean: null,
      yLast: null,
      notes: macdVisual.notes,
      confidenceReasons: [
        { factor: 'color', impact: macdVisual.histogramDetected ? 20 : -10, detail: macdVisual.histogramDetected ? 'Barras de histograma detectadas por cor.' : 'Histograma nÃ£o detectado.' },
        { factor: 'panel', impact: 10, detail: 'AnÃ¡lise restrita ao painel MACD.' },
      ],
      legendMatch: macdLegend,
      ambiguous: false,
      candidate: macdVisual.histogramDetected,
      panelId: 'macd_panel',
    })
  } else {
    indicators.push(buildIndicatorLine({ name: 'MACD Linha', indicator: 'MACD_LINE', expectedColor: rgbToHex(palette.macdLine) || '#00BCD4', detectedColor: null, region: 'macd_panel', sample: null, extraNotes: ['Painel MACD nÃ£o detectado.'], inExpectedPanel: false }))
    indicators.push(buildIndicatorLine({ name: 'MACD Sinal', indicator: 'MACD_SIGNAL', expectedColor: rgbToHex(palette.macdSignal) || '#FF9800', detectedColor: null, region: 'macd_panel', sample: null, extraNotes: ['Painel MACD nÃ£o detectado.'], inExpectedPanel: false }))
    indicators.push(buildIndicatorLine({ name: 'MACD Histograma', indicator: 'MACD_HIST', expectedColor: `${rgbToHex(palette.macdHistUp) || '#26A69A'}/${rgbToHex(palette.macdHistDown) || '#EF5350'}`, detectedColor: null, region: 'macd_panel', sample: null, extraNotes: ['Painel MACD nÃ£o detectado.'], inExpectedPanel: false }))
  }

  // 2.6 Stochastic visual
  const stochasticVisual: NonNullable<VisualIndicatorRecognition['stochasticVisual']> = (stochArea ? detectStochasticVisual(width, height, data, stochArea, matchers) : { detected: false, kDetected: false, dDetected: false, position: 'unknown' as const, crossover: null, status: 'NAO_IDENTIFICADO' as const, notes: ['Painel Estocástico não detectado.'] }) as NonNullable<VisualIndicatorRecognition['stochasticVisual']>
  if (stochArea) {
    const stochLegend = legendMatchFor('STOCH_K', legend)
    const kMask = makeMask(width, height, data, (rgb) => matchers.stochK(rgb), stochArea)
    const dMask = makeMask(width, height, data, (rgb) => matchers.stochD(rgb), stochArea)
    const kSample = sampleLineFromMaskWithColor(data, kMask, width, height, stochArea, { maxJump: Math.max(8, Math.round(stochArea.height * 0.25)) })
    const dSample = sampleLineFromMaskWithColor(data, dMask, width, height, stochArea, { maxJump: Math.max(8, Math.round(stochArea.height * 0.25)) })
    indicators.push(buildIndicatorLine({ name: 'EstocÃ¡stico %K', indicator: 'STOCH_K', expectedColor: rgbToHex(palette.stochK) || '#2196F3', detectedColor: rgbToHex(kSample.colorSample), region: 'stoch_panel', sample: kSample.points.length >= 8 ? kSample : null, extraNotes: ['Detectado apenas no painel estocÃ¡stico.'], legendMatch: stochLegend, inExpectedPanel: true, panelId: 'stoch_panel' }))
    indicators.push(buildIndicatorLine({ name: 'EstocÃ¡stico %D', indicator: 'STOCH_D', expectedColor: rgbToHex(palette.stochD) || '#FF9800', detectedColor: rgbToHex(dSample.colorSample), region: 'stoch_panel', sample: dSample.points.length >= 8 ? dSample : null, extraNotes: ['Detectado apenas no painel estocÃ¡stico.'], legendMatch: stochLegend, inExpectedPanel: true, panelId: 'stoch_panel' }))
  } else {
    indicators.push(buildIndicatorLine({ name: 'EstocÃ¡stico %K', indicator: 'STOCH_K', expectedColor: rgbToHex(palette.stochK) || '#2196F3', detectedColor: null, region: 'stoch_panel', sample: null, extraNotes: ['Painel estocÃ¡stico nÃ£o detectado.'], inExpectedPanel: false }))
    indicators.push(buildIndicatorLine({ name: 'EstocÃ¡stico %D', indicator: 'STOCH_D', expectedColor: rgbToHex(palette.stochD) || '#FF9800', detectedColor: null, region: 'stoch_panel', sample: null, extraNotes: ['Painel estocÃ¡stico nÃ£o detectado.'], inExpectedPanel: false }))
  }

  // 2.6 Volume bars — somente em painel dedicado abaixo do gráfico (sem fallback dentro do preço)
  const volumeInfo = volumeArea
    ? detectVolumeBars(width, height, data, volumeArea, matchers)
    : { bars: 0, dominant: 'unknown' as const, increasing: null, status: 'NAO_IDENTIFICADO' as const, notes: ['Painel de volume dedicado não identificado abaixo do gráfico; leitura de volume indisponível.'] }
  indicators.push({
    name: 'Volume (barras)',
    indicator: 'VOLUME_BARS',
    expectedColor: `${rgbToHex(palette.volumeUp) || '#26A69A'}/${rgbToHex(palette.volumeDown) || '#EF5350'}`,
    detectedColor: volumeInfo.bars > 0 ? (volumeInfo.dominant === 'red' ? rgbToHex(palette.volumeDown) : rgbToHex(palette.volumeUp)) : null,
    region: 'volume_panel',
    continuity: clamp(Math.round(volumeInfo.bars * 5), 0, 100),
    quality: volumeInfo.bars >= 10 ? 65 : volumeInfo.bars >= 4 ? 40 : 0,
    status: volumeInfo.status,
    pointsCount: volumeInfo.bars,
    slope: null,
    yMean: null,
    yLast: null,
    notes: volumeInfo.notes,
    confidenceReasons: [
      { factor: 'color', impact: volumeInfo.bars > 0 ? 20 : -10, detail: volumeInfo.bars > 0 ? 'Barras coloridas de volume detectadas.' : 'Sem barras de volume detectadas.' },
      { factor: 'position', impact: volumeArea ? 10 : 0, detail: volumeArea ? 'Painel de volume dedicado identificado abaixo do gráfico.' : 'Sem painel de volume dedicado abaixo do gráfico.' },
    ],
    legendMatch: { matched: false },
    ambiguous: false,
    candidate: false,
    panelId: volumeArea ? 'volume_panel' : null,
  })
  const volumeVisual: VisualIndicatorRecognition['volumeVisual'] = {
    detected: volumeInfo.bars > 0,
    barsDetected: volumeInfo.bars,
    dominantColor: volumeInfo.dominant,
    increasing: volumeInfo.increasing,
    status: volumeInfo.status,
    notes: volumeInfo.notes,
  }

  // 2.6 VWAP
  const vwapVisual: NonNullable<VisualIndicatorRecognition['vwapVisual']> = detectVwapVisual(width, height, data, mainArea, matchers, extraction) as NonNullable<VisualIndicatorRecognition['vwapVisual']>
  const vwapMask = makeMask(width, height, data, (rgb) => matchers.vwap(rgb), mainArea)
  const vwapSample = sampleLineFromMaskWithColor(data, vwapMask, width, height, mainArea, { maxJump: Math.max(10, Math.round(mainArea.height * 0.05)) })
  indicators.push(buildIndicatorLine({ name: 'VWAP', indicator: 'VWAP', expectedColor: rgbToHex(palette.vwap) || '#9C27B0', detectedColor: rgbToHex(vwapSample.colorSample), region: 'main_chart', sample: vwapSample.points.length >= 10 ? vwapSample : null, extraNotes: vwapVisual.notes, legendMatch: legendMatchFor('VWAP', legend), inExpectedPanel: true }))

  // EMA relations (with 2.5 crossing window)
  const ema20 = indicators.find(i => i.indicator === 'EMA20')
  const ema50 = indicators.find(i => i.indicator === 'EMA50')
  const ema100 = indicators.find(i => i.indicator === 'EMA100')
  const lastCandle = extraction.candles[extraction.candles.length - 1]
  const lastCandleY = lastCandle ? yFromPrice(lastCandle.close, extraction.priceMin, extraction.priceMax, mainArea) : null

  // Apenas indicadores efetivamente reconhecidos (status != NAO_IDENTIFICADO) entram nas relações.
  const ema20Ok = !!ema20 && ema20.status !== 'NAO_IDENTIFICADO'
  const ema50Ok = !!ema50 && ema50.status !== 'NAO_IDENTIFICADO'
  const ema100Ok = !!ema100 && ema100.status !== 'NAO_IDENTIFICADO'
  const cross20_50 = ema20Ok && ema50Ok ? detectCross(ema20Sample, ema50Sample) : { cross: null, index: null }
  const cross50_100 = ema50Ok && ema100Ok ? detectCross(ema50Sample, ema100Sample) : { cross: null, index: null }

  // store crossing indices on the indicators
  if (ema20 && cross20_50.index != null) ema20.crossingIndex = cross20_50.index
  if (ema50 && cross50_100.index != null) ema50.crossingIndex = cross50_100.index

  const ema20Y = ema20Ok ? (ema20?.yLast ?? null) : null
  const ema50Y = ema50Ok ? (ema50?.yLast ?? null) : null
  const ema100Y = ema100Ok ? (ema100?.yLast ?? null) : null
  const emaAlignment = {
    ema20AboveEma50: (ema20Y != null && ema50Y != null) ? ema20Y < ema50Y : null,
    ema20AboveEma100: (ema20Y != null && ema100Y != null) ? ema20Y < ema100Y : null,
    ema50AboveEma100: (ema50Y != null && ema100Y != null) ? ema50Y < ema100Y : null,
    priceAboveEma20: (lastCandleY != null && ema20Y != null) ? lastCandleY < ema20Y : null,
    priceAboveEma50: (lastCandleY != null && ema50Y != null) ? lastCandleY < ema50Y : null,
    ema20Slope: ema20Ok ? slopeLabel(ema20Sample.slope) : null,
    ema50Slope: ema50Ok ? slopeLabel(ema50Sample.slope) : null,
    ema100Slope: ema100Ok ? slopeLabel(ema100Sample.slope) : null,
    separation: computeEmaSeparation(ema20Y, ema50Y, ema100Y, mainArea.height),
    cross20_50: cross20_50.cross,
    cross50_100: cross50_100.cross,
    cross20_50Index: cross20_50.index,
    cross50_100Index: cross50_100.index,
  }

  // Bollinger visual relations
  const bbUpperY = bbUpperSample?.lastY ?? null
  const bbLowerY = bbLowerSample?.lastY ?? null
  const lastHighY = lastCandle ? yFromPrice(lastCandle.high, extraction.priceMin, extraction.priceMax, mainArea) : null
  const lastLowY = lastCandle ? yFromPrice(lastCandle.low, extraction.priceMin, extraction.priceMax, mainArea) : null
  const lastCloseY = lastCandle ? yFromPrice(lastCandle.close, extraction.priceMin, extraction.priceMax, mainArea) : null
  const bbRange = (bbUpperY != null && bbLowerY != null) ? Math.abs(bbLowerY - bbUpperY) : null
  const nearTol = bbRange != null ? bbRange * 0.12 : mainArea.height * 0.03

  const rejectionUpper = !!(bbUpperY != null && lastHighY != null && lastCloseY != null && lastHighY <= bbUpperY + nearTol && lastCloseY > bbUpperY + nearTol * 0.6)
  const rejectionLower = !!(bbLowerY != null && lastLowY != null && lastCloseY != null && lastLowY >= bbLowerY - nearTol && lastCloseY < bbLowerY - nearTol * 0.6)
  const priceOutsideUpper = bbUpperY != null && lastCloseY != null ? lastCloseY < bbUpperY - nearTol * 0.2 : null
  const priceOutsideLower = bbLowerY != null && lastCloseY != null ? lastCloseY > bbLowerY + nearTol * 0.2 : null

  const bbWidthSeries = getBandWidthSeries(bbUpperSample, bbLowerSample)
  const squeezeExpansion = classifyBandWidth(bbWidthSeries)

  const bollingerVisual = {
    upperDetected: bbUpperOk,
    middleDetected: bbMiddleOk,
    lowerDetected: bbLowerOk,
    priceNearUpper: bbUpperY != null && lastHighY != null ? lastHighY <= bbUpperY + nearTol : null,
    priceNearLower: bbLowerY != null && lastLowY != null ? lastLowY >= bbLowerY - nearTol : null,
    priceOutsideUpper,
    priceOutsideLower,
    squeeze: squeezeExpansion.squeeze,
    expansion: squeezeExpansion.expansion,
    rejectionUpper,
    rejectionLower,
    walkingUpper: bbUpperY != null && lastCloseY != null ? Math.abs(lastCloseY - bbUpperY) < nearTol && !rejectionUpper : null,
    walkingLower: bbLowerY != null && lastCloseY != null ? Math.abs(lastCloseY - bbLowerY) < nearTol && !rejectionLower : null,
  }

  // RSI visual
  const rsiVisual = computeRsiVisual(rsiSample, rsiObSample, rsiOsSample, rsiArea)

  const recognizedCount = indicators.filter(i => i.status === 'IDENTIFICADO').length
  const partialCount = indicators.filter(i => i.status === 'PARCIAL').length
  const overallQuality = clamp(Math.round(indicators.reduce((s, i) => s + i.quality, 0) / Math.max(1, indicators.length)), 0, 100)

  if (recognizedCount === 0) warnings.push('Nenhum indicador visual foi identificado com seguranÃ§a nesta imagem.')
  if (ema20?.status === 'NAO_IDENTIFICADO' && ema50?.status === 'NAO_IDENTIFICADO') warnings.push('EMAs principais (20/50) nÃ£o identificadas visualmente; tendÃªncia visual por EMA pode ficar indisponÃ­vel.')
  if (!rsiDetected) warnings.push('Linha RSI nÃ£o identificada no painel RSI; leitura visual de RSI ficarÃ¡ indisponÃ­vel.')

  const status: VisualIndicatorRecognition['status'] = recognizedCount > 0 ? (partialCount > 0 || recognizedCount < 3 ? 'partial' : 'ok') : 'unavailable'

  // Só reporta painéis de indicadores que tenham pelo menos uma linha/barra realmente reconhecida
  // (faixas escuras no rodapé/taskbar não devem aparecer como "painel RSI/MACD/Stoch").
  const confirmedPanels = panels.filter((p) => {
    if (p.kind === 'price') return true
    if (p.kind === 'rsi') return rsiDetected || rsiObDetected || rsiOsDetected
    if (p.kind === 'macd') return macdVisual.lineDetected || macdVisual.signalDetected || macdVisual.histogramDetected
    if (p.kind === 'stochastic') return stochasticVisual.kDetected || stochasticVisual.dDetected
    if (p.kind === 'volume') return volumeInfo.bars > 0
    return false
  })

  return {
    engine: 'NEXUS COLOR RECOGNITION ENGINE',
    status,
    overallQuality,
    notes,
    warnings,
    indicators,
    emaAlignment,
    bollingerVisual,
    rsiVisual,
    macdVisual,
    stochasticVisual,
    volumeVisual,
    vwapVisual,
    platformUsed,
    platformDetected: auto.detected,
    platformAutoDetected,
    legend,
    panels: confirmedPanels,
    recognitionMode: mode,
  }
}



function computeEmaSeparation(ema20Y: number | null, ema50Y: number | null, ema100Y: number | null, chartHeight: number): 'wide' | 'moderate' | 'tight' | null {
  const vals = [ema20Y, ema50Y, ema100Y].filter((v): v is number => typeof v === 'number')
  if (vals.length < 2) return null
  const spread = Math.max(...vals) - Math.min(...vals)
  const ratio = spread / Math.max(1, chartHeight)
  if (ratio < 0.02) return 'tight'
  if (ratio < 0.06) return 'moderate'
  return 'wide'
}

function getBandWidthSeries(upper: LineSample | null, lower: LineSample | null): number[] {
  if (!upper || !lower) return []
  const lowerMap = new Map<number, number>()
  for (const p of lower.points) lowerMap.set(p.x, p.y)
  const widths: number[] = []
  for (const p of upper.points) {
    const yl = lowerMap.get(p.x)
    if (yl != null) widths.push(Math.abs(yl - p.y))
  }
  return widths
}

function classifyBandWidth(widths: number[]): { squeeze: boolean | null; expansion: boolean | null } {
  if (widths.length < 10) return { squeeze: null, expansion: null }
  const recent = widths.slice(-10)
  const prev = widths.slice(-30, -10)
  if (prev.length < 5) return { squeeze: null, expansion: null }
  const avgRecent = recent.reduce((a, b) => a + b, 0) / recent.length
  const avgPrev = prev.reduce((a, b) => a + b, 0) / prev.length
  if (avgPrev === 0) return { squeeze: null, expansion: null }
  return {
    squeeze: avgRecent < avgPrev * 0.8,
    expansion: avgRecent > avgPrev * 1.2,
  }
}

function computeRsiVisual(rsi: LineSample, ob: LineSample, os: LineSample, panel: Area): VisualIndicatorRecognition['rsiVisual'] {
  const rsiDetected = hasPanelLineGeometry(rsi, panel)
  const obDetected = hasPanelLineGeometry(ob, panel)
  const osDetected = hasPanelLineGeometry(os, panel)
  if (!rsiDetected) {
    return {
      rsiLineDetected: false,
      overboughtLineDetected: obDetected,
      oversoldLineDetected: osDetected,
      position: 'unknown',
      direction: 'unknown',
      leavingOverbought: null,
      leavingOversold: null,
      valueEstimateAllowed: false,
    }
  }
  const yLast = rsi.points[rsi.points.length - 1]?.y
  const yPrev = rsi.points[Math.max(0, rsi.points.length - 4)]?.y
  const obY = obDetected ? ob.meanY : null
  const osY = osDetected ? os.meanY : null

  let position: VisualIndicatorRecognition['rsiVisual']['position'] = 'unknown'
  if (yLast != null && obY != null && osY != null) {
    const range = Math.max(1, osY - obY)
    const near = range * 0.12
    if (yLast < obY - near) position = 'above_70'
    else if (Math.abs(yLast - obY) <= near) position = 'near_70'
    else if (yLast > osY + near) position = 'below_30'
    else if (Math.abs(yLast - osY) <= near) position = 'near_30'
    else position = 'between'
  } else if (yLast != null && obY != null) {
    const near = Math.max(4, Math.abs((osY ?? (obY + 40)) - obY) * 0.12)
    if (yLast < obY - near) position = 'above_70'
    else if (Math.abs(yLast - obY) <= near) position = 'near_70'
    else position = 'between'
  } else if (yLast != null && osY != null) {
    const near = Math.max(4, Math.abs(osY - (obY ?? (osY - 40))) * 0.12)
    if (yLast > osY + near) position = 'below_30'
    else if (Math.abs(yLast - osY) <= near) position = 'near_30'
    else position = 'between'
  }

  let direction: VisualIndicatorRecognition['rsiVisual']['direction'] = 'unknown'
  if (yLast != null && yPrev != null) {
    const delta = yPrev - yLast
    if (delta > 1.5) direction = 'up'
    else if (delta < -1.5) direction = 'down'
    else direction = 'flat'
  }

  let leavingOverbought: boolean | null = null
  let leavingOversold: boolean | null = null
  if (yLast != null && yPrev != null && obY != null) {
    leavingOverbought = (yPrev <= obY && yLast > obY) || (position === 'near_70' && direction === 'down')
  }
  if (yLast != null && yPrev != null && osY != null) {
    leavingOversold = (yPrev >= osY && yLast < osY) || (position === 'near_30' && direction === 'up')
  }

  return {
    rsiLineDetected: rsiDetected,
    overboughtLineDetected: obDetected,
    oversoldLineDetected: osDetected,
    position,
    direction,
    leavingOverbought,
    leavingOversold,
    valueEstimateAllowed: false,
  }
}

function unavailableRecognition(reason: string, platformUsed: ChartPlatform = 'iq_option', mode: RecognitionMode = 'hybrid'): VisualIndicatorRecognition {
  return {
    engine: 'NEXUS COLOR RECOGNITION ENGINE',
    status: 'unavailable',
    overallQuality: 0,
    notes: [],
    warnings: [reason],
    indicators: [],
    emaAlignment: { ema20AboveEma50: null, ema20AboveEma100: null, ema50AboveEma100: null, priceAboveEma20: null, priceAboveEma50: null, ema20Slope: null, ema50Slope: null, ema100Slope: null, separation: null, cross20_50: null, cross50_100: null, cross20_50Index: null, cross50_100Index: null },
    bollingerVisual: { upperDetected: false, middleDetected: false, lowerDetected: false, priceNearUpper: null, priceNearLower: null, priceOutsideUpper: null, priceOutsideLower: null, squeeze: null, expansion: null, rejectionUpper: null, rejectionLower: null, walkingUpper: null, walkingLower: null },
    rsiVisual: { rsiLineDetected: false, overboughtLineDetected: false, oversoldLineDetected: false, position: 'unknown', direction: 'unknown', leavingOverbought: null, leavingOversold: null, valueEstimateAllowed: false },
    macdVisual: { detected: false, lineDetected: false, signalDetected: false, histogramDetected: false, histogramDirection: 'unknown', crossover: null, status: 'NAO_IDENTIFICADO', notes: [] },
    stochasticVisual: { detected: false, kDetected: false, dDetected: false, position: 'unknown', crossover: null, status: 'NAO_IDENTIFICADO', notes: [] },
    volumeVisual: { detected: false, barsDetected: 0, dominantColor: 'unknown', increasing: null, status: 'NAO_IDENTIFICADO', notes: [] },
    vwapVisual: { detected: false, slope: null, priceAbove: null, status: 'NAO_IDENTIFICADO', notes: [] },
    platformUsed,
    platformDetected: 'unknown',
    platformAutoDetected: true,
    legend: { detected: false, entries: [], notes: [] },
    panels: [],
    recognitionMode: mode,
  }
}

export async function recognizeVisualIndicators(
  dataUrl: string,
  extraction: ChartExtraction,
  options?: ColorRecognitionOptions
): Promise<VisualIndicatorRecognition> {
  const mode = options?.mode ?? 'hybrid'
  const requested = options?.platform ?? 'auto'
  const platformFallback: ChartPlatform = requested === 'auto' ? 'iq_option' : requested
  try {
    const img = await loadImage(dataUrl)
    const width = extraction.imageWidth
    const height = extraction.imageHeight
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    const ctx = canvas.getContext('2d', { willReadFrequently: true })
    if (!ctx) {
      return unavailableRecognition('Canvas 2D indisponÃ­vel para reconhecimento de cores.', platformFallback, mode)
    }
    ctx.drawImage(img, 0, 0, width, height)
    const image = ctx.getImageData(0, 0, width, height)
    return recognizeVisualIndicatorsFromPixels(width, height, image.data, extraction, options)
  } catch (err) {
    return unavailableRecognition(`Falha no reconhecimento visual: ${(err as Error)?.message ?? 'erro desconhecido'}`, platformFallback, mode)
  }
}

export function getPlatformPalette(platform: ChartPlatform): PlatformPalette {
  return PALETTES[platform]
}

export function listSupportedPlatforms(): { id: ChartPlatform; label: string; theme: 'dark' | 'light' }[] {
  return (Object.values(PALETTES) as PlatformPalette[]).map((p) => ({ id: p.platform, label: p.label, theme: p.theme }))
}


