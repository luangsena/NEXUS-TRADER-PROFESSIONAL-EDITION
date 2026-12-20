// @ts-nocheck
declare const process: { exit(code?: number): never; cwd(): string };

import fs from 'node:fs'
import path from 'node:path'
import { extractChartFromImageData } from './lib/engine/vision'
import { recognizeVisualIndicatorsFromPixels } from './lib/engine/colorRecognition'
import { analyzeChartFromExtraction } from './lib/engine/index'
import type { AnalysisResult } from './lib/engine/types'

type ManifestItem = { file: string; path: string; rgbaPath: string; width: number; height: number; bytes: number }

type CaseExpectation = {
  file: string
  label: string
  expected: 'CALL' | 'PUT' | 'WAIT_OR_SAFE'
  mustNotBe?: Array<'CALL' | 'PUT'>
  maxSetupQuality?: number
  requireBlocked?: boolean
  requireNoTrade?: boolean
  notes: string
}

const EXPECTATIONS: CaseExpectation[] = [
  { file: '01_uptrend_clear.png',   label: 'Caso 1 (relatório): tendência de alta clara',            expected: 'CALL', notes: 'Direção clara de alta deve manter CALL.' },
  { file: '02_downtrend_clear.png', label: 'Caso 2 (relatório): tendência de baixa clara',           expected: 'WAIT_OR_SAFE', mustNotBe: ['CALL'], notes: 'Aceita PUT ou WAIT conservador; não pode virar CALL.' },
  { file: '03_range_lateral.png',   label: 'Caso 5 (relatório): consolidação/lateral (ambíguo)',     expected: 'WAIT_OR_SAFE', mustNotBe: ['CALL', 'PUT'], maxSetupQuality: 65, requireBlocked: true, notes: 'Não pode gerar sinal forte indevido em range.' },
  { file: '04_pullback_up.png',     label: 'Caso 3/4 variação: pullback em alta',                    expected: 'WAIT_OR_SAFE', mustNotBe: ['PUT'], notes: 'Pode ser CALL ou WAIT conservador; não pode inverter para PUT.' },
  { file: '05_pullback_down.png',   label: 'Caso 4/7 variação: pullback em baixa',                   expected: 'WAIT_OR_SAFE', mustNotBe: ['CALL'], notes: 'Pode ser PUT ou WAIT conservador; não pode inverter para CALL.' },
  { file: '06_breakout_up.png',     label: 'Caso 6 (relatório): breakout de alta',                   expected: 'CALL', notes: 'Rompimento de alta deve manter CALL.' },
  { file: '07_breakout_down.png',   label: 'Caso 7 (relatório): breakdown de baixa',                 expected: 'WAIT_OR_SAFE', mustNotBe: ['CALL'], notes: 'Aceita PUT ou WAIT conservador; não pode virar CALL.' },
  { file: '08_reversal_up.png',     label: 'Caso 10 (relatório): recuperação/reversão de alta',      expected: 'CALL', notes: 'Reversão/recovery de alta deve manter CALL.' },
  { file: '09_reversal_down.png',   label: 'Caso 4 (relatório): reversão de baixa',                  expected: 'PUT', notes: 'Reversão de baixa deve manter PUT.' },
  { file: '10_volatile_choppy.png', label: 'Caso 9 (relatório): volátil/choppy (ambíguo)',          expected: 'WAIT_OR_SAFE', mustNotBe: ['CALL', 'PUT'], maxSetupQuality: 45, requireBlocked: true, notes: 'Não pode gerar sinal forte indevido em choppy.' },
]

function assert(cond: boolean, msg: string) {
  if (!cond) throw new Error(msg)
}

function isFiniteNum(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v)
}

function requiredFields(result: AnalysisResult): string[] {
  const missing: string[] = []
  if (!result) return ['result ausente']
  if (!result.direction) missing.push('direction')
  if (!result.signal) missing.push('signal')
  if (!result.consensus) missing.push('consensus')
  if (!result.stages || !Array.isArray(result.stages)) missing.push('stages')
  if (!result.specialists || !Array.isArray(result.specialists)) missing.push('specialists')
  if (!result.extraction) missing.push('extraction')
  if (!result.engineVersion) missing.push('engineVersion')
  if (!result.schemaVersion) missing.push('schemaVersion')
  if (!result.userContext) missing.push('userContext')
  if (result.consensus) {
    if (!['CALL', 'PUT', 'WAIT'].includes(result.consensus.direction)) missing.push('consensus.direction')
    if (!['BUY', 'SELL', 'HOLD'].includes(result.consensus.signal)) missing.push('consensus.signal')
    if (!isFiniteNum(result.consensus.setupQuality)) missing.push('consensus.setupQuality')
    if (!Array.isArray(result.consensus.reasons)) missing.push('consensus.reasons')
    if (!Array.isArray(result.consensus.blockReasons)) missing.push('consensus.blockReasons')
    if (!isFiniteNum(result.consensus.agreementCount)) missing.push('consensus.agreementCount')
    if (!isFiniteNum(result.consensus.totalEvaluated)) missing.push('consensus.totalEvaluated')
  }
  return missing
}

