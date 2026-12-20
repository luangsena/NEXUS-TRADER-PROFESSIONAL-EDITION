export type Signal = 'BUY' | 'SELL' | 'HOLD'

export type Direction = 'CALL' | 'PUT' | 'WAIT'

export type Timeframe = 'M1' | 'M5' | 'M15' | 'UNKNOWN'

/** 22.1: Contexto explícito do usuário/correção que acompanha a análise. */
export interface UserContext {
  /** Ativo informado pelo usuário (ex.: EURUSD, BTCUSDT). */
  asset?: string | null
  /** Timeframe informado/confirmado pelo usuário. */
  timeframe?: Timeframe | null
  /** Mercado informado pelo usuário. */
  marketType?: 'standard' | 'otc' | 'unknown' | null
  /** Plataforma de gráfico selecionada/informada. */
  platform?: ChartPlatformSelection | null
  /** Payout % informado pelo usuário (ex.: 87 = 87%). */
  payout?: number | null
  /** Observações livres do usuário. */
  notes?: string | null
}

/** 22.2: versão de schema do resultado (separada da versão do motor). */
export const RESULT_SCHEMA_VERSION = '2.0.0' as const

/** 23.5: perfil de execução do pipeline. */
export type ExecutionProfile = 'rapido' | 'completo' | 'auditoria'

export type SpecialistId =
  | 'visual'
  | 'trend'
  | 'momentum'
  | 'bollinger'
  | 'priceAction'
  | 'structure'
  | 'regime'
  | 'ml'
  | 'smolvlm'
  | 'chronos'
  | 'macd'
  | 'stochastic'
  | 'scalper'
  | 'master'
  | 'advancedMomentum'
  | 'volumeFlow'
  | 'nextCandle'
  | 'confirmation'
  | 'dataIntegrity'

export type SpecialistStatus = 'ok' | 'blocked' | 'unavailable' | 'not_trained' | 'skipped'

export interface Evidence {
  label: string
  value: string
  detail?: string
}

export interface SpecialistResult {
  id: SpecialistId
  name: string
  role: string
  status: SpecialistStatus
  direction: Direction
  /** Technical confidence based on internal rule quality (0-100). NOT a win-rate prediction. */
  technicalConfidence: number
  /** 0-100: quality/completeness of data this specialist received. */
  dataQuality: number
  evidences: Evidence[]
  missing: string[]
  justification: string
  /** Extra machine-readable payload for consensus/debug. */
  meta?: Record<string, unknown>
}

export interface Candle {
  index: number
  x: number
  open: number
  high: number
  low: number
  close: number
  bodyTop: number
  bodyBottom: number
  wickTop: number
  wickBottom: number
  color: 'green' | 'red' | 'doji'
  range: number
  body: number
  upperWick: number
  lowerWick: number
  /** true when candle appears cut at chart edge (possibly still forming) */
  possiblyForming: boolean
}

export interface ChartExtraction {
  ok: boolean
  imageWidth: number
  imageHeight: number
  chartArea: { x: number; y: number; width: number; height: number } | null
  candles: Candle[]
  /** Normalized price bounds used when no axis scale could be read. */
  priceMin: number
  priceMax: number
  scale: 'pixel-normalized' | 'axis-estimated'
  timeframe: Timeframe
  timeframeReason: string
  asset: string | null
  marketType: 'standard' | 'otc' | 'unknown'
  qualityScore: number
  qualityIssues: string[]
  notes: string[]
  /** Metadados de visão computacional (ROI, linha temporal, candle em formação). */
  visionMeta?: {
    roiSource?: 'iq-option-layout' | 'main-band' | 'fallback'
    dottedLineX?: number | null
    formingCandleIndex?: number | null
    formingCandleDetected?: boolean
    excludedSentimentBar?: boolean
    overlayLinesFiltered?: number
    /** Pixels de linhas/ruído laterais descartados ao validar pavios no eixo central do corpo. */
    wickPixelsRejected?: number
    candlesBeforeTrim?: number
    /** Motivo quando a imagem é rejeitada por não parecer um gráfico de candles (ex.: print de site/UI). */
    rejectedReason?: string | null
  }
}

