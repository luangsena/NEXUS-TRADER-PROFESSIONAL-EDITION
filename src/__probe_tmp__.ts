// @ts-nocheck
declare const process: any;
import fs from 'node:fs'
import path from 'node:path'
import { extractChartFromImageData } from './lib/engine/vision'
import { recognizeVisualIndicatorsFromPixels } from './lib/engine/colorRecognition'

const items = [
  ['upload_20_sei_1m', 1359, 682],
  ['upload_21_palantir_1m', 1365, 656],
  ['upload_22_tron_1m', 1366, 686],
] as const

for (const [name, w, h] of items) {
  const p = path.resolve(process.cwd(), 'test-charts/real/_rgba', `${name}.rgba`)
  const buf = fs.readFileSync(p)
  const data = new Uint8ClampedArray(buf.buffer, buf.byteOffset, buf.byteLength)
  const ex = extractChartFromImageData(w, h, data)
  const rec = recognizeVisualIndicatorsFromPixels(w, h, data, ex)
  console.log('=== ' + name, w + 'x' + h, 'ok=' + ex.ok, 'q=' + ex.qualityScore, 'candles=' + ex.candles.length, 'area=' + JSON.stringify(ex.chartArea), 'roi=' + ex.visionMeta?.roiSource)
  console.log('vm:', JSON.stringify(ex.visionMeta))
  console.log('indicators:', rec.status, rec.indicators.filter((i: any) => i.status !== 'NAO_IDENTIFICADO').map((i: any) => i.indicator + ':' + i.status).join(','), 'panels=' + rec.panels.map((p: any) => p.kind).join(','))
  console.log('seq:', ex.candles.map((c: any) => c.color === 'green' ? 'G' : c.color === 'red' ? 'R' : 'D').join(''))
  const ax = ex.chartArea?.x ?? 0
  for (const c of ex.candles) {
    const y = (v: number) => (ex.chartArea!.y + (1 - v) * (ex.chartArea!.height - 1)).toFixed(1)
    console.log(`  #${c.index} ${c.color} cx=${(ax + c.x).toFixed(1)} px[${y(c.high)},${y(Math.max(c.open, c.close))},${y(Math.min(c.open, c.close))},${y(c.low)}] forming=${c.possiblyForming}`)
  }
  console.log('notes:', ex.notes.join(' | '))
  console.log('issues:', ex.qualityIssues.join(' | '))
}
