export const LANDING_PLANS = [
  {
    id: 'free',
    name: 'Free',
    tagline: 'Para organizar o dia.',
    featured: false,
    highlights: [
      'Hoje, hábitos e tarefas',
      'Metas, foco, ideias e compras',
      'Finanças do dia a dia',
      'praxIA para começar',
    ],
  },
  {
    id: 'pro',
    name: 'Pro',
    tagline: 'Para quem quer a IA trabalhando junto.',
    featured: true,
    highlights: [
      'Tudo do Free',
      'praxIA com mais conversa por dia',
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
    highlights: [
      'Tudo do Pro',
      'Clientes e vendas (CRM)',
      'Negócios e dinheiro de cada cliente',
      'Conteúdo e controle das tarefas da equipe de IA',
    ],
  },
];

export const PLANS_FOOTNOTE =
  'Os preços saem quando os planos pagos abrirem. No beta, quem tem convite usa tudo.';

export default LANDING_PLANS;