async function runFixture(item: ManifestItem): Promise<AnalysisResult> {
  const rgba = fs.readFileSync(item.rgbaPath)
  const data = new Uint8ClampedArray(rgba.buffer, rgba.byteOffset, rgba.byteLength)
  const extraction = extractChartFromImageData(item.width, item.height, data)
  const visualRecognition = recognizeVisualIndicatorsFromPixels(item.width, item.height, data, extraction)
  return analyzeChartFromExtraction({
    extraction,
    visualRecognition,
    candles: extraction.candles,
    options: { executionProfile: 'completo', riskProfile: 'conservador', recognitionMode: 'hybrid' },
    analysisTime: new Date('2026-12-04T12:00:00-03:00'),
    inputMeta: { imageHash: item.file, fileName: item.file },
  })
}

function makeInvalidRgba(width = 320, height = 240): { width: number; height: number; data: Uint8ClampedArray } {
  const data = new Uint8ClampedArray(width * height * 4)
  // "não-gráfico": ruído/gradiente sem candles (deve falhar extração/ser bloqueado)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4
      const n = (x * 13 + y * 29 + (x * y) % 17) % 255
      data[i] = n
      data[i + 1] = (255 - n)
      data[i + 2] = (n * 3) % 255
      data[i + 3] = 255
    }
  }
  return { width, height, data }
}

async function runInvalidCase(): Promise<AnalysisResult> {
  const { width, height, data } = makeInvalidRgba()
  const extraction = extractChartFromImageData(width, height, data)
  const visualRecognition = recognizeVisualIndicatorsFromPixels(width, height, data, extraction)
  return analyzeChartFromExtraction({
    extraction,
    visualRecognition,
    candles: extraction.candles,
    options: { executionProfile: 'completo', riskProfile: 'conservador', recognitionMode: 'hybrid' },
    analysisTime: new Date('2026-12-04T12:00:00-03:00'),
    inputMeta: { imageHash: 'invalid-no-chart', fileName: '11_nao_grafico_sintetico.rgba' },
  })
}

function printResultLine(r: any) {
  console.log(JSON.stringify(r))
}

