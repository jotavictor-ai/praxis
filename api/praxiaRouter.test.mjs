/**
 * Fase 5 · unidade 2 (FROZEN 2.1 e 8.7): roteador puro da PraxIA.
 * routeMessage(text) → { route: 'local' | 'chat' | 'plan', intent?, register }.
 * - local: consultas que o servidor responde com os dados, sem modelo e sem cota.
 * - plan: planejar, organizar, priorizar.
 * - chat: o resto; register = true quando a mensagem atual tem intenção de registro (anota, lembra de, comprar,
 *   marquei, fiz...). Só com register a conversa pode escrever direto (8.7).
 * Tabela com frases reais (com e sem acento, gírias comuns).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { routeMessage, LOCAL_INTENTS } from './lib/praxiaRouter.js';

const CASES = [
  // local · hoje
  ['O que tenho hoje?', 'local', 'hoje'],
  ['o que eu tenho pra hoje', 'local', 'hoje'],
  ['oq tenho hj', 'local', 'hoje'],
  ['Minhas tarefas de hoje', 'local', 'hoje'],
  ['quais sao minhas tarefas de hoje?', 'local', 'hoje'],
  ['o que tem pra hoje?', 'local', 'hoje'],
  ['Como está meu dia?', 'local', 'hoje'],
  // local · atrasadas
  ['O que está atrasado?', 'local', 'atrasadas'],
  ['tarefas atrasadas', 'local', 'atrasadas'],
  ['o que ficou pra tras?', 'local', 'atrasadas'],
  ['tenho alguma coisa atrasada', 'local', 'atrasadas'],
  // local · hábitos da semana
  ['Como estão meus hábitos esta semana?', 'local', 'habitos_semana'],
  ['meus hábitos na semana', 'local', 'habitos_semana'],
  // local · hábitos
  ['Como estão meus hábitos?', 'local', 'habitos'],
  ['como tao meus habitos hj', 'local', 'habitos'],
  ['quais hábitos faltam hoje?', 'local', 'habitos'],
  // local · agenda
  ['O que tenho na agenda hoje?', 'local', 'agenda'],
  ['quais compromissos tenho hoje?', 'local', 'agenda'],
  // local · semana
  ['Como foi minha semana?', 'local', 'semana'],
  ['resumo da semana', 'local', 'semana'],
  ['como foi a semana', 'local', 'semana'],
  // local · foco
  ['Quanto foquei essa semana?', 'local', 'foco'],
  ['quanto tempo de foco eu tive', 'local', 'foco'],
  ['quanto eu foquei', 'local', 'foco'],
  // local · adiando
  ['O que estou adiando?', 'local', 'adiando'],
  ['o q to adiando', 'local', 'adiando'],
  ['o que venho empurrando com a barriga?', 'local', 'adiando'],
  ['o que eu tô procrastinando', 'local', 'adiando'],
  // local · contas
  ['Quais contas vencem essa semana?', 'local', 'contas'],
  ['contas que vencem', 'local', 'contas'],
  ['tem boleto pra pagar?', 'local', 'contas'],
  ['o que vence essa semana', 'local', 'contas'],
  // local · gastar
  ['Quanto posso gastar?', 'local', 'gastar'],
  ['quanto da pra gastar ate o salario', 'local', 'gastar'],
  ['quanto eu ainda posso gastar esse mes?', 'local', 'gastar'],
  // local · metas
  ['Qual hábito priorizar hoje?', 'local', 'habitos'],
  ['qual habito priorizar', 'local', 'habitos'],
  ['Minhas metas', 'local', 'metas'],
  ['como estão minhas metas?', 'local', 'metas'],
  ['quais sao minhas metas', 'local', 'metas'],
  // plan
  ['Planeja minha semana', 'plan'],
  ['me ajuda a planejar a semana', 'plan'],
  ['Organiza meu dia', 'plan'],
  ['monta meu dia de amanhã', 'plan'],
  ['me ajuda a priorizar', 'plan'],
  ['me ajuda a priorizar meus hábitos da semana', 'plan'],
  ['o que eu faço primeiro hoje?', 'plan'],
  ['organiza minhas tarefas de hoje por prioridade', 'plan'],
  ['planejar a semana que vem com foco no TCC', 'plan'],
  // chat com intenção de registro
  ['Anota: ligar pro dentista amanhã', 'chat', null, true],
  ['anota uma tarefa', 'chat', null, true],
  ['lembra de pagar a internet sexta', 'chat', null, true],
  ['me lembra de tomar o remédio às 22h', 'chat', null, true],
  ['comprar pão e leite', 'chat', null, true],
  ['preciso comprar ração', 'chat', null, true],
  ['marquei consulta dia 20 às 15h', 'chat', null, true],
  ['fiz academia hoje', 'chat', null, true],
  ['já meditei hoje', 'chat', null, true],
  ['coloca na lista de compras: café', 'chat', null, true],
  ['cria uma tarefa pra revisar o contrato', 'chat', null, true],
  ['adiciona estudar inglês amanhã às 7h', 'chat', null, true],
  ['Anota pra hoje: mandar o relatório', 'chat', null, true],
  // chat sem registro
  ['Oi, tudo bem?', 'chat', null, false],
  ['me explica como funciona o modo foco', 'chat', null, false],
  ['estou cansado e sem vontade de nada', 'chat', null, false],
  ['conclui a tarefa do relatório', 'chat', null, false],
  ['quanto é 15% de 200?', 'chat', null, false],
  ['como estão minhas tarefas?', 'chat', null, false],
];

test(`tabela de casos: ${CASES.length} frases, cada uma com a rota esperada`, () => {
  assert.ok(CASES.length >= 40);
  const wrong = [];
  for (const [text, route, intent, register] of CASES) {
    const got = routeMessage(text);
    if (got.route !== route) wrong.push(`${JSON.stringify(text)}: rota ${got.route}, esperado ${route}`);
    if (route === 'local' && got.intent !== intent) wrong.push(`${JSON.stringify(text)}: intenção ${got.intent}, esperado ${intent}`);
    if (register !== undefined && got.register !== register) wrong.push(`${JSON.stringify(text)}: register ${got.register}, esperado ${register}`);
    if (route !== 'chat' && got.register) wrong.push(`${JSON.stringify(text)}: local/plan nunca marca registro`);
  }
  assert.deepEqual(wrong, []);
});

test('cada intenção local da lista tem pelo menos um caso na tabela', () => {
  const covered = new Set(CASES.filter((c) => c[1] === 'local').map((c) => c[2]));
  assert.deepEqual([...LOCAL_INTENTS].sort(), [...covered].sort());
});

test('mensagem longa ou com pedido composto não vira consulta local', () => {
  assert.equal(routeMessage('o que tenho hoje? e me ajuda a decidir se adio a reunião ou não').route, 'plan');
  assert.equal(routeMessage(`o que tenho hoje ${'e depois disso também quero conversar sobre outra coisa '.repeat(3)}`).route, 'chat');
});

test('entrada estranha cai em chat sem registro e sem quebrar', () => {
  for (const text of ['', '   ', '???', null, undefined, 42, { toString: () => 'x' }]) {
    const got = routeMessage(text);
    assert.equal(got.route, 'chat');
    assert.equal(got.register, false);
  }
});

test('intenção de registro só olha a mensagem atual (a função não recebe histórico)', () => {
  assert.equal(routeMessage.length, 1);
  assert.equal(routeMessage('ok, pode ser').register, false);
});
