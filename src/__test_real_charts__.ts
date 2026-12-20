// @ts-nocheck
/**
 * Suíte de testes com PRINTS REAIS da IQ Option (tema escuro, OTC, 100% Price Action).
 *
 * Valida a visão computacional (extração de candles atuais e anteriores, ROI, linha temporal,
 * rejeição de não-gráfico, ausência de indicadores falsos) e o pipeline de análise nos 8 prints
 * reais em test-charts/real/ (raw RGBA em test-charts/real/_rgba/*.rgba).
 *
 * Objetivo: garantir que cada candle visível — incluindo o candle atual em formação — seja
 * identificado com posição, cor, corpo e pavios corretos, sem falsos positivos.
 */
declare const process: { exit(code?: number): never; cwd(): string };

import fs from 'node:fs'
import path from 'node:path'
import { extractChartFromImageData } from './lib/engine/vision'
import { recognizeVisualIndicatorsFromPixels } from './lib/engine/colorRecognition'
import { analyzeChartFromExtraction } from './lib/engine/index'

function assert(cond: boolean, msg: string) {
  if (!cond) throw new Error(msg)
}

type CandleExpectation = {
  color: 'G' | 'R' | 'D'
  /** Centro X global aproximado (px). */
  cx: number
  /** Geometria esperada em coordenadas globais de pixel (tolerância ±3px). */
  wickTopY?: number
  bodyTopY?: number
  bodyBotY?: number
  wickBotY?: number
}

type RealChartExpectation = {
  name: string
  width: number
  height: number
  label: string
  area: { x: number; y: number; width: number; height: number }
  dottedGlobalX: number
  candleCount: number
  seq: string
  formingIndex: number
  /** Candle atual (em formação) e anteriores-chave com geometria conferida contra o print. */
  keyCandles: Record<number, CandleExpectation>
  /** Resultado esperado do pipeline (regressão). */
  expectedDirection: 'CALL' | 'PUT' | 'WAIT'
  expectBlocked: boolean
  minSetupQuality?: number
  expectedTrend?: string
}

