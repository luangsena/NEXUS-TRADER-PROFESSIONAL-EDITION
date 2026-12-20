import { useState } from 'react'
import {
  Activity,
  AlertTriangle,
  BarChart3,
  Brain,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  CircleAlert,
  CircleCheck,
  CircleMinus,
  Clock,
  History,
  RefreshCw,
  Shield,
  Target,
  TrendingDown,
  TrendingUp,
  X,
  XCircle,
} from 'lucide-react'
import type { AnalysisResult, HistoryEntry, SpecialistResult } from '../types'
import { createId } from '../lib/history'
import { NextCandleGlyph, NextCandlePreview } from './NextCandlePreview'

interface Props {
  result: AnalysisResult
  imageUrl: string
  onReset: () => void
  onSaved: (entry: HistoryEntry) => void
  alreadySaved: boolean
  revealCountdown?: number
  signalRevealed?: boolean
}

type Tab = 'resumo' | 'proximo' | 'reconhecimento' | 'especialistas' | 'padroes' | 'indicadores'

function signalText(direction: AnalysisResult['direction']) {
  if (direction === 'CALL') return 'CALL'
  if (direction === 'PUT') return 'PUT'
  return 'WAIT'
}

function signalSubtext(direction: AnalysisResult['direction']) {
  if (direction === 'CALL') return 'COMPRA'
  if (direction === 'PUT') return 'VENDA'
  return 'AGUARDAR'
}

function signalTheme(direction: AnalysisResult['direction']) {
  if (direction === 'CALL') {
    return {
      text: 'text-secondary',
      border: 'border-secondary/40',
      bg: 'bg-secondary/10',
      softBg: 'bg-secondary/10',
      softBorder: 'border-secondary/40',
      bar: 'bg-secondary',
      glow: '0 0 30px oklch(0.78 0.135 88 / 0.18)',
      Icon: TrendingUp,
    }
  }
  if (direction === 'PUT') {
    return {
      text: 'text-destructive',
      border: 'border-destructive/40',
      bg: 'bg-destructive/10',
      softBg: 'bg-destructive/10',
      softBorder: 'border-destructive/40',
      bar: 'bg-destructive',
      glow: '0 0 30px oklch(0.58 0.17 25 / 0.15)',
      Icon: TrendingDown,
    }
  }
  return {
    text: 'text-foreground/80',
    border: 'border-foreground/20',
    bg: 'bg-foreground/5',
    softBg: 'bg-foreground/5',
    softBorder: 'border-foreground/20',
    bar: 'bg-foreground/50',
    glow: '0 0 30px oklch(0.85 0.01 90 / 0.08)',
    Icon: CircleMinus,
  }
}

function indicatorBadge(signal: 'ALTA' | 'BAIXA' | 'NEUTRO') {
  if (signal === 'ALTA') return 'bg-secondary/15 text-secondary border-secondary/40'
  if (signal === 'BAIXA') return 'bg-destructive/15 text-destructive border-destructive/40'
  return 'bg-muted text-muted-foreground border-border'
}

function directionBadge(direction: SpecialistResult['direction']) {
  if (direction === 'CALL') return 'bg-secondary/15 text-secondary border-secondary/40'
  if (direction === 'PUT') return 'bg-destructive/15 text-destructive border-destructive/40'
  return 'bg-muted text-muted-foreground border-border'
}

function statusBadge(status: SpecialistResult['status']) {
  if (status === 'ok') return { label: 'OK', cls: 'bg-secondary/10 text-secondary border-secondary/30' }
  if (status === 'blocked') return { label: 'BLOQUEADO', cls: 'bg-destructive/10 text-destructive border-destructive/30' }
  if (status === 'not_trained') return { label: 'NÃO TREINADO', cls: 'bg-primary/10 text-primary border-primary/30' }
  if (status === 'unavailable') return { label: 'INDISPONÍVEL', cls: 'bg-muted text-muted-foreground border-border' }
  return { label: 'PULADO', cls: 'bg-muted text-muted-foreground border-border' }
}

function qualityColor(score: number) {
  if (score >= 70) return 'text-secondary'
  if (score >= 40) return 'text-primary'
  return 'text-destructive'
}

