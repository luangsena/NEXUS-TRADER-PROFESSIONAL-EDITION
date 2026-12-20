import type { Candle, Direction, NextCandleProjection, NextCandleScenario, SpecialistResult, VisualIndicatorRecognition } from './types'
import { atr, adx, linearRegressionSlope, lastValue } from './ta'
import { clamp, formatNum } from './utils'
import { detectAllPatterns, type CandlePatternMatch } from './patterns'
import type { ChartFigureMatch } from './chartPatterns'

export interface NextCandleAnalysis {
  result: SpecialistResult
  projection: NextCandleProjection
}

export interface NextCandleZoneInput {
  kind?: string
  top: number
  bottom: number
  mid?: number
  label?: string
  strength?: number
  touches?: number
}

export interface NextCandleContext {
  qualityScore?: number
  dataIntegrityAction?: string
  lastCandleForming?: boolean
  timeframe?: string
  /** Segundos restantes para o candle atual fechar (M1 = 0-60). Quando baixo, a leitura do candle atual ganha peso. */
  secondsLeft?: number | null
  /** Contexto estrutural vindo do módulo structure.ts (S/R, tendência provável e zonas S/D). */
  support?: number | null
  resistance?: number | null
  structureTrend?: string | null
  structureDirection?: Direction
  structureExplanation?: string | null
  /** true quando a estrutura é mista/volátil (ex.: HH + LL simultâneos) e não sustenta tendência direcional. */
  structureConflict?: boolean
  supplyZones?: NextCandleZoneInput[]
  demandZones?: NextCandleZoneInput[]
  zoneSignal?: {
    direction: Direction
    label?: string
    patternLabel?: string
    zoneLabel?: string
    pattern?: string
    score?: number
    explanation?: string
  } | null
  zoneTouched?: 'supply' | 'demand' | null
  /** Reconhecimento visual de indicadores (EMA/Bollinger/RSI). Opcional: ausência não bloqueia a leitura Price Action. */
  visual?: VisualIndicatorRecognition | null
  /** Figuras gráficas clássicas detectadas pela estrutura (bandeiras, triângulos, cunhas, duplos, OCO/OCOI). */
  chartFigures?: ChartFigureMatch[]
}

type PlaybookHit = {
  name: string
  direction: Direction
  score: number
  confirmation: string
  invalidation: string
  why: string
  triggerLabel?: string
}

function avg(values: number[]): number {
  if (values.length === 0) return 0
  return values.reduce((a, b) => a + b, 0) / values.length
}

function bodyPct(c: Candle): number {
  return c.range > 0 ? c.body / c.range : 0
}

function upperPct(c: Candle): number { return c.range > 0 ? c.upperWick / c.range : 0 }
function lowerPct(c: Candle): number { return c.range > 0 ? c.lowerWick / c.range : 0 }

function signedStrength(c: Candle): number {
  const dir = c.color === 'green' ? 1 : c.color === 'red' ? -1 : 0
  const dominance = clamp(bodyPct(c) * 1.2 + (c.range > 0 ? (Math.max(c.upperWick, c.lowerWick) / c.range) * -0.1 : 0), 0, 1)
  return dir * dominance
}

function momentumLabel(score: number): 'FORTE' | 'MODERADA' | 'FRACA' {
  if (score >= 68) return 'FORTE'
  if (score >= 48) return 'MODERADA'
  return 'FRACA'
}

function isBull(c: Candle) { return c.color === 'green' }
function isBear(c: Candle) { return c.color === 'red' }
function isDoji(c: Candle) { return c.range > 0 && bodyPct(c) <= 0.15 && Math.abs(upperPct(c) - lowerPct(c)) < 0.2 }

function makeUnavailableProjection(reason: string): NextCandleProjection {
  return {
    direction: 'WAIT',
    bias: 'WAIT',
    biasConfidence: 0,
    confidenceRange: { min: 0, max: 20 },
    triggerConfirmed: false,
    outputLabel: 'SCORE_HEURISTICO',
    confidence: 0,
    projectedClose: null,
    projectedHigh: null,
    projectedLow: null,
    projectedColor: 'doji',
    magnitude: 'FRACA',
    reasoning: [reason],
    scenarios: {
      bull: {
        probability: 33.3,
        heuristicScore: 33.3,
        target: null,
        description: 'Continuidade/recuperação compradora só pode ser avaliada com dados válidos.',
        confirmation: 'Fechamento acima da máxima do último candle com corpo comprador e sem rejeição superior forte.',
        invalidation: 'Perda da mínima de referência ou rejeição superior clara.',
      },
      bear: {
        probability: 33.3,
        heuristicScore: 33.3,
        target: null,
        description: 'Continuidade/pressão vendedora só pode ser avaliada com dados válidos.',
        confirmation: 'Fechamento abaixo da mínima do último candle com corpo vendedor e sem rejeição inferior forte.',
        invalidation: 'Rejeição inferior clara ou recuperação acima da máxima de referência.',
      },
      neutral: {
        probability: 33.4,
        heuristicScore: 33.4,
        description: 'Aguardar mais dados/confirmação; sem base confiável para projetar.',
        confirmation: 'Novo candle fechar com range pequeno e pavios em ambos os lados.',
        invalidation: 'Rompimento com corpo forte e fechamento fora da faixa de consolidação.',
      },
    },
    candles: [],
    basis: ['Insuficiência de dados'],
    observed: ['Dados insuficientes ou qualidade baixa para leitura confiável do último candle.'],
    interpretation: ['Sem interpretação técnica confiável no estado atual.'],
    hypothesis: ['Hipótese suspensa até haver candles/dados válidos.'],
    whatConfirms: ['Aguardar novo candle fechado com leitura válida.'],
    whatInvalidates: ['Qualquer conclusão forçada sem dados válidos (deve permanecer WAIT).'],
  }
}

