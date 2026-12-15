/**
 * I5 (auditoria do Argos): todo teste que sobe o server.js de verdade passa PRAXIS_ENV_ONLY: '1' explícito, depois de
 * qualquer espalhamento (...process.env, ...extraEnv), para a cópia nunca ler os arquivos de segredo da VPS, nem fora
 * do `node --test` (sem NODE_TEST_CONTEXT).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const apiDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SPAWN = /spawn\(\s*process\.execPath\s*,\s*\[\s*'server\.js'/g;

function arquivos(dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name.startsWith('.')) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...arquivos(full));
    else if (/\.(test\.)?mjs$/.test(entry.name)) out.push(full);
  }
  return out;
}

/** Objeto do env da chamada: inline em `env: {...}` ou a última `const env = {...}` antes do spawn. */
function envDaChamada(src, at) {
  const fim = src.indexOf(');', at);
  const chamada = src.slice(at, fim === -1 ? undefined : fim + 2);
  const inline = chamada.indexOf('env: {');
  if (inline !== -1) return chamada.slice(inline);
  const decl = src.lastIndexOf('const env = {', at);
  return decl === -1 ? '' : src.slice(decl, at);
}

test('I5: todo spawn do server.js nos testes leva PRAXIS_ENV_ONLY: \'1\' depois de qualquer espalhamento', () => {
  const achados = [];
  let total = 0;
  for (const file of arquivos(apiDir)) {
    const src = fs.readFileSync(file, 'utf8');
    for (const match of src.matchAll(SPAWN)) {
      total += 1;
      const env = envDaChamada(src, match.index);
      const trava = env.lastIndexOf("PRAXIS_ENV_ONLY: '1'");
      const ultimoEspalhamento = env.lastIndexOf('...');
      if (trava === -1 || ultimoEspalhamento > trava) achados.push(`${path.relative(apiDir, file)}:${src.slice(0, match.index).split('\n').length}`);
    }
  }
  assert.ok(total >= 8, `achou só ${total} spawns do server.js`);
  assert.deepEqual(achados, []);
});
