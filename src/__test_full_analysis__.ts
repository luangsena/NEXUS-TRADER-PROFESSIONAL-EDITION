// @ts-nocheck
import fs from 'node:fs'
import path from 'node:path'
import { extractChartFromImageData, buildVisualSpecialist } from './lib/engine/vision'
import { recognizeVisualIndicatorsFromPixels } from './lib/engine/colorRecognition'
import { analyzeTrend } from './lib/engine/trend'
import { analyzeMomentum } from './lib/engine/momentum'
import { analyzeBollinger } from './lib/engine/bollinger'
import { analyzePriceAction } from './lib/engine/priceAction'
import { analyzeStructure } from './lib/engine/structure'
import { analyzeRegime } from './lib/engine/regime'
import { analyzeML } from './lib/engine/ml'
import { buildConsensus } from './lib/engine/consensus'
import { analyzeWithSmolVLM, analyzeWithChronos } from './lib/engine/optionalModels'
import { analyzeMacd } from './lib/engine/macd'
import { analyzeStochastic } from './lib/engine/stochastic'
import { analyzeScalper } from './lib/engine/scalper'
import { analyzeMasterDecision } from './lib/engine/masterDecision'
import { analyzeAdvancedMomentum } from './lib/engine/advancedMomentum'
import { analyzeVolumeFlow } from './lib/engine/volumeFlow'
import { analyzeNextCandle } from './lib/engine/nextCandle'
import type { AnalysisResult, SpecialistResult } from './lib/engine/types'
import { formatNum } from './lib/engine/utils'

type ManifestItem = { file: string; path: string; rgbaPath: string; width: number; height: number; bytes: number }

function dirToSignal(direction: string) {
  if (direction === 'CALL') return 'BUY'
  if (direction === 'PUT') return 'SELL'
  return 'HOLD'
}
function signalToTrend(signal: string): 'ALTA' | 'BAIXA' | 'LATERAL' {
  if (signal === 'BUY') return 'ALTA'
  if (signal === 'SELL') return 'BAIXA'
  return 'LATERAL'
}

async function runOne(item: ManifestItem) {
  const rgba = fs.readFileSync(item.rgbaPath)
  const data = new Uint8ClampedArray(rgba.buffer, rgba.byteOffset, rgba.byteLength)
  const extraction = extractChartFromImageData(item.width, item.height, data)
  const visualRecognition = recognizeVisualIndicatorsFromPixels(item.width, item.height, data, extraction)
  const visualSpecialist = buildVisualSpecialist(extraction, visualRecognition)

  const candles = extraction.candles
  const closes = candles.map(c => c.close)
  const lastClose = closes[closes.length - 1] ?? null

  const trend = analyzeTrend(candles, visualRecognition)
  const momentum = analyzeMomentum(candles, visualRecognition)
  const boll = analyzeBollinger(candles, visualRecognition)
  const advanced = analyzeAdvancedMomentum(candles)
  const macdRes = analyzeMacd(candles)
  const stochRes = analyzeStochastic(candles)
  const pa = analyzePriceAction(candles, visualRecognition)
  const structure = analyzeStructure(candles, visualRecognition)
  const regime = analyzeRegime(candles)
  const flow = analyzeVolumeFlow(candles)
  const scalper = analyzeScalper(candles)
  const master = analyzeMasterDecision(candles)
  const nextCandle = analyzeNextCandle(candles)
  const ml = analyzeML(candles)
  const smolvlm = await analyzeWithSmolVLM('data:image/png;base64,TEST')
  const chronos = await analyzeWithChronos(candles)

  const specialists: SpecialistResult[] = [
    visualSpecialist,
    trend.result,
    momentum.result,
    boll.result,
    advanced.result,
    macdRes.result,
    stochRes.result,
    pa,
    structure.result,
    regime.result,
    flow.result,
    scalper.result,
    master.result,
    nextCandle.result,
    ml,
    smolvlm,
    chronos,
  ]

  const consensus = buildConsensus({
    extraction,
    specialists,
    candles,
    support: structure.support,
    resistance: structure.resistance,
    analysisTime: new Date('2026-12-04T12:00:00-03:00'),
  })

  const signal = consensus.signal
  const trendLabel = signalToTrend(signal)

  return {
    file: item.file,
    extraction: {
      ok: extraction.ok,
      candlesDetected: extraction.candles.length,
      qualityScore: extraction.qualityScore,
      qualityIssues: extraction.qualityIssues,
      timeframe: extraction.timeframe,
      marketType: extraction.marketType,
      scale: extraction.scale,
      chartArea: extraction.chartArea,
      notes: extraction.notes,
    },
    visualRecognition: {
      status: visualRecognition.status,
      overallQuality: visualRecognition.overallQuality,
      indicators: visualRecognition.indicators.map(i => ({ name: i.name, indicator: i.indicator, status: i.status, detectedColor: i.detectedColor, region: i.region, quality: i.quality, continuity: i.continuity, slope: i.slope })),
      warnings: visualRecognition.warnings,
      emaAlignment: visualRecognition.emaAlignment,
      bollingerVisual: visualRecognition.bollingerVisual,
      rsiVisual: visualRecognition.rsiVisual,
    },
    consensus: {
      direction: consensus.direction,
      signal: consensus.signal,
      setupQuality: consensus.setupQuality,
      statisticalProbability: consensus.statisticalProbability,
      confidenceLabel: consensus.confidenceLabel,
      blocked: consensus.blocked,
      blockReasons: consensus.blockReasons,
      reasons: consensus.reasons,
      conflicts: consensus.conflicts,
      agreementCount: consensus.agreementCount,
      totalEvaluated: consensus.totalEvaluated,
      supportScore: consensus.supportScore,
      opposeScore: consensus.opposeScore,
      neutralScore: consensus.neutralScore,
      entryWindow: consensus.entryWindow,
      expirationSuggestion: consensus.expirationSuggestion,
      expirationBasis: consensus.expirationBasis,
      opportunityScore: consensus.opportunityScore,
      signalSpeed: consensus.signalSpeed,
      expirationMinutes: consensus.expirationMinutes,
      expirationSeconds: consensus.expirationSeconds,
      expirationAlt: consensus.expirationAlt,
      aiSummary: consensus.aiSummary,
      entryTimeExact: consensus.entryTimeExact,
      entryTimeBasis: consensus.entryTimeBasis,
      nextCandleDirection: consensus.nextCandleDirection,
      nextCandleConfidence: consensus.nextCandleConfidence,
    },
    nextCandle: nextCandle.projection,
    specialists: specialists.map(s => ({
      id: s.id,
      name: s.name,
      status: s.status,
      direction: s.direction,
      technicalConfidence: s.technicalConfidence,
      dataQuality: s.dataQuality,
      evidences: s.evidences,
      missing: s.missing,
      justification: s.justification,
      meta: s.meta,
    })),
    derived: {
      lastClose,
      trendLabel,
      support: structure.support,
      resistance: structure.resistance,
      ema9: (trend.result.meta as any)?.ema9 ?? null,
      ema20: (trend.result.meta as any)?.ema20 ?? null,
      ema50: (trend.result.meta as any)?.ema50 ?? null,
      rsi14: (momentum.result.meta as any)?.rsi14 ?? null,
      rsi7: (momentum.result.meta as any)?.rsi7 ?? null,
      macdHist: (macdRes.result.meta as any)?.histogram ?? null,
      stochK: (stochRes.result.meta as any)?.k ?? null,
      stochD: (stochRes.result.meta as any)?.d ?? null,
      bbPercentB: (boll.result.meta as any)?.percentB ?? null,
      adx14: (regime.result.meta as any)?.adx14 ?? null,
      atr14: (regime.result.meta as any)?.atr14 ?? null,
      nextCandleDirection: nextCandle.projection.direction,
      nextCandleConfidence: nextCandle.projection.confidence,
      nextCandleMagnitude: nextCandle.projection.magnitude,
    }
  }
}

