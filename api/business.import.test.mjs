/**
 * Mission Control, fase 1: script de carga inicial (`scripts/business-import.mjs`) contra a API de
 * verdade numa cópia isolada. Simulação não grava; `--apply` grava pela API (mesmas validações);
 * segunda rodada cria zero; item inválido é relatado e os válidos entram; nada é sobrescrito.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startSandboxApi } from './test-support/sandboxApi.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const SCRIPT = path.join(here, 'scripts', 'business-import.mjs');
const EXAMPLE = path.join(here, 'scripts', 'business-import.example.json');
const API_KEY = `chave-${Math.random().toString(36).slice(2)}`;

let api; let dir;
test.before(async () => {
  api = await startSandboxApi({ apiKey: API_KEY, password: `p-${Math.random().toString(36).slice(2)}-senha`, prefix: 'praxis-carga-' });
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'praxis-carga-entrada-'));
});
test.after(() => { api?.stop(); if (dir) fs.rmSync(dir, { recursive: true, force: true }); });

function run(args, { key = API_KEY } = {}) {
  const env = { ...process.env };
  delete env.FORJA_API_KEY;
  if (key) env.FORJA_API_KEY = key;
  const out = spawnSync(process.execPath, [SCRIPT, ...args], { env, encoding: 'utf8', timeout: 60000 });
  assert.equal(`${out.stdout}${out.stderr}`.includes(API_KEY), false, 'a chave nunca aparece na saída');
  return out;
}
async function get(url) {
  const res = await fetch(`${api.base}/api${url}`, { headers: { authorization: `Bearer ${API_KEY}` } });
  return res.json();
}
function writeInput(name, data) {
  const file = path.join(dir, name);
  fs.writeFileSync(file, JSON.stringify(data));
  return file;
}

const INPUT = {
  clients: [
    { slug: 'cliente-alfa', name: 'Cliente Alfa', kind: 'empresa', status: 'ativo', contact_name: 'Pessoa Alfa' },
    { slug: 'cliente-beta', name: 'Cliente Beta', kind: 'pessoa', status: 'prospect' },
    { slug: 'cliente-ruim', name: 'Cliente Ruim', kind: 'governo', status: 'ativo' },
  ],
  deals: [
    { slug: 'alfa-site', client_slug: 'cliente-alfa', title: 'Site da Alfa', type: 'projeto', category: 'site', stage: 'implantacao', setup_total_cents: 300000 },
    { slug: 'beta-agente', client_slug: 'cliente-beta', title: 'Agente da Beta', type: 'servico_recorrente', category: 'agente_ia', stage: 'negociacao', est_value_cents: 10.5 },
    { slug: 'produto-proprio', client_slug: null, title: 'Produto Próprio', type: 'produto_proprio', category: 'software', stage: 'operacao', frente_slug: 'praxis' },
    { slug: 'perdido-velho', client_slug: 'cliente-beta', title: 'Perdido', type: 'projeto', category: 'outro', stage: 'perdido', lost_reason: 'Sem orçamento' },
  ],
};

test('carga: uso errado sai com erro e não chama a API', () => {
  const file = writeInput('vazio.json', { clients: [], deals: [] });
  const noBase = run(['--file', file]);
  assert.notEqual(noBase.status, 0);
  assert.match(noBase.stderr, /--base/);
  const noFile = run(['--base', `${api.base}/api`]);
  assert.notEqual(noFile.status, 0);
  assert.match(noFile.stderr, /--file/);
  const noKey = run(['--base', `${api.base}/api`, '--file', file], { key: null });
  assert.notEqual(noKey.status, 0);
  assert.match(noKey.stderr, /FORJA_API_KEY/);
  const badJson = path.join(dir, 'quebrado.json');
  fs.writeFileSync(badJson, '{ isso não é json');
  assert.notEqual(run(['--base', `${api.base}/api`, '--file', badJson]).status, 0);
  assert.notEqual(run(['--base', `${api.base}/api`, '--file', writeInput('formato.json', { clients: {} })]).status, 0);
});

test('carga: simulação não grava, --apply grava, segunda rodada cria zero, inválido relatado', async () => {
  const file = writeInput('entrada.json', INPUT);
  const dry = run(['--base', `${api.base}/api`, '--file', file]);
  assert.equal(dry.status, 0, dry.stderr);
  assert.match(dry.stdout, /simula/i);
  assert.match(dry.stdout, /criaria cliente cliente-alfa/);
  assert.match(dry.stdout, /criaria negócio alfa-site/);
  assert.deepEqual(await get('/business/clients'), [], 'simulação não grava');
  assert.deepEqual(await get('/business/deals'), []);

  const first = run(['--base', `${api.base}/api`, '--file', file, '--apply']);
  assert.equal(first.status, 1, `recusa dá saída diferente de zero\n${first.stdout}\n${first.stderr}`);
  assert.match(first.stdout, /criados: 5/);
  assert.match(first.stdout, /já existentes: 0/);
  assert.match(first.stdout, /recusados: 2/);
  assert.match(first.stdout, /cliente-ruim.*invalid_kind/);
  assert.match(first.stdout, /beta-agente.*invalid_cents/);
  const clients = await get('/business/clients');
  assert.deepEqual(clients.map((c) => c.slug).sort(), ['cliente-alfa', 'cliente-beta']);
  const deals = await get('/business/deals');
  assert.deepEqual(deals.map((d) => d.slug).sort(), ['alfa-site', 'perdido-velho', 'produto-proprio']);
  const site = deals.find((d) => d.slug === 'alfa-site');
  assert.equal(site.client_id, clients.find((c) => c.slug === 'cliente-alfa').id);
  assert.equal(site.money_source, 'ana');
  assert.equal(site.money_confirmed, 0);
  assert.ok(site.started_on);
  assert.equal(deals.find((d) => d.slug === 'perdido-velho').lost_reason, 'Sem orçamento');
  const events = await get(`/business/events?entity_type=deal&entity_id=alfa-site`);
  assert.deepEqual(events.map((e) => [e.kind, e.actor]), [['criado', 'ana']]);

  // O João muda um cliente na tela: a carga de novo não sobrescreve.
  const alfa = clients.find((c) => c.slug === 'cliente-alfa');
  const patched = await fetch(`${api.base}/api/business/clients/${alfa.id}`, {
    method: 'PATCH',
    headers: { authorization: `Bearer ${API_KEY}`, 'x-praxis-actor': 'ana', 'content-type': 'application/json' },
    body: JSON.stringify({ name: 'Alfa renomeada', expected_revision: 0 }),
  });
  assert.equal(patched.status, 200);

  const second = run(['--base', `${api.base}/api`, '--file', file, '--apply']);
  assert.equal(second.status, 1, 'o inválido continua recusado');
  assert.match(second.stdout, /criados: 0/);
  assert.match(second.stdout, /já existentes: 5/);
  assert.match(second.stdout, /recusados: 2/);
  assert.equal((await get('/business/clients/cliente-alfa')).client.name, 'Alfa renomeada', 'nunca sobrescreve');
  assert.equal((await get('/business/deals')).length, 3, 'nada duplicado');
});

test('carga: o exemplo sintético é válido e entra inteiro', async () => {
  const example = JSON.parse(fs.readFileSync(EXAMPLE, 'utf8'));
  assert.ok(example.clients.length >= 2 && example.deals.length >= 3);
  assert.ok(example.deals.some((d) => d.client_slug === null && d.type === 'produto_proprio'));
  const applied = run(['--base', `${api.base}/api`, '--file', EXAMPLE, '--apply']);
  assert.equal(applied.status, 0, `${applied.stdout}\n${applied.stderr}`);
  assert.match(applied.stdout, new RegExp(`criados: ${example.clients.length + example.deals.length}`));
  assert.match(applied.stdout, /recusados: 0/);
});
