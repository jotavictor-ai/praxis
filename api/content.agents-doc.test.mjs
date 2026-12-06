import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { contentHttp } from './test-support/contentHttp.mjs';

const run = promisify(execFile);
const doc = new URL('../docs/CONTEUDO-AGENTES.md', import.meta.url);

// Os argumentos vêm do guia. A substituição é literal e o curl só alcança o socket do teste.
function argsFrom(command, variables) {
  const words = command.trim().replace(/\\\s*\n\s*/g, ' ').match(/"[^"]*"|'[^']*'|[^\s]+/g);
  assert.equal(words.shift(), 'curl');
  return words.map(word => {
    const arg = /^["']/.test(word) ? word.slice(1, -1) : word;
    return arg.replace(/\$(BASE|ID|COOKIE|FORJA_API_KEY)\b/g, (_, name) => {
      assert.ok(variables[name], 'Variável do exemplo sem valor: ' + name);
      return variables[name];
    });
  });
}

test('cada curl do guia de Conteúdo executa na API e produz a etapa e a revisão descritas', async t => {
  const text = readFileSync(doc, 'utf8');
  assert.equal(/[—–]/.test(text), false);
  const examples = [...text.matchAll(/^```bash ([a-z]+)\n([\s\S]+?)^```$/gm)];
  const expected = {
    criar: ['ideia', 0], listar: null, editar: ['ideia', 1], pauta: ['pauta', 2], roteiro: ['roteiro', 3],
    enviar: ['aprovacao', 4], aprovar: ['aprovacao', 5], produzir: ['produzido', 6], registrar: ['publicado', 7],
    medir: ['medido', 8], ficha: ['medido', 8],
  };
  assert.deepEqual(examples.map(match => match[1]), Object.keys(expected));
  const http = await contentHttp(t);
  const variables = { BASE: 'http://localhost/api/content', COOKIE: http.session.cookie, FORJA_API_KEY: http.key };
  for (const [, name, command] of examples) {
    const args = argsFrom(command, variables);
    assert.ok(args.some(arg => arg.startsWith(variables.BASE + '/')));
    assert.equal(args.some(arg => arg.includes('18556')), false);
    const { stdout } = await run('curl', ['--unix-socket', http.socketPath, '--fail', ...args]);
    const reply = JSON.parse(stdout);
    if (name === 'criar') variables.ID = reply.id;
    if (name === 'listar') assert.deepEqual(reply.cards.map(card => card.id), [variables.ID]);
    else assert.deepEqual([reply.stage, reply.revision], expected[name], name);
    if (name === 'ficha') {
      assert.deepEqual(reply.events.map(e => e.actor), ['iris', 'iris', 'athena', 'joao', 'athena', 'athena', 'iris', 'athena', 'iris']);
      assert.equal(reply.result.alcance, 420);
    }
  }
});