function toMarkdown(report: any[]): string {
  const lines: string[] = []
  lines.push('# RelatÃ³rio de Testes - Motor de AnÃ¡lise NEXUS (Local Engine)')
  lines.push('')
  lines.push(`Data: ${new Date().toISOString()}`)
  lines.push(`Total de grÃ¡ficos testados: ${report.length}`)
  lines.push('')
  const calls = report.filter(r => r.consensus.direction === 'CALL').length
  const puts = report.filter(r => r.consensus.direction === 'PUT').length
  const waits = report.filter(r => r.consensus.direction === 'WAIT').length
  lines.push(`## Resumo geral`)
  lines.push('')
  lines.push(`- CALL: ${calls}`)
  lines.push(`- PUT: ${puts}`)
  lines.push(`- WAIT: ${waits}`)
  lines.push(`- MÃ©dia de qualidade do setup: ${formatNum(report.reduce((a,r)=>a+r.consensus.setupQuality,0)/report.length,1)}%`)
  lines.push(`- MÃ©dia de oportunidade: ${formatNum(report.reduce((a,r)=>a+r.consensus.opportunityScore,0)/report.length,1)}%`)
  lines.push('')

  for (const r of report) {
    lines.push(`## ${r.file}`)
    lines.push('')
    lines.push(`- **DecisÃ£o:** ${r.consensus.direction} (${r.consensus.signal})`)
    lines.push(`- **Qualidade do setup:** ${r.consensus.setupQuality}%`)
    lines.push(`- **Oportunidade:** ${r.consensus.opportunityScore}%`)
    lines.push(`- **Velocidade:** ${r.consensus.signalSpeed}`)
    lines.push(`- **ExpiraÃ§Ã£o:** ${r.consensus.expirationSuggestion || 'N/D'} ${r.consensus.expirationAlt ? `(alt: ${r.consensus.expirationAlt})` : ''}`)
    lines.push(`- **Entrada sugerida:** ${r.consensus.entryTimeExact || 'N/D'}`)
    lines.push(`- **Bloqueado:** ${r.consensus.blocked ? 'SIM' : 'NÃƒO'}`)
    lines.push(`- **Acordo:** ${r.consensus.agreementCount}/${r.consensus.totalEvaluated} (support ${r.consensus.supportScore} / oppose ${r.consensus.opposeScore} / neutral ${r.consensus.neutralScore})`)
    lines.push(`- **ExtraÃ§Ã£o:** ${r.extraction.candlesDetected} candles | qualidade ${r.extraction.qualityScore}% | timeframe ${r.extraction.timeframe} | market ${r.extraction.marketType}`)
    lines.push(`- **Visual:** status ${r.visualRecognition.status} | qualidade ${r.visualRecognition.overallQuality}% | EMA align ${JSON.stringify(r.visualRecognition.emaAlignment)}`)
    lines.push(`- **Indicadores-chave:** EMA9=${fmt(r.derived.ema9)} EMA20=${fmt(r.derived.ema20)} EMA50=${fmt(r.derived.ema50)} RSI14=${fmt(r.derived.rsi14)} RSI7=${fmt(r.derived.rsi7)} MACD_H=${fmt(r.derived.macdHist)} StochK=${fmt(r.derived.stochK)} StochD=${fmt(r.derived.stochD)} BB%B=${fmt(r.derived.bbPercentB)} ADX=${fmt(r.derived.adx14)} ATR=${fmt(r.derived.atr14)}`)
    lines.push(`- **S/R:** suporte=${r.derived.support ?? 'N/D'} resistÃªncia=${r.derived.resistance ?? 'N/D'}`)
    lines.push('')
    lines.push('### Especialistas')
    for (const s of r.specialists) {
      lines.push(`- **${s.name}** [${s.status}] dir=${s.direction} conf=${s.technicalConfidence}% dq=${s.dataQuality}%`)
      if (s.evidences?.length) {
        for (const e of s.evidences.slice(0, 8)) {
          lines.push(`  - ${e.label}: ${e.value}${e.detail ? ` (${e.detail})` : ''}`)
        }
      }
      if (s.missing?.length) lines.push(`  - missing: ${s.missing.slice(0,3).join(' | ')}`)
      if (s.justification) lines.push(`  - justificativa: ${String(s.justification).slice(0, 280)}`)
    }
    lines.push('')
    lines.push('### Consenso - razÃµes')
    for (const reason of r.consensus.reasons.slice(0, 12)) lines.push(`- ${reason}`)
    if (r.consensus.blockReasons?.length) {
      lines.push('')
      lines.push('### Bloqueios')
      for (const b of r.consensus.blockReasons) lines.push(`- ${b}`)
    }
    if (r.consensus.conflicts?.length) {
      lines.push('')
      lines.push('### Conflitos')
      for (const c of r.consensus.conflicts) lines.push(`- ${c}`)
    }
    lines.push('')
  }
  return lines.join('\n')
}