export function AnalysisResultView({ result, imageUrl, onReset, onSaved, alreadySaved, revealCountdown = 0, signalRevealed = true }: Props) {
  const [tab, setTab] = useState<Tab>('resumo')
  const [saveOpen, setSaveOpen] = useState(false)
  const [assetName, setAssetName] = useState('')
  const [saved, setSaved] = useState(alreadySaved)
  const [expandedSpecialist, setExpandedSpecialist] = useState<string | null>(null)

  const theme = signalTheme(result.direction)
  const SignalIcon = theme.Icon

  const proj = result.nextCandleProjection
  const primaryDir: AnalysisResult['direction'] = proj?.direction ?? result.direction
  const primaryTheme = signalTheme(primaryDir)
  const primaryConfidence = proj?.confidence ?? result.consensus.setupQuality ?? result.confidence
  const primaryOHLC = (() => {
    const meta = (result.specialists.find((s) => s.id === 'nextCandle')?.meta as any) || {}
    const o = proj?.projectedOHLC ?? meta.projectedOHLC
    return o && [o.open, o.high, o.low, o.close].every((v: unknown) => typeof v === 'number' && Number.isFinite(v)) ? o : null
  })()
  const primaryHighlight = primaryDir === 'CALL'
    ? '🟢 COMPRA (ALTA)'
    : primaryDir === 'PUT'
      ? '🔴 VENDA (BAIXA)'
      : '⏳ AGUARDAR'
  const primaryConfidenceLevel = primaryConfidence >= 70 ? 'ALTA' : primaryConfidence >= 55 ? 'MÉDIA' : 'BAIXA'
  const primaryConfidenceLevelClass = primaryConfidence >= 70 ? 'text-secondary' : primaryConfidence >= 55 ? 'text-primary' : 'text-destructive'
  const primaryTriggerLabel = proj?.triggerLabel
    ?? (primaryDir === 'CALL' ? 'Fluxo Comprador (Price Action)' : primaryDir === 'PUT' ? 'Fluxo Vendedor (Price Action)' : 'Sem gatilho confirmado (aguardar)')
  const trendProbable = proj?.trendProbable
    ?? (result.trend === 'ALTA' ? 'CONTINUAÇÃO DE ALTA' : result.trend === 'BAIXA' ? 'CONTINUAÇÃO DE BAIXA' : 'LATERAL')
  const trendExplanation = proj?.trendExplanation ?? ''
  const trendBullish = /ALTA/.test(trendProbable)
  const trendBearish = /BAIXA/.test(trendProbable)
  const trendArrow = trendBullish ? '📈' : trendBearish ? '📉' : '➡️'
  const trendTheme = trendBullish
    ? { text: 'text-secondary', border: 'border-secondary/40', bg: 'bg-secondary/10' }
    : trendBearish
      ? { text: 'text-destructive', border: 'border-destructive/40', bg: 'bg-destructive/10' }
      : { text: 'text-foreground/80', border: 'border-border', bg: 'bg-muted/20' }
  const entryTiming = proj?.entryTiming ?? (primaryDir === 'WAIT' ? 'AGUARDAR' : 'APÓS FECHAMENTO DO CANDLE')
  const entryTimingHeadline = entryTiming === 'IMEDIATA'
    ? 'Entrada IMEDIATA (candle atual confirmado)'
    : entryTiming === 'NO PRÓXIMO CANDLE'
      ? 'Entrar NO PRÓXIMO CANDLE'
      : entryTiming === 'APÓS FECHAMENTO DO CANDLE'
        ? 'Entrar APÓS FECHAMENTO DO CANDLE'
        : 'AGUARDAR confirmação'
  const entryTimingDetail = entryTiming === 'IMEDIATA'
    ? 'Gatilho já confirmado no candle atual; executar a entrada agora respeitando a expiração sugerida.'
    : entryTiming === 'NO PRÓXIMO CANDLE'
      ? 'Candle atual próximo do fechamento; preparar a entrada para a abertura do próximo candle.'
      : entryTiming === 'APÓS FECHAMENTO DO CANDLE'
        ? 'Aguardar o fechamento do candle atual para confirmar o gatilho antes de entrar.'
        : 'Sem gatilho confirmado: permanecer fora da operação até rompimento/confirmação.'
  const primaryZone = proj?.zone && proj.zone.type !== 'none' ? proj.zone : null
  const supportDisplay = result.support && result.support !== 'N/D' ? result.support : 'Zona de Suporte (mínima recente)'
  const resistanceDisplay = result.resistance && result.resistance !== 'N/D' ? result.resistance : 'Zona de Resistência (máxima recente)'

  const trendSpecialist = result.specialists.find((s) => s.id === 'trend')
  const momentumSpecialist = result.specialists.find((s) => s.id === 'momentum')
  const bollSpecialist = result.specialists.find((s) => s.id === 'bollinger')
  const structureSpecialist = result.specialists.find((s) => s.id === 'structure')
  const paSpecialist = result.specialists.find((s) => s.id === 'priceAction')

  const structureMeta: any = (structureSpecialist?.meta as any) || {}
  const supplyZone = structureMeta.supplyZones?.[0] ?? null
  const demandZone = structureMeta.demandZones?.[0] ?? null
  const chartFigures: Array<{ name: string; direction: string; confirmed?: boolean }> = proj?.chartFigures ?? structureMeta.chartFigures ?? []
  const mainPattern = proj?.patternMatches?.[0] ?? null
  const patternName = mainPattern?.name ?? primaryTriggerLabel
  const patternWhy = mainPattern?.why ?? proj?.whatConfirms?.[0] ?? trendExplanation
  const indicatorSummary = (() => {
    if (proj?.indicatorConfluence && proj.indicatorConfluence.length > 0) return proj.indicatorConfluence.slice(0, 3).join(' • ')
    const v = result.visualRecognition
    if (!v || v.status === 'unavailable') return 'Leitura 100% Price Action (indicadores não reconhecidos na imagem)'
    const ea = v.emaAlignment
    const emaBits: string[] = []
    if (ea.ema20AboveEma50 != null) emaBits.push(ea.ema20AboveEma50 ? 'EMA20 > EMA50' : 'EMA20 < EMA50')
    if (ea.ema50AboveEma100 != null) emaBits.push(ea.ema50AboveEma100 ? 'EMA50 > EMA100' : 'EMA50 < EMA100')
    if (ea.priceAboveEma20 != null) emaBits.push(ea.priceAboveEma20 ? 'Preço acima da EMA20' : 'Preço abaixo da EMA20')
    return emaBits.length > 0 ? `EMAs: ${emaBits.join(' • ')}` : 'Leitura 100% Price Action (indicadores não reconhecidos na imagem)'
  })()
  const decisionReason = (() => {
    const rs = (proj?.reasoning ?? []).filter((r) => r && r.trim().length > 0)
    if (rs.length > 0) return rs.slice(0, 2).join(' ')
    return trendExplanation || result.consensus.aiSummary
  })()

  const rsiValue = (momentumSpecialist?.meta as any)?.rsi14
  const ema20 = (trendSpecialist?.meta as any)?.ema20
  const ema50 = (trendSpecialist?.meta as any)?.ema50
  const trendLabel = (trendSpecialist?.meta as any)?.trendLabel ?? result.trend
  const trendAgeLabel = (trendSpecialist?.meta as any)?.trendAgeLabel as string | undefined
  const trendAgeBars = (trendSpecialist?.meta as any)?.trendAgeBars as number | null | undefined
  const macroTrendLabel = (trendSpecialist?.meta as any)?.macroTrend?.label as string | undefined
  const microTrendLabel = (trendSpecialist?.meta as any)?.microTrend?.label as string | undefined
  const rsiSource = (momentumSpecialist?.meta as any)?.rsiSource as string | undefined
  const bbPercentB = (bollSpecialist?.meta as any)?.percentB

  function handleSave() {
    const entry: HistoryEntry = {
      id: createId(),
      createdAt: new Date().toISOString(),
      asset: assetName.trim(),
      signal: result.signal,
      confidence: result.confidence,
      trend: result.trend,
      support: result.support,
      resistance: result.resistance,
      riskReward: result.riskReward,
      outcome: 'pending',
      profitLossValue: '',
      notes: '',
      imageUrl,
      direction: result.direction,
      timeframe: result.timeframe,
      setupQuality: result.consensus.setupQuality,
      statisticalProbability: result.consensus.statisticalProbability,
      marketType: result.marketType,
      imageQuality: result.imageQuality,
      candlesDetected: result.extraction.candlesDetected,
      blockReasons: result.consensus.blockReasons,
      engineVersion: result.engineVersion,
    }
    onSaved(entry)
    setSaved(true)
    setSaveOpen(false)
  }

  const emaCondition = ema20 != null && ema50 != null
    ? (ema20 > ema50 ? 'EMA 20 acima da EMA 50' : ema20 < ema50 ? 'EMA 20 abaixo da EMA 50' : 'EMA 20 próxima da EMA 50')
    : 'EMAs indisponíveis'

  return (
    <div className="space-y-4">
      <div className="rounded-2xl overflow-hidden border border-border shadow-md">
        <div className="relative">
          <img alt="Gráfico analisado" className="w-full h-32 object-cover" src={imageUrl} />
          <div className="absolute inset-0 bg-background/30 flex items-end justify-between p-3 gap-2">
            <div className="flex flex-wrap items-center gap-1.5 bg-background/85 rounded-xl px-2.5 py-1.5 backdrop-blur-sm border border-border max-w-[75%]">
              {(() => {
                const modulesOk = result.specialists.filter((s) => s.status === 'ok').length;
                const modeLabel = result.recognitionMode === 'visual_only' ? ' • MODO VISUAL' : '';
                return (
                  <>
                    <span className="text-[10px] font-semibold text-muted-foreground">Motor local: ATIVO • v{result.engineVersion}</span>
                    <span className="text-[10px] text-muted-foreground/60">•</span>
                    <span className="text-[10px] font-semibold text-muted-foreground">{modulesOk} módulos ativos</span>
                    {modeLabel && <span className="text-[10px] text-muted-foreground">{modeLabel}</span>}
                  </>
                );
              })()}
            </div>
            <div className={`flex items-center gap-1.5 rounded-full px-2.5 py-1 backdrop-blur-sm ${result.consensus.blocked ? 'bg-destructive/90' : 'bg-secondary/90'}`}>
              {result.consensus.blocked ? <AlertTriangle className="w-3 h-3 text-destructive-foreground" aria-hidden="true" /> : <CircleCheck className="w-3 h-3 text-secondary-foreground" aria-hidden="true" />}
              <span className={`text-[11px] font-semibold ${result.consensus.blocked ? 'text-destructive-foreground' : 'text-secondary-foreground'}`}>
                {result.consensus.blocked ? 'Sem confluência (WAIT)' : 'Análise concluída'}
              </span>
            </div>
          </div>
        </div>
      </div>

      <div className="w-full space-y-4 animate-fade-in-up">
        {/* Main signal */}
        <div className={`rounded-2xl border-2 p-6 ${primaryTheme.border} ${primaryTheme.bg}`} style={{ boxShadow: primaryTheme.glow }}>
          {!signalRevealed && (
            <div className="mb-4 rounded-xl border border-primary/40 bg-primary/10 p-4 text-center">
              <p className="text-xs font-bold tracking-wider text-primary uppercase">Análise concluída • confirmação final</p>
              <p className="text-4xl font-black text-foreground mt-2">{revealCountdown}s</p>
              <p className="text-[11px] text-muted-foreground mt-2">Aguardando contagem para revelar o sinal (base: motor local)...</p>
            </div>
          )}
          <div className="flex items-start justify-between mb-4 gap-3 flex-wrap">
            <div className="flex items-center gap-3 min-w-0">
              <div className={`p-3 rounded-xl border shrink-0 ${primaryTheme.softBg} ${primaryTheme.softBorder}`}>
                <SignalIcon className={`w-7 h-7 ${primaryTheme.text}`} aria-hidden="true" />
              </div>
              <div className="min-w-0">
                <p className="text-xs text-muted-foreground font-medium tracking-wider uppercase">Previsão do próximo candle • Price Action + Confluência</p>
                <h2 className={`text-2xl sm:text-3xl font-black tracking-wide leading-tight ${primaryTheme.text}`}>{signalRevealed ? primaryHighlight : '...'}</h2>
                <p className="text-sm font-semibold text-foreground mt-1">{signalRevealed ? primaryTriggerLabel : 'AGUARDANDO CONFIRMAÇÃO'}</p>
                <div className="flex flex-wrap items-center gap-1.5 mt-1.5 text-[10px]">
                  <span className={`px-2 py-0.5 rounded-full border font-semibold ${primaryTheme.softBorder} ${primaryTheme.softBg} ${primaryTheme.text}`}>Entrada: {entryTiming}</span>
                  {primaryZone && (
                    <span className="px-2 py-0.5 rounded-full border border-border bg-background/50 text-muted-foreground">
                      Zona: <span className="text-foreground font-medium">{primaryZone.label}</span>
                    </span>
                  )}
                  {proj?.triggerConfirmed && (
                    <span className="px-2 py-0.5 rounded-full border border-secondary/40 bg-secondary/10 text-secondary font-semibold">Gatilho confirmado</span>
                  )}
                  {proj?.stagnation && (
                    <span className="px-2 py-0.5 rounded-full border border-amber-500/40 bg-amber-500/10 text-amber-500 font-semibold">Estagnação</span>
                  )}
                </div>
              </div>
            </div>
            <div className="flex items-center gap-3">
              <div className="rounded-xl border border-border bg-background/50 p-1.5">
                <NextCandleGlyph direction={primaryDir === 'CALL' || primaryDir === 'PUT' ? primaryDir : 'WAIT'} ohlc={primaryOHLC} width={56} height={76} />
              </div>
              <div className="text-right">
                <p className="text-xs text-muted-foreground mb-1">Confiança da leitura</p>
                <div className="flex items-center gap-1.5 justify-end">
                  <div className="w-20 h-2 bg-muted rounded-full overflow-hidden">
                    <div className={`h-full rounded-full transition-all ${primaryTheme.bar}`} style={{ width: `${Math.max(0, Math.min(100, primaryConfidence))}%` }} />
                  </div>
                  <span className={`text-2xl font-black ${primaryTheme.text}`}>{primaryConfidence}%</span>
                </div>
                <p className={`text-[10px] font-bold mt-1 ${primaryConfidenceLevelClass}`}>Nível de confiança: {primaryConfidenceLevel}</p>
                <p className="text-[10px] text-muted-foreground mt-0.5">Força: {proj?.magnitude ?? 'N/D'} • Não é garantia de acerto</p>
                <p className="text-[10px] text-muted-foreground">Consenso do motor: {result.direction} ({result.consensus.setupQuality}/100)</p>
              </div>
            </div>
          </div>

          {/* Tendência & Diagnóstico Técnico */}
          <div className="mb-4 rounded-xl border border-border bg-background/50 p-3 space-y-2.5">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div className="flex items-center gap-2">
                <Activity className="w-4 h-4 text-primary" aria-hidden="true" />
                <p className="text-[11px] font-bold uppercase tracking-wider text-foreground">Tendência & Diagnóstico Técnico</p>
              </div>
              <span className="text-[10px] text-muted-foreground">{result.timeframe === 'UNKNOWN' ? 'TF não identificado' : result.timeframe}</span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px]">
              <div className={`rounded-lg border p-2 ${trendTheme.border} ${trendTheme.bg}`}>
                <p className="text-[9px] font-bold uppercase tracking-wider text-muted-foreground">Tendência Macro</p>
                <p className={`text-sm font-black tracking-wide ${trendTheme.text}`}>{trendArrow} {result.trend} → {trendProbable}</p>
                {trendExplanation && <p className="text-[10px] text-muted-foreground mt-1 leading-relaxed">{trendExplanation}</p>}
              </div>
              <div className="rounded-lg border border-border bg-muted/20 p-2">
                <p className="text-[9px] font-bold uppercase tracking-wider text-muted-foreground">Estrutura & Price Action</p>
                <p className="text-foreground font-medium">S/R: {supportDisplay} / {resistanceDisplay}</p>
                {(supplyZone || demandZone) && (
                  <p className="text-muted-foreground mt-0.5">
                    {supplyZone ? `Supply: ${supplyZone.label}` : ''}{supplyZone && demandZone ? ' • ' : ''}{demandZone ? `Demand: ${demandZone.label}` : ''}
                  </p>
                )}
                {chartFigures.length > 0 && (
                  <p className="text-muted-foreground mt-0.5">Figuras: {chartFigures.slice(0, 2).map((f) => `${f.name} (${f.direction}${f.confirmed === false ? ', em formação' : ''})`).join(' • ')}</p>
                )}
              </div>
              <div className="rounded-lg border border-border bg-muted/20 p-2">
                <p className="text-[9px] font-bold uppercase tracking-wider text-muted-foreground">Padrão de Candle</p>
                <p className="font-semibold text-foreground">{patternName}</p>
                {patternWhy && <p className="text-[10px] text-muted-foreground mt-0.5 leading-relaxed">{patternWhy}</p>}
              </div>
              <div className="rounded-lg border border-border bg-muted/20 p-2">
                <p className="text-[9px] font-bold uppercase tracking-wider text-muted-foreground">Indicadores</p>
                <p className="text-foreground/90 leading-relaxed">{indicatorSummary}</p>
                {primaryZone && (
                  <p className="text-[10px] text-muted-foreground mt-0.5">Zona acionada: {primaryZone.label}</p>
                )}
              </div>
            </div>
            <div className="rounded-lg border border-primary/25 bg-primary/5 p-2">
              <p className="text-[9px] font-bold uppercase tracking-wider text-primary">Motivo da decisão</p>
              <p className="text-[11px] text-foreground/90 leading-relaxed">{decisionReason}</p>
            </div>
          </div>

          {result.consensus.statisticalProbability !== null && (
            <div className="mb-3 rounded-xl border border-border bg-background/40 px-3 py-2">
              <p className="text-[11px] text-muted-foreground">
                <span className="font-semibold text-foreground">Probabilidade estatística (modelo local):</span>{' '}
                {(result.consensus.statisticalProbability * 100).toFixed(1)}% — depende de treino/dados históricos e não garante resultado.
              </p>
            </div>
          )}

          <div className="grid grid-cols-3 gap-3">
            <div className="bg-background/50 rounded-xl p-3 border border-border text-center">
              <Activity className="w-4 h-4 mx-auto mb-1 text-muted-foreground" aria-hidden="true" />
              <p className="text-[10px] text-muted-foreground uppercase tracking-wider">Tendência</p>
              <p className="text-sm font-bold text-foreground mt-0.5">{result.trend}</p>
            </div>
            <div className="bg-background/50 rounded-xl p-3 border border-border text-center">
              <Shield className="w-4 h-4 mx-auto mb-1 text-muted-foreground" aria-hidden="true" />
              <p className="text-[10px] text-muted-foreground uppercase tracking-wider">Suporte{supportDisplay.includes('Zona relativa') ? ' (zona rel.)' : ''}</p>
              <p className={`font-bold text-foreground mt-0.5 ${supportDisplay.includes('Zona relativa') ? 'text-[11px] leading-tight break-words' : 'text-sm truncate'}`} title={supportDisplay}>{supportDisplay}</p>
            </div>
            <div className="bg-background/50 rounded-xl p-3 border border-border text-center">
              <Target className="w-4 h-4 mx-auto mb-1 text-muted-foreground" aria-hidden="true" />
              <p className="text-[10px] text-muted-foreground uppercase tracking-wider">Resistência{resistanceDisplay.includes('Zona relativa') ? ' (zona rel.)' : ''}</p>
              <p className={`font-bold text-foreground mt-0.5 ${resistanceDisplay.includes('Zona relativa') ? 'text-[11px] leading-tight break-words' : 'text-sm truncate'}`} title={resistanceDisplay}>{resistanceDisplay}</p>
            </div>
          </div>

          <div className="mt-3 flex items-center justify-between gap-3 flex-wrap">
            <div className="flex items-center gap-1.5 text-xs">
              {result.breakout ? (
                <>
                  <AlertTriangle className="w-3.5 h-3.5 text-primary" aria-hidden="true" />
                  <span className="text-primary font-semibold">Rompimento/falso rompimento detectado</span>
                </>
              ) : (
                <>
                  <Activity className="w-3.5 h-3.5 text-muted-foreground" aria-hidden="true" />
                  <span className="text-muted-foreground font-semibold">Sem rompimento confirmado</span>
                </>
              )}
            </div>
            <div className="ml-auto flex items-center gap-1.5 text-xs">
              <BarChart3 className="w-3.5 h-3.5 text-muted-foreground" aria-hidden="true" />
              <span className="text-muted-foreground">Risco/Retorno:</span>
              <span className="font-bold text-foreground">{result.riskReward}</span>
            </div>
          </div>

          <div className="mt-3 grid grid-cols-3 gap-2">
            <div className="bg-background/50 rounded-xl p-2.5 border border-border text-center">
              <p className="text-[10px] text-muted-foreground uppercase tracking-wider">Velocidade</p>
              <p className={`text-sm font-bold mt-0.5 ${result.consensus.signalSpeed === 'RAPIDO' ? 'text-secondary' : result.consensus.signalSpeed === 'MODERADO' ? 'text-primary' : 'text-muted-foreground'}`}>{result.consensus.signalSpeed}</p>
            </div>
            <div className="bg-background/50 rounded-xl p-2.5 border border-border text-center">
              <p className="text-[10px] text-muted-foreground uppercase tracking-wider">Qualidade/Oportunidade do setup (heurística)</p>
              <p className={`text-sm font-bold mt-0.5 ${qualityColor(result.consensus.opportunityScore)}`}>{result.consensus.opportunityScore}/100</p>
              <p className="text-[9px] text-muted-foreground mt-0.5 leading-tight">Heurístico • não é probabilidade de acerto</p>
            </div>
            <div className="bg-background/50 rounded-xl p-2.5 border border-border text-center">
              <p className="text-[10px] text-muted-foreground uppercase tracking-wider">Expiração (faixa)</p>
              <p className="text-sm font-bold mt-0.5 text-foreground">{result.consensus.expirationMinutes ? `${result.consensus.expirationMinutes}-${result.consensus.expirationMinutes + (result.timeframe === 'M5' ? 5 : result.timeframe === 'M15' ? 15 : 1)} min` : (result.consensus.expirationSuggestion ? 'Faixa' : 'N/D')}</p>
              <p className="text-[9px] text-muted-foreground mt-0.5 leading-tight">Depende do TF/confirmação</p>
            </div>
          </div>

          {signalRevealed && primaryDir !== 'WAIT' && (
            <div className={`mt-3 rounded-xl border px-3 py-2 ${primaryTheme.softBorder} ${primaryTheme.softBg}`}>
              <p className="text-[10px] text-muted-foreground uppercase tracking-wider">Entrada recomendada ({primaryDir})</p>
              <p className={`text-sm font-bold ${primaryTheme.text}`}>{entryTimingHeadline}</p>
              <p className="text-[10px] text-muted-foreground mt-1">{entryTimingDetail} Expiração sugerida: {result.consensus.expirationSuggestion ?? (result.consensus.expirationMinutes ? `${result.consensus.expirationMinutes} min` : 'sem referência para o TF')}.</p>
            </div>
          )}

          <div className="mt-3 rounded-xl border border-border bg-background/40 px-3 py-2">
            <p className="text-[11px] text-muted-foreground"><span className="font-semibold text-foreground">Resumo do motor local:</span> {result.consensus.aiSummary}</p>
          </div>

          {result.nextCandleProjection && (
            <div className="mt-3 rounded-xl border border-primary/30 bg-primary/5 p-3">
              <div className="flex items-center justify-between gap-2 mb-2">
                <p className="text-[10px] font-bold tracking-wider uppercase text-primary">Detalhes da projeção do próximo candle (score heurístico)</p>
                <span className={`text-[10px] font-bold px-2 py-0.5 rounded border ${result.nextCandleProjection.direction === 'CALL' ? 'bg-secondary/15 text-secondary border-secondary/40' : result.nextCandleProjection.direction === 'PUT' ? 'bg-destructive/15 text-destructive border-destructive/40' : 'bg-muted text-muted-foreground border-border'}`}>
                  {result.nextCandleProjection.direction} • {result.nextCandleProjection.confidence}% ({result.nextCandleProjection.confidenceRange?.min ?? '?'}-{result.nextCandleProjection.confidenceRange?.max ?? '?'}%)
                </span>
              </div>
              <p className="text-[10px] text-muted-foreground mb-2">Viés: <span className="font-semibold text-foreground">{result.nextCandleProjection.bias ?? result.nextCandleProjection.direction}</span> • Gatilho acionável: <span className="font-semibold text-foreground">{result.nextCandleProjection.triggerConfirmed ? 'SIM' : 'NÃO (aguardar)'}</span> • Não é probabilidade real calibrada.</p>
              <div className="grid grid-cols-3 gap-2 text-center">
                <div className="rounded-lg bg-background/50 border border-border p-2">
                  <p className="text-[10px] text-muted-foreground">Score alta (heur.)</p>
                  <p className="text-sm font-black text-secondary">{result.nextCandleProjection.scenarios.bull.probability.toFixed(1)}%</p>
                </div>
                <div className="rounded-lg bg-background/50 border border-border p-2">
                  <p className="text-[10px] text-muted-foreground">Score neutro (heur.)</p>
                  <p className="text-sm font-black text-foreground/70">{result.nextCandleProjection.scenarios.neutral.probability.toFixed(1)}%</p>
                </div>
                <div className="rounded-lg bg-background/50 border border-border p-2">
                  <p className="text-[10px] text-muted-foreground">Score baixa (heur.)</p>
                  <p className="text-sm font-black text-destructive">{result.nextCandleProjection.scenarios.bear.probability.toFixed(1)}%</p>
                </div>
              </div>
              <p className="text-[11px] text-muted-foreground mt-2 leading-relaxed">
                Força: <span className="font-semibold text-foreground">{result.nextCandleProjection.magnitude}</span>
                {' • '}Cor provável: <span className="font-semibold text-foreground">{result.nextCandleProjection.projectedColor === 'green' ? 'Verde' : result.nextCandleProjection.projectedColor === 'red' ? 'Vermelha' : 'Neutra'}</span>
              </p>
            </div>
          )}
        </div>

        {/* Key metrics */}
        <div className="bg-card rounded-2xl border border-border p-4">
          <div className="flex items-center gap-2 mb-3">
            <Brain className="w-4 h-4 text-primary" aria-hidden="true" />
            <h3 className="text-sm font-bold text-foreground">Leitura do motor</h3>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <Metric label="Qualidade da imagem" value={`${result.imageQuality}%`} tone={qualityColor(result.imageQuality)} />
            <Metric label="Timeframe" value={result.timeframe === 'UNKNOWN' ? 'Não identificado' : result.timeframe} />
            <Metric label="Candles detectados" value={String(result.extraction.candlesDetected)} />
            <Metric label="Escala" value={result.extraction.scale === 'pixel-normalized' ? 'Normalizada (visual)' : 'Eixo estimado'} />
            <Metric label="Tendência" value={String(trendLabel)} />
            <Metric label="Tendência provável" value={trendProbable} />
            <Metric label="Gatilho principal" value={primaryTriggerLabel} />
            <Metric label="Momento de entrada" value={entryTiming} />
            <Metric label="Condição EMAs" value={emaCondition} />
            <Metric label="Macro tendência" value={macroTrendLabel ?? 'N/D'} />
            <Metric label="Micro tendência" value={microTrendLabel ?? 'N/D'} />
            <Metric label="Maturidade tendência" value={trendAgeLabel ? `${trendAgeLabel.charAt(0).toUpperCase() + trendAgeLabel.slice(1)}${typeof trendAgeBars === 'number' ? ` (${trendAgeBars}b)` : ''}` : 'N/D'} tone={trendAgeLabel === 'exausta' ? 'text-primary' : trendAgeLabel === 'jovem' ? 'text-secondary' : undefined} />
            <Metric label="RSI (14)" value={typeof rsiValue === 'number' ? rsiValue.toFixed(2) : 'N/D'} />
            <Metric label="Fonte RSI" value={rsiSource === 'both' ? 'Calculado + Visual' : rsiSource === 'calculated' ? 'Calculado' : rsiSource === 'visual' ? 'Visual confirmado' : 'N/D'} />
            <Metric label="Bollinger %B" value={typeof bbPercentB === 'number' ? bbPercentB.toFixed(3) : 'N/D'} />
            <Metric label="Price Action" value={paSpecialist?.direction ?? 'N/D'} />
            <Metric label="Estrutura" value={structureSpecialist?.direction ?? 'N/D'} />
            <Metric label="Próximo candle" value={result.nextCandleProjection ? `${result.nextCandleProjection.direction} (${result.nextCandleProjection.confidence}%)` : (result.consensus.nextCandleDirection ? `${result.consensus.nextCandleDirection} (${result.consensus.nextCandleConfidence ?? 0}%)` : 'N/D')} />
            <Metric label="Força próxima vela" value={result.nextCandleProjection?.magnitude ?? 'N/D'} />
            <Metric label="Versão motor / schema" value={`v${result.engineVersion} / ${result.schemaVersion}`} />
            <Metric label="Perfil de execução" value={(result.executionProfile || 'completo').toUpperCase()} />
          </div>
        </div>

        {/* Entry/expiration */}
        <div className="bg-card rounded-2xl border border-border p-4">
          <div className="flex items-center gap-2 mb-3">
            <Clock className="w-4 h-4 text-primary" aria-hidden="true" />
            <h3 className="text-sm font-bold text-foreground">Entrada e Expiração</h3>
          </div>
          {signalRevealed && primaryDir !== 'WAIT' && (
            <div className={`p-4 rounded-xl border-2 mb-3 ${primaryTheme.softBorder} ${primaryTheme.softBg}`}>
              <p className="text-[10px] font-bold text-muted-foreground uppercase tracking-wider">Entrada recomendada ({primaryDir})</p>
              <p className={`text-2xl font-black mt-1 tracking-wide ${primaryTheme.text}`}>{entryTimingHeadline}</p>
              <p className="text-[11px] text-muted-foreground mt-1">{entryTimingDetail}</p>
              {result.consensus.entryTimeBasis && <p className="text-[11px] text-muted-foreground mt-1 leading-relaxed">{result.consensus.entryTimeBasis}</p>}
            </div>
          )}

          <div className={`p-3 rounded-xl border-2 mb-3 ${theme.softBorder} ${theme.softBg}`}>
            <p className="text-[10px] font-bold text-muted-foreground uppercase tracking-wider">Janela de entrada</p>
            <p className={`text-sm font-semibold mt-1 ${theme.text}`}>
              {result.consensus.entryWindow ?? 'Sem janela de entrada validada (WAIT).'}
            </p>
          </div>
          <div className="grid grid-cols-2 gap-2 mb-3">
            <div className="rounded-xl border border-border bg-background/40 p-3">
              <p className="text-[10px] text-muted-foreground uppercase tracking-wider">Expiração recomendada (faixa)</p>
              <p className="text-base font-black text-foreground mt-1">{result.consensus.expirationSuggestion ?? (result.consensus.expirationMinutes ? `${result.consensus.expirationMinutes}-${result.consensus.expirationMinutes + 1} min` : '-')}</p>
              <p className="text-[11px] text-muted-foreground mt-1">Dependente do timeframe e confirmação do candle.</p>
            </div>
            <div className="rounded-xl border border-border bg-background/40 p-3">
              <p className="text-[10px] text-muted-foreground uppercase tracking-wider">Alternativa</p>
              <p className="text-sm font-bold text-foreground mt-1">{result.consensus.expirationAlt ?? '-'}</p>
              <p className="text-[11px] text-muted-foreground mt-1">Ajuste conforme confirmação</p>
            </div>
          </div>
          <div className="space-y-2 text-xs text-muted-foreground">
            <p><span className="font-semibold text-foreground">Horário da análise (Brasília):</span> {result.entryTime}</p>
            <p className="leading-relaxed">{result.consensus.expirationBasis ?? 'Sem base validada para sugerir expiração automaticamente.'}</p>
          </div>
        </div>

        {/* Why WAIT? (31.6) */}
        {(() => {
          const dir = result.direction;
          const action = result.diagnostics?.recommendedAction;
          const isWaitLike = dir === 'WAIT' || action === 'WAIT_CONFIRMATION' || action === 'NO_TRADE' || result.consensus.noTrade;
          if (!isWaitLike) return null;
          const checklist = result.consensus.confirmationChecklist || [];
          const pending = checklist.filter((c) => !c.ok);
          const criticalPending = pending.filter((c) => c.critical);
          const title = action === 'NO_TRADE' ? 'Por que NÃO OPERAR?' : 'Por que WAIT / aguardar confirmação?';
          return (
            <div className="rounded-2xl border border-amber-500/30 bg-amber-500/5 p-4 space-y-3">
              <div className="flex items-center gap-2 flex-wrap">
                <AlertTriangle className="w-4 h-4 text-amber-500" aria-hidden="true" />
                <h3 className="text-sm font-bold text-foreground">{title}</h3>
                <span className="text-[9px] font-bold px-1.5 py-0.5 rounded border border-amber-500/30 text-amber-500">MODO EXPLICAÇÃO</span>
              </div>
              <p className="text-xs text-muted-foreground leading-relaxed">
                O sistema bloqueou a entrada porque a evidência atual não é suficiente ou segura. Isso é comportamento esperado para reduzir falso sinal.
              </p>
              {result.consensus.blockReasons.length > 0 && (
                <div className="space-y-1">
                  <p className="text-[11px] font-semibold text-foreground">Bloqueios detectados</p>
                  <ul className="space-y-1">
                    {result.consensus.blockReasons.slice(0, 8).map((reason, i) => (
                      <li key={i} className="text-xs text-muted-foreground flex items-start gap-2">
                        <span className="text-amber-500 mt-0.5">•</span>
                        <span>{reason}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              {checklist.length > 0 && (
                <div className="space-y-1.5">
                  <p className="text-[11px] font-semibold text-foreground">Checklist de confirmação ({checklist.filter(c=>c.ok).length}/{checklist.length} ok)</p>
                  <div className="space-y-1">
                    {checklist.map((item) => (
                      <div key={item.id} className="flex items-start gap-2 text-xs">
                        {item.ok ? <CheckCircle2 className="w-3.5 h-3.5 text-secondary mt-0.5 shrink-0" /> : <XCircle className="w-3.5 h-3.5 text-destructive mt-0.5 shrink-0" />}
                        <div className="min-w-0">
                          <p className={item.ok ? 'text-muted-foreground' : 'text-foreground'}>
                            {item.label}{item.critical ? <span className="text-[10px] text-destructive"> (crítico)</span> : null}
                          </p>
                          {!item.ok && <p className="text-[10px] text-muted-foreground leading-relaxed">{item.detail}</p>}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
              <div className="rounded-xl border border-border bg-background/40 p-3">
                <p className="text-[11px] font-semibold text-foreground mb-1">O que esperar antes de considerar entrada</p>
                <ul className="space-y-1 text-[11px] text-muted-foreground">
                  {criticalPending.length > 0 ? (
                    <li>• Resolver primeiro os itens críticos pendentes: {criticalPending.slice(0, 3).map(c => c.label).join('; ')}.</li>
                  ) : (
                    <li>• Não há pendência crítica única; aguarde confluência mais clara e candle de confirmação.</li>
                  )}
                  <li>• Aguarde fechamento do candle atual e confirmação no próximo candle.</li>
                  <li>• Se o contexto continuar lateral/choppy ou conflitivo, continue em WAIT (não force operação).</li>
                </ul>
              </div>
            </div>
          );
        })()}

        {/* Block reasons */}
        {result.consensus.blockReasons.length > 0 && (
          <div className="rounded-2xl border border-primary/30 bg-primary/5 p-4">
            <div className="flex items-center gap-2 mb-2">
              <AlertTriangle className="w-4 h-4 text-primary" aria-hidden="true" />
              <h3 className="text-sm font-bold text-foreground">Motivos de bloqueio / cautela</h3>
            </div>
            <ul className="space-y-1.5">
              {result.consensus.blockReasons.map((reason, i) => (
                <li key={i} className="text-xs text-muted-foreground flex items-start gap-2">
                  <span className="text-primary mt-0.5">•</span>
                  <span>{reason}</span>
                </li>
              ))}
            </ul>
          </div>
        )}

        {/* Tabs */}
        <div className="flex gap-1 bg-muted/50 rounded-xl p-1 border border-border overflow-x-auto">
          {([
            { key: 'resumo', label: 'Resumo' },
            { key: 'proximo', label: 'Próximo Candle' },
            { key: 'reconhecimento', label: 'Cores/Indicadores' },
            { key: 'especialistas', label: 'Especialistas' },
            { key: 'padroes', label: 'Padrões' },
            { key: 'indicadores', label: 'Indicadores' },
          ] as { key: Tab; label: string }[]).map((t) => (
            <button
              key={t.key}
              onClick={() => setTab(t.key)}
              className={`flex-1 min-w-[88px] text-xs font-semibold py-2 rounded-lg transition-all ${
                tab === t.key
                  ? 'bg-card text-foreground shadow-sm border border-border'
                  : 'text-muted-foreground hover:text-foreground'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        {tab === 'resumo' && (
          <div className="bg-card rounded-2xl border border-border p-5 space-y-3 animate-fade-in-up">
            <div className="flex items-center gap-2 mb-2">
              <Activity className="w-4 h-4 text-primary" aria-hidden="true" />
              <h3 className="text-sm font-bold text-foreground">Resumo da decisão</h3>
            </div>
            <p className="text-sm text-muted-foreground leading-relaxed">{result.summary}</p>
            <div className={`flex items-start gap-2 mt-2 p-3 rounded-xl border ${theme.softBorder} ${theme.softBg}`}>
              <CircleCheck className={`w-4 h-4 mt-0.5 shrink-0 ${theme.text}`} aria-hidden="true" />
              <p className={`text-xs font-medium ${theme.text}`}>{result.summaryNote}</p>
            </div>

            <div className="pt-2 space-y-2">
              <p className="text-[11px] font-semibold text-foreground">Motivo do consenso (motor local / especialistas)</p>
              <ul className="space-y-1.5">
                {result.consensus.reasons.slice(0, 12).map((r, i) => (
                  <li key={i} className={`text-xs flex items-start gap-2 ${r.startsWith('Composição do score') ? 'text-foreground/90 font-medium' : 'text-muted-foreground'}`}>
                    <span className="text-primary mt-0.5">•</span>
                    <span>{r}</span>
                  </li>
                ))}
              </ul>
            </div>

            {result.consensus.conflicts.length > 0 && (
              <div className="pt-2 space-y-2">
                <p className="text-[11px] font-semibold text-foreground">Conflitos detectados</p>
                {result.consensus.conflicts.map((c, i) => (
                  <p key={i} className="text-xs text-muted-foreground">{c}</p>
                ))}
              </div>
            )}

            {result.consensus.audit && (
              <div className="pt-2 space-y-3">
                <p className="text-[11px] font-semibold text-foreground">Matriz de decisão auditável</p>
                <div className="grid grid-cols-2 gap-2">
                  <Metric label="Modo" value={result.consensus.audit.mode} />
                  <Metric label="Famílias (suporte/mín.)" value={`${result.consensus.audit.independentSupportCount}/${result.consensus.audit.minFamiliesRequired}`} tone={result.consensus.audit.independentSupportCount >= result.consensus.audit.minFamiliesRequired ? 'text-secondary' : 'text-primary'} />
                  <Metric label="R/R" value={result.consensus.audit.rrRatio != null ? `1:${result.consensus.audit.rrRatio.toFixed(2)}` : 'N/D'} tone={result.consensus.audit.rrRatio != null && result.consensus.audit.rrRatio < result.consensus.audit.rrMin ? 'text-destructive' : undefined} />
                  <Metric label="Gap de score" value={result.consensus.audit.scoreGap.toFixed(2)} />
                </div>
                <div className="rounded-xl border border-border bg-background/40 p-3">
                  <p className="text-[10px] font-semibold text-foreground mb-2">Score por família (independente)</p>
                  <div className="space-y-1.5">
                    {result.consensus.audit.familyScores.map((f) => (
                      <div key={f.family} className="flex items-center justify-between gap-2 text-[11px]">
                        <span className="text-muted-foreground capitalize">{f.family}</span>
                        <div className="flex items-center gap-2">
                          <span className={`font-semibold ${f.direction === 'CALL' ? 'text-secondary' : f.direction === 'PUT' ? 'text-destructive' : 'text-muted-foreground'}`}>{f.direction}</span>
                          <span className="text-foreground font-mono">{f.weightedScore >= 0 ? '+' : ''}{f.weightedScore.toFixed(2)}</span>
                          <span className="text-[10px] text-muted-foreground">({f.activeSpecialists.length || 0})</span>
                        </div>
                      </div>
                    ))}
                  </div>
                  <p className="text-[10px] text-muted-foreground mt-2">Obs.: indicadores de momentum contam como 1 família (redundância descontada).</p>
                </div>
                {result.consensus.audit.capsApplied.length > 0 && (
                  <div className="rounded-xl border border-primary/30 bg-primary/5 p-3">
                    <p className="text-[10px] font-semibold text-foreground mb-1">Caps aplicados</p>
                    <ul className="space-y-1">
                      {result.consensus.audit.capsApplied.map((c, i) => (
                        <li key={i} className="text-[11px] text-muted-foreground">• {c.code}: máx {c.maxScore} — {c.reason}</li>
                      ))}
                    </ul>
                  </div>
                )}
                <div className="rounded-xl border border-border bg-background/40 p-3">
                  <p className="text-[10px] font-semibold text-foreground mb-1">Motivo final</p>
                  <p className="text-[11px] text-muted-foreground">{result.consensus.audit.finalReason}</p>
                </div>
              </div>
            )}

            {result.diagnostics && (
              <div className="pt-2 space-y-3">
                <p className="text-[11px] font-semibold text-foreground">Diagnóstico do mercado (motor local)</p>
                <div className="grid grid-cols-2 gap-2">
                  <Metric label="Estado do mercado" value={result.diagnostics.marketState} />
                  <Metric label="Tendência" value={result.diagnostics.trendState} />
                  <Metric label="Pressão compradora" value={result.diagnostics.buyerPressure} />
                  <Metric label="Pressão vendedora" value={result.diagnostics.sellerPressure} />
                  <Metric label="RSI" value={result.diagnostics.rsiState} />
                  <Metric label="EMAs" value={result.diagnostics.emaState} />
                  <Metric label="Bollinger" value={result.diagnostics.bbState} />
                  <Metric label="Ação recomendada" value={result.diagnostics.recommendedAction === 'NO_TRADE' ? 'NÃO OPERAR' : result.diagnostics.recommendedAction === 'WAIT_CONFIRMATION' ? 'AGUARDAR CONFIRMAÇÃO' : result.diagnostics.recommendedAction} tone={result.diagnostics.recommendedAction === 'CALL' ? 'text-secondary' : result.diagnostics.recommendedAction === 'PUT' ? 'text-destructive' : 'text-primary'} />
                </div>
                <div className="rounded-xl border border-border bg-background/40 p-3">
                  <p className="text-[11px] text-muted-foreground leading-relaxed">
                    <span className="font-semibold text-foreground">Explicação do motor local: </span>
                    {result.diagnostics.explanation}
                  </p>
                </div>
              </div>
            )}

            {result.confluence && (
              <div className="pt-2 space-y-2">
                <p className="text-[11px] font-semibold text-foreground">Confluência e força</p>
                <div className="grid grid-cols-3 gap-2">
                  <div className="rounded-xl border border-secondary/30 bg-secondary/10 p-2.5 text-center">
                    <p className="text-[10px] text-muted-foreground uppercase tracking-wider">Força compradora</p>
                    <p className="text-lg font-black text-secondary">{result.confluence.buyStrength}%</p>
                  </div>
                  <div className="rounded-xl border border-border bg-background/40 p-2.5 text-center">
                    <p className="text-[10px] text-muted-foreground uppercase tracking-wider">Confluência</p>
                    <p className={`text-lg font-black ${result.confluence.label === 'ALTA' ? 'text-secondary' : result.confluence.label === 'MEDIA' ? 'text-primary' : 'text-destructive'}`}>{result.confluence.score}/100</p>
                    <p className="text-[10px] text-muted-foreground">{result.confluence.label}</p>
                  </div>
                  <div className="rounded-xl border border-destructive/30 bg-destructive/10 p-2.5 text-center">
                    <p className="text-[10px] text-muted-foreground uppercase tracking-wider">Força vendedora</p>
                    <p className="text-lg font-black text-destructive">{result.confluence.sellStrength}%</p>
                  </div>
                </div>
                {(result.consensus.confirmationChecklist && result.consensus.confirmationChecklist.length > 0) && (
                  <div className="rounded-xl border border-border bg-background/40 p-3 space-y-2">
                    <p className="text-[11px] font-semibold text-foreground">Checklist de confirmação (antes de operar)</p>
                    <div className="space-y-1.5">
                      {result.consensus.confirmationChecklist.map((item) => (
                        <div key={item.id} className="flex items-start gap-2 text-xs">
                          {item.ok ? <CheckCircle2 className="w-3.5 h-3.5 text-secondary mt-0.5 shrink-0" /> : <XCircle className="w-3.5 h-3.5 text-destructive mt-0.5 shrink-0" />}
                          <div className="min-w-0">
                            <p className={item.ok ? 'text-foreground/90' : 'text-destructive font-medium'}>
                              {item.label}{item.critical ? <span className="text-[10px] text-muted-foreground"> (crítico)</span> : null}
                            </p>
                            <p className="text-[10px] text-muted-foreground leading-relaxed">{item.detail}</p>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {result.consensus.riskItems && result.consensus.riskItems.length > 0 && (
                  <div className="rounded-xl border border-primary/20 bg-primary/5 p-3 space-y-2">
                    <p className="text-[11px] font-semibold text-foreground">Riscos por tipo (taxonomia padronizada)</p>
                    {(['RISCO_DADO', 'RISCO_MERCADO', 'RISCO_CONFLITO', 'RISCO_EXECUCAO'] as const).map((cat) => {
                      const items = (result.consensus.riskItems || []).filter((r) => r.type === cat)
                      if (items.length === 0) return null
                      const label = cat === 'RISCO_DADO' ? 'Risco de Dados' : cat === 'RISCO_MERCADO' ? 'Risco de Mercado' : cat === 'RISCO_CONFLITO' ? 'Risco de Conflito' : 'Risco de Execução'
                      return (
                        <div key={cat} className="rounded-lg border border-border/60 bg-background/40 p-2">
                          <p className="text-[10px] font-semibold text-foreground mb-1">{label}</p>
                          <ul className="space-y-1">
                            {items.slice(0, 6).map((r, i) => (
                              <li key={i} className="text-[11px] text-muted-foreground flex items-start gap-2">
                                <span className={`mt-0.5 font-semibold ${r.severity === 'BLOQUEIA' ? 'text-destructive' : r.severity === 'ALERTA' ? 'text-primary' : 'text-muted-foreground'}`}>[{r.severity}]</span>
                                <span>{r.message}</span>
                              </li>
                            ))}
                          </ul>
                        </div>
                      )
                    })}
                    <p className="text-[10px] text-muted-foreground">Perfil de risco ativo: <span className="font-semibold text-foreground">{result.consensus.riskProfile ?? 'conservador'}</span></p>
                  </div>
                )}

                {result.confluence.riskFlags.length > 0 && (!result.consensus.riskItems || result.consensus.riskItems.length === 0) && (
                  <div className="rounded-xl border border-primary/20 bg-primary/5 p-3">
                    <p className="text-[11px] font-semibold text-foreground mb-1">Riscos / pontos de atenção</p>
                    <ul className="space-y-1">
                      {result.confluence.riskFlags.slice(0, 6).map((r, i) => (
                        <li key={i} className="text-xs text-muted-foreground flex items-start gap-2"><span className="text-primary mt-0.5">•</span><span>{r}</span></li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            )}

            {result.dataIntegrity && (
              <div className="pt-2 space-y-2">
                <p className="text-[11px] font-semibold text-foreground">Integridade dos dados</p>
                <div className="grid grid-cols-2 gap-2">
                  <Metric label="Status" value={result.dataIntegrity.status.toUpperCase()} tone={result.dataIntegrity.status === 'ok' ? 'text-secondary' : result.dataIntegrity.status === 'warning' ? 'text-primary' : 'text-destructive'} />
                  <Metric label="Score integridade" value={`${result.dataIntegrity.score}/100`} tone={qualityColor(result.dataIntegrity.score)} />
                  <Metric label="Ação recomendada" value={result.dataIntegrity.recommendedAction || 'N/D'} tone={result.dataIntegrity.recommendedAction === 'NO_TRADE' ? 'text-destructive' : result.dataIntegrity.recommendedAction === 'TRADE_COM_CAUTELA' ? 'text-primary' : 'text-secondary'} />
                  <Metric label="Classe dos dados" value={(result.dataIntegrity.dataClass || 'N/D').toUpperCase()} tone={result.dataIntegrity.dataClass === 'corrompido' ? 'text-destructive' : result.dataIntegrity.dataClass === 'insuficiente' ? 'text-primary' : 'text-secondary'} />
                </div>
                {(result.dataIntegrity.severitySummary) && (
                  <div className="flex flex-wrap gap-2 text-[10px]">
                    <span className="px-2 py-1 rounded-full border border-destructive/30 bg-destructive/10 text-destructive">BLOQUEIA: {result.dataIntegrity.severitySummary.bloqueia}</span>
                    <span className="px-2 py-1 rounded-full border border-primary/30 bg-primary/10 text-primary">ALERTA: {result.dataIntegrity.severitySummary.alerta}</span>
                    <span className="px-2 py-1 rounded-full border border-border bg-muted/30 text-muted-foreground">INFO: {result.dataIntegrity.severitySummary.info}</span>
                  </div>
                )}
                {result.dataIntegrity.issues.length > 0 && (
                  <ul className="space-y-1">
                    {result.dataIntegrity.issues.slice(0, 6).map((issue, i) => (
                      <li key={i} className="text-xs text-muted-foreground flex items-start gap-2"><span className="text-primary mt-0.5">•</span><span>{issue}</span></li>
                    ))}
                  </ul>
                )}
                {result.dataIntegrity.anomalies && result.dataIntegrity.anomalies.length > 0 && (
                  <div className="rounded-xl border border-destructive/20 bg-destructive/5 p-3">
                    <p className="text-[11px] font-semibold text-foreground mb-1">Anomalias detectadas</p>
                    <ul className="space-y-1">
                      {result.dataIntegrity.anomalies.slice(0, 5).map((a, i) => (
                        <li key={i} className="text-[11px] text-muted-foreground"><span className={a.severity === 'BLOQUEIA' ? 'text-destructive font-semibold' : a.severity === 'ALERTA' ? 'text-primary font-semibold' : 'text-muted-foreground font-semibold'}>[{a.severity}]</span> {a.type}: {a.detail}</li>
                      ))}
                    </ul>
                  </div>
                )}
                {result.dataIntegrity.moduleReadiness && result.dataIntegrity.moduleReadiness.length > 0 && (
                  <div className="rounded-xl border border-border bg-background/40 p-3">
                    <p className="text-[11px] font-semibold text-foreground mb-2">Prontidão por módulo (dados mínimos)</p>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                      {result.dataIntegrity.moduleReadiness.map((m) => (
                        <div key={m.module} className={`text-[11px] rounded-lg px-2 py-1.5 border ${m.ready ? 'border-secondary/20 bg-secondary/5 text-muted-foreground' : 'border-destructive/30 bg-destructive/10 text-destructive'}`}>
                          <span className="font-semibold">{m.module}</span>: {m.ready ? 'pronto' : 'bloqueado'} <span className="opacity-80">({m.availableCandles}/{m.minCandles})</span>
                          {!m.ready && <div className="text-[10px] opacity-90 mt-0.5">{m.reason}</div>}
                        </div>
                      ))}
                    </div>
                  </div>
                )}
                {result.dataIntegrity.fingerprint && (
                  <p className="text-[10px] text-muted-foreground">Fingerprint da extração: <span className="font-mono">{result.dataIntegrity.fingerprint.hash}</span> ({result.dataIntegrity.fingerprint.candleCount} candles)</p>
                )}
              </div>
            )}

            <div className="pt-2 space-y-1.5">
              <p className="text-[11px] font-semibold text-foreground">Notas da extração visual</p>
              {result.extraction.notes.map((n, i) => (
                <p key={i} className="text-xs text-muted-foreground leading-relaxed">{n}</p>
              ))}
              {result.imageQualityIssues.map((n, i) => (
                <p key={`q-${i}`} className="text-xs text-destructive/90 leading-relaxed">{n}</p>
              ))}
            </div>
          </div>
        )}

        {tab === 'proximo' && (
          <div className="bg-card rounded-2xl border border-border p-5 space-y-4 animate-fade-in-up">
            <div className="flex items-center gap-2 mb-1">
              <TrendingUp className="w-4 h-4 text-primary" aria-hidden="true" />
              <h3 className="text-sm font-bold text-foreground">Projeção dos Próximos Candles</h3>
            </div>

            {!result.nextCandleProjection ? (
              <p className="text-sm text-muted-foreground">Projeção do próximo candle indisponível para esta análise.</p>
            ) : (
              <>
                <NextCandlePreview result={result} />

                <div className={`rounded-xl border p-4 ${result.nextCandleProjection.direction === 'CALL' ? 'border-secondary/40 bg-secondary/10' : result.nextCandleProjection.direction === 'PUT' ? 'border-destructive/40 bg-destructive/10' : 'border-border bg-muted/20'}`}>
                  <div className="flex items-center justify-between gap-3">
                    <div>
                      <p className="text-[10px] uppercase tracking-wider text-muted-foreground font-semibold">Próximo candle (viés heurístico / gatilho)</p>
                      <p className={`text-2xl font-black mt-1 ${result.nextCandleProjection.direction === 'CALL' ? 'text-secondary' : result.nextCandleProjection.direction === 'PUT' ? 'text-destructive' : 'text-foreground/80'}`}>
                        {result.nextCandleProjection.direction === 'CALL' ? 'ALTA (CALL)' : result.nextCandleProjection.direction === 'PUT' ? 'BAIXA (PUT)' : 'INDECISO (WAIT)'}
                      </p>
                      <p className="text-[11px] text-muted-foreground mt-1">
                        Cor provável: <span className="font-semibold text-foreground">{result.nextCandleProjection.projectedColor === 'green' ? 'Verde' : result.nextCandleProjection.projectedColor === 'red' ? 'Vermelha' : 'Neutra (Doji)'}</span>
                        {' • '}Força: <span className="font-semibold text-foreground">{result.nextCandleProjection.magnitude}</span>
                      </p>
                    </div>
                    <div className="text-right">
                      <p className="text-[10px] text-muted-foreground uppercase tracking-wider">Score heurístico</p>
                      <p className={`text-3xl font-black ${result.nextCandleProjection.direction === 'CALL' ? 'text-secondary' : result.nextCandleProjection.direction === 'PUT' ? 'text-destructive' : 'text-foreground/80'}`}>
                        {result.nextCandleProjection.confidence}%
                      </p>
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-3 gap-2">
                  <div className="rounded-xl border border-secondary/30 bg-secondary/10 p-3 text-center">
                    <p className="text-[10px] text-muted-foreground uppercase tracking-wider">Score alta (heur.)</p>
                    <p className="text-xl font-black text-secondary mt-1">{result.nextCandleProjection.scenarios.bull.probability.toFixed(1)}%</p>
                  </div>
                  <div className="rounded-xl border border-border bg-muted/20 p-3 text-center">
                    <p className="text-[10px] text-muted-foreground uppercase tracking-wider">Score neutro (heur.)</p>
                    <p className="text-xl font-black text-foreground/80 mt-1">{result.nextCandleProjection.scenarios.neutral.probability.toFixed(1)}%</p>
                  </div>
                  <div className="rounded-xl border border-destructive/30 bg-destructive/10 p-3 text-center">
                    <p className="text-[10px] text-muted-foreground uppercase tracking-wider">Score baixa (heur.)</p>
                    <p className="text-xl font-black text-destructive mt-1">{result.nextCandleProjection.scenarios.bear.probability.toFixed(1)}%</p>
                  </div>
                </div>

                <div className="space-y-2">
                  <p className="text-[11px] font-semibold text-foreground">Projeção dos próximos candles (horizontes 1/2/3/5)</p>
                  <div className="space-y-2">
                    {(result.nextCandleProjection.horizons && result.nextCandleProjection.horizons.length > 0
                      ? result.nextCandleProjection.horizons
                      : result.nextCandleProjection.candles.map((c) => ({
                          horizon: c.index,
                          direction: c.direction,
                          confidence: c.confidence,
                          probabilityUp: c.direction === 'CALL' ? c.confidence : c.direction === 'PUT' ? Math.max(5, 100 - c.confidence - 10) : 33.3,
                          probabilityDown: c.direction === 'PUT' ? c.confidence : c.direction === 'CALL' ? Math.max(5, 100 - c.confidence - 10) : 33.3,
                          probabilityNeutral: c.direction === 'WAIT' ? 40 : 10,
                          expectedMagnitude: (c.confidence >= 68 ? 'FORTE' : c.confidence >= 48 ? 'MODERADA' : 'FRACA') as 'FORTE' | 'MODERADA' | 'FRACA',
                          rangeEstimate: c.estimatedRange ?? null,
                          rationale: [c.note],
                          risks: ['Horizonte maior aumenta incerteza.'],
                        }))
                    ).map((h) => (
                      <div key={h.horizon} className="rounded-xl border border-border bg-background/40 p-3">
                        <div className="flex items-start gap-3">
                          <div className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 border ${h.direction === 'CALL' ? 'bg-secondary/10 border-secondary/30 text-secondary' : h.direction === 'PUT' ? 'bg-destructive/10 border-destructive/30 text-destructive' : 'bg-muted border-border text-muted-foreground'}`}>
                            <span className="text-xs font-black">{h.horizon}</span>
                          </div>
                          <div className="flex-1 min-w-0">
                            <div className="flex items-center justify-between gap-2">
                              <p className="text-sm font-semibold text-foreground">
                                {h.horizon === 1 ? 'Próximo candle' : `Próximos ${h.horizon} candles`} • {h.direction === 'CALL' ? 'Alta' : h.direction === 'PUT' ? 'Baixa' : 'Neutro'}
                              </p>
                              <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded border ${h.direction === 'CALL' ? 'bg-secondary/10 text-secondary border-secondary/30' : h.direction === 'PUT' ? 'bg-destructive/10 text-destructive border-destructive/30' : 'bg-muted text-muted-foreground border-border'}`}>
                                {h.confidence}%
                              </span>
                            </div>
                            <div className="grid grid-cols-3 gap-2 mt-2 text-center">
                              <div className="rounded bg-secondary/5 border border-secondary/20 px-1.5 py-1">
                                <p className="text-[9px] text-muted-foreground">Alta (heur.)</p>
                                <p className="text-[11px] font-bold text-secondary">{Number(h.probabilityUp).toFixed(1)}%</p>
                              </div>
                              <div className="rounded bg-muted/20 border border-border px-1.5 py-1">
                                <p className="text-[9px] text-muted-foreground">Neutro (heur.)</p>
                                <p className="text-[11px] font-bold text-foreground/80">{Number(h.probabilityNeutral).toFixed(1)}%</p>
                              </div>
                              <div className="rounded bg-destructive/5 border border-destructive/20 px-1.5 py-1">
                                <p className="text-[9px] text-muted-foreground">Baixa (heur.)</p>
                                <p className="text-[11px] font-bold text-destructive">{Number(h.probabilityDown).toFixed(1)}%</p>
                              </div>
                            </div>
                            <p className="text-[11px] text-muted-foreground mt-2 leading-relaxed">{h.rationale?.[0] || 'Sem justificativa.'}</p>
                            {h.risks && h.risks.length > 0 && (
                              <p className="text-[10px] text-primary/90 mt-1 leading-relaxed">Risco: {h.risks[0]}</p>
                            )}
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="rounded-xl border border-border bg-muted/20 p-3 space-y-2">
                  <p className="text-[11px] font-semibold text-foreground">Por que o motor projeta isso (heurístico)</p>
                  <ul className="space-y-1.5">
                    {result.nextCandleProjection.reasoning.slice(0, 8).map((r, i) => (
                      <li key={i} className="text-xs text-muted-foreground flex items-start gap-2">
                        <span className="text-primary mt-0.5">•</span>
                        <span>{r}</span>
                      </li>
                    ))}
                  </ul>
                </div>

                <div className="grid grid-cols-1 gap-2">
                  <div className="rounded-xl border border-border bg-background/40 p-3">
                    <p className="text-[10px] text-muted-foreground uppercase tracking-wider">Cenário de continuidade / alta</p>
                    <p className="text-xs text-muted-foreground mt-1">{result.nextCandleProjection.scenarios.bull.description}</p>
                    {result.nextCandleProjection.scenarios.bull.confirmation && (
                      <p className="text-[11px] text-secondary mt-1.5"><span className="font-semibold">Confirma:</span> {result.nextCandleProjection.scenarios.bull.confirmation}</p>
                    )}
                    {result.nextCandleProjection.scenarios.bull.invalidation && (
                      <p className="text-[11px] text-destructive mt-1"><span className="font-semibold">Invalida:</span> {result.nextCandleProjection.scenarios.bull.invalidation}</p>
                    )}
                  </div>
                  <div className="rounded-xl border border-border bg-background/40 p-3">
                    <p className="text-[10px] text-muted-foreground uppercase tracking-wider">Cenário de correção / baixa</p>
                    <p className="text-xs text-muted-foreground mt-1">{result.nextCandleProjection.scenarios.bear.description}</p>
                    {result.nextCandleProjection.scenarios.bear.confirmation && (
                      <p className="text-[11px] text-secondary mt-1.5"><span className="font-semibold">Confirma:</span> {result.nextCandleProjection.scenarios.bear.confirmation}</p>
                    )}
                    {result.nextCandleProjection.scenarios.bear.invalidation && (
                      <p className="text-[11px] text-destructive mt-1"><span className="font-semibold">Invalida:</span> {result.nextCandleProjection.scenarios.bear.invalidation}</p>
                    )}
                  </div>
                  <div className="rounded-xl border border-border bg-background/40 p-3">
                    <p className="text-[10px] text-muted-foreground uppercase tracking-wider">Cenário neutro / consolidação</p>
                    <p className="text-xs text-muted-foreground mt-1">{result.nextCandleProjection.scenarios.neutral.description}</p>
                    {result.nextCandleProjection.scenarios.neutral.confirmation && (
                      <p className="text-[11px] text-secondary mt-1.5"><span className="font-semibold">Confirma:</span> {result.nextCandleProjection.scenarios.neutral.confirmation}</p>
                    )}
                    {result.nextCandleProjection.scenarios.neutral.invalidation && (
                      <p className="text-[11px] text-destructive mt-1"><span className="font-semibold">Invalida:</span> {result.nextCandleProjection.scenarios.neutral.invalidation}</p>
                    )}
                  </div>
                </div>

                {(result.nextCandleProjection.observed?.length || result.nextCandleProjection.interpretation?.length || result.nextCandleProjection.hypothesis?.length) && (
                  <div className="rounded-xl border border-border bg-background/40 p-3 space-y-3">
                    {result.nextCandleProjection.observed?.length ? (
                      <div>
                        <p className="text-[10px] text-muted-foreground uppercase tracking-wider mb-1">O que foi observado</p>
                        <ul className="space-y-1">
                          {result.nextCandleProjection.observed.map((t, i) => <li key={`obs-${i}`} className="text-xs text-muted-foreground">• {t}</li>)}
                        </ul>
                      </div>
                    ) : null}
                    {result.nextCandleProjection.interpretation?.length ? (
                      <div>
                        <p className="text-[10px] text-muted-foreground uppercase tracking-wider mb-1">Interpretação técnica</p>
                        <ul className="space-y-1">
                          {result.nextCandleProjection.interpretation.map((t, i) => <li key={`int-${i}`} className="text-xs text-muted-foreground">• {t}</li>)}
                        </ul>
                      </div>
                    ) : null}
                    {result.nextCandleProjection.hypothesis?.length ? (
                      <div>
                        <p className="text-[10px] text-muted-foreground uppercase tracking-wider mb-1">Hipóteses para os próximos candles</p>
                        <ul className="space-y-1">
                          {result.nextCandleProjection.hypothesis.map((t, i) => <li key={`hyp-${i}`} className="text-xs text-muted-foreground">• {t}</li>)}
                        </ul>
                      </div>
                    ) : null}
                    {(result.nextCandleProjection.whatConfirms?.length || result.nextCandleProjection.whatInvalidates?.length) ? (
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                        <div className="rounded-lg border border-secondary/20 bg-secondary/5 p-2">
                          <p className="text-[10px] text-secondary font-semibold mb-1">O que confirma</p>
                          <ul className="space-y-1">
                            {(result.nextCandleProjection.whatConfirms || []).map((t, i) => <li key={`wc-${i}`} className="text-[11px] text-muted-foreground">• {t}</li>)}
                          </ul>
                        </div>
                        <div className="rounded-lg border border-destructive/20 bg-destructive/5 p-2">
                          <p className="text-[10px] text-destructive font-semibold mb-1">O que invalida</p>
                          <ul className="space-y-1">
                            {(result.nextCandleProjection.whatInvalidates || []).map((t, i) => <li key={`wi-${i}`} className="text-[11px] text-muted-foreground">• {t}</li>)}
                          </ul>
                        </div>
                      </div>
                    ) : null}
                  </div>
                )}

                <div className="rounded-xl border border-primary/20 bg-primary/5 p-3">
                  <p className="text-[11px] text-muted-foreground leading-relaxed">
                    <span className="font-semibold text-foreground">Base da projeção:</span> {result.nextCandleProjection.basis.join(' • ')}.
                    {' '}A projeção é um score heurístico (baseado na imagem/candles detectados), não calibrado como probabilidade real, e não garante resultado.
                  </p>
                </div>
              </>
            )}
          </div>
        )}


        {tab === 'reconhecimento' && (
          <div className="bg-card rounded-2xl border border-border p-5 space-y-4 animate-fade-in-up">
            <div className="flex items-center gap-2 mb-1">
              <Activity className="w-4 h-4 text-primary" aria-hidden="true" />
              <h3 className="text-sm font-bold text-foreground">NEXUS COLOR RECOGNITION ENGINE</h3>
            </div>
            <p className="text-xs text-muted-foreground">
              Reconhecimento visual por cor + posição + continuidade + geometria + legenda (quando existir). A qualidade visual não é probabilidade de acerto.
            </p>

            <div className="grid grid-cols-2 gap-2">
              <Metric label="Status do reconhecimento" value={result.visualRecognition.status.toUpperCase()} />
              <Metric label="Qualidade visual geral" value={`${result.visualRecognition.overallQuality}%`} tone={qualityColor(result.visualRecognition.overallQuality)} />
              <Metric label="Plataforma (paleta)" value={`${result.visualRecognition.platformUsed}${result.visualRecognition.platformAutoDetected ? ' (auto)' : ' (manual)'}`} />
              <Metric label="Plataforma detectada" value={result.visualRecognition.platformDetected || 'unknown'} />
              <Metric label="Legenda detectada" value={result.visualRecognition.legend?.detected ? `Sim (${result.visualRecognition.legend.entries.length})` : 'Não'} />
              <Metric label="Modo de reconhecimento" value={result.visualRecognition.recognitionMode === 'visual_only' ? 'Somente evidência visual' : 'Híbrido (visual + calculado)'} />
            </div>

            {result.visualRecognition.legend?.entries?.length > 0 && (
              <div className="rounded-xl border border-border bg-background/40 p-3 space-y-2">
                <p className="text-[11px] font-semibold text-foreground">Legenda (cor + texto/associação)</p>
                <div className="space-y-1">
                  {result.visualRecognition.legend.entries.map((e, i) => (
                    <div key={i} className="text-[11px] text-muted-foreground flex items-center justify-between gap-2 border-b border-border/40 pb-1 last:border-0 last:pb-0">
                      <span><span className="font-semibold text-foreground">{e.indicator}</span> {e.text ? `• "${e.text}"` : ''}</span>
                      <span className="shrink-0">{e.color || '—'} • {e.source} • {e.confidence}%</span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {result.visualRecognition.panels?.length > 0 && (
              <div className="rounded-xl border border-border bg-background/40 p-3">
                <p className="text-[11px] font-semibold text-foreground mb-2">Painéis detectados (separação de regiões)</p>
                <div className="flex flex-wrap gap-2">
                  {result.visualRecognition.panels.map((p, i) => (
                    <span key={i} className="text-[10px] px-2 py-1 rounded-full border border-border bg-muted/30 text-muted-foreground">
                      {p.kind} • y:{p.area.y} h:{p.area.height} • {(p.confidence * 100).toFixed(0)}%
                    </span>
                  ))}
                </div>
              </div>
            )}

            {result.visualRecognition.warnings.length > 0 && (
              <div className="rounded-xl border border-primary/30 bg-primary/5 p-3 space-y-1.5">
                <p className="text-[11px] font-semibold text-foreground">Avisos</p>
                {result.visualRecognition.warnings.map((w, i) => (
                  <p key={i} className="text-xs text-muted-foreground">{w}</p>
                ))}
              </div>
            )}

            <div className="space-y-2">
              {result.visualRecognition.indicators.map((ind) => {
                const statusCls = ind.status === 'IDENTIFICADO'
                  ? 'bg-secondary/10 text-secondary border-secondary/30'
                  : ind.status === 'PARCIAL'
                    ? 'bg-primary/10 text-primary border-primary/30'
                    : 'bg-muted text-muted-foreground border-border'
                return (
                  <div key={ind.name} className="rounded-xl border border-border bg-muted/20 p-3">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <p className="text-sm font-semibold text-foreground">{ind.name}</p>
                          <span className={`text-[9px] font-bold px-1.5 py-0.5 rounded border ${statusCls}`}>{ind.status}</span>
                          {ind.ambiguous && <span className="text-[9px] font-bold px-1.5 py-0.5 rounded border border-primary/30 bg-primary/10 text-primary">AMBÍGUO</span>}
                          {ind.legendMatch?.matched && <span className="text-[9px] font-bold px-1.5 py-0.5 rounded border border-secondary/30 bg-secondary/10 text-secondary">LEGENDA</span>}
                        </div>
                        <p className="text-[11px] text-muted-foreground mt-0.5">
                          Região: {ind.region === 'main_chart' ? 'Gráfico principal' : ind.region === 'rsi_panel' ? 'Painel RSI' : ind.region === 'macd_panel' ? 'Painel MACD' : ind.region === 'stoch_panel' ? 'Painel Estocástico' : ind.region === 'volume_panel' ? 'Painel Volume' : 'Desconhecida'}
                          {ind.legendMatch?.matched ? ` • legenda: ${ind.legendMatch.text || 'ok'} (${ind.legendMatch.source || 'n/d'})` : ''}
                        </p>
                      </div>
                      <div className="text-right shrink-0">
                        <p className="text-[10px] text-muted-foreground">Qualidade</p>
                        <p className={`text-sm font-bold ${qualityColor(ind.quality)}`}>{ind.quality}%</p>
                      </div>
                    </div>
                    <div className="grid grid-cols-2 gap-2 mt-2 text-[11px]">
                      <div><span className="text-muted-foreground">Cor esperada: </span><span className="text-foreground font-medium">{ind.expectedColor}</span></div>
                      <div><span className="text-muted-foreground">Cor detectada: </span><span className="text-foreground font-medium">{ind.detectedColor || 'N/D'}</span></div>
                      <div><span className="text-muted-foreground">Continuidade: </span><span className="text-foreground font-medium">{ind.continuity}%</span></div>
                      <div><span className="text-muted-foreground">Pontos: </span><span className="text-foreground font-medium">{ind.pointsCount}</span></div>
                    </div>
                    {ind.notes?.length > 0 && (
                      <div className="mt-2 space-y-1">
                        {ind.notes.slice(0, 4).map((n, i) => (
                          <p key={i} className="text-[11px] text-muted-foreground leading-relaxed">• {n}</p>
                        ))}
                      </div>
                    )}
                    {ind.confidenceReasons && ind.confidenceReasons.length > 0 && (
                      <div className="mt-2 rounded-lg border border-border/60 bg-background/40 p-2">
                        <p className="text-[10px] font-semibold text-foreground mb-1">Por que a confiança foi calibrada</p>
                        <div className="space-y-1">
                          {ind.confidenceReasons.slice(0, 6).map((r, i) => (
                            <div key={i} className="flex items-start justify-between gap-2 text-[10px]">
                              <span className="text-muted-foreground">{r.factor}: {r.detail}</span>
                              <span className={`font-semibold ${r.impact > 0 ? 'text-secondary' : r.impact < 0 ? 'text-destructive' : 'text-muted-foreground'}`}>{r.impact > 0 ? '+' : ''}{r.impact}</span>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                )
              })}
            </div>

            {(result.visualRecognition.macdVisual || result.visualRecognition.stochasticVisual || result.visualRecognition.volumeVisual || result.visualRecognition.vwapVisual) && (
              <div className="rounded-xl border border-border bg-background/40 p-3 space-y-2">
                <p className="text-[11px] font-semibold text-foreground">Detecções visuais adicionais (MACD / Estocástico / Volume / VWAP)</p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px]">
                  <div className="rounded-lg border border-border p-2">
                    <p className="font-semibold text-foreground">MACD</p>
                    <p className="text-muted-foreground">Status: {result.visualRecognition.macdVisual?.status || 'N/D'} • Cruzamento: {result.visualRecognition.macdVisual?.crossover || 'N/D'}</p>
                    <p className="text-muted-foreground">Histograma: {result.visualRecognition.macdVisual?.histogramDirection || 'N/D'}</p>
                  </div>
                  <div className="rounded-lg border border-border p-2">
                    <p className="font-semibold text-foreground">Estocástico</p>
                    <p className="text-muted-foreground">Status: {result.visualRecognition.stochasticVisual?.status || 'N/D'} • Posição: {result.visualRecognition.stochasticVisual?.position || 'N/D'}</p>
                    <p className="text-muted-foreground">Cruzamento: {result.visualRecognition.stochasticVisual?.crossover || 'N/D'}</p>
                  </div>
                  <div className="rounded-lg border border-border p-2">
                    <p className="font-semibold text-foreground">Volume</p>
                    <p className="text-muted-foreground">Status: {result.visualRecognition.volumeVisual?.status || 'N/D'} • Barras: {result.visualRecognition.volumeVisual?.barsDetected ?? 0}</p>
                    <p className="text-muted-foreground">Dominância: {result.visualRecognition.volumeVisual?.dominantColor || 'N/D'}</p>
                  </div>
                  <div className="rounded-lg border border-border p-2">
                    <p className="font-semibold text-foreground">VWAP</p>
                    <p className="text-muted-foreground">Status: {result.visualRecognition.vwapVisual?.status || 'N/D'} • Inclinação: {result.visualRecognition.vwapVisual?.slope || 'N/D'}</p>
                    <p className="text-muted-foreground">Preço acima: {result.visualRecognition.vwapVisual?.priceAbove == null ? 'N/D' : result.visualRecognition.vwapVisual.priceAbove ? 'Sim' : 'Não'}</p>
                  </div>
                </div>
              </div>
            )}
          </div>
        )}

        {tab === 'especialistas' && (
          <div className="bg-card rounded-2xl border border-border p-5 space-y-3 animate-fade-in-up">
            <div className="flex items-center gap-2 mb-1">
              <Brain className="w-4 h-4 text-primary" aria-hidden="true" />
              <h3 className="text-sm font-bold text-foreground">Módulos especializados (ensemble local)</h3>
            </div>
            <p className="text-xs text-muted-foreground mb-2">
              Concordância: {result.consensus.agreementCount}/{result.consensus.totalEvaluated} na direção dominante. Conflitos reduzem a qualidade do setup.
            </p>

            {result.specialists.map((s) => {
              const expanded = expandedSpecialist === s.id
              const st = statusBadge(s.status)
              return (
                <div key={s.id} className="rounded-xl border border-border bg-muted/20 overflow-hidden">
                  <button
                    onClick={() => setExpandedSpecialist(expanded ? null : s.id)}
                    className="w-full p-3 flex items-start gap-3 text-left"
                  >
                    <div className="mt-0.5">
                      {s.status === 'ok' ? <CheckCircle2 className="w-4 h-4 text-secondary" /> : s.status === 'blocked' ? <XCircle className="w-4 h-4 text-destructive" /> : <CircleAlert className="w-4 h-4 text-primary" />}
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <p className="text-sm font-semibold text-foreground">{s.name}</p>
                        <span className={`text-[9px] font-bold px-1.5 py-0.5 rounded border ${st.cls}`}>{st.label}</span>
                        <span className={`text-[9px] font-bold px-1.5 py-0.5 rounded border ${directionBadge(s.direction)}`}>{s.direction}</span>
                      </div>
                      <p className="text-[11px] text-muted-foreground mt-0.5">{s.role}</p>
                      <div className="flex items-center gap-3 mt-1.5 text-[10px] text-muted-foreground flex-wrap">
                        <span>Conf. técnica: <span className="font-semibold text-foreground">{s.technicalConfidence}/100</span></span>
                        <span>Qualidade dados: <span className="font-semibold text-foreground">{s.dataQuality}%</span></span>
                      </div>
                    </div>
                    <div className="shrink-0 text-muted-foreground mt-1">
                      {expanded ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
                    </div>
                  </button>

                  {expanded && (
                    <div className="px-3 pb-3 border-t border-border/60 pt-3 space-y-3">
                      <div>
                        <p className="text-[10px] uppercase tracking-wider text-muted-foreground font-semibold mb-1">Justificativa</p>
                        <p className="text-xs text-muted-foreground leading-relaxed">{s.justification || 'Sem justificativa.'}</p>
                      </div>

                      {s.evidences.length > 0 && (
                        <div>
                          <p className="text-[10px] uppercase tracking-wider text-muted-foreground font-semibold mb-1">Evidências</p>
                          <div className="space-y-1">
                            {s.evidences.map((e, i) => (
                              <div key={i} className="flex items-start justify-between gap-3 text-xs">
                                <span className="text-muted-foreground">{e.label}</span>
                                <span className="text-foreground font-medium text-right">{e.value}</span>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}

                      {s.missing.length > 0 && (
                        <div>
                          <p className="text-[10px] uppercase tracking-wider text-muted-foreground font-semibold mb-1">Não confirmado / limitações</p>
                          <ul className="space-y-1">
                            {s.missing.map((m, i) => (
                              <li key={i} className="text-xs text-muted-foreground flex items-start gap-2">
                                <span className="text-primary mt-0.5">•</span>
                                <span>{m}</span>
                              </li>
                            ))}
                          </ul>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        )}

        {tab === 'padroes' && (
          <div className="bg-card rounded-2xl border border-border p-5 space-y-3 animate-fade-in-up">
            <div className="flex items-center gap-2 mb-1">
              <BarChart3 className="w-4 h-4 text-primary" aria-hidden="true" />
              <h3 className="text-sm font-bold text-foreground">Padrões de Candles (Price Action)</h3>
            </div>
            <p className="text-[11px] text-muted-foreground mb-2">
              Qualidade: <span className="font-semibold text-secondary">A</span> (alta) · <span className="font-semibold text-primary">B</span> (média) · <span className="font-semibold">C</span> (fraca). "POTENCIAL" = candle em formação (não confirmado). "CTX" = contexto fraco (meio do range/longe de S/R).
            </p>
            {result.patterns.length === 0 && (
              <p className="text-sm text-muted-foreground">Nenhum padrão avaliado.</p>
            )}
            {result.patterns.map((p) => (
              <div
                key={p.name}
                className={`flex items-start gap-3 p-3 rounded-xl border transition-all ${
                  p.detected ? 'border-primary/40 bg-primary/8' : 'border-border bg-muted/20 opacity-60'
                }`}
              >
                <div className="mt-0.5">
                  {p.detected ? (
                    <CircleCheck className="w-4 h-4 text-primary" aria-hidden="true" />
                  ) : (
                    <CircleAlert className="w-4 h-4 text-muted-foreground" aria-hidden="true" />
                  )}
                </div>
                <div className="flex-1 min-w-0">
                  <div className="flex items-center justify-between gap-2 mb-0.5">
                    <div className="flex items-center gap-1.5 flex-wrap min-w-0">
                      <p className="text-sm font-semibold text-foreground">{p.name}</p>
                      {p.detected && p.quality && (
                        <span className={`text-[9px] font-bold px-1.5 py-0.5 rounded border ${
                          p.quality === 'A'
                            ? 'bg-secondary/10 text-secondary border-secondary/30'
                            : p.quality === 'B'
                              ? 'bg-primary/10 text-primary border-primary/30'
                              : 'bg-muted text-muted-foreground border-border'
                        }`}>Q{p.quality}</span>
                      )}
                      {p.detected && p.potential && (
                        <span className="text-[9px] font-bold px-1.5 py-0.5 rounded border border-primary/30 bg-primary/10 text-primary">POTENCIAL</span>
                      )}
                      {p.detected && p.contextAdjusted && (
                        <span className="text-[9px] font-bold px-1.5 py-0.5 rounded border border-border bg-muted/40 text-muted-foreground">CTX</span>
                      )}
                    </div>
                    {p.detected && p.confidence && (
                      <span className="text-xs font-bold text-primary">{p.confidence}%</span>
                    )}
                  </div>
                  <p className="text-xs text-muted-foreground leading-snug">{p.description}</p>
                </div>
                {p.detected && <ChevronRight className="w-4 h-4 text-primary shrink-0" aria-hidden="true" />}
              </div>
            ))}
          </div>
        )}

        {tab === 'indicadores' && (
          <div className="bg-card rounded-2xl border border-border p-5 space-y-3 animate-fade-in-up">
            <div className="flex items-center gap-2 mb-3">
              <Activity className="w-4 h-4 text-primary" aria-hidden="true" />
              <h3 className="text-sm font-bold text-foreground">Indicadores Técnicos</h3>
            </div>
            {(() => {
              const isAdvancedDetail = (name: string) => /^(CCI|Williams %R|VWAP|OBV \/|ROC)/i.test(name) || name.includes('proxy') || name.includes('Volume (proxy)');
              const primary = result.indicators.filter((ind) => !isAdvancedDetail(ind.name));
              const details = result.indicators.filter((ind) => isAdvancedDetail(ind.name));
              const renderCard = (ind: typeof result.indicators[number]) => (
                <div key={ind.name} className="flex items-start gap-3 p-3 rounded-xl border border-border bg-muted/20">
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center justify-between mb-1 gap-2">
                      <p className="text-sm font-semibold text-foreground">{ind.name}</p>
                      <span className={`text-[10px] font-bold tracking-wider px-1.5 py-0.5 rounded border ${indicatorBadge(ind.signal)}`}>
                        {ind.signal}
                      </span>
                    </div>
                    <p className="text-xs text-muted-foreground leading-snug">{ind.description}</p>
                  </div>
                  <div className="shrink-0 text-right">
                    <p className="text-sm font-bold text-foreground">{ind.value}</p>
                  </div>
                </div>
              );
              return (
                <>
                  {primary.map(renderCard)}
                  {details.length > 0 && (
                    <details className="rounded-xl border border-border bg-background/40 p-3">
                      <summary className="cursor-pointer text-xs font-semibold text-foreground">
                        Detalhes (momentum avançado / proxies) — {details.length} itens
                        <span className="ml-2 text-[10px] text-muted-foreground font-normal">Resumo exibido acima; clique para expandir</span>
                      </summary>
                      <div className="mt-3 space-y-2">
                        {details.map(renderCard)}
                      </div>
                    </details>
                  )}
                </>
              );
            })()}
          </div>
        )}

        {/* Save / Saved */}
        {saved && !saveOpen ? (
          <div className="flex items-center justify-center gap-2 py-3 rounded-xl border border-secondary/40 bg-secondary/10 text-secondary text-sm font-semibold">
            <CircleCheck className="w-4 h-4" aria-hidden="true" />
            Salvo no histórico!
          </div>
        ) : saveOpen ? (
          <div className="rounded-xl border border-border bg-card p-4 space-y-3">
            <div className="flex items-center justify-between">
              <p className="text-sm font-semibold text-foreground">Salvar operação</p>
              <button onClick={() => setSaveOpen(false)} className="text-muted-foreground hover:text-foreground transition-colors">
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>
            <div className="space-y-1.5">
              <label className="text-[11px] text-muted-foreground uppercase tracking-wider font-medium">
                Nome do ativo (opcional)
              </label>
              <input
                value={assetName}
                onChange={(e) => setAssetName(e.target.value)}
                placeholder="Ex: EUR/USD, OTC, BTC/USD..."
                className="w-full px-3 py-2 rounded-lg bg-input border border-border text-sm text-foreground placeholder:text-muted-foreground/50 outline-none focus:border-primary transition-colors"
                type="text"
              />
            </div>
            <div className="flex gap-2">
              <button
                onClick={() => setSaveOpen(false)}
                className="flex-1 py-2 rounded-lg border border-border text-sm font-medium text-muted-foreground hover:text-foreground transition-colors"
              >
                Cancelar
              </button>
              <button
                onClick={handleSave}
                className="flex-1 py-2 rounded-lg nexus-gradient-btn text-primary-foreground text-sm font-bold hover:opacity-90 transition-all"
              >
                Salvar
              </button>
            </div>
          </div>
        ) : (
          <button
            onClick={() => setSaveOpen(true)}
            className="w-full flex items-center justify-center gap-2 py-3 rounded-xl border border-primary/40 bg-primary/10 text-primary hover:bg-primary/15 transition-all text-sm font-semibold"
          >
            <History className="w-4 h-4" aria-hidden="true" />
            Salvar no Histórico
          </button>
        )}

        <button
          onClick={onReset}
          className="w-full flex items-center justify-center gap-2 py-3 rounded-xl border border-border text-muted-foreground hover:text-foreground hover:border-primary/40 transition-all text-sm font-medium"
        >
          <RefreshCw className="w-4 h-4" aria-hidden="true" />
          Analisar outro gráfico
        </button>
      </div>
    </div>
  )
}

function fmtBool(v: boolean | null | undefined): string {
  if (v === null || v === undefined) return 'N/D'
  return v ? 'Sim' : 'Não'
}
function fmtSlope(v: 'up' | 'down' | 'flat' | null | undefined): string {
  if (!v) return 'N/D'
  if (v === 'up') return 'Subindo'
  if (v === 'down') return 'Caindo'
  return 'Estável'
}
function fmtCross(v: 'bullish' | 'bearish' | 'none' | null | undefined): string {
  if (!v) return 'N/D'
  if (v === 'bullish') return 'Bullish'
  if (v === 'bearish') return 'Bearish'
  return 'Nenhum'
}
function fmtSep(v: 'wide' | 'moderate' | 'tight' | null | undefined): string {
  if (!v) return 'N/D'
  if (v === 'wide') return 'Ampla'
  if (v === 'moderate') return 'Moderada'
  return 'Apertada'
}
function fmtRsiPos(v: string | null | undefined): string {
  const map: Record<string, string> = { above_70: 'Acima de 70', near_70: 'Próximo de 70', between: 'Entre 30 e 70', near_30: 'Próximo de 30', below_30: 'Abaixo de 30', unknown: 'Indeterminada' }
  return v ? (map[v] ?? v) : 'N/D'
}

function Metric({ label, value, tone }: { label: string; value: string; tone?: string }) {
  return (
    <div className="bg-background/50 rounded-xl p-2.5 border border-border">
      <p className="text-[10px] text-muted-foreground uppercase tracking-wider">{label}</p>
      <p className={`text-sm font-bold mt-0.5 ${tone ?? 'text-foreground'}`}>{value}</p>
    </div>
  )
}
