import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..', '..');

function listPraxiaUiFiles() {
  const dir = path.join(repoRoot, 'src', 'components', 'praxia');
  const componentFiles = fs
    .readdirSync(dir)
    .filter((name) => name.endsWith('.jsx') || name.endsWith('.js'))
    .sort()
    .map((name) => path.join(dir, name));
  return [...componentFiles, path.join(repoRoot, 'src', 'pages', 'PraxisIa.jsx')];
}

test('todos os arquivos de UI da PraxIA usam P maiúsculo (nunca praxIA)', () => {
  const files = listPraxiaUiFiles();
  assert.ok(files.length >= 5, 'deve cobrir os componentes da PraxIA e a página PraxisIa');

  const offenders = [];
  for (const file of files) {
    const content = fs.readFileSync(file, 'utf8');
    const lines = content.split('\n');
    lines.forEach((line, idx) => {
      if (/\bpraxIA\b/.test(line)) {
        offenders.push(`${path.relative(repoRoot, file)}:${idx + 1}: ${line.trim()}`);
      }
    });
  }

  assert.deepEqual(offenders, [], `encontrado "praxIA" com p minúsculo:\n${offenders.join('\n')}`);
});

test('rótulos principais da PraxIA trazem a grafia canônica PraxIA', () => {
  const checks = [
    { file: 'src/components/praxia/PraxiaThinking.jsx', expected: 'PraxIA pensando' },
    { file: 'src/components/praxia/PraxiaDrawer.jsx', expected: 'PraxIA' },
    { file: 'src/components/praxia/PraxiaChatMessage.jsx', expected: 'Resposta da PraxIA' },
    { file: 'src/pages/PraxisIa.jsx', expected: 'PraxIA ·' },
    { file: 'src/pages/PraxisIa.jsx', expected: 'Conversa com a PraxIA' },
    { file: 'src/pages/PraxisIa.jsx', expected: 'Mensagem para a PraxIA' },
  ];

  for (const { file, expected } of checks) {
    const content = fs.readFileSync(path.join(repoRoot, file), 'utf8');
    assert.ok(content.includes(expected), `${file} deve conter "${expected}"`);
  }
});
