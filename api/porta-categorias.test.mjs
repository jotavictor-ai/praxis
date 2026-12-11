import assert from 'node:assert/strict';
import test from 'node:test';
import express from 'express';
import { LEGACY_OWNER } from './praxisAuth.js';
import { registerParseVoiceRoutes } from './routes/parseVoice.js';
import { startTestServer } from './test-support/helpers.mjs';

const NEUTRAL_CATEGORIES = new Set(['pessoal', 'rotina', 'estudo', 'treino', 'ideias']);
const OWNER_PRIVATE_TERMS = ['farmacia', 'gofluxo', 'jotav_fit', 'rca', 'serfarma', 'animália', 'animalia', 'breno', 'jotav'];

async function buildVoiceApp(t, { geminiApiKey = null, requestModel } = {}) {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    const mode = req.get('x-test-account') || 'invited';
    if (mode === 'legacy') {
      req.praxisOwner = LEGACY_OWNER;
      req.praxisAuth = { type: 'session', user: { id: 'owner-1', legacy_owner: true, is_demo: false } };
    } else if (mode === 'demo') {
      req.praxisOwner = 'visita-1';
      req.praxisAuth = { type: 'session', user: { id: 'visita-1', legacy_owner: false, is_demo: true } };
    } else {
      req.praxisOwner = 'convidada-1';
      req.praxisAuth = { type: 'session', user: { id: 'convidada-1', legacy_owner: false, is_demo: false } };
    }
    next();
  });

  registerParseVoiceRoutes(app, {
    getLocalDateString: () => '2026-12-11',
    addDaysLocal: () => '2026-12-12',
    geminiApiKey,
    requestModel,
    isDemoScope: (req) => Boolean(req?.praxisAuth?.user?.is_demo),
    isLegacyScope: (req) => req?.praxisOwner === LEGACY_OWNER && !req?.praxisAuth?.user?.is_demo,
  });

  const server = await startTestServer(app);
  t.after(server.close);
  const parse = async (text, account) => {
    const res = await fetch(server.base + '/api/parse-voice', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-test-account': account },
      body: JSON.stringify({ text }),
    });
    return { status: res.status, json: await res.json() };
  };
  return { parse };
}

test('A5 (heurístico): conta convidada e demo só recebem categorias neutras e nunca farmacia, gofluxo ou jotav_fit', async (t) => {
  const { parse } = await buildVoiceApp(t, { geminiApiKey: null });

  const ownerPhrases = [
    'Enviar proposta para cliente Serfarma na farmácia RCA',
    'Alinhar parceria com Breno sobre Animália na GoFluxo',
    'Gravar reels para o Instagram @jotav.fit',
  ];

  for (const account of ['invited', 'demo']) {
    for (const phrase of ownerPhrases) {
      const res = await parse(phrase, account);
      assert.equal(res.status, 200);
      assert.equal(res.json.parser, 'heuristic');
      assert.ok(res.json.items.length >= 1);
      for (const item of res.json.items) {
        assert.ok(
          NEUTRAL_CATEGORIES.has(item.category),
          `${account}: categoria "${item.category}" fora das neutras para "${phrase}"`,
        );
        assert.equal(item.category, 'pessoal');
      }
    }

    const expectedNeutral = [
      ['Treinar perna na academia hoje', 'treino'],
      ['Estudar para prova da faculdade amanhã', 'estudo'],
      ['Organizar rotina matinal', 'rotina'],
      ['Anotar ideia de novo projeto', 'ideias'],
      ['Pagar conta de luz hoje', 'pessoal'],
    ];
    for (const [text, expected] of expectedNeutral) {
      const res = await parse(text, account);
      assert.equal(res.status, 200);
      assert.equal(res.json.items[0].category, expected, `${account}: ${text}`);
    }
  }
});

test('A5 (heurístico): conta legada do titular mantém as categorias pessoais', async (t) => {
  const { parse } = await buildVoiceApp(t, { geminiApiKey: null });

  const farm = await parse('Enviar proposta para cliente Serfarma RCA', 'legacy');
  assert.equal(farm.json.items[0].category, 'farmacia');

  const gf = await parse('Falar com Breno sobre Animália na GoFluxo', 'legacy');
  assert.equal(gf.json.items[0].category, 'gofluxo');

  const jf = await parse('Gravar reels no Instagram @jotav.fit', 'legacy');
  assert.equal(jf.json.items[0].category, 'jotav_fit');
});

test('A5 (prompt espião local, sem Gemini real): conta convidada não envia nomes/categorias do titular no prompt e normaliza resposta', async (t) => {
  const prompts = [];
  const requestModel = async (_url, init) => {
    const body = JSON.parse(init.body);
    prompts.push(body.messages[0].content);
    return {
      ok: true,
      json: async () => ({
        choices: [{
          message: {
            content: JSON.stringify({
              items: [
                { type: 'task', title: 'Ligar para cliente', category: 'farmacia', priority: 'high' },
                { type: 'task', title: 'Reunião de parceria', category: 'gofluxo', priority: 'medium' },
                { type: 'task', title: 'Publicar vídeo', category: 'jotav_fit', priority: 'low' },
                { type: 'task', title: 'Ler capítulo', category: 'estudo', priority: 'low' },
              ],
            }),
          },
        }],
      }),
    };
  };

  const { parse } = await buildVoiceApp(t, { geminiApiKey: 'chave-falsa-local', requestModel });

  const invited = await parse('Ligar para cliente amanhã', 'invited');
  assert.equal(invited.status, 200);
  assert.equal(invited.json.parser, 'llm');
  assert.equal(prompts.length, 1);

  const lowerPrompt = prompts[0].toLowerCase();
  for (const forbidden of OWNER_PRIVATE_TERMS) {
    assert.equal(lowerPrompt.includes(forbidden), false, `prompt de conta convidada não pode conter "${forbidden}"`);
  }
  for (const cat of NEUTRAL_CATEGORIES) {
    assert.equal(lowerPrompt.includes(cat), true, `prompt deve citar categoria neutra "${cat}"`);
  }
  assert.deepEqual(invited.json.items.map((i) => i.category), ['pessoal', 'pessoal', 'pessoal', 'estudo']);

  // Titular continua recebendo o prompt completo com suas categorias
  const legacy = await parse('Ligar para cliente amanhã', 'legacy');
  assert.equal(legacy.status, 200);
  assert.equal(prompts.length, 2);
  assert.equal(prompts[1].includes('Serfarma'), true);
  assert.deepEqual(legacy.json.items.map((i) => i.category), ['farmacia', 'gofluxo', 'jotav_fit', 'estudo']);
});
