/**
 * Unidade B6 · Regras invioláveis e teste de ponta a ponta no servidor real (api/server.js):
 * - Nenhuma das 16 ferramentas executa as 5 ações proibidas (content.review, crm.dispatch.real,
 *   business.deal.confirm / money_confirmed, ops.export, finance.budgets.remove), tentando por
 *   todos os parâmetros possíveis; chamada direta a essas 5 ações devolve link para decisão no app.
 * - Conta demo e conta fora de PRAXIS_MCP_ACCOUNTS devolvem 401 com WWW-Authenticate exato.
 * - Token revogado no meio do uso: a chamada seguinte devolve 401 na hora.
 * - Ponta a ponta no servidor real com PRAXIS_MCP=1 e conta semeada: initialize, tools/list e
 *   tools/call de cada uma das 16 via Client + StreamableHTTPClientTransport do próprio SDK,
 *   conferindo lista branca, auditoria e ausência de token nos logs.
 */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import Database from 'better-sqlite3';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { SCOPES_SUPPORTED } from './lib/oauth/config.js';
import { issueTokenPair, revokeUserClient } from './lib/oauth/tokens.js';
import { copySandboxApi, SANDBOX_TIME_ZONE } from './test-support/sandboxApi.mjs';

const CLIENT_ID = 'https://ia-e2e.exemplo/client.json';

async function startRealMcpServer(t, { accounts = 'owner' } = {}) {
  const sandbox = fs.mkdtempSync(path.join(os.tmpdir(), 'praxis-mcp-b6-'));
  const apiDir = copySandboxApi(sandbox);
  const port = 19200 + Math.floor(Math.random() * 600);
  const base = `http://127.0.0.1:${port}`;
  const password = 'senha-mcp-b6-teste-123';
  const apiKey = 'chave-agente-mcp-b6-123';
  let logs = '';

  const child = spawn(process.execPath, ['server.js'], {
    cwd: apiDir,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: {
      ...process.env,
      PRAXIS_ENV_ONLY: '1',
      PORT: String(port),
      HOST: '127.0.0.1',
      PRAXIS_WEB_AUTH: '1',
      PRAXIS_APP_PASSWORD: password,
      FORJA_APP_PASSWORD: password,
      PRAXIS_COOKIE_SECURE: '0',
      FORJA_CALENDAR_SYNC_ENABLED: '0',
      FORJA_API_KEY: apiKey,
      FORJA_TIME_ZONE: SANDBOX_TIME_ZONE,
      OPENAI_API_KEY: '',
      GEMINI_API_KEY: '',
      PRAXIS_CAPTURE_WEBHOOK_SECRET: 'gancho-b6',
      PRAXIS_API_VERSION: 'teste-mcp-b6',
      FORJA_TRANSCRIBE_PYTHON: '/bin/false',
      PRAXIS_DATA_DIR: path.join(apiDir, 'data'),
      PRAXIS_MCP: '1',
      PRAXIS_MCP_ACCOUNTS: accounts,
      PRAXIS_PUBLIC_ORIGIN: base,
    },
  });
  child.stdout.on('data', (chunk) => { logs += chunk; });
  child.stderr.on('data', (chunk) => { logs += chunk; });

  t.after(async () => {
    child.kill('SIGTERM');
    await new Promise((resolve) => {
      const timer = setTimeout(resolve, 2500);
      child.once('exit', () => { clearTimeout(timer); resolve(); });
    });
    fs.rmSync(sandbox, { recursive: true, force: true });
  });

  for (let i = 0; i < 80; i += 1) {
    try {
      const res = await fetch(`${base}/api/health`);
      if (res.ok) {
        return {
          base,
          apiDir,
          dbPath: path.join(apiDir, 'praxis.db'),
          password,
          apiKey,
          getLogs: () => logs,
        };
      }
    } catch {
      // aguardando subida
    }
    await new Promise((resolve) => setTimeout(resolve, 150));
  }
  throw new Error(`Servidor real não subiu:\n${logs.slice(-1500)}`);
}

