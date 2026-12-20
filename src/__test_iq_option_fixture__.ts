// @ts-nocheck
// Fixture sintética completa de layout IQ Option (RGBA em memória).
// Valida: ROI (exclui barra superior, toolbar esquerda, painel direito, watermark e taskbar),
// exclusão da barra de sentimento ACIMA/ABAIXO, filtro de linhas sobrepostas (EMA verde),
// leitura completa da sequência de candles da esquerda para a direita,
// candle em formação imediatamente à esquerda da linha temporal branca pontilhada,
// Suporte/Resistência preenchidos (sem N/D) e saída completa do motor no próximo candle.

declare const process: { exit(code?: number): never; cwd(): string }

import { extractChartFromImageData } from './lib/engine/vision'
import { recognizeVisualIndicatorsFromPixels } from './lib/engine/colorRecognition'
import { analyzeChartFromExtraction } from './lib/engine/index'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { AnalysisResultView } from './components/AnalysisResultView'
import { NextCandlePreview } from './components/NextCandlePreview'

type RGB = readonly [number, number, number]

function assert(cond: unknown, msg: string): asserts cond {
  if (!cond) throw new Error(msg)
}

const W = 1400
const H = 800

// Paleta
const BG: RGB = [15, 19, 27]
const GRID: RGB = [32, 42, 58]
const GREEN: RGB = [38, 200, 120]
const RED: RGB = [228, 58, 68]
const BTN_GREEN: RGB = [0, 190, 120]
const BTN_RED: RGB = [225, 50, 60]
const OVERLAY_GREEN: RGB = [50, 230, 130]
const CYAN: RGB = [34, 211, 238]
const YELLOW: RGB = [250, 200, 40]
const ORANGE: RGB = [255, 140, 0]
const WHITE_SOFT: RGB = [236, 236, 236]
const NEUTRAL_TEXT: RGB = [218, 223, 232]
const AMBER_TEXT: RGB = [255, 170, 40]
const TASKBAR: RGB = [242, 242, 242]

// Constantes de layout esperadas (espelham o gerador e detectIqOptionLayout)
const CX0 = 300
const CX1 = 1090
const CANDLE_COUNT = 30
const DOTTED_X = 1104

interface PlanCandle {
  open: number
  close: number
  high: number
  low: number
  color: 'green' | 'red'
}

function buildPlan(): PlanCandle[] {
  const plan: PlanCandle[] = []
  let p = 0.20
  for (let i = 0; i < CANDLE_COUNT; i++) {
    const isRed = i === 6 || i === 13 || i === 20
    const open = p
    const close = isRed ? open - 0.010 : open + 0.022
    const hi = Math.max(open, close)
    const lo = Math.min(open, close)
    const high = hi + 0.008
    const low = Math.max(0.02, lo - (isRed ? 0.006 : 0.008))
    plan.push({ open, close, high, low, color: isRed ? 'red' : 'green' })
    p = close
  }
  return plan
}

