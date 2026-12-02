// Dinheiro do negócio (/api/business/money). Sem cópia offline: falha de leitura aparece como falha.
// Fica numa chave própria (`businessMoney`): a chave `business` já é do módulo de negócios.
const enc = encodeURIComponent;

function query(params = {}) {
  const entries = Object.entries(params).filter(([, value]) => value !== undefined && value !== null && value !== '');
  return entries.length ? `?${new URLSearchParams(entries).toString()}` : '';
}

export const businessMoneyApiModule = (request) => ({
  businessMoney: {
    summary: (month) => request(`/api/business/money/summary${query({ month })}`),
    receivables: (params = {}) => request(`/api/business/money/receivables${query(params)}`),
    costs: (month) => request(`/api/business/money/costs${query({ month })}`),
    /** Troca o rateio inteiro do custo: allocations = [{ deal, share_bps }] (deal: id ou slug). */
    replaceAllocations: (costId, allocations) =>
      request(`/api/business/money/costs/${enc(costId)}/allocations`, { method: 'PUT', body: JSON.stringify({ allocations }) }),
  },
});
