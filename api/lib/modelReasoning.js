/**
 * Esforço de raciocínio por modelo no endpoint OpenAI do Gemini.
 *
 * A PraxIA e o parse de voz pedem o mínimo de raciocínio (resposta curta e barata). O nome do valor muda
 * por família: os modelos "flash" aceitam `none`, mas os "flash-lite" respondem 400 ("Request contains an
 * invalid argument") a `none` e aceitam `minimal` (medido em 15/12/2026 com gemini-3.5-flash-lite). Sem
 * este ajuste a troca de modelo por env derruba em silêncio a PraxIA para as respostas por regra e o parse
 * de voz para o interpretador local.
 */
export function reasoningEffortFor(model) {
  return /flash-lite/i.test(String(model || '')) ? 'minimal' : 'none';
}