function buildIqOptionRgba(plan: PlanCandle[]): { width: number; height: number; data: Uint8ClampedArray; centers: number[] } {
  const data = new Uint8ClampedArray(W * H * 4)
  for (let i = 0; i < data.length; i += 4) {
    data[i] = BG[0]
    data[i + 1] = BG[1]
    data[i + 2] = BG[2]
    data[i + 3] = 255
  }
  const setPx = (x: number, y: number, c: RGB) => {
    if (x < 0 || x >= W || y < 0 || y >= H) return
    const i = (y * W + x) * 4
    data[i] = c[0]
    data[i + 1] = c[1]
    data[i + 2] = c[2]
    data[i + 3] = 255
  }
  const fillRect = (x0: number, y0: number, x1: number, y1: number, c: RGB) => {
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) setPx(x, y, c)
  }

  // Barra superior (fora da ROI): símbolo + preço, apenas texto neutro/âmbar (não classificado como candle)
  fillRect(0, 0, W - 1, 70, [20, 25, 36])
  fillRect(30, 24, 175, 30, NEUTRAL_TEXT)
  fillRect(30, 40, 130, 45, [150, 158, 172])
  fillRect(230, 24, 270, 46, [24, 31, 44])
  fillRect(240, 28, 262, 31, AMBER_TEXT)
  fillRect(520, 28, 600, 34, NEUTRAL_TEXT)
  fillRect(650, 28, 710, 34, [150, 158, 172])

  // Toolbar esquerda (fora da ROI: x < 123)
  fillRect(0, 71, 122, 759, [12, 16, 24])
  for (let k = 0; k < 7; k++) fillRect(42, 120 + k * 78, 82, 152 + k * 78, [30, 38, 52])

  // Grid horizontal discreto dentro da região do gráfico
  for (let y = 190; y <= 650; y += 60) fillRect(200, y, 1130, y, GRID)

  // Barra vertical de sentimento ACIMA (verde) / ABAIXO (vermelho) na margem esquerda da ROI
  fillRect(132, 136, 158, 400, BTN_GREEN)
  fillRect(132, 401, 158, 668, BTN_RED)
  // Textos "ACIMA 72% / ABAIXO 28%" (neutro/âmbar, não classificados; fora da janela da linha pontilhada)
  fillRect(168, 250, 236, 262, NEUTRAL_TEXT)
  fillRect(168, 276, 214, 286, AMBER_TEXT)
  fillRect(168, 500, 236, 512, NEUTRAL_TEXT)
  fillRect(168, 526, 214, 536, AMBER_TEXT)

  // Linha horizontal laranja de preço (não pode ser confundida com candles vermelhos)
  fillRect(225, 300, 1132, 301, ORANGE)

  // Linha de indicador sobreposto em verde (EMA) acima dos candles: deve ser filtrada como overlay
  for (let x = 470; x <= 800; x++) {
    const oy = 150 + Math.round(14 * Math.sin((x - 470) / 25))
    setPx(x, oy, OVERLAY_GREEN)
    setPx(x, oy + 1, OVERLAY_GREEN)
  }

  // Bollinger ciano (não classificado) e EMA amarela (não classificada) para realismo visual
  for (let x = 260; x <= 1120; x++) {
    const t = (x - 260) / 860
    const midY = Math.round(570 - t * 300)
    for (let d = -1; d <= 1; d += 2) {
      if (x <= 1120) {
        setPx(x, midY + d * 70, CYAN)
        if (x % 2 === 0) setPx(x, midY + d * 70 + 1, CYAN)
      }
    }
    setPx(x, midY + 2, YELLOW)
  }

  // Candles: 30 candles em tendência clara de alta (3 pequenas correções vermelhas)
  const py = (price: number) => Math.round(128 + (1 - price) * 547)
  const centers: number[] = []
  for (let i = 0; i < CANDLE_COUNT; i++) {
    const c = plan[i]
    const cx = Math.round(CX0 + i * ((CX1 - CX0) / (CANDLE_COUNT - 1)))
    centers.push(cx)
    const col = c.color === 'green' ? GREEN : RED
    const yHigh = py(c.high)
    const yLow = py(c.low)
    const yO = py(c.open)
    const yC = py(c.close)
    const bodyTop = Math.min(yO, yC)
    const bodyBot = Math.max(yO, yC)
    // Pavio (2 px de largura) e corpo (12 px de largura)
    fillRect(cx - 1, yHigh, cx, yLow, col)
    fillRect(cx - 6, bodyTop, cx + 5, bodyBot, col)
  }

  // Linha temporal vertical branca pontilhada (marca o candle em formação imediatamente à esquerda)
  for (let y = 132; y <= 672; y++) {
    if ((y - 132) % 10 < 5) setPx(DOTTED_X, y, WHITE_SOFT)
  }

  // Painel direito (fora da ROI): Invest / Expiração / Lucro + botões grandes ACIMA/ABAIXO
  fillRect(1141, 0, W - 1, 759, [17, 22, 32])
  fillRect(1160, 78, 1230, 86, NEUTRAL_TEXT)
  fillRect(1300, 78, 1376, 86, AMBER_TEXT)
  fillRect(1160, 96, 1230, 104, [150, 158, 172])
  fillRect(1300, 96, 1370, 104, NEUTRAL_TEXT)
  fillRect(1160, 120, 1230, 128, NEUTRAL_TEXT)
  fillRect(1300, 120, 1368, 128, AMBER_TEXT)
  // Botão grande verde ACIMA
  fillRect(1145, 160, 1384, 300, BTN_GREEN)
  fillRect(1210, 222, 1320, 238, [235, 245, 240])
  // Botão grande vermelho ABAIXO
  fillRect(1145, 330, 1384, 470, BTN_RED)
  fillRect(1210, 392, 1320, 408, [245, 238, 238])
  // Rodapé do painel: payout etc. (texto neutro)
  fillRect(1160, 520, 1240, 528, [150, 158, 172])
  fillRect(1300, 520, 1370, 528, NEUTRAL_TEXT)

  // Watermark "Ativar o Windows" (canto inferior direito, fora da ROI)
  fillRect(1175, 722, 1365, 730, [200, 205, 215])
  fillRect(1175, 738, 1300, 744, [185, 190, 200])

  // Taskbar branca do Windows (fora da ROI)
  fillRect(0, 760, W - 1, H - 1, TASKBAR)
  for (let k = 0; k < 6; k++) fillRect(200 + k * 90, 772, 236 + k * 90, 790, [120, 125, 135])

  return { width: W, height: H, data, centers }
}