async function main() {
  const manifestPath = path.resolve(process.cwd(), 'test-charts/_rgba/manifest.json')
  const manifest: ManifestItem[] = JSON.parse(fs.readFileSync(manifestPath, 'utf8'))
  const byFile = new Map(manifest.map((m) => [m.file, m]))

  const report: any[] = []
  let failures = 0

  for (const exp of EXPECTATIONS) {
    const item = byFile.get(exp.file)
    try {
      assert(!!item, `Fixture não encontrada: ${exp.file}`)
      const result = await runFixture(item!)
      const missing = requiredFields(result)
      assert(missing.length === 0, `Campos obrigatórios ausentes: ${missing.join(', ')}`)

      const dir = result.direction
      if (exp.expected === 'CALL') assert(dir === 'CALL', `Esperado CALL, veio ${dir}`)
      if (exp.expected === 'PUT') assert(dir === 'PUT', `Esperado PUT, veio ${dir}`)
      if (exp.expected === 'WAIT_OR_SAFE') {
        assert(['CALL', 'PUT', 'WAIT'].includes(dir), `Direção inválida: ${dir}`)
        if (dir !== 'WAIT') {
          // se não for WAIT, ao menos não pode ser direção proibida e deve estar dentro de limites conservadores
          assert(!exp.mustNotBe?.includes(dir as any), `Direção proibida ${dir} em cenário ${exp.file}`)
        }
      }
      if (exp.mustNotBe && dir !== 'WAIT') {
        assert(!exp.mustNotBe.includes(dir as any), `Direção proibida ${dir}`)
      }
      if (typeof exp.maxSetupQuality === 'number') {
        assert(result.consensus.setupQuality <= exp.maxSetupQuality, `SetupQuality ${result.consensus.setupQuality} > máximo ${exp.maxSetupQuality}`)
      }
      if (exp.requireBlocked) {
        assert(result.consensus.blocked === true || dir === 'WAIT', `Esperava bloqueado/WAIT em ${exp.file}`)
      }
      if (exp.requireNoTrade) {
        assert(result.consensus.noTrade === true || result.diagnostics?.recommendedAction === 'NO_TRADE', `Esperava NO_TRADE em ${exp.file}`)
      }

      // 34: assert de sanidade para todos os casos
      assert(result.consensus.setupQuality >= 0 && result.consensus.setupQuality <= 100, 'setupQuality fora de faixa')
      assert(result.consensus.totalEvaluated >= 0, 'totalEvaluated inválido')
      assert(result.consensus.agreementCount >= 0, 'agreementCount inválido')
      assert(Array.isArray(result.consensus.reasons), 'reasons não é array')
      assert(Array.isArray(result.consensus.blockReasons), 'blockReasons não é array')

      const row = {
        ok: true,
        file: exp.file,
        label: exp.label,
        direction: dir,
        setupQuality: result.consensus.setupQuality,
        blocked: result.consensus.blocked,
        noTrade: !!result.consensus.noTrade,
        recommendedAction: result.diagnostics?.recommendedAction,
        agreement: `${result.consensus.agreementCount}/${result.consensus.totalEvaluated}`,
        blockReasons: result.consensus.blockReasons.slice(0, 3),
      }
      report.push(row)
      printResultLine(row)
    } catch (e: any) {
      failures++
      const row = { ok: false, file: exp.file, label: exp.label, error: e?.message || String(e) }
      report.push(row)
      printResultLine(row)
    }
  }

  // Caso 11: imagem inválida / não-gráfico
  try {
    const invalid = await runInvalidCase()
    const missing = requiredFields(invalid)
    assert(missing.length === 0, `Campos obrigatórios ausentes no caso inválido: ${missing.join(', ')}`)
    assert(invalid.direction === 'WAIT', `Caso inválido deve retornar WAIT, veio ${invalid.direction}`)
    assert(invalid.consensus.blocked === true, 'Caso inválido deve estar bloqueado')
    const noTradeOrWait = invalid.consensus.noTrade === true || invalid.diagnostics?.recommendedAction === 'NO_TRADE' || invalid.diagnostics?.recommendedAction === 'WAIT_CONFIRMATION' || invalid.consensus.direction === 'WAIT'
    assert(noTradeOrWait, 'Caso inválido deve resultar em NO_TRADE/WAIT seguro')
    assert(invalid.consensus.setupQuality <= 55, `Qualidade do setup deveria ser baixa no inválido, veio ${invalid.consensus.setupQuality}`)
    const row = {
      ok: true,
      file: '11_nao_grafico_sintetico.rgba',
      label: 'Caso 11 (relatório): imagem não-gráfico (inválida)',
      direction: invalid.direction,
      setupQuality: invalid.consensus.setupQuality,
      blocked: invalid.consensus.blocked,
      noTrade: !!invalid.consensus.noTrade,
      recommendedAction: invalid.diagnostics?.recommendedAction,
      agreement: `${invalid.consensus.agreementCount}/${invalid.consensus.totalEvaluated}`,
      blockReasons: invalid.consensus.blockReasons.slice(0, 3),
    }
    report.push(row)
    printResultLine(row)
  } catch (e: any) {
    failures++
    const row = { ok: false, file: '11_nao_grafico_sintetico.rgba', label: 'Caso 11 inválido', error: e?.message || String(e) }
    report.push(row)
    printResultLine(row)
  }

  // Emitir relatório simples (34 + 32.1 base local)
  const summary = {
    generatedAt: new Date().toISOString(),
    total: report.length,
    passed: report.filter((r) => r.ok).length,
    failed: report.filter((r) => !r.ok).length,
    note: 'Bateria automatizada local (motor). Casos ambíguos devem virar WAIT/bloqueio; caso inválido deve virar NO_TRADE/WAIT seguro.',
    cases: report,
  }
  const outDir = path.resolve(process.cwd(), 'test-charts/_rgba')
  fs.mkdirSync(outDir, { recursive: true })
  fs.writeFileSync(path.join(outDir, 'regression-report.json'), JSON.stringify(summary, null, 2), 'utf8')

  const md = [
    '# Relatório de Regressão Automatizada — Nexus Trader (Local)',
    '',
    `- Gerado em: ${summary.generatedAt}`,
    `- Total: ${summary.total} | Passou: ${summary.passed} | Falhou: ${summary.failed}`,
    '',
    '| Caso | Arquivo | Direção | Setup | Bloqueado | NoTrade | Ação | Resultado |',
    '|---|---|---:|---:|---:|---:|---|---|',
    ...report.map((r) => `| ${r.label || ''} | ${r.file} | ${r.direction || '-'} | ${r.setupQuality ?? '-'} | ${r.blocked ? 'sim' : 'não'} | ${r.noTrade ? 'sim' : 'não'} | ${r.recommendedAction || '-'} | ${r.ok ? 'OK' : 'FALHOU'} |`),
    '',
    '## Observações',
    '- Este relatório valida exclusivamente o motor local de análise.',
  ].join('\n')
  fs.writeFileSync(path.join(outDir, 'regression-report.md'), md, 'utf8')

  if (failures > 0) {
    console.error(`REGRESSION_FAILED failures=${failures}`)
    process.exit(1)
  }
  console.log(`REGRESSION_OK total=${report.length}`)
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
