import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { fortalezaClock } from './financeClock.js';
import {
  TOUR_END,
  TOUR_OPEN_EVENT,
  TOUR_STEPS,
  TOUR_TARGET_TIMEOUT_MS,
  completeTour,
  computeSpotlightBox,
  computeTourScrollTarget,
  getTourStep,
  initialTourState,
  isLastTourStep,
  isRectOutsideViewport,
  loadTourState,
  nextTourStep,
  openDemoTour,
  prevTourStep,
  reopenTour,
  reopenTourForAccount,
  saveTourState,
  shouldAutoOpenTour,
  tourStorageKey,
} from './tour.js';

function memoryStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => { map.set(k, String(v)); },
    removeItem: (k) => { map.delete(k); },
    dump: () => Object.fromEntries(map),
  };
}

test('define os 6 passos do tour com rotas, alvos e textos do COPY sem travessão', () => {
  assert.equal(TOUR_STEPS.length, 6);
  assert.deepEqual(
    TOUR_STEPS.map((s) => [s.route, s.target]),
    [
      ['/', 'hoje-agora'],
      ['/habitos', 'habitos-lista'],
      ['/tarefas', 'tarefas-lista'],
      ['/financas', 'financas-caixa'],
      ['/negocios', 'negocios-visao'],
      ['/praxis-ia', 'praxia-perguntas'],
    ],
  );
  for (const step of TOUR_STEPS) {
    assert.ok(step.title.length > 0);
    assert.ok(step.body.length > 0);
    assert.equal(/[—–]/.test(step.title + step.body), false);
  }
  assert.equal(TOUR_END.title, 'Gostou?');
  assert.equal(TOUR_END.ctaRoute, '/pedir-acesso');
  assert.equal(TOUR_END.ctaLabel, 'Pedir convite');
  assert.equal(TOUR_END.dismissLabel, 'Continuar explorando');
  assert.equal(/[—–]/.test(TOUR_END.title + TOUR_END.body), false);
  assert.equal(TOUR_OPEN_EVENT, 'praxis:tour-open');
  assert.equal(TOUR_TARGET_TIMEOUT_MS, 3000);
});

test('avança do passo 1 ao 6, entra no cartão final e volta corretamente', () => {
  let state = initialTourState();
  assert.deepEqual(state, { step: 1, done: false, showEnd: false });
  assert.equal(getTourStep(state.step)?.target, 'hoje-agora');
  assert.equal(isLastTourStep(state.step), false);

  // Não volta antes do passo 1
  assert.deepEqual(prevTourStep(state), { step: 1, done: false, showEnd: false });

  for (let expected = 2; expected <= 6; expected += 1) {
    state = nextTourStep(state);
    assert.equal(state.step, expected);
    assert.equal(state.showEnd, false);
  }
  assert.equal(isLastTourStep(state.step), true);

  // Próximo no passo 6 abre o fim (Gostou?)
  state = nextTourStep(state);
  assert.equal(state.step, 6);
  assert.equal(state.showEnd, true);

  // Voltar a partir do fim volta ao passo 6
  state = prevTourStep(state);
  assert.equal(state.step, 6);
  assert.equal(state.showEnd, false);

  state = prevTourStep(state);
  assert.equal(state.step, 5);
  assert.equal(getTourStep(state.step)?.route, '/negocios');
});

