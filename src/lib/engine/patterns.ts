import type { Candle, Direction } from './types'
import { clamp, formatNum } from './utils'

/**
 * Biblioteca completa de padrões de candle (Price Action) — NEXUS TRADER.
 * Cobre padrões de reversão de alta/baixa, continuação e indecisão.
 * Todos os padrões retornam:
 *  - name (nome canônico conforme biblioteca solicitada)
 *  - direction (CALL / PUT / WAIT)
 *  - score (peso heurístico para o playbook do próximo candle)
 *  - label (rótulo amigável para o card "Próximo Candle", ex.: "Bearish Engulfing em Zona de Supply")
 */

export type PatternCategory = 'reversal' | 'continuation' | 'indecision'

export interface CandlePatternMatch {
  name: string
  direction: Direction
  score: number
  category: PatternCategory
  confirmed: boolean
  quality: 'A' | 'B' | 'C'
  confidence: number
  detail: string
  confirmation: string
  invalidation: string
  why: string
  triggerLabel: string
}

export interface PatternDetectionContext {
  nearSupport?: boolean
  nearResistance?: boolean
  inSupplyZone?: boolean
  inDemandZone?: boolean
  trendUp?: boolean
  trendDown?: boolean
  supplyZoneLabel?: string | null
  demandZoneLabel?: string | null
}

const bodyPct = (c: Candle) => (c.range > 0 ? c.body / c.range : 0)
const upperPct = (c: Candle) => (c.range > 0 ? c.upperWick / c.range : 0)
const lowerPct = (c: Candle) => (c.range > 0 ? c.lowerWick / c.range : 0)
const isGreen = (c: Candle) => c.color === 'green' || (c.color !== 'red' && c.close > c.open)
const isRed = (c: Candle) => c.color === 'red' || (c.color !== 'green' && c.close < c.open)
const isDoji = (c: Candle) => bodyPct(c) <= 0.1
const isSmall = (c: Candle) => bodyPct(c) <= 0.32
const mid = (c: Candle) => (c.open + c.close) / 2
const tolOf = (a: Candle, b: Candle) => Math.max(a.range, b.range, 0.0001) * 0.12

function zoneSuffix(ctx: PatternDetectionContext, side: 'CALL' | 'PUT'): string {
  if (side === 'PUT') {
    if (ctx.inSupplyZone) return ' em Zona de Supply'
    if (ctx.nearResistance) return ' em Resistência'
    if (ctx.trendUp) return ' no Topo (Reversão)'
    return ''
  }
  if (ctx.inDemandZone) return ' em Zona de Demand'
  if (ctx.nearSupport) return ' em Suporte'
  if (ctx.trendDown) return ' no Fundo (Reversão)'
  return ''
}

