import type { Candle, ChartExtraction, DataAnomaly, DataIntegrityReport, ExtractionFingerprint, IntegrityAction, IntegrityCheck, IntegritySeverity, ModuleReadiness, SpecialistResult } from './types'
import { avg, clamp, stdDev } from './utils'

function sevAction(severity: IntegritySeverity): IntegrityAction {
  if (severity === 'BLOQUEIA') return 'NO_TRADE'
  if (severity === 'ALERTA') return 'TRADE_COM_CAUTELA'
  return 'OK'
}

function actionRank(a: IntegrityAction): number {
  if (a === 'NO_TRADE') return 3
  if (a === 'TRADE_COM_CAUTELA') return 2
  return 1
}

function maxAction(a: IntegrityAction, b: IntegrityAction): IntegrityAction {
  return actionRank(a) >= actionRank(b) ? a : b
}

function fingerprintExtraction(extraction: ChartExtraction, candles: Candle[]): ExtractionFingerprint {
  // Deterministic FNV-1a 32-bit over a stable representation.
  const base = {
    v: 1,
    w: extraction.imageWidth,
    h: extraction.imageHeight,
    area: extraction.chartArea ? [extraction.chartArea.x, extraction.chartArea.y, extraction.chartArea.width, extraction.chartArea.height] : null,
    n: candles.length,
    scale: extraction.scale,
    // Round to reduce floating noise but keep stable for same extraction output
    c: candles.map((c) => [
      Math.round(c.x * 1000) / 1000,
      Math.round(c.open * 100000) / 100000,
      Math.round(c.high * 100000) / 100000,
      Math.round(c.low * 100000) / 100000,
      Math.round(c.close * 100000) / 100000,
      c.color[0],
      c.possiblyForming ? 1 : 0,
    ]),
  }
  const str = JSON.stringify(base)
  let hash = 0x811c9dc5
  for (let i = 0; i < str.length; i++) {
    hash ^= str.charCodeAt(i)
    hash = Math.imul(hash, 0x01000193)
  }
  // convert to unsigned hex
  const hex = (hash >>> 0).toString(16).padStart(8, '0')
  return {
    hash: `fnv1a32-${hex}`,
    version: '1',
    candleCount: candles.length,
    width: extraction.imageWidth,
    height: extraction.imageHeight,
    chartArea: extraction.chartArea,
  }
}

function computeModuleReadiness(extraction: ChartExtraction, candles: Candle[]): ModuleReadiness[] {
  const n = candles.length
  const hasCandles = n > 0
  const ok = extraction.ok
  const defs: Array<Omit<ModuleReadiness, 'ready' | 'reason' | 'availableCandles'> & { min: number; check?: () => boolean; extraReason?: string }> = [
    { module: 'trend', minCandles: 20, min: 20, extraReason: 'EMA50/estrutura exigem histÃ³rico mÃ­nimo.' },
    { module: 'momentum', minCandles: 15, min: 15, extraReason: 'RSI/ROC precisam de sequÃªncia mÃ­nima.' },
    { module: 'bollinger', minCandles: 20, min: 20, extraReason: 'Bollinger(20,2) exige 20 candles.' },
    { module: 'structure', minCandles: 15, min: 15, extraReason: 'PivÃ´s/suporte-resistÃªncia exigem swing points.' },
    { module: 'priceAction', minCandles: 5, min: 5, extraReason: 'PadrÃµes de candle exigem ao menos 5 candles.' },
    { module: 'volumeFlow', minCandles: 10, min: 10, extraReason: 'Fluxo por range precisa de histÃ³rico mÃ­nimo.' },
    { module: 'macd', minCandles: 35, min: 35, extraReason: 'MACD(12,26,9) precisa de 35+ candles.' },
    { module: 'stochastic', minCandles: 20, min: 20, extraReason: 'EstocÃ¡stico(14,3,3) precisa de 20 candles.' },
    { module: 'divergence', minCandles: 30, min: 30, extraReason: 'DivergÃªncia RSI/preÃ§o precisa de pivÃ´s e histÃ³rico.' },
    { module: 'nextCandle', minCandles: 10, min: 10, extraReason: 'ProjeÃ§Ã£o precisa de sequÃªncia recente confiÃ¡vel.' },
    { module: 'visualRecognition', minCandles: 1, min: 1, extraReason: 'Depende da imagem/grÃ¡fico detectÃ¡vel.' },
  ]

  return defs.map((d) => {
    const availableCandles = n
    const baseReady = ok && hasCandles && n >= d.min
    let ready = baseReady
    let reason = ready
      ? `Pronto (${n} candles disponÃ­veis, mÃ­nimo ${d.min}).`
      : !ok
        ? 'ExtraÃ§Ã£o nÃ£o confiÃ¡vel.'
        : n < d.min
          ? `Dados insuficientes: ${n}/${d.min} candles. ${d.extraReason}`
          : `Sem dados suficientes. ${d.extraReason}`
    if (d.module === 'visualRecognition') {
      ready = !!extraction.chartArea && n >= 1
      reason = ready ? 'Ãrea do grÃ¡fico detectada para reconhecimento visual.' : 'Ãrea do grÃ¡fico nÃ£o detectada com seguranÃ§a.'
    }
    return { module: d.module, ready, reason, minCandles: d.min, availableCandles }
  })
}

