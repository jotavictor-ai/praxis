// Infra do Mission Control (/api/infra). Só leitura, mais o PATCH dos negócios ligados a um monitor.
// Sem cópia offline: leitura que falha aparece como falha, nunca como "tudo certo".
const enc = encodeURIComponent;

export const infraApiModule = (request) => ({
  infra: {
    overview: () => request('/api/infra/overview'),
    monitors: {
      list: ({ deal } = {}) => request(deal ? `/api/infra/monitors?deal=${enc(deal)}` : '/api/infra/monitors'),
      readings: (key, { limit = 30 } = {}) => request(`/api/infra/monitors/${enc(key)}/readings?limit=${enc(limit)}`),
      update: (key, data) => request(`/api/infra/monitors/${enc(key)}`, { method: 'PATCH', body: JSON.stringify(data) }),
    },
  },
});