export function detectAllPatterns(candles: Candle[], ctx: PatternDetectionContext = {}): CandlePatternMatch[] {
  const hits: CandlePatternMatch[] = []
  if (candles.length < 2) return hits
  const n = candles.length
  const last = candles[n - 1]
  const prev = candles[n - 2]
  const prev2 = n >= 3 ? candles[n - 3] : undefined
  const prev3 = n >= 4 ? candles[n - 4] : undefined
  const prev4 = n >= 5 ? candles[n - 5] : undefined
  const trendUp = !!ctx.trendUp
  const trendDown = !!ctx.trendDown
  const nearSup = !!(ctx.nearSupport || ctx.inDemandZone)
  const nearRes = !!(ctx.nearResistance || ctx.inSupplyZone)
  const bLast = bodyPct(last)
  const uLast = upperPct(last)
  const lLast = lowerPct(last)
  const bPrev = bodyPct(prev)
  const uPrev = upperPct(prev)
  const lPrev = lowerPct(prev)
  const rng = (c: Candle) => Math.max(c.range, 0.0001)

  const add = (
    name: string,
    direction: Direction,
    score: number,
    category: PatternCategory,
    confirmed: boolean,
    quality: 'A' | 'B' | 'C',
    confidence: number,
    detail: string,
    confirmation: string,
    invalidation: string,
    why: string,
    triggerLabel?: string,
  ) => {
    const baseLabel = triggerLabel ?? name
    const withZone = direction === 'WAIT' ? baseLabel : `${baseLabel}${zoneSuffix(ctx, direction)}`
    hits.push({
      name,
      direction,
      score,
      category,
      confirmed,
      quality,
      confidence: clamp(Math.round(confidence), 20, 95),
      detail,
      confirmation,
      invalidation,
      why,
      triggerLabel: withZone,
    })
  }

  // =========================================================================
  // INDECISÃO
  // =========================================================================
  if (isDoji(last)) {
    add(
      'Doji', 'WAIT', 0.55, 'indecision', false, 'C',
      bLast < 0.03 ? 52 : 56,
      `Corpo ${formatNum(bLast * 100, 1)}% do range (abertura e fechamento praticamente iguais).`,
      'Aguardar rompimento confirmado da máxima/mínima do Doji com corpo.',
      'Operar dentro do range do Doji sem confirmação.',
      'Equilíbrio entre compradores e vendedores; próximo candle define direção.',
      'Doji (Indecisão)',
    )
  }
  if (!isDoji(last) && bLast <= 0.26 && uLast >= 0.28 && lLast >= 0.28) {
    add(
      'Spinning Top', 'WAIT', 0.45, 'indecision', false, 'C',
      52,
      `Corpo pequeno (${formatNum(bLast * 100, 1)}%) com pavios relevante em ambos os lados.`,
      'Aguardar candle de confirmação com corpo dominante.',
      'Operar sem rompimento do range do Spinning Top.',
      'Indecisão/compressão de volatilidade.',
      'Spinning Top (Indecisão)',
    )
  }

  // =========================================================================
  // PADRÕES DE BAIXA (PUT)
  // =========================================================================

  // Shooting Star / Long Upper Shadow / Gravestone Doji
  if (uLast >= 0.45 && bLast <= 0.35 && lLast <= 0.25 && (trendUp || nearRes || last.color === 'red')) {
    const strength = 1.35 + (nearRes ? 0.45 : 0) + (trendUp ? 0.15 : 0)
    add(
      'Shooting Star', 'PUT', strength, 'reversal', true,
      nearRes ? 'A' : 'B',
      (nearRes ? 82 : 70) + (trendUp ? 4 : 0),
      `Pavio superior longo (${formatNum(uLast * 100, 1)}% do range), corpo pequeno (${formatNum(bLast * 100, 1)}%) e fechamento frágil.`,
      `Próximo candle fechar abaixo da mínima (${formatNum(last.low, 5)}) com corpo vermelho.`,
      `Rompimento acima da máxima (${formatNum(last.high, 5)}) invalida a rejeição.`,
      'Vendedores rejeitaram preços elevados; pavio superior longo sinaliza pressão vendedora.',
      'Shooting Star',
    )
  } else if (uLast >= 0.5 && bLast <= 0.4 && lLast <= 0.2 && bLast > 0.1) {
    add(
      'Long Upper Shadow', 'PUT', 0.75 + (nearRes ? 0.25 : 0), 'reversal', false, 'C',
      nearRes ? 64 : 56,
      `Sombra superior muito longa (${formatNum(uLast * 100, 1)}%) com corpo reduzido.`,
      'Confirmação com fechamento abaixo da mínima do candle.',
      'Fechamento acima da máxima do pavio.',
      'Rejeição de preços altos (sinal fraco isolado; exige confirmação).',
      'Long Upper Shadow',
    )
  }
  if (isDoji(last) && uLast >= 0.55 && lLast <= 0.12 && last.upperWick > last.body * 3) {
    add(
      'Gravestone Doji', 'PUT', 1.15 + (nearRes ? 0.4 : trendUp ? 0.2 : 0), 'reversal', true,
      nearRes ? 'A' : 'B', nearRes ? 80 : 68,
      `Doji com pavio superior dominante (${formatNum(uLast * 100, 1)}%) e sem pavio inferior relevante.`,
      'Próximo candle fechar abaixo da mínima do Gravestone.',
      'Fechamento acima da máxima do Gravestone.',
      'Tentativa de alta totalmente rejeitada; vendedores assumiram o controle.',
      'Gravestone Doji',
    )
  }
  // Pin Bar de Baixa: pavio superior ≥ 2x o corpo, corpo pequeno na parte inferior (rejeição de preços altos).
  if (!isDoji(last) && uLast >= 0.5 && last.upperWick >= last.body * 2 && bLast > 0.08 && bLast <= 0.34 && lLast <= 0.2 && (nearRes || trendUp || trendDown)) {
    add(
      'Pin Bar de Baixa', 'PUT', 1.25 + (nearRes ? 0.45 : 0) + (trendUp ? 0.1 : 0), 'reversal', true,
      nearRes ? 'A' : 'B', nearRes ? 83 : 71,
      `Pavio superior ≥ 2x o corpo (${formatNum(uLast * 100, 1)}% do range vs corpo ${formatNum(bLast * 100, 1)}%) rejeitando preços altos.`,
      `Próximo candle fechar abaixo da mínima da Pin Bar (${formatNum(last.low, 5)}) com corpo vermelho.`,
      `Rompimento acima da máxima da Pin Bar (${formatNum(last.high, 5)}) invalida a rejeição.`,
      'Pin Bar de Baixa: vendedores rejeitaram a alta com pavio dominante; pressão vendedora para o próximo candle.',
      'Pin Bar de Baixa',
    )
  }

  // Hanging Man
  if (lLast >= 0.45 && bLast <= 0.35 && uLast <= 0.25 && trendUp && !nearSup) {
    add(
      'Hanging Man', 'PUT', 1.0 + (nearRes ? 0.25 : 0), 'reversal', false, 'B', 66,
      `Pavio inferior longo (${formatNum(lLast * 100, 1)}%) após sequência de alta, com corpo pequeno no topo.`,
      'Próximo candle fechar abaixo da mínima do Hanging Man.',
      'Fechamento acima da máxima do candle.',
      'Apesar da defesa inferior, a formação no topo da alta sugere perda de força compradora.',
      'Hanging Man',
    )
  }

  // Bearish Engulfing
  if (isGreen(prev) && isRed(last) && last.open >= prev.close && last.close <= prev.open && last.body > prev.body * 1.05 && bPrev >= 0.25 && bLast >= 0.35) {
    add(
      'Bearish Engulfing', 'PUT', 1.7 + (nearRes ? 0.4 : trendUp ? 0.2 : 0), 'reversal', true,
      nearRes ? 'A' : 'B', nearRes ? 85 : 77,
      `Candle vermelho engolfou o corpo verde anterior (${formatNum(bLast * 100, 1)}% vs ${formatNum(bPrev * 100, 1)}%).`,
      `Próximo candle fechar abaixo de ${formatNum(last.low, 5)} confirmando a perda de controle.`,
      `Fechamento acima de ${formatNum(last.high, 5)} anula o engolfo de baixa.`,
      'Vendedores dominaram todo o corpo do candle anterior; reversão/continuação vendedora.',
      'Bearish Engulfing',
    )
  }

  // Dark Cloud Cover
  if (isGreen(prev) && isRed(last) && bPrev >= 0.4 && last.open >= prev.high - rng(prev) * 0.05 && last.close < mid(prev) && last.close > prev.open + (prev.close - prev.open) * 0.05 && bLast >= 0.35) {
    add(
      'Dark Cloud Cover', 'PUT', 1.45 + (nearRes ? 0.35 : 0), 'reversal', true, 'A', nearRes ? 82 : 75,
      `Candle vermelho abriu acima do fechamento anterior e fechou abaixo da metade do candle verde (${formatNum(last.close, 5)} < ${formatNum(mid(prev), 5)}).`,
      'Próximo candle fechar abaixo da mínima do candle vermelho.',
      'Fechamento acima da máxima do candle vermelho.',
      'A alta foi rapidamente absorvida por vendedores (nuvem escura).',
      'Dark Cloud Cover',
    )
  }

  // Tweezer Top / Tweezer Bottom (ambos os pavios precisam rejeitar o mesmo nível; nunca disparar os dois no mesmo par)
  const sameHighs = Math.abs(last.high - prev.high) <= tolOf(last, prev)
  const sameLows = Math.abs(last.low - prev.low) <= tolOf(last, prev)
  const bothSidesTweezer = sameHighs && sameLows
  if (!bothSidesTweezer && sameHighs && uLast >= 0.35 && uPrev >= 0.35 && bLast <= 0.5 && bPrev <= 0.5 && (trendUp || nearRes)) {
    add(
      'Tweezer Tops', 'PUT', 0.9 + (nearRes ? 0.3 : 0), 'reversal', false, 'B', nearRes ? 72 : 62,
      `Duas máximas equivalentes (${formatNum(last.high, 5)} / ${formatNum(prev.high, 5)}) com rejeição superior.`,
      'Fechamento abaixo da mínima dos dois candles.',
      'Rompimento acima da máxima dupla.',
      'Topo duplo de pavio indica defesa vendedora na mesma região.',
      'Tweezer Tops',
    )
  }

  // Harami de baixa / Harami Cross
  const prevBodyTop = Math.max(prev.open, prev.close)
  const prevBodyBot = Math.min(prev.open, prev.close)
  const lastBodyTop = Math.max(last.open, last.close)
  const lastBodyBot = Math.min(last.open, last.close)
  if (isGreen(prev) && bPrev >= 0.35 && lastBodyTop <= prevBodyTop + rng(prev) * 0.03 && lastBodyBot >= prevBodyBot - rng(prev) * 0.03 && last.body < prev.body * 0.8) {
    if (isDoji(last) && last.body <= prev.body * 0.2) {
      add(
        'Bearish Harami Cross', 'PUT', 1.05 + (nearRes ? 0.25 : 0), 'reversal', false, 'B', nearRes ? 74 : 64,
        'Doji contido dentro do corpo verde anterior (Harami Cross de baixa).',
        'Fechamento abaixo da mínima do candle mãe.',
        'Fechamento acima da máxima do candle mãe.',
        'Ímpeto comprador interrompido por completo; indecisão no topo.',
        'Bearish Harami Cross',
      )
    } else if (isRed(last)) {
      add(
        'Bearish Harami', 'PUT', 0.9 + (nearRes ? 0.25 : trendUp ? 0.15 : 0), 'reversal', false, 'B', nearRes ? 72 : 62,
        'Corpo vermelho menor contido no corpo verde anterior (desaceleração compradora).',
        'Fechamento abaixo da mínima do candle mãe.',
        'Fechamento acima da máxima do candle mãe.',
        'Compradores perderam força dentro do corpo anterior.',
        'Bearish Harami',
      )
    }
  }

  // Bearish Kicking
  if (isGreen(prev) && isRed(last) && bPrev >= 0.7 && uPrev <= 0.15 && lPrev <= 0.15 && bLast >= 0.7 && uLast <= 0.15 && lLast <= 0.15) {
    add(
      'Bearish Kicking', 'PUT', 1.2 + (nearRes ? 0.25 : 0), 'reversal', true, 'A', 76,
      'Marubozu verde seguido de marubozu vermelho (virada brusca de controle).',
      'Continuação abaixo da mínima do marubozu vermelho.',
      'Fechamento acima da máxima do marubozu vermelho.',
      'Mudança abrupta de controle para vendedores.',
      'Bearish Kicking',
    )
  }

  // Evening Star / Evening Doji Star / Evening Window Star
  if (prev2 && isGreen(prev2) && bodyPct(prev2) >= 0.45 && bPrev <= 0.35 && isRed(last) && last.close < mid(prev2) && bLast >= 0.35) {
    const dojiStar = bPrev <= 0.1
    const gap = prev.low > prev2.high - rng(prev2) * 0.05
    const name = dojiStar ? 'Evening Doji Star' : (gap ? 'Evening Window Star' : 'Evening Star')
    add(
      name, 'PUT', 1.55 + (nearRes ? 0.35 : 0) + (dojiStar ? 0.1 : 0), 'reversal', true, 'A',
      nearRes ? 85 : 78,
      `Padrão de 3 candles: candle verde forte, ${dojiStar ? 'Doji' : 'candle de indecisão'} no topo e candle vermelho fechando abaixo da metade do primeiro.`,
      'Continuação abaixo da mínima do terceiro candle.',
      `Retorno acima de ${formatNum(prev2.high, 5)} invalida o padrão.`,
      'Alta perde força no topo e vendedores confirmam a reversão.',
      dojiStar ? 'Evening Doji Star' : 'Evening Star',
    )
  }

  // Três Corvos Negros (corpos fortes e fechamentos próximos das mínimas)
  if (prev2 && isRed(prev2) && isRed(prev) && isRed(last) && prev.close < prev2.close && last.close < prev.close && bodyPct(prev2) >= 0.45 && bPrev >= 0.45 && bLast >= 0.45 && lLast >= 0.25 && prev2.close < prev2.open) {
    add(
      'Three Black Crows', 'PUT', 1.5 + (trendDown ? 0.2 : 0), 'reversal', false, 'A', 78,
      'Três candles vermelhos consecutivos com fechamentos descendentes e corpos fortes.',
      'Próximo candle manter fechamento abaixo da média dos corpos.',
      'Candle de reversão (engolfo de alta) ou fechamento acima da máxima do último.',
      'Pressão vendedora contínua e estruturada.',
      'Three Black Crows',
    )
  }

  // Three Inside Down / Three Outside Down
  if (prev2 && isGreen(prev2) && bPrev >= 0.35 && isRed(prev) && prev.body < prev2.body * 0.8 && isRed(last) && last.close < prev2.open) {
    add(
      'Three Inside Down', 'PUT', 1.35 + (nearRes ? 0.3 : 0), 'reversal', true, 'A', 79,
      'Harami de baixa seguido de candle vermelho que fechou abaixo da abertura do primeiro candle.',
      'Continuação abaixo da mínima do terceiro candle.',
      'Fechamento acima da máxima do primeiro candle.',
      'Confirmação de reversão baixista após Harami.',
      'Three Inside Down',
    )
  }
  if (prev2 && isGreen(prev2) && bPrev >= 0.3 && isRed(prev) && prev.open >= prev2.close && prev.close <= prev2.open && prev.body > prev2.body * 1.05 && isRed(last) && last.close < prev.low + rng(prev) * 0.1) {
    add(
      'Three Outside Down', 'PUT', 1.4 + (nearRes ? 0.3 : 0), 'reversal', true, 'A', 80,
      'Engolfo de baixa seguido de continuação vendedora.',
      'Continuação abaixo da mínima do terceiro candle.',
      'Fechamento acima da máxima do segundo candle.',
      'Vendedores confirmaram o engolfo com novo fechamento fraco.',
      'Three Outside Down',
    )
  }

  // Advance Block
  if (prev2 && isGreen(prev2) && isGreen(prev) && isGreen(last) && prev.close > prev2.close && last.close > prev.close) {
    const shrinking = last.body < prev.body && prev.body < prev2.body
    const risingWicks = (uLast + uPrev) > (uPrev + upperPct(prev2)) * 0.9 && uLast >= 0.22 && uPrev >= 0.12
    if (shrinking && risingWicks) {
      add(
        'Advance Block', 'PUT', 1.1 + (nearRes ? 0.3 : 0), 'reversal', true, 'B', 66,
        'Três candles verdes ascendentes com corpos decrescentes e pavios superiores crescentes.',
        'Candle vermelho de confirmação fechando abaixo da mínima do último candle.',
        'Novo candle verde forte acima da máxima atual.',
        'Avanço perde força a cada candle (bloco de avanço).',
        'Advance Block',
      )
    }
  }

  // Bearish Abandoned Baby
  if (prev2 && isGreen(prev2) && isDoji(prev) && prev.low > Math.max(prev2.high, last.high) && isRed(last) && last.close < mid(prev2) && last.high < prev.low) {
    add(
      'Bearish Abandoned Baby', 'PUT', 1.6 + (nearRes ? 0.3 : 0), 'reversal', true, 'A', 86,
      'Candle verde forte, Doji isolado acima (gap) e candle vermelho com gap de queda.',
      'Continuação abaixo da mínima do terceiro candle.',
      'Retorno acima da máxima do Doji abandonado.',
      'Padrão raro de exaustão máxima da alta; reversão forte.',
      'Bearish Abandoned Baby',
    )
  }

  // =========================================================================
  // PADRÕES DE ALTA (CALL)
  // =========================================================================

  // Hammer / Inverted Hammer / Dragonfly / Long Lower Shadow
  if (lLast >= 0.45 && bLast <= 0.35 && uLast <= 0.25 && !trendUp) {
    const strength = 1.35 + (nearSup ? 0.55 : 0) + (trendDown ? 0.15 : 0)
    add(
      'Hammer', 'CALL', strength, 'reversal', true, nearSup ? 'A' : 'B',
      nearSup ? 84 : 71,
      `Pavio inferior longo (${formatNum(lLast * 100, 1)}% do range) com corpo pequeno no topo (${formatNum(bLast * 100, 1)}%).`,
      `Próximo candle fechar acima da máxima do Hammer (${formatNum(last.high, 5)}).`,
      `Perda da mínima (${formatNum(last.low, 5)}) invalida a rejeição.`,
      'Compradores absorveram a pressão vendedora e rejeitaram preços baixos.',
      'Hammer + Rejeição de Suporte',
    )
  } else if (lLast >= 0.5 && bLast <= 0.4 && uLast <= 0.2 && bLast > 0.1) {
    add(
      'Long Lower Shadow', 'CALL', 0.75 + (nearSup ? 0.25 : 0), 'reversal', false, 'C',
      nearSup ? 64 : 56,
      `Sombra inferior muito longa (${formatNum(lLast * 100, 1)}%) com corpo reduzido.`,
      'Fechamento acima da máxima do candle.',
      'Fechamento abaixo da mínima do pavio.',
      'Rejeição de preços baixos (sinal fraco isolado; exige confirmação).',
      'Long Lower Shadow',
    )
  }
  if (uLast >= 0.45 && bLast <= 0.35 && lLast <= 0.25 && (trendDown || nearSup) && !isRed(last)) {
    add(
      'Inverted Hammer', 'CALL', 1.0 + (nearSup ? 0.3 : 0) + (trendDown ? 0.15 : 0), 'reversal', false, 'B',
      nearSup ? 72 : 62,
      `Pavio superior longo (${formatNum(uLast * 100, 1)}%) após queda, com corpo pequeno próximo à mínima.`,
      'Confirmação: próximo candle verde fechando acima da máxima do Inverted Hammer.',
      'Perda da mínima do candle.',
      'Tentativa de recuperação após queda; compradores começam a reagir.',
      'Inverted Hammer',
    )
  }
  if (isDoji(last) && lLast >= 0.55 && uLast <= 0.12 && last.lowerWick > last.body * 3) {
    add(
      'Dragonfly Doji', 'CALL', 1.15 + (nearSup ? 0.4 : trendDown ? 0.2 : 0), 'reversal', true,
      nearSup ? 'A' : 'B', nearSup ? 80 : 68,
      `Doji com pavio inferior dominante (${formatNum(lLast * 100, 1)}%) e sem pavio superior relevante.`,
      'Próximo candle fechar acima da máxima do Dragonfly.',
      'Fechamento abaixo da mínima do Dragonfly.',
      'Vendedores empurraram o preço para baixo, mas compradores recuperaram tudo.',
      'Dragonfly Doji',
    )
  }
  // Pin Bar de Alta: pavio inferior ≥ 2x o corpo, corpo pequeno na parte superior (rejeição de preços baixos).
  if (!isDoji(last) && lLast >= 0.5 && last.lowerWick >= last.body * 2 && bLast > 0.08 && bLast <= 0.34 && uLast <= 0.2 && (nearSup || trendDown || trendUp)) {
    add(
      'Pin Bar de Alta', 'CALL', 1.25 + (nearSup ? 0.45 : 0) + (trendDown ? 0.1 : 0), 'reversal', true,
      nearSup ? 'A' : 'B', nearSup ? 83 : 71,
      `Pavio inferior ≥ 2x o corpo (${formatNum(lLast * 100, 1)}% do range vs corpo ${formatNum(bLast * 100, 1)}%) rejeitando preços baixos.`,
      `Próximo candle fechar acima da máxima da Pin Bar (${formatNum(last.high, 5)}) com corpo verde.`,
      `Perda da mínima da Pin Bar (${formatNum(last.low, 5)}) invalida a rejeição.`,
      'Pin Bar de Alta: compradores absorveram a pressão vendedora com pavio dominante; pressão compradora para o próximo candle.',
      'Pin Bar de Alta',
    )
  }

  // Double Doji / Double Hammer / Double Shooting Star (padrões de dois candles em zona)
  if (prev) {
    if (isDoji(last) && isDoji(prev)) {
      add(
        'Double Doji', 'WAIT', 0.5, 'indecision', false, 'C', 55,
        'Dois Dojis consecutivos no mesmo patamar: compressão extrema e equilíbrio entre compradores e vendedores.',
        'Aguardar rompimento confirmado do range dos dois Dojis (máxima ou mínima) com corpo.',
        'Operar dentro do range dos Dojis sem rompimento.',
        'Indecisão prolongada; em zona de Supply/Demand, exige candle de confirmação.',
        'Double Doji',
      )
    }
    const dblHammer = lowerPct(last) >= 0.38 && lowerPct(prev) >= 0.38 && bLast <= 0.4 && bodyPct(prev) <= 0.4 &&
      Math.abs(last.low - prev.low) <= Math.max(last.range, prev.range) * 0.35 && (nearSup || trendDown)
    if (dblHammer) {
      add(
        'Double Hammer', 'CALL', 1.25 + (nearSup ? 0.35 : 0) + (trendDown ? 0.1 : 0), 'reversal', true,
        nearSup ? 'A' : 'B', nearSup ? 82 : 71,
        'Dois candles consecutivos com pavios inferiores longos e mínimas equivalentes: defesa dupla da região.',
        `Próximo candle fechar acima da máxima dos dois Hammers (${formatNum(Math.max(last.high, prev.high), 5)}).`,
        `Perda da mínima dupla (${formatNum(Math.min(last.low, prev.low), 5)}) invalida a defesa.`,
        'Compradores defenderam duas vezes o mesmo patamar inferior (Double Hammer).',
        'Double Hammer',
      )
    }
    const dblStar = upperPct(last) >= 0.38 && upperPct(prev) >= 0.38 && bLast <= 0.4 && bodyPct(prev) <= 0.4 &&
      Math.abs(last.high - prev.high) <= Math.max(last.range, prev.range) * 0.35 && (nearRes || trendUp)
    if (dblStar) {
      add(
        'Double Shooting Star', 'PUT', 1.25 + (nearRes ? 0.35 : 0) + (trendUp ? 0.1 : 0), 'reversal', true,
        nearRes ? 'A' : 'B', nearRes ? 82 : 71,
        'Dois candles consecutivos com pavios superiores longos e máximas equivalentes: rejeição dupla da região.',
        `Próximo candle fechar abaixo da mínima dos dois candles (${formatNum(Math.min(last.low, prev.low), 5)}).`,
        `Rompimento acima da máxima dupla (${formatNum(Math.max(last.high, prev.high), 5)}) invalida a rejeição.`,
        'Vendedores rejeitaram duas vezes o mesmo patamar superior (Double Shooting Star).',
        'Double Shooting Star',
      )
    }
  }

  // Bullish Belt Hold
  if (isGreen(last) && bLast >= 0.6 && uLast <= 0.2 && last.open <= last.low + rng(last) * 0.12 && (trendDown || nearSup)) {
    add(
      'Bullish Belt Hold', 'CALL', 1.15 + (nearSup ? 0.35 : 0), 'reversal', true, 'B', nearSup ? 78 : 68,
      'Candle verde abriu junto à mínima e fechou com corpo dominante, sem devolver preço.',
      'Continuação acima da máxima do candle.',
      'Fechamento abaixo da abertura/mínima do candle.',
      'Compradores assumiram o controle desde a abertura (Belt Hold de alta).',
      'Bullish Belt Hold',
    )
  }

  // Bullish Engulfing
  if (isRed(prev) && isGreen(last) && last.open <= prev.close && last.close >= prev.open && last.body > prev.body * 1.05 && bPrev >= 0.25 && bLast >= 0.35) {
    add(
      'Bullish Engulfing', 'CALL', 1.7 + (nearSup ? 0.4 : trendDown ? 0.2 : 0), 'reversal', true,
      nearSup ? 'A' : 'B', nearSup ? 85 : 77,
      `Candle verde engolfou o corpo vermelho anterior (${formatNum(bLast * 100, 1)}% vs ${formatNum(bPrev * 100, 1)}%).`,
      `Próximo candle fechar acima de ${formatNum(last.high, 5)} confirmando a retomada compradora.`,
      `Fechamento abaixo de ${formatNum(last.low, 5)} anula o engolfo de alta.`,
      'Compradores absorveram toda a pressão vendedora anterior.',
      'Bullish Engulfing',
    )
  }

  // Piercing Line
  if (isRed(prev) && isGreen(last) && bPrev >= 0.4 && last.open <= prev.low + rng(prev) * 0.05 && last.close > mid(prev) && last.close < prev.open && bLast >= 0.35) {
    add(
      'Piercing Line', 'CALL', 1.45 + (nearSup ? 0.35 : 0), 'reversal', true, 'A', nearSup ? 82 : 75,
      `Candle verde abriu abaixo da mínima anterior e fechou acima da metade do candle vermelho (${formatNum(last.close, 5)} > ${formatNum(mid(prev), 5)}).`,
      'Próximo candle fechar acima da máxima do candle verde.',
      'Fechamento abaixo da mínima do candle verde.',
      'Compradores penetraram profundamente o corpo vendedor (Piercing).',
      'Piercing Line',
    )
  }

  // Tweezer Bottoms
  if (!bothSidesTweezer && sameLows && lLast >= 0.35 && lPrev >= 0.35 && bLast <= 0.5 && bPrev <= 0.5 && (isRed(prev) || isRed(last)) && (trendDown || nearSup)) {
    add(
      'Tweezer Bottoms', 'CALL', 0.9 + (nearSup ? 0.3 : 0), 'reversal', false, 'B', nearSup ? 72 : 62,
      `Duas mínimas equivalentes (${formatNum(last.low, 5)} / ${formatNum(prev.low, 5)}) com rejeição inferior.`,
      'Fechamento acima da máxima dos dois candles.',
      'Rompimento abaixo da mínima dupla.',
      'Fundo duplo de pavio indica defesa compradora na mesma região.',
      'Tweezer Bottoms',
    )
  }

  // Harami de alta / Harami Cross
  if (isRed(prev) && bPrev >= 0.35 && lastBodyTop <= prevBodyTop + rng(prev) * 0.03 && lastBodyBot >= prevBodyBot - rng(prev) * 0.03 && last.body < prev.body * 0.8) {
    if (isDoji(last) && last.body <= prev.body * 0.2) {
      add(
        'Bullish Harami Cross', 'CALL', 1.05 + (nearSup ? 0.25 : 0), 'reversal', false, 'B', nearSup ? 74 : 64,
        'Doji contido dentro do corpo vermelho anterior (Harami Cross de alta).',
        'Fechamento acima da máxima do candle mãe.',
        'Fechamento abaixo da mínima do candle mãe.',
        'Ímpeto vendedor interrompido por completo; indecisão no fundo.',
        'Bullish Harami Cross',
      )
    } else if (isGreen(last)) {
      add(
        'Bullish Harami', 'CALL', 0.9 + (nearSup ? 0.25 : trendDown ? 0.15 : 0), 'reversal', false, 'B', nearSup ? 72 : 62,
        'Corpo verde menor contido no corpo vermelho anterior (desaceleração vendedora).',
        'Fechamento acima da máxima do candle mãe.',
        'Fechamento abaixo da mínima do candle mãe.',
        'Vendedores perderam força dentro do corpo anterior.',
        'Bullish Harami',
      )
    }
  }

  // Bullish Kicking
  if (isRed(prev) && isGreen(last) && bPrev >= 0.7 && uPrev <= 0.15 && lPrev <= 0.15 && bLast >= 0.7 && uLast <= 0.15 && lLast <= 0.15) {
    add(
      'Bullish Kicking', 'CALL', 1.2 + (nearSup ? 0.25 : 0), 'reversal', true, 'A', 76,
      'Marubozu vermelho seguido de marubozu verde (virada brusca de controle).',
      'Continuação acima da máxima do marubozu verde.',
      'Fechamento abaixo da mínima do marubozu verde.',
      'Mudança abrupta de controle para compradores.',
      'Bullish Kicking',
    )
  }

  // Matching Low
  if (isRed(prev) && isRed(last) && bPrev >= 0.35 && Math.abs(last.close - prev.close) <= tolOf(last, prev) && (trendDown || nearSup)) {
    add(
      'Matching Low', 'CALL', 1.0 + (nearSup ? 0.35 : 0), 'reversal', true, 'B', nearSup ? 74 : 64,
      `Dois fechamentos vermelhos equivalentes (${formatNum(last.close, 5)}) em região de fundo.`,
      'Próximo candle verde fechando acima da máxima do último candle.',
      'Fechamento abaixo da mínima atual.',
      'Vendedores não conseguiram aprofundar o fechamento; defesa compradora.',
      'Matching Low',
    )
  }

  // Morning Star / Morning Doji Star
  if (prev2 && isRed(prev2) && bodyPct(prev2) >= 0.45 && bPrev <= 0.35 && isGreen(last) && last.close > mid(prev2) && bLast >= 0.35) {
    const dojiStar = bPrev <= 0.1
    add(
      dojiStar ? 'Morning Doji Star' : 'Morning Star', 'CALL', 1.55 + (nearSup ? 0.35 : 0) + (dojiStar ? 0.1 : 0),
      'reversal', true, 'A', nearSup ? 85 : 78,
      `Padrão de 3 candles: candle vermelho forte, ${dojiStar ? 'Doji' : 'candle de indecisão'} no fundo e candle verde fechando acima da metade do primeiro.`,
      'Continuação acima da máxima do terceiro candle.',
      `Perda abaixo de ${formatNum(prev2.low, 5)} invalida o padrão.`,
      'Queda perde força no fundo e compradores confirmam a reversão.',
      dojiStar ? 'Morning Doji Star' : 'Morning Star',
    )
  }

  // Três Soldados Brancos (corpos fortes e fechamentos próximos das máximas)
  if (prev2 && isGreen(prev2) && isGreen(prev) && isGreen(last) && prev.close > prev2.close && last.close > prev.close && bodyPct(prev2) >= 0.45 && bPrev >= 0.45 && bLast >= 0.45 && uLast <= 0.35) {
    add(
      'Three White Soldiers', 'CALL', 1.5 + (trendUp ? 0.2 : 0), 'reversal', false, 'A', 78,
      'Três candles verdes consecutivos com fechamentos ascendentes e corpos fortes.',
      'Próximo candle manter fechamento acima da média dos corpos.',
      'Candle de reversão (engolfo de baixa) ou fechamento abaixo da mínima do último.',
      'Pressão compradora contínua e estruturada.',
      'Three White Soldiers',
    )
  }

  // Three Inside Up / Three Outside Up
  if (prev2 && isRed(prev2) && bPrev >= 0.35 && isGreen(prev) && prev.body < prev2.body * 0.8 && isGreen(last) && last.close > prev2.open) {
    add(
      'Three Inside Up', 'CALL', 1.35 + (nearSup ? 0.3 : 0), 'reversal', true, 'A', 79,
      'Harami de alta seguido de candle verde que fechou acima da abertura do primeiro candle.',
      'Continuação acima da máxima do terceiro candle.',
      'Fechamento abaixo da mínima do primeiro candle.',
      'Confirmação de reversão altista após Harami.',
      'Three Inside Up',
    )
  }
  if (prev2 && isRed(prev2) && bPrev >= 0.3 && isGreen(prev) && prev.open <= prev2.close && prev.close >= prev2.open && prev.body > prev2.body * 1.05 && isGreen(last) && last.close > prev.high - rng(prev) * 0.1) {
    add(
      'Three Outside Up', 'CALL', 1.4 + (nearSup ? 0.3 : 0), 'reversal', true, 'A', 80,
      'Engolfo de alta seguido de continuação compradora.',
      'Continuação acima da máxima do terceiro candle.',
      'Fechamento abaixo da mínima do segundo candle.',
      'Compradores confirmaram o engolfo com novo fechamento forte.',
      'Three Outside Up',
    )
  }

  // Bullish Abandoned Baby
  if (prev2 && isRed(prev2) && isDoji(prev) && prev.high < Math.min(prev2.low, last.low) && isGreen(last) && last.close > mid(prev2) && last.low > prev.high) {
    add(
      'Bullish Abandoned Baby', 'CALL', 1.6 + (nearSup ? 0.3 : 0), 'reversal', true, 'A', 86,
      'Candle vermelho forte, Doji isolado abaixo (gap) e candle verde com gap de alta.',
      'Continuação acima da máxima do terceiro candle.',
      'Retorno abaixo da mínima do Doji abandonado.',
      'Padrão raro de exaustão máxima da queda; reversão forte.',
      'Bullish Abandoned Baby',
    )
  }

  // Ladder Bottom
  if (prev4 && prev3 && prev2 && isRed(prev4) && isRed(prev3) && isRed(prev2) && prev3.close < prev4.close && prev2.close < prev3.close && isRed(prev) && uPrev >= 0.25 && isGreen(last) && last.close > prev.open) {
    add(
      'Ladder Bottom', 'CALL', 1.3 + (nearSup ? 0.3 : 0), 'reversal', true, 'B', nearSup ? 80 : 72,
      'Sequência de quedas com aceleração, candle vermelho com pavio superior (rejeição) e candle verde de reversão.',
      'Continuação acima da máxima do candle verde.',
      'Fechamento abaixo da mínima do candle de rejeição.',
      'Exaustão vendedora seguida de entrada compradora.',
      'Ladder Bottom',
    )
  }

  // Unique Three-River Bottom
  if (prev2 && isRed(prev2) && isRed(prev) && bPrev <= 0.4 && lPrev >= 0.25 && prev.low < prev2.low && isGreen(last) && last.body < prev2.body * 0.8 && last.close < prev.open && last.close > prev.close) {
    add(
      'Unique Three-River Bottom', 'CALL', 1.15 + (nearSup ? 0.3 : 0), 'reversal', true, 'B', nearSup ? 78 : 68,
      'Candle vermelho longo, segundo vermelho com mínima menor e pavio inferior, seguido de pequeno candle verde de recuperação.',
      'Confirmação com fechamento acima da máxima do segundo candle.',
      'Nova mínima abaixo do pavio inferior.',
      'Exaustão vendedora com absorção compradora no fundo.',
      'Unique Three-River Bottom',
    )
  }

  // =========================================================================
  // PADRÕES DE CONTINUAÇÃO
  // =========================================================================

  // Rising / Falling Three Methods + Mat Hold
  if (prev4) {
    const c1 = prev4, c2 = prev3!, c3 = prev2!, c4 = prev, c5 = last
    const insideRange = (c: Candle) => c.high <= c1.high * 1.002 && c.low >= c1.low * 0.998
    const smallBodies = [c2, c3, c4].every((c) => c.body <= c1.body * 0.95 && insideRange(c))
    const rising = isGreen(c1) && isGreen(c5) && c5.close > c1.close && smallBodies && [c2, c3, c4].some((c) => isRed(c))
    const falling = isRed(c1) && isRed(c5) && c5.close < c1.close && smallBodies && [c2, c3, c4].some((c) => isGreen(c))
    if (rising) {
      add(
        'Rising Three Methods', 'CALL', 1.45, 'continuation', true, 'A', 78,
        'Candle verde forte, três candles menores de correção dentro do range e novo candle verde de rompimento.',
        'Continuação acima da máxima do candle de rompimento.',
        'Fechamento abaixo da mínima do primeiro candle.',
        'Pausa corretiva absorvida antes da retomada da alta.',
        'Rising Three Methods',
      )
    }
    if (falling) {
      add(
        'Falling Three Methods', 'PUT', 1.45, 'continuation', true, 'A', 78,
        'Candle vermelho forte, três candles menores de correção dentro do range e novo candle vermelho de rompimento.',
        'Continuação abaixo da mínima do candle de rompimento.',
        'Fechamento acima da máxima do primeiro candle.',
        'Pausa corretiva absorvida antes da retomada da baixa.',
        'Falling Three Methods',
      )
    }
    const matHoldRising = isGreen(c1) && bodyPct(c1) >= 0.55 && [c2, c3, c4].every((c) => c.body <= c1.body * 0.65 && c.low >= mid(c1) - rng(c1) * 0.15) && isGreen(c5) && c5.close > c1.high && c2.high > c1.high
    if (matHoldRising && !rising) {
      add(
        'Mat Hold', 'CALL', 1.35, 'continuation', true, 'A', 76,
        'Candle verde forte seguido de pequena pausa (gap) que se mantém acima da metade do candle e novo rompimento.',
        'Continuação acima da máxima do candle de rompimento.',
        'Fechamento abaixo da metade do primeiro candle.',
        'Consolidação forte acima do suporte do impulso (Mat Hold).',
        'Mat Hold',
      )
    }
  }

  // Bullish / Bearish Three Line Strike
  if (prev3) {
    const [a, b, c, d] = [prev3, prev2!, prev, last]
    const threeGreen = isGreen(a) && isGreen(b) && isGreen(c) && b.close > a.close && c.close > b.close && bodyPct(b) >= 0.4 && bodyPct(c) >= 0.4
    const strikeRed = isRed(d) && d.open >= c.close - rng(c) * 0.05 && d.close < a.open && d.body > c.body
    if (threeGreen && strikeRed) {
      add(
        'Bullish Three Line Strike', 'CALL', 1.5 + (trendUp ? 0.2 : 0), 'continuation', true, 'A', 80,
        'Três candles verdes fortes seguidos de um candle vermelho que engolfa os três corpos (strike), sem quebrar a estrutura de alta.',
        'Próximo candle verde fechando acima da máxima do candle strike.',
        'Fechamento abaixo da mínima do primeiro candle.',
        'A queda do strike é absorvida; tendência de alta deve retomar.',
        'Bullish Three Line Strike',
      )
    }
    const threeRed = isRed(a) && isRed(b) && isRed(c) && b.close < a.close && c.close < b.close && bodyPct(b) >= 0.4 && bodyPct(c) >= 0.4
    const strikeGreen = isGreen(d) && d.open <= c.close + rng(c) * 0.05 && d.close > a.open && d.body > c.body
    if (threeRed && strikeGreen) {
      add(
        'Bearish Three Line Strike', 'PUT', 1.5 + (trendDown ? 0.2 : 0), 'continuation', true, 'A', 80,
        'Três candles vermelhos fortes seguidos de um candle verde que engolfa os três corpos (strike), sem quebrar a estrutura de baixa.',
        'Próximo candle vermelho fechando abaixo da mínima do candle strike.',
        'Fechamento acima da máxima do primeiro candle.',
        'A recuperação do strike é absorvida; tendência de baixa deve retomar.',
        'Bearish Three Line Strike',
      )
    }
  }

  // Bearish 3 Continues (Three Black Crows em continuação fraca) / Bullish 3 Continues
  if (prev2 && isRed(prev2) && isRed(prev) && isRed(last) && prev.close < prev2.close && last.close < prev.close && bLast <= 0.55 && trendDown) {
    add(
      'Bearish 3 Continues', 'PUT', 1.1, 'continuation', true, 'B', 68,
      'Três candles vermelhos consecutivos em tendência de baixa, com corpos moderados e continuidade de fechamentos menores.',
      'Continuação abaixo da mínima do último candle.',
      'Fechamento acima da máxima do segundo candle.',
      'Fluxo vendedor constante sem exaustão.',
      'Bearish 3 Continues',
    )
  }
  if (prev2 && isGreen(prev2) && isGreen(prev) && isGreen(last) && prev.close > prev2.close && last.close > prev.close && bLast <= 0.55 && trendUp) {
    add(
      'Bullish 3 Continues', 'CALL', 1.1, 'continuation', true, 'B', 68,
      'Três candles verdes consecutivos em tendência de alta, com corpos moderados e continuidade de fechamentos maiores.',
      'Continuação acima da máxima do último candle.',
      'Fechamento abaixo da mínima do segundo candle.',
      'Fluxo comprador constante sem exaustão.',
      'Bullish 3 Continues',
    )
  }

  // Side-by-Side White Lines
  if (isGreen(prev) && isGreen(last) && Math.abs(last.open - prev.open) <= tolOf(last, prev) && Math.abs(last.body - prev.body) <= Math.max(last.body, prev.body) * 0.5 && prev2 && isRed(prev2)) {
    add(
      'Side-by-Side White Lines', 'CALL', 1.05 + (trendUp ? 0.2 : 0), 'continuation', true, 'B', 68,
      'Dois candles verdes lado a lado com aberturas e corpos equivalentes após candle vermelho (continuação).',
      'Continuação acima da máxima dos dois candles.',
      'Fechamento abaixo da mínima dos dois candles.',
      'Compradores sustentaram a recuperação lado a lado.',
      'Side-by-Side White Lines',
    )
  }

  // Separating Lines
  if (isRed(prev) && isGreen(last) && Math.abs(last.open - prev.open) <= tolOf(last, prev) && last.close > prev.high) {
    add(
      'Separating Lines', 'CALL', 1.1, 'continuation', true, 'B', 70,
      'Candle verde abriu na mesma região do candle vermelho anterior e fechou acima da máxima.',
      'Continuação acima da máxima do candle verde.',
      'Fechamento abaixo da abertura comum.',
      'Compradores retomaram o controle a partir do mesmo ponto de abertura (Separating Lines de alta).',
      'Separating Line Bullish',
    )
  }
  if (isGreen(prev) && isRed(last) && Math.abs(last.open - prev.open) <= tolOf(last, prev) && last.close < prev.low) {
    add(
      'Separating Lines', 'PUT', 1.1, 'continuation', true, 'B', 70,
      'Candle vermelho abriu na mesma região do candle verde anterior e fechou abaixo da mínima.',
      'Continuação abaixo da mínima do candle vermelho.',
      'Fechamento acima da abertura comum.',
      'Vendedores retomaram o controle a partir do mesmo ponto de abertura (Separating Lines de baixa).',
      'Separating Line Bearish',
    )
  }

  // In Neck / On Neck (bearish continuation)
  if (isRed(prev) && isGreen(last) && bPrev >= 0.45 && last.open < prev.low + rng(prev) * 0.05 && last.close <= prev.low + rng(prev) * 0.12 && last.close >= prev.low - rng(prev) * 0.02) {
    const onNeck = Math.abs(last.close - prev.low) <= rng(prev) * 0.04
    add(
      onNeck ? 'On Neck' : 'In Neck', 'PUT', 0.95 + (trendDown ? 0.2 : 0), 'continuation', true, 'B', 64,
      `${onNeck ? 'On Neck' : 'In Neck'}: candle verde fraco recupera apenas até a mínima do candle vermelho anterior, sem romper a estrutura.`,
      'Continuação abaixo da mínima do candle verde.',
      'Fechamento acima da máxima do candle verde.',
      'Recuperação fraca dentro da tendência de baixa; vendedores seguem no controle.',
      onNeck ? 'On Neck' : 'In Neck',
    )
  }

  // Upside / Downside Tasuki Gap
  if (prev2 && isGreen(prev2) && isGreen(prev) && prev.open > prev2.close && prev.close > prev2.close && isRed(last) && last.open > prev.open && last.open < prev.close && last.close > prev2.close && last.close < prev.open) {
    add(
      'Upside Tasuki Gap', 'CALL', 1.15 + (trendUp ? 0.2 : 0), 'continuation', true, 'B', 72,
      'Dois candles verdes com gap de alta seguidos de candle vermelho que não fecha o gap.',
      'Continuação acima da máxima do segundo candle.',
      'Fechamento abaixo do fechamento do primeiro candle.',
      'O gap não foi preenchido; tendência de alta permanece válida.',
      'Upside Tasuki Gap',
    )
  }
  if (prev2 && isRed(prev2) && isRed(prev) && prev.open < prev2.close && prev.close < prev2.close && isGreen(last) && last.open < prev.open && last.open > prev.close && last.close < prev2.close && last.close > prev.open) {
    add(
      'Downside Tasuki Gap', 'PUT', 1.15 + (trendDown ? 0.2 : 0), 'continuation', true, 'B', 72,
      'Dois candles vermelhos com gap de baixa seguidos de candle verde que não fecha o gap.',
      'Continuação abaixo da mínima do segundo candle.',
      'Fechamento acima do fechamento do primeiro candle.',
      'O gap não foi preenchido; tendência de baixa permanece válida.',
      'Downside Tasuki Gap',
    )
  }

  // Rising / Falling Window (gap)
  if (last.low > prev.high + rng(prev) * 0.05 && (isGreen(last) || trendUp)) {
    add(
      'Rising Window', 'CALL', 1.1 + (trendUp ? 0.2 : 0), 'continuation', true, 'B', 70,
      `Gap de alta (window) entre ${formatNum(prev.high, 5)} e ${formatNum(last.low, 5)} não preenchido.`,
      'Continuação acima da máxima do candle atual.',
      'Fechamento dentro do gap ou abaixo dele.',
      'Janela de alta indica desequilíbrio comprador.',
      'Rising Window',
    )
  }
  if (last.high < prev.low - rng(prev) * 0.05 && (isRed(last) || trendDown)) {
    add(
      'Falling Window', 'PUT', 1.1 + (trendDown ? 0.2 : 0), 'continuation', true, 'B', 70,
      `Gap de baixa (window) entre ${formatNum(last.high, 5)} e ${formatNum(prev.low, 5)} não preenchido.`,
      'Continuação abaixo da mínima do candle atual.',
      'Fechamento dentro do gap ou acima dele.',
      'Janela de baixa indica desequilíbrio vendedor.',
      'Falling Window',
    )
  }

  // Marubozu (força/continuação)
  if (isGreen(last) && bLast >= 0.72 && uLast <= 0.12 && lLast <= 0.12) {
    add(
      'Bullish Marubozu', 'CALL', 1.15 + (trendUp ? 0.25 : 0), 'continuation', true, 'A', 74,
      'Candle verde com corpo dominante e pavios mínimos (controle comprador absoluto).',
      'Continuação se o próximo candle não devolver mais de 50% do corpo.',
      `Fechamento abaixo do meio do candle (${formatNum(mid(last), 5)}).`,
      'Controle comprador do início ao fim do candle.',
      'Bullish Marubozu',
    )
  }
  if (isRed(last) && bLast >= 0.72 && uLast <= 0.12 && lLast <= 0.12) {
    add(
      'Bearish Marubozu', 'PUT', 1.15 + (trendDown ? 0.25 : 0), 'continuation', true, 'A', 74,
      'Candle vermelho com corpo dominante e pavios mínimos (controle vendedor absoluto).',
      'Continuação se o próximo candle não devolver mais de 50% do corpo.',
      `Fechamento acima do meio do candle (${formatNum(mid(last), 5)}).`,
      'Controle vendedor do início ao fim do candle.',
      'Bearish Marubozu',
    )
  }

  return hits
}

