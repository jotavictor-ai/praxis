// Paridade Landing × servidor (Fase 4, item 4.3; preços confirmados pelo João em 15/12/2026): o que a vitrine promete
// de cada plano, inclusive o preço, é o mesmo que o servidor entrega para a tela de Assinatura. Mudou um lado, mude o
// outro: catálogo (api/lib/plans.js), Landing (src/content/landing/plans.js), HTML sem JavaScript e JSON-LD (index.html).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PLAN_CATALOG, PRICES_CONFIRMED } from './lib/plans.js';
import {
  LANDING_PLANS, PLANS_FOOTNOTE, PRICE_ANSWER, formatLandingPrice, landingPriceLines,
} from '../src/content/landing/plans.js';
import { FAQ_ITEMS } from '../src/components/landing/demoHelpers.js';

const INDEX_HTML = readFileSync(new URL('../index.html', import.meta.url), 'utf8');

test('Landing e servidor têm os mesmos planos, nomes, frases e itens', () => {
  assert.deepEqual(LANDING_PLANS.map((p) => p.id), ['free', 'pro', 'business']);
  for (const landing of LANDING_PLANS) {
    const server = PLAN_CATALOG[landing.id];
    assert.ok(server, `plano ${landing.id} existe no servidor`);
    assert.equal(landing.name, server.name, `nome de ${landing.id}`);
    assert.equal(landing.tagline, server.tagline, `frase de ${landing.id}`);
    assert.deepEqual(landing.highlights, [...server.highlights], `itens de ${landing.id}`);
  }
});

test('preços confirmados: Landing usa os mesmos centavos do catálogo', () => {
  assert.equal(PRICES_CONFIRMED, true);
  for (const landing of LANDING_PLANS) {
    assert.deepEqual(landing.prices, { ...PLAN_CATALOG[landing.id].prices }, `preço de ${landing.id}`);
  }
  assert.deepEqual(PLAN_CATALOG.pro.prices, { monthly_cents: 2990, yearly_cents: 29900 });
  assert.deepEqual(PLAN_CATALOG.business.prices, { monthly_cents: 4990, yearly_cents: 49900 });
  assert.deepEqual(PLAN_CATALOG.free.prices, { monthly_cents: 0, yearly_cents: 0 });
});

test('texto de preço: cartões, pergunta e rodapé', () => {
  assert.equal(formatLandingPrice(2990), 'R$ 29,90');
  assert.equal(formatLandingPrice(29900), 'R$ 299');
  assert.equal(formatLandingPrice(4990), 'R$ 49,90');
  assert.equal(formatLandingPrice(49900), 'R$ 499');
  assert.equal(formatLandingPrice(123456), 'R$ 1.234,56');
  const [free, pro, business] = LANDING_PLANS.map(landingPriceLines);
  assert.deepEqual(free, { main: 'Grátis', suffix: '', sub: 'Sem cobrança' });
  assert.deepEqual(pro, { main: 'R$ 29,90', suffix: '/mês', sub: 'ou R$ 299 por ano, à vista' });
  assert.deepEqual(business, { main: 'R$ 49,90', suffix: '/mês', sub: 'ou R$ 499 por ano, à vista' });
  const faq = FAQ_ITEMS.find((f) => f.id === 'quanto-custa');
  assert.equal(faq.answer, PRICE_ANSWER);
  for (const valor of ['R$ 29,90', 'R$ 299', 'R$ 49,90', 'R$ 499']) assert.ok(PRICE_ANSWER.includes(valor), valor);
  assert.match(PRICE_ANSWER, /convite usa tudo sem pagar/);
  assert.doesNotMatch(`${PRICE_ANSWER} ${PLANS_FOOTNOTE}`, /parcel|12x|Os preços saem/i, 'sem parcelamento e sem o texto antigo');
});

test('HTML sem JavaScript e JSON-LD com os mesmos preços', () => {
  const noscript = INDEX_HTML.slice(INDEX_HTML.indexOf('<noscript>'), INDEX_HTML.lastIndexOf('</noscript>'));
  for (const plan of LANDING_PLANS) {
    const lines = landingPriceLines(plan);
    assert.ok(noscript.includes(lines.main), `${plan.id}: ${lines.main} no HTML sem JS`);
    assert.ok(noscript.includes(lines.sub), `${plan.id}: ${lines.sub} no HTML sem JS`);
  }
  assert.ok(noscript.includes(PLANS_FOOTNOTE), 'rodapé dos planos no HTML sem JS');
  assert.ok(noscript.includes(PRICE_ANSWER), 'resposta de preço no HTML sem JS');
  assert.equal(INDEX_HTML.includes('Os preços saem quando'), false, 'texto antigo fora');

  const raw = INDEX_HTML.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)[1];
  const ld = JSON.parse(raw);
  const offers = Object.fromEntries(ld.offers.map((o) => [o.name, o]));
  const reais = (cents) => (cents / 100).toFixed(2);
  assert.equal(Number(offers.Free.price), 0);
  assert.equal(offers['Pro mensal'].price, reais(PLAN_CATALOG.pro.prices.monthly_cents));
  assert.equal(offers['Pro anual à vista'].price, reais(PLAN_CATALOG.pro.prices.yearly_cents));
  assert.equal(offers['Business mensal'].price, reais(PLAN_CATALOG.business.prices.monthly_cents));
  assert.equal(offers['Business anual à vista'].price, reais(PLAN_CATALOG.business.prices.yearly_cents));
  assert.ok(ld.offers.every((o) => o['@type'] === 'Offer' && o.priceCurrency === 'BRL'));
  assert.equal(ld.offers.length, 5);
});