const REAL_CHARTS: RealChartExpectation[] = [
  {
    name: 'upload_1_293a7d1a',
    width: 1366,
    height: 675,
    label: 'Sei (OTC) 1m — 33 candles, sem indicadores, atual verde na linha de preço',
    area: { x: 120, y: 108, width: 1122, height: 462 },
    dottedGlobalX: 792,
    candleCount: 33,
    seq: 'RGGRGGGGGRGRGGRRGGGRGRRRGGGRGGRRG',
    formingIndex: 32,
    keyCandles: {
      29: { color: 'G', cx: 729 },
      30: { color: 'R', cx: 749.5 },
      31: { color: 'R', cx: 766 },
      32: { color: 'G', cx: 792.5, wickTopY: 265, bodyTopY: 271, bodyBotY: 293, wickBotY: 305 },
    },
    expectedDirection: 'CALL',
    expectBlocked: false,
    minSetupQuality: 70,
    expectedTrend: 'ALTA',
  },
  {
    name: 'upload_7_29390982',
    width: 1366,
    height: 686,
    label: 'TRON/USD (OTC) 1m — 15 candles, chop, atual verde em formação',
    area: { x: 120, y: 110, width: 1122, height: 470 },
    dottedGlobalX: 764,
    candleCount: 15,
    seq: 'GGRGGGRRRGRGRGG',
    formingIndex: 14,
    keyCandles: {
      10: { color: 'R', cx: 586.5 },
      11: { color: 'G', cx: 630.5 },
      12: { color: 'R', cx: 674.5 },
      13: { color: 'G', cx: 718.5 },
      14: { color: 'G', cx: 762.5, wickTopY: 247, bodyTopY: 262, bodyBotY: 318, wickBotY: 336 },
    },
    expectedDirection: 'WAIT',
    expectBlocked: true,
  },
  {
    name: 'upload_8_29390982',
    width: 1365,
    height: 656,
    label: 'Palantir Technologies (OTC) 1m — 23 candles, atual vermelho com pavio inferior longo',
    area: { x: 120, y: 105, width: 1121, height: 449 },
    dottedGlobalX: 771,
    candleCount: 23,
    seq: 'RGGRGRGGGGRRRGGGRRGGDDR',
    formingIndex: 22,
    keyCandles: {
      // Candle 17 = fragmentos vermelhos unidos (não pode virar 2 candles).
      17: { color: 'R', cx: 628 },
      // Candles 20 e 21 = corpos minúsculos verdes -> doji (open ≈ close) com pavios longos.
      20: { color: 'D', cx: 713 },
      21: { color: 'D', cx: 741.5 },
      // Candle atual: corpo salmão 329–352 + pavio superior 325 + pavio inferior até 379 (blob verde não é pavio).
      22: { color: 'R', cx: 769.5, wickTopY: 325, bodyTopY: 329, bodyBotY: 352, wickBotY: 379 },
    },
    expectedDirection: 'WAIT',
    expectBlocked: true,
  },
  {
    name: 'upload_10_28b3f651',
    width: 1366,
    height: 768,
    label: 'Algodão (OTC) 2m — 22 candles, taskbar do Windows não pode virar painel/indicador',
    area: { x: 120, y: 123, width: 1122, height: 526 },
    dottedGlobalX: 951,
    candleCount: 22,
    seq: 'RGRGGRGGGDGGGRRGGGGGRG',
    formingIndex: 21,
    keyCandles: {
      8: { color: 'G', cx: 449 },
      9: { color: 'D', cx: 487.5 },
      20: { color: 'R', cx: 912 },
      21: { color: 'G', cx: 952.5, wickTopY: 277, bodyTopY: 285, bodyBotY: 296, wickBotY: 304 },
    },
    expectedDirection: 'CALL',
    expectBlocked: false,
    minSetupQuality: 50,
    expectedTrend: 'ALTA',
  },
  {
    name: 'upload_11_28b3f651',
    width: 1366,
    height: 768,
    label: 'Algodão (OTC) 2m — 23 candles, candle atual verde forte (marubozu)',
    area: { x: 120, y: 123, width: 1122, height: 526 },
    dottedGlobalX: 766,
    candleCount: 23,
    seq: 'DGGGGRRGRGGRGGGDGGGRRGG',
    formingIndex: 22,
    keyCandles: {
      21: { color: 'G', cx: 737 },
      22: { color: 'G', cx: 765, wickTopY: 289, bodyTopY: 289, bodyBotY: 319, wickBotY: 322 },
    },
    expectedDirection: 'CALL',
    expectBlocked: false,
    minSetupQuality: 70,
    expectedTrend: 'ALTA',
  },
  {
    name: 'upload_12_28b3f651',
    width: 1366,
    height: 768,
    label: 'Algodão (OTC) 2m — 21 candles, candle atual vermelho (engolfo de baixa) + doji fundido',
    area: { x: 120, y: 123, width: 1122, height: 526 },
    dottedGlobalX: 936,
    candleCount: 21,
    seq: 'RGRGGRGGGDGGGRRGGGGGR',
    formingIndex: 20,
    keyCandles: {
      9: { color: 'D', cx: 511.5 },
      // Candle 19 = duas bandas verdes unidas (doji-ish de corpo pequeno), NÃO pode contar como 2 candles.
      18: { color: 'G', cx: 858.5 },
      19: { color: 'G', cx: 897, wickTopY: 278, bodyTopY: 289, bodyBotY: 293, wickBotY: 299 },
      // Candle atual: corpo salmão 289–302, pavios 279 e 307; linha de preço laranja em y≈301 NÃO é EMA100.
      20: { color: 'R', cx: 935.5, wickTopY: 279, bodyTopY: 289, bodyBotY: 302, wickBotY: 307 },
    },
    expectedDirection: 'PUT',
    expectBlocked: false,
    minSetupQuality: 70,
  },
  {
    name: 'upload_13_28b3f651',
    width: 1366,
    height: 768,
    label: 'TRON/USD (OTC) 1m — 13 candles, queda com atual verde pequeno em formação',
    area: { x: 120, y: 123, width: 1122, height: 526 },
    dottedGlobalX: 756,
    candleCount: 13,
    seq: 'GGGRRGRRGRRRG',
    formingIndex: 12,
    keyCandles: {
      10: { color: 'R', cx: 654 },
      11: { color: 'R', cx: 704.5 },
      12: { color: 'G', cx: 756.5, wickTopY: 499, bodyTopY: 511, bodyBotY: 514, wickBotY: 519 },
    },
    expectedDirection: 'WAIT',
    expectBlocked: true,
  },
]

const INVALID_NAME = 'upload_14_28b3d7e9'
const INVALID_DIMS: [number, number] = [903, 629]

const NEAR = 3

