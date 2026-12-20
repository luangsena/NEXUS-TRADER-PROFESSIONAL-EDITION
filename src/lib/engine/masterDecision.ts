import type { Candle, SpecialistResult, Timeframe } from './types'
import { ema, rsi, macd, stochastic, bollingerBands, atr, adx, linearRegressionSlope, lastValue, prevValue } from './ta'
import { clamp, formatNum } from './utils'

export interface MasterAnalysis {
  result: SpecialistResult
  expirationMinutes: number | null
  expirationAlt: string | null
  signalSpeed: 'RAPIDO' | 'MODERADO' | 'LENTO'
  opportunityScore: number
}

export interface MasterContext {
  timeframe?: Timeframe
  regimeAvoid?: boolean
  regimeChopStrong?: boolean
  regimeLabel?: string
  conflictStructural?: boolean
  dataPartial?: boolean
  qualityScore?: number
}

export function analyzeMasterDecision(candles: Candle[], context: MasterContext = {}): MasterAnalysis {
  const evidences: SpecialistResult['evidences'] = []
  const missing: string[] = []
  const reasons: string[] = []

  if (candles.length < 15) {
    return {
      expirationMinutes: null,
      expirationAlt: null,
      signalSpeed: 'LENTO',
      opportunityScore: 0,
      result: {
        id: 'master',
        name: 'IA 12 — Master Decision (Resumo de Contexto)',
        role: 'IA mestre de resumo/contexto (não decide sozinha; o Consenso é a decisão final)',
        status: 'blocked',
        direction: 'WAIT',
        technicalConfidence: 0,
        dataQuality: 20,
        evidences,
        missing: ['Poucos candles para resumo mestre.'],
        justification: 'Dados insuficientes para o motor mestre.',
        meta: { roleType: 'context_summary', opportunityLabel: 'Qualidade do setup (não é probabilidade de acerto)' },
      },
    }
  }

  const closes = candles.map((c) => c.close)
  const highs = candles.map((c) => c.high)
  const lows = candles.map((c) => c.low)
  const last = candles[candles.length - 1]
  const prev = candles[candles.length - 2]

  const ema9 = ema(closes, 9)
  const ema20 = ema(closes, 20)
  const ema50 = ema(closes, 50)
  const e9 = lastValue(ema9)
  const e20 = lastValue(ema20)
  const e50 = lastValue(ema50)
  const rsi14 = rsi(closes, 14)
  const r7series = rsi(closes, 7)
  const r14 = lastValue(rsi14)
  const r14p = prevValue(rsi14, 1)
  const r7 = lastValue(r7series)
  const r7p = prevValue(r7series, 1)
  const macdSeries = macd(closes, 12, 26, 9)
  const m = macdSeries[macdSeries.length - 1] ?? null
  const mp = macdSeries[macdSeries.length - 2] ?? null
  const stoch = stochastic(highs, lows, closes, 14, 3, 3)
  const st = stoch[stoch.length - 1] ?? null
  const stp = stoch[stoch.length - 2] ?? null
  const bb = bollingerBands(closes, 20, 2)
  const bbLast = bb[bb.length - 1] ?? null
  const atr14 = lastValue(atr(highs, lows, closes, 14))
  const adx14 = lastValue(adx(highs, lows, closes, 14))
  const slope8 = linearRegressionSlope(closes, Math.min(8, closes.length))
  const slope20 = linearRegressionSlope(closes, Math.min(20, closes.length))

  let bull = 0
  let bear = 0
  const tags: string[] = []

  // Trend alignment
  if (e9 !== null && e20 !== null && e50 !== null) {
    if (e9 > e20 && e20 > e50) { bull += 1.5; tags.push('tendência alta alinhada (EMA9>20>50)') }
    else if (e9 < e20 && e20 < e50) { bear += 1.5; tags.push('tendência baixa alinhada (EMA9<20<50)') }
    else if (e9 > e20) { bull += 0.5; tags.push('micro-alta EMA9>20') }
    else if (e9 < e20) { bear += 0.5; tags.push('micro-baixa EMA9<20') }
    evidences.push({ label: 'Alinhamento EMAs', value: e9 > e20 && e20 > e50 ? 'Alta' : e9 < e20 && e20 < e50 ? 'Baixa' : 'Misto' })
  } else {
    missing.push('EMAs insuficientes para alinhamento completo.')
  }

  // Price vs EMA
  if (e20 !== null) {
    if (last.close > e20) bull += 0.4
    else bear += 0.4
  }

  // Slope
  if (slope8 !== null) {
    if (slope8 > 0.0003) { bull += 0.6; reasons.push('Inclinação curta para cima.') }
    else if (slope8 < -0.0003) { bear += 0.6; reasons.push('Inclinação curta para baixo.') }
  }
  if (slope20 !== null) {
    if (slope20 > 0.0004) { bull += 0.4 }
    else if (slope20 < -0.0004) { bear += 0.4 }
  }

  // RSI
  if (r14 !== null) {
    evidences.push({ label: 'RSI 14', value: formatNum(r14, 2) })
    if (r14p !== null) {
      if (r14p <= 35 && r14 > r14p) { bull += 1.2; reasons.push('RSI 14 recuperando de zona baixa.') ; tags.push('RSI recuperando') }
      if (r14p >= 65 && r14 < r14p) { bear += 1.2; reasons.push('RSI 14 caindo de zona alta.') ; tags.push('RSI rejeitando') }
    }
    if (r14 >= 50 && r14 <= 70) { bull += 0.3 }
    if (r14 <= 50 && r14 >= 30) { bear += 0.3 }
  }
  if (r7 !== null && r7p !== null) {
    if (r7 > r7p && r7 < 75) { bull += 0.4 }
    if (r7 < r7p && r7 > 25) { bear += 0.4 }
  }

  // MACD
  if (m) {
    evidences.push({ label: 'MACD histograma', value: formatNum(m.histogram, 5) })
    if (m.histogram > 0) bull += 0.5; else bear += 0.5
    if (mp) {
      if (mp.histogram <= 0 && m.histogram > 0) { bull += 1.4; reasons.push('Cruzamento MACD bullish.'); tags.push('MACD cruzou pra cima') }
      if (mp.histogram >= 0 && m.histogram < 0) { bear += 1.4; reasons.push('Cruzamento MACD bearish.'); tags.push('MACD cruzou pra baixo') }
      if (m.histogram > mp.histogram) bull += 0.3
      if (m.histogram < mp.histogram) bear += 0.3
    }
  } else {
    missing.push('MACD indisponível.')
  }

  // Stochastic
  if (st) {
    evidences.push({ label: 'Estocástico %K/%D', value: `${formatNum(st.k, 1)} / ${formatNum(st.d, 1)}` })
    if (stp) {
      if (stp.k <= stp.d && st.k > st.d && st.k < 85) { bull += 1.0; reasons.push('Cruzamento estocástico bullish.'); tags.push('stoch cruzou pra cima') }
      if (stp.k >= stp.d && st.k < st.d && st.k > 15) { bear += 1.0; reasons.push('Cruzamento estocástico bearish.'); tags.push('stoch cruzou pra baixo') }
    }
    if (st.k < 20 && st.k > (stp?.k ?? st.k - 1)) { bull += 0.6; reasons.push('Estocástico saindo de sobrevenda.') }
    if (st.k > 80 && st.k < (stp?.k ?? st.k + 1)) { bear += 0.6; reasons.push('Estocástico saindo de sobrecompra.') }
  } else {
    missing.push('Estocástico indisponível.')
  }

  // Bollinger
  if (bbLast) {
    evidences.push({ label: 'BB %B', value: formatNum(bbLast.percentB, 3) })
    if (bbLast.percentB <= 0.15 && last.close > prev.close) { bull += 0.9; reasons.push('Reação na banda inferior de Bollinger.') ; tags.push('reação banda inferior') }
    if (bbLast.percentB >= 0.85 && last.close < prev.close) { bear += 0.9; reasons.push('Rejeição na banda superior de Bollinger.') ; tags.push('rejeição banda superior') }
    if (bbLast.percentB > 0.55 && bbLast.percentB < 0.95 && last.close > prev.close) bull += 0.2
    if (bbLast.percentB < 0.45 && bbLast.percentB > 0.05 && last.close < prev.close) bear += 0.2
  }

  // Candle / price action quick
  const lastBodyPct = last.range > 0 ? last.body / last.range : 0
  if (last.color === 'green' && lastBodyPct > 0.55) { bull += 0.7; reasons.push('Candle atual verde de força.') }
  if (last.color === 'red' && lastBodyPct > 0.55) { bear += 0.7; reasons.push('Candle atual vermelho de força.') }
  if (prev.color === 'red' && last.color === 'green' && last.close >= prev.open) { bull += 0.9; reasons.push('Engolfo de alta recente.') ; tags.push('engolfo alta') }
  if (prev.color === 'green' && last.color === 'red' && last.close <= prev.open) { bear += 0.9; reasons.push('Engolfo de baixa recente.') ; tags.push('engolfo baixa') }
  if (last.lowerWick > last.body * 1.5 && last.close > last.open) { bull += 0.5; reasons.push('Rejeição inferior no candle atual.') }
  if (last.upperWick > last.body * 1.5 && last.close < last.open) { bear += 0.5; reasons.push('Rejeição superior no candle atual.') }

  // Micro momentum (last 3 candles)
  const last3 = candles.slice(-3)
  const green3 = last3.filter((c) => c.color === 'green').length
  const red3 = last3.filter((c) => c.color === 'red').length
  if (green3 >= 2 && last.close > candles[candles.length - 3].close) { bull += 0.5; reasons.push('Sequência de 3 candles favorece alta.') }
  if (red3 >= 2 && last.close < candles[candles.length - 3].close) { bear += 0.5; reasons.push('Sequência de 3 candles favorece baixa.') }
  if (green3 === 3) { bull += 0.3; tags.push('3 candles verdes') }
  if (red3 === 3) { bear += 0.3; tags.push('3 candles vermelhos') }

  // ADX / regime strength
  let regimeLabel = 'Indefinido'
  if (adx14 !== null) {
    evidences.push({ label: 'ADX 14', value: formatNum(adx14, 2) })
    if (adx14 >= 25) { reasons.push(`ADX ${formatNum(adx14, 1)} indica tendência com força.`); regimeLabel = 'Tendência' }
    else if (adx14 < 18) { reasons.push(`ADX ${formatNum(adx14, 1)} indica mercado lateral/fraco.`); regimeLabel = 'Lateral' }
    else { regimeLabel = 'Transição' }
  }

  // Volatility/ATR
  const atrPct = atr14 !== null ? (atr14 / Math.max(Math.abs(last.close), 0.0001)) * 100 : null
  if (atr14 !== null) {
    evidences.push({ label: 'ATR 14 (%)', value: `${formatNum(atrPct ?? 0, 3)}%` })
  }

  // Next-candle projection bias (continuidade da última vela + momentum imediato)
  if (last.color === 'green' && prev.color === 'green' && last.close > prev.close) {
    bull += 0.5
    reasons.push('Continuidade de 2 candles verdes com fechamento ascendente favorece próximo candle de alta.')
  }
  if (last.color === 'red' && prev.color === 'red' && last.close < prev.close) {
    bear += 0.5
    reasons.push('Continuidade de 2 candles vermelhos com fechamento descendente favorece próximo candle de baixa.')
  }
  if (r7 !== null && r7p !== null && r14 !== null && r14p !== null) {
    if (r7 > r7p && r14 >= r14p && r7 > 50) { bull += 0.3; reasons.push('RSI 7/14 em aceleração conjunta para cima (viés do próximo candle: CALL).') }
    if (r7 < r7p && r14 <= r14p && r7 < 50) { bear += 0.3; reasons.push('RSI 7/14 em aceleração conjunta para baixo (viés do próximo candle: PUT).') }
  }

  const total = bull + bear
  const diff = Math.abs(bull - bear)
  const dominance = total > 0 ? diff / total : 0

  let direction: SpecialistResult['direction'] = 'WAIT'
  if (diff < 0.8) {
    direction = 'WAIT'
    reasons.push('Confluência insuficiente para sinal mestre.')
  } else if (bull > bear) {
    direction = 'CALL'
  } else {
    direction = 'PUT'
  }

  // Score heuristico de qualidade tecnica 0-100 (NAO e probabilidade de acerto)
  const rawOpportunity = 28 + diff * 7 + dominance * 18 + (tags.length * 2)
  let opportunityScore = clamp(Math.round(rawOpportunity), 0, 95)

  // 16.2: limitar opportunityScore por bloqueios
  const dataPartial = context.dataPartial === true || (context.qualityScore !== undefined && context.qualityScore < 45)
  const regimeBad = context.regimeAvoid === true || context.regimeChopStrong === true || regimeLabel === 'Lateral'
  const conflictStructural = context.conflictStructural === true
  let opportunityCap = 88
  if (dataPartial) opportunityCap = Math.min(opportunityCap, 50)
  if (regimeBad) opportunityCap = Math.min(opportunityCap, 48)
  if (conflictStructural) opportunityCap = Math.min(opportunityCap, 45)
  if (direction === 'WAIT') opportunityCap = Math.min(opportunityCap, 50)
  opportunityScore = Math.min(opportunityScore, opportunityCap)
  if (opportunityCap < 88) {
    reasons.push(`Score heuristico limitado por contexto (cap ${opportunityCap}; regime=${regimeBad ? 'desfavoravel' : 'ok'}, conflito=${conflictStructural ? 'sim' : 'nao'}, dados=${dataPartial ? 'parciais' : 'ok'}).`)
  }

  // Speed classification
  let signalSpeed: 'RAPIDO' | 'MODERADO' | 'LENTO' = 'MODERADO'
  const hasFastTrigger = tags.some(t => /cruzou|engolfo|reação banda|rejeição banda|RSI recuperando|RSI rejeitando/.test(t))
  if (hasFastTrigger && diff >= 2 && !regimeBad) signalSpeed = 'RAPIDO'
  else if (diff < 1.5 || regimeBad) signalSpeed = 'LENTO'

  // 16.4: Expiração baseada em evidência (timeframe, ATR, velocidade, regime)
  let expirationMinutes: number | null = null
  let expirationAlt: string | null = null
  const strongSignal = diff >= 2.5 && dominance >= 0.35
  const mediumSignal = diff >= 1.2
  const tf: Timeframe = context.timeframe ?? 'UNKNOWN'
  const tfLabel = tf === 'M1' ? 'M1' : tf === 'M5' ? 'M5' : 'TF desconhecido'
  evidences.push({ label: 'Timeframe (contexto)', value: tfLabel })
  evidences.push({ label: 'Regime (contexto)', value: context.regimeLabel ?? regimeLabel })
  evidences.push({ label: 'ATR % (evidência)', value: atrPct !== null ? `${formatNum(atrPct, 3)}%` : 'N/D' })

  if (direction !== 'WAIT') {
    if (tf === 'UNKNOWN') {
      // Sem número determinístico quando TF desconhecido
      expirationMinutes = null
      if (strongSignal && !regimeBad) {
        expirationAlt = 'curta (1-2 min) | média (3-5 min) — confirmar timeframe antes de operar'
        reasons.push('Expiração sugerida em faixa (TF desconhecido): curta/média conforme confirmação.')
      } else {
        expirationAlt = 'curta/média (1-5 min) — aguardar confirmação e validar timeframe'
        reasons.push('Expiração sugerida em faixa curta/média (TF desconhecido/sinal moderado).')
      }
    } else {
      // TF conhecido: usar ATR + regime + velocidade
      const base = tf === 'M1' ? 1 : 5
      const atrHigh = (atrPct ?? 0) >= 0.08
      if (strongSignal && signalSpeed === 'RAPIDO' && !regimeBad && atrHigh) {
        expirationMinutes = base
        expirationAlt = tf === 'M1' ? '2 minutos (conservadora)' : '3 minutos (agressiva)'
        reasons.push(`Expiração sugerida: ${base} min (TF ${tf}, sinal forte, ATR suficiente, regime ok).`)
      } else if (strongSignal && !regimeBad) {
        expirationMinutes = tf === 'M1' ? 2 : 5
        expirationAlt = tf === 'M1' ? '1 minuto (agressiva) / 5 minutos (conservadora)' : '3 minutos (agressiva) / 10 minutos (conservadora)'
        reasons.push(`Expiração sugerida: ${expirationMinutes} min (TF ${tf}, sinal forte, volatilidade/regime moderados).`)
      } else if (mediumSignal) {
        expirationMinutes = tf === 'M1' ? 3 : 5
        expirationAlt = 'Aguardar confirmação adicional'
        reasons.push(`Expiração sugerida: ${expirationMinutes} min (TF ${tf}, sinal moderado).`)
      } else {
        expirationMinutes = tf === 'M1' ? 5 : 5
        expirationAlt = 'Aguardar confirmação'
        reasons.push(`Expiração sugerida: ${expirationMinutes} min (TF ${tf}, sinal fraco; priorizar confirmação).`)
      }
    }
  }

  evidences.push({ label: 'Pontuação CALL', value: formatNum(bull, 2) })
  evidences.push({ label: 'Pontuação PUT', value: formatNum(bear, 2) })
  evidences.push({ label: 'Oportunidade (heurística)', value: `${opportunityScore}/100 (não é probabilidade de acerto)` })
  evidences.push({ label: 'Velocidade', value: signalSpeed })
  evidences.push({ label: 'Tags de confluência', value: tags.length > 0 ? tags.slice(0, 6).join(', ') : 'nenhuma' })
  if (expirationAlt) evidences.push({ label: 'Expiração (faixa/alternativa)', value: expirationAlt })

  const dataQuality = clamp(Math.round(candles.length >= 60 ? 96 : candles.length >= 30 ? 78 : 55) - missing.length * 6, 0, 100)
  const technicalConfidence = clamp(Math.round(48 + diff * 9 + dominance * 15 + (dataQuality - 50) * 0.1), 0, 96)

  return {
    expirationMinutes,
    expirationAlt,
    signalSpeed,
    opportunityScore,
    result: {
      id: 'master',
      name: 'IA 12 — Master Decision (Resumo de Contexto)',
      role: 'IA mestre de resumo/contexto (não decide sozinha; o Consenso é a decisão final)',
      status: 'ok',
      direction,
      technicalConfidence,
      dataQuality,
      evidences,
      missing,
      justification: reasons.join(' '),
      meta: {
        bull,
        bear,
        diff,
        dominance,
        regimeLabel,
        tags,
        adx14,
        atr14,
        atrPct,
        slope8,
        slope20,
        expirationMinutes,
        expirationAlt,
        signalSpeed,
        opportunityScore,
        opportunityCap,
        opportunityLabel: 'Qualidade do setup (não é probabilidade de acerto)',
        roleType: 'context_summary',
        timeframe: tf,
        blockedByRegime: regimeBad,
        blockedByConflict: conflictStructural,
        blockedByData: dataPartial,
      },
    },
  }
}
