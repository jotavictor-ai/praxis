import { writeFileSync,renameSync } from 'node:fs';
import { test,expect } from './crm-local.js';
import { latestRelease } from '../src/data/changelog.js';

test.skip(process.env.PRAXIS_E2E_LOCAL_STACK !== '1','Requer a pilha local descartável.');
const syntheticPhone = i => ['55','11','9',String(i).padStart(8,'0')].join('');
const actor = name => ({authorization:'Bearer '+process.env.PRAXIS_E2E_API_KEY,'x-praxis-actor':name});
function clock(ms) {
  const file = process.env.PRAXIS_TEST_CLOCK_FILE;
  writeFileSync(file+'.novo',new Date(ms).toISOString());
  renameSync(file+'.novo',file);
}
async function importRange(http,start,count) {
  const ids = Array.from({length:count},(_,i) => start+i);
  const res = await http.post('/api/crm/import',{headers:actor('ana'),data:{dry_run:false,
    empresas:ids.map(i => ({id:'sintetica-'+i,trade_name:'Conta '+i,na_carteira:true})),
    contatos:ids.map(i => ({company_id:'sintetica-'+i,contact_id:'teste-'+i,nome:'Contato '+i,phone_number:syntheticPhone(i),principal:true})),
  }});
  expect(res.ok()).toBe(true);
}
test('Disparos: prévia, simulação, janela, teto compartilhado e resposta virando tarefa',async ({page,context}) => {
  test.setTimeout(120000);
  const errors = [];
  page.on('pageerror',() => errors.push('página'));
  const http = page.request;
  await context.addInitScript(id => {
    localStorage.setItem('praxis:last-seen-release',id);
    localStorage.setItem('praxis:pwa-install-dismissed','1');
  },latestRelease.id);
  expect((await http.post('/api/auth/login',{data:{password:process.env.PRAXIS_E2E_PASSWORD}})).ok()).toBe(true);
  await importRange(http,1,2);
  expect((await http.post('/api/crm/accounts',{data:{name:'Conta sem contato',in_portfolio:true}})).ok()).toBe(true);
  await page.goto('/crm?aba=disparos');
  const width = async () => expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  await expect(page.getByText('Nenhuma campanha por aqui')).toBeVisible(); await width();
  await page.getByRole('button',{name:'Nova campanha'}).click();
  await page.getByLabel('Nome da campanha').fill('Conferência da fila');
  await expect(page.getByText('2 contas',{exact:true})).toBeVisible(); await width();
  await page.getByRole('button',{name:'Não positivou no mês'}).click();
  await expect(page.getByText('O faturado do mês ainda não chegou.')).toBeVisible();
  await page.getByRole('button',{name:'Não positivou no mês'}).click();
  await page.getByLabel('Etiqueta (opcional)').fill('sem-correspondencia');
  await expect(page.getByText('0 contas',{exact:true})).toBeVisible();
  await page.getByLabel('Etiqueta (opcional)').fill('');
  await expect(page.getByText('2 contas',{exact:true})).toBeVisible();
  await page.getByRole('button',{name:'Escrever mensagem'}).click();
  const editor = page.getByLabel('Texto da mensagem');
  await editor.fill('{desconhecida}');
  await expect(page.getByText(/Variável desconhecida/)).toBeVisible();
  await editor.fill('Olá, ');
  await page.getByRole('button',{name:'Inserir {nome}'}).click();
  await editor.press('End'); await editor.pressSequentially(' da ');
  await page.getByRole('button',{name:'Inserir {loja}'}).click(); await width();
  await page.getByRole('button',{name:'Ver prévia'}).click();
  await expect(page.getByText('Olá, Contato da Conta 1',{exact:true})).toBeVisible(); await width();
  await page.locator('summary').filter({hasText:'Contas de fora'}).click();
  await expect(page.getByText('Sem contato',{exact:true})).toBeVisible(); await width();
  await page.getByRole('button',{name:'Colocar na fila (simulação)'}).click();
  const get = async path => (await http.get('/api/crm'+path)).json();
  const detail = async () => get('/campaigns/'+new URL(page.url()).searchParams.get('campanha'));
  await expect.poll(async () => (await detail()).counts?.simulado).toBe(1);
  await expect(page.getByText(/Fora da janela: volta segunda às 08:00/)).toBeVisible(); await width();
  await page.getByRole('heading',{name:'Itens da campanha'}).scrollIntoViewIfNeeded();
  const banner = page.getByText('Envio real travado:',{exact:true});
  expect(await banner.evaluate(el => {
    const box = el.getBoundingClientRect();
    return el.contains(document.elementFromPoint(box.left+3,box.top+box.height/2));
  })).toBe(true);
  clock('2026-12-06T18:00:00Z');
  expect((await detail()).window_open).toBe(false);
  clock('2026-12-07T11:00:00Z');
  await expect.poll(async () => (await detail()).status).toBe('concluida');
  const first = await detail();
  const item = first.items.find(i => i.sent_at.startsWith('2026-12-07'));
  const inbound = {external_id:'retorno-local',phone:item.phone,text:'Podemos conversar hoje?',received_at:item.sent_at};
  expect((await (await http.post('/api/crm/inbound',{headers:actor('whatsapp-control'),data:inbound})).json()).outcome).toBe('tarefa');
  const tasks = await (await http.get('/api/tasks?date=2026-12-07')).json();
  expect(tasks.filter(t => t.source === 'crm' && t.description.includes(item.account_id))).toHaveLength(1);
  await page.goto('/crm?aba=disparos&conta='+item.account_id);
  const sheet = page.getByRole('dialog');
  await expect(sheet.getByText('Disparo simulado',{exact:true})).toBeVisible();
  await expect(sheet.getByText(inbound.text,{exact:true})).toBeVisible(); await width();
  await sheet.getByRole('button',{name:'Fechar',exact:true}).click();

  // A primeira campanha consumiu uma vaga na segunda. A segunda percorre as demais pelo relógio do servidor.
  await importRange(http,3,198);
  const post = async (path,data) => {
    const res = await http.post('/api/crm'+path,{data}); expect(res.ok()).toBe(true); return res.json();
  };
  const c = await post('/campaigns',{name:'Limite do dia',audience:['carteira'],template:'Conferência local.'});
  const preview = await post('/campaigns/preview',{id:c.id,revision:c.revision});
  expect(preview.count).toBe(200);
  await post('/campaigns/'+c.id+'/enqueue',{revision:c.revision,preview_token:preview.preview_token});
  let time = Date.parse('2026-12-07T11:00:00Z');
  const advance = setInterval(() => clock(time += 2000),35);
  try {
    await expect.poll(async () => (await get('/campaigns/'+c.id)).sent_today,{timeout:60000}).toBe(200);
  } finally { clearInterval(advance); }
  await page.goto('/crm?aba=disparos&campanha='+c.id);
  await expect(page.getByText(/Teto de 200 atingido/)).toBeVisible(); await width();
  const capped = await detail();
  expect(capped.counts.pendente).toBe(1); expect(capped.counts.simulado).toBe(199);
  clock('2026-12-08T11:00:00Z');
  await expect.poll(async () => (await detail()).status).toBe('concluida');
  expect((await detail()).sent_today).toBe(1);
  expect(errors).toEqual([]);
});