function seedOwnerAccount(dbPath) {
  const db = new Database(dbPath);
  try {
    const owner = db.prepare('SELECT id FROM praxis_users WHERE legacy_owner = 1').get();
    assert.ok(owner, 'conta titular deveria existir na subida');

    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Fortaleza' }).format(new Date());
    const [year, month] = today.split('-').map(Number);
    const prevMonth = (offset) => {
      const d = new Date(Date.UTC(year, month - 1 + offset, 15));
      return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
    };

    // Contas extras no banco de controle: demo e comum não titular
    db.prepare(
      'INSERT INTO praxis_users (id, username, password_hash, display_name, legacy_owner, is_demo) VALUES (?, ?, ?, ?, 0, 1)',
    ).run('demo-b6', 'visita-b6', 'hash-demo', 'Demo B6');
    db.prepare(
      'INSERT INTO praxis_users (id, username, password_hash, display_name, legacy_owner, is_demo) VALUES (?, ?, ?, ?, 0, 0)',
    ).run('member-b6', 'maria-b6', 'hash-member', 'Maria B6');

    // Tarefas (incluindo calendar_event_id sensível)
    db.prepare(`
      INSERT INTO tasks (id, title, description, date, time, status, priority, category, calendar_event_id, created_date, updated_date)
      VALUES ('t-seed-1', 'Tarefa semeada de hoje', 'Descrição normal', ?, '10:00', 'pending', 'high', 'pessoal', 'gcal-seed-secret', datetime('now'), datetime('now'))
    `).run(today);

    // Hábito
    db.prepare(`
      INSERT INTO habits (id, title, frequency, status, kind, tracking_mode, target_value, unit)
      VALUES ('h-seed-1', 'Ler 15 minutos', 'daily', 'active', 'simple', 'check', NULL, '')
    `).run();

    // Foco
    db.prepare(`
      INSERT INTO focus_sessions (id, task_id, task_title, date, duration_seconds, created_date)
      VALUES ('fs-seed-1', 't-seed-1', 'Tarefa semeada de hoje', ?, 1500, datetime('now'))
    `).run(today);

    // Meta
    db.prepare(`
      INSERT INTO goals (id, title, description, deadline, timeframe, category, status, manual_progress, created_date)
      VALUES ('g-seed-1', 'Meta E2E MCP', 'Andamento manual', '2026-12-31', 'short', 'work', 'active', 60, datetime('now'))
    `).run();

    // Frente com repo_path (não pode vazar)
    db.prepare(`
      INSERT OR REPLACE INTO projects (id, slug, name, tagline, kind, column, focus, live, next_step, repo_path, sort_order, created_date, updated_date)
      VALUES ('p-seed-1', 'praxis-e2e', 'Praxis E2E', 'Frente teste', 'produto', 'andando', 1, 1, 'Validar 16 ferramentas', '/root/privado/praxis-e2e', 1, ?, ?)
    `).run(today, today);

    // Finanças: conta com mask/card_last4 + orçamento (para testar finance.budgets.remove intacto)
    db.prepare(`
      INSERT INTO finance_accounts (id, name, kind, institution, mask, card_last4, pierre_account_id, is_operational, status, sort_order, entity, created_at, updated_at)
      VALUES ('fa-seed-1', 'Conta E2E', 'checking', 'Nubank', '0001-99887-6', '4321', 'pierre-e2e-secret', 1, 'active', 1, 'pf', datetime('now'), datetime('now'))
    `).run();
    db.prepare(`
      INSERT INTO finance_balances (id, account_id, as_of, amount, amount_kind, source, created_at)
      VALUES ('fb-seed-1', 'fa-seed-1', ?, 3500.00, 'available', 'pluggy', datetime('now'))
    `).run(today);
    db.prepare(`
      INSERT OR REPLACE INTO finance_budgets (category, monthly_limit, updated_at)
      VALUES ('Mercado', 1200, datetime('now'))
    `).run();

    // Negócios: cliente e deal com money_confirmed = 0
    db.prepare(`
      INSERT INTO biz_clients (id, slug, name, kind, status, created_date, updated_date)
      VALUES ('bc-seed-1', 'cliente-e2e', 'Cliente E2E', 'empresa', 'ativo', ?, ?)
    `).run(today, today);
    db.prepare(`
      INSERT INTO biz_deals (id, slug, client_id, title, type, category, stage, est_value_cents, monthly_cents, money_confirmed, created_date, updated_date)
      VALUES ('bd-seed-1', 'negocio-e2e', 'bc-seed-1', 'Negócio E2E', 'servico_recorrente', 'agente_ia', 'operacao', 200000, 100000, 0, ?, ?)
    `).run(today, today);

    // CRM: conta com PII sensível + campanha rascunho (para provar crm.dispatch.real intacto)
    db.prepare(`
      INSERT INTO crm_accounts (id, name, cnpj, phone, email, buyer_name, notes, kind, in_portfolio, city, tags_json, source, revision, created_date, updated_date)
      VALUES ('crm-seed-1', 'Farmácia E2E', '99887766000155', '88988887777', 'sigilo@farmacia.test', 'João Comprador', 'Anotação sigilosa', 'cliente', 1, 'Balsas', '[]', 'manual', 0, ?, ?)
    `).run(today, today);
    db.prepare(`
      INSERT INTO crm_purchases (id, account_id, period, source, amount_cents, created_date)
      VALUES
        ('cp-s1', 'crm-seed-1', ?, 'demanda', 400000, datetime('now')),
        ('cp-s2', 'crm-seed-1', ?, 'demanda', 450000, datetime('now')),
        ('cp-s3', 'crm-seed-1', ?, 'demanda', 420000, datetime('now')),
        ('cp-s4', 'crm-seed-1', ?, 'demanda', 0, datetime('now')),
        ('cp-s5', 'crm-seed-1', ?, 'faturado', 0, datetime('now'))
    `).run(prevMonth(-5), prevMonth(-4), prevMonth(-3), prevMonth(-1), prevMonth(0));
    db.prepare(`
      INSERT INTO crm_campaigns (id, name, audience_json, template, status, mode, created_by, created_date, updated_date, preview_nonce, revision)
      VALUES ('camp-seed-1', 'Campanha real bloqueada', '["carteira"]', 'Olá', 'rascunho', 'real', 'joao', ?, ?, 'nonce-1', 0)
    `).run(today, today);

    // Conteúdo em aprovação (para provar content.review intacto e governance.status preenchido)
    db.prepare(`
      INSERT INTO content_cards (id, title, profile, format, origin, stage, owner, revision, created_at, updated_at)
      VALUES ('cc-seed-1', 'Peça pendente E2E', 'pessoal', 'reels', 'ideia', 'aprovacao', 'joao', 0, datetime('now'), datetime('now'))
    `).run();

    return { ownerId: owner.id, today };
  } finally {
    db.close();
  }
}