function readRgba(name: string, width: number, height: number) {
  const p = path.resolve(process.cwd(), 'test-charts/real/_rgba', `${name}.rgba`)
  assert(fs.existsSync(p), `RGBA não encontrado: ${p}`)
  const buf = fs.readFileSync(p)
  assert(buf.byteLength === width * height * 4, `RGBA com tamanho inesperado em ${name}: ${buf.byteLength} != ${width * height * 4}`)
  return new Uint8ClampedArray(buf.buffer, buf.byteOffset, buf.byteLength)
}

function near(actual: number, expected: number, tol = NEAR) {
  return Math.abs(actual - expected) <= tol
}

function seqOf(candles: any[]): string {
  return candles.map((c) => (c.color === 'green' ? 'G' : c.color === 'red' ? 'R' : 'D')).join('')
}

function testValidChart(exp: RealChartExpectation, failures: string[]): any {
  const data = readRgba(exp.name, exp.width, exp.height)
  const ex = extractChartFromImageData(exp.width, exp.height, data)
  const vm = ex.visionMeta || {}
  const tag = exp.name
  const check = (cond: boolean, msg: string) => {
    if (!cond) failures.push(`[${tag}] ${msg}`)
  }

  // --- Extração / ROI ---
  check(ex.ok === true, 'extração deveria ser ok=true')
  check(ex.qualityScore >= 70, `qualidade baixa: ${ex.qualityScore}`)
  check(!!ex.chartArea, 'chartArea ausente')
  if (ex.chartArea) {
    check(
      ex.chartArea.x === exp.area.x && ex.chartArea.y === exp.area.y && ex.chartArea.width === exp.area.width && ex.chartArea.height === exp.area.height,
      `ROI divergente: ${JSON.stringify(ex.chartArea)} != ${JSON.stringify(exp.area)}`
    )
  }
  check(vm.roiSource === 'iq-option-layout', `roiSource=${vm.roiSource} (esperado iq-option-layout)`)
  check(vm.formingCandleDetected === true, 'candle em formação não detectado')

  // --- Contagem, sequência de cores e candle atual ---
  check(ex.candles.length === exp.candleCount, `contagem de candles ${ex.candles.length} != ${exp.candleCount}`)
  const seq = seqOf(ex.candles)
  check(seq === exp.seq, `sequência de cores divergente: ${seq} != ${exp.seq}`)
  check(vm.formingCandleIndex === exp.formingIndex, `formingCandleIndex=${vm.formingCandleIndex} != ${exp.formingIndex}`)
  check(vm.formingCandleIndex === ex.candles.length - 1, 'candle em formação deveria ser o último candle')
  const formingFlags = ex.candles.map((c, i) => (c.possiblyForming ? i : -1)).filter((i) => i >= 0)
  check(formingFlags.length === 1 && formingFlags[0] === exp.formingIndex, `flags possiblyForming inesperadas: ${JSON.stringify(formingFlags)}`)
  check(ex.candles[ex.candles.length - 1].possiblyForming === true, 'último candle deveria estar marcado como em formação')

  // Linha temporal pontilhada: na IQ Option a linha cruza o centro do candle atual (em formação);
  // o candle anterior fica claramente à esquerda da linha.
  const dotted = vm.dottedLineX != null && ex.chartArea ? ex.chartArea.x + vm.dottedLineX : null
  check(dotted !== null && near(dotted, exp.dottedGlobalX, 2), `linha pontilhada global=${dotted} (esperado ~${exp.dottedGlobalX})`)
  if (dotted !== null) {
    const cxNow = ex.chartArea.x + ex.candles[ex.candles.length - 1].x
    const cxPrev = ex.candles.length >= 2 ? ex.chartArea.x + ex.candles[ex.candles.length - 2].x : -Infinity
    check(near(dotted, cxNow, 4), `candle atual (cx=${cxNow}) deveria estar sobre a linha pontilhada (${dotted})`)
    check(cxPrev < dotted - 4, `candle anterior (cx=${cxPrev}) não deveria estar sobre a linha pontilhada (${dotted})`)
  }

  // --- Invariantes geométricos de TODOS os candles (atuais e anteriores) ---
  const ax = ex.chartArea.x
  const ay = ex.chartArea.y
  const aw = ex.chartArea.width
  const ah = ex.chartArea.height
  for (let i = 0; i < ex.candles.length; i++) {
    const c = ex.candles[i]
    const eps = 1e-6
    check(c.index === i, `candle ${i} com index=${c.index}`)
    check(c.x >= 0 && c.x <= aw, `candle ${i} fora da ROI em X: ${c.x}`)
    const gx = ax + c.x
    check(gx > ax && gx < ax + aw, `candle ${i} sem coordenada global válida: ${gx}`)
    check(Number.isFinite(c.open) && Number.isFinite(c.close) && Number.isFinite(c.high) && Number.isFinite(c.low), `candle ${i} com OHLC não finito`)
    check(c.high >= Math.max(c.open, c.close) - eps, `candle ${i}: high < max(open,close)`)
    check(c.low <= Math.min(c.open, c.close) + eps, `candle ${i}: low > min(open,close)`)
    check(Math.abs(c.range - (c.high - c.low)) < 1e-6, `candle ${i}: range inconsistente`)
    check(Math.abs(c.body - Math.abs(c.close - c.open)) < 1e-6, `candle ${i}: body inconsistente`)
    check(Math.abs(c.body + c.upperWick + c.lowerWick - c.range) < 1e-5, `candle ${i}: body+pavios != range`)
    check(c.upperWick >= -eps && c.lowerWick >= -eps, `candle ${i}: pavio negativo`)
    if (c.color === 'green') check(c.close >= c.open, `candle ${i} verde com close < open`)
    if (c.color === 'red') check(c.close <= c.open, `candle ${i} vermelho com close > open`)
    if (c.color === 'doji') check(Math.abs(c.close - c.open) < 1e-9 && c.body === 0, `candle ${i} doji com corpo != 0`)
    if (i > 0) check(c.x > ex.candles[i - 1].x + 2, `candles ${i - 1}/${i} sem ordem crescente em X`)
    // corpo e pavios devem caber na ROI vertical
    const topPx = ay + (1 - c.high) * (ah - 1)
    const botPx = ay + (1 - c.low) * (ah - 1)
    check(topPx >= ay - 2 && botPx <= ay + ah + 2, `candle ${i} fora da ROI em Y: ${topPx.toFixed(1)}..${botPx.toFixed(1)}`)
  }
  // espaçamento regular entre centros (grade de candles da IQ Option)
  const gaps: number[] = []
  for (let i = 1; i < ex.candles.length; i++) gaps.push(ex.candles[i].x - ex.candles[i - 1].x)
  const sortedGaps = [...gaps].sort((a, b) => a - b)
  const medGap = sortedGaps[Math.floor(sortedGaps.length / 2)]
  for (let i = 0; i < gaps.length; i++) {
    check(gaps[i] >= medGap * 0.6 && gaps[i] <= medGap * 1.45, `espaçamento anômalo entre candles ${i}/${i + 1}: ${gaps[i].toFixed(1)} (mediana ${medGap.toFixed(1)})`)
  }

  // --- Geometria dos candles-chave (atuais e anteriores) contra o print ---
  const yPx = (v: number) => ay + (1 - v) * (ah - 1)
  const xPx = (v: number) => ax + v
  for (const [idxStr, k] of Object.entries(exp.keyCandles)) {
    const idx = Number(idxStr)
    const c = ex.candles[idx]
    if (!c) {
      check(false, `candle-chave ${idx} ausente`)
      continue
    }
    const wantColor = k.color === 'G' ? 'green' : k.color === 'R' ? 'red' : 'doji'
    check(c.color === wantColor, `candle ${idx}: cor ${c.color} != ${wantColor}`)
    check(near(xPx(c.x), k.cx, 4), `candle ${idx}: cx=${xPx(c.x).toFixed(1)} != ${k.cx}`)
    const wickTopY = yPx(c.high)
    const bodyTopY = yPx(Math.max(c.open, c.close))
    const bodyBotY = yPx(Math.min(c.open, c.close))
    const wickBotY = yPx(c.low)
    if (k.wickTopY != null) check(near(wickTopY, k.wickTopY), `candle ${idx}: wickTopY=${wickTopY.toFixed(1)} != ${k.wickTopY}`)
    if (k.bodyTopY != null) check(near(bodyTopY, k.bodyTopY), `candle ${idx}: bodyTopY=${bodyTopY.toFixed(1)} != ${k.bodyTopY}`)
    if (k.bodyBotY != null) check(near(bodyBotY, k.bodyBotY), `candle ${idx}: bodyBotY=${bodyBotY.toFixed(1)} != ${k.bodyBotY}`)
    if (k.wickBotY != null) check(near(wickBotY, k.wickBotY), `candle ${idx}: wickBotY=${wickBotY.toFixed(1)} != ${k.wickBotY}`)
  }

  // --- Reconhecimento de indicadores: prints são 100% Price Action, sem indicadores visíveis ---
  const rec = recognizeVisualIndicatorsFromPixels(exp.width, exp.height, data, ex)
  const detected = rec.indicators.filter((i) => i.status !== 'NAO_IDENTIFICADO')
  check(rec.status === 'unavailable', `status de indicadores=${rec.status} (esperado unavailable)`)
  check(detected.length === 0, `indicadores falsos detectados: ${detected.map((i) => `${i.indicator}:${i.status}`).join(', ')}`)
  check(rec.panels.length === 1 && rec.panels[0].kind === 'price', `painéis inesperados: ${JSON.stringify(rec.panels.map((p) => p.kind))}`)
  check(rec.emaAlignment.ema20Slope === null && rec.emaAlignment.ema50Slope === null && rec.emaAlignment.ema100Slope === null, 'EMA alignment deveria ser nulo sem indicadores')
  check(rec.rsiVisual.rsiLineDetected === false, 'RSI visual não deveria ser detectado')
  check(rec.volumeVisual.barsDetected === 0, 'volume visual não deveria ser detectado')

  // --- Pipeline completo (motor) ---
  return { ex, rec, data }
}

