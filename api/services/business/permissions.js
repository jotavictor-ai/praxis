/**
 * Mission Control, fase 5A: quem pode gravar o quê. Matriz única para /api/business,
 * /api/business/money, /api/infra e as integrações financeiras; as rotas (e o registro de evento, que precisa da categoria do
 * negócio) chamam `authorize` antes de gravar. Leitura não passa por aqui: é livre para quem entrou.
 *
 * Limite assumido (PRD 3.5): com chave única, o autor vem do cabeçalho declarado, não é provado. A
 * matriz organiza a casa e evita acidente de agente; não é barreira contra agente mal-intencionado.
 *
 * Fora da matriz: 403 `actor_forbidden` com a frase do que aquele autor pode fazer naquela área.
 * Exceção mantida da fase 1: agente que manda `money_confirmed` recebe 403 `money_confirm_forbidden`.
 */
import { BusinessError, MANUAL_EVENT_KINDS, MONEY_FIELDS } from './rules.js';

const EVERY_KIND = MANUAL_EVENT_KINDS;
const OWNERS = ['joao', 'ana', 'alfred'];

/** Campos de dinheiro do PATCH de negócio: os mesmos que o lote do Midas grava (valores e horas). */
export const DEAL_MONEY_FIELDS = Object.freeze([...MONEY_FIELDS, 'hours_setup', 'hours_support_month']);
/** Campos que não pedem permissão própria no PATCH (só conferem a leitura feita). */
const NEUTRAL_FIELDS = ['expected_revision'];

/** Congela a matriz inteira (listas internas também): ninguém muda permissão em tempo de execução. */
function deepFreeze(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const inner of Object.values(value)) deepFreeze(inner);
  }
  return value;
}

/**
 * Ação -> área, frase e quem pode. `event.create` é por autor: tipos aceitos e, se houver, a única
 * categoria de negócio onde ele registra (sem categoria = cliente ou qualquer negócio).
 */
export const PERMISSIONS = deepFreeze({
  'client.write': { area: 'negocios', label: 'criar e editar cliente', actors: OWNERS },
  'deal.create': { area: 'negocios', label: 'criar negócio', actors: OWNERS },
  'deal.general': { area: 'negocios', label: 'editar os campos gerais do negócio', actors: OWNERS },
  'deal.money': { area: 'negocios', label: 'editar os campos de dinheiro do negócio', actors: [...OWNERS, 'midas'] },
  'deal.contract_ref': { area: 'negocios', label: 'editar o contract_ref do negócio', actors: [...OWNERS, 'seneca'] },
  'deal.confirm': { area: 'negocios', label: 'confirmar valores (money_confirmed)', actors: ['joao'] },
  'deal.stage': { area: 'negocios', label: 'trocar estágio', actors: OWNERS },
  'event.create': {
    area: 'negocios',
    rules: {
      joao: { kinds: EVERY_KIND }, ana: { kinds: EVERY_KIND }, alfred: { kinds: EVERY_KIND },
      midas: { kinds: ['dinheiro'] },
      argos: { kinds: ['incidente'] },
      seneca: { kinds: ['decisao', 'nota'] },
      athena: { kinds: ['entrega', 'nota'], category: 'conteudo' },
      ia: { kinds: ['nota', 'entrega', 'decisao'] },
    },
  },
  'money.ingest': { area: 'dinheiro', label: 'enviar o lote de dinheiro', actors: ['joao', 'midas'] },
  'money.allocations': { area: 'dinheiro', label: 'trocar o rateio de custo', actors: ['joao', 'midas'] },
  'money.receivable': { area: 'dinheiro', label: 'registrar e marcar recebimento', actors: ['joao'] },
  'money.goal': { area: 'dinheiro', label: 'definir a meta mensal de negócios', actors: ['joao'] },
  'finance.ingest': { area: 'dinheiro', label: 'enviar dados do Pluggy', actors: ['joao', 'midas'] },
  'finance.sync': { area: 'dinheiro', label: 'sincronizar Pierre', actors: ['joao', 'pierre'] },
  'crm.write': { area: 'crm', label: 'editar contas e contatos', actors: [...OWNERS, 'atlas'] },
  // Atlas é o responsável pela parte RCA do CRM (João, 07/12/26); A.N.A. segue podendo importar.
  'crm.import': { area: 'crm', label: 'importar a carteira', actors: ['ana', 'atlas'] },
  'infra.ingest': { area: 'infra', label: 'enviar o lote de infra', actors: ['joao', 'argos'] },
  'infra.monitor': { area: 'infra', label: 'ajustar monitor (ativo, ordem e negócios)', actors: OWNERS },
});