/** Padrões de indecisão usados para detectar estagnação extrema (3+ Doji/Spinning Top sem corpo relevante). */
export function isStagnationPattern(name: string): boolean {
  return /doji|spinning top/i.test(name)
}

/** Lista canônica de padrões cobertos pela biblioteca (para testes e documentação). */
export const PATTERN_LIBRARY = {
  bearish: [
    'Shooting Star', 'Pin Bar de Baixa', 'Long Upper Shadow', 'Gravestone Doji', 'Hanging Man', 'Bearish Engulfing', 'Dark Cloud Cover',
    'Tweezer Tops', 'Bearish Harami', 'Bearish Harami Cross', 'Bearish Kicking', 'Evening Star', 'Evening Doji Star',
    'Evening Window Star', 'Three Black Crows', 'Three Inside Down', 'Three Outside Down', 'Advance Block',
    'Bearish Abandoned Baby', 'Double Shooting Star', 'Double Doji',
  ],
  bullish: [
    'Hammer', 'Pin Bar de Alta', 'Inverted Hammer', 'Long Lower Shadow', 'Dragonfly Doji', 'Bullish Belt Hold', 'Bullish Engulfing',
    'Piercing Line', 'Tweezer Bottoms', 'Bullish Harami', 'Bullish Harami Cross', 'Bullish Kicking', 'Matching Low',
    'Morning Star', 'Morning Doji Star', 'Three White Soldiers', 'Three Inside Up', 'Three Outside Up',
    'Ladder Bottom', 'Unique Three-River Bottom', 'Bullish Abandoned Baby', 'Double Hammer',
  ],
  continuation: [
    'Rising Three Methods', 'Falling Three Methods', 'Bullish Three Line Strike', 'Bearish Three Line Strike',
    'Bearish 3 Continues', 'Bullish 3 Continues', 'Side-by-Side White Lines', 'Mat Hold', 'Separating Line Bullish',
    'Separating Line Bearish', 'In Neck', 'On Neck', 'Upside Tasuki Gap', 'Downside Tasuki Gap', 'Rising Window',
    'Falling Window', 'Bullish Marubozu', 'Bearish Marubozu',
  ],
  indecision: ['Doji', 'Spinning Top', 'Double Doji'],
} as const
