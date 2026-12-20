import type { BlockCode } from './types'

/** 22.3: classifica motivos textuais em códigos estáveis para métricas/agregação. */
export function classifyBlockReason(reason: string): BlockCode {
  const r = String(reason || '').toLowerCase()
  if (!r.trim()) return 'OTHER'
  if (r.includes('timeout') || r.includes('tempo limite')) return 'TIMEOUT_STAGE'
  // Dados insuficientes (não confundir com "confluência insuficiente")
  const isConfluenceLow = r.includes('conflu')
  if (!isConfluenceLow && (r.includes('dados insuficientes') || r.includes('amostra insuficiente') || r.includes('insuficiente para an') || r.includes('insuficiente para dec') || r.includes('insuficiente para operar') || r.includes('insuficiente para aval'))) return 'INSUFFICIENT_DATA'
  if (r.includes('poucos candles') || r.includes('sem candles') || r.includes('nenhum candle') || r.includes('no candles')) return 'NO_CANDLES'
  if (r.includes('qualidade') && (r.includes('imagem') || r.includes('baixa'))) return 'IMAGE_QUALITY_LOW'
  if (r.includes('extraç') || r.includes('falha ao analisar') || r.includes('não foi possível analisar')) return 'EXTRACTION_FAILED'
  if (r.includes('chop')) return 'REGIME_CHOP'
  if (r.includes('regime') || r.includes('transiç') || r.includes('lateral')) return 'REGIME_TRANSITION'
  if (r.includes('conflito estrutural') || r.includes('conflito forte') || r.includes('conflito moderado')) return 'CONFLICT_STRUCTURAL'
  if (r.includes('conflu')) return 'LOW_CONFLUENCE'
  if (r.includes('rr') || r.includes('risco/retorno') || r.includes('risco retorno')) return 'RR_INSUFFICIENT'
  if (r.includes('gatilho') || r.includes('trigger')) return 'NO_TRIGGER'
  if (r.includes('no_trade') || r.includes('não operar')) return 'RISK_NO_TRADE'
  if (r.includes('wait_confirmation') || r.includes('aguardar confirma')) return 'RISK_WAIT_CONFIRMATION'
  if (r.includes('integridade') || r.includes('corromp')) return 'DATA_INTEGRITY_CRITICAL'
  if (r.includes('cap ') || r.includes('limitado') || r.includes('cap aplicado')) return 'CAP_APPLIED'
  // fallback genérico para "insuficiente" residual (dados/contexto), mas não confluência
  if (r.includes('insuficiente')) return 'INSUFFICIENT_DATA'
  return 'OTHER'
}

export function classifyBlockReasons(reasons: string[] | undefined | null): BlockCode[] {
  const out = new Set<BlockCode>()
  for (const r of reasons || []) out.add(classifyBlockReason(r))
  return Array.from(out)
}

export function mergeBlockCodes(...lists: Array<BlockCode[] | undefined | null>): BlockCode[] {
  const out = new Set<BlockCode>()
  for (const list of lists) {
    for (const code of list || []) out.add(code)
  }
  return Array.from(out)
}