const NAMES = { joao: 'João', ana: 'A.N.A.', alfred: 'Alfred', midas: 'Midas', argos: 'Argos', seneca: 'Sêneca', athena: 'Athena', pierre: 'Pierre', ia: 'IA conectada' };
const AREAS = { negocios: 'negócios', dinheiro: 'dinheiro do negócio', infra: 'infra', crm: 'CRM' };

function eventLabel(rule) {
  const kinds = rule.kinds === EVERY_KIND ? 'de qualquer tipo manual' : rule.kinds.join(' ou ');
  return `registrar evento ${kinds}${rule.category ? ` só em negócio de categoria ${rule.category}` : ''}`;
}

/** O que o autor pode gravar, por área (frases curtas, na ordem da matriz). */
export function allowedFor(actor) {
  const out = { negocios: [], dinheiro: [], infra: [], crm: [] };
  for (const entry of Object.values(PERMISSIONS)) {
    const rule = entry.rules?.[actor];
    if (rule) out[entry.area].push(eventLabel(rule));
    else if (entry.actors?.includes(actor)) out[entry.area].push(entry.label);
  }
  return out;
}

function forbidden(actor, area, what, code = 'actor_forbidden') {
  const name = NAMES[actor] ?? actor;
  const can = allowedFor(actor);
  const here = can[area];
  const elsewhere = Object.entries(can).filter(([key, list]) => key !== area && list.length)
    .map(([key, list]) => `em ${AREAS[key]}: ${list.join('; ')}`);
  const tail = here.length
    ? `Em ${AREAS[area]}, ${name} pode: ${here.join('; ')}.`
    : `Em ${AREAS[area]}, ${name} não grava nada${elsewhere.length ? `; grava ${elsewhere.join(' | ')}` : ''}.`;
  return new BusinessError(403, code, `${name} não pode ${what}. ${tail}`);
}

/** Grupos de permissão que um PATCH de negócio pede, pelos campos enviados. Campo desconhecido = geral. */
export function dealPatchActions(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return [];
  const actions = new Set();
  for (const field of Object.keys(body)) {
    if (NEUTRAL_FIELDS.includes(field)) continue;
    if (field === 'money_confirmed') actions.add('deal.confirm');
    else if (field === 'contract_ref') actions.add('deal.contract_ref');
    else if (DEAL_MONEY_FIELDS.includes(field)) actions.add('deal.money');
    else actions.add('deal.general');
  }
  return [...actions];
}

/**
 * Confere se `actor` pode fazer `action`; lança 403 se não. Contexto por ação:
 * - `deal.patch`: `{ body }` (o autor precisa poder TODOS os grupos de campos enviados);
 * - `event.create`: `{ kind, entity_type, category }` (categoria do negócio; `null` para cliente).
 */
export function authorize(actor, action, context = {}) {
  if (action === 'deal.patch') {
    const actions = dealPatchActions(context.body);
    // money_confirmed primeiro: o código da fase 1 (`money_confirm_forbidden`) continua o mesmo.
    if (actions.includes('deal.confirm') && !PERMISSIONS['deal.confirm'].actors.includes(actor)) {
      throw forbidden(actor, 'negocios', 'confirmar valores: só o João, pela sessão, confirma', 'money_confirm_forbidden');
    }
    const denied = actions.filter((name) => !PERMISSIONS[name].actors.includes(actor));
    if (denied.length) throw forbidden(actor, 'negocios', denied.map((name) => PERMISSIONS[name].label).join(' nem '));
    return;
  }
  const entry = PERMISSIONS[action];
  if (!entry) throw new TypeError(`authorize: ação desconhecida ${action}`);
  if (entry.rules) {
    const rule = entry.rules[actor];
    const { kind, entity_type: entityType, category } = context;
    const fits = rule && rule.kinds.includes(kind) && (!rule.category || (entityType === 'deal' && category === rule.category));
    const where = entityType === 'client' ? ' em cliente' : entityType === 'deal' ? ` em negócio de categoria ${category}` : '';
    if (!fits) throw forbidden(actor, entry.area, `registrar evento ${kind}${where}`);
    return;
  }
  if (!entry.actors.includes(actor)) throw forbidden(actor, entry.area, entry.label);
}