export interface IndicatorSnapshot {
  ema20: number | null
  ema50: number | null
  ema100: number | null
  ema200?: number | null
  ema20Prev: number | null
  ema50Prev: number | null
  ema200Prev?: number | null
  emaSlope20: number | null
  emaSlope50: number | null
  emaSlope200?: number | null
  rsi14: number | null
  rsi7: number | null
  rsi14Prev: number | null
  rsi7Prev: number | null
  bb: {
    period: number
    stdDev: number
    upper: number
    middle: number
    lower: number
    bandwidth: number
    percentB: number
  } | null
  atr14: number | null
  adx14: number | null
  macdHistogram?: number | null
  macdSignal?: number | null
  macdLine?: number | null
  stochK?: number | null
  stochD?: number | null
  cci20?: number | null
  williamsR?: number | null
  vwap?: number | null
  atrPct?: number | null
  /** P2 4.4 normalized indicators for regime/chop filtering */
  atrPctOfRange?: number | null
  priceZScore?: number | null
  slopeNorm?: number | null
  efficiencyRatio?: number | null
  /** P1 4.2 proxy transparency */
  vwapIsProxy?: boolean
  obvIsProxy?: boolean
  volumeIsProxy?: boolean
}

export type IndicatorRecognitionStatus = 'IDENTIFICADO' | 'PARCIAL' | 'NAO_IDENTIFICADO'

export type ChartPlatform = 'iq_option' | 'tradingview_dark' | 'tradingview_light' | 'mt4_mt5' | 'binance' | 'generic'
export type ChartPlatformSelection = ChartPlatform | 'auto'
export type RecognitionMode = 'hybrid' | 'visual_only'

export interface IndicatorConfidenceReason {
  factor: 'color' | 'continuity' | 'position' | 'legend' | 'geometry' | 'panel' | 'ambiguity'
  impact: number
  detail: string
}

export interface LegendEntry {
  text: string
  indicator: 'EMA20' | 'EMA50' | 'EMA100' | 'EMA200' | 'BB_UPPER' | 'BB_MIDDLE' | 'BB_LOWER' | 'RSI' | 'MACD' | 'STOCH' | 'VOLUME' | 'VWAP' | 'UNKNOWN'
  color: string | null
  confidence: number
  source: 'ocr' | 'color_swatch' | 'manual' | 'heuristic'
  area?: { x: number; y: number; width: number; height: number }
}

export interface LegendMap {
  detected: boolean
  entries: LegendEntry[]
  notes: string[]
}

export interface DetectedPanel {
  kind: 'price' | 'rsi' | 'macd' | 'stochastic' | 'volume' | 'unknown'
  area: { x: number; y: number; width: number; height: number }
  confidence: number
}

export interface RecognizedIndicatorLine {
  name: string
  indicator: 'EMA20' | 'EMA50' | 'EMA100' | 'EMA200' | 'BB_UPPER' | 'BB_MIDDLE' | 'BB_LOWER' | 'RSI' | 'RSI_OB' | 'RSI_OS' | 'MACD_LINE' | 'MACD_SIGNAL' | 'MACD_HIST' | 'STOCH_K' | 'STOCH_D' | 'STOCH_OB' | 'STOCH_OS' | 'VOLUME_BARS' | 'VWAP' | 'UNKNOWN'
  expectedColor: string
  detectedColor: string | null
  region: 'main_chart' | 'rsi_panel' | 'macd_panel' | 'stoch_panel' | 'volume_panel' | 'unknown'
  continuity: number // 0-100
  quality: number // 0-100
  status: IndicatorRecognitionStatus
  pointsCount: number
  slope: number | null
  yMean: number | null
  yLast: number | null
  notes: string[]
  /** P2 2.7: confidence breakdown */
  confidenceReasons?: IndicatorConfidenceReason[]
  /** P1 2.2: legend match info */
  legendMatch?: { matched: boolean; text?: string; source?: LegendEntry['source']; confidence?: number } | null
  /** P2 2.4: ambiguous candidate marker */
  ambiguous?: boolean
  candidate?: boolean
  /** P2 2.5: crossing index (x pixel/index in sampled series) */
  crossingIndex?: number | null
  panelId?: string | null
}

