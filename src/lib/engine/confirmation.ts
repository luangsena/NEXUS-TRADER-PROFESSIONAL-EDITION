import type { Candle, ChartExtraction, ConfirmationChecklistItem, DataIntegrityReport, Direction, RiskCategory, RiskItem, RiskProfile, SpecialistResult } from './types'
import { clamp, formatNum } from './utils'

interface ConfirmationInput {
  specialists: SpecialistResult[]
  candles: Candle[]
  extraction: ChartExtraction
  dataIntegrity: DataIntegrityReport
  /** Perfil de risco (default: conservador). Afeta apenas thresholds. */
  riskProfile?: RiskProfile
  /** Razão R/R estimada (reward/risk). Opcional. */
  riskRewardRatio?: number | null
  /** Contexto auxiliar para checklist. */
  regimeAvoid?: boolean
  regimeLabel?: string
  adx14?: number | null
  bbPercentB?: number | null
  bbBandwidth?: number | null
  hasClearTrigger?: boolean
}

function getMeta(s?: SpecialistResult): Record<string, unknown> {
  return (s?.meta && typeof s.meta === 'object') ? (s.meta as Record<string, unknown>) : {}
}

function risk(type: RiskCategory, severity: RiskItem['severity'], message: string, code?: string): RiskItem {
  return { type, severity, message, code }
}

function profileThresholds(profile: RiskProfile) {
  // 18.5: conservador padrão; perfis alteram apenas thresholds (não lógica base)
  switch (profile) {
    case 'agressivo':
      return {
        minAgreement: 0.35,
        maxContradictions: 3,
        maxRiskFlags: 6,
        minConfluence: 2,
        minRR: 0.8,
        qualityNoTrade: 15,
        chopAdxMax: 14,
        chopBandwidthMax: 0.008,
      }
    case 'moderado':
      return {
        minAgreement: 0.40,
        maxContradictions: 2,
        maxRiskFlags: 5,
        minConfluence: 2,
        minRR: 1.0,
        qualityNoTrade: 18,
        chopAdxMax: 16,
        chopBandwidthMax: 0.01,
      }
    case 'conservador':
    default:
      return {
        minAgreement: 0.45,
        maxContradictions: 2,
        maxRiskFlags: 4,
        minConfluence: 3,
        minRR: 1.2,
        qualityNoTrade: 20,
        chopAdxMax: 18,
        chopBandwidthMax: 0.012,
      }
  }
}

