import type { HistoryEntry, Outcome } from '../types'

const STORAGE_KEY = 'nexus-trader-history'
const WELCOME_KEY = 'nexus-trader-welcome-seen'

export function loadHistory(): HistoryEntry[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed as HistoryEntry[]
  } catch {
    return []
  }
}

export function saveHistory(entries: HistoryEntry[]) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(entries))
}

export function addHistoryEntry(entry: HistoryEntry): HistoryEntry[] {
  const current = loadHistory()
  const next = [entry, ...current]
  saveHistory(next)
  return next
}

export function updateHistoryEntry(
  id: string,
  patch: Partial<Pick<HistoryEntry, 'outcome' | 'profitLossValue' | 'notes'>>,
): HistoryEntry[] {
  const current = loadHistory()
  const next = current.map((e) => (e.id === id ? { ...e, ...patch } : e))
  saveHistory(next)
  return next
}

export function deleteHistoryEntry(id: string): HistoryEntry[] {
  const next = loadHistory().filter((e) => e.id !== id)
  saveHistory(next)
  return next
}

export function clearHistory(): HistoryEntry[] {
  saveHistory([])
  return []
}

export function getWelcomeSeen(): boolean {
  return localStorage.getItem(WELCOME_KEY) === '1'
}

export function setWelcomeSeen() {
  localStorage.setItem(WELCOME_KEY, '1')
}

export function computeStats(entries: HistoryEntry[]) {
  const total = entries.length
  const wins = entries.filter((e) => e.outcome === 'win').length
  const losses = entries.filter((e) => e.outcome === 'loss').length
  const pending = entries.filter((e) => e.outcome === 'pending').length
  const decided = wins + losses
  const winRate = decided > 0 ? Math.round((wins / decided) * 100) : 0
  return { total, wins, losses, pending, winRate }
}

export function formatEntryDate(iso: string) {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  const dd = String(d.getDate()).padStart(2, '0')
  const mm = String(d.getMonth() + 1).padStart(2, '0')
  const yy = String(d.getFullYear()).slice(-2)
  const hh = String(d.getHours()).padStart(2, '0')
  const mi = String(d.getMinutes()).padStart(2, '0')
  return `${dd}/${mm}/${yy} às ${hh}:${mi}`
}

export function createId() {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
}

export function outcomeLabel(outcome: Outcome) {
  if (outcome === 'win') return 'Lucro'
  if (outcome === 'loss') return 'Perda'
  return 'Em aberto'
}
