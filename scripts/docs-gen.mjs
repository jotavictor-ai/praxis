import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { Linter } from 'eslint'
import { PERMISSIONS } from '../api/services/business/permissions.js'
import { MCP_ACTOR } from '../api/services/business/actor.js'
import { CONTENT_PERMISSIONS } from '../api/services/content/permissions.js'
import { BUILT_IN, EXTRA_DOMAINS } from '../api/storage/domains/index.js'

const raiz = fileURLToPath(new URL('../', import.meta.url))
const ler = arquivo => readFileSync(path.join(raiz, arquivo), 'utf8')
const codigo = texto => '`' + texto + '`'
const propriedade = (objeto, nome) => objeto.properties.find(item => item.key?.name === nome)?.value

// O ESLint do projeto lê a árvore sintática sem executar o módulo da aplicação.
function visitar(arquivo, visitante) {
  const linter = new Linter({ cwd: raiz })
  const mensagens = linter.verify(ler(arquivo), [{
    files: ['**/*.{js,jsx,mjs}'],
    languageOptions: { parserOptions: { ecmaFeatures: { jsx: true } } },
    plugins: { docs: { rules: { extrair: { create: visitante } } } },
    rules: { 'docs/extrair': 'error' },
  }], { filename: path.join(raiz, arquivo), allowInlineConfig: false })
  if (mensagens.length) throw new Error(`${arquivo}: ${mensagens[0].message}`)
}

function tabela(titulos, linhas) {
  if (!linhas.length) throw new Error(`Nenhuma linha encontrada para ${titulos.join(', ')}`)
  const linha = campos => '| ' + campos.map(campo => campo.replaceAll('|', '\\|')).join(' | ') + ' |'
  return [linha(titulos), linha(titulos.map(() => '---')), ...linhas.map(linha)].join('\n')
}

const metodos = new Set(['get', 'post', 'put', 'patch', 'delete', 'head', 'options', 'all'])
const servidor = 'api/server.js'
const autenticacao = 'api/praxisAuth.js'

// Express aceita router.get(caminho, ...) e router.route(caminho).get(...).post(...).
function registroExpress(no) {
  const metodo = no.callee.property?.name
  let objeto = no.callee.object
  if (metodos.has(metodo)) {
    while (metodos.has(objeto?.callee?.property?.name)) objeto = objeto.callee.object
    if (objeto?.callee?.property?.name === 'route') {
      return { alvo: objeto.callee.object.name, metodo, caminho: objeto.arguments[0] }
    }
  }
  return { alvo: objeto?.name, metodo, caminho: no.arguments[0] }
}

function ancestral(no, tipo) {
  for (let atual = no.parent; atual; atual = atual.parent) {
    if (atual.type === tipo) return atual
  }
}

function caminhos(no) {
  if (typeof no?.value === 'string') return [no.value]
  if (no?.type === 'ArrayExpression') return no.elements.flatMap(caminhos)
  // CRM e Conteúdo registram uma rota por ação no for...of.
  if (no?.type === 'BinaryExpression' && no.operator === '+') {
    const laco = ancestral(no, 'ForOfStatement')
    if (laco && no.right.name === laco.left.declarations?.[0].id.name && typeof no.left.value === 'string') {
      return caminhos(laco.right).map(acao => no.left.value + acao)
    }
  }
  throw new Error(`Caminho de rota não reconhecido na linha ${no?.loc.start.line}.`)
}

function acessoDosAtores(atores, sessao = 'Sessão') {
  const agentes = atores.filter(ator => ator !== 'joao')
  if (!agentes.length) return sessao
  const prefixo = atores.includes('joao') ? sessao + ' ou chave' : 'Chave'
  return prefixo + ' de agente (' + agentes.join(', ') + ')'
}