export interface VisualIndicatorRecognition {
  engine: 'NEXUS COLOR RECOGNITION ENGINE'
  status: 'ok' | 'partial' | 'unavailable'
  overallQuality: number
  notes: string[]
  warnings: string[]
  indicators: RecognizedIndicatorLine[]
  emaAlignment: {
    ema20AboveEma50: boolean | null
    ema20AboveEma100: boolean | null
    ema50AboveEma100: boolean | null
    priceAboveEma20: boolean | null
    priceAboveEma50: boolean | null
    ema20Slope: 'up' | 'down' | 'flat' | null
    ema50Slope: 'up' | 'down' | 'flat' | null
    ema100Slope: 'up' | 'down' | 'flat' | null
    separation: 'wide' | 'moderate' | 'tight' | null
    cross20_50: 'bullish' | 'bearish' | 'none' | null
    cross50_100: 'bullish' | 'bearish' | 'none' | null
    /** P2 2.5: crossing indices */
    cross20_50Index?: number | null
    cross50_100Index?: number | null
  }
  bollingerVisual: {
    upperDetected: boolean
    middleDetected: boolean
    lowerDetected: boolean
    priceNearUpper: boolean | null
    priceNearLower: boolean | null
    priceOutsideUpper: boolean | null
    priceOutsideLower: boolean | null
    squeeze: boolean | null
    expansion: boolean | null
    rejectionUpper: boolean | null
    rejectionLower: boolean | null
    walkingUpper: boolean | null
    walkingLower: boolean | null
  }
  rsiVisual: {
    rsiLineDetected: boolean
    overboughtLineDetected: boolean
    oversoldLineDetected: boolean
    position: 'above_70' | 'near_70' | 'between' | 'near_30' | 'below_30' | 'unknown'
    direction: 'up' | 'down' | 'flat' | 'unknown'
    leavingOverbought: boolean | null
    leavingOversold: boolean | null
    valueEstimateAllowed: false
  }
  /** P2 2.6 visual detections */
  macdVisual?: {
    detected: boolean
    lineDetected: boolean
    signalDetected: boolean
    histogramDetected: boolean
    histogramDirection: 'increasing' | 'decreasing' | 'flat' | 'unknown'
    crossover: 'bullish' | 'bearish' | 'none' | null
    status: IndicatorRecognitionStatus
    notes: string[]
  }
  stochasticVisual?: {
    detected: boolean
    kDetected: boolean
    dDetected: boolean
    position: 'above_80' | 'near_80' | 'between' | 'near_20' | 'below_20' | 'unknown'
    crossover: 'bullish' | 'bearish' | 'none' | null
    status: IndicatorRecognitionStatus
    notes: string[]
  }
  volumeVisual?: {
    detected: boolean
    barsDetected: number
    dominantColor: 'green' | 'red' | 'mixed' | 'unknown'
    increasing: boolean | null
    status: IndicatorRecognitionStatus
    notes: string[]
  }
  vwapVisual?: {
    detected: boolean
    slope: 'up' | 'down' | 'flat' | null
    priceAbove: boolean | null
    status: IndicatorRecognitionStatus
    notes: string[]
  }
  /** P1 2.1 platform */
  platformUsed: ChartPlatform
  platformDetected: ChartPlatform | 'unknown'
  platformAutoDetected: boolean
  /** P1 2.2 legend */
  legend: LegendMap
  /** P1 2.3 panels */
  panels: DetectedPanel[]
  /** P3 2.8 */
  recognitionMode: RecognitionMode
}

export interface ColorRecognitionOptions {
  platform?: ChartPlatformSelection
  mode?: RecognitionMode
  legendHints?: LegendEntry[]
  legendOcrTexts?: { text: string; x: number; y: number; width: number; height: number }[]
  preferLegend?: boolean
}

