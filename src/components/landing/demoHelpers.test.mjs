import test from 'node:test';
import assert from 'node:assert/strict';
import {
  APP_INSIDE_TABS,
  DEMO_SCREEN_STATS,
  FAQ_ITEMS,
  FLOW_STEPS,
  HERO_TRUST_BADGES,
  MODULES_LIST,
  PRAXIA_HERO_ITEMS,
  PRAXIA_KEY_PHRASE,
  classifyDemoError,
  nextTabIndex,
  screenAltText,
} from './demoHelpers.js';
import { LANDING_PLANS, PLANS_FOOTNOTE } from '../../content/landing/plans.js';

test('classifyDemoError mapeia codigos do FROZEN para as frases do COPY', () => {
  assert.deepEqual(
    classifyDemoError({ status: 409, body: { code: 'already_signed_in' } }),
    { action: 'navigate_app', message: '' },
  );
  assert.deepEqual(
    classifyDemoError({ status: 403, body: { code: 'demo_disabled' } }),
    { action: 'disable_demo', message: '' },
  );
  assert.deepEqual(
    classifyDemoError({ status: 429, body: { code: 'demo_busy', retry_after_seconds: 60 } }),
    { action: 'error', message: 'Muita gente testando agora. Tente de novo em alguns minutos.' },
  );
  assert.deepEqual(
    classifyDemoError({ status: 503, body: { code: 'demo_unavailable' } }),
    { action: 'error', message: 'Não deu para abrir a demonstração agora. Tente de novo.' },
  );
  assert.deepEqual(
    classifyDemoError(new Error('Falha de rede')),
    { action: 'error', message: 'Não deu para abrir a demonstração agora. Tente de novo.' },
  );
});

test('nextTabIndex navega abas por teclado com volta nas pontas', () => {
  assert.equal(nextTabIndex(0, 'ArrowRight', 6), 1);
  assert.equal(nextTabIndex(5, 'ArrowRight', 6), 0);
  assert.equal(nextTabIndex(0, 'ArrowLeft', 6), 5);
  assert.equal(nextTabIndex(2, 'ArrowDown', 6), 3);
  assert.equal(nextTabIndex(0, 'ArrowUp', 6), 5);
  assert.equal(nextTabIndex(3, 'Home', 6), 0);
  assert.equal(nextTabIndex(1, 'End', 6), 5);
  assert.equal(nextTabIndex(2, 'Enter', 6), null);
});

test('APP_INSIDE_TABS, FAQ_ITEMS e textos da Landing seguem contrato sem travessao nem preco', () => {
  assert.deepEqual(
    APP_INSIDE_TABS.map((t) => t.slug),
    ['hoje', 'habitos', 'tarefas', 'financas', 'negocios', 'praxia'],
  );
  assert.equal(screenAltText(APP_INSIDE_TABS[0]), 'Tela Hoje do Praxis com dados de exemplo');
  assert.equal(screenAltText(APP_INSIDE_TABS[5]), 'Tela PraxIA do Praxis com dados de exemplo');
  assert.equal(PRAXIA_KEY_PHRASE, 'amanhã 9h reunião com a Carla, pagar a luz na sexta, treinar às 19h');
  assert.equal(PRAXIA_HERO_ITEMS.length, 3);
  assert.equal(FAQ_ITEMS.length, 8);
  assert.equal(FAQ_ITEMS[6].question, 'Quanto vai custar?');
  assert.equal(FAQ_ITEMS[7].question, 'Posso apagar minha conta?');
  assert.ok(Array.isArray(FAQ_ITEMS[7].parts));
  assert.equal(
    FAQ_ITEMS[7].parts.some((p) => p.to === '/termos' && p.label === 'Termos de uso'),
    true,
  );
  assert.equal(
    FAQ_ITEMS[7].parts.some((p) => p.to === '/privacidade' && p.label === 'Política de privacidade'),
    true,
  );

  const allCopy = [
    PRAXIA_KEY_PHRASE,
    ...HERO_TRUST_BADGES,
    ...PRAXIA_HERO_ITEMS.flatMap((i) => [i.kind, i.title, i.meta, i.slotTime, i.slotBucket]),
    ...FLOW_STEPS.flatMap((s) => [s.title, s.description]),
    ...APP_INSIDE_TABS.flatMap((t) => [t.label, t.title, t.description, t.metric, screenAltText(t)]),
    ...DEMO_SCREEN_STATS.flatMap((d) => [`${d.value}${d.suffix}`, d.label, d.source]),
    ...MODULES_LIST.map((m) => m.label),
    ...FAQ_ITEMS.flatMap((f) => [f.question, f.answer]),
    ...LANDING_PLANS.flatMap((p) => [p.name, p.tagline, ...p.highlights]),
    PLANS_FOOTNOTE,
  ].join('\n');

  assert.equal(/[\u2014\u2013]/.test(allCopy), false, 'sem travessao em nenhum texto');
  // Precos confirmados pelo Joao (15/12/2026): R$ so aparece na resposta de preco, igual ao catalogo.
  const semPreco = allCopy.replace(FAQ_ITEMS[6].answer, '');
  assert.equal(/R\$/.test(semPreco), false, 'R$ so na resposta Quanto vai custar?');
  assert.match(FAQ_ITEMS[6].answer, /R\$ 29,90 por mês ou R\$ 299 por ano à vista/);
});

test('LANDING_PLANS mantem ids, campos obrigatorios, textos fechados e precos confirmados', () => {
  assert.deepEqual(
    LANDING_PLANS.map((p) => p.id),
    ['free', 'pro', 'business'],
  );
  assert.deepEqual(
    LANDING_PLANS.map((p) => p.name),
    ['Free', 'Pro', 'Business'],
  );
  assert.equal(LANDING_PLANS[0].tagline, 'Para organizar o dia.');
  assert.deepEqual(LANDING_PLANS[0].highlights, [
    'Hoje, hábitos e tarefas',
    'Metas, foco, ideias e compras',
    'Finanças do dia a dia',
    'PraxIA para começar',
  ]);
  assert.equal(LANDING_PLANS[1].tagline, 'Para quem quer a IA trabalhando junto.');
  assert.equal(LANDING_PLANS[1].featured, true);
  assert.deepEqual(LANDING_PLANS[1].highlights, [
    'Tudo do Free',
    'PraxIA com mais conversa por dia',
    'Fale em vez de digitar',
    'Ligue a IA que você já usa',
    'Finanças completas e revisões da semana',
  ]);
  assert.equal(LANDING_PLANS[2].tagline, 'Para quem toca um negócio.');
  assert.deepEqual(LANDING_PLANS[2].highlights, [
    'Tudo do Pro',
    'Clientes e vendas (CRM)',
    'Negócios e dinheiro de cada cliente',
    'Conteúdo e controle das tarefas da equipe de IA',
  ]);
  assert.equal(
    PLANS_FOOTNOTE,
    'No beta, quem tem convite usa tudo sem pagar. A cobrança começa quando os planos pagos abrirem.',
  );
  assert.deepEqual(LANDING_PLANS.map((p) => p.prices), [
    { monthly_cents: 0, yearly_cents: 0 },
    { monthly_cents: 2990, yearly_cents: 29900 },
    { monthly_cents: 4990, yearly_cents: 49900 },
  ]);
});
