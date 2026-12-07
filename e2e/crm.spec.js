import { test, expect } from './crm-local.js';
import { latestRelease } from '../src/data/changelog.js';
import { localDay, monthWindow } from '../src/lib/apiShared/crmFreshness.js';

test.use({timezoneId:'America/Fortaleza'});
test.skip(process.env.PRAXIS_E2E_LOCAL_STACK !== '1','Requer a pilha local descartável.');
test('CRM: carteira, filtro, ficha, retorno, Radar e metas',async ({page,context}) => {
  const errors = [];
  page.on('pageerror',e => errors.push(e.message));
  await context.addInitScript(id => {
    localStorage.setItem('praxis:last-seen-release',id);
    localStorage.setItem('praxis:pwa-install-dismissed','1');
  },latestRelease.id);
  const login = await page.request.post('/api/auth/login',{data:{password:process.env.PRAXIS_E2E_PASSWORD}});
  expect(login.ok()).toBe(true);
  await page.goto('/crm');
  await expect(page.getByText('Importe a carteira ou crie o primeiro lead.')).toBeVisible();
  const today = localDay(new Date()), months = monthWindow(today);
  const importHeaders = {authorization:'Bearer '+process.env.PRAXIS_E2E_API_KEY,'x-praxis-actor':'ana'};
  const imported = await page.request.post('/api/crm/import',{headers:importHeaders,data:{
    dry_run:false,empresas:[{id:'ficticia-a',trade_name:'Conta de demonstração',city:'Cidade fictícia',na_carteira:true},
      {id:'ficticia-b',trade_name:'Outra conta de exemplo',na_carteira:true}],
    demanda_mensal:[{company_id:'ficticia-a',periodo:months.at(-4),valor_centavos:12000},
      {company_id:'ficticia-a',periodo:months.at(-3),valor_centavos:18000}],
    faturado_mensal:[{company_id:'ficticia-a',periodo:months.at(-2),faturado_centavos:9000},
      {company_id:'ficticia-b',periodo:months.at(-2),faturado_centavos:-500},
      {company_id:'ficticia-b',periodo:months.at(-1),faturado_centavos:1000}],
  }});
  expect(imported.ok()).toBe(true);
  await page.reload();
  const row = page.getByTestId('crm-conta');
  await expect(row).toHaveCount(2);
  await page.getByRole('button',{name:'Filtros',exact:true}).click();
  await page.getByRole('button',{name:'Esfriou (0)',exact:true}).click();
  const previous = new Intl.DateTimeFormat('pt-BR',{month:'long',timeZone:'UTC'}).format(new Date(months.at(-2)+'-15T12:00:00Z'));
  const notice = 'Ainda não chegaram os dados de '+previous+'. O Radar volta quando chegarem.';
  await expect(page.getByRole('tabpanel').getByText(notice,{exact:true})).toBeVisible();
  await expect(row).toHaveCount(0);
  await page.getByRole('button',{name:'Aguardando dados',exact:true}).click();
  await expect(row).toHaveCount(1);
  await row.click();
  const sheet = page.getByRole('dialog');
  await expect(sheet.getByText('Aguardando dados',{exact:true})).toBeVisible();
  await sheet.getByLabel('Ver mês').selectOption(months.at(-2));
  await expect(sheet.getByText(/Faturado informado.*90,00/)).toBeVisible();
  await sheet.getByRole('button',{name:'Fechar',exact:true}).click();
  await page.getByRole('tab',{name:'Radar'}).click();
  await expect(page.getByRole('tabpanel').getByText(notice,{exact:true})).toBeVisible();
  const complete = await page.request.post('/api/crm/import',{headers:importHeaders,data:{
    dry_run:false,demanda_mensal:[{company_id:'ficticia-b',periodo:months.at(-2),valor_centavos:0}],
  }});
  expect(complete.ok()).toBe(true);
  await page.goto('/crm?aba=clientes');
  await page.getByRole('button',{name:'Filtros',exact:true}).click();
  await page.getByRole('button',{name:'Esfriou (1)',exact:true}).click();
  await expect(row).toHaveCount(1);
  await row.click();
  await expect(page).toHaveURL(/conta=/);
  await page.reload();
  await expect(page.getByRole('heading',{name:'Conta de demonstração'})).toBeVisible();
  await page.getByRole('button',{name:'Marcar retorno'}).click();
  await page.getByLabel('Próxima ação',{exact:true}).fill('Conferir o pedido');
  await page.getByLabel('Data de retorno').fill(today);
  await page.getByRole('button',{name:'Salvar retorno'}).click();
  await expect(page.getByText('Conferir o pedido',{exact:true}).first()).toBeVisible();
  await page.getByRole('button',{name:'Fechar',exact:true}).click();
  await page.getByRole('tab',{name:'Radar'}).click();
  await expect(page).toHaveURL(/aba=radar/);
  await expect(page.getByText('Retorno marcado')).toBeVisible();
  await expect(page.getByText(/150,00/).last()).toBeVisible();
  await page.getByRole('button',{name:'Conta de demonstração'}).click();
  await page.getByRole('button',{name:'Feito',exact:true}).click();
  await expect(page.getByRole('dialog').getByText('Sem ação marcada')).toBeVisible();
  await page.getByRole('button',{name:'Fechar',exact:true}).click();
  await expect(page.getByText('Retorno marcado')).toHaveCount(0);
  await page.getByRole('tab',{name:'Metas'}).click();
  await expect(page.getByText('Falta para 110%')).toBeVisible();
  await expect(page.getByText('Falta para 100%')).toBeVisible();
  await page.getByRole('button',{name:'Novo lead',exact:true}).click();
  await page.getByLabel('Nome da conta').fill('Lead de demonstração');
  await page.getByRole('button',{name:'Criar conta'}).click();
  await expect(page.getByRole('heading',{name:'Lead de demonstração'})).toBeVisible();
  await page.getByRole('button',{name:'Editar etiquetas'}).click();
  await page.getByLabel('Etiquetas separadas por vírgula').fill('REVISÃO, revisao');
  await page.getByRole('button',{name:'Salvar etiquetas'}).click();
  await expect(page.getByText('revisao',{exact:true})).toHaveCount(1);
  await page.getByRole('button',{name:'Adicionar nota'}).click();
  await page.getByLabel('Nota',{exact:true}).fill('Receber a proposta de exemplo');
  await page.getByRole('button',{name:'Salvar nota'}).click();
  await expect(page.getByText('Receber a proposta de exemplo',{exact:true})).toHaveCount(2);
  await page.getByRole('button',{name:'Adicionar contato'}).click();
  await page.getByLabel('Telefone com DDD').fill('85999990002');
  await page.getByLabel('Contato principal').check();
  await page.getByRole('button',{name:'Salvar contato'}).click();
  await expect(page.getByRole('link',{name:'WhatsApp'})).toHaveAttribute('href','https://wa.me/5585999990002');
  await page.getByRole('button',{name:'Editar contato'}).click();
  await expect(page.getByLabel('Contato bloqueado')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  await page.getByLabel('Contato bloqueado').check();
  await page.getByRole('button',{name:'Salvar contato'}).click();
  await expect(page.getByText('Bloqueado',{exact:true})).toBeVisible();
  await expect(page.getByRole('link',{name:'WhatsApp'})).toHaveCount(0);
  const biz = await page.request.post('/api/business/clients',{data:{name:'Negócio de exemplo',kind:'empresa',status:'ativo'}});
  expect(biz.ok()).toBe(true);
  const client = await biz.json();
  await page.getByRole('button',{name:'Vincular cliente'}).click();
  await page.getByLabel('Cliente em Negócios',{exact:true}).selectOption(client.id);
  await page.getByRole('button',{name:'Salvar vínculo'}).click();
  await page.getByRole('link',{name:client.name}).click();
  await expect(page).toHaveURL(/\/negocios\?cliente=/);
  await expect(page.getByRole('dialog').getByRole('heading',{name:client.name,exact:true})).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  expect(errors).toEqual([]);
});
