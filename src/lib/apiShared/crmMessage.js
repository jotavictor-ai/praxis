export const MESSAGE_LIMIT = 1000;

export function messageError(template) {
  if (typeof template !== 'string' || !template.trim()) return 'Escreva a mensagem da campanha.';
  const remaining = template.replace(/\{(?:nome|loja)\}/g, '');
  if (/\{[^{}]*\}/.test(remaining)) return 'Variável desconhecida. Use {nome} ou {loja}.';
  if (/[{}]/.test(remaining)) return 'Confira as chaves da mensagem. Use {nome} ou {loja}.';
  return null;
}

export function renderMessage(template, contactName, storeName) {
  const error = messageError(template);
  if (error) throw new Error(error);
  const first = contactName?.trim().split(/\s+/)[0] || storeName;
  const rendered = template.replace(/\{(nome|loja)\}/g, (_, key) => key === 'nome' ? first : storeName);
  if ([...rendered].length > MESSAGE_LIMIT) throw new Error('A mensagem de uma das contas passou de 1000 caracteres.');
  return rendered;
}
