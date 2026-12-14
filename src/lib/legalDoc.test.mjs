import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import {
  LEGAL_CONTROLLER_PLACEHOLDER,
  LEGAL_TERMS_VERSION,
  parseLegalMarkdown,
} from './legalDoc.js';

test('parseLegalMarkdown extrai cabeçalho opcional e aceita texto puro sem cabeçalho', () => {
  const withHeader = parseLegalMarkdown('---\nversion: 2027-01-01\nupdated_at: 01/01/2027\nstatus: Vigente\n---\n\n# Termos\nCorpo.');
  assert.equal(withHeader.meta.version, '2027-01-01');
  assert.equal(withHeader.meta.updatedAt, '01/01/2027');
  assert.equal(withHeader.meta.status, 'Vigente');
  assert.equal(withHeader.body, '# Termos\nCorpo.');

  const plain = parseLegalMarkdown('# Privacidade\n\nTexto direto.');
  assert.equal(plain.meta.version, LEGAL_TERMS_VERSION);
  assert.equal(plain.meta.controller, LEGAL_CONTROLLER_PLACEHOLDER);
  assert.equal(plain.body, '# Privacidade\n\nTexto direto.');
});

test('documentos provisórios em src/content/legal trazem marcação de Rascunho e controlador pendente', () => {
  for (const name of ['termos.md', 'privacidade.md']) {
    const raw = fs.readFileSync(new URL(`../content/legal/${name}`, import.meta.url), 'utf8');
    const parsed = parseLegalMarkdown(raw);
    assert.equal(parsed.meta.status, 'Rascunho', name);
    assert.ok(raw.includes(LEGAL_CONTROLLER_PLACEHOLDER), `${name} inclui controlador pendente`);
    assert.ok(parsed.body.length > 80, `${name} tem corpo legível`);
  }
});
