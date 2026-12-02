#!/usr/bin/env node
/**
 * Carga inicial do Mission Control (clientes e negócios) pela API, com as mesmas validações das rotas.
 *
 * Uso:
 *   FORJA_API_KEY=... /usr/bin/node api/scripts/business-import.mjs --base http://127.0.0.1:<porta>/api --file <arquivo.json> [--apply]
 *
 * - Sem `--apply` só simula: lê o que já existe e imprime o que criaria. Nada é gravado.
 * - Idempotente por slug: o que já existe é pulado e nunca sobrescrito.
 * - Autor das gravações: `ana`. A chave sai do ambiente e nunca é impressa.
 * - Saída: contagem de criados, já existentes e recusados (com o motivo). Código 1 se houve recusa,
 *   2 para uso errado ou falha de leitura.
 *
 * Entrada: { "clients": [ { slug, name, kind, status, ... } ], "deals": [ { slug, client_slug|null, title, type, ... } ] }
 * `client_slug` vira `client_id` (a API aceita id ou slug do cliente).
 */
import fs from 'node:fs';

const ACTOR = 'ana';

function usage(message) {
  console.error(`erro: ${message}`);
  console.error('uso: FORJA_API_KEY=... node api/scripts/business-import.mjs --base http://127.0.0.1:<porta>/api --file <arquivo.json> [--apply]');
  process.exit(2);
}

function parseArgs(argv) {
  const args = { apply: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--apply') args.apply = true;
    else if (arg === '--base' || arg === '--file') {
      const value = argv[i + 1];
      if (!value || value.startsWith('--')) usage(`${arg} precisa de um valor`);
      args[arg.slice(2)] = value;
      i += 1;
    } else usage(`argumento desconhecido: ${arg}`);
  }
  if (!args.base) usage('--base é obrigatório (ex.: --base http://127.0.0.1:18556/api)');
  if (!args.file) usage('--file é obrigatório');
  let url;
  try { url = new URL(args.base); } catch { usage('--base precisa ser uma URL http(s)'); }
  if (!['http:', 'https:'].includes(url.protocol)) usage('--base precisa ser uma URL http(s)');
  args.base = args.base.replace(/\/+$/, '');
  return args;
}

function readInput(file) {
  let data;
  try { data = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (error) { usage(`não consegui ler ${file} como JSON (${error.message})`); }
  if (!data || typeof data !== 'object' || Array.isArray(data)) usage('a entrada precisa ser um objeto { clients, deals }');
  for (const key of ['clients', 'deals']) {
    if (data[key] === undefined) data[key] = [];
    if (!Array.isArray(data[key])) usage(`"${key}" precisa ser uma lista`);
  }
  for (const key of Object.keys(data)) if (!['clients', 'deals'].includes(key)) usage(`chave desconhecida na entrada: ${key}`);
  return data;
}

function client(base, key) {
  return async (method, path, body) => {
    const res = await fetch(`${base}${path}`, {
      method,
      headers: {
        authorization: `Bearer ${key}`,
        'x-praxis-actor': ACTOR,
        ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    let json = null;
    try { json = text ? JSON.parse(text) : null; } catch { /* corpo não é JSON */ }
    return { status: res.status, json };
  };
}

/** Item da entrada -> corpo da API. Sem slug não há como ser idempotente: recusado antes. */
function toBody(kind, item) {
  if (!item || typeof item !== 'object' || Array.isArray(item)) return { error: 'item precisa ser um objeto' };
  if (typeof item.slug !== 'string' || !item.slug) return { error: 'slug ausente (a carga é idempotente por slug)' };
  if (kind === 'cliente') return { body: { ...item } };
  const { client_slug: clientSlug, ...rest } = item;
  return { body: { ...rest, client_id: clientSlug ?? null } };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const key = process.env.FORJA_API_KEY;
  if (!key) usage('FORJA_API_KEY não está no ambiente');
  const input = readInput(args.file);
  const call = client(args.base, key);

  const existing = {};
  for (const [kind, path] of [['cliente', '/business/clients'], ['negócio', '/business/deals']]) {
    const res = await call('GET', path);
    if (res.status !== 200 || !Array.isArray(res.json)) usage(`não consegui ler ${path} (HTTP ${res.status}${res.json?.error ? ` ${res.json.error}` : ''})`);
    existing[kind] = new Set(res.json.map((row) => row.slug));
  }

  const counts = { created: 0, existing: 0, refused: 0 };
  const refused = [];
  console.log(args.apply ? 'Modo --apply: gravando pela API.' : 'Simulação: nada será gravado (use --apply para gravar).');
  for (const [kind, list, path] of [['cliente', input.clients, '/business/clients'], ['negócio', input.deals, '/business/deals']]) {
    for (const [index, item] of list.entries()) {
      const label = typeof item?.slug === 'string' && item.slug ? item.slug : `#${index + 1}`;
      const { body, error } = toBody(kind, item);
      if (error) {
        counts.refused += 1;
        refused.push(`${kind} ${label}: ${error}`);
        continue;
      }
      if (existing[kind].has(body.slug)) {
        counts.existing += 1;
        console.log(`já existe ${kind} ${body.slug}`);
        continue;
      }
      if (!args.apply) {
        counts.created += 1;
        existing[kind].add(body.slug);
        console.log(`criaria ${kind} ${body.slug}`);
        continue;
      }
      const res = await call('POST', path, body);
      if (res.status === 201) {
        counts.created += 1;
        existing[kind].add(body.slug);
        console.log(`criado ${kind} ${body.slug}`);
      } else if (res.status === 409 && res.json?.error === 'SLUG_TAKEN') {
        counts.existing += 1;
        console.log(`já existe ${kind} ${body.slug}`);
      } else {
        counts.refused += 1;
        refused.push(`${kind} ${body.slug}: HTTP ${res.status} ${res.json?.error ?? ''}${res.json?.message ? ` (${res.json.message})` : ''}`);
      }
    }
  }

  for (const line of refused) console.log(`recusado ${line}`);
  console.log(`Resumo: criados: ${counts.created}, já existentes: ${counts.existing}, recusados: ${counts.refused}${args.apply ? '' : ' (simulação: nada foi gravado)'}`);
  process.exit(counts.refused ? 1 : 0);
}

main().catch((error) => {
  console.error(`erro: ${error.message}`);
  process.exit(2);
});