export interface NextCandleScenario {
  /** Score heurístico (0-100), NÃO é probabilidade real calibrada. */
  probability: number
  /** Alias canônico (22.4): mesmo valor de `probability`, nome explícito. */
  heuristicScore?: number
  target: number | null
  description: string
  /** Condição que confirmaria este cenário. */
  confirmation?: string
  /** Condição que invalidaria este cenário. */
  invalidation?: string
}

export interface NextCandleHorizon {
  horizon: number
  direction: Direction
  confidence: number
  /** Score heurístico (0-100), NÃO probabilidade real calibrada. */
  probabilityUp: number
  /** Score heurístico (0-100), NÃO probabilidade real calibrada. */
  probabilityDown: number
  /** Score heurístico (0-100), NÃO probabilidade real calibrada. */
  probabilityNeutral: number
  /** Aliases canônicos (22.4). */
  heuristicScoreUp?: number
  heuristicScoreDown?: number
  heuristicScoreNeutral?: number
  expectedMagnitude: 'FORTE' | 'MODERADA' | 'FRACA'
  rangeEstimate: number | null
  rationale: string[]
  risks: string[]
}

export interface NextCandleProjection {
  /** Direção acionável (pode ser WAIT mesmo com viés). */
  direction: Direction
  /** Viés direcional heurístico (pode existir sem gatilho). */
  bias: Direction
  /** Confiança do viés (0-100), heurística. */
  biasConfidence: number
  /** Faixa de incerteza da confiança/score heurístico. */
  confidenceRange: { min: number; max: number }
  /** Indica se existe gatilho mínimo para transformar viés em ação. */
  triggerConfirmed: boolean
  /** Rótulo transparente da saída. */
  outputLabel: 'SCORE_HEURISTICO' | 'PROBABILIDADE_CALIBRADA'
  confidence: number
  projectedClose: number | null
  projectedHigh: number | null
  projectedLow: number | null
  projectedColor: 'green' | 'red' | 'doji'
  magnitude: 'FORTE' | 'MODERADA' | 'FRACA'
  reasoning: string[]
  scenarios: {
    bull: NextCandleScenario
    bear: NextCandleScenario
    neutral: { probability: number; heuristicScore?: number; description: string; confirmation?: string; invalidation?: string }
  }
  candles: Array<{
    index: number
    direction: Direction
    color: 'green' | 'red' | 'doji'
    confidence: number
    estimatedRange: number | null
    note: string
  }>
  /** Horizons requested by product spec: 1,2,3,5 candles. */
  horizons?: NextCandleHorizon[]
  basis: string[]
  /** Transparência: o que foi observado nos candles/dados. */
  observed?: string[]
  /** Transparência: interpretação técnica (não é fato). */
  interpretation?: string[]
  /** Transparência: hipótese condicional para os próximos candles. */
  hypothesis?: string[]
  /** O que precisa acontecer para confirmar o cenário principal. */
  whatConfirms?: string[]
  /** O que invalidaria o cenário principal. */
  whatInvalidates?: string[]
  /** Rótulo do gatilho/padrão principal (ex.: "Bearish Engulfing em Zona de Supply"). */
  triggerLabel?: string
  /** Tendência provável (ex.: "CONTINUAÇÃO DE ALTA", "REVERSÃO DE BAIXA"). */
  trendProbable?: string
  /** Explicação objetiva da tendência provável (topos/fundos/zonas). */
  trendExplanation?: string
  /** Zona relevante acionada no candle atual. */
  zone?: {
    type: 'supply' | 'demand' | 'support' | 'resistance' | 'none'
    label: string
    touched: boolean
    signal?: string | null
  } | null
  /** Estagnação extrema (3+ Doji/Spinning Top sem corpo e sem toque em zona relevante). */
  stagnation?: boolean
  /** Momento de entrada sugerido. */
  entryTiming?: 'IMEDIATA' | 'APÓS FECHAMENTO DO CANDLE' | 'NO PRÓXIMO CANDLE' | 'AGUARDAR'
  /** OHLC projetado (escala visual 0–1) para o desenho esquemático do próximo candle. */
  projectedOHLC?: { open: number; high: number; low: number; close: number } | null
  /** Padrões/gatilhos avaliados no candle atual/anterior. */
  patternMatches?: Array<{ name: string; direction: Direction; score: number; triggerLabel: string; source: string; why?: string }>
  /** Figuras gráficas reconhecidas (bandeiras, triângulos, cunhas, duplos, OCO/OCOI). */
  chartFigures?: Array<{ name: string; direction: Direction; status: string; confirmed: boolean; description: string }>
  /** Confluências de localização (Supply/Demand, S/R, Bollinger, EMAs) no candle atual. */
  locationConfluence?: string[]
  /** Confluências visuais de indicadores (EMA/Bollinger/RSI) ou aviso de leitura pura em Price Action. */
  indicatorConfluence?: string[]
}