async function main() {
  const plan = buildPlan()
  const { width, height, data, centers } = buildIqOptionRgba(plan)

  const extraction = extractChartFromImageData(width, height, data)
  const vm = extraction.visionMeta

  // 1) ROI: layout IQ Option detectado, excluindo barra superior, toolbar, painel direito, watermark e taskbar
  assert(extraction.chartArea, 'ROI não detectada')
  const area = extraction.chartArea
  assert(vm.roiSource === 'iq-option-layout', `ROI deveria ser iq-option-layout, veio ${vm.roiSource}`)
  assert(area.x >= 118 && area.x <= 128, `ROI x inicial inesperado: ${area.x}`)
  assert(area.y >= 120 && area.y <= 135, `ROI y inicial inesperado: ${area.y}`)
  assert(area.x + area.width <= 1142, `ROI invadiu painel direito: right=${area.x + area.width}`)
  assert(area.y + area.height <= 680, `ROI invadiu watermark/taskbar: bottom=${area.y + area.height}`)
  console.log(`PASS | ROI IQ Option: x=${area.x} y=${area.y} w=${area.width} h=${area.height} (fonte=${vm.roiSource})`)

  // 2) Barra de sentimento excluída
  assert(vm.excludedSentimentBar === true, 'Barra lateral de sentimento deveria ter sido excluída')
  assert(extraction.notes.some((n) => /Barra lateral de sentimento/i.test(n)), 'Nota de exclusão da barra de sentimento ausente')
  console.log('PASS | Barra lateral ACIMA/ABAIXO excluída da máscara de candles')

  // 3) Overlay verde filtrado
  assert(vm.overlayLinesFiltered >= 1, `Linha de indicador sobreposto deveria ser filtrada (overlayLinesFiltered=${vm.overlayLinesFiltered})`)
  console.log(`PASS | Overlay filter: ${vm.overlayLinesFiltered} fragmento(s) de linha de indicador filtrado(s)`)

  // 4) Linha temporal branca pontilhada + candle em formação
  assert(vm.dottedLineX !== null && vm.dottedLineX !== undefined, 'Linha temporal branca pontilhada não detectada')
  assert(vm.formingCandleDetected === true, 'Candle em formação não detectado via linha pontilhada')
  console.log(`PASS | Linha pontilhada em x=${vm.dottedLineX} • candle em formação índice=${vm.formingCandleIndex}`)

  // 5) Sequência completa de candles lida da esquerda para a direita
  const candles = extraction.candles
  assert(candles.length === CANDLE_COUNT, `Esperados ${CANDLE_COUNT} candles, extraídos ${candles.length}`)
  for (let i = 1; i < candles.length; i++) {
    assert(candles[i].x > candles[i - 1].x, `Candles fora de ordem em i=${i}`)
    assert(candles[i].index === i, `Índice fora de sequência em i=${i}`)
  }
  let colorMismatch = 0
  for (let i = 0; i < CANDLE_COUNT; i++) {
    if (candles[i].color !== plan[i].color) colorMismatch++
  }
  assert(colorMismatch === 0, `${colorMismatch} candle(s) com cor divergente da sequência gerada`)
  // Nenhum candle pode ter centro na região da barra de sentimento (x imagem < 185)
  assert(candles.every((c) => c.x + area.x > 185), 'Candle extraído dentro da região da barra de sentimento')
  // Tendência de alta preservada: último fechamento bem acima do primeiro
  const first = candles[0]
  const last = candles[candles.length - 1]
  assert(last.close > first.close + 0.35, `Sequência não preservou tendência de alta: first=${first.close.toFixed(3)} last=${last.close.toFixed(3)}`)
  assert(last.close > last.open && last.color === 'green', 'Último candle deveria ser verde (comprador)')
  // Posições horizontais próximas do planejado (compatibilidade de escala/ROI)
  for (let i = 0; i < CANDLE_COUNT; i++) {
    const expectedLocal = centers[i] - area.x
    assert(Math.abs(candles[i].x - expectedLocal) <= 4, `Candle ${i} em x=${candles[i].x}, esperado ~${expectedLocal}`)
  }
  console.log(`PASS | Sequência completa: ${candles.length}/${CANDLE_COUNT} candles, cores 100% corretas, ordem esquerda→direita, close inicial ${first.close.toFixed(3)} → final ${last.close.toFixed(3)}`)

  // 6) Formação flagged no último candle (imediatamente à esquerda da linha pontilhada)
  assert(vm.formingCandleIndex === candles.length - 1, `formingCandleIndex=${vm.formingCandleIndex} deveria ser ${candles.length - 1}`)
  assert(last.possiblyForming === true, 'Último candle deveria estar marcado como possiblyForming')
  assert(candles.slice(0, candles.length - 1).every((c) => !c.possiblyForming), 'Apenas o candle junto à linha pontilhada deve ser marcado como em formação')
  console.log('PASS | Candle em formação marcado imediatamente à esquerda da linha temporal branca pontilhada')

  // 7) Motor completo: S/R preenchidos, próximo candle + tendência provável, não-WAIT em tendência clara
  const visualRecognition = recognizeVisualIndicatorsFromPixels(width, height, data, extraction)
  const result = await analyzeChartFromExtraction({
    extraction,
    visualRecognition,
    candles: extraction.candles,
    options: { executionProfile: 'completo', riskProfile: 'conservador', recognitionMode: 'hybrid' },
    analysisTime: new Date('2026-12-04T12:00:00-03:00'),
    inputMeta: { imageHash: 'iq-option-synthetic-uptrend', fileName: 'iq_option_synthetic_uptrend.rgba' },
  })

  const structureSpec = result.specialists.find((s) => s.id === 'structure')
  const meta: any = structureSpec?.meta ?? {}
  assert(typeof meta.support === 'number' && Number.isFinite(meta.support), `Suporte numérico ausente no especialista estrutura: ${meta.support}`)
  assert(typeof meta.resistance === 'number' && Number.isFinite(meta.resistance), `Resistência numérica ausente no especialista estrutura: ${meta.resistance}`)
  assert(meta.support < meta.resistance, `Suporte (${meta.support}) deveria ser menor que resistência (${meta.resistance})`)
  assert(result.support && result.support !== 'N/D' && !/^N\/D/i.test(result.support), `result.support inválido: ${result.support}`)
  assert(result.resistance && result.resistance !== 'N/D' && !/^N\/D/i.test(result.resistance), `result.resistance inválido: ${result.resistance}`)
  assert(meta.supportLabel !== 'N/D' && meta.resistanceLabel !== 'N/D', 'Labels de S/R não podem ser N/D')
  console.log(`PASS | Suporte/Resistência preenchidos: ${result.support} / ${result.resistance}`)

  const proj = result.nextCandleProjection
  assert(!!proj, 'nextCandleProjection ausente')
  assert(typeof proj.triggerLabel === 'string' && proj.triggerLabel.length > 0, 'triggerLabel ausente')
  assert(typeof proj.trendProbable === 'string' && proj.trendProbable.length > 0, 'trendProbable ausente')
  assert(/ALTA/.test(proj.trendProbable), `trendProbable deveria indicar alta, veio ${proj.trendProbable}`)
  assert(typeof proj.trendExplanation === 'string' && proj.trendExplanation.length > 10, 'trendExplanation ausente')
  assert(['IMEDIATA', 'APÓS FECHAMENTO DO CANDLE', 'NO PRÓXIMO CANDLE', 'AGUARDAR'].includes(proj.entryTiming), `entryTiming inválido: ${proj.entryTiming}`)
  assert(proj.entryTiming !== 'AGUARDAR', `entryTiming não deveria ser AGUARDAR em tendência clara: ${proj.entryTiming}`)
  assert(proj.zone && proj.zone.type && proj.zone.type !== 'none', `zone deveria estar preenchida: ${JSON.stringify(proj.zone)}`)
  assert(typeof proj.zone.label === 'string' && proj.zone.label.length > 0 && proj.zone.label !== 'Sem zona relevante', `zone.label inválida: ${proj.zone?.label}`)
  assert(proj.direction === 'CALL', `Próximo candle deveria ser CALL, veio ${proj.direction} (bias ${proj.bias})`)
  assert(proj.confidence >= 70, `Confiança do próximo candle deveria ser >= 70 em setup claro, veio ${proj.confidence}`)
  assert(result.direction === 'CALL', `Motor deveria confirmar CALL, veio ${result.direction}`)
  assert(result.consensus.blocked === false, `Motor não deveria bloquear em tendência clara (blockReasons: ${result.consensus.blockReasons.join(' | ')})`)
  assert(result.consensus.setupQuality >= 70, `setupQuality deveria ser >= 70, veio ${result.consensus.setupQuality}`)
  const pa = result.specialists.find((s) => s.id === 'priceAction')
  const ncSpec = result.specialists.find((s) => s.id === 'nextCandle')
  assert(!!ncSpec && (ncSpec.meta as any).triggerLabel === proj.triggerLabel, 'meta do especialista nextCandle não propagou triggerLabel')
  console.log(`PASS | Motor completo: direção=${result.direction} setup=${result.consensus.setupQuality} bloqueado=${result.consensus.blocked}`)
  console.log(`PASS | Próximo candle: ${proj.direction} ${proj.confidence}% | gatilho="${proj.triggerLabel}" | tendência="${proj.trendProbable}" | entrada=${proj.entryTiming} | zona="${proj.zone.label}"`)

  // 8) UI: cartão principal = Próximo Candle (esquema colorido) + Tendência Provável
  const html = renderToStaticMarkup(createElement(AnalysisResultView, {
    result,
    imageUrl: 'data:image/png;base64,',
    onReset: () => {},
    onSaved: () => {},
    alreadySaved: false,
    revealCountdown: 0,
    signalRevealed: true,
  }))
  assert(html.includes('COMPRA (ALTA)'), 'UI: cartão principal deveria mostrar "COMPRA (ALTA)"')
  assert(html.includes('🟢'), 'UI: indicador verde de compra ausente no cartão principal')
  assert(html.includes(proj.triggerLabel), `UI: rótulo do gatilho/padrão ausente: ${proj.triggerLabel}`)
  assert(html.includes('Tendência') && html.includes('Diagnóstico Técnico'), 'UI: cartão de Tendência & Diagnóstico Técnico ausente')
  assert(html.includes('Tendência Macro') && html.includes('CONTINUAÇÃO DE ALTA'), 'UI: tendência macro + direção provável CONTINUAÇÃO DE ALTA ausentes')
  assert(html.includes('Estrutura') && html.includes('Price Action'), 'UI: bloco Estrutura & Price Action ausente')
  assert(html.includes('Padrão de Candle'), 'UI: bloco Padrão de Candle ausente')
  assert(html.includes('Indicadores'), 'UI: bloco Indicadores ausente')
  assert(html.includes('Motivo da decisão'), 'UI: motivo da decisão ausente')
  assert(html.includes(proj.trendExplanation.slice(0, 30)), 'UI: explicação objetiva da tendência ausente')
  assert(html.includes('Confiança da leitura'), 'UI: confiança dinâmica ausente')
  assert(html.includes(`${proj.confidence}%`), `UI: confiança ${proj.confidence}% ausente`)
  assert(html.includes('Nível de confiança:'), 'UI: nível de confiança ausente')
  assert(html.includes(result.support) && result.support !== 'N/D', 'UI: suporte preenchido ausente')
  assert(html.includes(result.resistance) && result.resistance !== 'N/D', 'UI: resistência preenchida ausente')
  assert(!html.includes('SINAL DO MOTOR (CONSENSO)'), 'UI: cartão antigo "SINAL DO MOTOR (CONSENSO)" ainda presente')
  assert(!html.includes('SINAL DO MOTOR'), 'UI: texto antigo "SINAL DO MOTOR" ainda presente')
  assert(!html.includes('>Aguardar fechamento do candle atual</p>'), 'UI: texto fixo "Aguardar fechamento do candle atual" ainda presente como rótulo de entrada')
  assert(!html.includes('(M1)'), 'UI: texto fixo "(M1)" ainda presente')
  assert(html.includes('#22c55e'), 'UI: desenho esquemático verde do próximo candle ausente')
  assert(html.includes('Three White Soldiers') || html.includes(proj.triggerLabel), 'UI: padrão/gatilho principal ausente')
  const previewHtml = renderToStaticMarkup(createElement(NextCandlePreview, { result }))
  assert(previewHtml.includes('Gatilho / padrão principal') && previewHtml.includes('Tendência provável'), 'UI: prévia do próximo candle sem gatilho/tendência')
  assert(previewHtml.includes(proj.triggerLabel), 'UI: prévia do próximo candle sem triggerLabel')
  assert(!previewHtml.includes('(M1)'), 'UI: prévia ainda com "(M1)" fixo')
  console.log('PASS | UI principal: "🟢 COMPRA (ALTA)" + gatilho + confiança %/nível + esquema verde + card Tendência & Diagnóstico Técnico (macro, estrutura, padrão, indicadores, motivo); sem textos fixos antigos')

  // 8.1) Esquema colorido: PUT = vermelho; WAIT = cinza (sem verde/vermelho)
  const putResult: any = {
    ...result,
    direction: 'PUT',
    signal: 'SELL',
    trend: 'BAIXA',
    nextCandleProjection: { ...proj, direction: 'PUT', bias: 'PUT', projectedColor: 'red', projectedOHLC: { open: 0.60, high: 0.66, low: 0.28, close: 0.35 }, triggerLabel: 'Bearish Engulfing em Zona de Supply', trendProbable: 'REVERSÃO DE BAIXA', entryTiming: 'NO PRÓXIMO CANDLE' },
  }
  const putHtml = renderToStaticMarkup(createElement(AnalysisResultView, {
    result: putResult, imageUrl: 'data:image/png;base64,', onReset: () => {}, onSaved: () => {}, alreadySaved: false, revealCountdown: 0, signalRevealed: true,
  }))
  assert(putHtml.includes('VENDA (BAIXA)'), 'UI PUT: cartão principal deveria mostrar VENDA (BAIXA)')
  assert(putHtml.includes('🔴'), 'UI PUT: indicador vermelho de venda ausente')
  assert(putHtml.includes('Tendência Macro') && putHtml.includes('REVERSÃO DE BAIXA'), 'UI PUT: tendência provável de reversão de baixa ausente')
  assert(putHtml.includes('#ef4444'), 'UI PUT: desenho esquemático vermelho ausente')
  assert(putHtml.includes('Bearish Engulfing em Zona de Supply'), 'UI PUT: rótulo de gatilho composto ausente')

  const waitResult: any = {
    ...result,
    direction: 'WAIT',
    signal: 'HOLD',
    trend: 'LATERAL',
    nextCandleProjection: { ...proj, direction: 'WAIT', bias: 'WAIT', projectedColor: 'doji', projectedOHLC: { open: 0.50, high: 0.55, low: 0.45, close: 0.50 }, triggerLabel: 'Estagnação: Dojis/Spinning Tops sem corpo (aguardar rompimento)', trendProbable: 'LATERAL', entryTiming: 'AGUARDAR' },
    consensus: { ...result.consensus, blocked: true, setupQuality: 0, noTrade: true },
  }
  const waitHtml = renderToStaticMarkup(createElement(AnalysisResultView, {
    result: waitResult, imageUrl: 'data:image/png;base64,', onReset: () => {}, onSaved: () => {}, alreadySaved: false, revealCountdown: 0, signalRevealed: true,
  }))
  assert(waitHtml.includes('AGUARDAR'), 'UI WAIT: cartão principal deveria mostrar AGUARDAR')
  assert(waitHtml.includes('⏳'), 'UI WAIT: indicador de aguardo ausente')
  assert(waitHtml.includes('Tendência Macro') && waitHtml.includes('LATERAL'), 'UI WAIT: tendência macro lateral ausente')
  assert(waitHtml.includes('rgba(148,163,184,0.35)'), 'UI WAIT: esquema neutro cinza ausente')
  assert(!waitHtml.includes('#22c55e') && !waitHtml.includes('#ef4444'), 'UI WAIT: esquema neutro não deve usar verde/vermelho')
  console.log('PASS | UI esquema colorido: PUT vermelho (#ef4444) e WAIT cinza (sem verde/vermelho) com rótulos e tendências correspondentes')
  console.log('ALL IQ OPTION SYNTHETIC FIXTURE TESTS PASSED')
}

main().catch((e) => {
  console.error('FAIL:', e?.message || e)
  process.exit(1)
})