export function analyzeConfirmation(input: ConfirmationInput): SpecialistResult {
  const { specialists, candles, extraction, dataIntegrity } = input
  const riskProfile: RiskProfile = input.riskProfile ?? 'conservador'
  const th = profileThresholds(riskProfile)

  const evidences: SpecialistResult['evidences'] = []
  const missing: string[] = []
  const reasons: string[] = []
  const riskFlags: string[] = []
  const confirmations: string[] = []
  const contradictions: string[] = []
  const riskItems: RiskItem[] = []
  const checklist: ConfirmationChecklistItem[] = []

  const usable = specialists.filter(s => s.status === 'ok' && !['visual', 'confirmation', 'dataIntegrity'].includes(s.id))
  const calls = usable.filter(s => s.direction === 'CALL')
  const puts = usable.filter(s => s.direction === 'PUT')
  const waits = usable.filter(s => s.direction === 'WAIT')

  evidences.push({ label: 'Especialistas utilizáveis', value: String(usable.length) })
  evidences.push({ label: 'CALL / PUT / WAIT', value: `${calls.length} / ${puts.length} / ${waits.length}` })
  evidences.push({ label: 'Perfil de risco', value: riskProfile })

  // Gatilho forte de Próximo Candle (Price Action puro): prevalece sobre indicadores externos ausentes/divergentes.
  const nextSpec = specialists.find(s => s.id === 'nextCandle')
  const nextSpecMeta = getMeta(nextSpec)
  const nextSpecConf = typeof nextSpecMeta.nextCandleConfidence === 'number' ? nextSpecMeta.nextCandleConfidence : (nextSpec?.technicalConfidence ?? 0)
  const nextSpecDir: Direction = nextSpec?.direction === 'CALL' || nextSpec?.direction === 'PUT' ? nextSpec.direction : 'WAIT'
  const paStrongTrigger = nextSpec?.status === 'ok' && nextSpecMeta.triggerConfirmed === true && nextSpecMeta.stagnation !== true && nextSpecDir !== 'WAIT' && nextSpecConf >= 60

  const tallyDominant: Direction = calls.length > puts.length ? 'CALL' : puts.length > calls.length ? 'PUT' : 'WAIT'
  const dominant: Direction = paStrongTrigger ? nextSpecDir : tallyDominant
  const dominantCount = dominant === 'CALL' ? calls.length : dominant === 'PUT' ? puts.length : 0
  const oppositeCount = dominant === 'CALL' ? puts.length : dominant === 'PUT' ? calls.length : Math.max(calls.length, puts.length)
  const agreementRatio = paStrongTrigger
    ? Math.max(usable.length > 0 ? dominantCount / usable.length : 0, 0.5)
    : (usable.length > 0 ? dominantCount / usable.length : 0)
  if (paStrongTrigger) {
    confirmations.push(`Gatilho forte de Próximo Candle (${nextSpecDir}, ${nextSpecConf}%): ${String(nextSpecMeta.triggerLabel ?? 'padrão de Price Action confirmado')}.`)
  }

  if (dominant !== 'WAIT') {
    evidences.push({ label: 'Direção dominante', value: `${dominant} (${dominantCount}/${usable.length})` })
    evidences.push({ label: 'Concordância', value: `${formatNum(agreementRatio * 100, 1)}%` })
  } else {
    evidences.push({ label: 'Direção dominante', value: 'Sem dominância' })
  }

  // Data integrity (3.1/3.2/3.3 integration)
  if (dataIntegrity.recommendedAction === 'NO_TRADE' || dataIntegrity.dataClass === 'corrompido' || dataIntegrity.status === 'critical') {
    const msg = `Integridade dos dados crítica (${dataIntegrity.score}/100, ação=${dataIntegrity.recommendedAction}, classe=${dataIntegrity.dataClass}).`
    riskFlags.push(msg)
    contradictions.push('Dados insuficientes/corrompidos para confirmar qualquer sinal.')
    riskItems.push(risk('RISCO_DADO', 'BLOQUEIA', msg, 'DATA_INTEGRITY_CRITICAL'))
  } else if (dataIntegrity.status === 'warning' || dataIntegrity.recommendedAction === 'TRADE_COM_CAUTELA') {
    const msg = `Integridade dos dados com alertas (${dataIntegrity.score}/100, ação=${dataIntegrity.recommendedAction}).`
    riskFlags.push(msg)
    riskItems.push(risk('RISCO_DADO', 'ALERTA', msg, 'DATA_INTEGRITY_WARNING'))
  } else {
    confirmations.push(`Integridade dos dados aceitável (${dataIntegrity.score}/100).`)
  }

  if (dataIntegrity.anomalies?.length) {
    for (const a of dataIntegrity.anomalies.slice(0, 4)) {
      const msg = `Anomalia [${a.severity}] ${a.type}: ${a.detail}`
      riskFlags.push(msg)
      riskItems.push(risk('RISCO_DADO', a.severity, msg, `ANOMALY_${a.type.toUpperCase()}`))
    }
  }

  const blockedModules = (dataIntegrity.moduleReadiness ?? []).filter(m => !m.ready)
  if (blockedModules.length > 0) {
    missing.push(...blockedModules.slice(0, 6).map(m => `Módulo ${m.module} sem dados mínimos: ${m.reason}`))
    const msg = `Módulos sem prontidão: ${blockedModules.map(m => m.module).join(', ')}`
    riskFlags.push(msg)
    riskItems.push(risk('RISCO_DADO', 'ALERTA', msg, 'MODULES_NOT_READY'))
  }

  // Extraction quality
  if (extraction.qualityScore < 35) {
    const msg = `Qualidade visual baixa (${extraction.qualityScore}%).`
    riskFlags.push(msg)
    riskItems.push(risk('RISCO_DADO', extraction.qualityScore < th.qualityNoTrade ? 'BLOQUEIA' : 'ALERTA', msg, 'LOW_IMAGE_QUALITY'))
  }
  if (candles.length < 20) {
    const msg = `Amostra curta (${candles.length} candles).`
    riskFlags.push(msg)
    riskItems.push(risk('RISCO_DADO', candles.length < 12 ? 'BLOQUEIA' : 'ALERTA', msg, 'SHORT_SAMPLE'))
  }
  if (extraction.timeframe === 'UNKNOWN') {
    const msg = 'Timeframe não identificado (expiração/entrada devem ser confirmadas manualmente).'
    riskFlags.push(msg)
    riskItems.push(risk('RISCO_EXECUCAO', 'ALERTA', msg, 'UNKNOWN_TIMEFRAME'))
  }
  if (extraction.marketType === 'otc') {
    const msg = 'Mercado OTC: maior ruído/manipulação potencial.'
    riskFlags.push(msg)
    riskItems.push(risk('RISCO_MERCADO', 'ALERTA', msg, 'OTC_MARKET'))
  }

  const last = candles[candles.length - 1]
  const candleClosed = !last?.possiblyForming
  if (last?.possiblyForming) {
    const msg = 'Último candle possivelmente em formação.'
    riskFlags.push(msg)
    contradictions.push('Sinal sem confirmação do fechamento do candle atual.')
    riskItems.push(risk('RISCO_EXECUCAO', 'ALERTA', msg, 'CANDLE_FORMING'))
  } else {
    confirmations.push('Último candle aparenta estar fechado (sem flag de formação).')
  }

  // Contradiction checks
  if (dominant !== 'WAIT' && oppositeCount > 0) {
    const ratioOpp = oppositeCount / Math.max(1, dominantCount)
    if (ratioOpp >= 0.7) {
      const msg = `Alta contradição: ${oppositeCount} especialista(s) contra ${dominantCount} a favor.`
      contradictions.push(msg)
      riskItems.push(risk('RISCO_CONFLITO', 'BLOQUEIA', msg, 'HIGH_CONTRADICTION'))
    } else if (ratioOpp >= 0.4) {
      const msg = `Contradição moderada: ${oppositeCount} especialista(s) na direção oposta.`
      contradictions.push(msg)
      riskItems.push(risk('RISCO_CONFLITO', 'ALERTA', msg, 'MODERATE_CONTRADICTION'))
    }
  }

  // Regime caution
  const regime = specialists.find(s => s.id === 'regime')
  const regimeMeta = getMeta(regime)
  const regimeAvoid = input.regimeAvoid ?? !!regimeMeta.avoid
  const regimeLabel = input.regimeLabel ?? String(regimeMeta.regimeLabel ?? '')
  const adx14 = input.adx14 ?? (typeof regimeMeta.adx14 === 'number' ? regimeMeta.adx14 : null)
  if (regime?.status === 'ok' && regimeAvoid) {
    const msg = `Regime desfavorável: ${String(regimeMeta.avoidReason ?? regimeMeta.regimeLabel ?? 'evitar')}.`
    riskFlags.push(msg)
    riskItems.push(risk('RISCO_MERCADO', 'BLOQUEIA', msg, 'REGIME_AVOID'))
  } else if (regime?.status === 'ok') {
    confirmations.push(`Regime não bloqueante (${regimeLabel || 'ok'}).`)
  }

  // Trend/PA contradiction
  const trend = specialists.find(s => s.id === 'trend')
  const pa = specialists.find(s => s.id === 'priceAction')
  const structure = specialists.find(s => s.id === 'structure')
  if (trend?.status === 'ok' && pa?.status === 'ok' && trend.direction !== 'WAIT' && pa.direction !== 'WAIT' && trend.direction !== pa.direction) {
    const msg = `Tendência (${trend.direction}) e Price Action (${pa.direction}) em conflito.`
    contradictions.push(msg)
    riskItems.push(risk('RISCO_CONFLITO', 'ALERTA', msg, 'TREND_PA_CONFLICT'))
  }
  if (trend?.status === 'ok' && structure?.status === 'ok' && trend.direction !== 'WAIT' && structure.direction !== 'WAIT' && trend.direction !== structure.direction) {
    const msg = `Tendência (${trend.direction}) e Estrutura (${structure.direction}) em conflito.`
    contradictions.push(msg)
    riskItems.push(risk('RISCO_CONFLITO', 'ALERTA', msg, 'TREND_STRUCTURE_CONFLICT'))
  }

  // RSI overbought/oversold without turn
  const momentum = specialists.find(s => s.id === 'momentum')
  const mMeta = getMeta(momentum)
  const rsi14 = typeof mMeta.rsi14 === 'number' ? mMeta.rsi14 : null
  const rsi14Prev = typeof mMeta.rsi14Prev === 'number' ? mMeta.rsi14Prev : null
  if (rsi14 !== null) {
    if (rsi14 > 70 && dominant === 'CALL' && !(rsi14Prev !== null && rsi14 < rsi14Prev)) {
      const msg = 'RSI em sobrecompra sem confirmação de queda; CALL pode estar atrasado.'
      riskFlags.push(msg)
      riskItems.push(risk('RISCO_MERCADO', 'ALERTA', msg, 'RSI_OVERBOUGHT_NO_TURN'))
    }
    if (rsi14 < 30 && dominant === 'PUT' && !(rsi14Prev !== null && rsi14 > rsi14Prev)) {
      const msg = 'RSI em sobrevenda sem confirmação de alta; PUT pode estar atrasado.'
      riskFlags.push(msg)
      riskItems.push(risk('RISCO_MERCADO', 'ALERTA', msg, 'RSI_OVERSOLD_NO_TURN'))
    }
  }

  // Bollinger touch without rejection
  const boll = specialists.find(s => s.id === 'bollinger')
  const bMeta = getMeta(boll)
  const touchedUpper = !!bMeta.touchedUpper
  const touchedLower = !!bMeta.touchedLower
  const upperRejection = !!bMeta.upperRejection
  const lowerRejection = !!bMeta.lowerRejection
  if (dominant === 'CALL' && touchedUpper && !lowerRejection) {
    const msg = 'Preço tocou banda superior; CALL sem rejeição inferior/retorno claro.'
    riskFlags.push(msg)
    riskItems.push(risk('RISCO_MERCADO', 'ALERTA', msg, 'UPPER_TOUCH_NO_REJECTION'))
  }
  if (dominant === 'PUT' && touchedLower && !upperRejection) {
    const msg = 'Preço tocou banda inferior; PUT sem rejeição superior/retorno claro.'
    riskFlags.push(msg)
    riskItems.push(risk('RISCO_MERCADO', 'ALERTA', msg, 'LOWER_TOUCH_NO_REJECTION'))
  }

  // Price action unconfirmed
  const paMeta = getMeta(pa)
  const patterns = Array.isArray(paMeta.patterns) ? paMeta.patterns as any[] : []
  const directionalPatterns = patterns.filter(p => p?.direction === dominant && dominant !== 'WAIT')
  const confirmedDirectional = directionalPatterns.filter(p => p?.confirmed)
  if (dominant !== 'WAIT' && directionalPatterns.length > 0 && confirmedDirectional.length === 0) {
    const msg = `Padrões de ${dominant} detectados, mas sem confirmação forte.`
    riskFlags.push(msg)
    riskItems.push(risk('RISCO_CONFLITO', 'ALERTA', msg, 'PA_UNCONFIRMED'))
  }
  if (confirmedDirectional.length > 0) confirmations.push(`Price Action com ${confirmedDirectional.length} padrão(ões) confirmado(s) a favor de ${dominant}.`)

  // Trend alignment confirmation
  if (trend?.status === 'ok' && trend.direction === dominant && dominant !== 'WAIT') {
    confirmations.push(`Tendência alinhada com ${dominant}.`)
  }
  if (structure?.status === 'ok' && structure.direction === dominant && dominant !== 'WAIT') {
    confirmations.push(`Estrutura alinhada com ${dominant}.`)
  }

  // Next candle disagreement
  const next = specialists.find(s => s.id === 'nextCandle')
  if (next?.status === 'ok' && dominant !== 'WAIT' && next.direction !== 'WAIT' && next.direction !== dominant) {
    const msg = `Próximo candle projetado (${next.direction}) diverge da direção dominante (${dominant}).`
    contradictions.push(msg)
    riskItems.push(risk('RISCO_CONFLITO', 'ALERTA', msg, 'NEXT_CANDLE_DIVERGENCE'))
  } else if (next?.status === 'ok' && dominant !== 'WAIT' && next.direction === dominant) {
    confirmations.push(`Projeção do próximo candle concorda com ${dominant}.`)
  }

  // Overextension
  const tMeta = getMeta(trend)
  const distEma20Pct = typeof tMeta.distEma20Pct === 'number' ? tMeta.distEma20Pct : null
  if (distEma20Pct !== null) {
    if (dominant === 'CALL' && distEma20Pct > 1.5) {
      const msg = 'Preço esticado acima da EMA 20 (risco de correção).'
      riskFlags.push(msg)
      riskItems.push(risk('RISCO_MERCADO', 'ALERTA', msg, 'OVEREXTENDED_UP'))
    }
    if (dominant === 'PUT' && distEma20Pct < -1.5) {
      const msg = 'Preço esticado abaixo da EMA 20 (risco de correção).'
      riskFlags.push(msg)
      riskItems.push(risk('RISCO_MERCADO', 'ALERTA', msg, 'OVEREXTENDED_DOWN'))
    }
  }

  // 18.4: Regra de "no-trade zone"
  const bbPercentB = input.bbPercentB ?? (typeof bMeta.percentB === 'number' ? bMeta.percentB : null)
  const bbBandwidth = input.bbBandwidth ?? (typeof bMeta.bandwidth === 'number' ? bMeta.bandwidth : null)
  const hasClearTrigger = input.hasClearTrigger ?? (paStrongTrigger || confirmedDirectional.length > 0 || (dominant !== 'WAIT' && agreementRatio >= 0.55))
  const inMiddleRange = bbPercentB !== null && bbPercentB >= 0.4 && bbPercentB <= 0.6
  const lowAdx = adx14 !== null && adx14 < th.chopAdxMax
  const narrowBands = bbBandwidth !== null && bbBandwidth < th.chopBandwidthMax
  const noTradeZone = inMiddleRange && lowAdx && narrowBands && !hasClearTrigger
  if (noTradeZone) {
    const msg = `No-trade zone detectada: preço no meio da faixa (BB%B ${bbPercentB !== null ? formatNum(bbPercentB, 2) : 'N/D'}), ADX baixo (${adx14 !== null ? formatNum(adx14, 1) : 'N/D'}), bandas estreitas (${bbBandwidth !== null ? formatNum(bbBandwidth, 4) : 'N/D'}) e sem gatilho claro.`
    riskFlags.push(msg)
    contradictions.push('Condição de não-operação: mercado sem borda estatística clara.')
    riskItems.push(risk('RISCO_MERCADO', 'BLOQUEIA', msg, 'NO_TRADE_ZONE'))
  }

  // 18.3: Checklist de confirmação visível
  const rr = typeof input.riskRewardRatio === 'number' ? input.riskRewardRatio : null
  const rrOk = rr === null ? null : rr >= th.minRR
  const confluenceOk = dominantCount >= th.minConfluence && agreementRatio >= th.minAgreement
  const noCriticalConflict = !riskItems.some(r => r.type === 'RISCO_CONFLITO' && r.severity === 'BLOQUEIA') && !(dominant !== 'WAIT' && oppositeCount >= Math.max(2, dominantCount))
  const regimeOk = !regimeAvoid
  const checklistItems: ConfirmationChecklistItem[] = [
    { id: 'candle_closed', label: 'Candle fechado (não em formação)', ok: candleClosed, detail: candleClosed ? 'Último candle não marcado como em formação.' : 'Último candle possivelmente em formação.', critical: true },
    { id: 'regime_ok', label: 'Regime de mercado favorável', ok: regimeOk, detail: regimeOk ? `Regime ok (${regimeLabel || 'não bloqueante'}).` : `Regime desfavorável (${regimeLabel || 'bloqueado'}).`, critical: true },
    { id: 'no_critical_conflict', label: 'Sem conflito crítico entre especialistas', ok: noCriticalConflict, detail: noCriticalConflict ? 'Sem conflito crítico detectado.' : 'Conflito crítico/dominância fraca detectado.', critical: true },
    { id: 'rr_min', label: `Risco/Retorno mínimo (${th.minRR.toFixed(2)})`, ok: rrOk === null ? false : rrOk, detail: rr === null ? 'R/R não disponível (marcado como não confirmado).' : `R/R estimado ${formatNum(rr, 2)} ${rrOk ? '>= ' : '< '}${th.minRR.toFixed(2)}.`, critical: false },
    { id: 'confluence_min', label: `Confluência mínima (${th.minConfluence} especialistas / ${(th.minAgreement * 100).toFixed(0)}%)`, ok: confluenceOk, detail: `Dominante ${dominant} com ${dominantCount}/${usable.length} (${formatNum(agreementRatio * 100, 1)}%).`, critical: true },
    { id: 'no_trade_zone', label: 'Fora de zona de não-operação', ok: !noTradeZone, detail: noTradeZone ? 'Preço no meio + ADX baixo + bandas estreitas + sem gatilho.' : 'Sem no-trade zone detectada.', critical: true },
  ]
  checklist.push(...checklistItems)

  // Scoring
  const confirmationScore = clamp(Math.round(confirmations.length * 10 - contradictions.length * 12 - riskFlags.length * 6 + agreementRatio * 35), 0, 100)
  let verdict: 'OK' | 'WAIT_CONFIRMATION' | 'NO_TRADE' = 'OK'
  const criticalDataRisk = riskItems.some(r => r.type === 'RISCO_DADO' && r.severity === 'BLOQUEIA')
  if (dataIntegrity.recommendedAction === 'NO_TRADE' || dataIntegrity.dataClass === 'corrompido' || dataIntegrity.status === 'critical' || extraction.qualityScore < th.qualityNoTrade || candles.length < 5 || noTradeZone) {
    verdict = 'NO_TRADE'
  } else if (paStrongTrigger && !criticalDataRisk) {
    // Price Action puro: gatilho confirmado do próximo candle não é bloqueado por indicadores externos,
    // candle em formação (entrada após fechamento) ou divergências suaves; riscos críticos de dados seguem soberanos.
    verdict = 'OK'
  } else if (
    contradictions.length >= th.maxContradictions
    || riskFlags.length >= th.maxRiskFlags
    || (dominant !== 'WAIT' && agreementRatio < th.minAgreement)
    || !candleClosed
    || !noCriticalConflict
  ) {
    verdict = 'WAIT_CONFIRMATION'
  } else if (dominant === 'WAIT') {
    verdict = 'WAIT_CONFIRMATION'
  }

  if (verdict === 'NO_TRADE') reasons.push('Condições de dados/contexto insuficientes: NÃO OPERAR.')
  else if (verdict === 'WAIT_CONFIRMATION') reasons.push('Existem confirmações insuficientes ou conflitos relevantes: AGUARDAR CONFIRMAÇÃO.')
  else reasons.push('Confluência e confirmações mínimas atendidas (ainda sem garantia de resultado).')

  evidences.push({ label: 'Confirmações', value: String(confirmations.length) })
  evidences.push({ label: 'Contradições', value: String(contradictions.length) })
  evidences.push({ label: 'Alertas de risco', value: String(riskFlags.length) })
  evidences.push({ label: 'Score de confirmação', value: `${confirmationScore}/100` })
  evidences.push({ label: 'Veredito', value: verdict })
  evidences.push({ label: 'Integridade (ação)', value: dataIntegrity.recommendedAction })
  evidences.push({ label: 'Classe dos dados', value: dataIntegrity.dataClass })
  evidences.push({ label: 'No-trade zone', value: noTradeZone ? 'SIM' : 'NÃO' })

  for (const c of confirmations.slice(0, 8)) reasons.push(`Confirmação: ${c}`)
  for (const c of contradictions.slice(0, 8)) reasons.push(`Contradição: ${c}`)
  for (const r of riskFlags.slice(0, 10)) reasons.push(`Risco: ${r}`)

  const dataQuality = clamp(Math.round((dataIntegrity.score * 0.5) + (extraction.qualityScore * 0.3) + (Math.min(candles.length, 80) / 80) * 20), 0, 100)

  // 18.1: marca soberania do veredito
  const sovereign = verdict === 'NO_TRADE' || verdict === 'WAIT_CONFIRMATION'

  return {
    id: 'confirmation',
    name: 'IA 06 - Confirmação & Risco',
    role: 'Valida confluência, contradições, riscos e no-trade zone (veredito soberano)',
    status: 'ok',
    direction: 'WAIT',
    technicalConfidence: confirmationScore,
    dataQuality,
    evidences,
    missing,
    justification: reasons.join(' '),
    meta: {
      verdict,
      dominant,
      confirmationScore,
      confirmations,
      contradictions,
      riskFlags,
      agreementRatio,
      riskProfile,
      thresholds: th,
      checklist,
      riskItems,
      noTradeZone,
      candleClosed,
      sovereign,
      // 18.1: sinal explícito para camadas posteriores
      blocksExecution: sovereign,
    },
  }
}
