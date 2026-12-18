import { FORMATS, METRICS, ORIGINS, OWNERS, PROFILES, SIMPLE_STAGES, STAGES } from '../../lib/contentVocabulary.js';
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
// eslint-disable-next-line no-control-regex
const CONTROL_CHARS = /[\x00-\x1f\x7f]/;

function clientProfile(value) {
  if (typeof value !== 'string') throw invalid('invalid_profile', 'Informe um nome válido para o canal.');
  const cleaned = value.trim().replace(/^@+/, '').trim();
  if (!cleaned || cleaned.length > 40 || CONTROL_CHARS.test(cleaned)) {
    throw invalid('invalid_profile', 'Informe um nome de canal com até 40 caracteres.');
  }
  return cleaned;
}

const pick = (field, value, { demo = false, client = false } = {}) => {
  if (field === 'profile') {
    if (demo && typeof value === 'string' && DEMO_PROFILE.test(value)) return value;
    if (client) return clientProfile(value);
  }
  return choice(field, value);
};

export function filters(query, scope = {}) {
  rejectUnknown(query, ['profile', 'format', 'owner', 'stage']);
  return Object.fromEntries(Object.entries(query).map(([key, value]) => [key, pick(key, value, scope)]));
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

export function cardFields(input, creating, scope = {}) {
  const body = plainBody(input);
  const required = ['title', 'profile', 'format', 'origin'];
  rejectUnknown(body, [...required, ...textFields, ...(creating ? [] : ['expected_revision'])]);
  const fields = {};
  for (const key of required) {
    if (creating || Object.hasOwn(body, key)) {
      if (key === 'title') {
        fields.title = requiredText(body.title, 'title_required', 'Dê um título à peça.');
      } else if (creating && scope.client && key === 'profile' && (body.profile === undefined || body.profile === null || body.profile === '')) {
        fields.profile = 'principal';
      } else if (creating && scope.client && key === 'origin' && (body.origin === undefined || body.origin === null || body.origin === '')) {
        fields.origin = 'joao';
      } else {
        fields[key] = pick(key, body[key], scope);
      }
    }
  }
  for (const key of textFields) {
    if (!Object.hasOwn(body, key)) continue;
    if (key.endsWith('_url')) fields[key] = link(body[key]);
    else if (key === 'target_date') fields[key] = optionalDate(body[key], 'Data alvo');
    else fields[key] = optionalText(body[key], 'Roteiro');
  }
  return fields;
}

export function simpleStageInput(body) {
  const raw = plainBody(body);
  rejectUnknown(raw, ['expected_revision', 'stage']);
  return oneOf(raw.stage, Object.keys(SIMPLE_STAGES), 'invalid_stage', 'Etapa');
}

export function quickResultInput(body) {
  const raw = plainBody(body);
  rejectUnknown(raw, ['expected_revision', 'views', 'comments', 'learning']);
  const out = {};
  for (const [field, label] of [['views', 'Visualizações'], ['comments', 'Comentários']]) {
    if (!Object.hasOwn(raw, field)) continue;
    if (raw[field] === null || raw[field] === '') {
      out[field] = null;
      continue;
    }
    if (!Number.isSafeInteger(raw[field]) || raw[field] < 0) {
      throw invalid('invalid_metric', label + ' precisa ser um número inteiro maior ou igual a zero.');
    }
    out[field] = raw[field];
  }
  if (Object.hasOwn(raw, 'learning')) {
    out.learning = optionalText(raw.learning, 'Anotação');
  }
  return out;
}

export function draftInput(body) {
  const raw = plainBody(body);
  rejectUnknown(raw, ['expected_revision', 'kind', 'text']);
  const kind = oneOf(raw.kind, ['idea', 'script'], 'invalid_draft_kind', 'Tipo de rascunho');
  const text = requiredText(raw.text, 'draft_text_required', 'O rascunho precisa de texto.');
  if (text.length > 4000) throw invalid('draft_too_long', 'O rascunho passou do limite de 4000 caracteres.');
  return { kind, text };
}