function detectPlaybook(last: Candle, prev: Candle | undefined, prev2: Candle | undefined, ctx: { nearSupport: boolean; nearResistance: boolean; trendUp: boolean; trendDown: boolean; rangeTight: boolean }): PlaybookHit[] {
  const hits: PlaybookHit[] = []
  const lastBody = bodyPct(last)
  const prevBody = prev ? bodyPct(prev) : 0
  const lastUp = upperPct(last)
  const lastLow = lowerPct(last)
  const refHigh = Math.max(last.high, prev?.high ?? last.high)
  const refLow = Math.min(last.low, prev?.low ?? last.low)

  // 1) Engolfo de alta
  if (prev && isBear(prev) && isBull(last) && last.close >= prev.open && last.open <= prev.close && last.body > prev.body * 1.05) {
    hits.push({
      name: 'Engolfo de Alta',
      direction: 'CALL',
      score: 1.6 + (ctx.nearSupport || ctx.trendUp ? 0.4 : 0),
      confirmation: `Próximo candle abrir/segurar acima de ${formatNum(refHigh, 5)} ou romper a máxima com corpo verde.`,
      invalidation: `Fechar abaixo de ${formatNum(refLow, 5)} anulando a reversão.`,
      why: 'Candle atual verde engolfou o corpo do candle anterior vermelho (reversão/continuação compradora).',
    })
  }
  // 2) Engolfo de baixa
  if (prev && isBull(prev) && isBear(last) && last.close <= prev.open && last.open >= prev.close && last.body > prev.body * 1.05) {
    hits.push({
      name: 'Engolfo de Baixa',
      direction: 'PUT',
      score: 1.6 + (ctx.nearResistance || ctx.trendDown ? 0.4 : 0),
      confirmation: `Próximo candle romper/fechar abaixo de ${formatNum(refLow, 5)} com corpo vermelho.`,
      invalidation: `Fechar acima de ${formatNum(refHigh, 5)} anulando a reversão.`,
      why: 'Candle atual vermelho engolfou o corpo do candle anterior verde (reversão/continuação vendedora).',
    })
  }

  // 3) Martelo / Pin Bar comprador (rejeição inferior)
  const hammerLike = lastLow >= 0.45 && lastBody <= 0.35 && lastUp <= 0.25 && last.close >= last.open - last.range * 0.1
  if (hammerLike) {
    hits.push({
      name: ctx.nearSupport ? 'Martelo (Hammer) em suporte' : 'Pin Bar comprador (rejeição inferior)',
      direction: 'CALL',
      score: 1.2 + (ctx.nearSupport ? 0.6 : 0) + (ctx.trendDown ? 0.1 : 0),
      confirmation: `Próximo candle fechar acima da máxima do martelo (${formatNum(last.high, 5)}).`,
      invalidation: `Perda da mínima ${formatNum(last.low, 5)} (rejeição falhou).`,
      why: 'Pavio inferior longo mostra rejeição de preços baixos; compradores defenderam a região.',
    })
  }

  // 4) Shooting Star / Pin Bar vendedor (rejeição superior)
  const shootingLike = lastUp >= 0.45 && lastBody <= 0.35 && lastLow <= 0.25 && last.close <= last.open + last.range * 0.1
  if (shootingLike) {
    hits.push({
      name: ctx.nearResistance ? 'Shooting Star em resistência' : 'Pin Bar vendedor (rejeição superior)',
      direction: 'PUT',
      score: 1.2 + (ctx.nearResistance ? 0.6 : 0) + (ctx.trendUp ? 0.1 : 0),
      confirmation: `Próximo candle fechar abaixo da mínima da estrela (${formatNum(last.low, 5)}).`,
      invalidation: `Rompimento acima de ${formatNum(last.high, 5)} (rejeição falhou).`,
      why: 'Pavio superior longo mostra rejeição de preços altos; vendedores defenderam a região.',
    })
  }

  // 5) Marubozu de força
  if (isBull(last) && lastBody >= 0.72 && lastUp <= 0.12 && lastLow <= 0.12) {
    hits.push({
      name: 'Marubozu de Alta (força compradora)',
      direction: 'CALL',
      score: 1.1 + (ctx.trendUp ? 0.3 : 0),
      confirmation: 'Continuação se o próximo candle não devolver mais de 50% do corpo.',
      invalidation: `Fechamento abaixo do meio do candle (${formatNum((last.open + last.close) / 2, 5)}).`,
      why: 'Corpo dominante verde com pavios mínimos indica controle comprador.',
    })
  }
  if (isBear(last) && lastBody >= 0.72 && lastUp <= 0.12 && lastLow <= 0.12) {
    hits.push({
      name: 'Marubozu de Baixa (força vendedora)',
      direction: 'PUT',
      score: 1.1 + (ctx.trendDown ? 0.3 : 0),
      confirmation: 'Continuação se o próximo candle não devolver mais de 50% do corpo.',
      invalidation: `Fechamento acima do meio do candle (${formatNum((last.open + last.close) / 2, 5)}).`,
      why: 'Corpo dominante vermelho com pavios mínimos indica controle vendedor.',
    })
  }

  // 6) Doji / indecisão
  if (isDoji(last)) {
    hits.push({
      name: 'Doji (indecisão)',
      direction: 'WAIT',
      score: 0.8,
      confirmation: 'Só operar após rompimento confirmado da máxima/mínima do doji.',
      invalidation: 'Entrar no meio do range do doji sem confirmação.',
      why: 'Abertura e fechamento próximos indicam equilíbrio; próximo candle precisa romper.',
    })
  }

  // 7) Harami
  if (prev && isBear(prev) && isBull(last) && last.open > prev.close && last.close < prev.open && last.body < prev.body * 0.7) {
    hits.push({
      name: 'Harami de Alta',
      direction: 'CALL',
      score: 0.85 + (ctx.nearSupport ? 0.25 : 0),
      confirmation: `Rompimento da máxima do candle mãe (${formatNum(prev.high, 5)}).`,
      invalidation: `Perda da mínima ${formatNum(prev.low, 5)}.`,
      why: 'Corpo comprador pequeno dentro do corpo vendedor anterior (desaceleração da queda).',
    })
  }
  if (prev && isBull(prev) && isBear(last) && last.open < prev.close && last.close > prev.open && last.body < prev.body * 0.7) {
    hits.push({
      name: 'Harami de Baixa',
      direction: 'PUT',
      score: 0.85 + (ctx.nearResistance ? 0.25 : 0),
      confirmation: `Rompimento da mínima do candle mãe (${formatNum(prev.low, 5)}).`,
      invalidation: `Rompimento da máxima ${formatNum(prev.high, 5)}.`,
      why: 'Corpo vendedor pequeno dentro do corpo comprador anterior (desaceleração da alta).',
    })
  }

  // 8) Tweezer top/bottom
  if (prev) {
    const tol = Math.max(last.range, prev.range) * 0.1
    if (Math.abs(last.low - prev.low) <= tol && lastLow > 0.35 && prev.range > 0 && (prev.low - Math.min(prev.open, prev.close)) / prev.range > 0.25) {
      hits.push({
        name: 'Tweezer Bottom (fundo duplo de pavio)',
        direction: 'CALL',
        score: 0.9 + (ctx.nearSupport ? 0.3 : 0),
        confirmation: `Fechamento acima de ${formatNum(Math.max(last.high, prev.high), 5)}.`,
        invalidation: `Nova mínima abaixo de ${formatNum(Math.min(last.low, prev.low), 5)}.`,
        why: 'Duas mínimas próximas com rejeição inferior indicam defesa de preço.',
      })
    }
    if (Math.abs(last.high - prev.high) <= tol && lastUp > 0.35 && prev.range > 0 && (prev.high - Math.max(prev.open, prev.close)) / prev.range > 0.25) {
      hits.push({
        name: 'Tweezer Top (topo duplo de pavio)',
        direction: 'PUT',
        score: 0.9 + (ctx.nearResistance ? 0.3 : 0),
        confirmation: `Fechamento abaixo de ${formatNum(Math.min(last.low, prev.low), 5)}.`,
        invalidation: `Nova máxima acima de ${formatNum(Math.max(last.high, prev.high), 5)}.`,
        why: 'Duas máximas próximas com rejeição superior indicam pressão vendedora.',
      })
    }
  }

  // 9) Morning/Evening star (3 candles)
  if (prev && prev2) {
    const smallMid = prev.range > 0 && bodyPct(prev) <= 0.35
    const strongFirstBear = isBear(prev2) && prev2.range > 0 && bodyPct(prev2) >= 0.45
    const strongFirstBull = isBull(prev2) && prev2.range > 0 && bodyPct(prev2) >= 0.45
    if (strongFirstBear && smallMid && isBull(last) && lastBody >= 0.35 && last.close > (prev2.open + prev2.close) / 2) {
      hits.push({
        name: 'Morning Star (estrela da manhã)',
        direction: 'CALL',
        score: 1.45,
        confirmation: 'Continuação acima da máxima do último candle.',
        invalidation: `Retorno abaixo de ${formatNum(prev2.low, 5)}.`,
        why: 'Padrão de 3 candles: candle vermelho forte, indecisão no fundo e recuperação compradora com corpo.',
      })
    }
    if (strongFirstBull && smallMid && isBear(last) && lastBody >= 0.35 && last.close < (prev2.open + prev2.close) / 2) {
      hits.push({
        name: 'Evening Star (estrela da noite)',
        direction: 'PUT',
        score: 1.45,
        confirmation: 'Continuação abaixo da mínima do último candle.',
        invalidation: `Retorno acima de ${formatNum(prev2.high, 5)}.`,
        why: 'Padrão de 3 candles: candle verde forte, indecisão no topo e perda compradora com corpo.',
      })
    }
  }

  // 10) Três soldados / três corvos (continuação com corpos fortes)
  if (prev && prev2) {
    if (isBull(prev2) && isBull(prev) && isBull(last) && prev.close > prev2.close && last.close > prev.close &&
      bodyPct(prev2) >= 0.45 && prevBody >= 0.45 && lastBody >= 0.45 && lastUp <= 0.3) {
      hits.push({
        name: 'Três Soldados Brancos (continuação de alta)',
        direction: 'CALL',
        score: 1.35,
        confirmation: 'Próximo candle manter fechamento acima da média dos corpos.',
        invalidation: 'Candle de reversão (engolfo de baixa) ou fechamento abaixo da mínima do último.',
        why: 'Sequência de 3 candles verdes fortes com fechamentos ascendentes e pouco pavio superior.',
      })
    }
    if (isBear(prev2) && isBear(prev) && isBear(last) && prev.close < prev2.close && last.close < prev.close &&
      bodyPct(prev2) >= 0.45 && prevBody >= 0.45 && lastBody >= 0.45 && lastLow <= 0.3) {
      hits.push({
        name: 'Três Corvos Negros (continuação de baixa)',
        direction: 'PUT',
        score: 1.35,
        confirmation: 'Próximo candle manter fechamento abaixo da média dos corpos.',
        invalidation: 'Candle de reversão (engolfo de alta) ou fechamento acima da máxima do último.',
        why: 'Sequência de 3 candles vermelhos fortes com fechamentos descendentes e pouco pavio inferior.',
      })
    }
  }

  // 11) Rompimento + rejeição (fakeout)
  if (prev && isBull(prev) && isBear(last) && prev.high > (prev2?.high ?? prev.high) && last.close < prev.open && lastUp > 0.3) {
    hits.push({
      name: 'Falso rompimento de alta (fakeout)',
      direction: 'PUT',
      score: 1.0 + (ctx.nearResistance ? 0.3 : 0),
      confirmation: `Perda da mínima ${formatNum(last.low, 5)}.`,
      invalidation: `Recuperação acima de ${formatNum(prev.high, 5)}.`,
      why: 'Rompimento para cima falhou e o candle atual fechou contra o rompimento.',
    })
  }
  if (prev && isBear(prev) && isBull(last) && prev.low < (prev2?.low ?? prev.low) && last.close > prev.open && lastLow > 0.3) {
    hits.push({
      name: 'Falso rompimento de baixa (fakeout)',
      direction: 'CALL',
      score: 1.0 + (ctx.nearSupport ? 0.3 : 0),
      confirmation: `Rompimento da máxima ${formatNum(last.high, 5)}.`,
      invalidation: `Perda da mínima ${formatNum(prev.low, 5)}.`,
      why: 'Rompimento para baixo falhou e o candle atual fechou contra o rompimento.',
    })
  }

  // 12) Continuação por pullback simples (candle atual segue tendência com corpo bom)
  if (ctx.trendUp && isBull(last) && lastBody >= 0.45 && last.close > (prev?.close ?? last.open)) {
    hits.push({
      name: 'Continuação de Alta (tendência + candle comprador)',
      direction: 'CALL',
      score: 0.7,
      confirmation: 'Próximo candle não devolver a máxima/mínima do atual e fechar acima.',
      invalidation: `Fechamento abaixo de ${formatNum(last.low, 5)}.`,
      why: 'Tendência de alta e candle atual fechou comprador com corpo relevante.',
    })
  }
  if (ctx.trendDown && isBear(last) && lastBody >= 0.45 && last.close < (prev?.close ?? last.open)) {
    hits.push({
      name: 'Continuação de Baixa (tendência + candle vendedor)',
      direction: 'PUT',
      score: 0.7,
      confirmation: 'Próximo candle não devolver a máxima/mínima do atual e fechar abaixo.',
      invalidation: `Fechamento acima de ${formatNum(last.high, 5)}.`,
      why: 'Tendência de baixa e candle atual fechou vendedor com corpo relevante.',
    })
  }

  // 13) Inside bar (compressão) - neutro, aguardar rompimento
  if (prev && last.high <= prev.high && last.low >= prev.low) {
    hits.push({
      name: 'Inside Bar (compressão)',
      direction: 'WAIT',
      score: 0.7,
      confirmation: `Rompimento da máxima ${formatNum(prev.high, 5)} (compra) ou mínima ${formatNum(prev.low, 5)} (venda).`,
      invalidation: 'Operar antes do rompimento do candle mãe.',
      why: 'Candle atual dentro do range do anterior; mercado comprimido, aguardar direção.',
    })
  }

  return hits
}

