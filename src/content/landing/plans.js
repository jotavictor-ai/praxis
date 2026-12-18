// Preços confirmados pelo João em 15/12/2026. Cópia exata de api/lib/plans.js (o front não importa de /api);
// api/plans.landing-parity.test.mjs trava a igualdade. Anual é pagamento à vista, sem parcelamento.
// Preço visível não abre compra: o botão continua "Pedir convite" e a cobrança segue desligada.
export const LANDING_PLANS = [
  {
    id: 'free',
    name: 'Free',
    tagline: 'Para organizar o dia.',
    featured: false,
    prices: { monthly_cents: 0, yearly_cents: 0 },
    highlights: [
      'Hoje, hábitos e tarefas',
      'Metas, foco, ideias e compras',
      'Finanças do dia a dia',
      'PraxIA para começar',
    ],
  },
  {
    id: 'pro',
    name: 'Pro',
    tagline: 'Para quem quer a IA trabalhando junto.',
    featured: true,
    prices: { monthly_cents: 2990, yearly_cents: 29900 },
    highlights: [
      'Tudo do Free',
      'PraxIA com mais conversa por dia',
      'Fale em vez de digitar',
      'Ligue a IA que você já usa',
      'Finanças completas e revisões da semana',
    ],
  },
  {
    id: 'business',
    name: 'Business',
    tagline: 'Para quem toca um negócio.',
    featured: false,
    prices: { monthly_cents: 4990, yearly_cents: 49900 },
    highlights: [
      'Tudo do Pro',
      'Clientes e vendas (CRM)',
      'Negócios e dinheiro de cada cliente',
      'Conteúdo e controle das tarefas da equipe de IA',
    ],
  },
];

/** Centavos em reais. Valor redondo sai sem centavos: 29900 → "R$ 299"; 2990 → "R$ 29,90". */
export function formatLandingPrice(cents) {
  const value = Number(cents);
  if (!Number.isInteger(value) || value < 0) return '';
  const reais = String(Math.floor(value / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  const centavos = value % 100;
  return centavos === 0 ? `R$ ${reais}` : `R$ ${reais},${String(centavos).padStart(2, '0')}`;
}

/** Texto de preço de um cartão: valor principal, sufixo e linha de baixo. */
export function landingPriceLines(plan) {
  const prices = plan?.prices;
  if (!prices) return null;
  if (prices.monthly_cents === 0) return { main: 'Grátis', suffix: '', sub: 'Sem cobrança' };
  return {
    main: formatLandingPrice(prices.monthly_cents),
    suffix: '/mês',
    sub: `ou ${formatLandingPrice(prices.yearly_cents)} por ano, à vista`,
  };
}

const pricesOf = (id) => LANDING_PLANS.find((p) => p.id === id).prices;
const pro = pricesOf('pro');
const business = pricesOf('business');

/** Resposta de "Quanto vai custar?" (Landing com e sem JavaScript). */
export const PRICE_ANSWER =
  `O Free é de graça. O Pro custa ${formatLandingPrice(pro.monthly_cents)} por mês ou ${formatLandingPrice(pro.yearly_cents)} por ano à vista, `
  + `e o Business, ${formatLandingPrice(business.monthly_cents)} por mês ou ${formatLandingPrice(business.yearly_cents)} por ano à vista. `
  + 'No beta, quem tem convite usa tudo sem pagar; a cobrança começa quando os planos pagos abrirem.';

export const PLANS_FOOTNOTE =
  'No beta, quem tem convite usa tudo sem pagar. A cobrança começa quando os planos pagos abrirem.';

export default LANDING_PLANS;
