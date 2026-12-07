import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'

const raiz = fileURLToPath(new URL('../../', import.meta.url))

function executar(pasta, ...args) {
  const resultado = spawnSync(process.execPath, [path.join(pasta, 'scripts/docs-gen.mjs'), ...args], { encoding: 'utf8' })
  assert.ifError(resultado.error)
  return resultado
}

test('os blocos de rotas, menu e dados acompanham o código', () => {
  const resultado = executar(raiz, '--check')
  assert.equal(resultado.status, 0, resultado.stderr)
})

test('o inventário corresponde às operações que o Express montou na cópia descartável', t => {
  const pasta = mkdtempSync(path.join(tmpdir(), 'praxis-docs-montagens-'))
  t.after(() => rmSync(pasta, { recursive: true, force: true }))
  const doc = path.join(pasta, 'ROTAS.md')
  const original = readFileSync(path.join(raiz, 'docs/ROTAS.md'), 'utf8')
  const conferir = () => {
    const resultado = spawnSync(process.execPath, [path.join(raiz, 'docs/tests/conferir-montagens.mjs'), doc, pasta], {
      encoding: 'utf8', timeout: 30000, env: { PATH: process.env.PATH, PRAXIS_ENV_ONLY: '1', FORJA_CALENDAR_SYNC_ENABLED: '0' },
    })
    assert.ifError(resultado.error)
    return resultado
  }
  writeFileSync(doc, original.replace(/^\| GET \| `\/api\/health` \|.*\n/m, ''))
  const incompleto = conferir()
  assert.equal(incompleto.status, 1)
  assert.match(incompleto.stderr, /Falta em ROTAS\.md: GET \/api\/health/)
  writeFileSync(doc, original)
  const completo = conferir()
  assert.equal(completo.status, 0, completo.stderr)
})

test('a listagem da API mostra as credenciais e os autores que cada operação aceita', () => {
  const resultado = executar(raiz, '--rotas')
  assert.equal(resultado.status, 0, resultado.stderr)
  const acesso = (metodo, rota) => resultado.stdout.split('\n')
    .find(linha => linha.startsWith('| ' + metodo + ' | `' + rota + '` | '))?.split(' | ')[2]
  assert.equal(acesso('GET', '/api/finance/fixed-confirmations'), 'Sessão ou chave de agente')
  assert.equal(acesso('POST', '/api/finance/fixed-confirmations'), 'Sessão ou chave de agente')
  assert.equal(acesso('POST', '/api/finance/fixed-confirmations/preview'), 'Sessão ou chave de agente')
  assert.equal(acesso('POST', '/api/finance/obligation-confirmations'), undefined)
  assert.equal(acesso('GET', '/api/health'), 'Sem sessão')
  assert.equal(acesso('GET', '/api/auth/me'), 'Sessão obrigatória')
  assert.equal(acesso('GET', '/api/export'), 'Sessão obrigatória')
  assert.equal(acesso('POST', '/api/push/test'), 'Sessão obrigatória')
  assert.equal(acesso('GET', '/api/review/summary'), 'Sessão ou chave de agente')
  assert.equal(acesso('POST', '/api/content/cards/:id/approve'), 'Sessão do titular')
  assert.equal(acesso('POST', '/api/content/cards/:id/reject'), 'Sessão do titular')
  assert.equal(acesso('POST', '/api/content/cards/:id/request-adjustment'), 'Sessão do titular')
  assert.equal(acesso('POST', '/api/content/cards/:id/remind'), 'Sessão do titular')
  assert.equal(acesso('POST', '/api/content/cards/:id/result'), 'Sessão do titular ou chave de agente (iris, athena)')
  assert.equal(acesso('POST', '/api/business/money/ingest/midas'), 'Sessão ou chave de agente (midas)')
  assert.equal(acesso('POST', '/api/crm/import'), 'Chave de agente (ana, atlas)')
  assert.equal(acesso('POST', '/api/crm/inbound'), 'Chave Bearer de agente (whatsapp-control)')
  assert.equal(acesso('POST', '/api/crm/campaigns/:id/pause'), 'Sessão ou chave de agente (ana, alfred, atlas)')
  assert.equal(acesso('POST', '/api/webhooks/capture-text'), 'Credencial do webhook')
})

// Só servidor, manifesto e Markdown recebem cópias graváveis. Nenhum módulo da API é iniciado.
function criarCopia(t) {
  const pasta = mkdtempSync(path.join(tmpdir(), 'praxis-docs-'))
  t.after(() => rmSync(pasta, { recursive: true, force: true }))
  for (const dir of ['api', 'scripts', 'docs/migration']) mkdirSync(path.join(pasta, dir), { recursive: true })
  const modulosApi = readdirSync(path.join(raiz, 'api')).filter(nome =>
    /\.m?js$/.test(nome) && !nome.endsWith('.test.mjs') && nome !== 'server.js')
  for (const nome of ['node_modules', 'src', 'api/lib', 'api/services', 'api/routes', 'api/storage', ...modulosApi.map(nome => 'api/' + nome)]) {
    symlinkSync(path.join(raiz, nome), path.join(pasta, nome))
  }
  for (const nome of ['api/server.js', 'scripts/docs-gen.mjs', 'docs/ROTAS.md', 'docs/MODELO-DE-DADOS.md', 'docs/modelo-tabelas.json', 'docs/migration/schema-manifest.json']) {
    copyFileSync(path.join(raiz, nome), path.join(pasta, nome))
  }
  return pasta
}

