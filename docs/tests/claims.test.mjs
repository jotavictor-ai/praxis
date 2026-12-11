// Documentação que afirmava o que o código não faz (achados R-A3, S-M4, R-M5, R-B10; BK6).
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import test from 'node:test'

const raiz = fileURLToPath(new URL('../../', import.meta.url))
const ler = (arquivo) => readFileSync(raiz + arquivo, 'utf8')

test('FINANCAS.md não promete que o Pluggy nunca sobrescreve registro travado', () => {
  const doc = ler('docs/FINANCAS.md')
  assert.doesNotMatch(doc, /nunca sobrescreve registros com `locked=1`/)
  // O código: updateCardDebt reescreve a dívida de cartão ligada à conta sem olhar locked.
  assert.match(doc, /updateCardDebt/)
  assert.match(ler('api/services/finance/ingest.js'), /const updateCardDebt/)
})

test('CAPABILITIES não alega paridade de is_demo e marca a permissão como escopo proposto', () => {
  const doc = ler('docs/CAPABILITIES-AND-MCP-ROADMAP.md')
  assert.doesNotMatch(doc, /paridade automatizada[^\n]*is_demo/)
  assert.match(doc, /\| Permissão necessária \(escopo proposto para o MCP\) \|/)
  // O storage não conhece is_demo: a afirmação contrária precisa continuar falsa no código.
  const storage = ['api/storage/index.js', 'api/storage/runtime.js'].map(ler).join('\n')
  assert.doesNotMatch(storage, /is_demo/)
})

test('JOTA-FIT study cita as versões instaladas pelo lockfile e a meta de Lighthouse do repo', () => {
  const doc = ler('docs/JOTA-FIT-INTEGRATION-STUDY.md')
  const lock = JSON.parse(ler('package-lock.json')).packages
  for (const nome of ['react', 'react-router-dom', 'vite', '@tanstack/react-query']) {
    const versao = lock['node_modules/' + nome].version
    assert.ok(doc.includes('`' + versao + '`'), nome + ' ' + versao)
  }
  assert.doesNotMatch(doc, /Lighthouse[^\n]*> 90/)
  assert.match(doc, /Lighthouse mobile acima de 85/)
  assert.match(ler('docs/PLANO-PRAXIS-EVOLUCAO-2026-10.md'), /Lighthouse mobile acima de 85/)
})

test('DESIGN.md lista o que a demo bloqueia no servidor e registra a grade da carteira', () => {
  const doc = ler('docs/DESIGN.md')
  assert.doesNotMatch(doc, /todas as ações externas estão desativadas/)
  for (const rota of ['/api/praxia/ask', '/api/praxia/confront', '/api/parse-voice', '/api/transcribe', '/api/captures', 'PRAXIS_DEMO_AI=live', 'demo_blocked']) {
    assert.ok(doc.includes(rota), rota)
  }
  assert.doesNotMatch(doc, /leque no desktop/)
  assert.match(doc, /grade no desktop/)
})

test('modelo-tabelas.json traz praxis_users.is_demo', () => {
  const modelo = JSON.parse(ler('docs/modelo-tabelas.json'))
  assert.match(JSON.stringify(modelo), /"is_demo"/)
})