export interface ConfluenceFactor {
  name: string
  direction: Direction
  weight: number
  active: boolean
  detail: string
  category: 'trend' | 'momentum' | 'volatility' | 'priceAction' | 'structure' | 'flow' | 'ml' | 'risk'
}

export interface ConfluenceSummary {
  score: number
  label: 'ALTA' | 'MEDIA' | 'BAIXA'
  buyStrength: number
  sellStrength: number
  confirmations: string[]
  contradictions: string[]
  riskFlags: string[]
  factors: ConfluenceFactor[]
}

export type IntegritySeverity = 'BLOQUEIA' | 'ALERTA' | 'INFO'
export type IntegrityAction = 'NO_TRADE' | 'TRADE_COM_CAUTELA' | 'OK'

/** 22.3: códigos estáveis para motivos de bloqueio/cap em métricas e auditoria. */
export type BlockCode =
  | 'INSUFFICIENT_DATA'
  | 'IMAGE_QUALITY_LOW'
  | 'NO_CANDLES'
  | 'EXTRACTION_FAILED'
  | 'REGIME_CHOP'
  | 'REGIME_TRANSITION'
  | 'CONFLICT_STRUCTURAL'
  | 'LOW_CONFLUENCE'
  | 'RR_INSUFFICIENT'
  | 'NO_TRIGGER'
  | 'RISK_NO_TRADE'
  | 'RISK_WAIT_CONFIRMATION'
  | 'DATA_INTEGRITY_CRITICAL'
  | 'CAP_APPLIED'
  | 'TIMEOUT_STAGE'
  | 'PIPELINE_ERROR'
  | 'OTHER'

export type CapCode =
  | 'CAP_CHOP_TRANSITION'
  | 'CAP_LOW_QUALITY'
  | 'CAP_CONFLICT'
  | 'CAP_NO_CONFIRMATION'
  | 'CAP_RR'
  | 'CAP_DATA_INTEGRITY'
  | 'CAP_REGIME'
  | 'CAP_OTHER'

export type RiskCategory = 'RISCO_DADO' | 'RISCO_MERCADO' | 'RISCO_CONFLITO' | 'RISCO_EXECUCAO'
export type RiskProfile = 'conservador' | 'moderado' | 'agressivo'

export interface RiskItem {
  type: RiskCategory
  severity: IntegritySeverity
  message: string
  code?: string
}

export interface ConfirmationChecklistItem {
  id: string
  label: string
  ok: boolean
  detail: string
  critical?: boolean
}

export interface IntegrityCheck {
  name: string
  ok: boolean
  detail: string
  /** P1 3.1 */
  severity?: IntegritySeverity
  action?: IntegrityAction
  code?: string
}

export interface ModuleReadiness {
  module: 'trend' | 'momentum' | 'bollinger' | 'structure' | 'priceAction' | 'volumeFlow' | 'macd' | 'stochastic' | 'divergence' | 'nextCandle' | 'visualRecognition'
  ready: boolean
  reason: string
  minCandles: number
  availableCandles: number
}

export interface DataAnomaly {
  type: 'outlier_range' | 'impossible_gap' | 'static_sequence' | 'insufficient_data' | 'corrupted_data' | 'non_chart' | 'scale_distortion'
  severity: IntegritySeverity
  action: IntegrityAction
  detail: string
  candleIndex?: number
}

