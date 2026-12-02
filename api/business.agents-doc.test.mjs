/**
 * Mission Control, fase 5A: o documento dos agentes (docs/MISSION-CONTROL-AGENTES.md) diz a verdade.
 * Os blocos marcados `json lote-<nome>` (mínimo e completo, do Midas e do Argos) são enviados à API de
 * teste (cópia isolada, banco novo) e precisam dar 200 com a resposta igual à dos blocos
 * `json resposta-<nome>` e `json resposta-<nome>-reenvio` do documento.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startSandboxApi } from './test-support/sandboxApi.mjs';

const DOC = path.join(path.dirname(path.dirname(fileURLToPath(import.meta.url))), 'docs', 'MISSION-CONTROL-AGENTES.md');
const PASS = `p-${Math.random().toString(36).slice(2)}-senha`;
const API_KEY = `chave-${Math.random().toString(36).slice(2)}`;

/** Blocos ```json <nome> do documento, por nome (cada nome uma vez só). */
function examples(text) {
  const out = {};
  for (const [, name, body] of text.matchAll(/^```json ([a-z-]+)\n([\s\S]*?)^```$/gm)) {
    assert.equal(out[name], undefined, `bloco repetido: ${name}`);
    out[name] = JSON.parse(body);
  }
  return out;
}

let api; let base; let A;
async function call(method, url, { cookie, key, actor, body } = {}) {
  const res = await fetch(base + url, {
    method,
    headers: {
      ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
      ...(cookie ? { cookie } : {}),
      ...(key ? { authorization: `Bearer ${key}` } : {}),
      ...(actor !== undefined ? { 'x-praxis-actor': actor } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch { /* corpo não é JSON */ }
  return { status: res.status, json, text, cookie: (res.headers.get('set-cookie') || '').split(';')[0] };
}

test.before(async () => {
  api = await startSandboxApi({ apiKey: API_KEY, password: PASS, prefix: 'praxis-doc-agentes-' });
  ({ base } = api);
  A = (await call('POST', '/api/auth/login', { body: { password: PASS } })).cookie;
  assert.ok(A);
});
test.after(() => api?.stop());

test('documento dos agentes: texto, chaves e exemplos de chamada', () => {
  const text = fs.readFileSync(DOC, 'utf8');
  assert.equal(/[—–]/.test(text), false, 'sem travessão');
  for (const agent of ['A.N.A.', 'Alfred', 'Midas', 'Argos', 'Sêneca', 'Athena']) assert.match(text, new RegExp(`^## .*${agent.replace(/\./g, '\\.')}`, 'm'), agent);
  for (const code of ['ACTOR_REQUIRED', 'actor_forbidden', 'REVISION_CHANGED', 'MONEY_CONFIRMED', 'SLUG_TAKEN', 'money_confirm_forbidden', 'invalid_batch']) {
    assert.ok(text.includes(`\`${code}\``), code);
  }
  for (const key of ['servidor:hermes', 'servidor:marcio', 'agente:rise', 'agente:cedelito', 'site:cdl-balsas', 'site:praxis', 'banco:praxis', 'backup:praxis', 'automacao:crons-hermes']) {
    assert.ok(text.includes(`\`${key}\``), key);
  }
  assert.match(text, /declarado, não provado/);
  const curls = [...text.matchAll(/^curl [\s\S]*?(?=^```)/gm)].map(([block]) => block);
  assert.ok(curls.length >= 15, `exemplos de curl: ${curls.length}`);
  for (const block of curls) {
    assert.ok(block.includes('http://127.0.0.1:18556/api/'), block.slice(0, 80));
    assert.ok(block.includes('Authorization: Bearer $FORJA_API_KEY'), block.slice(0, 80));
    assert.match(block, /X-Praxis-Actor: (ana|alfred|midas|argos|seneca|athena)\b/, block.slice(0, 80));
  }
  assert.equal(/Bearer (?!\$FORJA_API_KEY)/.test(text), false, 'nenhuma chave escrita no documento');
});

test('os dois lotes do documento são aceitos pela API de teste, com a resposta descrita', async () => {
  const ex = examples(fs.readFileSync(DOC, 'utf8'));
  // Na ordem do documento: o mínimo antes do completo (as respostas do completo contam com o mínimo gravado).
  const batches = Object.keys(ex).filter((name) => name.startsWith('lote-')).map((name) => name.slice('lote-'.length));
  assert.deepEqual(batches, ['midas-minimo', 'midas', 'argos-minimo', 'argos']);
  for (const name of batches) for (const block of [`resposta-${name}`, `resposta-${name}-reenvio`]) assert.ok(ex[block], block);

  // Os negócios citados nos exemplos existem na conta (criados pela sessão, como o João cadastra).
  const slugs = new Set(batches.flatMap((name) => {
    const body = ex[`lote-${name}`];
    return [
      ...(body.deals ?? []).map((d) => d.slug), ...(body.receivables ?? []).map((r) => r.deal_slug),
      ...(body.costs ?? []).flatMap((c) => (c.allocations ?? []).map((a) => a.deal_slug)),
      ...(body.monitors ?? []).flatMap((m) => m.deal_slugs ?? []),
    ];
  }));
  assert.equal((await call('POST', '/api/business/clients', { cookie: A, body: { slug: 'cliente-exemplo', name: 'Cliente Exemplo', kind: 'empresa', status: 'ativo' } })).status, 201);
  for (const slug of slugs) {
    const res = await call('POST', '/api/business/deals', { cookie: A, body: { slug, client_id: 'cliente-exemplo', title: slug, type: 'servico_recorrente', category: 'agente_ia', stage: 'operacao' } });
    assert.equal(res.status, 201, res.text);
  }

  for (const name of batches) {
    const [url, actor] = name.startsWith('midas') ? ['/api/business/money/ingest/midas', 'midas'] : ['/api/infra/ingest/argos', 'argos'];
    const first = await call('POST', url, { key: API_KEY, actor, body: ex[`lote-${name}`] });
    assert.equal(first.status, 200, `${name}: ${first.text}`);
    assert.deepEqual(first.json, ex[`resposta-${name}`], name);
    const again = await call('POST', url, { key: API_KEY, actor, body: ex[`lote-${name}`] });
    assert.equal(again.status, 200, `${name} reenvio: ${again.text}`);
    assert.deepEqual(again.json, ex[`resposta-${name}-reenvio`], `${name} reenvio`);
  }
});