async function runPipeline(exp: RealChartExpectation, ex: any, rec: any, failures: string[]) {
  const tag = exp.name
  const check = (cond: boolean, msg: string) => {
    if (!cond) failures.push(`[${tag}] ${msg}`)
  }
  const res = await analyzeChartFromExtraction({
    extraction: ex,
    visualRecognition: rec,
    candles: ex.candles,
    options: { executionProfile: 'completo', riskProfile: 'conservador', recognitionMode: 'hybrid' },
    analysisTime: new Date('2026-12-20T12:00:00-03:00'),
    inputMeta: { imageHash: exp.name, fileName: exp.name + '.png' },
  })
  check(res.direction === exp.expectedDirection, `direção=${res.direction} != ${exp.expectedDirection}`)
  check(res.consensus?.blocked === exp.expectBlocked, `blocked=${res.consensus?.blocked} != ${exp.expectBlocked}`)
  check(res.consensus?.setupQuality >= 0 && res.consensus?.setupQuality <= 100, 'setupQuality fora de faixa')
  if (exp.minSetupQuality != null) check(res.consensus.setupQuality >= exp.minSetupQuality, `setupQuality=${res.consensus.setupQuality} < ${exp.minSetupQuality}`)
  if (exp.expectedTrend) check(res.trend === exp.expectedTrend, `tendência=${res.trend} != ${exp.expectedTrend}`)
  if (exp.expectedDirection === 'WAIT') {
    check(res.signal === 'HOLD', `sinal=${res.signal} (esperado HOLD em WAIT)`)
    check((res.consensus?.blockReasons?.length || 0) > 0, 'WAIT deveria explicar motivos de bloqueio')
  } else {
    check(res.signal === (exp.expectedDirection === 'CALL' ? 'BUY' : 'SELL'), `sinal=${res.signal} incoerente com ${exp.expectedDirection}`)
  }
  const proj = res.nextCandleProjection
  check(!!proj, 'nextCandleProjection ausente')
  if (proj) {
    check(['CALL', 'PUT', 'WAIT'].includes(proj.direction), `projeção inválida: ${proj.direction}`)
    check(typeof proj.confidence === 'number' && proj.confidence >= 0 && proj.confidence <= 100, `confiança da projeção inválida: ${proj.confidence}`)
    check(typeof proj.triggerLabel === 'string', 'triggerLabel ausente')
  }
  return res
}

