import { FORMATS, METRICS, ORIGINS, OWNERS, PROFILES, STAGES } from '../../lib/contentVocabulary.js';
import { BusinessError, invalid, isDate, oneOf, optionalDate, optionalText, plainBody, rejectUnknown, requiredText } from '../business/rules.js';
import { can } from './permissions.js';

export const stageOwner = Object.freeze({
  ideia: 'iris', pauta: 'athena', roteiro: 'athena', aprovacao: 'joao', produzido: 'athena', publicado: 'iris', medido: 'iris',
});
const preparation = { ideia: ['pauta', 'roteiro'], pauta: ['roteiro', 'ideia'], roteiro: ['aprovacao', 'pauta', 'ideia'] };
export const conflict = (code, message) => new BusinessError(409, code, message);

export function availableMoves(card, actor, approved) {
  if (card.stage === 'aprovacao' && approved && can(actor, 'produce')) return ['produzido'];
  if (card.stage === 'produzido' && can(actor, 'record')) return ['publicado'];
  return can(actor, 'edit') ? (preparation[card.stage] ?? []) : [];
}

export function instant(value) {
  const iso = /^(\d{4}-\d{2}-\d{2})T(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})$/;
  if (typeof value !== 'string' || !iso.test(value) || !isDate(value.slice(0, 10)) || !Number.isFinite(Date.parse(value))) {
    throw invalid('invalid_timestamp', 'Informe uma data e hora válidas com fuso horário.');
  }
  return new Date(value).toISOString();
}

const evidenceFields = { produzido: ['produced_url'], publicado: ['published_url', 'published_at'] };
export function moveInput(body) {
  const stage = choice('stage', plainBody(body).stage);
  rejectUnknown(body, ['expected_revision', 'stage', ...(evidenceFields[stage] ?? [])]);
  return stage;
}

export function movementFields(stage, body, at) {
  const fields = { stage, owner: stageOwner[stage] };
  if (stage === 'produzido') {
    fields.produced_url = link(body.produced_url ?? null);
    if (!fields.produced_url) throw conflict('material_required', 'Informe o link do material produzido.');
  }
  if (stage === 'publicado') {
    fields.published_url = link(body.published_url ?? null);
    if (!fields.published_url || !body.published_at) throw conflict('publication_required', 'Informe o link e o horário em que a peça foi publicada.');
    fields.published_at = instant(body.published_at);
    if (fields.published_at >= at) throw conflict('publication_in_future', 'Registre a publicação depois que ela acontecer.');
  }
  return fields;
}

export function measurement(result) {
  if (!result || result.alcance == null || !result.measured_at) throw conflict('result_required', 'Informe o alcance e a data da medição.');
  rejectUnknown(plainBody(result), [...Object.keys(METRICS), 'measured_at']);
  const values = {};
  for (const [key, label] of Object.entries(METRICS)) {
    if (!Object.hasOwn(result, key)) continue;
    const signed = key === 'seguidores_no_periodo';
    if (!Number.isSafeInteger(result[key]) || (!signed && result[key] < 0)) {
      throw invalid('invalid_metric', label + (signed ? ' precisa ser um número inteiro.' : ' precisa ser um inteiro maior ou igual a zero.'));
    }
    values[key] = result[key];
  }
  return JSON.stringify({ ...values, measured_at: instant(result.measured_at) });
}

const textFields = ['reference_url', 'target_date', 'script_text', 'script_url'];
const choices = {
  profile: PROFILES, format: Object.keys(FORMATS), origin: Object.keys(ORIGINS), owner: Object.keys(OWNERS), stage: Object.keys(STAGES),
};
const labels = { profile: 'Perfil', format: 'Formato', origin: 'Origem', owner: 'Responsável', stage: 'Etapa' };
export const choice = (field, value) => oneOf(value, choices[field], 'invalid_' + field, labels[field]);

/** Perfil fictício da conta demo (os perfis reais do vocabulário continuam fechados para o titular). */
const DEMO_PROFILE = /^demo\.[a-z0-9][a-z0-9._-]{0,30}$/;
const pick = (field, value, demo) => (field === 'profile' && demo && typeof value === 'string' && DEMO_PROFILE.test(value)
  ? value : choice(field, value));

export function filters(query, { demo = false } = {}) {
  rejectUnknown(query, ['profile', 'format', 'owner', 'stage']);
  return Object.fromEntries(Object.entries(query).map(([key, value]) => [key, pick(key, value, demo)]));
}

export function link(value) {
  const text = optionalText(value, 'Link');
  if (!text) return null;
  try {
    const url = new URL(text);
    if (['https:', 'http:'].includes(url.protocol) && url.hostname) return url.href;
  } catch { /* A mensagem abaixo vale também para link incompleto. */ }
  throw invalid('invalid_url', 'Informe um link completo que comece com https:// ou http://.');
}

export function cardFields(input, creating, { demo = false } = {}) {
  const body = plainBody(input);
  const required = ['title', 'profile', 'format', 'origin'];
  rejectUnknown(body, [...required, ...textFields, ...(creating ? [] : ['expected_revision'])]);
  const fields = {};
  for (const key of required) {
    if (creating || Object.hasOwn(body, key)) fields[key] = key === 'title'
      ? requiredText(body.title, 'title_required', 'Dê um título à peça.') : pick(key, body[key], demo);
  }
  for (const key of textFields) {
    if (!Object.hasOwn(body, key)) continue;
    if (key.endsWith('_url')) fields[key] = link(body[key]);
    else if (key === 'target_date') fields[key] = optionalDate(body[key], 'Data alvo');
    else fields[key] = optionalText(body[key], 'Roteiro');
  }
  return fields;
}