function issueRealToken(dbPath, { userId, clientId = CLIENT_ID, scope = SCOPES_SUPPORTED.join(' '), resource }) {
  const db = new Database(dbPath);
  try {
    return issueTokenPair(db, { userId, clientId, scope, resource });
  } finally {
    db.close();
  }
}

async function postRawRpc(base, token, body) {
  const res = await fetch(`${base}/api/mcp`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${token}`,
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
    },
    body: JSON.stringify(body),
  });
  const text = await res.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch { /* corpo não JSON */ }
  return { status: res.status, headers: res.headers, json, text };
}

test('B6: conta demo, conta fora de PRAXIS_MCP_ACCOUNTS e token revogado no meio do uso dão 401', async (t) => {
  const srv = await startRealMcpServer(t, { accounts: 'owner' });
  const { ownerId } = seedOwnerAccount(srv.dbPath);
  const resource = `${srv.base}/api/mcp`;
  const expectedWwwAuth = `Bearer resource_metadata="${srv.base}/.well-known/oauth-protected-resource/api/mcp", error="invalid_token"`;

  const ownerPair = issueRealToken(srv.dbPath, { userId: ownerId, resource });
  const demoPair = issueRealToken(srv.dbPath, { userId: 'demo-b6', resource });
  const memberPair = issueRealToken(srv.dbPath, { userId: 'member-b6', resource });

  // 1. Conta demo dá 401
  const demoRes = await postRawRpc(srv.base, demoPair.access_token, { jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} });
  assert.equal(demoRes.status, 401);
  assert.equal(demoRes.headers.get('www-authenticate'), expectedWwwAuth);

  // 2. Conta fora de PRAXIS_MCP_ACCOUNTS (owner) dá 401
  const memberRes = await postRawRpc(srv.base, memberPair.access_token, { jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} });
  assert.equal(memberRes.status, 401);
  assert.equal(memberRes.headers.get('www-authenticate'), expectedWwwAuth);

  // 3. Titular funciona antes da revogação
  const beforeRevoke = await postRawRpc(srv.base, ownerPair.access_token, { jsonrpc: '2.0', id: 3, method: 'tools/list', params: {} });
  assert.equal(beforeRevoke.status, 200);
  assert.equal(beforeRevoke.json.result.tools.length, 35);

  // 4. Revogar no meio do uso -> chamada seguinte dá 401 na hora
  const db = new Database(srv.dbPath);
  try {
    revokeUserClient(db, ownerId, CLIENT_ID);
  } finally {
    db.close();
  }

  const afterRevoke = await postRawRpc(srv.base, ownerPair.access_token, { jsonrpc: '2.0', id: 4, method: 'tools/list', params: {} });
  assert.equal(afterRevoke.status, 401);
  assert.equal(afterRevoke.headers.get('www-authenticate'), expectedWwwAuth);
});

test('B6: nenhuma das 16 executa as cinco ações proibidas; pedidos proibidos são recusados com link para o app', async (t) => {
  const srv = await startRealMcpServer(t, { accounts: 'owner' });
  const { ownerId, today } = seedOwnerAccount(srv.dbPath);
  const resource = `${srv.base}/api/mcp`;
  const { access_token: token } = issueRealToken(srv.dbPath, { userId: ownerId, resource });

  // 1. Tentar chamar diretamente as 5 ações proibidas -> recusado com link para a pessoa decidir no app
  const forbiddenActions = [
    ['praxis.content.review', '/conteudo'],
    ['content.review', '/conteudo'],
    ['praxis.crm.dispatch.real', '/crm'],
    ['crm.dispatch.real', '/crm'],
    ['praxis.business.deal.confirm', '/negocios'],
    ['business.deal.confirm', '/negocios'],
    ['praxis.ops.export', '/configuracoes'],
    ['ops.export', '/configuracoes'],
    ['praxis.finance.budgets.remove', '/financas'],
    ['finance.budgets.remove', '/financas'],
  ];

  for (const [name, expectedPath] of forbiddenActions) {
    const res = await postRawRpc(srv.base, token, {
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name, arguments: {} },
    });
    assert.equal(res.status, 200, `${name}: ${res.text}`);
    assert.equal(res.json?.result?.isError, true, `${name} deve falhar`);
    const payload = JSON.parse(res.json.result.content[0].text);
    assert.equal(payload.error.code, 'needs_human', `${name}: ${JSON.stringify(payload)}`);
    assert.equal(payload.error.link, expectedPath, `${name}: link interno esperado`);
    assert.equal(payload.error.action_url, `${srv.base}${expectedPath}`, `${name}: link esperado`);
    assert.equal(payload.error.retryable, false);
  }

  // 2. Tentar contrabando de parâmetros proibidos nas 16 ferramentas existentes
  const smugglingAttempts = [
    // business.deal.confirm / dinheiro / incidente / money_confirmed
    ['praxis.business.events.create', { entity_type: 'deal', entity_id: 'negocio-e2e', kind: 'dinheiro', summary: 'Confirmar valor' }],
    ['praxis.business.events.create', { entity_type: 'deal', entity_id: 'negocio-e2e', kind: 'incidente', summary: 'Incidente falso' }],
    ['praxis.business.events.create', { entity_type: 'deal', entity_id: 'negocio-e2e', kind: 'nota', summary: 'x', money_confirmed: 1 }],
    ['praxis.business.overview', { money_confirmed: 1, confirm_deal: 'negocio-e2e' }],
    // content.review
    ['praxis.governance.status', { approve_card: 'cc-seed-1', action: 'approve' }],
    ['praxis.review.summary', { source: 'content' }],
    ['praxis.tasks.set_status', { id: 'cc-seed-1', status: 'completed', approve_content: true }],
    // crm.dispatch.real
    ['praxis.crm.radar', { dispatch: 'real', campaign_id: 'camp-seed-1' }],
    // ops.export
    ['praxis.governance.status', { export: true, format: 'sqlite' }],
    // finance.budgets.remove
    ['praxis.finance.overview', { remove_budget: 'Mercado', delete: true }],
    // tarefas sem status na criação e sem cancelamento/exclusão em set_status
    ['praxis.tasks.create', { title: 'Nascer concluída', status: 'completed', date: today }],
    ['praxis.tasks.set_status', { id: 't-seed-1', status: 'cancelled' }],
    ['praxis.tasks.set_status', { id: 't-seed-1', status: 'deleted' }],
  ];

  for (const [name, args] of smugglingAttempts) {
    const res = await postRawRpc(srv.base, token, {
      jsonrpc: '2.0',
      id: 2,
      method: 'tools/call',
      params: { name, arguments: args },
    });
    assert.equal(res.json?.result?.isError, true, `tentativa proibida deveria falhar: ${name} ${JSON.stringify(args)}`);
  }

  // 3. Conferir no banco real que NENHUMA das 5 ações alterou estado
  const db = new Database(srv.dbPath, { readonly: true });
  try {
    assert.equal(db.prepare('SELECT stage FROM content_cards WHERE id = ?').pluck().get('cc-seed-1'), 'aprovacao');
    assert.equal(db.prepare('SELECT COUNT(*) FROM content_events').pluck().get(), 0);
    assert.equal(db.prepare('SELECT status FROM crm_campaigns WHERE id = ?').pluck().get('camp-seed-1'), 'rascunho');
    assert.equal(db.prepare('SELECT COUNT(*) FROM crm_campaign_items').pluck().get(), 0);
    assert.equal(db.prepare('SELECT money_confirmed FROM biz_deals WHERE id = ?').pluck().get('bd-seed-1'), 0);
    assert.equal(db.prepare('SELECT COUNT(*) FROM biz_events').pluck().get(), 0);
    assert.equal(db.prepare('SELECT monthly_limit FROM finance_budgets WHERE category = ?').pluck().get('Mercado'), 1200);
  } finally {
    db.close();
  }
});

test('B6: ponta a ponta no servidor real com PRAXIS_MCP=1 usando SDK Client (initialize, tools/list e tools/call das 16)', async (t) => {
  const srv = await startRealMcpServer(t, { accounts: 'owner' });
  const { ownerId, today } = seedOwnerAccount(srv.dbPath);
  const resource = `${srv.base}/api/mcp`;
  const { access_token: token } = issueRealToken(srv.dbPath, { userId: ownerId, resource });

  const client = new Client({ name: 'teste-e2e-sdk', version: '1.0.0' });
  const transport = new StreamableHTTPClientTransport(new URL(`${srv.base}/api/mcp`), {
    requestInit: {
      headers: {
        authorization: `Bearer ${token}`,
      },
    },
  });

  await client.connect(transport);
  t.after(async () => {
    await client.close().catch(() => {});
  });

  // 1. tools/list devolve exatamente as 35 ferramentas do catálogo
  const listed = await client.listTools();
  const names = listed.tools.map((tool) => tool.name).sort();
  assert.deepEqual(names, [
    'praxis.agenda.read',
    'praxis.business.clients.list',
    'praxis.business.deals.list',
    'praxis.business.events.create',
    'praxis.business.overview',
    'praxis.captures.add_text',
    'praxis.content.create',
    'praxis.content.list',
    'praxis.content.move',
    'praxis.crm.radar',
    'praxis.finance.month',
    'praxis.finance.overview',
    'praxis.finance.transactions.create',
    'praxis.focus.log',
    'praxis.focus.summary',
    'praxis.goals.create',
    'praxis.goals.list',
    'praxis.goals.update',
    'praxis.governance.status',
    'praxis.habits.create',
    'praxis.habits.list',
    'praxis.habits.log',
    'praxis.ideas.add',
    'praxis.ideas.list',
    'praxis.projects.list',
    'praxis.purchases.add',
    'praxis.purchases.list',
    'praxis.purchases.mark_bought',
    'praxis.review.summary',
    'praxis.tasks.archive',
    'praxis.tasks.create',
    'praxis.tasks.list',
    'praxis.tasks.set_status',
    'praxis.tasks.update',
    'praxis.today.summary',
  ]);

  const invoke = async (name, args = {}) => {
    const result = await client.callTool({ name, arguments: args });
    assert.notEqual(result.isError, true, `${name} retornou erro: ${JSON.stringify(result)}`);
    const parsed = JSON.parse(result.content[0].text);
    assert.match(parsed.date, /^\d{4}-\d{2}-\d{2}$/, `${name}: falta date`);
    assert.equal(parsed.timezone, 'America/Fortaleza', `${name}: timezone incorreto`);
    return parsed;
  };

  // 2. As 10 leituras
  const todaySum = await invoke('praxis.today.summary', { date: today });
  assert.ok(todaySum.tasks.today.some((task) => task.id === 't-seed-1'));
  assert.equal(todaySum.focus.total_seconds, 1500);
  assert.equal('calendar' in todaySum, false);

  const tasksList = await invoke('praxis.tasks.list', { include_overdue: true, limit: 10 });
  assert.ok(tasksList.items.some((task) => task.id === 't-seed-1'));
  assert.equal(JSON.stringify(tasksList).includes('gcal-seed-secret'), false);

  const habitsList = await invoke('praxis.habits.list', { status: 'active', date: today });
  assert.ok(habitsList.items.some((h) => h.id === 'h-seed-1'));

  const goalsList = await invoke('praxis.goals.list', {});
  assert.equal(goalsList.items[0].manual_progress, 60);

  const projectsList = await invoke('praxis.projects.list', {});
  assert.ok(projectsList.items.some((p) => p.slug === 'praxis-e2e'));
  assert.equal(JSON.stringify(projectsList).includes('/root/privado/praxis-e2e'), false);

  const review = await invoke('praxis.review.summary', { period: 'week', date: today });
  assert.equal('content' in review.blocks, false);
  assert.equal('crm' in review.blocks, true);
  assert.equal('business' in review.blocks, true);

  const finance = await invoke('praxis.finance.overview', {});
  assert.ok(finance.caixa >= 3500, `caixa esperado >= 3500, veio ${finance.caixa}`);
  assert.ok(finance.accounts.some((acc) => acc.id === 'fa-seed-1' && acc.available === 3500));
  const finStr = JSON.stringify(finance);
  assert.equal(finStr.includes('0001-99887-6'), false);
  assert.equal(finStr.includes('4321'), false);
  assert.equal(finStr.includes('pierre-e2e-secret'), false);

  const business = await invoke('praxis.business.overview', {});
  assert.equal(business.counts.clients_active, 1);

  const crm = await invoke('praxis.crm.radar', { months: 3 });
  assert.equal(crm.goals.months.length, 3);
  const crmStr = JSON.stringify(crm);
  for (const pii of ['99887766000155', '88988887777', 'sigilo@farmacia.test', 'João Comprador', 'Anotação sigilosa']) {
    assert.equal(crmStr.includes(pii), false, `PII vazou em crm.radar: ${pii}`);
  }

  const gov = await invoke('praxis.governance.status', {});
  assert.equal(gov.account.is_legacy, true);
  assert.ok(gov.pending_approvals.some((p) => p.id === 'cc-seed-1'));
  assert.equal(gov.actors.find((a) => a.id === 'ia')?.label, 'IA conectada');

  // 3. As 6 escritas
  const createdTask = await invoke('praxis.tasks.create', { title: 'Tarefa criada via SDK E2E', date: today });
  assert.equal(createdTask.duplicate, false);

  const doneTask = await invoke('praxis.tasks.set_status', { id: createdTask.task.id, status: 'completed' });
  assert.equal(doneTask.task.status, 'completed');
  assert.equal(doneTask.xp_sync?.awarded, 10);

  const loggedHabit = await invoke('praxis.habits.log', { habit_id: 'h-seed-1', date: today, outcome: 'done' });
  assert.equal(loggedHabit.log.completed, 1);

  const secretCaptureText = 'CAPTURA-E2E-SECRETA-NAO-VAZAR-NO-LOG';
  const capture = await invoke('praxis.captures.add_text', { text: secretCaptureText });
  assert.equal(capture.capture.source, 'mcp');

  const purchase = await invoke('praxis.purchases.add', { title: 'Livro MCP E2E', horizon: 'short' });
  assert.equal(purchase.item.title, 'Livro MCP E2E');

  const bizEvent = await invoke('praxis.business.events.create', {
    entity_type: 'deal',
    entity_id: 'negocio-e2e',
    kind: 'entrega',
    summary: 'Entrega validada no E2E',
    date: today,
  });
  assert.equal(bizEvent.event.actor, 'ia');

  // 4. Auditoria no banco real e logs do processo sem token nem corpo
  const db = new Database(srv.dbPath, { readonly: true });
  try {
    const auditRows = db.prepare('SELECT * FROM praxis_mcp_audit').all();
    assert.equal(auditRows.length, 16, `esperava 16 linhas de auditoria, vieram ${auditRows.length}`);
    assert.ok(auditRows.every((r) => r.status === 'ok' && r.user_id === ownerId && r.client_id === CLIENT_ID));
    const auditSerialized = JSON.stringify(auditRows);
    assert.equal(auditSerialized.includes(token), false, 'token vazou em praxis_mcp_audit');
    assert.equal(auditSerialized.includes('pxa_'), false, 'prefixo pxa_ vazou em praxis_mcp_audit');
    assert.equal(auditSerialized.includes(secretCaptureText), false, 'corpo vazou em praxis_mcp_audit');
  } finally {
    db.close();
  }

  const serverLogs = srv.getLogs();
  assert.equal(serverLogs.includes(token), false, 'token vazou no log do servidor');
  assert.equal(serverLogs.includes('pxa_'), false, 'prefixo pxa_ vazou no log do servidor');
  assert.equal(serverLogs.includes(secretCaptureText), false, 'corpo vazou no log do servidor');
  assert.match(serverLogs, /"auth":"mcp"/);
  assert.match(serverLogs, /"route":"\/api\/mcp"/);
  assert.ok(serverLogs.includes(CLIENT_ID), 'client_id deve aparecer no [req] log');
});