async function main() {
  const failures: string[] = []
  const rows: any[] = []

  for (const exp of REAL_CHARTS) {
    const before = failures.length
    try {
      const { ex, rec } = testValidChart(exp, failures)
      const res = await runPipeline(exp, ex, rec, failures)
      const proj = res.nextCandleProjection
      const status = failures.length === before ? 'PASS' : `FAIL(${failures.length - before})`
      const row = {
        name: exp.name,
        label: exp.label,
        candles: ex.candles.length,
        seq: seqOf(ex.candles),
        formingIdx: ex.visionMeta?.formingCandleIndex,
        indicators: 'unavailable (0 falsos)',
        direction: res.direction,
        sq: res.consensus?.setupQuality,
        blocked: res.consensus?.blocked,
        trend: res.trend,
        proj: proj ? `${proj.direction} ${proj.confidence}%` : '-',
        trigger: proj?.triggerLabel,
      }
      rows.push(row)
      console.log(`${status} ${exp.name} | candles=${row.candles} | seq=${row.seq} | forming=${row.formingIdx} | dir=${row.direction} sq=${row.sq} blocked=${row.blocked} | proj=${row.proj} | ${row.trigger}`)
    } catch (e: any) {
      failures.push(`[${exp.name}] exceção: ${e?.message || e}`)
    }
  }

  // --- upload_14: screenshot do site (não é gráfico) deve ser rejeitado ---
  {
    const name = INVALID_NAME
    const [w, h] = INVALID_DIMS
    const before = failures.length
    try {
      const data = readRgba(name, w, h)
      const ex = extractChartFromImageData(w, h, data)
      const vm = ex.visionMeta || {}
      const check = (cond: boolean, msg: string) => {
        if (!cond) failures.push(`[${name}] ${msg}`)
      }
      check(ex.ok === false, 'ok deveria ser false para screenshot de site')
      check(ex.candles.length === 0, `candles=${ex.candles.length} (esperado 0)`)
      check(ex.qualityScore === 0, `qualityScore=${ex.qualityScore} (esperado 0)`)
      check(typeof vm.rejectedReason === 'string' && /não parece ser um gráfico/i.test(vm.rejectedReason), `rejectedReason ausente/inesperado: ${vm.rejectedReason}`)
      check(ex.qualityIssues.some((q) => /não parece ser um gráfico/i.test(q)), 'qualityIssues sem motivo de rejeição')
      check(vm.formingCandleDetected === false && vm.formingCandleIndex == null, 'não deveria detectar candle em formação')
      check(vm.dottedLineX === null, `dottedLineX=${vm.dottedLineX} (esperado null)`)

      // Reconhecimento de indicadores em imagem rejeitada deve ser vazio (sem EMA200/BB falsos).
      const rec = recognizeVisualIndicatorsFromPixels(w, h, data, ex)
      check(rec.status === 'unavailable', `status=${rec.status} (esperado unavailable)`)
      check(rec.indicators.length === 0, `indicadores=${rec.indicators.length} (esperado 0)`)
      check(rec.panels.length === 0, `panels=${rec.panels.length} (esperado 0)`)
      check(rec.emaAlignment.ema20Slope === null && rec.emaAlignment.ema100Slope === null, 'EMA alignment deveria ser nulo')

      // Pipeline não pode gerar sinal operável.
      const res = await analyzeChartFromExtraction({
        extraction: ex,
        visualRecognition: rec,
        candles: ex.candles,
        options: { executionProfile: 'completo', riskProfile: 'conservador', recognitionMode: 'hybrid' },
        analysisTime: new Date('2026-12-20T12:00:00-03:00'),
        inputMeta: { imageHash: name, fileName: name + '.png' },
      })
      check(res.direction === 'WAIT', `direção=${res.direction} (esperado WAIT)`)
      check(res.consensus?.blocked === true, 'pipeline deveria estar bloqueado')
      check(res.consensus?.setupQuality === 0, `setupQuality=${res.consensus?.setupQuality} (esperado 0)`)
      check(res.consensus?.noTrade === true, 'noTrade deveria ser true')
      rows.push({ name, label: 'Screenshot do site (não-gráfico) — rejeitado', candles: 0, direction: res.direction, sq: res.consensus?.setupQuality, blocked: true, rejected: vm.rejectedReason })
      const status = failures.length === before ? 'PASS' : `FAIL(${failures.length - before})`
      console.log(`${status} ${name} | rejeitado: ok=${ex.ok} candles=${ex.candles.length} q=${ex.qualityScore} | dir=${res.direction} sq=${res.consensus?.setupQuality} noTrade=${res.consensus?.noTrade} | ${vm.rejectedReason}`)
    } catch (e: any) {
      failures.push(`[${name}] exceção: ${e?.message || e}`)
    }
  }

  if (failures.length > 0) {
    console.error('\nFALHAS:')
    for (const f of failures) console.error(' - ' + f)
    console.error(`REAL_CHARTS_FAILED failures=${failures.length}`)
    process.exit(1)
  }
  console.log(`\nALL REAL CHART TESTS PASSED (${REAL_CHARTS.length} prints válidos + 1 rejeitado)`)
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
