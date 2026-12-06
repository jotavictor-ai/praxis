#!/usr/bin/env node
import fs from 'node:fs/promises';

function options(args) {
  const out = {apply:false};
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--apply') out.apply = true;
    else if (['--base','--file'].includes(args[i]) && args[i+1] && !args[i+1].startsWith('--')) out[args[i].slice(2)] = args[++i];
    else throw Error('Uso: crm-import.mjs --base <api> --file <arquivo.json> [--apply]');
  }
  if (!out.base || !out.file) throw Error('Informe --base e --file.');
  const url = new URL(out.base);
  if (!['http:','https:'].includes(url.protocol) || url.username || url.password) throw Error('Endereço da API inválido.');
  out.base = out.base.replace(/\/+$/,'').replace(/\/api$/,'') + '/api/crm';
  return out;
}

async function main() {
  const args = options(process.argv.slice(2)), key = process.env.FORJA_API_KEY;
  if (!key) throw Error('A chave de acesso precisa estar no ambiente.');
  const raw = await fs.readFile(args.file);
  let data;
  try { data = JSON.parse(raw); } catch { throw Error('O arquivo não contém um JSON válido.'); }
  const inputCounts = {};
  for (const section of ['empresas','contatos','demanda_mensal','faturado_mensal','metas_setor']) inputCounts[section] = data[section]?.length ?? 0;
  inputCounts.na_carteira = (data.empresas ?? []).filter(r => r.na_carteira).length;
  async function call(endpoint,options = {}) {
    const res = await fetch(args.base+endpoint,{...options,redirect:'error',headers:{
      authorization:'Bearer '+key,'x-praxis-actor':'ana','content-type':'application/json',
    }});
    if (!res.ok) throw Error('A API respondeu HTTP '+res.status+'.');
    return res.json();
  }
  console.log('Arquivo', JSON.stringify(inputCounts));
  const before = await call('/counts');
  console.log('Antes',JSON.stringify(before));
  const {counts:plan} = await call('/import?dry_run=true',{method:'POST',body:raw});
  console.log('Plano simulado',JSON.stringify(plan));
  if (args.apply) {
    const {counts} = await call('/import?dry_run=false',{method:'POST',body:raw});
    console.log('Aplicação',JSON.stringify(counts));
  }
  const after = await call('/counts');
  console.log('Depois',JSON.stringify(after));
  if (!Object.keys(before).every(table => after[table] === before[table]+(args.apply ? plan[table].created : 0))) {
    console.error('A conferência das contagens divergiu.');
    process.exitCode = 1;
  }
}
main().catch(error => {
  // Erros de parser e transporte podem incluir dados do arquivo. Só os erros de uso/HTTP são públicos.
  console.error(error.message.startsWith('A API respondeu HTTP') ? error.message : 'Não foi possível executar a carga. Confira o arquivo, a API e a chave local.');
  process.exitCode = 2;
});