export function analyzeNextCandle(candles: Candle[], context: NextCandleContext = {}): NextCandleAnalysis {
  const evidences: SpecialistResult['evidences'] = []
  const missing: string[] = []
  const reasons: string[] = []
  const basis: string[] = []

  const qualityScore = typeof context.qualityScore === 'number' ? context.qualityScore : null
  const lastCandleForming = context.lastCandleForming === true || !!candles[candles.length - 1]?.possiblyForming
  const dataBlocked = context.dataIntegrityAction === 'NO_TRADE'
  const secondsLeft = typeof context.secondsLeft === 'number' ? context.secondsLeft : null

  if (candles.length < 5 || dataBlocked || (qualityScore !== null && qualityScore < 25)) {
    const reason = dataBlocked
      ? 'Integridade dos dados bloqueou projeção (NO_TRADE).'
      : qualityScore !== null && qualityScore < 25
        ? `Qualidade visual insuficiente (${qualityScore}%) para projeção confiável.`
        : 'Poucos candles para projetar o próximo candle com segurança.'
    const projection = makeUnavailableProjection(reason)
    return {
      projection,
      result: {
        id: 'nextCandle',
        name: 'IA 15 — Próximo Candle (Projeção)',
        role: 'Projeta o próximo candle com base em Price Action (padrões, estrutura e zonas S/D) — score heurístico, não probabilidade real calibrada',
        status: 'blocked',
        direction: 'WAIT',
        technicalConfidence: 0,
        dataQuality: Math.round((Math.min(candles.length, 12) / 12) * 100),
        evidences,
        missing: ['Dados insuficientes/baixa qualidade para projeção.'],
        justification: reason,
        meta: { projection, outputLabel: 'SCORE_HEURISTICO' },
      },
    }
  }

  const closes = candles.map((c) => c.close)
  const highs = candles.map((c) => c.high)
  const lows = candles.map((c) => c.low)
  const last = candles[candles.length - 1]
  const prev = candles[candles.length - 2]
  const prev2 = candles[candles.length - 3]
  const last5 = candles.slice(-5)
  const last3 = candles.slice(-3)

  // === 0) Contexto do candle atual ===
  const lastBody = bodyPct(last)
  const lastUp = upperPct(last)
  const lastLow = lowerPct(last)
  const prevBody = prev ? bodyPct(prev) : 0
  const lastClosed = !lastCandleForming && !(secondsLeft !== null && secondsLeft > 20)
  const closingSoon = secondsLeft !== null ? secondsLeft <= 15 : !lastCandleForming
  const formingProvisional = lastCandleForming || (secondsLeft !== null && secondsLeft > 20)

  evidences.push({ label: 'Candle atual (cor)', value: last.color === 'green' ? 'Verde (alta)' : last.color === 'red' ? 'Vermelho (baixa)' : 'Doji' })
  evidences.push({ label: 'Corpo do candle atual', value: `${formatNum(lastBody * 100, 1)}% do range` })
  evidences.push({ label: 'Pavio sup/inf (atual)', value: `${formatNum(lastUp * 100, 1)}% / ${formatNum(lastLow * 100, 1)}%` })
  if (prev) evidences.push({ label: 'Candle anterior (cor)', value: prev.color === 'green' ? 'Verde' : prev.color === 'red' ? 'Vermelho' : 'Doji' })
  if (secondsLeft !== null) evidences.push({ label: 'Tempo p/ fechar (M1)', value: `${secondsLeft}s ${secondsLeft <= 15 ? '(quase fechando - leitura mais confiável)' : '(ainda formando)'}` })
  else evidences.push({ label: 'Status do candle atual', value: lastCandleForming ? 'Possivelmente em formação (leitura provisória)' : 'Considerado fechado/estável para leitura' })
  evidences.push({ label: 'Abordagem', value: 'Price Action + estrutura + zonas S/D com indicadores visuais (EMA/Bollinger/RSI) como confluência quando reconhecidos; ausência de indicadores não bloqueia' })

  basis.push('Análise Price Action + estrutura + zonas S/D (indicadores visuais entram como confluência quando disponíveis)')
  if (formingProvisional) {
    reasons.push('Candle atual em formação/leitura provisória: viés projetado com confirmação pendente no fechamento.')
    basis.push('Candle em formação (leitura provisória)')
  } else if (closingSoon) {
    basis.push('Candle atual quase fechando (<=15s) / leitura estável')
  }

  // === 1) Contexto local de estrutura, suporte/resistência e zonas ===
  const recentHigh = Math.max(...last5.map((c) => c.high))
  const recentLow = Math.min(...last5.map((c) => c.low))
  const range5 = Math.max(recentHigh - recentLow, 0.0001)
  const rangeAll = Math.max(Math.max(...highs) - Math.min(...lows), 0.0001)
  const avgRange5 = avg(last5.map((c) => c.range))
  const rangeTight = avgRange5 > 0 && (range5 / (avgRange5 * 3)) < 0.6

  const supportCtx = typeof context.support === 'number' && Number.isFinite(context.support) ? context.support : null
  const resistanceCtx = typeof context.resistance === 'number' && Number.isFinite(context.resistance) ? context.resistance : null
  const nearSupportLocal = (last.low - recentLow) / range5 <= 0.28 || (last.close - recentLow) / range5 <= 0.25
  const nearResistanceLocal = (recentHigh - last.high) / range5 <= 0.28 || (recentHigh - last.close) / range5 <= 0.25
  const nearSupportStruct = supportCtx !== null && Math.abs(last.low - supportCtx) <= Math.max(range5 * 0.22, rangeAll * 0.02) || (supportCtx !== null && Math.abs(last.close - supportCtx) <= Math.max(range5 * 0.25, rangeAll * 0.025))
  const nearResistanceStruct = resistanceCtx !== null && Math.abs(last.high - resistanceCtx) <= Math.max(range5 * 0.22, rangeAll * 0.02) || (resistanceCtx !== null && Math.abs(last.close - resistanceCtx) <= Math.max(range5 * 0.25, rangeAll * 0.025))

  const rawStructTrend = String(context.structureTrend ?? '').toUpperCase()
  const isAltaForte = /ALTA_FORTE|CONTINUAÇÃO DE ALTA|CONTINUACAO DE ALTA/.test(rawStructTrend)
  const isBaixaForte = /BAIXA_FORTE|CONTINUAÇÃO DE BAIXA|CONTINUACAO DE BAIXA/.test(rawStructTrend)
  const isRevTopo = /REVERSAO_TOPO|REVERSÃO DE BAIXA|REVERSAO DE BAIXA/.test(rawStructTrend)
  const isRevFundo = /REVERSAO_FUNDO|REVERSÃO DE ALTA|REVERSAO DE ALTA/.test(rawStructTrend)
  const isPullAlta = /PULLBACK_ALTA|PULLBACK EM TENDÊNCIA DE ALTA/.test(rawStructTrend)
  const isPullBaixa = /PULLBACK_BAIXA|PULLBACK EM TENDÊNCIA DE BAIXA/.test(rawStructTrend)
  const isLateralStruct = /LATERAL|RANGE|INDEFINIDO/.test(rawStructTrend)

  const trendUpLocal = (closes[closes.length - 1] - closes[Math.max(0, closes.length - 8)]) > range5 * 0.08
  const trendDownLocal = (closes[Math.max(0, closes.length - 8)] - closes[closes.length - 1]) > range5 * 0.08
  // Tendência local "forte" (medida pelo deslocamento líquido de fechamento vs. range médio real):
  // evita que um Doji de pavios longos infle o range e crie uma falsa tendência local.
  const closeShift8 = closes[closes.length - 1] - closes[Math.max(0, closes.length - 8)]
  const avgRangeTypical = Math.max(avg(last5.map((c) => c.range)), 0.0001)
  const strongTrendUpLocal = closeShift8 > avgRangeTypical * 0.75
  const strongTrendDownLocal = closeShift8 < -avgRangeTypical * 0.75
  const structureUp = isAltaForte || isPullAlta || isRevFundo || context.structureDirection === 'CALL'
  const structureDown = isBaixaForte || isPullBaixa || isRevTopo || context.structureDirection === 'PUT'
  const trendUp = trendUpLocal || (structureUp && !isLateralStruct)
  const trendDown = trendDownLocal || (structureDown && !isLateralStruct)

  // Zonas Supply/Demand: detecta toque do candle atual (contexto explícito ou lista de zonas)
  const supplyZones = Array.isArray(context.supplyZones) ? context.supplyZones : []
  const demandZones = Array.isArray(context.demandZones) ? context.demandZones : []
  const pickTouched = (zones: NextCandleZoneInput[]): NextCandleZoneInput | null => {
    for (const z of zones) {
      if (!z || !Number.isFinite(z.top) || !Number.isFinite(z.bottom)) continue
      const tolZ = Math.max((z.top - z.bottom) * 0.25, rangeAll * 0.004)
      if (last.low <= z.top + tolZ && last.high >= z.bottom - tolZ) return z
    }
    return null
  }
  const touchedSupplyZone = pickTouched(supplyZones)
  const touchedDemandZone = pickTouched(demandZones)
  let zoneTouched: 'supply' | 'demand' | null = context.zoneTouched ?? null
  if (!zoneTouched) {
    if (context.zoneSignal?.direction === 'PUT' || touchedSupplyZone) zoneTouched = 'supply'
    else if (context.zoneSignal?.direction === 'CALL' || touchedDemandZone) zoneTouched = 'demand'
  }
  const zoneSignal = context.zoneSignal && (context.zoneSignal.direction === 'CALL' || context.zoneSignal.direction === 'PUT')
    ? context.zoneSignal
    : null

  const nearSupport = nearSupportLocal || nearSupportStruct || zoneTouched === 'demand'
  const nearResistance = nearResistanceLocal || nearResistanceStruct || zoneTouched === 'supply'
  const inDemandZone = zoneTouched === 'demand' || zoneSignal?.direction === 'CALL'
  const inSupplyZone = zoneTouched === 'supply' || zoneSignal?.direction === 'PUT'
  const demandZoneLabel = touchedDemandZone?.label ?? (zoneSignal?.direction === 'CALL' ? zoneSignal.zoneLabel ?? null : null)
  const supplyZoneLabel = touchedSupplyZone?.label ?? (zoneSignal?.direction === 'PUT' ? zoneSignal.zoneLabel ?? null : null)

  evidences.push({ label: 'Zona no range recente', value: nearSupport ? 'Perto do suporte/demanda' : nearResistance ? 'Perto da resistência/supply' : 'Meio do range' })
  evidences.push({ label: 'Contexto local', value: trendUp ? 'Tendência/pressão de alta' : trendDown ? 'Tendência/pressão de baixa' : 'Lateral/indefinido' })
  if (rawStructTrend) evidences.push({ label: 'Tendência estrutural (contexto)', value: rawStructTrend })

  // === 1.5) Confluência por localização: indicadores visuais (EMA/Bollinger/RSI) + figuras gráficas ===
  const visual = context.visual ?? null
  const va = visual?.emaAlignment ?? null
  const vb = visual?.bollingerVisual ?? null
  const vr = visual?.rsiVisual ?? null

  const emaFlags: Array<boolean | null | undefined> = va
    ? [va.priceAboveEma20, va.priceAboveEma50, va.ema20AboveEma50, va.ema50AboveEma100, va.ema20AboveEma100]
    : []
  const emaKnown = emaFlags.filter((v) => v === true || v === false).length
  const emaBullVotes = emaFlags.filter((v) => v === true).length
  const emaBearVotes = emaFlags.filter((v) => v === false).length
  const emaVisual = emaKnown >= 2
  const emaBullAligned = emaVisual && emaBullVotes >= 3 && emaBullVotes > emaBearVotes
  const emaBearAligned = emaVisual && emaBearVotes >= 3 && emaBearVotes > emaBullVotes
  // Pullback às EMAs 20/50: médias empilhadas na tendência, mas preço recuou para a EMA20 mantendo-se acima da EMA50 (ou simétrico na baixa).
  const pullbackEmaBull = emaVisual && va?.ema20AboveEma50 === true && va?.ema50AboveEma100 === true &&
    va?.priceAboveEma20 === false && va?.priceAboveEma50 === true
  const pullbackEmaBear = emaVisual && va?.ema20AboveEma50 === false && va?.ema50AboveEma100 === false &&
    va?.priceAboveEma20 === true && va?.priceAboveEma50 === false
  const emaSlopeBull = va?.ema20Slope === 'up' || va?.ema50Slope === 'up' || va?.ema100Slope === 'up'
  const emaSlopeBear = va?.ema20Slope === 'down' || va?.ema50Slope === 'down' || va?.ema100Slope === 'down'

  const bbDetected = !!vb && (vb.upperDetected || vb.middleDetected || vb.lowerDetected)
  const bbBullTouch = !!vb && (vb.rejectionLower === true || vb.priceOutsideLower === true || (vb.priceNearLower === true && vb.rejectionLower !== false))
  const bbBearTouch = !!vb && (vb.rejectionUpper === true || vb.priceOutsideUpper === true || (vb.priceNearUpper === true && vb.rejectionUpper !== false))

  const rsiAvailable = !!vr && vr.rsiLineDetected
  const rsiBull = rsiAvailable && (vr!.position === 'below_30' || vr!.position === 'near_30' || vr!.leavingOversold === true)
  const rsiBear = rsiAvailable && (vr!.position === 'above_70' || vr!.position === 'near_70' || vr!.leavingOverbought === true)

  const chartFigures: ChartFigureMatch[] = Array.isArray(context.chartFigures) ? context.chartFigures : []
  const figureBullConfirmed = chartFigures.filter((f) => f.direction === 'CALL' && f.confirmed)
  const figureBearConfirmed = chartFigures.filter((f) => f.direction === 'PUT' && f.confirmed)
  const figureBullForming = chartFigures.filter((f) => f.direction === 'CALL' && !f.confirmed)
  const figureBearForming = chartFigures.filter((f) => f.direction === 'PUT' && !f.confirmed)

  const locationCall = inDemandZone || nearSupport || nearSupportStruct || pullbackEmaBull || bbBullTouch
  const locationPut = inSupplyZone || nearResistance || nearResistanceStruct || pullbackEmaBear || bbBearTouch

  // Peso máximo para padrões de candle exatamente sobre Supply/Demand, S/R (LTA/LTB), Bollinger ou EMAs 20/50/100.
  const patternLocationMult = (dir: 'CALL' | 'PUT'): number => {
    let mult = 1
    if (dir === 'CALL') {
      if (inDemandZone) mult += 0.2
      else if (nearSupportStruct || nearSupportLocal) mult += 0.08
      if (pullbackEmaBull) mult += 0.14
      if (bbBullTouch) mult += 0.1
      if (emaBullAligned) mult += 0.05
    } else {
      if (inSupplyZone) mult += 0.2
      else if (nearResistanceStruct || nearResistanceLocal) mult += 0.08
      if (pullbackEmaBear) mult += 0.14
      if (bbBearTouch) mult += 0.1
      if (emaBearAligned) mult += 0.05
    }
    return Math.min(1.35, mult)
  }

  const indicatorConfluence: string[] = []
  if (emaVisual) {
    indicatorConfluence.push(
      emaBullAligned ? 'EMAs alinhadas em alta (EMA20 > EMA50 > EMA100, preço acima)'
        : emaBearAligned ? 'EMAs alinhadas em baixa (EMA100 < EMA50 < EMA20, preço abaixo)'
          : 'EMAs entrelaçadas/sem alinhamento claro',
    )
    if (pullbackEmaBull) indicatorConfluence.push('Pullback comprador à EMA20/50 (preço recuou à EMA20 e segura acima da EMA50)')
    if (pullbackEmaBear) indicatorConfluence.push('Pullback vendedor à EMA20/50 (preço subiu à EMA20 e permanece abaixo da EMA50)')
  } else {
    indicatorConfluence.push('Leitura 100% Price Action (indicadores não reconhecidos na imagem)')
  }
  if (bbDetected) {
    if (bbBullTouch) indicatorConfluence.push('Preço na banda inferior de Bollinger (rejeição/toque)')
    if (bbBearTouch) indicatorConfluence.push('Preço na banda superior de Bollinger (rejeição/toque)')
  }
  if (rsiAvailable) {
    if (rsiBull) indicatorConfluence.push(`RSI em zona de sobrevenda (${vr!.position})`)
    if (rsiBear) indicatorConfluence.push(`RSI em zona de sobrecompra (${vr!.position})`)
  }

  const locationConfluence: string[] = []
  if (inDemandZone) locationConfluence.push(`Zona de Demanda${demandZoneLabel ? ` (${demandZoneLabel})` : ''}`)
  if (inSupplyZone) locationConfluence.push(`Zona de Supply${supplyZoneLabel ? ` (${supplyZoneLabel})` : ''}`)
  if (!inDemandZone && nearSupport) locationConfluence.push(nearSupportStruct && supportCtx !== null ? `Suporte ${formatNum(supportCtx, 4)}` : 'Suporte local (mínima recente)')
  if (!inSupplyZone && nearResistance) locationConfluence.push(nearResistanceStruct && resistanceCtx !== null ? `Resistência ${formatNum(resistanceCtx, 4)}` : 'Resistência local (máxima recente)')
  if (bbBullTouch) locationConfluence.push('Banda inferior de Bollinger')
  if (bbBearTouch) locationConfluence.push('Banda superior de Bollinger')
  if (pullbackEmaBull) locationConfluence.push('Pullback à EMA20/50 em tendência de alta')
  if (pullbackEmaBear) locationConfluence.push('Pullback à EMA20/50 em tendência de baixa')

  evidences.push({ label: 'Indicadores visuais (confluência)', value: indicatorConfluence.join(' | ') })
  if (locationConfluence.length > 0) evidences.push({ label: 'Confluência de localização', value: locationConfluence.join(' | ') })
  if (chartFigures.length > 0) {
    evidences.push({ label: 'Figuras gráficas', value: chartFigures.map((f) => `${f.name} (${f.direction}${f.confirmed ? ', confirmada' : ', em formação'})`).join(' | ') })
  }

  // === 2) Sinais primários de Price Action: candle atual vs anterior ===
  let bull = 0
  let bear = 0

  const lastSigned = signedStrength(last)
  if (lastSigned > 0.15) { bull += 1.35 * lastSigned; reasons.push('Candle atual comprador (corpo verde com força).') }
  if (lastSigned < -0.15) { bear += 1.35 * Math.abs(lastSigned); reasons.push('Candle atual vendedor (corpo vermelho com força).') }

  if (lastLow >= 0.42 && last.close >= last.open - last.range * 0.05) {
    bull += 1.1 + (nearSupport ? 0.35 : 0)
    reasons.push('Rejeição inferior forte no candle atual (pavio de compra) — favorece próxima vela de alta.')
  }
  if (lastUp >= 0.42 && last.close <= last.open + last.range * 0.05) {
    bear += 1.1 + (nearResistance ? 0.35 : 0)
    reasons.push('Rejeição superior forte no candle atual (pavio de venda) — favorece próxima vela de baixa.')
  }
  const closePos = last.range > 0 ? (last.close - last.low) / last.range : 0.5
  if (closePos >= 0.72) { bull += 0.5; reasons.push('Fechamento do candle atual próximo da máxima (pressão compradora).') }
  if (closePos <= 0.28 && !(lastLow >= 0.42)) { bear += 0.5; reasons.push('Fechamento do candle atual próximo da mínima (pressão vendedora).') }

  if (prev) {
    if (isBull(last) && isBear(prev) && last.close > prev.open) { bull += 0.85; reasons.push('Candle atual reverteu e superou o candle anterior (mudança de controle para compradores).') }
    if (isBear(last) && isBull(prev) && last.close < prev.open) { bear += 0.85; reasons.push('Candle atual reverteu e perdeu o candle anterior (mudança de controle para vendedores).') }
    if (isBull(last) && isBull(prev) && last.close > prev.close) { bull += 0.5; reasons.push('Continuidade compradora: atual verde fechando acima do anterior.') }
    if (isBear(last) && isBear(prev) && last.close < prev.close) { bear += 0.5; reasons.push('Continuidade vendedora: atual vermelho fechando abaixo do anterior.') }
    if (isBull(prev) && prevBody >= 0.5 && isBear(last) && last.close < (prev.open + prev.close) / 2) {
      bear += 0.55; reasons.push('Candle atual devolveu grande parte da alta anterior (fraqueza compradora).')
    }
    if (isBear(prev) && prevBody >= 0.5 && isBull(last) && last.close > (prev.open + prev.close) / 2) {
      bull += 0.55; reasons.push('Candle atual devolveu grande parte da queda anterior (fraqueza vendedora).')
    }
  }

  // === 3) Playbook legado + biblioteca completa de padrões ===
  const legacyPlaybook = detectPlaybook(last, prev, prev2, { nearSupport, nearResistance, trendUp, trendDown, rangeTight })
  const patternCtx = {
    nearSupport,
    nearResistance,
    inSupplyZone,
    inDemandZone,
    trendUp: trendUpLocal || isAltaForte || isPullAlta,
    trendDown: trendDownLocal || isBaixaForte || isPullBaixa,
    supplyZoneLabel,
    demandZoneLabel,
  }
  const patternMatches: CandlePatternMatch[] = detectAllPatterns(candles, patternCtx)

  type GuideHit = { name: string; direction: Direction; score: number; confirmation: string; invalidation: string; why: string; triggerLabel: string; source: 'legacy' | 'library'; confirmed: boolean; category: 'reversal' | 'continuation' | 'indecision' }
  const guideHits: GuideHit[] = []

  const legacyLabel = (h: PlaybookHit): string => {
    const n = h.name
    if (/Engolfo de Alta/i.test(n)) return `Bullish Engulfing${inDemandZone ? ' em Zona de Demand' : nearSupport ? ' em Suporte' : ''}`
    if (/Engolfo de Baixa/i.test(n)) return `Bearish Engulfing${inSupplyZone ? ' em Zona de Supply' : nearResistance ? ' em Resistência' : ''}`
    if (/Martelo/i.test(n)) return 'Hammer + Rejeição de Suporte'
    if (/Pin Bar comprador/i.test(n)) return 'Pin Bar de Alta (Rejeição Inferior)'
    if (/Shooting Star/i.test(n)) return 'Shooting Star em Resistência'
    if (/Pin Bar vendedor/i.test(n)) return 'Pin Bar de Baixa (Rejeição Superior)'
    if (/Marubozu de Alta/i.test(n)) return 'Bullish Marubozu'
    if (/Marubozu de Baixa/i.test(n)) return 'Bearish Marubozu'
    if (/Doji/i.test(n)) return 'Doji (Indecisão)'
    if (/Harami de Alta/i.test(n)) return 'Bullish Harami'
    if (/Harami de Baixa/i.test(n)) return 'Bearish Harami'
    if (/Tweezer Bottom/i.test(n)) return 'Tweezer Bottoms'
    if (/Tweezer Top/i.test(n)) return 'Tweezer Tops'
    if (/Morning Star/i.test(n)) return 'Morning Star'
    if (/Evening Star/i.test(n)) return 'Evening Star'
    if (/Três Soldados Brancos/i.test(n)) return 'Three White Soldiers (Continuação de Alta)'
    if (/Três Corvos Negros/i.test(n)) return 'Three Black Crows (Continuação de Baixa)'
    if (/Falso rompimento de alta/i.test(n)) return 'Falha de Rompimento (Fakeout de Alta)'
    if (/Falso rompimento de baixa/i.test(n)) return 'Falha de Rompimento (Fakeout de Baixa)'
    if (/Continuação de Alta/i.test(n)) return 'Continuação de Fluxo de Alta'
    if (/Continuação de Baixa/i.test(n)) return 'Continuação de Fluxo de Baixa'
    if (/Inside Bar/i.test(n)) return 'Inside Bar (Compressão)'
    return n
  }

  const isDuplicatePattern = (m: CandlePatternMatch): boolean => {
    return legacyPlaybook.some((h) => {
      if (h.direction !== m.direction && !(h.direction === 'WAIT' && m.direction === 'WAIT')) return false
      const hn = h.name.toLowerCase()
      const mn = m.name.toLowerCase()
      if (/engolf/.test(hn) && /engulf/.test(mn)) return true
      if (/martelo|pin bar comprador/.test(hn) && /^(hammer|pin bar de alta|long lower shadow|dragonfly doji|inverted hammer)$/.test(mn)) return true
      if (/shooting star|pin bar vendedor/.test(hn) && /^(shooting star|pin bar de baixa|long upper shadow|gravestone doji|hanging man)$/.test(mn)) return true
      if (/doji/.test(hn) && /doji|spinning top/.test(mn)) return true
      if (/harami/.test(hn) && /harami/.test(mn)) return true
      if (/tweezer/.test(hn) && /tweezer/.test(mn)) return true
      if (/morning star|evening star/.test(hn) && /morning star|morning doji|evening star|evening doji/.test(mn)) return true
      if (/três soldados/.test(hn) && /three white soldiers/.test(mn)) return true
      if (/três corvos/.test(hn) && /three black crows|bearish 3 continues/.test(mn)) return true
      if (/marubozu/.test(hn) && /marubozu/.test(mn)) return true
      return false
    })
  }

  let playbookBull = 0
  let playbookBear = 0
  const patternScoreByDir: Record<'CALL' | 'PUT' | 'WAIT', number> = { CALL: 0, PUT: 0, WAIT: 0 }

  for (const h of legacyPlaybook) {
    const label = legacyLabel(h)
    const locMult = h.direction === 'WAIT' ? 1 : patternLocationMult(h.direction)
    const score = (h.score + (h.direction === 'CALL' && inDemandZone ? 0.25 : h.direction === 'PUT' && inSupplyZone ? 0.25 : 0)) * locMult
    if (h.direction === 'CALL') { playbookBull += score; patternScoreByDir.CALL = Math.max(patternScoreByDir.CALL, score) }
    else if (h.direction === 'PUT') { playbookBear += score; patternScoreByDir.PUT = Math.max(patternScoreByDir.PUT, score) }
    else { bull *= 0.94; bear *= 0.94; patternScoreByDir.WAIT = Math.max(patternScoreByDir.WAIT, score) }
    reasons.push(`Padrão: ${h.name} — ${h.why}`)
    evidences.push({ label: `Playbook: ${h.name}`, value: `${h.direction} (score ${formatNum(score, 2)})` })
    const legacyCategory: 'reversal' | 'continuation' | 'indecision' =
      /inside bar|doji/i.test(h.name) ? 'indecision'
        : /três soldados|três corvos|continuação/i.test(h.name) ? 'continuation'
          : 'reversal'
    const legacyConfirmed = !/harami|tweezer|inside bar/i.test(h.name)
    guideHits.push({ name: h.name, direction: h.direction, score, confirmation: h.confirmation, invalidation: h.invalidation, why: h.why, triggerLabel: label, source: 'legacy', confirmed: legacyConfirmed, category: legacyCategory })
  }
  for (const m of patternMatches) {
    if (isDuplicatePattern(m)) continue
    if (m.direction === 'WAIT') {
      // Spinning Top / Doji adicionais: apenas registrar (não pontua direção)
      if (!guideHits.some((g) => g.name.toLowerCase() === m.name.toLowerCase())) {
        guideHits.push({ name: m.name, direction: m.direction, score: m.score, confirmation: m.confirmation, invalidation: m.invalidation, why: m.why, triggerLabel: m.triggerLabel, source: 'library', confirmed: m.confirmed, category: m.category })
      }
      continue
    }
    // Padrões de reversão sem confirmação (Harami, sombras isoladas, Tweezers, etc.) têm peso reduzido.
    const weakUnconfirmed = !m.confirmed && /harami|long lower shadow|long upper shadow|tweezer|hanging man|inverted hammer|pin bar/i.test(m.name.toLowerCase())
    const locMult = patternLocationMult(m.direction)
    const score = m.score * 0.9 * (weakUnconfirmed ? 0.55 : 1) * locMult
    if (m.direction === 'CALL') { bull += score; patternScoreByDir.CALL = Math.max(patternScoreByDir.CALL, score) }
    else { bear += score; patternScoreByDir.PUT = Math.max(patternScoreByDir.PUT, score) }
    const locTag = locMult >= 1.15 ? `, peso máximo em localização-chave x${formatNum(locMult, 2)}` : ''
    reasons.push(`Padrão (biblioteca): ${m.name} — ${m.why}`)
    evidences.push({ label: `Padrão: ${m.name}`, value: `${m.direction} (${m.category}, score ${formatNum(m.score, 2)}${weakUnconfirmed ? ', não confirmado' : ''}${locTag})` })
    guideHits.push({ name: m.name, direction: m.direction, score, confirmation: m.confirmation, invalidation: m.invalidation, why: m.why, triggerLabel: m.triggerLabel, source: 'library', confirmed: m.confirmed, category: m.category })
  }
  bull += playbookBull
  bear += playbookBear

  if (zoneSignal) {
    const zScore = Math.max(1.5, zoneSignal.score ?? 1.5)
    if (zoneSignal.direction === 'CALL') bull += zScore
    else bear += zScore
    patternScoreByDir[zoneSignal.direction] = Math.max(patternScoreByDir[zoneSignal.direction], zScore + 0.3)
    reasons.push(`Gatilho em zona S/D: ${zoneSignal.patternLabel ?? zoneSignal.label ?? 'reversão confirmada'} — ${zoneSignal.explanation ?? 'rejeição confirmada na zona'}`)
    evidences.push({ label: 'Gatilho em zona Supply/Demand', value: `${zoneSignal.patternLabel ?? zoneSignal.label ?? 'Confirmação'} → ${zoneSignal.direction}` })
  }

  if (guideHits.length > 0) basis.push(`Price Action aplicado (${guideHits.length} padrão(ões) detectado(s) na biblioteca/playbook)`)
  else { missing.push('Nenhum padrão clássico forte detectado no candle atual/anterior (decisão por estrutura/fluxo).'); basis.push('Sem padrão clássico forte; decisão por estrutura + fluxo de candles') }

  // === 4) Reforço pela estrutura/tendência provável (contexto ou derivada) ===
  if (isAltaForte) { bull += 0.95; reasons.push('Estrutura de ALTA FORTE (topos e fundos ascendentes + inclinação positiva).') }
  else if (isBaixaForte) { bear += 0.95; reasons.push('Estrutura de BAIXA FORTE (topos e fundos descendentes + inclinação negativa).') }
  else if (isPullAlta) { bull += 0.55; reasons.push('Pullback em tendência de alta: correção dentro da estrutura compradora.') }
  else if (isPullBaixa) { bear += 0.55; reasons.push('Pullback em tendência de baixa: correção dentro da estrutura vendedora.') }
  else if (isRevFundo) { bull += 1.0; reasons.push('Reversão de fundo detectada na estrutura (perda de força vendedora).') }
  else if (isRevTopo) { bear += 1.0; reasons.push('Reversão de topo detectada na estrutura (perda de força compradora).') }
  else if (isLateralStruct) { bull *= 0.96; bear *= 0.96 }

  // === 4.1) Reversão confirmada? (padrão confirmado forte ou gatilho em zona S/D) ===
  const strongReversalFor = (dir: 'CALL' | 'PUT'): boolean => {
    if (zoneSignal && zoneSignal.direction === dir) return true
    return guideHits.some((g) => {
      if (g.direction !== dir || !g.confirmed || g.score < 1.2) return false
      if (g.source === 'legacy') return /engolfo|martelo|morning star|evening star|estrela|shooting|pin bar|falso rompimento/i.test(g.name)
      return g.category === 'reversal'
    })
  }

  // Contra-tendência em estrutura forte: só reverte com padrão de reversão confirmado ou gatilho em zona.
  const leadSide: Direction = bull > bear ? 'CALL' : bear > bull ? 'PUT' : 'WAIT'
  const counterToStrong =
    (leadSide === 'CALL' && isBaixaForte && !isRevFundo && !strongReversalFor('CALL')) ||
    (leadSide === 'PUT' && isAltaForte && !isRevTopo && !strongReversalFor('PUT'))
  if (counterToStrong) {
    if (leadSide === 'CALL') bull *= 0.35
    else bear *= 0.35
    reasons.push(`Sinal ${leadSide} contra estrutura forte oposta sem padrão de reversão confirmado/gatilho em zona: peso reduzido (correção fraca).`)
    basis.push('Contra-tendência estrutural sem confirmação de reversão')
  }

  // === 4.2) Confluência de indicadores visuais (EMA/Bollinger/RSI) e figuras gráficas ===
  if (emaBullAligned) { bull += 0.35; reasons.push('Indicadores: EMAs alinhadas em alta (EMA20 > EMA50 > EMA100 e preço acima).') }
  if (emaBearAligned) { bear += 0.35; reasons.push('Indicadores: EMAs alinhadas em baixa (EMA100 < EMA50 < EMA20 e preço abaixo).') }
  if (emaBullAligned && emaSlopeBull) bull += 0.1
  if (emaBearAligned && emaSlopeBear) bear += 0.1
  if (pullbackEmaBull) { bull += 0.4; reasons.push('Pullback à EMA20/50 em tendência de alta: região favorável à retomada compradora.') }
  if (pullbackEmaBear) { bear += 0.4; reasons.push('Pullback à EMA20/50 em tendência de baixa: região favorável à retomada vendedora.') }
  if (bbBullTouch) { bull += 0.3; reasons.push('Preço na banda inferior de Bollinger: região de reação compradora.') }
  if (bbBearTouch) { bear += 0.3; reasons.push('Preço na banda superior de Bollinger: região de reação vendedora.') }
  if (rsiBull && (bull >= bear || nearSupport)) { bull += 0.15; reasons.push('RSI em sobrevenda/reação: favorece reversão ou retomada compradora.') }
  if (rsiBear && (bear >= bull || nearResistance)) { bear += 0.15; reasons.push('RSI em sobrecompra/reação: favorece reversão ou retomada vendedora.') }

  for (const fig of figureBullConfirmed) {
    const w = clamp(0.28 + fig.strength * 0.3, 0.28, 0.58)
    bull += w
    reasons.push(`Figura gráfica: ${fig.name} confirmada (${fig.direction}) — ${fig.description}`)
    evidences.push({ label: `Figura gráfica: ${fig.name}`, value: `${fig.direction} confirmada (força ${formatNum(fig.strength, 2)}, peso +${formatNum(w, 2)})` })
  }
  for (const fig of figureBearConfirmed) {
    const w = clamp(0.28 + fig.strength * 0.3, 0.28, 0.58)
    bear += w
    reasons.push(`Figura gráfica: ${fig.name} confirmada (${fig.direction}) — ${fig.description}`)
    evidences.push({ label: `Figura gráfica: ${fig.name}`, value: `${fig.direction} confirmada (força ${formatNum(fig.strength, 2)}, peso +${formatNum(w, 2)})` })
  }
  if (figureBullForming.length > 0) { bull += 0.1; reasons.push(`Figura em formação (${figureBullForming.map((f) => f.name).join(', ')}): aguardando rompimento/confirmação.`) }
  if (figureBearForming.length > 0) { bear += 0.1; reasons.push(`Figura em formação (${figureBearForming.map((f) => f.name).join(', ')}): aguardando rompimento/confirmação.`) }

  const hasIndicatorConfluence =
    (emaBullAligned || pullbackEmaBull || bbBullTouch) || (emaBearAligned || pullbackEmaBear || bbBearTouch) || chartFigures.length > 0 || rsiAvailable
  if (hasIndicatorConfluence) {
    basis.push('Confluência por localização: indicadores visuais (EMA/Bollinger/RSI) e figuras gráficas quando reconhecidos')
  }

  // === 5) Diagnóstico de chop/volatilidade (apenas reduz confiança; NÃO bloqueia WAIT sozinho) ===
  const microSlope5 = linearRegressionSlope(closes, Math.min(5, closes.length))
  const microSlope8 = linearRegressionSlope(closes, Math.min(8, closes.length))
  const last6 = candles.slice(-6)
  let alternations = 0
  for (let i = 1; i < last6.length; i++) {
    const a = last6[i - 1].color; const b = last6[i].color
    if ((a === 'green' && b === 'red') || (a === 'red' && b === 'green')) alternations++
  }
  const erWindow = closes.slice(-10)
  let pathSum = 0
  for (let i = 1; i < erWindow.length; i++) pathSum += Math.abs(erWindow[i] - erWindow[i - 1])
  const netMove = erWindow.length > 1 ? Math.abs(erWindow[erWindow.length - 1] - erWindow[0]) : 0
  const efficiency = pathSum > 0 ? netMove / pathSum : 0
  evidences.push({ label: 'Eficiência direcional (10)', value: `${formatNum(efficiency * 100, 1)}%` })
  evidences.push({ label: 'Alternâncias (6 candles)', value: String(alternations) })

  if (alternations >= 4) { bull *= 0.82; bear *= 0.82; reasons.push(`Mercado com alternância/indecisão (${alternations} alternâncias recentes) — confiança reduzida.`); basis.push('Penalidade por chop/alternância') }
  else if (alternations >= 3) { bull *= 0.9; bear *= 0.9; reasons.push(`Alternância moderada (${alternations} alternâncias recentes).`) }
  if (efficiency < 0.2) { bull *= 0.84; bear *= 0.84; reasons.push(`Baixa eficiência direcional (${formatNum(efficiency * 100, 1)}%) — ruído alto.`); basis.push('Eficiência direcional baixa') }
  else if (efficiency < 0.35) { bull *= 0.93; bear *= 0.93; reasons.push(`Eficiência direcional moderada (${formatNum(efficiency * 100, 1)}%).`) }

  const adxSeries = adx(highs, lows, closes, 14)
  const adx14v = lastValue(adxSeries)
  if (adx14v !== null) evidences.push({ label: 'ADX 14 [diagnóstico]', value: formatNum(adx14v, 2) })

  // Contradição entre placares
  const contradiction = (bull > 1 && bear > 1) ? Math.min(bull, bear) / Math.max(bull, bear) : 0
  if (contradiction > 0.75) { bull *= 0.92; bear *= 0.92; reasons.push('Sinais mistos entre alta e baixa: projeção menos confiável.') }

  // === 6) Estagnação extrema: 3+ Dojis/Spinning Tops sem corpo e sem toque em zona relevante ===
  const isIndecisionCandle = (c: Candle): boolean => {
    if (c.range <= 0) return false
    const b = bodyPct(c)
    if (b <= 0.15) return true
    return b <= 0.28 && upperPct(c) >= 0.22 && lowerPct(c) >= 0.22
  }
  const last3Indecision = last3.length >= 3 && last3.every((c) => isIndecisionCandle(c) && bodyPct(c) <= 0.28)
  const noBodyLast3 = last3.length >= 3 && last3.every((c) => bodyPct(c) <= 0.24)
  const touchingKeyLevel =
    zoneSignal !== null ||
    zoneTouched !== null ||
    nearSupportStruct ||
    nearResistanceStruct ||
    (last.low - recentLow) / range5 <= 0.1 ||
    (recentHigh - last.high) / range5 <= 0.1
  const stagnation = last3Indecision && noBodyLast3 && !touchingKeyLevel
  if (stagnation) {
    reasons.push('Estagnação extrema: 3+ candles de indecisão (Doji/Spinning Top) sem corpo relevante e sem toque em zona relevante — aguardar rompimento.')
    basis.push('Estagnação extrema (3+ Doji/Spinning Top sem corpo)')
  }

  // === 7) Decisão direcional ===
  const diff = Math.abs(bull - bear)
  const total = bull + bear
  const dominance = total > 0 ? diff / total : 0
  const side: Direction = bull > bear ? 'CALL' : bear > bull ? 'PUT' : 'WAIT'
  const isolatedDoji = lastBody <= 0.15 && Math.abs(lastUp - lastLow) < 0.35 && !zoneSignal &&
    !locationCall && !locationPut &&
    patternScoreByDir.CALL < 1.25 && patternScoreByDir.PUT < 1.25 &&
    !strongTrendUpLocal && !strongTrendDownLocal && !isAltaForte && !isBaixaForte && !isRevFundo && !isRevTopo && !isPullAlta && !isPullBaixa
  // Chop forte (alternância alta + baixa eficiência) sem padrão/gatilho dominante => aguardar.
  const strongChop = alternations >= 4 && efficiency < 0.2
  const chopBlocked = strongChop && !zoneSignal &&
    patternScoreByDir.CALL < 1.25 && patternScoreByDir.PUT < 1.25
  // Estrutura mista/volátil (ex.: HH + LL simultâneos) sem gatilho confirmado => aguardar definição.
  const mixedStructure = context.structureConflict === true ||
    (isLateralStruct && /estrutura mista|topos ascendentes.*fundos descendentes|topos descendentes.*fundos ascendentes/i.test(String(context.structureExplanation ?? '')))
  const confirmedSideTrigger = side !== 'WAIT' && strongReversalFor(side)
  // Inside Bar / Harami sem rompimento do candle mãe: compressão/indecisão => aguardar.
  const lastInsideBar = !!prev && last.high <= prev.high && last.low >= prev.low
  const insideBarWait = lastInsideBar && !zoneSignal && !confirmedSideTrigger
  const volatileMixedWait = mixedStructure && !confirmedSideTrigger
  const contextWait = insideBarWait || volatileMixedWait
  let bias: Direction = stagnation || isolatedDoji || chopBlocked || contextWait || diff < 0.3 ? 'WAIT' : side
  let direction: Direction = 'WAIT'
  if (!stagnation && !isolatedDoji && !chopBlocked && !contextWait && diff >= 0.85 && side !== 'WAIT') direction = side
  if (isolatedDoji) reasons.push('Doji isolado sem contexto de zona/tendência: abertura e fechamento equivalentes, sem gatilho direcional.')
  if (chopBlocked) reasons.push('Chop forte (alternância alta + eficiência direcional baixa) sem padrão/gatilho de zona dominante — aguardar rompimento com corpo.')
  if (insideBarWait) reasons.push('Inside Bar / Harami sem confirmação de rompimento (candle atual dentro do range anterior) — aguardar rompimento do candle mãe.')
  if (volatileMixedWait) reasons.push('Estrutura mista/volátil (topos e fundos em expansão contraditória) sem gatilho confirmado — aguardar definição direcional.')

  const qualityLow = qualityScore !== null ? qualityScore < 40 : false
  if (qualityLow) {
    reasons.push(`Qualidade visual baixa (${qualityScore}%) reduz confiabilidade do gatilho.`)
    basis.push('Qualidade visual baixa')
    direction = 'WAIT'
  }

  // Confiança dinâmica (heurística; 70-88 para setups claros)
  const winningDir = direction !== 'WAIT' ? direction : bias
  const winningPatternScore = winningDir === 'CALL' ? patternScoreByDir.CALL : winningDir === 'PUT' ? patternScoreByDir.PUT : 0
  const strongPattern = winningDir !== 'WAIT' && winningPatternScore >= 1.2
  const zoneAligned = !!zoneSignal && zoneSignal.direction === winningDir
  const structureAligned =
    (winningDir === 'CALL' && (isAltaForte || isPullAlta || isRevFundo || (context.structureDirection === 'CALL' && !isLateralStruct))) ||
    (winningDir === 'PUT' && (isBaixaForte || isPullBaixa || isRevTopo || (context.structureDirection === 'PUT' && !isLateralStruct))) ||
    (winningDir === 'CALL' && (trendUpLocal || (!trendDownLocal && nearSupport))) ||
    (winningDir === 'PUT' && (trendDownLocal || (!trendUpLocal && nearResistance)))

  let confidence = Math.round(
    40 +
      diff * 8.2 +
      dominance * 23 +
      Math.min(candles.length, 80) * 0.08 +
      (strongPattern ? 6 : 0) +
      (zoneAligned ? 7 : 0) +
      (structureAligned ? 4 : 0) +
      (winningDir !== 'WAIT' && guideHits.some((g) => g.direction === winningDir && g.score >= 1.3) && strongPattern ? 2 : 0),
  )
  if (alternations >= 4) confidence -= 7
  else if (alternations >= 3) confidence -= 3
  if (efficiency < 0.2) confidence -= 7
  else if (efficiency < 0.35) confidence -= 3
  if (contradiction > 0.75) confidence -= 5
  if (formingProvisional) confidence -= 4
  if (qualityLow) confidence -= 8
  confidence = clamp(confidence, 15, 88)
  if (stagnation || chopBlocked || insideBarWait) confidence = Math.min(confidence, 50)
  if (volatileMixedWait) confidence = Math.min(confidence, 45)
  if (direction === 'WAIT') confidence = Math.min(confidence, 55)

  const triggerConfirmed = direction !== 'WAIT' && !qualityLow && !stagnation && confidence >= 55 && diff >= 0.85
  if (!triggerConfirmed && direction !== 'WAIT') {
    reasons.push(`Viés ${direction} detectado, mas sem gatilho confirmado (filtro de qualidade) — aguardar.`)
    direction = 'WAIT'
  }

  // === 8) Probabilidades / cenários (heurísticos, não calibrados) ===
  let bullProb = 50 + (bull - bear) * 6.2
  bullProb = clamp(bullProb, 10, 90)
  const indecision = stagnation ? 26 : lastBody < 0.2 ? 12 : lastBody < 0.35 ? 7 : 4
  const neutralProbRaw = clamp(indecision + (direction === 'WAIT' ? 10 : 0) + (alternations >= 4 ? 5 : 0), 4, 46)
  const rem = 100 - neutralProbRaw
  bullProb = clamp((bullProb / 100) * rem, 4, 96)
  let bearProb = clamp(rem - bullProb, 4, 96)
  const sumP = bullProb + bearProb + neutralProbRaw
  const nBull = (bullProb / sumP) * 100
  const nBear = (bearProb / sumP) * 100
  const nNeutral = (neutralProbRaw / sumP) * 100

  const baseDir: Direction = direction !== 'WAIT' ? direction : (bias !== 'WAIT' ? bias : 'WAIT')
  const projectedColor: 'green' | 'red' | 'doji' = direction === 'CALL' ? 'green' : direction === 'PUT' ? 'red' : 'doji'
  const magnitude = momentumLabel(confidence)

  const uncertainty = clamp(
    5 + (alternations >= 4 ? 6 : alternations >= 3 ? 3 : 0) + (contradiction > 0.75 ? 4 : 0) + (formingProvisional ? 6 : 0) + (qualityLow ? 5 : 0) + (efficiency < 0.35 ? 4 : 0) + (stagnation ? 6 : 0),
    4, 18,
  )
  const confidenceRange = { min: clamp(confidence - uncertainty, 5, 95), max: clamp(confidence + uncertainty, 5, 99) }

  // === 9) Projeção visual do próximo candle (OHLC) ===
  const lastClose = last.close
  const directionSign = baseDir === 'CALL' ? 1 : baseDir === 'PUT' ? -1 : 0
  const move = projRangeOf(last5) * (0.35 + dominance * 0.45) * directionSign
  const projectedClose = clamp(lastClose + move, 0, 1)
  const projectedOpen = lastClose
  const projRange = projRangeOf(last5)
  const wickExtraUp = projRange * (baseDir === 'PUT' ? 0.28 : 0.18)
  const wickExtraDn = projRange * (baseDir === 'CALL' ? 0.28 : 0.18)
  const projectedHigh = clamp(Math.max(projectedOpen, projectedClose) + wickExtraUp, 0, 1)
  const projectedLow = clamp(Math.min(projectedOpen, projectedClose) - wickExtraDn, 0, 1)

  const candlesProjection = buildNextCandles({
    baseClose: projectedClose,
    baseRange: projRange,
    direction: baseDir,
    confidence,
    bullProb: nBull,
    bearProb: nBear,
    slope: microSlope5 ?? 0,
  })

  const horizons = buildHorizons({
    direction: baseDir,
    confidence,
    bullProb: nBull,
    bearProb: nBear,
    neutralProb: nNeutral,
    baseRange: projRange,
    dominance,
    contradiction,
    isChoppy: alternations >= 4,
    efficiency,
    macroConflict: false,
    reasons,
  })

  // === 10) Tendência provável + rótulo de gatilho + zona ===
  const deriveLocalTrend = (dir: Direction): string => {
    if (!dir || dir === 'WAIT') return 'LATERAL'
    if (trendUp) return dir === 'CALL' ? 'CONTINUAÇÃO DE ALTA' : 'PULLBACK EM TENDÊNCIA DE ALTA'
    if (trendDown) return dir === 'PUT' ? 'CONTINUAÇÃO DE BAIXA' : 'REVERSÃO DE ALTA'
    if (dir === 'CALL') return nearSupport || isRevFundo ? 'REVERSÃO DE ALTA' : 'CONTINUAÇÃO DE ALTA'
    return nearResistance || isRevTopo ? 'REVERSÃO DE BAIXA' : 'CONTINUAÇÃO DE BAIXA'
  }
  let trendProbable: string
  if (isAltaForte) trendProbable = 'CONTINUAÇÃO DE ALTA'
  else if (isBaixaForte) trendProbable = 'CONTINUAÇÃO DE BAIXA'
  else if (isRevTopo) trendProbable = 'REVERSÃO DE BAIXA'
  else if (isRevFundo) trendProbable = 'REVERSÃO DE ALTA'
  else if (isPullAlta) trendProbable = 'PULLBACK EM TENDÊNCIA DE ALTA'
  else if (isPullBaixa) trendProbable = 'PULLBACK EM TENDÊNCIA DE BAIXA'
  else if (isLateralStruct) trendProbable = deriveLocalTrend(direction !== 'WAIT' ? direction : bias)
  else trendProbable = deriveLocalTrend(direction !== 'WAIT' ? direction : bias)

  const zoneType: 'supply' | 'demand' | 'support' | 'resistance' | 'none' =
    zoneSignal ? (zoneSignal.direction === 'PUT' ? 'supply' : 'demand')
      : zoneTouched ? zoneTouched
        : nearSupportStruct || nearSupportLocal ? 'support'
          : nearResistanceStruct || nearResistanceLocal ? 'resistance'
            : 'none'
  const zoneLabel =
    zoneType === 'supply' ? (supplyZoneLabel ?? 'Zona de Supply')
      : zoneType === 'demand' ? (demandZoneLabel ?? 'Zona de Demanda')
        : zoneType === 'support' ? (supportCtx !== null ? `Suporte ${formatNum(supportCtx, 4)}` : 'Suporte local (mínima recente)')
          : zoneType === 'resistance' ? (resistanceCtx !== null ? `Resistência ${formatNum(resistanceCtx, 4)}` : 'Resistência local (máxima recente)')
            : 'Sem zona relevante'
  const zone = {
    type: zoneType,
    label: zoneLabel,
    touched: zoneTouched !== null || !!zoneSignal || touchingKeyLevel,
    signal: zoneSignal ? (zoneSignal.patternLabel ?? zoneSignal.label ?? 'Reversão confirmada na zona') : null,
  }

  const winningGuide = guideHits
    .filter((g) => g.direction === winningDir && g.direction !== 'WAIT')
    .sort((a, b) => b.score - a.score)[0]
  let triggerLabel: string
  if (direction === 'WAIT' && stagnation) triggerLabel = 'Estagnação: Dojis/Spinning Tops sem corpo (aguardar rompimento)'
  else if (direction === 'WAIT' && volatileMixedWait) triggerLabel = 'Estrutura mista/volátil sem gatilho confirmado (aguardar)'
  else if (direction === 'WAIT' && insideBarWait) triggerLabel = 'Inside Bar / Harami sem confirmação (aguardar rompimento)'
  else if (direction === 'WAIT') triggerLabel = bias !== 'WAIT' ? `Viés ${bias === 'CALL' ? 'de Alta' : 'de Baixa'} sem confirmação` : 'Sem gatilho confirmado'
  else if (zoneAligned && zoneSignal) triggerLabel = zoneSignal.patternLabel ?? zoneSignal.label ?? 'Reversão confirmada em zona S/D'
  else if (winningGuide) triggerLabel = winningGuide.triggerLabel || winningGuide.name
  else if (direction === 'CALL') triggerLabel = trendUp ? 'Continuação de Fluxo de Alta' : 'Fluxo Comprador (Price Action)'
  else triggerLabel = trendDown ? 'Continuação de Fluxo de Baixa' : 'Fluxo Vendedor (Price Action)'

  const trendExplanation = (() => {
    const ctxExpl = typeof context.structureExplanation === 'string' && context.structureExplanation.trim().length > 0
    const parts: string[] = []
    if (ctxExpl && !isLateralStruct) parts.push(context.structureExplanation!.trim())
    else {
      const topo = trendUp ? 'topos e fundos ascendentes' : trendDown ? 'topos e fundos descendentes' : 'topos/fundos laterais sem sequência dominante'
      parts.push(`Leitura Price Action: ${topo}; movimento recente ${trendUp ? 'comprador' : trendDown ? 'vendedor' : 'lateral'} nos últimos candles.`)
    }
    if (zoneSignal) parts.push(`Gatilho confirmado: ${zoneSignal.patternLabel ?? 'padrão de reversão'} (${zoneSignal.zoneLabel ?? zoneLabel}).`)
    else if (zoneTouched) parts.push(`Preço em ${zoneType === 'supply' ? 'Zona de Supply' : 'Zona de Demanda'} (${zoneLabel})${zone.signal ? '' : ' aguardando candle de confirmação'}.`)
    else if (zoneType === 'support') parts.push(`Preço testando suporte (${zoneLabel}).`)
    else if (zoneType === 'resistance') parts.push(`Preço testando resistência (${zoneLabel}).`)
    if (trendProbable.includes('PULLBACK')) parts.push('Correção curta dentro da tendência principal; retomada esperada se o suporte/resistência da estrutura segurar.')
    if (stagnation) parts.push('Mercado sem corpo direcional (3+ Dojis/Spinning Tops) — aguardar rompimento com corpo.')
    if (emaVisual) parts.push(emaBullAligned ? 'Indicadores: EMAs alinhadas em alta (EMA20 > EMA50 > EMA100).' : emaBearAligned ? 'Indicadores: EMAs alinhadas em baixa (EMA100 < EMA50 < EMA20).' : 'Indicadores: EMAs sem alinhamento claro.')
    if (chartFigures.length > 0) {
      const fig = chartFigures[0]
      parts.push(`Figura gráfica: ${fig.name} (${fig.direction}${fig.confirmed ? ', confirmada' : ', em formação'}).`)
    }
    return parts.join(' ')
  })()

  // === 11) Momento de entrada ===
  const entryTiming: 'IMEDIATA' | 'APÓS FECHAMENTO DO CANDLE' | 'NO PRÓXIMO CANDLE' | 'AGUARDAR' =
    direction === 'WAIT' ? 'AGUARDAR'
      : formingProvisional ? 'APÓS FECHAMENTO DO CANDLE'
        : secondsLeft !== null && secondsLeft <= 15 ? 'NO PRÓXIMO CANDLE'
          : lastClosed ? 'IMEDIATA'
            : 'APÓS FECHAMENTO DO CANDLE'

  const refClose = last.close
  const refHigh = last.high
  const refLow = last.low
  const observed: string[] = [
    `Candle ATUAL (${last.color === 'green' ? 'verde' : last.color === 'red' ? 'vermelho' : 'doji'}): corpo ${formatNum(lastBody * 100, 1)}%, pavio sup ${formatNum(lastUp * 100, 1)}%, pavio inf ${formatNum(lastLow * 100, 1)}%, fechamento relativo ${formatNum(closePos * 100, 0)}% do range.`,
    prev ? `Candle ANTERIOR (${prev.color === 'green' ? 'verde' : prev.color === 'red' ? 'vermelho' : 'doji'}): corpo ${formatNum(prevBody * 100, 1)}%. Relação atual x anterior: ${isBull(last) && isBear(prev) ? 'reversão compradora' : isBear(last) && isBull(prev) ? 'reversão vendedora' : isBull(last) && isBull(prev) ? 'continuação compradora' : isBear(last) && isBear(prev) ? 'continuação vendedora' : 'indefinida'}.` : 'Candle anterior indisponível.',
    `Contexto: ${trendUp ? 'tendência/pressão de alta' : trendDown ? 'tendência/pressão de baixa' : 'lateral'} | zona: ${zoneType === 'none' ? 'meio do range' : zoneLabel} | eficiência ${formatNum(efficiency * 100, 1)}% | alternâncias ${alternations}.`,
    `Padrões/estrutura: ${guideHits.slice(0, 4).map((g) => `${g.name} (${g.direction})`).join(', ') || 'nenhum padrão clássico forte'} | tendência provável: ${trendProbable}.`,
  ]
  const interpretation: string[] = [
    `Viés heurístico: ${bias}${triggerConfirmed ? ' (gatilho confirmado)' : ' (sem gatilho — aguardar confirmação)'}. Direção acionável: ${direction}.`,
    `Gatilho principal: ${triggerLabel}.`,
    stagnation ? 'Estagnação extrema detectada: 3+ Dojis/Spinning Tops sem corpo e sem toque em zona relevante.' : 'Sem estagnação extrema: há corpo/fluxo ou toque em zona relevante.',
    formingProvisional ? 'Candle atual em formação/leitura provisória: confirmação depende do fechamento.' : 'Candle atual considerado estável para leitura.',
    formingProvisional ? 'Candle em formação: viés projetado de forma provisória; priorizar entrada após fechamento.' : `Momento de entrada sugerido: ${entryTiming}.`,
  ]
  if (guideHits.length > 0) {
    interpretation.push(`Padrões detectados (candle atual/anterior): ${guideHits.slice(0, 4).map((p) => p.name).join(', ')}.`)
  }
  const hypothesis: string[] = [
    `Cenário 1 (continuação ${baseDir === 'CALL' ? 'de alta' : baseDir === 'PUT' ? 'de baixa' : 'neutra'}): próximo candle rompe a referência com corpo e fecha fora dela.`,
    'Cenário 2 (correção/pullback): o preço devolve parte do movimento e busca a zona de origem.',
    'Cenário 3 (reversão): falha no rompimento + pavio de rejeição + fechamento contra o candle atual.',
  ]
  const whatConfirms: string[] = []
  const whatInvalidates: string[] = []
  if (bias === 'CALL' || (direction === 'WAIT' && trendProbable.includes('ALTA'))) {
    whatConfirms.push(`Fechamento do próximo candle acima de ${formatNum(refHigh, 5)} com corpo verde e pavio superior pequeno.`)
    whatInvalidates.push(`Fechamento abaixo de ${formatNum(refLow, 5)} ou pavio superior forte rejeitando a máxima.`)
  } else if (bias === 'PUT' || (direction === 'WAIT' && trendProbable.includes('BAIXA'))) {
    whatConfirms.push(`Fechamento do próximo candle abaixo de ${formatNum(refLow, 5)} com corpo vermelho e pavio inferior pequeno.`)
    whatInvalidates.push(`Fechamento acima de ${formatNum(refHigh, 5)} ou pavio inferior forte rejeitando a mínima.`)
  } else {
    whatConfirms.push('Aguardar rompimento confirmado de um lado do range com corpo (sem pavio de rejeição).')
    whatInvalidates.push('Entrar sem rompimento confirmado em contexto neutro/lateral.')
  }
  whatInvalidates.push('Se o candle atual ainda estiver formando, a leitura é provisória: confirmar no fechamento.')

  const bullScenario: NextCandleScenario = {
    probability: Number(nBull.toFixed(1)),
    heuristicScore: Number(nBull.toFixed(1)),
    target: clamp(refClose + projRange * (0.4 + dominance * 0.4), 0, 1),
    description: bias === 'CALL'
      ? 'Continuidade compradora: próximo candle expande acima da máxima de referência com corpo verde.'
      : 'Correção/reversão compradora: rejeição da mínima e recuperação acima da referência.',
    confirmation: `Fechamento acima de ${formatNum(refHigh, 5)} com corpo comprador.`,
    invalidation: `Perda de ${formatNum(refLow, 5)} ou pavio superior forte com fechamento fraco.`,
  }
  const bearScenario: NextCandleScenario = {
    probability: Number(nBear.toFixed(1)),
    heuristicScore: Number(nBear.toFixed(1)),
    target: clamp(refClose - projRange * (0.4 + dominance * 0.4), 0, 1),
    description: bias === 'PUT'
      ? 'Continuidade vendedora: próximo candle expande abaixo da mínima de referência com corpo vermelho.'
      : 'Correção/reversão vendedora: rejeição da máxima e perda da referência.',
    confirmation: `Fechamento abaixo de ${formatNum(refLow, 5)} com corpo vendedor.`,
    invalidation: `Recuperação acima de ${formatNum(refHigh, 5)} ou pavio inferior forte.`,
  }
  const neutralScenario = {
    probability: Number(nNeutral.toFixed(1)),
    heuristicScore: Number(nNeutral.toFixed(1)),
    description: 'Consolidação/indecisão: candle pequeno, pavios nos dois lados ou permanência no range.',
    confirmation: 'Candle fechar dentro do range anterior com corpo reduzido.',
    invalidation: 'Rompimento com corpo forte e fechamento fora do range.',
  }

  const playbookGuide = guideHits.slice(0, 8).map((p) => ({
    name: p.name,
    direction: p.direction,
    confirmation: p.confirmation,
    invalidation: p.invalidation,
    why: p.why,
  }))

  const projection: NextCandleProjection = {
    direction,
    bias,
    biasConfidence: clamp(Math.round(38 + diff * 9 + dominance * 26), 15, 92),
    confidenceRange,
    triggerConfirmed,
    outputLabel: 'SCORE_HEURISTICO',
    confidence,
    projectedClose,
    projectedHigh,
    projectedLow,
    projectedColor,
    magnitude,
    reasoning: reasons.slice(0, 16),
    scenarios: { bull: bullScenario, bear: bearScenario, neutral: neutralScenario },
    candles: candlesProjection,
    horizons,
    basis: (basis.length ? basis : ['Candle atual/anterior + Price Action + estrutura + zonas S/D']).concat(['Saída heurística (não calibrada como probabilidade real)']),
    observed,
    interpretation,
    hypothesis,
    whatConfirms,
    whatInvalidates,
    triggerLabel,
    trendProbable,
    trendExplanation,
    zone,
    stagnation,
    entryTiming,
    projectedOHLC: { open: projectedOpen, high: projectedHigh, low: projectedLow, close: projectedClose },
    patternMatches: guideHits.map((g) => ({ name: g.name, direction: g.direction, score: Number(g.score.toFixed(2)), triggerLabel: g.triggerLabel, source: g.source, why: g.why })),
    chartFigures: chartFigures.map((f) => ({ name: f.name, direction: f.direction, status: f.status, confirmed: f.confirmed, description: f.description })),
    locationConfluence,
    indicatorConfluence,
  }

  evidences.push({ label: 'Viés heurístico', value: bias })
  evidences.push({ label: 'Direção acionável (gatilho)', value: direction })
  evidences.push({ label: 'Gatilho / padrão principal', value: triggerLabel })
  evidences.push({ label: 'Tendência provável', value: trendProbable })
  evidences.push({ label: 'Zona acionada', value: `${zone.label}${zone.touched ? ' (tocada)' : ''}${zone.signal ? ` — ${zone.signal}` : ''}` })
  evidences.push({ label: 'Score heurístico da projeção', value: `${confidence}% (faixa ${confidenceRange.min}-${confidenceRange.max}%)` })
  evidences.push({ label: 'Força', value: magnitude })
  evidences.push({ label: 'Momento de entrada', value: entryTiming })
  evidences.push({ label: 'Score Alta/Baixa/Neutra', value: `${nBull.toFixed(1)}% / ${nBear.toFixed(1)}% / ${nNeutral.toFixed(1)}%` })
  evidences.push({ label: 'Confirma cenário principal', value: whatConfirms[0] || 'N/D' })
  evidences.push({ label: 'Invalida cenário principal', value: whatInvalidates[0] || 'N/D' })

  const result: SpecialistResult = {
    id: 'nextCandle',
    name: 'IA 15 — Próximo Candle (Projeção)',
    role: 'Projeta o próximo candle com Price Action (padrões + estrutura + zonas S/D), sem depender de indicadores externos (score heurístico)',
    status: 'ok',
    direction,
    technicalConfidence: confidence,
    dataQuality: clamp(Math.round((Math.min(candles.length, 80) / 80) * 100), 25, 100),
    evidences,
    missing,
    justification: [
      `Próximo candle (heurístico, Price Action): viés ${bias}, direção acionável ${direction} (${confidence}%, faixa ${confidenceRange.min}-${confidenceRange.max}%, força ${magnitude.toLowerCase()}).`,
      `Gatilho: ${triggerLabel}. Tendência provável: ${trendProbable}.`,
      `Base principal: candle atual (${last.color}) + candle anterior (${prev?.color ?? 'N/D'}) + padrões/estrutura/zonas.`,
      ...reasons.slice(0, 4),
    ].join(' '),
    meta: {
      bullScore: bull,
      bearScore: bear,
      diff,
      dominance,
      projection,
      nextCandleDirection: direction,
      nextCandleBias: bias,
      nextCandleConfidence: confidence,
      confidenceRange,
      triggerConfirmed,
      triggerLabel,
      trendProbable,
      trendExplanation,
      zone,
      stagnation,
      entryTiming,
      outputLabel: 'SCORE_HEURISTICO',
      adx14: adx14v,
      efficiency,
      alternations,
      lastCandleForming,
      secondsLeft,
      playbook: playbookGuide,
      patternMatches: guideHits.map((g) => ({ name: g.name, direction: g.direction, score: Number(g.score.toFixed(2)), triggerLabel: g.triggerLabel, source: g.source, why: g.why })),
      chartFigures: chartFigures.map((f) => ({ name: f.name, direction: f.direction, status: f.status, confirmed: f.confirmed, description: f.description })),
      locationConfluence,
      indicatorConfluence,
      projectedOHLC: { open: projectedOpen, high: projectedHigh, low: projectedLow, close: projectedClose },
    },
  }

  return { result, projection }

  function projRangeOf(cs: Candle[]): number {
    const atr14arr = atr(highs, lows, closes, 14)
    const atrLast = lastValue(atr14arr)
    const avgR = avg(cs.map((c) => c.range))
    return atrLast ?? avgR ?? last.range
  }
}