function fmt(v: any) {
  if (v == null || !Number.isFinite(v)) return 'N/D'
  return Number(v).toFixed(4)
}

async function main() {
  const manifestPath = process.argv[2] || path.resolve('test-charts/_rgba/manifest.json')
  const manifest: ManifestItem[] = JSON.parse(fs.readFileSync(manifestPath, 'utf-8'))
  const report: any[] = []
  for (const item of manifest) {
    console.log(`\n=== TESTANDO ${item.file} ===`)
    try {
      const r = await runOne(item)
      report.push(r)
      console.log(`  -> ${r.consensus.direction} | qualidade ${r.consensus.setupQuality}% | oportunidade ${r.consensus.opportunityScore}% | vel ${r.consensus.signalSpeed}`)
      console.log(`  -> candles ${r.extraction.candlesDetected} | imgQ ${r.extraction.qualityScore}% | bloqueado ${r.consensus.blocked}`)
      console.log(`  -> proximo candle: ${r.nextCandle?.direction} (${r.nextCandle?.confidence}%) ${r.nextCandle?.magnitude || ''}`)
      console.log(`  -> resumo: ${r.consensus.aiSummary}`)
    } catch (e: any) {
      console.error(`  ERRO: ${e?.stack || e?.message || e}`)
      report.push({ file: item.file, error: String(e?.stack || e?.message || e) })
    }
  }

  const outDir = path.dirname(manifestPath)
  fs.writeFileSync(path.join(outDir, 'report.json'), JSON.stringify(report, null, 2), 'utf-8')
  fs.writeFileSync(path.join(outDir, 'report.md'), toMarkdown(report), 'utf-8')

  // console summary table
  console.log('\n\n=== RESUMO FINAL ===')
  for (const r of report) {
    if (r.error) { console.log(`${r.file}\tERRO`); continue }
    console.log(`${r.file}\t${r.consensus.direction}\tQ=${r.consensus.setupQuality}\tOP=${r.consensus.opportunityScore}\tSPD=${r.consensus.signalSpeed}\tCANDLES=${r.extraction.candlesDetected}\tBLOCK=${r.consensus.blocked}\tNEXT=${r.nextCandle?.direction}(${r.nextCandle?.confidence}%)`)
  }
  console.log(`\nReport JSON: ${path.join(outDir, 'report.json')}`)
  console.log(`Report MD:   ${path.join(outDir, 'report.md')}`)
}

main().catch((e) => { console.error(e); process.exit(1) })

