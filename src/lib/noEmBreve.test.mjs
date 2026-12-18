import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { failureMessage } from './apiFailure.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..', '..');
const srcRoot = path.join(repoRoot, 'src');

const FORBIDDEN_RE = /\bem\s*breve\b|\bcoming\s+soon\b/i;

/**
 * Remove comentários JS/JSX (bloco e linha) mantendo strings intactas para detectar
 * qualquer "Em breve" ou "Coming soon" fora de comentário.
 */
function stripCommentsPreservingStrings(source) {
  let out = '';
  let i = 0;
  const len = source.length;
  let quote = null;

  while (i < len) {
    const ch = source[i];
    const next = source[i + 1];

    if (quote) {
      out += ch;
      if (ch === '\\' && i + 1 < len) {
        out += next;
        i += 2;
        continue;
      }
      if (ch === quote) quote = null;
      i += 1;
      continue;
    }

    // Comentário de bloco /* ... */ (cobre também {/* ... */} no JSX)
    if (ch === '/' && next === '*') {
      i += 2;
      while (i < len && !(source[i] === '*' && source[i + 1] === '/')) {
        if (source[i] === '\n') out += '\n';
        i += 1;
      }
      i += 2;
      continue;
    }

    // Comentário de linha // ...
    if (ch === '/' && next === '/') {
      i += 2;
      while (i < len && source[i] !== '\n') i += 1;
      continue;
    }

    if (ch === '\'' || ch === '"' || ch === '`') {
      quote = ch;
      out += ch;
      i += 1;
      continue;
    }

    out += ch;
    i += 1;
  }
  return out;
}

function scanSourceForForbidden(source) {
  const cleaned = stripCommentsPreservingStrings(source);
  const hits = [];
  cleaned.split('\n').forEach((line, idx) => {
    if (FORBIDDEN_RE.test(line)) {
      hits.push({ line: idx + 1, text: line.trim() });
    }
  });
  return hits;
}

function walkSrcFiles(dir, acc = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      // Textos legais são do João (fora de escopo)
      if (full === path.join(srcRoot, 'content', 'legal')) continue;
      walkSrcFiles(full, acc);
    } else if (/\.(jsx?|mjs|tsx?)$/.test(entry.name) && !entry.name.includes('.test.')) {
      acc.push(full);
    }
  }
  return acc;
}

test('nenhum arquivo em src/ contém "Em breve" ou "Coming soon" fora de comentário', () => {
  const files = walkSrcFiles(srcRoot);
  assert.ok(files.length >= 50, `esperado varrer >= 50 arquivos em src/, achou ${files.length}`);

  const offenders = [];
  for (const file of files) {
    const source = fs.readFileSync(file, 'utf8');
    for (const hit of scanSourceForForbidden(source)) {
      offenders.push(`${path.relative(repoRoot, file)}:${hit.line}: ${hit.text}`);
    }
  }

  assert.deepEqual(
    offenders,
    [],
    `Encontrado "Em breve" / "Coming soon" em src/ fora de comentário:\n${offenders.join('\n')}`,
  );
});

test('trava de detecção falha ao reintroduzir "Em breve" em código e ignora comentários', () => {
  assert.equal(scanSourceForForbidden('// comentário sem Em breve\n/* bloco Em breve */\nconst ok = "Pronto";').length, 0);
  assert.equal(scanSourceForForbidden('const label = "Em breve";').length, 1);
  assert.equal(scanSourceForForbidden('<p>Os planos abrem em breve</p>').length, 1);
  assert.equal(scanSourceForForbidden('const x = "Coming soon";').length, 1);
});

test('billing_disabled explica que a assinatura ainda não abriu e a conta segue liberada no beta', () => {
  const msg = failureMessage({ status: 503, body: { code: 'billing_disabled' } });
  assert.equal(/em\s*breve/i.test(msg), false);
  assert.match(msg, /assinatura ainda não está aberta/i);
  assert.match(msg, /liberada no beta/i);
});
