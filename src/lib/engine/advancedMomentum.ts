import type { Candle, SpecialistResult } from './types'
import { cci, williamsR, vwapProxy, roc, lastValue, prevValue } from './ta'
import { clamp, formatNum } from './utils'

export interface AdvancedMomentumAnalysis {
  result: SpecialistResult
}

export function analyzeAdvancedMomentum(candles: Candle[]): AdvancedMomentumAnalysis {
  const highs = candles.map(c => c.high)
  const lows = candles.map(c => c.low)
  const closes = candles.map(c => c.close)

  const cciSeries = cci(highs, lows, closes, 20)
  const wrSeries = williamsR(highs, lows, closes, 14)
  const vwapSeries = vwapProxy(highs, lows, closes, 20)
  const roc5 = roc(closes, 5)

  const cciLast = lastValue(cciSeries)
  const cciPrev = prevValue(cciSeries, 1)
  const wrLast = lastValue(wrSeries)
  const wrPrev = prevValue(wrSeries, 1)
  const vwapLast = lastValue(vwapSeries)
  const vwapPrev = prevValue(vwapSeries, 1)
  const rocLast = lastValue(roc5)
  const rocPrev = prevValue(roc5, 1)
  const price = closes[closes.length - 1]

  const evidences: SpecialistResult['evidences'] = []
  const missing: string[] = []
  const reasons: string[] = []
  let bull = 0
  let bear = 0

  // 14.2: família "momentum" (CCI/W%R/ROC) com teto de contribuição para evitar redundância.
  let momFamilyBull = 0
  let momFamilyBear = 0
  const MOM_FAMILY_CAP = 2.5

  if (cciLast == null) missing.push('CCI(20) indisponível.')
  else {
    evidences.push({ label: 'CCI (20)', value: formatNum(cciLast, 2) })
    if (cciLast > 100) { momFamilyBull += 0.8; reasons.push('CCI acima de +100 (força compradora).') }
    if (cciLast < -100) { momFamilyBear += 0.8; reasons.push('CCI abaixo de -100 (força vendedora).') }
    if (cciPrev != null) {
      if (cciPrev <= -100 && cciLast > cciPrev) { momFamilyBull += 1.0; reasons.push('CCI saindo de zona vendida extrema.') }
      if (cciPrev >= 100 && cciLast < cciPrev) { momFamilyBear += 1.0; reasons.push('CCI saindo de zona comprada extrema.') }
      if (cciPrev <= 0 && cciLast > 0) { momFamilyBull += 0.6; reasons.push('CCI cruzou acima de zero.') }
      if (cciPrev >= 0 && cciLast < 0) { momFamilyBear += 0.6; reasons.push('CCI cruzou abaixo de zero.') }
    }
  }

  if (wrLast == null) missing.push('Williams %R indisponível.')
  else {
    evidences.push({ label: 'Williams %R (14)', value: formatNum(wrLast, 2) })
    if (wrLast < -80) { momFamilyBull += 0.5; reasons.push('Williams %R em sobrevenda (potencial reação).') }
    if (wrLast > -20) { momFamilyBear += 0.5; reasons.push('Williams %R em sobrecompra (potencial reação).') }
    if (wrPrev != null) {
      if (wrPrev <= -80 && wrLast > wrPrev) { momFamilyBull += 0.8; reasons.push('Williams %R saindo de sobrevenda.') }
      if (wrPrev >= -20 && wrLast < wrPrev) { momFamilyBear += 0.8; reasons.push('Williams %R saindo de sobrecompra.') }
    }
  }

  if (rocLast == null) missing.push('ROC(5) indisponível.')
  else {
    evidences.push({ label: 'ROC (5)', value: `${formatNum(rocLast, 3)}%` })
    if (rocLast > 0.05) { momFamilyBull += 0.4; reasons.push('ROC positivo (momentum de alta).') }
    if (rocLast < -0.05) { momFamilyBear += 0.4; reasons.push('ROC negativo (momentum de baixa).') }
    if (rocPrev != null) {
      if (rocLast > rocPrev) momFamilyBull += 0.15
      if (rocLast < rocPrev) momFamilyBear += 0.15
    }
  }

  // Aplica teto da família momentum (CCI/W%R/ROC) para evitar soma redundante.
  const famBullApplied = clamp(momFamilyBull, 0, MOM_FAMILY_CAP)
  const famBearApplied = clamp(momFamilyBear, 0, MOM_FAMILY_CAP)
  bull += famBullApplied
  bear += famBearApplied
  evidences.push({
    label: 'Família momentum (CCI/W%R/ROC)',
    value: `↑${formatNum(famBullApplied, 2)} / ↓${formatNum(famBearApplied, 2)} (cap ${MOM_FAMILY_CAP})`,
    detail: `Bruto ↑${formatNum(momFamilyBull, 2)} ↓${formatNum(momFamilyBear, 2)} — teto aplicado para evitar redundância.`,
  })

  // 14.1: VWAP é PROXY (sem volume real) — uso limitado, sem peso alto.
  let vwapBull = 0
  let vwapBear = 0
  const VWAP_PROXY_CAP = 0.35
  if (vwapLast == null || price == null) {
    missing.push('VWAP proxy indisponível.')
  } else {
    evidences.push({ label: 'VWAP proxy (20, sem volume real)', value: formatNum(vwapLast, 5) })
    evidences.push({ label: 'Preço vs VWAP proxy', value: price >= vwapLast ? 'Acima (proxy)' : 'Abaixo (proxy)' })
    // Peso baixo por ser proxy sem volume real
    if (price > vwapLast) { vwapBull += 0.25; reasons.push('Preço acima do VWAP proxy (sinal fraco, sem volume real).') }
    else { vwapBear += 0.25; reasons.push('Preço abaixo do VWAP proxy (sinal fraco, sem volume real).') }
    if (vwapPrev != null) {
      if (vwapLast > vwapPrev) vwapBull += 0.1
      else if (vwapLast < vwapPrev) vwapBear += 0.1
    }
    vwapBull = clamp(vwapBull, 0, VWAP_PROXY_CAP)
    vwapBear = clamp(vwapBear, 0, VWAP_PROXY_CAP)
    bull += vwapBull
    bear += vwapBear
    evidences.push({
      label: 'Peso VWAP proxy (limitado)',
      value: `↑${formatNum(vwapBull, 2)} / ↓${formatNum(vwapBear, 2)} (cap ${VWAP_PROXY_CAP})`,
      detail: 'VWAP sem volume real da corretora; não recebe peso alto.',
    })
  }

  const diff = Math.abs(bull - bear)
  let direction: SpecialistResult['direction'] = 'WAIT'
  if (diff < 0.7) { direction = 'WAIT'; reasons.push('Momentum avançado sem vantagem clara.') }
  else if (bull > bear) direction = 'CALL'
  else direction = 'PUT'

  const dataQuality = clamp(Math.round(candles.length >= 60 ? 95 : candles.length >= 30 ? 75 : 45) - missing.length * 8, 0, 100)
  const technicalConfidence = clamp(Math.round(45 + diff * 11 + (dataQuality - 50) * 0.1), 0, 94)

  return {
    result: {
      id: 'advancedMomentum',
      name: 'IA 13 — Momentum Avançado',
      role: 'CCI, Williams %R, ROC (família momentum) + VWAP proxy (peso limitado, sem volume real)',
      status: missing.length >= 3 ? 'blocked' : 'ok',
      direction,
      technicalConfidence,
      dataQuality,
      evidences,
      missing,
      justification: reasons.join(' '),
      meta: {
        cci: cciLast,
        williamsR: wrLast,
        vwap: vwapLast,
        vwapProxy: vwapLast,
        vwapIsProxy: true,
        roc5: rocLast,
        bull,
        bear,
        familyMomentum: {
          rawBull: momFamilyBull,
          rawBear: momFamilyBear,
          appliedBull: famBullApplied,
          appliedBear: famBearApplied,
          cap: MOM_FAMILY_CAP,
        },
        vwapContribution: { bull: vwapBull, bear: vwapBear, cap: VWAP_PROXY_CAP, proxy: true },
      },
    },
  }
}
