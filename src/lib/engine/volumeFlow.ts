import type { Candle, SpecialistResult } from './types'
import { obvProxy, ema, lastValue, prevValue } from './ta'
import { clamp, formatNum } from './utils'

export interface VolumeFlowOptions {
  timeframe?: 'M1' | 'M5' | 'M15' | 'UNKNOWN' | string
  /** Volumes reais (tick/contratos) quando disponíveis. Se ausente, usa proxy por range. */
  realVolumes?: number[]
}

export interface VolumeFlowAnalysis {
  result: SpecialistResult
}

function std(values: number[]): number {
  if (values.length < 2) return 0
  const mean = values.reduce((a, b) => a + b, 0) / values.length
  const variance = values.reduce((a, b) => a + (b - mean) ** 2, 0) / values.length
  return Math.sqrt(variance)
}

export function analyzeVolumeFlow(candles: Candle[], options?: VolumeFlowOptions): VolumeFlowAnalysis {
  const closes = candles.map(c => c.close)
  const ranges = candles.map(c => c.range)
  const evidences: SpecialistResult['evidences'] = []
  const missing: string[] = []
  const reasons: string[] = []
  let bull = 0
  let bear = 0

  if (candles.length < 10) {
    return {
      result: {
        id: 'volumeFlow', name: 'IA 14 – Fluxo por Range (proxy)', role: 'Pressão compradora/vendedora por range, corpo, pavios e OBV (proxy por range)',
        status: 'blocked', direction: 'WAIT', technicalConfidence: 0, dataQuality: 20,
        evidences, missing: ['Poucos candles para fluxo.'], justification: 'Dados insuficientes.'
      }
    }
  }

  const last = candles[candles.length - 1]
  const recent5 = candles.slice(-5)
  const recent10 = candles.slice(-10)

  const realVolumes = Array.isArray(options?.realVolumes) && options!.realVolumes!.length === candles.length
    ? options!.realVolumes!.map((v) => (Number.isFinite(v) && v >= 0 ? v : 0))
    : null
  const source: 'real' | 'proxy' = realVolumes ? 'real' : 'proxy'
  const sourceLabel = source === 'real' ? 'Volume da fonte' : 'Proxy por range'

  // 11.1: deixar explícito que é proxy por range (nunca rotular proxy como volume real)
  evidences.push({ label: 'Fonte do fluxo', value: sourceLabel })
  if (source === 'proxy') {
    reasons.push('Fluxo estimado por range/corpo dos candles (proxy). Sem tick volume da corretora.')
  } else {
    reasons.push('Fluxo calculado com volume fornecido pela fonte de dados.')
  }

  // Usa volumes reais quando disponíveis (11.2), senão range como proxy
  const volumes = realVolumes ?? ranges
  const avgRange = recent10.reduce((a, c) => a + c.range, 0) / recent10.length || 0.0001

  // 11.3: detectar proxy inconclusivo (candles uniformes / sem variação útil)
  const recentRanges = recent10.map((c) => c.range)
  const rangeMean = recentRanges.reduce((a, b) => a + b, 0) / Math.max(1, recentRanges.length)
  const rangeStd = std(recentRanges)
  const rangeCv = rangeMean > 0 ? rangeStd / rangeMean : 0
  const avgBody = recent10.reduce((a, c) => a + c.body, 0) / recent10.length
  const bodyRatio = avgBody / avgRange
  const bodyStd = std(recent10.map((c) => c.body))
  const bodyCv = avgBody > 0 ? bodyStd / avgBody : 0
  const uniformRanges = rangeCv < 0.12
  const uniformBodies = bodyCv < 0.2
  const inconclusiveProxy = source === 'proxy' && ((uniformRanges && uniformBodies) || (rangeMean <= 0.000001))

  evidences.push({ label: 'Uniformidade range (CV)', value: formatNum(rangeCv, 3) })
  evidences.push({ label: 'Uniformidade corpo (CV)', value: formatNum(bodyCv, 3) })
  if (inconclusiveProxy) {
    reasons.push('Proxy inconclusivo: candles com range/corpo muito uniformes (sem evidência confiável de fluxo).')
    evidences.push({ label: 'Proxy inconclusivo', value: 'Sim' })
  } else {
    evidences.push({ label: 'Proxy inconclusivo', value: 'Não' })
  }

  const recentVol5 = candles.slice(-5).map((c, i) => {
    const idx = candles.length - 5 + i
    return Math.max(0.0001, volumes[idx] ?? c.range)
  })
  const greenVol = recent5.reduce((acc, c, i) => acc + (c.color === 'green' ? recentVol5[i] : 0), 0)
  const redVol = recent5.reduce((acc, c, i) => acc + (c.color === 'red' ? recentVol5[i] : 0), 0)
  const totalVol = greenVol + redVol || 0.0001
  const buyPressure = greenVol / totalVol
  const sellPressure = redVol / totalVol

  evidences.push({ label: 'Pressão compra (5 candles)', value: `${formatNum(buyPressure * 100, 1)}%` })
  evidences.push({ label: 'Pressão venda (5 candles)', value: `${formatNum(sellPressure * 100, 1)}%` })

  if (!inconclusiveProxy) {
    if (buyPressure >= 0.62) { bull += 1.2; reasons.push('Pressão compradora dominante nos últimos candles.') }
    if (sellPressure >= 0.62) { bear += 1.2; reasons.push('Pressão vendedora dominante nos últimos candles.') }
  }

  // Body dominance
  evidences.push({ label: 'Body/Range médio (10)', value: `${formatNum(bodyRatio * 100, 1)}%` })
  if (bodyRatio > 0.55) reasons.push('Corpos dominantes (mercado direcional).')
  else reasons.push('Muitos pavios/indecisão (mercado cauteloso).')

  // Last candle pressure
  if (last.color === 'green' && last.body > avgBody * 1.1) { bull += 0.8; reasons.push('Último candle verde com corpo acima da média (agressão compradora).') }
  if (last.color === 'red' && last.body > avgBody * 1.1) { bear += 0.8; reasons.push('Último candle vermelho com corpo acima da média (agressão vendedora).') }

  // 11.4: Absorção/exaustão por pavio + proxy (somente evidência secundária)
  let absorptionNote: string | null = null
  let absorptionDir: 'bull' | 'bear' | null = null
  if (last.lowerWick > last.body * 1.3 && last.upperWick < last.lowerWick * 0.7) {
    absorptionDir = 'bull'
    absorptionNote = 'Possível absorção/exaustão vendedora (pavio inferior longo) — evidência secundária.'
  }
  if (last.upperWick > last.body * 1.3 && last.lowerWick < last.upperWick * 0.7) {
    absorptionDir = 'bear'
    absorptionNote = 'Possível absorção/exaustão compradora (pavio superior longo) — evidência secundária.'
  }
  if (absorptionNote && absorptionDir) {
    evidences.push({ label: 'Absorção/Exaustão (proxy)', value: absorptionDir === 'bull' ? 'Compra (secundária)' : 'Venda (secundária)' })
    reasons.push(absorptionNote)
    const hasPrimarySupport = absorptionDir === 'bull' ? (bull > 0 || buyPressure >= 0.55) : (bear > 0 || sellPressure >= 0.55)
    if (hasPrimarySupport && !inconclusiveProxy) {
      if (absorptionDir === 'bull') bull += 0.35
      else bear += 0.35
      reasons.push('Absorção/exaustão considerada apenas como confirmação secundária (não isolada).')
    } else {
      reasons.push('Sinal de absorção/exaustão ignorado para direção (sem suporte primário / proxy inconclusivo).')
    }
  }

  // OBV proxy/real (construído a partir da série usada)
  const obv = obvProxy(closes, volumes)
  const obvLast = lastValue(obv)
  const obvPrev = prevValue(obv, 1)
  const obvEma = ema(obv.map(v => v ?? 0), 10)
  const obvEmaLast = lastValue(obvEma)
  if (obvLast != null && obvEmaLast != null) {
    evidences.push({ label: source === 'real' ? 'OBV (real)' : 'OBV (proxy)', value: formatNum(obvLast, 4) })
    if (!inconclusiveProxy) {
      if (obvLast > obvEmaLast) { bull += 0.6; reasons.push(`${source === 'real' ? 'OBV' : 'OBV (proxy)'} acima da média (fluxo comprador).`) }
      else { bear += 0.6; reasons.push(`${source === 'real' ? 'OBV' : 'OBV (proxy)'} abaixo da média (fluxo vendedor).`) }
      if (obvPrev != null) {
        if (obvLast > obvPrev) bull += 0.2
        if (obvLast < obvPrev) bear += 0.2
      }
    } else {
      reasons.push('OBV ignorado para direção por proxy inconclusivo.')
    }
  } else {
    missing.push(source === 'real' ? 'OBV indisponível.' : 'OBV (proxy) indisponível.')
  }

  // Consecutive candles
  let consecGreen = 0, consecRed = 0
  for (let i = candles.length - 1; i >= 0; i--) {
    if (candles[i].color === 'green') { if (consecRed > 0) break; consecGreen++; } 
    else if (candles[i].color === 'red') { if (consecGreen > 0) break; consecRed++; }
    else break
  }
  if (consecGreen >= 3) { bull += 0.6; evidences.push({ label: 'Sequência verde', value: String(consecGreen) }); reasons.push(`${consecGreen} candles verdes consecutivos.`) }
  if (consecRed >= 3) { bear += 0.6; evidences.push({ label: 'Sequência vermelha', value: String(consecRed) }); reasons.push(`${consecRed} candles vermelhos consecutivos.`) }

  const diff = Math.abs(bull - bear)
  let direction: SpecialistResult['direction'] = 'WAIT'
  if (inconclusiveProxy) {
    direction = 'WAIT'
    reasons.push('Proxy inconclusivo: direção neutra para evitar inflação de confluência.')
  } else if (diff < 0.7) {
    direction = 'WAIT'
    reasons.push('Fluxo sem dominância clara.')
  } else if (bull > bear) {
    direction = 'CALL'
  } else {
    direction = 'PUT'
  }

  const dataQualityBase = candles.length >= 40 ? 95 : candles.length >= 20 ? 75 : 50
  const dataQuality = clamp(Math.round(dataQualityBase - (inconclusiveProxy ? 15 : 0)), 0, 100)
  const technicalConfidence = clamp(Math.round(45 + diff * 12 - (inconclusiveProxy ? 12 : 0)), 0, 93)

  return {
    result: {
      id: 'volumeFlow', name: 'IA 14 – Fluxo por Range (proxy)', role: 'Pressão compradora/vendedora por range, corpo, pavios e OBV (proxy por range; usa volume da fonte quando disponível)',
      status: 'ok', direction, technicalConfidence, dataQuality, evidences, missing,
      justification: reasons.join(' '),
      meta: { buyPressure, sellPressure, bodyRatio, obv: obvLast, obvProxy: obvLast, volumeProxy: source === 'proxy', source, inconclusiveProxy, bull, bear }
    }
  }
}