export interface ExtractionFingerprint {
  hash: string
  version: string
  candleCount: number
  width: number
  height: number
  chartArea: { x: number; y: number; width: number; height: number } | null
}

export interface DataIntegrityReport {
  status: 'ok' | 'warning' | 'critical'
  score: number
  issues: string[]
  checks: IntegrityCheck[]
  /** P1 3.1 */
  recommendedAction: IntegrityAction
  severitySummary: { bloqueia: number; alerta: number; info: number }
  /** P1 3.2 */
  anomalies: DataAnomaly[]
  /** P2 3.3/3.4 */
  moduleReadiness: ModuleReadiness[]
  /** P3 3.5 */
  fingerprint?: ExtractionFingerprint
  /** classification */
  dataClass: 'suficiente' | 'insuficiente' | 'corrompido'
}

export interface DiagnosticSnapshot {
  marketState: string
  trendState: string
  buyerPressure: string
  sellerPressure: string
  volatilityState: string
  rsiState: string
  emaState: string
  bbState: string
  topRisks: string[]
  recommendedAction: 'CALL' | 'PUT' | 'WAIT' | 'WAIT_CONFIRMATION' | 'NO_TRADE'
  recommendationReason: string
  explanation: string
}

export type DecisionFamily = 'trend' | 'momentum' | 'volatility' | 'structure' | 'priceAction' | 'flow' | 'regime' | 'confirmation'

export interface DecisionFamilyScore {
  family: DecisionFamily
  direction: Direction
  score: number
  /** Weighted contribution after redundancy adjustment. */
  weightedScore: number
  activeSpecialists: string[]
  supportingSpecialists: string[]
  opposingSpecialists: string[]
  note?: string
}

export interface DecisionCap {
  code: string
  /** 22.3: código estável tipado (quando aplicável). */
  capCode?: CapCode
  maxScore: number
  applied: boolean
  reason: string
}

export interface DecisionAudit {
  mode: RiskProfile
  familyScores: DecisionFamilyScore[]
  familiesSupporting: DecisionFamily[]
  familiesOpposing: DecisionFamily[]
  familiesNeutral: DecisionFamily[]
  independentSupportCount: number
  minFamiliesRequired: number
  rawSetupQuality: number
  finalSetupQuality: number
  capsApplied: DecisionCap[]
  redundancyPenalty: number
  rrRatio: number | null
  rrMin: number
  scoreGap: number
  blocks: string[]
  /** 22.3: códigos estáveis derivados dos bloqueios/caps. */
  blockCodes?: BlockCode[]
  finalReason: string
  hardChopBlock: boolean
  playbooksDetected: string[]
  /** Fast-path de Price Action puro (gatilho forte do próximo candle prevaleceu sobre indicadores externos). */
  paFastPath?: boolean
  paTriggerLabel?: string | null
  paTrendProbable?: string | null
}

