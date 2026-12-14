// Metadados padrão e leitor simples de cabeçalho para os documentos legais em src/content/legal/.

export const LEGAL_TERMS_VERSION = '2026-12-14-rascunho';
export const LEGAL_UPDATED_AT = '14/12/2026';
export const LEGAL_CONTROLLER_PLACEHOLDER = 'Pendente: definição do responsável pelos dados';

/**
 * Lê cabeçalho opcional no formato:
 * ---
 * chave: valor
 * ---
 * Se o arquivo vier sem cabeçalho (ex.: troca direta por texto puro na junção), devolve os padrões.
 */
export function parseLegalMarkdown(raw, fallback = {}) {
  const source = String(raw || '').replace(/\r\n/g, '\n');
  const meta = {
    title: fallback.title || '',
    version: fallback.version || LEGAL_TERMS_VERSION,
    updatedAt: fallback.updatedAt || LEGAL_UPDATED_AT,
    status: fallback.status || 'Rascunho',
    controller: fallback.controller || LEGAL_CONTROLLER_PLACEHOLDER,
  };

  const match = source.match(/^---\n([\s\S]*?)\n---\n?([\s\S]*)$/);
  if (!match) {
    return { meta, body: source.trim() };
  }

  const headerLines = match[1].split('\n');
  for (const line of headerLines) {
    const idx = line.indexOf(':');
    if (idx <= 0) continue;
    const key = line.slice(0, idx).trim().toLowerCase();
    const val = line.slice(idx + 1).trim();
    if (!val) continue;
    if (key === 'title') meta.title = val;
    else if (key === 'version') meta.version = val;
    else if (key === 'updated_at' || key === 'date') meta.updatedAt = val;
    else if (key === 'status') meta.status = val;
    else if (key === 'controller') meta.controller = val;
  }

  return { meta, body: match[2].trim() };
}
