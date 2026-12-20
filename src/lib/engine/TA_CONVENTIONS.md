# TA Conventions (Nexus Trader Engine)

Este documento atende ao item 4.3 do plano (Parte 2): convenções numéricas e parâmetros padrão.

## Convenções

- **StdDev (Bollinger):** populacional (`N` no denominador), não amostral (`N-1`).
  - Motivo: consistência com implementações comuns de Bollinger em trading.
  - Impacto: diferença pequena para janelas >= 20.
- **SMA:** média aritmética simples da janela.
- **EMA:** semente = SMA(period) no primeiro valor válido; multiplicador `k = 2/(period+1)`.
- **RSI:** Wilder smoothing (média suavizada de ganhos/perdas com fator `1/period`).
- **ATR:** True Range + Wilder smoothing.
- **ADX:** Wilder smoothing para +DM/-DM/TR e suavização de DX.
- **MACD:** `MACD = EMA(fast) - EMA(slow)`, `signal = EMA(MACD, signalPeriod)`, `hist = MACD - signal`.
- **Bollinger:** `middle=SMA`, `upper/lower=middle ± mult*stdDev(pop)`, `%B=(close-lower)/(upper-lower)`.
- **Stochastic:** `%K` bruto por janela, suavização SMA (`smoothK`), `%D` SMA de `%K` (`smoothD`).
- **CCI:** `(TP - SMA(TP)) / (0.015 * meanDeviation)`.
- **Williams %R:** `((HH - close) / (HH-LL)) * -100`.
- **VWAP/OBV/Volume:** no motor atual são **proxies** quando não há volume real da corretora.

## Parâmetros padrão

- RSI: 14 (rápido: 7)
- Bollinger: 20, 2
- MACD: 12, 26, 9
- Stochastic: 14, 3, 3
- ATR: 14
- ADX: 14
- CCI: 20
- Williams %R: 14

## Indicadores de calibração (4.4)

- `atrPercent`: ATR normalizado pelo preço (volatilidade relativa).
- `normalizedSlope`: inclinação normalizada (% por barra) para comparar escalas.
- `kaufmanEfficiencyRatio`: eficiência direcional (0=chop, 1=tendência limpa).
- `zScore`: desvio padronizado do preço (estiramento/mean reversion).

Esses indicadores são usados no regime/consenso para filtro de chop e cautela.
