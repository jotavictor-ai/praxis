// Selo da última carga do CRM: lê só o campo `last_import` do resumo (`GET /api/crm/summary`).
// Sem o campo (nulo, ausente ou data ilegível), o selo diz que não há data da carga. Nenhuma fonte fixa.
import { actorLabel } from './business.js';

const stampFormat = new Intl.DateTimeFormat('pt-BR', {
  timeZone: 'America/Fortaleza',
  day: '2-digit',
  month: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
});

/** Rótulo de quem fez a carga: no titular `joao` sai como Jota; na demo, como Titular. */
function importActorLabel(actor, { isDemo = false } = {}) {
  if (!actor) return '';
  if (actor === 'joao' && isDemo) return 'Titular';
  return actorLabel(actor);
}

/**
 * @param {{ applied_at?: string, source?: string|null, actor?: string|null }|null|undefined} lastImport
 * @returns {{ known: boolean, text: string }}
 */
export function crmLastImportLabel(lastImport, options = {}) {
  const at = lastImport?.applied_at ? new Date(lastImport.applied_at) : null;
  if (!at || Number.isNaN(at.getTime())) return { known: false, text: 'Sem data da carga' };
  const [date, time] = stampFormat.format(at).split(', ');
  const source = typeof lastImport.source === 'string' ? lastImport.source.trim() : '';
  const parts = [`Carga de ${date} às ${time}`, source, importActorLabel(lastImport.actor, options)].filter(Boolean);
  return { known: true, text: parts.join(' · ') };
}