test('guarda e lê estado por conta em praxis:tour:<id> e ignora lixo salvo', () => {
  const storage = memoryStorage();
  assert.equal(tourStorageKey({ id: 'acc-1' }), 'praxis:tour:acc-1');
  assert.equal(tourStorageKey('acc-2'), 'praxis:tour:acc-2');
  assert.equal(tourStorageKey({ username: 'visita-1' }), 'praxis:tour:visita-1');
  assert.equal(tourStorageKey(null), null);

  assert.equal(shouldAutoOpenTour(loadTourState('acc-1', storage)), true);

  saveTourState('acc-1', { step: 3, done: false }, storage);
  saveTourState('acc-2', completeTour({ step: 2, done: false }), storage);

  assert.deepEqual(JSON.parse(storage.getItem('praxis:tour:acc-1')), { step: 3, done: false });
  assert.deepEqual(JSON.parse(storage.getItem('praxis:tour:acc-2')), { step: 2, done: true });

  assert.deepEqual(loadTourState('acc-1', storage), { step: 3, done: false, showEnd: false });
  assert.equal(shouldAutoOpenTour(loadTourState('acc-2', storage)), false);

  // Lixo no localStorage volta ao estado inicial sem quebrar
  storage.setItem('praxis:tour:corrupt', '{nao-e-json');
  assert.deepEqual(loadTourState('corrupt', storage), { step: 1, done: false, showEnd: false });

  storage.setItem('praxis:tour:range', JSON.stringify({ step: 99, done: false }));
  assert.deepEqual(loadTourState('range', storage), { step: 6, done: false, showEnd: false });
});

test('reabrir o tour volta ao passo 1 e limpa concluído na conta certa', () => {
  const storage = memoryStorage();
  saveTourState('visita-a', completeTour({ step: 4 }), storage);
  assert.equal(shouldAutoOpenTour(loadTourState('visita-a', storage)), false);

  const reopened = reopenTourForAccount('visita-a', storage);
  assert.deepEqual(reopened, reopenTour());
  assert.deepEqual(reopened, { step: 1, done: false, showEnd: false });
  assert.deepEqual(loadTourState('visita-a', storage), { step: 1, done: false, showEnd: false });
});

test('openDemoTour dispara o evento praxis:tour-open no alvo', () => {
  const received = [];
  const fakeWindow = {
    dispatchEvent(event) {
      received.push(event.type);
      return true;
    },
  };
  openDemoTour(fakeWindow);
  assert.deepEqual(received, [TOUR_OPEN_EVENT]);
});

test('spotlight detecta quando o alvo está fora da tela e trava a largura dentro da viewport', () => {
  assert.equal(isRectOutsideViewport({ top: 100, bottom: 300, height: 200 }, 844, { topOffset: 16, bottomOffset: 200 }), false);
  assert.equal(isRectOutsideViewport({ top: -40, bottom: 120, height: 160 }, 844, { topOffset: 16, bottomOffset: 200 }), true);
  assert.equal(isRectOutsideViewport({ top: 700, bottom: 900, height: 200 }, 844, { topOffset: 16, bottomOffset: 200 }), true);
  assert.equal(isRectOutsideViewport({ top: 900, bottom: 1100, height: 200 }, 844), true);

  const box = computeSpotlightBox({ left: 0, right: 390, top: 80, bottom: 240, width: 390, height: 160 }, 390, 844, 6);
  assert.ok(box.x >= 4);
  assert.ok(box.x + box.width <= 386);
  assert.equal(box.y, 74);
  assert.equal(box.height, 172);
});

