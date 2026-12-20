# TA Cross-Validation (4.6)

Validação cruzada opcional (offline) com biblioteca externa `technicalindicators`.

## Como executar

```bash
npm i -D technicalindicators
npm run test:ta:cross
```

Sem a dependência instalada, o script `test:ta:cross` faz **SKIP** e imprime este guia.

## Divergências esperadas (documentadas)

1. **Bollinger Bands (stdDev)**
   - Nosso motor: desvio-padrão **populacional** (N).
   - Algumas libs: desvio-padrão **amostral** (N-1).
   - Efeito: pequenas diferenças em upper/lower/bandwidth/%B.

2. **RSI (Wilder)**
   - Nosso motor: Wilder smoothing clássico.
   - Diferenças possíveis: inicialização da média de ganhos/perdas em algumas libs.

3. **ATR / ADX (Wilder)**
   - Nosso motor: Wilder smoothing.
   - Diferenças possíveis: janela inicial e alinhamento dos primeiros valores.

4. **MACD**
   - Nosso motor: EMA(12)-EMA(26), sinal EMA(9) sobre série MACD válida.
   - Diferenças possíveis: alinhamento/offset de arrays em libs diferentes.

5. **Stochastic**
   - Nosso motor: %K suavizado por SMA (smoothK), %D SMA de %K.
   - Diferenças possíveis: libs que usam EMA para suavização.

## Critério

- Diferenças pequenas e explicadas pelas convenções acima são aceitáveis.
- Divergências grandes devem ser investigadas como bug.
