// Negócios (/api/business). Sem cópia offline nesta fase: falha de leitura aparece como falha.
const enc = encodeURIComponent;

function query(params = {}) {
  const entries = Object.entries(params).filter(([, value]) => value !== undefined && value !== null && value !== '');
  return entries.length ? `?${new URLSearchParams(entries).toString()}` : '';
}

export const businessApiModule = (request) => ({
  business: {
    overview: () => request('/api/business/overview'),
    clients: {
      list: (params = {}) => request(`/api/business/clients${query(params)}`),
      get: (id) => request(`/api/business/clients/${enc(id)}`),
      create: (data) => request('/api/business/clients', { method: 'POST', body: JSON.stringify(data) }),
      update: (id, data) => request(`/api/business/clients/${enc(id)}`, { method: 'PATCH', body: JSON.stringify(data) }),
    },
    deals: {
      list: (params = {}) => request(`/api/business/deals${query(params)}`),
      get: (id) => request(`/api/business/deals/${enc(id)}`),
      create: (data) => request('/api/business/deals', { method: 'POST', body: JSON.stringify(data) }),
      update: (id, data) => request(`/api/business/deals/${enc(id)}`, { method: 'PATCH', body: JSON.stringify(data) }),
      changeStage: (id, data) => request(`/api/business/deals/${enc(id)}/stage`, { method: 'POST', body: JSON.stringify(data) }),
    },
    events: {
      list: (params = {}) => request(`/api/business/events${query(params)}`),
      create: (data) => request('/api/business/events', { method: 'POST', body: JSON.stringify(data) }),
    },
    activity: (params = {}) => request(`/api/business/activity${query(params)}`),
  },
});
