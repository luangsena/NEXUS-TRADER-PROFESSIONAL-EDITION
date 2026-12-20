import type { Candle, SpecialistResult } from './types'

/**
 * Optional model adapters.
 *
 * These are REAL integration slots (not fake AI outputs).
 * - SmolVLM-256M-Instruct: optional local/remote browser inference (Transformers.js/ONNX/WebGPU) when configured.
 * - Chronos-2: optional time-series forecasting adapter when structured OHLC and compatible runtime are available.
 *
 * Both are disabled by default and NEVER block the main engine.
 */

export interface OptionalModelStatus {
  id: 'smolvlm' | 'chronos'
  available: boolean
  loaded: boolean
  reason: string
  details: string[]
}

export function getSmolVLMStatus(): OptionalModelStatus {
  const hasWebGPU = typeof navigator !== 'undefined' && 'gpu' in navigator
  const hasWasm = typeof WebAssembly !== 'undefined'
  return {
    id: 'smolvlm',
    available: false,
    loaded: false,
    reason: 'Modelo visual opcional não carregado (nenhum runtime/modelo local configurado).',
    details: [
      'Repositório alvo: https://huggingface.co/HuggingFaceTB/SmolVLM-256M-Instruct',
      `WebGPU disponível no navegador: ${hasWebGPU ? 'sim' : 'não'}.`,
      `WebAssembly disponível: ${hasWasm ? 'sim' : 'não'}.`,
      'Integração prevista: Transformers.js + ONNX Runtime Web (WebGPU/WASM) com carregamento sob demanda.',
      'Por padrão fica desativado para não bloquear a análise principal e não depender de download externo.',
    ],
  }
}

export function getChronosStatus(candles: Candle[]): OptionalModelStatus {
  const hasSeries = candles.length >= 64
  return {
    id: 'chronos',
    available: false,
    loaded: false,
    reason: 'Modelo de série temporal opcional não integrado ao runtime local.',
    details: [
      'Repositório alvo: https://huggingface.co/amazon/chronos-2',
      `Série OHLC estruturada disponível: ${hasSeries ? `sim (${candles.length} candles)` : `insuficiente (${candles.length} candles)`}.`,
      'Chronos-2 requer runtime compatível para inferência de séries temporais (normalmente Python/modelo dedicado).',
      'Não é executado sobre imagem PNG; só pode ser usado com dados OHLC estruturados.',
      'Mantido como adaptador opcional/desacoplado; o motor principal funciona sem ele.',
    ],
  }
}

export async function analyzeWithSmolVLM(_imageDataUrl: string): Promise<SpecialistResult> {
  const status = getSmolVLMStatus()
  return {
    id: 'smolvlm',
    name: 'IA Visual Opcional — SmolVLM-256M',
    role: 'Interpretação visual secundária (opcional, não bloqueante)',
    status: 'unavailable',
    direction: 'WAIT',
    technicalConfidence: 0,
    dataQuality: 0,
    evidences: status.details.map((d) => ({ label: 'Status', value: d })),
    missing: [status.reason],
    justification: `${status.reason} Este módulo não emite confirmação financeira.`,
    meta: { optional: true, model: 'HuggingFaceTB/SmolVLM-256M-Instruct' },
  }
}

export async function analyzeWithChronos(candles: Candle[]): Promise<SpecialistResult> {
  const status = getChronosStatus(candles)
  return {
    id: 'chronos',
    name: 'IA Temporal Opcional — Chronos-2',
    role: 'Previsão probabilística de série temporal (opcional, não bloqueante)',
    status: 'unavailable',
    direction: 'WAIT',
    technicalConfidence: 0,
    dataQuality: candles.length >= 64 ? 60 : 20,
    evidences: status.details.map((d) => ({ label: 'Status', value: d })),
    missing: [status.reason],
    justification: `${status.reason} Quando integrado, deve receber OHLC estruturado (não imagem).`,
    meta: { optional: true, model: 'amazon/chronos-2', candles: candles.length },
  }
}
