/**
 * Preço por modelo para o medidor de custo da praxIA (FROZEN Fase 5, seção 3). Função pura, sem I/O.
 *
 * US$ por milhão de tokens de entrada e de saída, no endpoint pago da API Gemini.
 * Data desta tabela: 2026-12-15. Fonte: https://ai.google.dev/gemini-api/docs/pricing
 * ATENÇÃO (para a A.N.A. conferir antes de confiar no custo): esta execução não tinha rede (contrato da
 * Fase 5), então os valores NÃO foram lidos da página no dia. São os valores de referência que o executor
 * conhecia para as famílias "flash-lite" e "flash" e devem ser trocados pelos da página, mantendo a data.
 * O custo é ESTIMADO: o medidor mostra ordem de grandeza por dono, não substitui a fatura do Google.
 */

const SOURCE = 'https://ai.google.dev/gemini-api/docs/pricing';
const AS_OF = '2026-12-15';

export const AI_PRICES = Object.freeze({
  'gemini-3.5-flash-lite': Object.freeze({ input_usd_per_million: 0.10, output_usd_per_million: 0.40, as_of: AS_OF, source: SOURCE, confirmed: false }),
  'gemini-3.5-flash': Object.freeze({ input_usd_per_million: 0.50, output_usd_per_million: 3.00, as_of: AS_OF, source: SOURCE, confirmed: false }),
});

const tokens = (value) => (Number.isInteger(value) && value > 0 ? value : 0);

/** Modelo fora da tabela: o preço mais caro dela (estimativa conservadora, nunca custo zero). */
function priceOf(model) {
  if (Object.hasOwn(AI_PRICES, model)) return AI_PRICES[model];
  const entries = Object.values(AI_PRICES);
  return {
    input_usd_per_million: Math.max(...entries.map((p) => p.input_usd_per_million)),
    output_usd_per_million: Math.max(...entries.map((p) => p.output_usd_per_million)),
  };
}

/**
 * Custo estimado em micro-dólares (1e-6 US$), inteiro. Como o preço é por milhão de tokens,
 * micro-dólares = tokens × preço (US$/milhão).
 */
export function estimateCostMicros(model, { input_tokens, output_tokens } = {}) {
  const price = priceOf(String(model || ''));
  return Math.round(tokens(input_tokens) * price.input_usd_per_million + tokens(output_tokens) * price.output_usd_per_million);
}