test('uma rota nova deixa a checagem vermelha até a documentação acompanhar o código', t => {
  const pasta = criarCopia(t)
  const gerar = () => executar(pasta)
  const conferir = () => executar(pasta, '--check')
  assert.equal(gerar().status, 0)
  assert.equal(conferir().status, 0)
  const servidor = path.join(pasta, 'api/server.js')
  const original = readFileSync(servidor, 'utf8')
  const doc = path.join(pasta, 'docs/ROTAS.md')
  const antes = readFileSync(doc, 'utf8')
  const rota = '/api/exemplo-da-documentacao'
  writeFileSync(servidor, original + "\napp.get('" + rota + "', (_req, res) => res.sendStatus(204))\n")
  const divergente = conferir()
  assert.equal(divergente.status, 1)
  assert.match(divergente.stderr, /docs\/ROTAS\.md desatualizado/)
  assert.equal(readFileSync(doc, 'utf8'), antes)
  assert.equal(gerar().status, 0)
  assert.ok(readFileSync(doc, 'utf8').includes('| GET | `' + rota + '` | Sessão ou chave de agente |'))
  assert.equal(conferir().status, 0)
  writeFileSync(servidor, original)
  assert.equal(gerar().status, 0)
  assert.equal(readFileSync(doc, 'utf8'), antes)
})

test('cada método de uma rota encadeada do Express tem sua própria permissão', t => {
  const pasta = criarCopia(t)
  const servidor = path.join(pasta, 'api/server.js')
  const original = readFileSync(servidor, 'utf8')
  const rota = `app.route('/api/exemplo-encadeado')
    .get((req, res) => { if (req.praxisAuth?.type !== 'session') return res.sendStatus(401); res.sendStatus(200) })
    .post((_req, res) => res.sendStatus(204))`
  writeFileSync(servidor, original + '\n' + rota)
  const divergente = executar(pasta, '--check')
  assert.equal(divergente.status, 1, 'a rota encadeada deveria deixar o inventário desatualizado')
  assert.match(divergente.stderr, /docs\/ROTAS\.md desatualizado/)
  const resultado = executar(pasta, '--rotas')
  assert.equal(resultado.status, 0, resultado.stderr)
  assert.ok(resultado.stdout.includes('| GET | `/api/exemplo-encadeado` | Sessão obrigatória |'))
  assert.ok(resultado.stdout.includes('| POST | `/api/exemplo-encadeado` | Sessão ou chave de agente |'))
})

test('uma tabela nova no manifesto exige finalidade e responsável pela gravação', t => {
  const pasta = criarCopia(t)
  const origem = path.join(pasta, 'docs/migration/schema-manifest.json')
  const manifesto = JSON.parse(readFileSync(origem, 'utf8'))
  manifesto.tables.push({ ...manifesto.tables[0], table: 'tabela_ficticia_da_documentacao' })
  writeFileSync(origem, JSON.stringify(manifesto))
  const resultado = executar(pasta)
  assert.equal(resultado.status, 1)
  assert.match(resultado.stderr, /tabela_ficticia_da_documentacao.*finalidade/)
})

test('o modelo exige que a fonte citada para quem grava a tabela exista na árvore', t => {
  const pasta = criarCopia(t)
  const arquivo = path.join(pasta, 'docs/modelo-tabelas.json')
  const fichas = JSON.parse(readFileSync(arquivo, 'utf8'))
  fichas.content_cards.fonte = 'api/services/content/fonte-inexistente.js'
  writeFileSync(arquivo, JSON.stringify(fichas))
  const resultado = executar(pasta)
  assert.equal(resultado.status, 1)
  assert.match(resultado.stderr, /content_cards.*fonte.*inexistente/)
})

test('uma coluna nova no manifesto aparece na geração e deixa o modelo anterior desatualizado', t => {
  const pasta = criarCopia(t)
  const doc = path.join(pasta, 'docs/MODELO-DE-DADOS.md')
  const origem = path.join(pasta, 'docs/migration/schema-manifest.json')
  const antes = readFileSync(doc, 'utf8')
  const manifesto = JSON.parse(readFileSync(origem, 'utf8'))
  const tabela = manifesto.tables.find(item => item.table === 'content_cards')
  tabela.columns.push({ name: 'observacao_ficticia', sqlType: 'TEXT' })
  writeFileSync(origem, JSON.stringify(manifesto))
  const divergente = executar(pasta, '--check')
  assert.equal(divergente.status, 1)
  assert.match(divergente.stderr, /docs\/MODELO-DE-DADOS\.md desatualizado/)
  assert.equal(readFileSync(doc, 'utf8'), antes)
  const gerado = executar(pasta)
  assert.equal(gerado.status, 0, gerado.stderr)
  assert.match(readFileSync(doc, 'utf8'), /`observacao_ficticia TEXT`/)
  assert.equal(executar(pasta, '--check').status, 0)
})
