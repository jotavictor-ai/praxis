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
    createReceivable: (data) =>
      request('/api/business/money/receivables', { method: 'POST', body: JSON.stringify(data) }),
    markReceived: (id, data = {}) =>
      request(`/api/business/money/receivables/${enc(id)}/receive`, { method: 'POST', body: JSON.stringify(data) }),
    getGoal: () => request('/api/business/money/goal'),
    setGoal: (monthly_goal_cents) =>
      request('/api/business/money/goal', { method: 'PUT', body: JSON.stringify({ monthly_goal_cents }) }),
    costs: (month) => request(`/api/business/money/costs${query({ month })}`),
    /** Troca o rateio inteiro do custo: allocations = [{ deal, share_bps }] (deal: id ou slug). */
    replaceAllocations: (costId, allocations) =>
      request(`/api/business/money/costs/${enc(costId)}/allocations`, { method: 'PUT', body: JSON.stringify({ allocations }) }),
  },
});
