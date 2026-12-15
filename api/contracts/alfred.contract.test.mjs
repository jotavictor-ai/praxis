import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { startSandboxApi } from '../test-support/sandboxApi.mjs';
const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const contractPath = path.join(ROOT, 'api/contracts/alfred.json');
const collector = path.join(ROOT, 'scripts/migration/freeze-alfred.py');
const contract = () => JSON.parse(fs.readFileSync(contractPath, 'utf8'));
// -B: o coletor carrega o adaptador (o vivo, por padrão) e não pode deixar __pycache__ na pasta dele.
const check = (file) => spawnSync('python3', ['-B', collector, '--check', file], { encoding:'utf8', timeout:30000 });

// --- Base (as 71 operações capturadas do adaptador) e as operações de Negócios (fase 5B) ---

/** Commit da base da fase 5B: o catálogo antes das operações de Negócios. */
const BASE_COMMIT = '15f2132';
/** SHA-256 do texto das 71 operações e dos 71 mapeamentos da base, na ordem do arquivo (JSON com 2 espaços). */
const BASE_SHA256 = '9281f31a48cf0a4532b2af5cb0cce0e85bb4bffcc55306de3efca4cfabfebefe';
const BUSINESS_OPS = Object.freeze([
  'business.overview', 'business.deals.list', 'business.deals.get', 'business.clients.list', 'business.activity',
  'business.deals.create', 'business.deals.update', 'business.deals.change_stage', 'business.events.create', 'business.clients.create',
  'business.clients.update',
]);
const BUSINESS_TRANSPORT = 'HTTP with fixed header X-Praxis-Actor: alfred';
const isBusiness = (name) => name.startsWith('business.');

/** O catálogo sem as operações de Negócios: é o que o adaptador local (fora do repo) ainda descreve. */
function baseline(c) {
  const keep = (obj) => Object.fromEntries(Object.entries(obj).filter(([name]) => !isBusiness(name)));
  return { ...c, catalog: { ...c.catalog, operations: keep(c.catalog.operations) }, mappings: keep(c.mappings) };
}
/** Texto das operações e mapeamentos da base, na ordem em que estão no arquivo. */
function baselineText(c) {
  const b = baseline(c);
  return JSON.stringify({ operations: b.catalog.operations, mappings: b.mappings }, null, 2);
}
const sha256 = (text) => crypto.createHash('sha256').update(text, 'utf8').digest('hex');

/**
 * Modo da conferência com o adaptador apontado (PRAXIS_ALFRED_ADAPTER; padrão, o vivo):
 * - completo: ele já descreve Negócios, então o catálogo inteiro precisa bater com ele;
 * - base: ele ainda não descreve (o vivo até a publicação), então só as 71 da base.
 */
const described = spawnSync('python3', ['-B', collector, '--operations'], { encoding:'utf8', timeout:30000 });
const POINTED = described.status === 0 ? JSON.parse(described.stdout) : null;
const FULL = Boolean(POINTED?.some(isBusiness));
const MODE = POINTED === null ? 'indisponível' : FULL ? `completo (${POINTED.length} operações)` : `base (${POINTED.length} operações, sem Negócios)`;
console.log(`# alfred.contract: modo ${MODE}; adaptador ${process.env.PRAXIS_ALFRED_ADAPTER || 'vivo'}`);

function withTempFile(content, fn) {
  const dir=fs.mkdtempSync(path.join(process.env.TMPDIR||'/root/.hermes/cache/scratch','alfred-contract-'));
  try {
    const p=path.join(dir,'contract.json');fs.writeFileSync(p,JSON.stringify(content));
    return fn(p);
  } finally {fs.rmSync(dir,{recursive:true,force:true});}
}

