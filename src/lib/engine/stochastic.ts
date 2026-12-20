import type { Candle, SpecialistResult } from './types'
import { stochastic } from './ta'
import { clamp, formatNum } from './utils'

export interface StochasticAnalysis {
  result: SpecialistResult
  series: ReturnType<typeof stochastic>
}

export interface StochasticOptions {
  timeframe?: string
  regimeLabel?: string
  regimeAvoid?: boolean
  regimeChopStrong?: boolean
  adx14?: number | null
  support?: number | null
  resistance?: number | null
  trendDirection?: 'CALL' | 'PUT' | 'WAIT' | string
  marketCondition?: string
  [key: string]: unknown
}

function isNearLevel(price: number, level: number, tolerance: number): boolean {
  return Math.abs(price - level) <= tolerance
}

export function analyzeStochastic(candles: Candle[], options?: StochasticOptions): StochasticAnalysis {
  const highs = candles.map((c) => c.high)
  const lows = candles.map((c) => c.low)
  const closes = candles.map((c) => c.close)
  const series = stochastic(highs, lows, closes, 14, 3, 3)
  const last = series[series.length - 1] ?? null
  const prev = series[series.length - 2] ?? null

  const evidences: SpecialistResult['evidences'] = []
  const missing: string[] = []
  const reasons: string[] = []

  if (!last) {
    missing.push('Estocástico indisponível (poucos candles).')
    return {
      series,
      result: {
        id: 'stochastic',
        name: 'IA 10 – Estocástico',
        role: 'Estocástico (14,3,3) para sobrecompra/sobrevenda e cruzamentos rápidos',
        status: 'blocked',
        direction: 'WAIT',
        technicalConfidence: 0,
        dataQuality: Math.min(40, Math.round((candles.length / 25) * 100)),
        evidences,
        missing,
        justification: 'Estocástico não pôde ser calculado com segurança.',
      },
    }
  }

  const lastCandle = candles[candles.length - 1]
  const prevCandle = candles[candles.length - 2]
  const price = lastCandle?.close ?? closes[closes.length - 1]
  const priceRange = Math.max(0.0001, Math.max(...highs.slice(-30)) - Math.min(...lows.slice(-30)))
  const srTolerance = priceRange * 0.015

  const adx14 = typeof options?.adx14 === 'number' ? options.adx14 : null
  const trendDirection = options?.trendDirection
  const strongUptrend = (trendDirection === 'CALL') && ((adx14 !== null && adx14 >= 25) || /TENDENCIA_ALTA/i.test(String(options?.marketCondition ?? '')))
  const strongDowntrend = (trendDirection === 'PUT') && ((adx14 !== null && adx14 >= 25) || /TENDENCIA_BAIXA/i.test(String(options?.marketCondition ?? '')))
  const strongTrend = strongUptrend || strongDowntrend

  const support = typeof options?.support === 'number' ? options.support : null
  const resistance = typeof options?.resistance === 'number' ? options.resistance : null
  const nearSupport = support !== null && isNearLevel(price, support, srTolerance)
  const nearResistance = resistance !== null && isNearLevel(price, resistance, srTolerance)

  const bullishRejection = !!lastCandle && (lastCandle.lowerWick > lastCandle.body * 1.1 || (prevCandle ? (prevCandle.low < (support ?? -Infinity) + srTolerance && lastCandle.close > prevCandle.close) : false))
  const bearishRejection = !!lastCandle && (lastCandle.upperWick > lastCandle.body * 1.1 || (prevCandle ? (prevCandle.high > (resistance ?? Infinity) - srTolerance && lastCandle.close < prevCandle.close) : false))
  const bullishExhaustion = bullishRejection || nearSupport
  const bearishExhaustion = bearishRejection || nearResistance

  evidences.push({ label: '%K', value: formatNum(last.k, 2) })
  evidences.push({ label: '%D', value: formatNum(last.d, 2) })
  if (prev) {
    evidences.push({ label: '%K anterior', value: formatNum(prev.k, 2) })
    evidences.push({ label: '%D anterior', value: formatNum(prev.d, 2) })
  }

  let bull = 0
  let bear = 0

  const inOversold = last.k < 20 || last.d < 20
  const inOverbought = last.k > 80 || last.d > 80
  const leavingOversold = prev ? (prev.k <= 20 || prev.d <= 20) && (last.k > prev.k && last.k > last.d) : false
  const leavingOverbought = prev ? (prev.k >= 80 || prev.d >= 80) && (last.k < prev.k && last.k < last.d) : false

  if (inOversold) { reasons.push('Estocástico em região de sobrevenda (<20).'); evidences.push({ label: 'Zona', value: 'Sobrevenda' }) }
  else if (inOverbought) { reasons.push('Estocástico em região de sobrecompra (>80).'); evidences.push({ label: 'Zona', value: 'Sobrecompra' }) }
  else { evidences.push({ label: 'Zona', value: 'Neutra' }) }

  // 13.3: marcar cruzamentos "em zona" vs "fora de zona"
  const crossBull = !!(prev && prev.k <= prev.d && last.k > last.d)
  const crossBear = !!(prev && prev.k >= prev.d && last.k < last.d)
  const crossZoneLabel = (k: number, d: number): 'em_zona_sobrevenda' | 'em_zona_sobrecompra' | 'fora_de_zona' => {
    if (k <= 20 || d <= 20) return 'em_zona_sobrevenda'
    if (k >= 80 || d >= 80) return 'em_zona_sobrecompra'
    return 'fora_de_zona'
  }
  if (crossBull) {
    const zone = crossZoneLabel(last.k, last.d)
    evidences.push({ label: 'Cruzamento', value: `Bullish ${zone === 'fora_de_zona' ? 'fora de zona' : zone === 'em_zona_sobrevenda' ? 'em zona de sobrevenda' : 'em zona de sobrecompra'}` })
  } else if (crossBear) {
    const zone = crossZoneLabel(last.k, last.d)
    evidences.push({ label: 'Cruzamento', value: `Bearish ${zone === 'fora_de_zona' ? 'fora de zona' : zone === 'em_zona_sobrecompra' ? 'em zona de sobrecompra' : 'em zona de sobrevenda'}` })
  } else {
    evidences.push({ label: 'Cruzamento', value: 'Sem cruzamento' })
  }

  // 13.1: reversão estocástica só com contexto (S/R, rejeição ou exaustão)
  const callReversalContext = bullishExhaustion || nearSupport || bullishRejection
  const putReversalContext = bearishExhaustion || nearResistance || bearishRejection

  if (leavingOversold) {
    if (callReversalContext) {
      bull += 2.0
      reasons.push('Estocástico saindo da sobrevenda com contexto (S/R/rejeição/exaustão) — gatilho de CALL.')
    } else {
      bull += 0.6
      reasons.push('Estocástico saindo da sobrevenda, mas sem contexto de S/R/rejeição/exaustão — sinal reduzido (não isolado).')
      missing.push('Confirmação de contexto para reversão de sobrevenda (suporte/rejeição/exaustão).')
    }
  }
  if (leavingOverbought) {
    if (putReversalContext) {
      bear += 2.0
      reasons.push('Estocástico saindo da sobrecompra com contexto (S/R/rejeição/exaustão) — gatilho de PUT.')
    } else {
      bear += 0.6
      reasons.push('Estocástico saindo da sobrecompra, mas sem contexto de S/R/rejeição/exaustão — sinal reduzido (não isolado).')
      missing.push('Confirmação de contexto para reversão de sobrecompra (resistência/rejeição/exaustão).')
    }
  }

  // Cruzamentos gerais (13.3 já marcou zona)
  if (prev) {
    if (crossBull && last.k < 80) {
      const inZone = (last.k <= 25 || last.d <= 25)
      const strongTrendAgainst = strongDowntrend && !callReversalContext
      if (strongTrendAgainst) {
        bull += 0.2
        reasons.push('Cruzamento bullish em tendência de baixa forte sem contexto — ignorado como sinal principal.')
      } else {
        bull += inZone ? 1.2 : 0.7
        reasons.push(inZone ? 'Cruzamento bullish %K acima de %D em zona de sobrevenda (maior relevância).' : 'Cruzamento bullish %K acima de %D fora de zona (relevância moderada).')
      }
    }
    if (crossBear && last.k > 20) {
      const inZone = (last.k >= 75 || last.d >= 75)
      const strongTrendAgainst = strongUptrend && !putReversalContext
      if (strongTrendAgainst) {
        bear += 0.2
        reasons.push('Cruzamento bearish em tendência de alta forte sem contexto — ignorado como sinal principal.')
      } else {
        bear += inZone ? 1.2 : 0.7
        reasons.push(inZone ? 'Cruzamento bearish %K abaixo de %D em zona de sobrecompra (maior relevância).' : 'Cruzamento bearish %K abaixo de %D fora de zona (relevância moderada).')
      }
    }
    if (last.k > prev.k) { bull += 0.25; reasons.push('%K subindo.') }
    if (last.k < prev.k) { bear += 0.25; reasons.push('%K caindo.') }
  }

  // Momentum in mid zone
  if (!inOversold && !inOverbought) {
    if (last.k > last.d && last.k > 50) { bull += 0.4; reasons.push('Estocástico acima de 50 com %K > %D (pressão compradora).') }
    if (last.k < last.d && last.k < 50) { bear += 0.4; reasons.push('Estocástico abaixo de 50 com %K < %D (pressão vendedora).') }
  }

  // Extreme rejection
  if (last.k < 10 && prev && last.k > prev.k) {
    if (callReversalContext) { bull += 0.8; reasons.push('Rejeição extrema em sobrevenda profunda com contexto (reversão rápida possível).') }
    else { bull += 0.25; reasons.push('Rejeição extrema em sobrevenda profunda, mas sem contexto — peso reduzido.') }
  }
  if (last.k > 90 && prev && last.k < prev.k) {
    if (putReversalContext) { bear += 0.8; reasons.push('Rejeição extrema em sobrecompra profunda com contexto (reversão rápida possível).') }
    else { bear += 0.25; reasons.push('Rejeição extrema em sobrecompra profunda, mas sem contexto — peso reduzido.') }
  }

  // 13.1 / 13.2: em tendência forte, sobrecompra/sobrevenda NÃO gera sinal contra-tendência sozinho
  if (strongUptrend) {
    if (bear > 0 && !putReversalContext) {
      reasons.push('Tendência de alta forte: estocástico sobrecomprado não gera PUT sozinho sem S/R/rejeição/exaustão.')
      bear *= 0.25
    } else if (bear > 0 && putReversalContext) {
      reasons.push('Tendência de alta forte: sinal de PUT por estocástico só mantido com contexto e peso reduzido.')
      bear *= 0.6
    }
    // favorece continuidade de alta quando pullback em sobrevenda com contexto
    if (inOversold && callReversalContext) {
      bull += 0.4
      reasons.push('Pullback em tendência de alta com estocástico sobrevenda + contexto: favorece continuação de CALL.')
    }
  }
  if (strongDowntrend) {
    if (bull > 0 && !callReversalContext) {
      reasons.push('Tendência de baixa forte: estocástico sobrevendido não gera CALL sozinho sem S/R/rejeição/exaustão.')
      bull *= 0.25
    } else if (bull > 0 && callReversalContext) {
      reasons.push('Tendência de baixa forte: sinal de CALL por estocástico só mantido com contexto e peso reduzido.')
      bull *= 0.6
    }
    if (inOverbought && putReversalContext) {
      bear += 0.4
      reasons.push('Pullback em tendência de baixa com estocástico sobrecompra + contexto: favorece continuação de PUT.')
    }
  }

  // 13.2: peso reduzido em tendência forte (ADX alto) — aplicado no score final
  let trendPenaltyFactor = 1
  if (strongTrend) {
    trendPenaltyFactor = 0.75
    reasons.push(`Tendência forte detectada (ADX ${adx14 !== null ? formatNum(adx14, 1) : 'N/D'}): peso do estocástico reduzido.`)
  } else if (adx14 !== null && adx14 >= 28) {
    trendPenaltyFactor = 0.8
    reasons.push(`ADX alto (${formatNum(adx14, 1)}): peso do estocástico reduzido.`)
  }
  bull *= trendPenaltyFactor
  bear *= trendPenaltyFactor

  const diff = Math.abs(bull - bear)
  let direction: SpecialistResult['direction'] = 'WAIT'
  // 13.1: limiar um pouco mais alto quando contra-tendência sem contexto
  const threshold = strongTrend ? 0.8 : 0.6
  if (diff < threshold) {
    direction = 'WAIT'
    reasons.push('Estocástico sem gatilho direcional claro.')
  } else if (bull > bear) {
    direction = 'CALL'
  } else {
    direction = 'PUT'
  }

  // Proteção explícita de aceite 13.1
  if (strongUptrend && inOverbought && !putReversalContext && direction === 'PUT') {
    direction = 'WAIT'
    reasons.push('Proteção anti-sinal isolado: sobrecompra em tendência de alta forte sem contexto não gera PUT.')
  }
  if (strongDowntrend && inOversold && !callReversalContext && direction === 'CALL') {
    direction = 'WAIT'
    reasons.push('Proteção anti-sinal isolado: sobrevenda em tendência de baixa forte sem contexto não gera CALL.')
  }

  const dataQuality = clamp(Math.round(candles.length >= 40 ? 95 : candles.length >= 20 ? 75 : 45), 0, 100)
  const technicalConfidence = clamp(Math.round(44 + diff * 12 + (dataQuality - 50) * 0.1 - (strongTrend ? 6 : 0)), 0, 94)

  return {
    series,
    result: {
      id: 'stochastic',
      name: 'IA 10 – Estocástico',
      role: 'Estocástico (14,3,3), cruzamentos e zonas extremas para entrada rápida',
      status: 'ok',
      direction,
      technicalConfidence,
      dataQuality,
      evidences,
      missing,
      justification: reasons.join(' '),
      meta: {
        k: last.k,
        d: last.d,
        bull,
        bear,
        inOversold,
        inOverbought,
        crossBull,
        crossBear,
        crossZone: crossBull || crossBear ? crossZoneLabel(last.k, last.d) : null,
        trendDirection: trendDirection ?? null,
        strongTrend,
        strongUptrend,
        strongDowntrend,
        adx14,
        nearSupport,
        nearResistance,
        bullishRejection,
        bearishRejection,
        callReversalContext,
        putReversalContext,
        trendPenaltyFactor,
        usedContextGate: true,
      },
    },
  }
}