export interface ConsensusResult {
  signal: Signal
  direction: Direction
  /** Quality of the setup (0-100). NOT a win probability. */
  setupQuality: number
  /** 22.4: alias canônico explícito para setupQuality (mesmo valor). */
  setupQualityScore?: number
  /** Statistical probability only when a validated model produced it; otherwise null. */
  statisticalProbability: number | null
  /** 22.4: alias canônico explícito para statisticalProbability (mesmo valor). */
  calibratedProbability?: number | null
  confidenceLabel: string
  blocked: boolean
  blockReasons: string[]
  /** 22.3: códigos estáveis derivados dos motivos de bloqueio. */
  blockCodes?: BlockCode[]
  reasons: string[]
  conflicts: string[]
  agreementCount: number
  totalEvaluated: number
  supportScore: number
  opposeScore: number
  neutralScore: number
  entryWindow: string | null
  expirationSuggestion: string | null
  expirationBasis: string | null
  /** 0-100 opportunity score from fast AI ensemble. */
  opportunityScore: number
  /** Label for opportunity score (never a win-rate). */
  opportunityLabel?: string
  /** Suggested speed/mode for the setup. */
  signalSpeed: 'RAPIDO' | 'MODERADO' | 'LENTO'
  /** Recommended expiration in minutes (numeric) when available. */
  expirationMinutes: number | null
  /** Recommended expiration in seconds (preferred). */
  expirationSeconds: number | null
  /** Secondary expiration option. */
  expirationAlt: string | null
  /** Human-readable AI ensemble summary. */
  aiSummary: string
  /** Exact suggested entry time (HH:MM:SS, Brasília). Null for WAIT. */
  entryTimeExact: string | null
  /** Basis for entry time suggestion. */
  entryTimeBasis: string | null
  /** Next-candle direction summary (quick read). */
  nextCandleDirection?: Direction
  nextCandleConfidence?: number
  /** Next-candle directional bias (heuristic) even when no trigger. */
  nextCandleBias?: Direction
  /** Extended confluence/diagnostic (v3.4+). */
  confluence?: ConfluenceSummary
  diagnostics?: DiagnosticSnapshot
  noTrade?: boolean
  noTradeReason?: string | null
  /** Confirmation checklist (visible in UI). */
  confirmationChecklist?: ConfirmationChecklistItem[]
  /** Standardized risk taxonomy. */
  riskItems?: RiskItem[]
  /** Active risk profile used for thresholds. */
  riskProfile?: RiskProfile
  /** 19.8: Audit matrix explaining the decision. */
  audit?: DecisionAudit
  /** Risk/reward ratio (reward/risk) used by consensus. */
  rrRatio?: number | null
  /** Effective operation mode (same as riskProfile). */
  mode?: RiskProfile
}

export interface EngineStage {
  id: string
  label: string
  status: 'pending' | 'running' | 'done' | 'error' | 'skipped'
  detail?: string
  /** 23.3: metadados de execução por estágio. */
  startedAt?: string
  endedAt?: string
  durationMs?: number
  error?: string
  timedOut?: boolean
}

export interface AnalysisResult {
  // Backward-compatible fields used by existing UI/history
  signal: Signal
  confidence: number
  trend: 'ALTA' | 'BAIXA' | 'LATERAL'
  support: string
  resistance: string
  riskReward: string
  breakout: boolean
  entryTime: string
  duration: string
  durationLabel: string
  recommendation: string
  summary: string
  summaryNote: string
  patterns: CandlePattern[]
  indicators: Indicator[]

  // New engine fields
  direction: Direction
  timeframe: Timeframe
  timeframeReason: string
  marketType: 'standard' | 'otc' | 'unknown'
  imageQuality: number
  imageQualityIssues: string[]
  extraction: {
    candlesDetected: number
    scale: 'pixel-normalized' | 'axis-estimated'
    chartAreaFound: boolean
    notes: string[]
    visionMeta?: ChartExtraction['visionMeta']
  }
  visualRecognition: VisualIndicatorRecognition
  indicatorsSnapshot: IndicatorSnapshot
  specialists: SpecialistResult[]
  consensus: ConsensusResult
  nextCandleProjection?: NextCandleProjection
  stages: EngineStage[]
  generatedAt: string
  engineVersion: string
  /** 22.2: versão explícita do schema do resultado. */
  schemaVersion: string
  isSimulated: false
  /** New (optional) */
  dataIntegrity?: DataIntegrityReport
  confluence?: ConfluenceSummary
  diagnostics?: DiagnosticSnapshot
  engineWarnings?: string[]
  /** P3 2.8 */
  recognitionMode?: RecognitionMode
  /** 22.1: contexto informado pelo usuário / detectado. */
  userContext?: UserContext
  /** 22.4: nomes canônicos explícitos (sem ambiguidade). */
  setupQualityScore: number
  /** Score heurístico de direção (0-100) derivado do consenso; NÃO é probabilidade real. */
  heuristicDirectionScore: number
  /** Probabilidade estatística calibrada quando existir modelo válido; caso contrário null. */
  calibratedProbability: number | null
  /** 23.5: perfil de execução usado. */
  executionProfile?: ExecutionProfile
  /** 23.4: snapshot completo serializável (quando profile=auditoria ou solicitado). */
  snapshot?: AnalysisSnapshot
}