test('computeTourScrollTarget calcula rolagem na área livre do celular/tablet', () => {
  const free390x844 = { top: 64, bottom: 537 }; // cabeçalho 56 + 8 até cartão 545 - 8 (473 px livres)
  const free390x740 = { top: 64, bottom: 433 }; // cabeçalho 56 + 8 até cartão 441 - 8 (369 px livres)

  // 1. Alvo já inteiro na área livre: não rola
  assert.equal(
    computeTourScrollTarget({ top: 120, bottom: 320, height: 200 }, 80, free390x844),
    null,
  );
  assert.equal(
    computeTourScrollTarget({ top: 64, bottom: 537, height: 473 }, 0, free390x844),
    null,
  );

  // 2. Alvo abaixo da área: rola e centraliza na área livre (medição real do passo 1 em 390x844 e 390x740)
  const scroll844 = computeTourScrollTarget({ top: 273, bottom: 575, height: 302 }, 0, free390x844);
  assert.equal(typeof scroll844, 'number');
  assert.ok(scroll844 > 0);
  const top844 = 273 - scroll844;
  const bottom844 = 575 - scroll844;
  assert.ok(top844 >= free390x844.top);
  assert.ok(bottom844 <= free390x844.bottom);
  assert.ok(Math.abs((top844 + bottom844) / 2 - (free390x844.top + free390x844.bottom) / 2) <= 1);

  const scroll740 = computeTourScrollTarget({ top: 221, bottom: 523, height: 302 }, 0, free390x740);
  assert.equal(typeof scroll740, 'number');
  assert.ok(scroll740 > 0);
  const top740 = 221 - scroll740;
  const bottom740 = 523 - scroll740;
  assert.ok(top740 >= free390x740.top);
  assert.ok(bottom740 <= free390x740.bottom);
  assert.ok(Math.abs((top740 + bottom740) / 2 - (free390x740.top + free390x740.bottom) / 2) <= 1);

  // 3. Alvo acima da área (parcial atrás do cabeçalho ou completamente acima): rola para cima e centraliza
  const scrollUpPartial = computeTourScrollTarget({ top: 20, bottom: 220, height: 200 }, 400, { top: 68, bottom: 532 });
  assert.equal(scrollUpPartial, 220);
  assert.ok(scrollUpPartial < 400);

  const scrollUpFull = computeTourScrollTarget({ top: -240, bottom: -40, height: 200 }, 600, { top: 68, bottom: 532 });
  assert.equal(scrollUpFull, 160);
  assert.ok(scrollUpFull < 600);

  // Perto do topo do documento não passa de 0
  const scrollClampZero = computeTourScrollTarget({ top: 30, bottom: 130, height: 100 }, 40, { top: 68, bottom: 532 });
  assert.equal(scrollClampZero, 0);

  // 4. Alvo maior que a área (listas longas): alinha o topo ao topo da área livre
  const scrollTallDown = computeTourScrollTarget({ top: 220, bottom: 920, height: 700 }, 0, { top: 68, bottom: 428 });
  assert.equal(scrollTallDown, 152);
  assert.equal(220 - scrollTallDown, 68);

  const scrollTallUp = computeTourScrollTarget({ top: -30, bottom: 670, height: 700 }, 300, { top: 68, bottom: 428 });
  assert.equal(scrollTallUp, 202);
  assert.equal(-30 + (300 - scrollTallUp), 68);

  // Já alinhado no topo da área livre: não precisa rolar
  assert.equal(
    computeTourScrollTarget({ top: 68, bottom: 768, height: 700 }, 152, { top: 68, bottom: 428 }),
    null,
  );

  // 5. Área livre mínima, zero ou negativa: não quebra e alinha o topo ao topo da área
  assert.equal(
    computeTourScrollTarget({ top: 240, bottom: 420, height: 180 }, 0, { top: 68, bottom: 84 }),
    172,
  );
  assert.equal(
    computeTourScrollTarget({ top: 240, bottom: 420, height: 180 }, 0, { top: 68, bottom: 68 }),
    172,
  );
  assert.equal(
    computeTourScrollTarget({ top: 240, bottom: 420, height: 180 }, 20, { top: 120, bottom: 40 }),
    140,
  );
  assert.equal(
    computeTourScrollTarget({ top: 100, bottom: 300, height: 200 }, 0, { top: -20, bottom: -50 }),
    100,
  );

  // Entradas inválidas não quebram
  assert.equal(computeTourScrollTarget(null, 0, free390x844), null);
  assert.equal(computeTourScrollTarget({ top: 100, bottom: 100, height: 0 }, 0, free390x844), null);
  assert.equal(computeTourScrollTarget({ top: 100, bottom: 200, height: 100 }, 0, null), null);
});

