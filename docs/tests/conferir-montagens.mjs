import { mkdtempSync, readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { copySandboxApi } from '../../api/test-support/sandboxApi.mjs'

// O teste pai passa um diretório temporário e o remove quando este processo termina.
const [documento, temporario] = process.argv.slice(2)
const copia = mkdtempSync(path.join(temporario, 'montagens-'))
const api = copySandboxApi(copia)
const express = createRequire(path.join(api, 'package.json'))('express')
const prefixos = new WeakMap()

// Express 4 guarda o prefixo compilado na camada. Capture o texto no registro público de use().
const usar = express.Router.use
express.Router.use = function (...args) {
  const inicio = this.stack.length
  const resultado = usar.apply(this, args)
  const caminhos = [args[0]].flat(Infinity)
  for (const camada of this.stack.slice(inicio)) {
    if (camada.handle.stack) prefixos.set(camada, typeof caminhos[0] === 'function' ? ['/'] : caminhos)
  }
  return resultado
}

let aplicacao
// O servidor sintético permite importar a API inteira sem abrir porta ou ligar os relógios.
express.application.listen = function () {
  aplicacao = this
  return createServer()
}
await import(pathToFileURL(path.join(api, 'server.js')).href)

const montadas = new Set()
function visitar(pilha, prefixo) {
  for (const camada of pilha) {
    if (camada.handle.stack) {
      for (const caminho of prefixos.get(camada)) visitar(camada.handle.stack, path.posix.join(prefixo, caminho))
    }
    if (!camada.route) continue
    for (const sufixo of [camada.route.path].flat(Infinity)) {
      const caminho = path.posix.join(prefixo, sufixo).replace(/\/$/, '') || '/'
      for (const metodo of Object.keys(camada.route.methods)) montadas.add(metodo.toUpperCase() + ' ' + caminho)
    }
  }
}
visitar(aplicacao._router.stack, '/')

const bloco = readFileSync(documento, 'utf8').split('<!-- docs-gen:inicio api -->')[1].split('<!-- docs-gen:fim api -->')[0]
const documentadas = new Set([...bloco.matchAll(/^\| ([A-Z]+) \| `([^`]+)` \|/gm)].map(([, metodo, caminho]) => metodo + ' ' + caminho))
const faltantes = montadas.difference(documentadas)
const excedentes = documentadas.difference(montadas)
for (const rota of faltantes) console.error('Falta em ROTAS.md: ' + rota)
for (const rota of excedentes) console.error('A API não montou: ' + rota)
if (faltantes.size || excedentes.size) process.exitCode = 1
