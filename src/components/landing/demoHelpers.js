export const DEMO_ERROR_MESSAGES = {
  busy: 'Muita gente testando agora. Tente de novo em alguns minutos.',
  unavailable: 'Não deu para abrir a demonstração agora. Tente de novo.',
};

/**
 * Mapeia falhas do POST /api/auth/demo (contrato FROZEN 3.1) para a acao de tela do COPY.
 */
export function classifyDemoError(err) {
  const status = err?.status;
  const code = err?.body?.code;

  if (status === 409 || code === 'already_signed_in') {
    return { action: 'navigate_app', message: '' };
  }
  if (status === 403 || code === 'demo_disabled') {
    return { action: 'disable_demo', message: '' };
  }
  if (status === 429 || code === 'demo_busy') {
    return { action: 'error', message: DEMO_ERROR_MESSAGES.busy };
  }
  return { action: 'error', message: DEMO_ERROR_MESSAGES.unavailable };
}

/**
 * Navegacao por teclado para abas horizontais e verticais (role="tablist").
 */
export function nextTabIndex(current, key, length) {
  if (!length) return null;
  if (key === 'ArrowRight' || key === 'ArrowDown') return (current + 1) % length;
  if (key === 'ArrowLeft' || key === 'ArrowUp') return (current - 1 + length) % length;
  if (key === 'Home') return 0;
  if (key === 'End') return length - 1;
  return null;
}

export const PRAXIA_HERO_CHUNKS = [
  'amanhã 9h',
  'reunião com a Carla,',
  'pagar a luz',
  'na sexta,',
  'treinar',
  'às 19h',
];

export const PRAXIA_HERO_ITEMS = [
  { kind: 'Tarefa', title: 'Reunião com a Carla', meta: 'amanhã, 9:00', tone: 'gold' },
  { kind: 'Conta', title: 'Pagar a luz', meta: 'sexta', tone: 'warning' },
  { kind: 'Hábito', title: 'Treinar', meta: 'todo dia, 19:00', tone: 'success' },
];

export const HERO_TRUST_BADGES = [
  'Funciona no celular e no computador',
  'Instala como app',
  'Você escolhe o que aparece no menu',
];

export const FLOW_STEPS = [
  {
    number: '01',
    iconKey: 'mic',
    title: 'Fale ou escreva',
    description: 'Mande um áudio como mandaria para um amigo, ou digite rápido. Do jeito que vier.',
  },
  {
    number: '02',
    iconKey: 'ai',
    title: 'A praxIA organiza',
    description: 'Cada coisa vai para o lugar certo: tarefa com hora, hábito na rotina, conta com vencimento.',
  },
  {
    number: '03',
    iconKey: 'zap',
    title: 'Você executa',
    description: 'O Hoje mostra o que fazer agora. Um toque conclui. O Modo Foco segura o resto.',
  },
];

export const APP_INSIDE_TABS = [
  {
    slug: 'hoje',
    label: 'Hoje',
    title: 'Abra e saiba o que fazer agora.',
    description: 'O próximo passo no topo, o dia em linha do tempo e os hábitos numa linha só.',
    tone: 'gold',
  },
  {
    slug: 'habitos',
    label: 'Hábitos',
    title: 'Sequência que aguenta dia ruim.',
    description: 'Um toque marca. Não deu? "Não rolou" registra sem quebrar a sequência.',
    tone: 'success',
  },
  {
    slug: 'tarefas',
    label: 'Tarefas',
    title: 'O que é de hoje, da semana e o que ficou para trás.',
    description: 'Tarefa com hora e repetição. O que venceu continua à vista até você resolver.',
    tone: 'gold',
  },
  {
    slug: 'financas',
    label: 'Finanças',
    title: 'Quanto dá para gastar até o salário.',
    description: 'Contas, cartões e dívidas num lugar, com o que vence nos próximos 7 dias.',
    tone: 'warning',
  },
  {
    slug: 'negocios',
    label: 'Negócios',
    title: 'Seus clientes e o dinheiro de cada um.',
    description: 'Para quem toca um negócio: clientes, propostas e quanto entra por mês.',
    tone: 'info',
  },
  {
    slug: 'praxia',
    label: 'praxIA',
    title: 'Pergunte sobre a sua semana.',
    description: '"Como foi minha semana?" "O que estou adiando?" A resposta vem dos seus registros, não de frase pronta.',
    tone: 'ai',
  },
];

export function screenAltText(tab) {
  return `Tela ${tab.label} do Praxis com dados de exemplo`;
}

export const MODULES_LIST = [
  { label: 'Tarefas', fixed: true },
  { label: 'Hábitos', fixed: true },
  { label: 'Modo Foco', fixed: false },
  { label: 'Finanças', fixed: false },
  { label: 'Metas', fixed: false },
  { label: 'Ideias', fixed: false },
  { label: 'Compras', fixed: false },
  { label: 'Negócios', fixed: false },
];

export const FAQ_ITEMS = [
  {
    id: 'conta-testar',
    question: 'Preciso criar conta para testar?',
    answer: 'Não. O botão Experimentar abre uma conta de exemplo só sua, com dados inventados. Ela some sozinha depois de algumas horas.',
  },
  {
    id: 'conta-verdade',
    question: 'Como consigo uma conta de verdade?',
    answer: 'O Praxis está em beta fechado. Peça seu convite: quando abrir vaga, você recebe um link para criar seu acesso.',
  },
  {
    id: 'funciona-celular',
    question: 'Funciona no celular?',
    answer: 'Funciona no navegador do celular e do computador. No celular, dá para instalar na tela inicial como um app.',
  },
  {
    id: 'obrigado-ia',
    question: 'Sou obrigado a usar a IA?',
    answer: 'Não. Dá para fazer tudo na mão. A praxIA entra quando você quer falar em vez de digitar, ou quer uma leitura da sua semana.',
  },
  {
    id: 'onde-dados',
    question: 'Onde ficam os meus dados?',
    answer: 'Cada conta tem um banco de dados próprio no servidor do Praxis. A conta de exemplo fica separada de tudo e é apagada quando vence.',
  },
  {
    id: 'praxia-envia',
    question: 'A praxIA manda mensagem ou publica algo por mim?',
    answer: 'Não. Ela organiza e responde dentro do app. Nada sai para fora sem você mandar.',
  },
];
