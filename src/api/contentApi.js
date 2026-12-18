export function contentApiModule(request) {
  const cards = '/api/content/cards';
  const path = id => cards + '/' + encodeURIComponent(id);
  const write = (url, method, data) => request(url, { method, body: JSON.stringify(data) });
  return { content: {
    list(filters = {}) {
      const query = new URLSearchParams(Object.entries(filters).filter(([, value]) => value));
      return request(cards + (query.size ? '?' + query : ''));
    },
    get: id => request(path(id)),
    create: data => write(cards, 'POST', data),
    edit: (id, data) => write(path(id), 'PATCH', data),
    action: (id, action, data) => write(path(id) + '/' + action, 'POST', data),
    simpleStage: (id, data) => write(path(id) + '/simple-stage', 'POST', data),
    quickResult: (id, data) => write(path(id) + '/quick-result', 'POST', data),
    saveDraft: (id, data) => write(path(id) + '/draft', 'POST', data),
    acceptDraft: (id, data) => write(path(id) + '/draft/accept', 'POST', data),
    discardDraft: (id, data) => write(path(id) + '/draft/discard', 'POST', data),
  } };
}