export function analyzeDataIntegrity(extraction: ChartExtraction, candles: Candle[]): { report: DataIntegrityReport; result: SpecialistResult } {
  const issues: string[] = []
  const checks: IntegrityCheck[] = []
  const anomalies: DataAnomaly[] = []
  let score = 100

  const addCheck = (
    name: string,
    ok: boolean,
    detail: string,
    penalty = 0,
    severity: IntegritySeverity = ok ? 'INFO' : 'ALERTA',
    action?: IntegrityAction,
    code?: string
  ) => {
    const finalAction = action ?? (ok ? 'OK' : sevAction(severity))
    checks.push({ name, ok, detail, severity: ok ? 'INFO' : severity, action: ok ? 'OK' : finalAction, code })
    if (!ok) {
      issues.push(`[${severity}] ${detail}`)
      score -= penalty
    }
  }

  addCheck(
    'ExtraÃ§Ã£o OK',
    extraction.ok,
    extraction.ok ? 'ExtraÃ§Ã£o visual concluiu com dados mÃ­nimos.' : 'ExtraÃ§Ã£o visual nÃ£o produziu dados mÃ­nimos confiÃ¡veis.',
    35,
    extraction.ok ? 'INFO' : 'BLOQUEIA',
    extraction.ok ? 'OK' : 'NO_TRADE',
    'EXTRACTION_OK'
  )

  addCheck(
    'Ãrea do grÃ¡fico detectada',
    !!extraction.chartArea,
    extraction.chartArea ? 'Ãrea do grÃ¡fico identificada.' : 'Ãrea do grÃ¡fico nÃ£o identificada com seguranÃ§a.',
    10,
    extraction.chartArea ? 'INFO' : 'ALERTA',
    extraction.chartArea ? 'OK' : 'TRADE_COM_CAUTELA',
    'CHART_AREA'
  )

  const minCandlesHard = candles.length >= 5
  const minCandlesRecommended = candles.length >= 10
  addCheck(
    'Candles detectados',
    minCandlesRecommended,
    `Candles detectados: ${candles.length}.`,
    minCandlesRecommended ? 0 : (minCandlesHard ? 15 : 30),
    minCandlesHard ? 'ALERTA' : 'BLOQUEIA',
    minCandlesHard ? 'TRADE_COM_CAUTELA' : 'NO_TRADE',
    'CANDLE_COUNT'
  )

  const qualityOk = extraction.qualityScore >= 35
  addCheck(
    'Qualidade da imagem',
    qualityOk,
    `Qualidade da imagem: ${extraction.qualityScore}%.`,
    qualityOk ? 0 : extraction.qualityScore >= 20 ? 15 : 25,
    extraction.qualityScore < 20 ? 'BLOQUEIA' : 'ALERTA',
    extraction.qualityScore < 20 ? 'NO_TRADE' : 'TRADE_COM_CAUTELA',
    'IMAGE_QUALITY'
  )

  // OHLC/coherence checks
  let invalidCandleCount = 0
  let duplicateXCount = 0
  let zeroRangeCount = 0
  let outOfBoundsCount = 0
  const seenX = new Set<number>()
  for (const c of candles) {
    const finite = [c.open, c.high, c.low, c.close, c.range, c.body].every(Number.isFinite)
    const ohlcOk = c.high >= Math.max(c.open, c.close) - 0.0001 && c.low <= Math.min(c.open, c.close) + 0.0001 && c.high >= c.low
    const rangeOk = c.range >= 0 && c.body >= 0 && c.upperWick >= -0.0001 && c.lowerWick >= -0.0001
    if (!finite || !ohlcOk || !rangeOk) invalidCandleCount++
    if (c.range <= 0.00001) zeroRangeCount++
    if (c.open < -0.01 || c.open > 1.01 || c.close < -0.01 || c.close > 1.01 || c.high < -0.01 || c.high > 1.01 || c.low < -0.01 || c.low > 1.01) outOfBoundsCount++
    const xr = Math.round(c.x)
    if (seenX.has(xr)) duplicateXCount++
    seenX.add(xr)
  }

  addCheck(
    'OHLC coerente',
    invalidCandleCount === 0,
    invalidCandleCount === 0 ? 'Nenhum candle com OHLC inconsistente.' : `${invalidCandleCount} candle(s) com OHLC inconsistente/valores invÃ¡lidos.`,
    invalidCandleCount === 0 ? 0 : Math.min(20, invalidCandleCount * 2),
    invalidCandleCount > Math.max(2, candles.length * 0.15) ? 'BLOQUEIA' : 'ALERTA',
    invalidCandleCount > Math.max(2, candles.length * 0.15) ? 'NO_TRADE' : 'TRADE_COM_CAUTELA',
    'OHLC_COHERENCE'
  )

  addCheck(
    'Ranges vÃ¡lidos',
    zeroRangeCount <= Math.max(1, Math.floor(candles.length * 0.1)),
    zeroRangeCount === 0 ? 'Nenhum candle com range zero.' : `${zeroRangeCount} candle(s) com range praticamente zero (possÃ­vel ruÃ­do/doji extremo).`,
    zeroRangeCount <= Math.max(1, Math.floor(candles.length * 0.1)) ? 0 : 8,
    'ALERTA',
    'TRADE_COM_CAUTELA',
    'ZERO_RANGE'
  )

  addCheck(
    'Escala normalizada',
    outOfBoundsCount === 0,
    outOfBoundsCount === 0 ? 'Valores dentro da escala normalizada esperada.' : `${outOfBoundsCount} candle(s) fora da escala normalizada (0-1).`,
    outOfBoundsCount === 0 ? 0 : 10,
    outOfBoundsCount > Math.max(2, candles.length * 0.1) ? 'BLOQUEIA' : 'ALERTA',
    outOfBoundsCount > Math.max(2, candles.length * 0.1) ? 'NO_TRADE' : 'TRADE_COM_CAUTELA',
    'SCALE_BOUNDS'
  )

  addCheck(
    'Duplicidade de posiÃ§Ã£o X',
    duplicateXCount <= Math.max(1, Math.floor(candles.length * 0.1)),
    duplicateXCount === 0 ? 'Sem duplicidade relevante de posiÃ§Ãµes de candles.' : `${duplicateXCount} possÃ­vel(is) duplicidade(s) de posiÃ§Ã£o X (pode indicar sobreposiÃ§Ã£o/ruÃ­do).`,
    duplicateXCount <= Math.max(1, Math.floor(candles.length * 0.1)) ? 0 : 6,
    'ALERTA',
    'TRADE_COM_CAUTELA',
    'DUPLICATE_X'
  )

  // Time/order issues
  let orderIssues = 0
  for (let i = 1; i < candles.length; i++) {
    if (candles[i].x < candles[i - 1].x) orderIssues++
  }
  addCheck(
    'Ordem temporal/espacial',
    orderIssues === 0,
    orderIssues === 0 ? 'SequÃªncia de candles em ordem consistente.' : `${orderIssues} inversÃ£o(Ãµes) de ordem detectadas na sequÃªncia de candles.`,
    orderIssues === 0 ? 0 : 10,
    orderIssues > 3 ? 'BLOQUEIA' : 'ALERTA',
    orderIssues > 3 ? 'NO_TRADE' : 'TRADE_COM_CAUTELA',
    'ORDER'
  )


  // 3.2 Outliers/anomalies
  const ranges = candles.map(c => c.range).filter((v) => Number.isFinite(v))
  const closes = candles.map(c => c.close).filter((v) => Number.isFinite(v))
  const medianRange = ranges.length ? [...ranges].sort((a, b) => a - b)[Math.floor(ranges.length / 2)] : 0
  const meanRange = ranges.length ? avg(ranges) : 0
  const atrProxy = ranges.length >= 14 ? avg(ranges.slice(-14)) : meanRange
  const outlierThreshold = Math.max(atrProxy * 3, medianRange * 4, 0.12)

  let outlierCount = 0
  for (let i = 0; i < candles.length; i++) {
    const c = candles[i]
    if (c.range > outlierThreshold && c.range > 0.05) {
      outlierCount++
      anomalies.push({
        type: 'outlier_range',
        severity: 'ALERTA',
        action: 'TRADE_COM_CAUTELA',
        detail: `Candle ${i} com range outlier (${c.range.toFixed(5)} > limiar ${outlierThreshold.toFixed(5)}; ATR proxy ${atrProxy.toFixed(5)}).`,
        candleIndex: i,
      })
    }
  }
  addCheck(
    'Outliers de range',
    outlierCount === 0,
    outlierCount === 0 ? 'Sem candles com range outlier extremo.' : `${outlierCount} candle(s) com range outlier (possÃ­vel distorÃ§Ã£o de escala/ruÃ­do).`,
    outlierCount === 0 ? 0 : Math.min(12, outlierCount * 3),
    outlierCount > Math.max(2, candles.length * 0.1) ? 'BLOQUEIA' : 'ALERTA',
    outlierCount > Math.max(2, candles.length * 0.1) ? 'NO_TRADE' : 'TRADE_COM_CAUTELA',
    'OUTLIER_RANGE'
  )

  // Impossible gaps (open vs previous close in normalized space)
  let gapCount = 0
  for (let i = 1; i < candles.length; i++) {
    const prev = candles[i - 1]
    const cur = candles[i]
    const gap = Math.abs(cur.open - prev.close)
    const gapLimit = Math.max(atrProxy * 3, medianRange * 4, 0.15)
    if (gap > gapLimit) {
      gapCount++
      anomalies.push({
        type: 'impossible_gap',
        severity: 'ALERTA',
        action: 'TRADE_COM_CAUTELA',
        detail: `Gap anormal entre candle ${i - 1} e ${i} (gap ${gap.toFixed(5)} > limiar ${gapLimit.toFixed(5)}).`,
        candleIndex: i,
      })
    }
  }
  addCheck(
    'Gaps anormais',
    gapCount === 0,
    gapCount === 0 ? 'Sem gaps impossÃ­veis/anormais na sequÃªncia.' : `${gapCount} gap(s) anormal(is) detectado(s) entre candles.`,
    gapCount === 0 ? 0 : Math.min(12, gapCount * 4),
    gapCount > 2 ? 'BLOQUEIA' : 'ALERTA',
    gapCount > 2 ? 'NO_TRADE' : 'TRADE_COM_CAUTELA',
    'IMPOSSIBLE_GAP'
  )

  // Low variance / static sequence / non-chart
  const closeStd = closes.length >= 5 ? stdDev(closes.slice(-Math.min(30, closes.length))) : 0
  const rangeStd = ranges.length >= 5 ? stdDev(ranges.slice(-Math.min(30, ranges.length))) : 0
  const uniqueCloses = new Set(closes.map(v => v.toFixed(5))).size
  const uniqueRanges = new Set(ranges.map(v => v.toFixed(5))).size
  const lowVariance = closes.length >= 10 && closeStd < 0.002 && rangeStd < 0.001
  const staticLike = closes.length >= 10 && (uniqueCloses <= Math.max(2, Math.floor(closes.length * 0.1)) || uniqueRanges <= 2)
  const nonChartLike = !extraction.ok || candles.length < 5 || (extraction.qualityScore < 15 && candles.length < 10)
  const corruptedLike = invalidCandleCount > Math.max(3, candles.length * 0.25) || outOfBoundsCount > Math.max(3, candles.length * 0.25)

  if (lowVariance || staticLike) {
    anomalies.push({
      type: 'static_sequence',
      severity: 'BLOQUEIA',
      action: 'NO_TRADE',
      detail: `SequÃªncia com baixa variÃ¢ncia (closeStd=${closeStd.toFixed(6)}, rangeStd=${rangeStd.toFixed(6)}, uniqueCloses=${uniqueCloses}, uniqueRanges=${uniqueRanges}). PossÃ­vel imagem estÃ¡tica/ruÃ­do.`,
    })
  }
  if (corruptedLike) {
    anomalies.push({
      type: 'corrupted_data',
      severity: 'BLOQUEIA',
      action: 'NO_TRADE',
      detail: `Dados corrompidos/inconsistentes (invalidOHLC=${invalidCandleCount}, outOfBounds=${outOfBoundsCount}).`,
    })
  }
  if (nonChartLike) {
    anomalies.push({
      type: 'non_chart',
      severity: 'BLOQUEIA',
      action: 'NO_TRADE',
      detail: `Imagem provavelmente nÃ£o Ã© grÃ¡fico vÃ¡lido (ok=${extraction.ok}, candles=${candles.length}, qualidade=${extraction.qualityScore}).`,
    })
  }

  addCheck(
    'VariÃ¢ncia mÃ­nima (anti-estÃ¡tico)',
    !(lowVariance || staticLike),
    !(lowVariance || staticLike)
      ? `VariaÃ§Ã£o de preÃ§o compatÃ­vel com grÃ¡fico (closeStd=${closeStd.toFixed(6)}).`
      : `SequÃªncia com baixa variÃ¢ncia / aspecto estÃ¡tico (closeStd=${closeStd.toFixed(6)}, rangeStd=${rangeStd.toFixed(6)}).`,
    !(lowVariance || staticLike) ? 0 : 30,
    'BLOQUEIA',
    'NO_TRADE',
    'STATIC_SEQUENCE'
  )

  addCheck(
    'Imagem parece grÃ¡fico vÃ¡lido',
    !nonChartLike,
    !nonChartLike ? 'Sinais mÃ­nimos compatÃ­veis com grÃ¡fico de candles.' : 'Sinais insuficientes de grÃ¡fico vÃ¡lido (possÃ­vel imagem nÃ£o-grÃ¡fico/corrompida).',
    !nonChartLike ? 0 : 35,
    'BLOQUEIA',
    'NO_TRADE',
    'NON_CHART'
  )

  // Extraction quality issues passed through
  for (const qi of extraction.qualityIssues) {
    issues.push(`[ALERTA] Qualidade extraÃ§Ã£o: ${qi}`)
    score -= 3
    anomalies.push({
      type: 'scale_distortion',
      severity: 'ALERTA',
      action: 'TRADE_COM_CAUTELA',
      detail: `Qualidade extraÃ§Ã£o: ${qi}`,
    })
  }

  // Last candle forming
  const last = candles[candles.length - 1]
  if (last?.possiblyForming) {
    issues.push('[ALERTA] Ãšltimo candle possivelmente em formaÃ§Ã£o; confirmaÃ§Ã£o no fechamento Ã© recomendada.')
    score -= 6
    checks.push({ name: 'Ãšltimo candle fechado', ok: false, detail: 'Ãšltimo candle possivelmente em formaÃ§Ã£o (borda/incompleto).', severity: 'ALERTA', action: 'TRADE_COM_CAUTELA', code: 'LAST_CANDLE_FORMING' })
    anomalies.push({
      type: 'insufficient_data',
      severity: 'ALERTA',
      action: 'TRADE_COM_CAUTELA',
      detail: 'Ãšltimo candle possivelmente em formaÃ§Ã£o (borda direita).',
      candleIndex: candles.length - 1,
    })
  } else {
    checks.push({ name: 'Ãšltimo candle fechado', ok: true, detail: 'Sem indÃ­cio forte de candle incompleto na borda direita.', severity: 'INFO', action: 'OK', code: 'LAST_CANDLE_FORMING' })
  }

  // 3.3 / 3.4 readiness
  const moduleReadiness = computeModuleReadiness(extraction, candles)
  const notReady = moduleReadiness.filter(m => !m.ready)
  if (notReady.length > 0) {
    issues.push(`[INFO] MÃ³dulos sem dados mÃ­nimos: ${notReady.map(m => m.module).join(', ')}.`)
  }

  // 3.5 fingerprint
  const fingerprint = fingerprintExtraction(extraction, candles)

  // Final scoring / action
  score = clamp(Math.round(score), 0, 100)

  let recommendedAction: IntegrityAction = 'OK'
  for (const c of checks) {
    if (!c.ok && c.action) recommendedAction = maxAction(recommendedAction, c.action)
  }
  for (const a of anomalies) {
    recommendedAction = maxAction(recommendedAction, a.action)
  }
  // hard rules
  if (corruptedLike || nonChartLike || (lowVariance || staticLike)) recommendedAction = 'NO_TRADE'
  if (candles.length < 5 || !extraction.ok) recommendedAction = 'NO_TRADE'

  const severitySummary = {
    bloqueia: checks.filter(c => !c.ok && c.severity === 'BLOQUEIA').length + anomalies.filter(a => a.severity === 'BLOQUEIA').length,
    alerta: checks.filter(c => !c.ok && c.severity === 'ALERTA').length + anomalies.filter(a => a.severity === 'ALERTA').length,
    info: checks.filter(c => c.severity === 'INFO').length,
  }

  const dataClass: DataIntegrityReport['dataClass'] = (corruptedLike || nonChartLike || (lowVariance || staticLike))
    ? 'corrompido'
    : (!extraction.ok || candles.length < 10)
      ? 'insuficiente'
      : 'suficiente'

  const status: DataIntegrityReport['status'] = recommendedAction === 'NO_TRADE'
    ? 'critical'
    : recommendedAction === 'TRADE_COM_CAUTELA' || score < 75
      ? 'warning'
      : 'ok'

  const report: DataIntegrityReport = {
    status,
    score,
    issues: Array.from(new Set(issues)),
    checks,
    recommendedAction,
    severitySummary,
    anomalies,
    moduleReadiness,
    fingerprint,
    dataClass,
  }

  const topAnomalies = anomalies.slice(0, 4).map(a => a.detail)
  const blockedModules = moduleReadiness.filter(m => !m.ready).map(m => m.module)

  const result: SpecialistResult = {
    id: 'dataIntegrity',
    name: 'IA 00 - Integridade dos Dados',
    role: 'Valida qualidade dos dados extraÃ­dos (OHLC, duplicidade, ordem, completude, outliers e prontidÃ£o por mÃ³dulo)',
    status: status === 'critical' ? 'blocked' : 'ok',
    direction: 'WAIT',
    technicalConfidence: score,
    dataQuality: score,
    evidences: [
      { label: 'Status integridade', value: status.toUpperCase() },
      { label: 'Score integridade', value: `${score}/100` },
      { label: 'AÃ§Ã£o recomendada', value: recommendedAction },
      { label: 'Classe dos dados', value: dataClass },
      { label: 'Candles vÃ¡lidos (amostra)', value: `${Math.max(0, candles.length - invalidCandleCount)}/${candles.length}` },
      { label: 'Duplicidades X', value: String(duplicateXCount) },
      { label: 'InconsistÃªncias OHLC', value: String(invalidCandleCount) },
      { label: 'Anomalias detectadas', value: String(anomalies.length) },
      { label: 'MÃ³dulos sem prontidÃ£o', value: blockedModules.length > 0 ? blockedModules.join(', ') : 'nenhum' },
      { label: 'Fingerprint extraÃ§Ã£o', value: fingerprint.hash },
    ],
    missing: [
      ...report.issues.filter(i => /nÃ£o identificad|insuficiente|incompleto|formaÃ§Ã£o|corrompid|nÃ£o-grÃ¡fico/i.test(i)).slice(0, 8),
      ...notReady.slice(0, 6).map(m => `MÃ³dulo ${m.module}: ${m.reason}`),
    ],
    justification: report.issues.length === 0
      ? 'Dados visuais consistentes para anÃ¡lise. Ainda assim, a extraÃ§Ã£o Ã© baseada em imagem (normalizaÃ§Ã£o visual), nÃ£o em feed oficial da corretora.'
      : `Foram detectados pontos de atenÃ§Ã£o na integridade dos dados (${recommendedAction}): ${[...report.issues.slice(0, 4), ...topAnomalies].slice(0, 5).join(' | ')}`,
    meta: { report },
  }

  return { report, result }
}