test('baseline contains 71 operations, each with an explicit transport owner', () => {
  const c=contract();
  assert.equal(Object.keys(baseline(c).catalog.operations).length,71);
  assert.equal(Object.keys(c.catalog.operations).length,71+BUSINESS_OPS.length);
  assert.deepEqual(Object.keys(c.catalog.operations).sort(),Object.keys(c.mappings).sort());
  for(const d of Object.values(c.catalog.operations)) {
    assert.equal(d.payload_schema.additionalProperties,false);
    assert.ok(['GET','POST','PATCH','PUT','DELETE'].includes(d.method));
  }
});
test('trava: as 71 operações da base ficaram byte a byte iguais, na mesma ordem e antes das novas', () => {
  const c=contract();
  const names=Object.keys(c.catalog.operations);
  // As novas entram só no fim: nada da base mudou de lugar.
  assert.deepEqual(names.slice(71),BUSINESS_OPS);
  assert.deepEqual(Object.keys(c.mappings).slice(71),BUSINESS_OPS);
  assert.equal(names.slice(0,71).some(isBusiness),false);
  assert.equal(sha256(baselineText(c)),BASE_SHA256);
  // O resto do arquivo (escopo, adaptador, regras do catálogo, semânticas) também não mudou.
  const rest=(x)=>({ ...x, catalog:{ ...x.catalog, operations:null }, mappings:null });
  assert.equal(sha256(JSON.stringify(rest(c))),sha256(JSON.stringify(rest(baseline(c)))));
});
test('trava: com o commit da base no git, a base do arquivo é idêntica à do commit', (t) => {
  const r=spawnSync('git',['show',`${BASE_COMMIT}:api/contracts/alfred.json`],{ cwd:ROOT, encoding:'utf8', maxBuffer:1<<24 });
  if(r.status!==0) { t.skip(`commit ${BASE_COMMIT} fora deste clone: vale o SHA-256 do teste anterior`); return; }
  const base=JSON.parse(r.stdout);
  assert.equal(Object.keys(base.catalog.operations).some(isBusiness),false);
  assert.equal(baselineText(contract()),JSON.stringify({ operations:base.catalog.operations, mappings:base.mappings },null,2));
  assert.equal(sha256(baselineText(base)),BASE_SHA256);
  const { catalog, mappings, ...top }=contract();
  const { catalog:baseCatalog, mappings:baseMappings, ...baseTop }=base;
  assert.deepEqual(top,baseTop);
  assert.deepEqual({ ...catalog, operations:null },{ ...baseCatalog, operations:null });
  assert.ok(mappings&&baseMappings);
});
test('8 direct financial readers and direct payment writer cannot disappear silently',()=>{
  const entries=Object.entries(contract().mappings);
  assert.equal(entries.filter(([,d])=>d.kind==='direct_sqlite_read').length,8);
  assert.deepEqual(entries.filter(([,d])=>d.kind==='direct_sqlite_write').map(([op])=>op),['finance.bill.confirm_payment']);
  assert.equal(contract().mappings['finance.bill.confirm_payment'].implementation,'finance_confirm_candidate.mjs');
});
test('payment preview and fixed confirmation keep distinct, restrictive schemas',()=>{
  const c=contract().catalog;
  assert.equal(c.dry_run_default,true);
  assert.equal(c.request_id_required_for_writes,true);
  const payment=c.operations['finance.bill.confirm_payment'].payload_schema;
  for(const k of ['preview_hash','confirmed_by_user','paid_at']) assert.ok(payment.properties[k]);
  for(const k of ['debt_id','amount','paid_on']) assert.ok(payment.required.includes(k));
  const fixed=c.operations['finance.fixed.confirm_period'].payload_schema;
  assert.equal(Object.hasOwn(fixed.properties,'amount'),false);
  assert.equal(Object.hasOwn(fixed.properties,'paid_on'),false);
});
test('CAS fields protecting projects and daily guidance remain in the contract',()=>{
  const ops=contract().catalog.operations;
  assert.ok(ops['projects.update'].payload_schema.properties.expected_revision);
  assert.ok(ops['guidance.set'].payload_schema.properties.expected_generated_at);
});
test(`live local adapter and primary route map still match the captured contract (modo ${MODE})`,(t)=>{
  assert.ok(POINTED,`o coletor não leu o adaptador: ${described.stderr}`);
  t.diagnostic(`modo ${MODE}`);
  if(FULL) {
    // O adaptador apontado já descreve Negócios: o catálogo inteiro é a captura dele.
    assert.deepEqual(POINTED.filter(isBusiness),[...BUSINESS_OPS]);
    const r=check(contractPath);
    assert.equal(r.status,0,r.stderr);
    assert.match(r.stdout,new RegExp(`contract_match: operations=${71+BUSINESS_OPS.length}$`,'m'));
    return;
  }
  // O adaptador ainda não descreve Negócios: confere a base, que é o que ele captura.
  assert.equal(POINTED.length,71);
  const r=withTempFile(baseline(contract()),check);
  assert.equal(r.status,0,r.stderr);
  assert.match(r.stdout,/contract_match: operations=71/);
});
test('counterproof: contract checker rejects removing a payment safety field',()=>{
  const c=FULL?contract():baseline(contract()); delete c.catalog.operations['finance.bill.confirm_payment'].payload_schema.properties.preview_hash;
  const r=withTempFile(c,check);
  assert.equal(r.status,1);assert.match(r.stderr,/contract_drift/);
});
test('contraprova no modo completo: catálogo sem o campo clear de Negócios é drift',(t)=>{
  if(!FULL) { t.skip(`modo ${MODE}: o adaptador apontado não descreve Negócios`); return; }
  const c=contract(); delete c.catalog.operations['business.deals.update'].payload_schema.properties.clear;
  const r=withTempFile(c,check);
  assert.equal(r.status,1);assert.match(r.stderr,/contract_drift/);
});