// O roteador de Conteúdo chama o serviço. As permissões e as exceções por etapa vivem nele.
function restricoesDeConteudo() {
  const operacoes = new Map()
  visitar('api/services/content/index.js', () => ({
    CallExpression(no) {
      if (no.callee.name !== 'requirePermission') return
      const operacao = ancestral(no, 'FunctionDeclaration').id.name
      const acao = no.arguments[1].value
      const acesso = acessoDosAtores(CONTENT_PERMISSIONS[acao], 'Sessão do titular')
      const etapa = no.parent.parent.type === 'IfStatement' && no.parent.parent.test.right?.value
      if (!operacoes.has(operacao)) operacoes.set(operacao, [])
      operacoes.get(operacao).push(etapa ? codigo(etapa) + ' exige ' + acesso.toLowerCase() : acesso)
    },
  }))
  return operacoes
}

const exigeSessao = /praxisAuth\??\.type\s*!==\s*['"]session['"]/
const acaoDaMatriz = /(?:allow\(\s*|authorize\([^,]+,\s*)['"]([\w.]+)['"]/

function acessoDaRota(trecho, geral, regraDoRouter, conteudo) {
  if (regraDoRouter === 'session' || exigeSessao.test(trecho) || trecho.includes('rejectSession(') || /\brequireSession\b/.test(trecho)) return 'Sessão obrigatória'
  // MCP: só token OAuth emitido para a IA que a pessoa autorizou (nunca sessão nem chave de agente)
  if (/\bbearerAuth\b/.test(trecho)) return 'Token OAuth da IA conectada'
  if (trecho.includes('CAPTURE_WEBHOOK_SECRET')) return 'Credencial do webhook'
  if (trecho.includes('bcrypt.compareSync(')) return 'Sem sessão prévia, exige senha'
  if (trecho.includes('legacyOnly(')) return 'Sessão do titular ou chave de agente'
  if (/praxisAuth\??\.type\s*!==\s*['"]api_key['"]/.test(trecho)) {
    const ator = trecho.match(/get\(['"]x-praxis-actor['"]\)\s*!==\s*['"]([^'"]+)['"]/i)?.[1]
    return ator ? 'Chave Bearer de agente (' + ator + ')' : 'Chave de agente'
  }

  const operacao = trecho.match(/\bcontent\.(\w+)\(/)?.[1]
  if (conteudo.has(operacao)) return conteudo.get(operacao).join('. ')
  const acao = trecho.match(acaoDaMatriz)?.[1] ?? regraDoRouter
  if (acao === 'deal.patch') {
    const atores = new Set(['deal.general', 'deal.money', 'deal.contract_ref', 'deal.confirm'].flatMap(chave => PERMISSIONS[chave].actors))
    return acessoDosAtores([...atores]) + ', conforme os campos'
  }
  // A IA conectada (MCP_ACTOR) cria evento só pela ferramenta do MCP, nunca por esta rota HTTP
  if (trecho.includes('business.createEvent(')) return acessoDosAtores(Object.keys(PERMISSIONS['event.create'].rules).filter(ator => ator !== MCP_ACTOR)) + ', conforme o tipo e a categoria'
  if (acao) return acessoDosAtores(PERMISSIONS[acao].actors)
  return geral
}

function rotasApi() {
  const conteudo = restricoesDeConteudo()
  const publicas = new Set()
  visitar(autenticacao, () => ({
    VariableDeclarator(no) {
      if (['PUBLIC_API_PATHS', 'PUBLIC_LEGACY_PATHS'].includes(no.id.name)) {
        for (const item of caminhos(no.init.arguments[0])) publicas.add(item)
      }
    },
  }))

  const montagens = new Map()
  const rotas = new Map()
  const arquivos = new Set([autenticacao, 'api/lib/calendarSync.js'])
  let protegida = false

  function montar(nome, prefixo, exigeAuth = protegida) {
    if (!montagens.has(nome)) montagens.set(nome, [])
    montagens.get(nome).push({ prefixo, protegida: exigeAuth, encontrada: false })
  }

  function registrar(metodo, caminho, acesso, arquivo) {
    const chave = metodo + ' ' + caminho
    if (!rotas.has(chave)) rotas.set(chave, { metodo, caminho, acesso, arquivos: new Set() })
    rotas.get(chave).arquivos.add(arquivo)
  }

  const acessoGeral = (caminho, exigeAuth) => exigeAuth && !publicas.has(caminho) ? 'Sessão ou chave de agente' : 'Sem sessão'
  visitar(servidor, contexto => ({
    ImportDeclaration(no) {
      if (no.source.value.startsWith('./routes/')) arquivos.add(path.posix.join('api', no.source.value))
    },
    CallExpression(no) {
      const { callee, arguments: args } = no
      if (callee.name?.startsWith('register') && args[0]?.name === 'app') montar(callee.name, '')
      const registro = registroExpress(no)
      if (registro.alvo !== 'app') return
      const { metodo } = registro
      if (metodo === 'use') {
        for (const arg of args) {
          const nome = arg.callee?.name
          if (nome === 'createApiAuthMiddleware') protegida = true
          if (nome?.endsWith('Router')) {
            for (const prefixo of caminhos(args[0])) montar(nome, prefixo)
          }
        }
      } else if (metodos.has(metodo)) {
        const trecho = args.map(arg => contexto.sourceCode.getText(arg)).join(' ')
        for (const caminho of caminhos(registro.caminho)) {
          registrar(metodo, caminho, acessoDaRota(trecho, acessoGeral(caminho, protegida), null, conteudo), servidor)
        }
      }
    },
  }))

  for (const arquivo of arquivos) {
    const regraDoRouter = new Map()
    const importados = new Map()
    visitar(arquivo, contexto => ({
      ImportDeclaration(no) {
        if (!no.source.value.startsWith('.')) return
        const origem = path.posix.join(path.posix.dirname(arquivo), no.source.value)
        for (const item of no.specifiers) {
          if (item.imported) importados.set(item.local.name, { origem, nome: item.imported.name })
        }
      },
      CallExpression(no) {
        const { callee, arguments: args } = no
        const nome = ancestral(no, 'FunctionDeclaration')?.id.name
        if (!montagens.has(nome)) return
        // Um instalador importado recebe o mesmo Router e herda seu prefixo no Express.
        const instalador = args[0]?.name === 'router' && importados.get(callee.name)
        if (instalador) {
          arquivos.add(instalador.origem)
          for (const montagem of montagens.get(nome)) montar(instalador.nome, montagem.prefixo, montagem.protegida)
        }
        const registro = registroExpress(no)
        if (!['router', 'app'].includes(registro.alvo)) return
        const { metodo } = registro
        const trecho = args.map(arg => contexto.sourceCode.getText(arg)).join(' ')
        if (metodo === 'use') {
          if (exigeSessao.test(trecho)) regraDoRouter.set(nome, 'session')
          const acao = trecho.match(acaoDaMatriz)?.[1]
          if (acao) regraDoRouter.set(nome, acao)
        }
        if (!metodos.has(metodo)) return
        for (const montagem of montagens.get(nome)) {
          montagem.encontrada = true
          for (const sufixo of caminhos(registro.caminho)) {
            const caminho = (montagem.prefixo + sufixo).replace(/\/$/, '') || '/'
            const acesso = acessoDaRota(trecho, acessoGeral(caminho, montagem.protegida), regraDoRouter.get(nome), conteudo)
            registrar(metodo, caminho, acesso, arquivo)
          }
        }
      },
    }))
  }
  for (const [nome, registros] of montagens) {
    if (registros.some(item => !item.encontrada)) throw new Error(`Nenhuma rota lida de ${nome} em ${servidor}.`)
  }
  const linhas = [...rotas.values()].sort((a, b) => a.caminho.localeCompare(b.caminho, 'pt-BR') || a.metodo.localeCompare(b.metodo))
  return tabela(['Método', 'Caminho', 'Acesso com login web ativo', 'Arquivo'], linhas.map(rota => [
    rota.metodo.toUpperCase(), codigo(rota.caminho), rota.acesso,
    [...rota.arquivos].map(arquivo => `[${arquivo}](../${arquivo})`).join(', '),
  ]))
}

const atributo = (elemento, nome) => elemento.attributes.find(item => item.name?.name === nome)?.value

function destino(elemento) {
  if (elemento.name.name === 'Navigate') return 'Redireciona para ' + codigo(atributo(elemento, 'to').value)
  return codigo(elemento.name.name)
}

function telas() {
  const linhas = []
  const condicoes = new Map()
  visitar('src/App.jsx', contexto => ({
    VariableDeclarator(no) {
      if (no.init?.operator === '===' && contexto.sourceCode.getText(no.init.left) === 'location.pathname') {
        condicoes.set(no.id.name, no.init.right.value)
      }
    },
    IfStatement(no) {
      const pagina = no.consequent.body?.find?.(item => item.type === 'ReturnStatement')?.argument
      if (!['PublicPage', 'Navigate'].includes(pagina?.openingElement?.name.name)) return
      for (const [condicao, caminho] of condicoes) {
        if (!contexto.sourceCode.getTokens(no.test).some(item => item.value === condicao)) continue
        const publica = pagina.openingElement.name.name === 'PublicPage'
        const elemento = publica ? pagina.children.find(item => item.type === 'JSXElement').openingElement : pagina.openingElement
        linhas.push([codigo(caminho), destino(elemento), publica ? 'Entrada pública' : 'Após entrar'])
      }
    },
    JSXOpeningElement(no) {
      if (no.name.name !== 'Route') return
      const caminho = atributo(no, 'path')
      if (caminho) linhas.push([codigo(caminho.value), destino(atributo(no, 'element').expression.openingElement), 'Aplicativo'])
    },
  }))
  return tabela(['Caminho', 'Tela ou destino', 'Quando aparece'], linhas)
}

function menu() {
  const grupos = { primaryNavItems: 'Menu principal', secondaryNavItems: 'Ferramentas', mobileNavItems: 'Barra do celular' }
  const textos = new Map()
  const linhas = []
  visitar('src/lib/praxisNav.js', () => ({
    VariableDeclarator(no) {
      if (typeof no.init?.value === 'string') textos.set(no.id.name, no.init.value)
      if (!no.id.name?.endsWith('NavItems')) return
      for (const item of no.init.elements) {
        const externo = propriedade(item, 'external')
        let detalhe = externo ? codigo(externo.value ?? textos.get(externo.name)) : ''
        if (propriedade(item, 'requiresUnlockedAchievements')?.value) detalhe = 'Com conquista desbloqueada'
        linhas.push([grupos[no.id.name] ?? no.id.name, propriedade(item, 'label').value, codigo(propriedade(item, 'path').value), detalhe])
      }
    },
  }))
  return tabela(['Grupo', 'Item', 'Caminho', 'Destino externo ou condição'], linhas)
}

function tabelasDoManifesto() {
  const { tables } = JSON.parse(ler('docs/migration/schema-manifest.json'))
  const fichas = JSON.parse(ler('docs/modelo-tabelas.json'))
  const nomes = new Set(tables.map(item => item.table))
  for (const nome of Object.keys(fichas)) {
    if (!nomes.has(nome)) throw new Error(nome + ' tem ficha, mas saiu do manifesto.')
  }
  const dominios = new Set([...BUILT_IN, ...EXTRA_DOMAINS.map(dominio => dominio.name)])
  const usados = new Set()
  const grupos = { routine: 'Rotina', personal: 'Pessoal', finance: 'Finanças', business: 'Negócios',
    infra: 'Infraestrutura', crm: 'CRM', content: 'Conteúdo', push: 'Push', capture: 'Captura', identity: 'Identidade', legacy: 'Histórico' }
  const acessoDireto = { identity: 'Controle SQLite', capture: 'SQLite direto', legacy: 'Acervo' }
  const porGrupo = Object.groupBy(tables, item => item.group)
  const partes = []
  for (const grupo of Object.keys(porGrupo)) {
    if (!grupos[grupo]) throw new Error('Informe o nome do grupo do manifesto: ' + grupo)
  }
  for (const [grupo, titulo] of Object.entries(grupos)) {
    if (!porGrupo[grupo]) continue
    const resumos = [], esquemas = []
    for (const item of porGrupo[grupo]) {
      const nome = item.table
      const ficha = fichas[nome]
      if (!ficha?.finalidade || !ficha.gravacao || !ficha.fonte || !ficha.principais?.length) {
        throw new Error(nome + ': informe finalidade, responsável, fonte e campos principais em docs/modelo-tabelas.json.')
      }
      if (!existsSync(path.join(raiz, ficha.fonte))) throw new Error(nome + ': fonte inexistente: ' + ficha.fonte)
      const colunas = new Set(item.columns.map(coluna => coluna.name))
      for (const campo of ficha.principais) {
        if (!colunas.has(campo)) throw new Error(nome + ': campo principal ausente no manifesto: ' + campo)
      }
      let repositorio = acessoDireto[grupo] ?? 'SQLite direto'
      if (!acessoDireto[grupo] && ficha.repositorio !== null) {
        const dominio = ficha.repositorio ?? nome.replace(/_([a-z])/g, (_, letra) => letra.toUpperCase())
        if (!dominios.has(dominio)) throw new Error(nome + ': domínio ausente no registro de storage: ' + dominio)
        usados.add(dominio)
        repositorio = codigo(dominio)
      }
      resumos.push([codigo(nome), ficha.finalidade, '[' + ficha.gravacao + '](../' + ficha.fonte + ')',
        ficha.principais.map(codigo).join(', '), repositorio])
      esquemas.push([codigo(nome), item.columns.map(coluna => codigo(coluna.name + ' ' + coluna.sqlType)).join(', ')])
    }
    partes.push('### ' + titulo, tabela(['Tabela', 'Para que serve', 'Quem grava', 'Campos principais', 'Acesso no código'], resumos),
      '<details>\n<summary>Todas as colunas e tipos SQLite deste grupo</summary>', tabela(['Tabela', 'Colunas e tipos'], esquemas), '</details>')
  }
  const consultas = [...dominios].filter(nome => !usados.has(nome)).sort()
  const totalColunas = tables.reduce((total, item) => total + item.columns.length, 0)
  const resumo = `O manifesto contém ${tables.length} tabelas e ${totalColunas} colunas. O registro de storage também oferece consultas sobre várias tabelas: ${consultas.map(codigo).join(', ')}.`
  return [resumo, ...partes].join('\n\n')
}

// Valida todos os marcadores antes de escrever. O restante de cada arquivo fica como estava.
function sincronizar(documentos) {
  const argumentos = process.argv.slice(2)
  const conferir = argumentos.length === 1 && argumentos[0] === '--check'
  const imprimir = argumentos.length === 1 && argumentos[0] === '--rotas'
  if (argumentos.length && !conferir && !imprimir) throw new Error('Uso: node scripts/docs-gen.mjs [--check | --rotas]')
  const mudancas = new Map()
  for (const [arquivo, blocos] of Object.entries(documentos)) {
    const antes = ler(arquivo)
    let depois = antes
    for (const [nome, conteudo] of Object.entries(blocos)) {
      const inicio = `<!-- docs-gen:inicio ${nome} -->`
      const fim = `<!-- docs-gen:fim ${nome} -->`
      const de = depois.indexOf(inicio)
      const ate = depois.indexOf(fim)
      if (de < 0 || ate < de || de !== depois.lastIndexOf(inicio) || ate !== depois.lastIndexOf(fim)) {
        throw new Error(`Confira os marcadores do bloco ${nome} em ${arquivo}.`)
      }
      depois = depois.slice(0, de + inicio.length) + '\n\n' + conteudo + '\n\n' + depois.slice(ate)
    }
    if (imprimir) process.stdout.write(depois)
    else if (antes !== depois) mudancas.set(arquivo, depois)
  }
  for (const [arquivo, conteudo] of mudancas) {
    if (conferir) {
      console.error(`${arquivo} desatualizado. Rode node scripts/docs-gen.mjs.`)
      process.exitCode = 1
    } else {
      writeFileSync(path.join(raiz, arquivo), conteudo)
      console.log(`Atualizado: ${arquivo}`)
    }
  }
}

const documentos = { 'docs/ROTAS.md': { telas: telas(), menu: menu(), api: rotasApi() } }
if (!process.argv.includes('--rotas')) documentos['docs/MODELO-DE-DADOS.md'] = { tabelas: tabelasDoManifesto() }
sincronizar(documentos)