export interface CandlePattern {
  name: string
  description: string
  detected: boolean
  confidence?: number
  quality?: 'A' | 'B' | 'C'
  potential?: boolean
  contextAdjusted?: boolean
}

export interface Indicator {
  name: string
  signal: 'ALTA' | 'BAIXA' | 'NEUTRO'
  description: string
  value: string
}

export interface AnalysisRecord {
  id: string
  createdAt: string
  asset: string
  timeframe: Timeframe
  signal: Signal
  direction: Direction
  setupQuality: number
  statisticalProbability: number | null
  marketType: 'standard' | 'otc' | 'unknown'
  imageQuality: number
  candlesDetected: number
  specialistDirections: Record<string, Direction>
  reasons: string[]
  blockReasons: string[]
  outcome: 'pending' | 'win' | 'loss'
  profitLossValue: string
  notes: string
  imageUrl: string
}

export interface BacktestStats {
  total: number
  wins: number
  losses: number
  pending: number
  winRate: number | null
  /** 21.2/21.3: taxa de acerto direcional (mesmo que financeiro). */
  directionalAccuracy: number | null
  /** 21.3: taxa de resultado financeiro (considera payout/retorno líquido). */
  financialWinRate: number | null
  calls: number
  puts: number
  waits: number
  avgSetupQuality: number | null
  expectancy: number | null
  /** 21.2: payoff médio (ganho médio / perda média). */
  payoffAverage: number | null
  /** 21.2: profit factor (soma ganhos / soma perdas). */
  profitFactor: number | null
  /** 21.2: drawdown máximo em R. */
  drawdown: number | null
  /** 21.2: maior sequência de perdas. */
  maxLossStreak: number | null
  /** 21.2: MAE/MFE médios quando houver preços. */
  avgMAE: number | null
  avgMFE: number | null
  byTimeframe: Record<string, { total: number; wins: number; losses: number; winRate: number | null; expectancy: number | null; profitFactor: number | null }>
  bySignal: Record<string, { total: number; wins: number; losses: number; winRate: number | null; expectancy: number | null; profitFactor: number | null }>
  /** 21.2: agregações adicionais. */
  byAsset: Record<string, { total: number; wins: number; losses: number; winRate: number | null; expectancy: number | null; profitFactor: number | null }>
  byMarketType: Record<string, { total: number; wins: number; losses: number; winRate: number | null; expectancy: number | null; profitFactor: number | null }>
  byRegime: Record<string, { total: number; wins: number; losses: number; winRate: number | null; expectancy: number | null; profitFactor: number | null }>
  bySetup: Record<string, { total: number; wins: number; losses: number; winRate: number | null; expectancy: number | null; profitFactor: number | null }>
  /** 21.5: comparação por versão do motor. */
  byEngineVersion: Record<string, { total: number; wins: number; losses: number; winRate: number | null; expectancy: number | null; profitFactor: number | null }>
  /** Calibration / quality metrics (optional). */
  brierScore?: number | null
  logLoss?: number | null
  calibrationNote?: string
  /** 21.6: amostra mínima. */
  sampleSize: number
  minimumSampleSize: number
  sampleSufficient: boolean
  sampleWarning?: string | null
  /** 21.3: explicitação do critério financeiro. */
  payoutAssumption: number
  note: string
}

/** 23.4: snapshot completo da análise para replay/auditoria. */
export interface AnalysisSnapshot {
  snapshotVersion: '1.0'
  createdAt: string
  input: {
    imageDataUrl?: string | null
    imageHash?: string | null
    fileName?: string | null
    userContext?: UserContext
    options?: {
      platform?: ChartPlatformSelection
      recognitionMode?: RecognitionMode
      riskProfile?: RiskProfile
      executionProfile?: ExecutionProfile
    }
  }
  extraction: ChartExtraction | null
  visualRecognition: VisualIndicatorRecognition | null
  specialists: SpecialistResult[]
  consensus: ConsensusResult | null
  result: AnalysisResult | null
  timings?: {
    totalMs?: number
    byStage?: Record<string, number>
  }
}