function buildNextCandles(params: {
  baseClose: number
  baseRange: number
  direction: Direction
  confidence: number
  bullProb: number
  bearProb: number
  slope: number
}): NextCandleProjection['candles'] {
  const out: NextCandleProjection['candles'] = []
  const { baseClose, baseRange, direction, confidence, bullProb, bearProb, slope } = params

  for (let i = 1; i <= 3; i++) {
    const decay = i === 1 ? 1 : i === 2 ? 0.78 : 0.62
    const localConf = clamp(Math.round(confidence * decay - (i - 1) * 4), 20, 95)
    let dir: Direction = direction
    if (i > 1) {
      const gap = Math.abs(bullProb - bearProb)
      if (gap < 8) dir = 'WAIT'
      else if (direction === 'WAIT') dir = bullProb > bearProb ? 'CALL' : 'PUT'
      else dir = direction
      if (i === 3 && Math.abs(slope) < baseRange * 0.01 && localConf < 55) dir = 'WAIT'
    }
    const color: 'green' | 'red' | 'doji' = dir === 'CALL' ? 'green' : dir === 'PUT' ? 'red' : 'doji'
    const estRange = baseRange * (i === 1 ? 1 : i === 2 ? 0.92 : 0.85)
    const note = i === 1
      ? (dir === 'WAIT' ? 'Próximo candle tende a indecisão/pequena oscilação.' : `Próximo candle tende a ${dir === 'CALL' ? 'alta' : 'baixa'} com base no candle atual/anterior.`)
      : i === 2
        ? (dir === 'WAIT' ? 'Segundo candle pode consolidar antes de definir direção.' : `Segundo candle pode manter ${dir === 'CALL' ? 'pressão compradora' : 'pressão vendedora'} se o primeiro confirmar.`)
        : (dir === 'WAIT' ? 'Terceiro candle com maior incerteza; use confirmação.' : `Terceiro candle projeta continuação ${dir === 'CALL' ? 'altista' : 'baixista'}, porém com incerteza maior.`)
    out.push({ index: i, direction: dir, color, confidence: localConf, estimatedRange: Number(estRange.toFixed(6)), note })
  }
  return out
}

