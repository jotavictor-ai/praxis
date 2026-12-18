/**
 * Catálogo de planos e direitos (FROZEN LF2/3 seção 4). Função pura, sem I/O.
 * O front recebe o catálogo por GET /api/billing/plans; não copia preço.
 * Preços confirmados pelo João em 15/12/2026 (`confirmed: true`): Pro R$ 29,90/mês ou R$ 299/ano à vista,
 * Business R$ 49,90/mês ou R$ 499/ano à vista, Free grátis. Sem anual parcelado.
 * Preço visível não liga cobrança: comprar continua exigindo PRAXIS_BILLING e as chaves do Asaas.
 */

/** Ids estáveis dos direitos. A ordem é a do contrato. */
export const ENTITLEMENTS = Object.freeze([
  'core', 'praxia_basic', 'praxia_plus', 'voice', 'mcp', 'finance_full', 'reviews_smart',
  'crm', 'content', 'business', 'governance',
]);

const FREE = ['core', 'praxia_basic'];
const PRO = [...FREE, 'praxia_plus', 'voice', 'mcp', 'finance_full', 'reviews_smart'];
const BUSINESS = [...PRO, 'crm', 'content', 'business', 'governance'];

function deepFreeze(value) {
  if (value && typeof value === 'object') {
    for (const item of Object.values(value)) deepFreeze(item);
    Object.freeze(value);
  }
  return value;
}

/**
 * praxia_daily: teto diário da PraxIA pelo plano, aplicado só com PRAXIS_PLAN_ENFORCEMENT=1.
 * null = sem teto do plano (interno e demo seguem a cota de env de hoje).
 * Textos (name, tagline, highlights) vão para a tela: sem termo técnico (princípio 7).
 */
export const PLAN_CATALOG = deepFreeze({
  free: {
    id: 'free',
    name: 'Free',
    tagline: 'Para organizar o dia.',
    entitlements: FREE,
    highlights: ['Hoje, hábitos e tarefas', 'Metas, foco, ideias e compras', 'Finanças do dia a dia', 'PraxIA para começar'],
    praxia_daily: 10,
    prices: { monthly_cents: 0, yearly_cents: 0 },
    purchasable: false,
    confirmed: true,
  },
  pro: {
    id: 'pro',
    name: 'Pro',
    tagline: 'Para quem quer a IA trabalhando junto.',
    entitlements: PRO,
    highlights: [
      'Tudo do Free',
      'PraxIA com mais conversa por dia',
      'Fale em vez de digitar',
      'Ligue a IA que você já usa',
      'Finanças completas e revisões da semana',
    ],
    praxia_daily: 60,
    prices: { monthly_cents: 2990, yearly_cents: 29900 },
    purchasable: true,
    confirmed: true,
  },
  business: {
    id: 'business',
    name: 'Business',
    tagline: 'Para quem toca um negócio.',
    entitlements: BUSINESS,
    highlights: [
      'Tudo do Pro',
      'Clientes e vendas (CRM)',
      'Negócios e dinheiro de cada cliente',
      'Conteúdo e controle das tarefas da equipe de IA',
    ],
    praxia_daily: 150,
    prices: { monthly_cents: 4990, yearly_cents: 49900 },
    purchasable: true,
    confirmed: true,
  },
  interno: {
    id: 'interno',
    name: 'Conta principal',
    tagline: 'Tudo liberado.',
    entitlements: [...ENTITLEMENTS],
    highlights: ['Tudo liberado'],
    praxia_daily: null,
    prices: null,
    purchasable: false,
    confirmed: false,
  },
  demo: {
    id: 'demo',
    name: 'Demonstração',
    tagline: 'Experimente a Praxis.',
    entitlements: [...ENTITLEMENTS],
    highlights: ['Tudo liberado na demonstração'],
    praxia_daily: null,
    prices: null,
    purchasable: false,
    confirmed: false,
  },
});

/** Planos que a pessoa compra, na ordem da tela. */
export const PURCHASABLE_PLANS = Object.freeze(['pro', 'business']);
export const BILLING_CYCLES = Object.freeze(['monthly', 'yearly']);

/** Preços da vitrine confirmados pelo João: tela de Assinatura e Landing mostram os valores. Não abre compra. */
export const PRICES_CONFIRMED = ['free', 'pro', 'business'].every((id) => PLAN_CATALOG[id].confirmed === true);

const RANK = Object.freeze({ free: 0, pro: 1, business: 2 });

/** Plano conhecido do catálogo ou 'free'. */
export function normalizePlan(plan) {
  return typeof plan === 'string' && Object.hasOwn(PLAN_CATALOG, plan) ? plan : 'free';
}

/** Direitos do plano (cópia). Plano desconhecido = Free. */
export function planEntitlements(plan) {
  return [...PLAN_CATALOG[normalizePlan(plan)].entitlements];
}

/** free < pro < business. interno e demo não entram na escada de compra (valem como free aqui). */
export function planRank(plan) {
  return RANK[plan] ?? 0;
}

/** Preço em centavos do plano no ciclo; null para plano sem preço ou ciclo inválido. */
export function priceFor(plan, cycle) {
  const entry = Object.hasOwn(PLAN_CATALOG, plan) ? PLAN_CATALOG[plan] : null;
  if (!entry?.prices) return null;
  if (cycle === 'monthly') return entry.prices.monthly_cents;
  if (cycle === 'yearly') return entry.prices.yearly_cents;
  return null;
}

/** Teto diário da PraxIA pelo plano efetivo; null = sem teto do plano. */
export function praxiaDailyLimit(plan) {
  return PLAN_CATALOG[normalizePlan(plan)].praxia_daily;
}

/** Plano comprável mais barato que inclui o direito (para a mensagem do 402). */
export function requiredPlanFor(entitlement) {
  return PURCHASABLE_PLANS.find((id) => PLAN_CATALOG[id].entitlements.includes(entitlement)) ?? null;
}

export function planName(plan) {
  return PLAN_CATALOG[normalizePlan(plan)].name;
}
