/**
 * Roteador da praxIA (FROZEN Fase 5, 2.1, com 8.7 do Argos). Função pura, sem I/O.
 *
 * routeMessage(text) → { route: 'local' | 'chat' | 'plan', intent?, register }
 * - local: consulta que o servidor responde com os dados (sem modelo e sem cota). Só mensagem curta, sem pedido
 *   de registro nem de planejamento.
 * - plan: planejar, organizar, montar o dia, priorizar.
 * - chat: o resto. `register` marca intenção de registro NA MENSAGEM ATUAL (anota, lembra de, comprar, marquei,
 *   fiz...): é a única condição em que a conversa pode criar item direto (8.7). Nunca olha o histórico.
 */

export const LOCAL_INTENTS = Object.freeze(['hoje', 'atrasadas', 'habitos_semana', 'habitos', 'agenda', 'semana', 'foco', 'adiando', 'contas', 'gastar', 'metas']);

const MAX_LOCAL_LENGTH = 70;

/** Minúsculas, sem acento, sem pontuação, gírias comuns trocadas pela forma longa. */
export function normalizeMessage(text) {
  if (typeof text !== 'string') return '';
  const base = text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
    .replace(/[^a-z0-9%]+/g, ' ').trim();
  const slang = { oq: 'o que', q: 'que', hj: 'hoje', vc: 'voce', tb: 'tambem', td: 'tudo', pq: 'porque', msm: 'mesmo', mt: 'muito' };
  return base.split(/\s+/).filter(Boolean).map((word) => slang[word] ?? word).join(' ');
}

const REGISTER = /\b(anota|anote|anotar|anotacao|lembra|lembre|lembrar|lembrete|comprar|compra|compre|marquei|marca|marcar|fiz|registra|registre|registrar|adiciona|adicione|adicionar|coloca|coloque|colocar|cria|crie|criar|salva|salve|guarda|guarde|meditei|treinei|corri|estudei|li|bebi|tomei|terminei)\b/;

const PLAN = [
  /\bplanej\w*\b/,
  /\borganiz\w*\b/,
  /\bprioriz\w*\b/,
  /\bprioridades?\b/,
  /\bmont(a|ar|e) (o |a |meu |minha )?(dia|semana|agenda|rotina)\b/,
  /\bo que (eu )?faco primeiro\b/,
  /\bme ajuda a (decidir|escolher)\b/,
];

/** Ordem importa: a primeira intenção que casa vence (contas e foco antes de semana; hábitos antes de hoje). */
const LOCAL = [
  ['contas', [/\bboletos?\b/, /\bvence[mr]?\b/, /\bvencendo\b/, /\bcontas? (a|pra|para) pagar\b/]],
  ['gastar', [/\b(quanto|posso|pode|da pra|da para|consigo)\b.*\bgastar\b/]],
  ['foco', [/\bfoquei\b/, /\b(tempo|minutos|horas) de foco\b/, /\bmeu foco\b/]],
  ['adiando', [/\b(adiando|empurrando|procrastinando|enrolando|evitando)\b/]],
  ['atrasadas', [/\batrasad[oa]s?\b/, /\bficou (pra|para) tras\b/, /\bem atraso\b/]],
  ['habitos_semana', [/\bhabitos?\b.*\bsemana\b/, /\bsemana\b.*\bhabitos?\b/]],
  ['habitos', [/\bhabitos?\b/]],
  ['agenda', [/\bagenda\b/, /\bcompromissos?\b/]],
  ['metas', [/\bmetas?\b/]],
  ['semana', [/\b(como foi|resumo|balanco)\b.*\bsemana\b/, /\bsemana\b.*\b(como foi|resumo)\b/]],
  ['hoje', [/\bhoje\b.*$/, /\bcomo (esta|ta|anda) (o )?meu dia\b/]],
];

/** "hoje" só é consulta quando há uma pergunta sobre o que existe (o que tenho, minhas tarefas, meu dia...). */
const TODAY_QUERY = /\b(o que|quais|tenho|tem|minhas tarefas|minha lista|meu dia|tarefas)\b/;

/**
 * "Qual hábito priorizar hoje?" é a pergunta pronta de hábitos: os dados respondem (o primeiro hábito em
 * aberto), então vai para a rota local antes da regra de planejamento, que casaria por "priorizar".
 */
const HABIT_PRIORITY_QUERY = /^(qual|quais) (o )?(habitos?|dos habitos)\b.*\bprioriz\w*\b(.*\bhoje\b)?/;

export function routeMessage(text) {
  const message = normalizeMessage(text);
  if (!message) return { route: 'chat', register: false };
  if (message.length <= MAX_LOCAL_LENGTH && HABIT_PRIORITY_QUERY.test(message)) {
    return { route: 'local', intent: 'habitos', register: false };
  }
  if (PLAN.some((re) => re.test(message))) return { route: 'plan', register: false };
  if (REGISTER.test(message)) return { route: 'chat', register: true };
  if (message.length <= MAX_LOCAL_LENGTH) {
    for (const [intent, patterns] of LOCAL) {
      if (!patterns.some((re) => re.test(message))) continue;
      if (intent === 'hoje' && !(TODAY_QUERY.test(message) || /\bmeu dia\b/.test(message))) continue;
      return { route: 'local', intent, register: false };
    }
  }
  return { route: 'chat', register: false };
}