function buildHorizons(params: {
  direction: Direction
  confidence: number
  bullProb: number
  bearProb: number
  neutralProb: number
  baseRange: number
  dominance: number
  contradiction: number
  isChoppy: boolean
  efficiency: number
  macroConflict: boolean
  reasons: string[]
}): NonNullable<NextCandleProjection['horizons']> {
  const { direction, confidence, bullProb, bearProb, neutralProb, baseRange, dominance, contradiction, isChoppy, efficiency, macroConflict, reasons } = params
  const horizons = [1, 2, 3, 5]
  return horizons.map((h) => {
    const decay = h === 1 ? 1 : h === 2 ? 0.84 : h === 3 ? 0.7 : 0.52
    const uncertaintyBoost = h === 1 ? 0 : h === 2 ? 4 : h === 3 ? 8 : 14
    let pBull = 33.34 + (bullProb - 33.34) * decay
    let pBear = 33.34 + (bearProb - 33.34) * decay
    let pNeutral = 100 - pBull - pBear
    pNeutral = clamp(pNeutral + uncertaintyBoost + (isChoppy ? 4 : 0) + (contradiction > 0.72 ? 3 : 0) + (efficiency < 0.2 ? 4 : 0), 5, 60)
    const rem = 100 - pNeutral
    const bullShare = (pBull + pBear) > 0 ? pBull / (pBull + pBear) : 0.5
    pBull = clamp(rem * bullShare, 5, 90)
    pBear = clamp(rem - pBull, 5, 90)
    const sum = pBull + pBear + pNeutral
    pBull = (pBull / sum) * 100
    pBear = (pBear / sum) * 100
    pNeutral = (pNeutral / sum) * 100

    let dir: Direction = direction
    const top = Math.max(pBull, pBear, pNeutral)
    const gap = Math.abs(pBull - pBear)
    if (pNeutral === top || gap < (h <= 2 ? 6 : 10)) dir = 'WAIT'
    else dir = pBull > pBear ? 'CALL' : 'PUT'

    const conf = clamp(Math.round(confidence * decay - (isChoppy ? 8 : 0) - (macroConflict ? 4 : 0) - (contradiction > 0.72 ? 4 : 0)), 15, 95)
    const magnitude = conf >= 68 ? 'FORTE' : conf >= 48 ? 'MODERADA' : 'FRACA'
    const rangeEstimate = Number((baseRange * (h === 1 ? 1 : h === 2 ? 1.25 : h === 3 ? 1.55 : 2.1)).toFixed(6))

    const rationale: string[] = []
    if (dir === 'CALL') rationale.push('Score heurístico de alta supera baixa no horizonte, com base no candle atual/anterior + contexto.')
    else if (dir === 'PUT') rationale.push('Score heurístico de baixa supera alta no horizonte, com base no candle atual/anterior + contexto.')
    else rationale.push('Sem vantagem heurística clara no horizonte (scores próximos ou neutralidade elevada).')
    if (h >= 3) rationale.push('Incerteza aumenta com o horizonte; usar confirmação de candles fechados.')
    if (dominance > 0.35 && dir !== 'WAIT') rationale.push('Dominância direcional presente no curto prazo.')
    if (reasons.length > 0) rationale.push(reasons[Math.min(2, reasons.length - 1)])

    const risks: string[] = []
    if (isChoppy) risks.push('Mercado lateral/choppy pode invalidar a projeção.')
    if (contradiction > 0.72) risks.push('Sinais contraditórios entre indicadores.')
    if (macroConflict) risks.push('Conflito entre micro e macro tendência.')
    if (efficiency < 0.2) risks.push('Baixa eficiência direcional (ruído alto).')
    if (h >= 3) risks.push('Horizonte maior reduz confiabilidade da estimativa.')
    if (risks.length === 0) risks.push('Mesmo com confluência, ruído/eventos podem alterar o próximo candle.')

    return {
      horizon: h,
      direction: dir,
      confidence: conf,
      probabilityUp: Number(pBull.toFixed(1)),
      probabilityDown: Number(pBear.toFixed(1)),
      probabilityNeutral: Number(pNeutral.toFixed(1)),
      heuristicScoreUp: Number(pBull.toFixed(1)),
      heuristicScoreDown: Number(pBear.toFixed(1)),
      heuristicScoreNeutral: Number(pNeutral.toFixed(1)),
      expectedMagnitude: magnitude as 'FORTE' | 'MODERADA' | 'FRACA',
      rangeEstimate,
      rationale: rationale.slice(0, 4),
      risks: risks.slice(0, 4),
    }
  })
}
