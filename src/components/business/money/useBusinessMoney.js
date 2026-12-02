import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { praxisApi } from '@/api/praxisClient';
import { buildSectionRead, isReadable } from '@/lib/readState';
import { hasMoneyReading } from '@/lib/businessMoney';

// Chaves debaixo de ['business']: salvar qualquer coisa em Negócios relê o dinheiro também.
export const MONEY_KEY = ['business', 'money'];
const summaryKey = (month) => [...MONEY_KEY, 'summary', month];
const receivablesKey = [...MONEY_KEY, 'receivables'];
const costsKey = (month) => [...MONEY_KEY, 'costs', month];
// A mesma lista que o arquivo do portfólio usa: o cache é dividido.
const dealsKey = ['business', 'deals', 'todos'];

/**
 * Leitura do dinheiro de um mês: resumo, parcelas, custos e negócios (para saber se há algum valor).
 * `keepMonth`: ao trocar de mês, segura o mês anterior na tela (esmaecido) até o novo chegar.
 * O vazio ("sem leitura") só vale depois das quatro leituras concluídas.
 */
export function useBusinessMoney(month, { keepMonth = false } = {}) {
  const placeholderData = keepMonth ? keepPreviousData : undefined;
  const summary = useQuery({ queryKey: summaryKey(month), queryFn: () => praxisApi.businessMoney.summary(month), placeholderData });
  const receivables = useQuery({ queryKey: receivablesKey, queryFn: () => praxisApi.businessMoney.receivables() });
  const costs = useQuery({ queryKey: costsKey(month), queryFn: () => praxisApi.businessMoney.costs(month), placeholderData });
  const deals = useQuery({ queryKey: dealsKey, queryFn: () => praxisApi.business.deals.list() });

  const read = buildSectionRead([summary, receivables, costs, deals]);
  const loaded =
    isReadable(read) &&
    Boolean(summary.data) &&
    Array.isArray(receivables.data) &&
    Array.isArray(costs.data) &&
    Array.isArray(deals.data);
  const hasReading = loaded && hasMoneyReading({ receivables: receivables.data, costs: costs.data, deals: deals.data });

  return {
    read,
    loaded,
    hasReading,
    switching: summary.isPlaceholderData || costs.isPlaceholderData,
    summary: summary.data,
    receivables: receivables.data || [],
    costs: costs.data || [],
    deals: deals.data || [],
  };
}
