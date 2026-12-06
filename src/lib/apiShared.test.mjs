// O front não pode importar de /api: o .vercelignore tira a pasta do deploy (senão a Vercel vira cada
// arquivo em função serverless) e o build remoto quebra com "Could not resolve ../../api/lib/...".
// Por isso as regras puras que front e API dividem moram em src/lib/apiShared/ como cópia exata de
// api/lib/. Este teste trava a paridade: mudou a regra na API, copie o arquivo para cá.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const sharedDir = join(here, 'apiShared');
const apiLib = join(here, '..', '..', 'api', 'lib');

test('regras compartilhadas são cópia exata de api/lib', () => {
  const files = readdirSync(sharedDir).filter((f) => f.endsWith('.js'));
  assert.ok(files.length >= 4, 'esperava ao menos 4 regras compartilhadas');
  assert.ok(files.includes('crmFreshness.js'), 'a regra do CRM precisa estar no front');
  for (const file of files) {
    const front = readFileSync(join(sharedDir, file), 'utf8');
    const api = readFileSync(join(apiLib, file), 'utf8');
    assert.equal(front, api, `src/lib/apiShared/${file} difere de api/lib/${file}`);
  }
});

test('nenhum arquivo do front importa de /api', () => {
  // src/api (cliente HTTP) é do front e pode ser importado; só a pasta api/ da raiz é proibida.
  const rootApi = join(here, '..', '..', 'api') + '/';
  const offenders = [];
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) walk(path);
      else if (/\.(m?js|jsx)$/.test(entry.name) && !entry.name.endsWith('.test.mjs')) {
        const source = readFileSync(path, 'utf8');
        for (const [, spec] of source.matchAll(/from\s+['"](\.[^'"]+)['"]/g)) {
          if (join(dirname(path), spec).startsWith(rootApi)) offenders.push(`${path} -> ${spec}`);
        }
      }
    }
  };
  walk(join(here, '..'));
  assert.deepEqual(offenders, []);
});