test('cada alvo data-tour dos 6 passos existe na página ou componente correspondente', () => {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
  const expectedFiles = {
    'hoje-agora': 'src/pages/Dashboard.jsx',
    'habitos-lista': 'src/pages/HabitsTasks.jsx',
    'tarefas-lista': 'src/pages/HabitsTasks.jsx',
    'financas-caixa': 'src/components/finance/WalletHero.jsx',
    'negocios-visao': 'src/pages/Negocios.jsx',
    'praxia-perguntas': 'src/pages/PraxisIa.jsx',
  };
  for (const step of TOUR_STEPS) {
    const rel = expectedFiles[step.target];
    assert.ok(rel, `arquivo esperado para ${step.target}`);
    const content = fs.readFileSync(path.join(root, rel), 'utf8');
    assert.ok(
      content.includes(`data-tour="${step.target}"`),
      `${rel} deve conter data-tour="${step.target}"`,
    );
  }
});

test('DemoTour não usa travessão e respeita diálogo não-modal', () => {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
  const source = fs.readFileSync(path.join(root, 'src/components/tour/DemoTour.jsx'), 'utf8');
  assert.equal(/[—–]/.test(source), false, 'DemoTour.jsx não pode conter travessão');
  assert.ok(source.includes('role="dialog"'));
  assert.ok(source.includes('aria-modal="false"'));
  assert.ok(source.includes('aria-labelledby'));
  assert.ok(source.includes('Fechar o tour'));
});

test('DemoBanner segue o COPY parte D, formata expiração em America/Fortaleza e sem travessão', () => {
  assert.equal(fortalezaClock('2026-12-11T18:40:00.000Z'), '15:40');
  assert.equal(fortalezaClock('2026-12-11T03:05:00.000Z'), '00:05');
  assert.equal(fortalezaClock(null), null);
  assert.equal(fortalezaClock(''), null);

  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
  const source = fs.readFileSync(path.join(root, 'src/components/shared/DemoBanner.jsx'), 'utf8');
  assert.equal(/[—–]/.test(source), false, 'DemoBanner.jsx não pode conter travessão');
  assert.ok(source.includes('data-testid="demo-mode-banner"'));
  assert.ok(source.includes('Modo Demonstração'));
  assert.ok(source.includes('Dados inventados. Nada do que você fizer aqui sai do app.'));
  assert.ok(source.includes('Esta conta some às'));
  assert.ok(source.includes('Ver o tour'));
  assert.ok(source.includes('Sair da demonstração'));
  assert.ok(source.includes('openDemoTour'));
});

test('AccessInvitesCard segue o COPY parte E, usa readState/AlertDialog e sem travessão', () => {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
  const source = fs.readFileSync(path.join(root, 'src/components/settings/AccessInvitesCard.jsx'), 'utf8');
  assert.equal(/[—–]/.test(source), false, 'AccessInvitesCard.jsx não pode conter travessão');
  for (const required of [
    'SectionHeading',
    'buildSectionRead',
    'SectionLoading',
    'SectionLoadError',
    'AlertDialog',
    'America/Fortaleza',
    'tabular-nums',
    'role="status"',
    'window.location.origin',
    'navigator.clipboard',
    'Quem pediu acesso e os convites que você gerou. Nada é enviado sozinho: você copia o link e manda.',
    'Pedidos de acesso',
    'Nenhum pedido por enquanto. Quem pedir convite pela página do Praxis aparece aqui.',
    'Novo convite',
    'Para quem?',
    'Gerar link',
    'Gerar convite',
    'Dispensar',
    'Revogar',
    'Convite criado',
    'Copiar link',
    'Copiar mensagem',
    'Link copiado.',
    'Mensagem copiada.',
    'O link aparece só agora. Se perder, gere outro.',
    'Nenhum convite ainda.',
    'Não deu para gerar o convite. Tente de novo.',
  ]) {
    assert.ok(source.includes(required), `AccessInvitesCard.jsx deve conter: ${required}`);
  }
});