// --- Operações de Negócios: forma, rota e o que a rota aceita hoje ---

/** Rotas declaradas em api/routes/business.js, montadas em /api/business (formato do coletor). */
function businessRoutes() {
  const text=fs.readFileSync(path.join(ROOT,'api/routes/business.js'),'utf8');
  const server=fs.readFileSync(path.join(ROOT,'api/server.js'),'utf8');
  // O portão de plano (12.2) fica no mesmo app.use, antes do roteador; a montagem continua em /api/business.
  assert.match(server,/app\.use\('\/api\/business', (?:requireEntitlement\('business'\), )?createBusinessRouter\(/);
  const normalize=(route)=>route.replace(/\{[^}]+\}|:[\w]+/g,'{}').replace(/\/$/,'');
  return { normalize, routes:[...text.matchAll(/router\.(get|post|put|patch|delete)\(\s*['"]([^'"]+)/g)].map(([,m,r])=>`${m.toUpperCase()} ${normalize('/api/business'+r)}`) };
}

test('negócios: leituras sem autor, escritas com X-Praxis-Actor alfred, cada uma numa rota declarada', () => {
  const c=contract();
  const { normalize, routes }=businessRoutes();
  for(const name of BUSINESS_OPS) {
    const op=c.catalog.operations[name];
    const map=c.mappings[name];
    assert.deepEqual(Object.keys(op),op.write?['method','path','write','description','payload_schema','transport']:['method','path','write','description','payload_schema'],name);
    assert.deepEqual(map,{ kind:'http', method:op.method, path:op.path, files:['api/routes/business.js'] },name);
    assert.ok(routes.includes(`${op.method} ${normalize(op.path)}`),`${name}: rota ${op.method} ${op.path} não declarada`);
    assert.equal(op.write,op.method!=='GET',name);
    const schema=op.payload_schema;
    assert.deepEqual(Object.keys(schema),['type','properties','required','additionalProperties'],name);
    for(const key of schema.required) assert.ok(Object.hasOwn(schema.properties,key),`${name}: ${key}`);
    for(const param of op.path.match(/\{(\w+)\}/g)||[]) assert.ok(schema.required.includes(param.slice(1,-1)),`${name}: ${param}`);
    // Só o João confirma valores: nenhuma operação do Alfred manda money_confirmed.
    assert.equal(Object.hasOwn(schema.properties,'money_confirmed'),false,name);
    assert.ok(!/[–—]/.test(op.description),name);
    if(op.write) {
      assert.equal(op.transport,BUSINESS_TRANSPORT,name);
      assert.match(op.description,/X-Praxis-Actor: alfred/,name);
    }
  }
  // Alteração de registro existente confere a revisão lida (409 REVISION_CHANGED na divergência).
  for(const name of ['business.deals.update','business.deals.change_stage','business.clients.update']) {
    assert.ok(c.catalog.operations[name].payload_schema.required.includes('expected_revision'),name);
    assert.match(c.catalog.operations[name].description,/REVISION_CHANGED/,name);
  }
  // clear (limpar campo): só campos opcionais do próprio esquema, nunca obrigatórios nem a confirmação de valores.
  for(const [name,size] of [['business.deals.update',19],['business.clients.update',5]]) {
    const schema=c.catalog.operations[name].payload_schema;
    const items=schema.properties.clear.items.enum;
    assert.equal(items.length,size,name);
    assert.equal(schema.properties.clear.maxItems,size,name);
    for(const field of items) {
      assert.ok(Object.hasOwn(schema.properties,field),`${name}: ${field}`);
      assert.ok(!schema.required.includes(field)&&!['id','expected_revision','money_confirmed','stage','slug','lost_reason'].includes(field),`${name}: ${field}`);
    }
  }
  for(const name of BUSINESS_OPS.filter((n)=>!['business.deals.update','business.clients.update'].includes(n))) {
    assert.equal(Object.hasOwn(c.catalog.operations[name].payload_schema.properties,'clear'),false,name);
  }
  for(const name of ['business.deals.create','business.events.create','business.clients.create']) {
    assert.equal(Object.hasOwn(c.catalog.operations[name].payload_schema.properties,'expected_revision'),false,name);
  }
});

/** Validador mínimo do subconjunto de JSON Schema usado no catálogo. */
function validate(schema, value, where='payload') {
  const errors=[];
  if(schema.anyOf) {
    if(!schema.anyOf.some((s)=>!validate(s,value,where).length)) errors.push(`${where}: anyOf`);
    return errors;
  }
  const types={ string:(v)=>typeof v==='string', integer:Number.isSafeInteger, number:(v)=>typeof v==='number'&&Number.isFinite(v), boolean:(v)=>typeof v==='boolean', object:(v)=>v&&typeof v==='object'&&!Array.isArray(v), array:Array.isArray, null:(v)=>v===null };
  if(!types[schema.type]?.(value)) return [`${where}: tipo ${schema.type}`];
  if(schema.enum&&!schema.enum.includes(value)) errors.push(`${where}: enum`);
  if(schema.type==='string') {
    if(schema.minLength!==undefined&&value.length<schema.minLength) errors.push(`${where}: minLength`);
    if(schema.maxLength!==undefined&&value.length>schema.maxLength) errors.push(`${where}: maxLength`);
    if(schema.pattern&&!new RegExp(schema.pattern).test(value)) errors.push(`${where}: pattern`);
    if(schema.format==='date'&&!/^\d{4}-\d{2}-\d{2}$/.test(value)) errors.push(`${where}: date`);
  }
  if(schema.minimum!==undefined&&value<schema.minimum) errors.push(`${where}: minimum`);
  if(schema.maximum!==undefined&&value>schema.maximum) errors.push(`${where}: maximum`);
  if(schema.type==='object') {
    for(const key of schema.required||[]) if(!Object.hasOwn(value,key)) errors.push(`${where}.${key}: obrigatório`);
    for(const [key,inner] of Object.entries(value)) {
      if(!schema.properties[key]) { if(schema.additionalProperties===false) errors.push(`${where}.${key}: fora do esquema`); continue; }
      errors.push(...validate(schema.properties[key],inner,`${where}.${key}`));
    }
  }
  return errors;
}

test('negócios: cada operação, com todos os campos do esquema, é aceita pela API de teste com o autor alfred', async () => {
  const c=contract().catalog.operations;
  const API_KEY=`chave-${crypto.randomBytes(8).toString('hex')}`;
  const api=await startSandboxApi({ apiKey:API_KEY, password:`p-${crypto.randomBytes(8).toString('hex')}`, prefix:'praxis-alfred-negocios-' });
  try {
    const send=async (method,url,body,{ actor='alfred' }={})=>{
      const res=await fetch(api.base+url,{ method, headers:{ authorization:`Bearer ${API_KEY}`, ...(actor?{ 'x-praxis-actor':actor }:{}), ...(body!==undefined?{ 'content-type':'application/json' }:{}) }, body:body!==undefined?JSON.stringify(body):undefined });
      const text=await res.text();
      return { status:res.status, json:text?JSON.parse(text):null };
    };
    /** Chamada montada como o conector monta: parâmetro de caminho do payload, GET em query, o resto no corpo. */
    const call=async (name,payload,options)=>{
      const op=c[name];
      assert.deepEqual(validate(op.payload_schema,payload),[],name);
      const rest={ ...payload };
      const url=op.path.replace(/\{(\w+)\}/g,(_m,key)=>{ const v=rest[key]; delete rest[key]; return encodeURIComponent(v); });
      // clear vira null no corpo, como o adaptador manda.
      for(const field of rest.clear||[]) rest[field]=null;
      delete rest.clear;
      if(op.method==='GET') return send('GET',url+(Object.keys(rest).length?`?${new URLSearchParams(Object.entries(rest).map(([k,v])=>[k,String(v)]))}`:''),undefined,options);
      return send(op.method,url,rest,options);
    };
    const exercised=new Map();
    const full=async (name,payload,expected)=>{
      const keys=Object.keys(c[name].payload_schema.properties);
      exercised.set(name,new Set([...(exercised.get(name)||[]),...Object.keys(payload)]));
      const r=await call(name,payload);
      assert.equal(r.status,expected,`${name}: ${JSON.stringify(r.json)}`);
      return { r, keys };
    };

    const frente=await send('POST','/api/projects',{ name:'Frente Contrato', slug:'frente-contrato' });
    assert.equal(frente.status,201,JSON.stringify(frente.json));

    await full('business.clients.create',{ slug:'padaria-contrato', name:'Padaria Contrato', kind:'empresa', status:'ativo', contact_name:'Rita', contact_channel:'WhatsApp', asaas_name:'Padaria Contrato LTDA', origin:'Indicação', notes:'Prefere falar à tarde' },201);
    const clients=(await full('business.clients.list',{ status:'ativo' },200)).r.json;
    assert.deepEqual(clients.map((x)=>x.slug),['padaria-contrato']);
    await full('business.clients.update',{ id:'padaria-contrato', name:'Padaria Contrato 2', kind:'empresa', status:'ativo', contact_name:'Rita B', contact_channel:'Telefone', asaas_name:'Padaria 2 LTDA', origin:'Site', notes:'Mudou', expected_revision:0 },200);
    const clearClient=c['business.clients.update'].payload_schema.properties.clear.items.enum;
    const cleared=(await full('business.clients.update',{ id:'padaria-contrato', clear:clearClient, expected_revision:1 },200)).r.json;
    for(const field of clearClient) assert.equal(cleared[field],null,field);

    const dealFields={
      title:'Cardápio Contrato', type:'projeto', category:'site', client_id:'padaria-contrato', frente_slug:'frente-contrato',
      scope_summary:'Cardápio com pedido no WhatsApp', next_step:'Mandar proposta', next_step_due:'2026-12-10',
      est_value_cents:150000, setup_total_cents:90000, monthly_cents:15000, contract_start:'2026-12-01', contract_months:12,
      terms_note:'Metade na entrada', contract_ref:'contratos/padaria.pdf', hours_setup:12.5, hours_support_month:2,
      stack:'React', prod_url:'https://padaria.exemplo', repo_path:'clientes/padaria', doc_url:'https://docs.exemplo/padaria', sort_order:3,
    };
    const created=(await full('business.deals.create',{ slug:'cardapio-contrato', stage:'perdido', lost_reason:'Fechou com outro', ...dealFields },201)).r.json;
    assert.equal(created.money_source,'alfred');
    assert.equal(created.money_confirmed,0);
    await full('business.deals.list',{ stage:'perdido', client_id:'padaria-contrato', type:'projeto' },200);
    const read=async ()=>(await full('business.deals.get',{ id:'cardapio-contrato' },200)).r.json.deal;
    let deal=await read();
    await full('business.deals.update',{ id:'cardapio-contrato', ...dealFields, title:'Cardápio Contrato 2', monthly_cents:18000, expected_revision:deal.revision },200);
    deal=await read();
    // Todo campo de clear é aceito vazio pela rota (client_id só some quando vira produto próprio).
    const clearDeal=c['business.deals.update'].payload_schema.properties.clear.items.enum;
    const emptied=(await full('business.deals.update',{ id:'cardapio-contrato', type:'produto_proprio', clear:clearDeal, expected_revision:deal.revision },200)).r.json;
    for(const field of clearDeal) assert.equal(emptied[field],null,field);
    deal=await read();
    await full('business.deals.change_stage',{ id:'cardapio-contrato', stage:'negociacao', note:'Voltou a conversar', expected_revision:deal.revision },200);
    deal=await read();
    await full('business.deals.change_stage',{ id:'cardapio-contrato', stage:'perdido', note:'Desistiu de vez', lost_reason:'Sem verba', expected_revision:deal.revision },200);
    await full('business.events.create',{ entity_type:'deal', entity_id:'cardapio-contrato', kind:'decisao', summary:'Retomar em março', date:'2026-12-01' },201);
    await full('business.overview',{},200);
    const feed=(await full('business.activity',{ actor:'alfred', entity_type:'deal', kind:'estagio', limit:5, before:'2999-01-01T00:00:00.000Z' },200)).r.json;
    assert.equal(feed.length,2);
    assert.ok(feed.every((item)=>item.actor==='alfred'&&item.kind==='estagio'&&item.entity?.slug==='cardapio-contrato'));

    for(const name of BUSINESS_OPS) assert.deepEqual([...exercised.get(name)].sort(),Object.keys(c[name].payload_schema.properties).sort(),`${name}: campo do esquema sem prova`);

    // Contraprovas: a API de teste recusa o que o catálogo não permite, então o aceite acima vale.
    const noActor=await call('business.events.create',{ entity_type:'deal', entity_id:'cardapio-contrato', kind:'nota', summary:'Sem autor' },{ actor:null });
    assert.equal(noActor.status,400); assert.equal(noActor.json.error,'ACTOR_REQUIRED');
    const extra=await send('POST','/api/business/clients',{ name:'Outro', kind:'pessoa', apelido:'x' });
    assert.equal(extra.status,400); assert.equal(extra.json.error,'unknown_field');
    const confirm=await send('PATCH','/api/business/deals/cardapio-contrato',{ money_confirmed:1, expected_revision:(await read()).revision });
    assert.equal(confirm.status,403); assert.equal(confirm.json.error,'money_confirm_forbidden');
    const stale=await send('PATCH','/api/business/deals/cardapio-contrato',{ next_step:'x', expected_revision:0 });
    assert.equal(stale.status,409); assert.equal(stale.json.error,'REVISION_CHANGED');
  } finally {
    api.stop();
  }
});
