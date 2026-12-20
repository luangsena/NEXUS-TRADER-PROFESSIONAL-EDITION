export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

export function round(value: number, digits = 2): number {
  const p = 10 ** digits
  return Math.round(value * p) / p
}

export function avg(values: number[]): number {
  if (values.length === 0) return 0
  return values.reduce((a, b) => a + b, 0) / values.length
}

export function stdDev(values: number[]): number {
  if (values.length < 2) return 0
  const m = avg(values)
  const variance = values.reduce((acc, v) => acc + (v - m) ** 2, 0) / values.length
  return Math.sqrt(variance)
}

export function sum(values: number[]): number {
  return values.reduce((a, b) => a + b, 0)
}

export function last<T>(arr: T[]): T | undefined {
  return arr[arr.length - 1]
}

export function pct(a: number, b: number): number {
  if (b === 0) return 0
  return (a / b) * 100
}

export function safeDivide(a: number, b: number, fallback = 0): number {
  if (!Number.isFinite(a) || !Number.isFinite(b) || b === 0) return fallback
  return a / b
}

export function formatNum(value: number | null | undefined, digits = 2): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return 'N/D'
  return value.toLocaleString('pt-BR', { minimumFractionDigits: digits, maximumFractionDigits: digits })
}

export function formatPct(value: number | null | undefined, digits = 1): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return 'N/D'
  return `${value.toLocaleString('pt-BR', { minimumFractionDigits: digits, maximumFractionDigits: digits })}%`
}

export function uid(): string {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
}

export function getBrasiliaTime(date = new Date()): string {
  try {
    const parts = new Intl.DateTimeFormat('pt-BR', {
      timeZone: 'America/Sao_Paulo',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).formatToParts(date)
    const hh = parts.find((p) => p.type === 'hour')?.value ?? '00'
    const mm = parts.find((p) => p.type === 'minute')?.value ?? '00'
    return `${hh}:${mm}`
  } catch {
    return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`
  }
}

export function getBrasiliaTimeFull(date = new Date()): string {
  try {
    const parts = new Intl.DateTimeFormat('pt-BR', {
      timeZone: 'America/Sao_Paulo',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    }).formatToParts(date)
    const hh = parts.find((p) => p.type === 'hour')?.value ?? '00'
    const mm = parts.find((p) => p.type === 'minute')?.value ?? '00'
    const ss = parts.find((p) => p.type === 'second')?.value ?? '00'
    return `${hh}:${mm}:${ss}`
  } catch {
    return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}:${String(date.getSeconds()).padStart(2, '0')}`
  }
}

export function computeEntryTimeExact(params: {
  now?: Date
  timeframe: 'M1' | 'M5' | 'M15' | 'UNKNOWN'
  signalSpeed?: 'RAPIDO' | 'MODERADO' | 'LENTO'
}): { entryTimeExact: string; basis: string } {
  const now = params.now ?? new Date()
  // Get Brasilia HH:MM:SS components
  const parts = new Intl.DateTimeFormat('pt-BR', {
    timeZone: 'America/Sao_Paulo',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false,
  }).formatToParts(now)
  const hh = Number(parts.find((p) => p.type === 'hour')?.value ?? '0')
  const mm = Number(parts.find((p) => p.type === 'minute')?.value ?? '0')
  const ss = Number(parts.find((p) => p.type === 'second')?.value ?? '0')
  const totalSec = hh * 3600 + mm * 60 + ss

  const tf = params.timeframe === 'M15' ? 900 : params.timeframe === 'M5' ? 300 : 60 // default UNKNOWN -> M1-like quick entry
  const confirmBuffer = 15

  // Next candle close boundary from "now"
  let nextBoundary = Math.ceil((totalSec + 1) / tf) * tf
  // Ensure we have enough time for confirmation (at least buffer + 10s)
  if (nextBoundary - totalSec < (confirmBuffer + 10)) {
    nextBoundary += tf
  }
  const entrySec = nextBoundary + confirmBuffer
  const normalized = ((entrySec % 86400) + 86400) % 86400
  const eh = Math.floor(normalized / 3600)
  const em = Math.floor((normalized % 3600) / 60)
  const es = normalized % 60
  const entryTimeExact = `${String(eh).padStart(2, '0')}:${String(em).padStart(2, '0')}:${String(es).padStart(2, '0')}`

  const tfLabel = params.timeframe === 'UNKNOWN' ? 'M1 (padrão, timeframe não identificado)' : params.timeframe
  const basis = `Entrada calculada para o próximo candle ${tfLabel} com +${confirmBuffer}s de confirmação após fechamento (horário de Brasília).`
  return { entryTimeExact, basis }
}

export function median(values: number[]): number {
  if (values.length === 0) return 0
  const sorted = [...values].sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid]
}

export function clamp01(v: number): number {
  return clamp(v, 0, 1)
}

export function toDirectionScore(direction: 'CALL' | 'PUT' | 'WAIT'): number {
  if (direction === 'CALL') return 1
  if (direction === 'PUT') return -1
  return 0
}
