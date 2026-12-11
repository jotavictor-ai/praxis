#!/usr/bin/env node
/**
 * Semeia (ou reinicializa com --reset) a conta isolada de demonstração ("demo").
 *
 * Uso:
 *   PRAXIS_DEMO_PASSWORD='...' node api/scripts/seed-demo-user.mjs
 *   PRAXIS_DEMO_PASSWORD='...' node api/scripts/seed-demo-user.mjs --reset
 *   node api/scripts/seed-demo-user.mjs --dev        (senha fixa de desenvolvimento, só máquina local)
 *   PRAXIS_DEMO_PASSWORD='...' node api/scripts/seed-demo-user.mjs --adopt
 *     (assume um usuário "demo" já existente que ainda não é conta de demonstração)
 *
 * Regras de segurança:
 * - Cria/atualiza a conta `demo` em praxis_users com `legacy_owner = 0` e `is_demo = 1`.
 * - Usuário "demo" já existente com is_demo diferente de 1 aborta, salvo --adopt: nada nele é tocado.
 * - PRAXIS_DEMO_PASSWORD é obrigatória; a senha fixa de desenvolvimento só vale com --dev.
 * - Grava dados EXCLUSIVAMENTE no banco isolado `<PRAXIS_DATA_DIR>/users/<id>.db`.
 * - NUNCA altera nem apaga dados do banco do titular (`praxis.db`).
 * - Massa 100% fictícia (zero dado real, zero CNPJ/telefone real).
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import bcrypt from 'bcryptjs';
import Database from 'better-sqlite3';
import { initializeDatabase, resolveDbPath } from '../lib/dbInit.js';
import { initAuthSchema, createUser } from '../praxisAuth.js';
import { initCaptureQueueSchema } from '../captureQueue.js';
import { initPurchaseSchema } from '../purchaseList.js';
import { initFinanceSchema } from '../finance.js';
import { initProjectsSchema } from '../projects.js';
import { initContinuityGuidanceSchema } from '../continuityGuidance.js';
import { initTaskCalendarQueueSchema } from '../lib/taskCalendarQueue.js';
import { initDayRolloverSchema } from '../lib/dayRollover.js';
import { initBusinessSchema } from '../lib/businessSchema.js';
import { initBusinessMoneySchema } from '../lib/businessMoneySchema.js';
import { initInfraSchema } from '../lib/infraSchema.js';
import { initCrmSchema } from '../lib/crmSchema.js';
import { recomputeXp } from '../lib/xpEvents.js';

const DEMO_USERNAME = 'demo';
const DEMO_DISPLAY_NAME = 'Alex Mendes (Demo)';
const DEFAULT_DEV_PASSWORD = 'praxis-demo-2026';

function localToday(date = new Date()) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: process.env.FORJA_TIME_ZONE || 'America/Fortaleza',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date).reduce((acc, part) => {
    if (part.type !== 'literal') acc[part.type] = part.value;
    return acc;
  }, {});
  return `${parts.year}-${parts.month}-${parts.day}`;
}

function addDays(ymd, delta) {
  const [y, m, d] = ymd.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + delta, 12, 0, 0));
  return dt.toISOString().slice(0, 10);
}

function shiftMonth(ymd, deltaMonths) {
  const [y, m] = ymd.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1 + deltaMonths, 1, 12, 0, 0));
  return dt.toISOString().slice(0, 7);
}

function isoAt(ymd, hhmm = '12:00') {
  return `${ymd}T${hhmm}:00.000Z`;
}

function prepareDemoSchema(db) {
  initializeDatabase(db);
  initCaptureQueueSchema(db);
  initPurchaseSchema(db);
  initFinanceSchema(db);
  initProjectsSchema(db);
  initContinuityGuidanceSchema(db);
  initTaskCalendarQueueSchema(db);
  initDayRolloverSchema(db);
  initBusinessSchema(db);
  initBusinessMoneySchema(db);
  initInfraSchema(db);
  initCrmSchema(db);
}

function ensureDemoAccount(controlDb, { password, reset, adopt }) {
  initAuthSchema(controlDb);
  const existing = controlDb
    .prepare('SELECT id, username, display_name, legacy_owner, is_demo FROM praxis_users WHERE lower(username) = ?')
    .get(DEMO_USERNAME);

  if (existing) {
    if (existing.legacy_owner) {
      throw new Error('Abortado: conta "demo" marcada como titular legado.');
    }
    if (Number(existing.is_demo) !== 1 && !adopt) {
      throw new Error('Abortado: já existe o usuário "demo" e ele não é conta de demonstração (is_demo diferente de 1). Nada foi alterado. Para assumir essa conta, rode de novo com --adopt.');
    }
    const hash = bcrypt.hashSync(password, 10);
    controlDb.transaction(() => {
      controlDb.prepare(
        'UPDATE praxis_users SET display_name = ?, is_demo = 1, password_hash = ? WHERE id = ?',
      ).run(DEMO_DISPLAY_NAME, hash, existing.id);
      if (reset) {
        controlDb.prepare('DELETE FROM praxis_sessions WHERE user_id = ?').run(existing.id);
      }
    })();
    return { id: existing.id, username: existing.username, created: false };
  }

  const created = createUser(controlDb, {
    username: DEMO_USERNAME,
    password,
    displayName: DEMO_DISPLAY_NAME,
    isDemo: true,
  });
  return { id: created.id, username: created.username, created: true };
}

function populateDemoDatabase(db, today) {
  const nowIso = isoAt(today, '13:30');
  const currentMonth = today.slice(0, 7);

  db.transaction(() => {
    // 0. Configurações da conta demo (nunca nome do titular real)
    db.prepare(`
      UPDATE user_settings
      SET full_name = ?, pomodoro_focus = 25, pomodoro_break = 5, notif_habits = 1, notif_goals = 1
      WHERE id = 'default'
    `).run('Alex Mendes');

    // 1. Metas (3 metas coerentes)
    const insertGoal = db.prepare(`
      INSERT OR IGNORE INTO goals (id, title, description, deadline, timeframe, category, status, manual_progress, created_date)
      VALUES (?, ?, ?, ?, ?, ?, 'active', ?, ?)
    `);
    const goals = [
      ['demo-goal-1', 'Consolidar rotina matinal 5x por semana', 'Manter bloco de abertura consistente antes das 9h.', addDays(today, 45), 'short', 'wellness', 72],
      ['demo-goal-2', 'Atingir R$ 25.000 na reserva de tranquilidade', 'Aporte mensal disciplinado na conta Reserva.', addDays(today, 120), 'medium', 'personal', 58],
      ['demo-goal-3', 'Expandir operação recorrente da carteira B2B', 'Fechar 2 novos contratos de recorrência no trimestre.', addDays(today, 75), 'medium', 'work', 45],
    ];
    for (const [id, title, description, deadline, timeframe, category, manualProgress] of goals) {
      insertGoal.run(id, title, description, deadline, timeframe, category, manualProgress, nowIso);
    }

    // 2. Tarefas do Hoje + Futuras (8 tarefas) + Ideias (4 ideias)
    const insertTask = db.prepare(`
      INSERT OR IGNORE INTO tasks (
        id, title, description, date, time, status, priority, category, goal_id,
        source, duration_minutes, sort_order, completed_date, completed_at, idea_status,
        created_date, updated_date
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'manual', ?, ?, ?, ?, ?, ?, ?)
    `);

    const tasks = [
      // 2 concluídas hoje
      ['demo-task-1', 'Revisar pauta da semana e agenda de blocos', 'Alinhar entregas prioritárias antes das reuniões.', today, '08:30', 'completed', 'high', 'rotina', 'demo-goal-1', 20, 1, today, isoAt(today, '08:50'), null],
      ['demo-task-2', 'Treino de força superior (45 min)', 'Sessão registrada e concluída no início da manhã.', today, '09:15', 'completed', 'medium', 'treino', 'demo-goal-1', 45, 2, today, isoAt(today, '10:05'), null],
      // 1 em aberto destaque para o "Agora"
      ['demo-task-3', 'Aprovar 2 peças de conteúdo na fila editorial', 'Revisar roteiros pendentes em /conteudo para liberar produção.', today, '11:00', 'pending', 'high', 'pessoal', 'demo-goal-3', 25, 3, null, null, null],
      // 3 outras pendentes hoje
      ['demo-task-4', 'Revisar contas que esfriaram no CRM', 'Priorizar 3 contas do Radar Quem Esfriou com proposta de retorno.', today, '14:00', 'pending', 'high', 'estudo', 'demo-goal-3', 30, 4, null, null, null],
      ['demo-task-5', 'Conferir fluxo de caixa e vencimentos da semana', 'Validar fatura aberta do Cartão Black e despesas fixas.', today, '16:00', 'pending', 'medium', 'pessoal', 'demo-goal-2', 20, 5, null, null, null],
      ['demo-task-6', 'Leitura técnica: arquitetura de integrações (25 min)', 'Capítulo sobre OAuth 2.1 e isolamento de escopos.', today, '19:30', 'pending', 'low', 'estudo', null, 25, 6, null, null, null],
      // 2 futuras
      ['demo-task-7', 'Reunião de acompanhamento com Clínica Horizonte', 'Revisar indicadores da implantação do portal.', addDays(today, 2), '10:30', 'pending', 'high', 'pessoal', 'demo-goal-3', 45, 7, null, null, null],
      ['demo-task-8', 'Planejar aporte mensal na conta Reserva', 'Transferir excedente após fechamento das despesas fixas.', addDays(today, 5), '09:00', 'pending', 'medium', 'pessoal', 'demo-goal-2', 15, 8, null, null, null],
    ];
    for (const row of tasks) {
      insertTask.run(...row, nowIso, nowIso);
    }

    // 4 ideias coerentes (category = 'ideias')
    const ideas = [
      ['demo-idea-1', 'Criar checklist de onboarding em 15 minutos para novos clientes', 'Padronizar coleta de acessos e metas na primeira semana.', 'capturada'],
      ['demo-idea-2', 'Template de revisão mensal com comparativo de foco vs entregas', 'Cruzar horas em modo foco com metas concluídas no mês.', 'em_analise'],
      ['demo-idea-3', 'Guia rápido de cadência comercial para contas em retomada', 'Roteiro de 3 toques leves para contas que esfriaram.', 'capturada'],
      ['demo-idea-4', 'Painel de leitura semanal de assinaturas recorrentes', 'Sinalizar assinaturas sem uso há mais de 30 dias.', 'capturada'],
    ];
    for (let i = 0; i < ideas.length; i += 1) {
      const [id, title, description, ideaStatus] = ideas[i];
      insertTask.run(id, title, description, null, null, 'pending', 'low', 'ideias', null, null, 20 + i, null, null, ideaStatus, nowIso, nowIso);
    }

    // 3. Hábitos (2 rotinas compostas + 6 hábitos ativos simples incluindo água 3L e abstinência/desde)
    const insertHabit = db.prepare(`
      INSERT OR IGNORE INTO habits (
        id, title, description, frequency, category, streak_target, goal_id, source,
        status, sort_order, kind, parent_id, position_in_parent, emoji,
        tracking_mode, since_date, target_value, unit, quick_increment, preferred_time, created_date
      ) VALUES (?, ?, ?, 'daily', ?, 30, ?, 'manual', 'active', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    // Rotinas compostas (Abertura e Fechamento)
    insertHabit.run('demo-routine-open', 'Abertura do dia', 'Bloco rápido para começar com clareza', 'rotina', 'demo-goal-1', 1, 'compound', null, null, '🌅', 'check', '', null, '', null, '07:30', nowIso);
    insertHabit.run('demo-routine-close', 'Fechamento do dia', 'Desacelerar e preparar o dia seguinte', 'rotina', 'demo-goal-1', 2, 'compound', null, null, '🌙', 'check', '', null, '', null, '21:30', nowIso);

    // 6 hábitos simples ativos
    const simpleHabits = [
      ['demo-habit-1', 'Definir as 3 prioridades do dia', 'Escolher o que realmente move o ponteiro hoje.', 'rotina', 'demo-goal-1', 3, 'demo-routine-open', 0, '🎯', 'check', '', null, '', null, '07:45'],
      ['demo-habit-2', 'Mobilidade e sol pela manhã (10 min)', 'Ativar o corpo antes das telas.', 'wellness', 'demo-goal-1', 4, 'demo-routine-open', 1, '☀️', 'check', '', null, '', null, '08:00'],
      ['demo-habit-3', 'Beber 3L de água', 'Hidratação distribuída ao longo do dia.', 'wellness', 'demo-goal-1', 5, null, null, '💧', 'check', '', 3, 'L', 0.5, '12:00'],
      ['demo-habit-4', 'Leitura focada (20 min)', 'Sem notificações, caderno ao lado.', 'estudo', null, 6, null, null, '📖', 'check', '', null, '', null, '19:00'],
      ['demo-habit-5', 'Revisar pendências e desligar telas', 'Limpar a mente antes de dormir.', 'rotina', 'demo-goal-1', 7, 'demo-routine-close', 0, '✅', 'check', '', null, '', null, '21:45'],
      ['demo-habit-6', 'Sem açúcar refinado durante a semana', 'Contador contínuo de consistência.', 'wellness', 'demo-goal-1', 8, null, null, '🛡️', 'since', addDays(today, -18), null, '', null, ''],
    ];
    for (const h of simpleHabits) {
      insertHabit.run(h[0], h[1], h[2], h[3], h[4], h[5], 'simple', h[6], h[7], h[8], h[9], h[10], h[11], h[12], h[13], h[14], nowIso);
    }

    // Histórico de 21 dias de habit_logs gerando sequência real e mapa do ano preenchido
    const insertHabitLog = db.prepare(`
      INSERT OR IGNORE INTO habit_logs (id, habit_id, date, completed, value, outcome, skip_reason, note, created_date)
      VALUES (?, ?, ?, ?, ?, ?, ?, '', ?)
    `);
    for (let offset = 20; offset >= 0; offset -= 1) {
      const day = addDays(today, -offset);
      // Hábito 1 e 2: feitos nos últimos 14 dias sem falha (streak real >= 14)
      if (offset <= 14 || offset % 2 === 0) {
        insertHabitLog.run(`demo-hlog-1-${day}`, 'demo-habit-1', day, 1, null, 'done', null, isoAt(day, '08:10'));
        insertHabitLog.run(`demo-hlog-2-${day}`, 'demo-habit-2', day, 1, null, 'done', null, isoAt(day, '08:25'));
      }
      // Hábito 3 (água 3L): quantitativo; hoje em 2.0L parcial, dias anteriores 3.0L (1 dia pulado)
      if (offset === 0) {
        insertHabitLog.run(`demo-hlog-3-${day}`, 'demo-habit-3', day, 0, 2.0, null, null, isoAt(day, '13:00'));
      } else if (offset === 9) {
        insertHabitLog.run(`demo-hlog-3-${day}`, 'demo-habit-3', day, 0, null, 'skipped', 'context', isoAt(day, '21:00'));
      } else {
        insertHabitLog.run(`demo-hlog-3-${day}`, 'demo-habit-3', day, 1, 3.0, 'done', null, isoAt(day, '20:30'));
      }
      // Hábito 4 e 5: consistência alta nos últimos 10 dias
      if (offset > 0 && (offset <= 10 || offset % 3 !== 0)) {
        insertHabitLog.run(`demo-hlog-4-${day}`, 'demo-habit-4', day, 1, null, 'done', null, isoAt(day, '19:40'));
      }
      if (offset > 0 && offset <= 12) {
        insertHabitLog.run(`demo-hlog-5-${day}`, 'demo-habit-5', day, 1, null, 'done', null, isoAt(day, '22:00'));
      }
    }

    // Check-ins de bem-estar recentes (7 dias)
    const insertWellness = db.prepare(`
      INSERT OR IGNORE INTO wellness_checks (id, date, sleep_hours, sleep_quality, mood, productivity, note, water_ml, created_date)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    for (let offset = 6; offset >= 0; offset -= 1) {
      const day = addDays(today, -offset);
      insertWellness.run(
        `demo-well-${day}`,
        day,
        offset % 2 === 0 ? 7.5 : 7.0,
        4,
        offset === 3 ? 3 : 4,
        4,
        offset === 0 ? 'Ritmo estável com boa clareza matinal.' : '',
        offset === 0 ? 2000 : 3000,
        isoAt(day, '08:30'),
      );
    }

    // 4. Sessões de Foco (6 sessões nos últimos 14 dias)
    const insertFocus = db.prepare(`
      INSERT OR IGNORE INTO focus_sessions (id, task_id, task_title, date, duration_seconds, created_date)
      VALUES (?, ?, ?, ?, ?, ?)
    `);
    const focusRows = [
      ['demo-focus-1', 'demo-task-1', 'Planejamento semanal e revisão de prioridades', today, 1500, isoAt(today, '08:55')],
      ['demo-focus-2', 'demo-task-4', 'Análise de carteira e contas em retomada', addDays(today, -1), 2700, isoAt(addDays(today, -1), '15:10')],
      ['demo-focus-3', null, 'Revisão de proposta Clínica Horizonte', addDays(today, -3), 3000, isoAt(addDays(today, -3), '11:20')],
      ['demo-focus-4', 'demo-task-6', 'Estudo de arquitetura OAuth e escopos', addDays(today, -5), 2400, isoAt(addDays(today, -5), '20:00')],
      ['demo-focus-5', null, 'Fechamento financeiro mensal', addDays(today, -8), 1800, isoAt(addDays(today, -8), '16:30')],
      ['demo-focus-6', null, 'Organização do calendário editorial', addDays(today, -11), 2100, isoAt(addDays(today, -11), '10:15')],
    ];
    for (const row of focusRows) insertFocus.run(...row);

    // 5. Gamificação consistente (XP por evento)
    const insertXp = db.prepare(`
      INSERT OR IGNORE INTO xp_events (id, source_type, source_id, amount, reason, created_date)
      VALUES (?, ?, ?, ?, ?, ?)
    `);
    insertXp.run('demo-xp-baseline', 'baseline', 'demo-seed', 680, 'Histórico inicial da conta demonstração', isoAt(addDays(today, -10), '09:00'));
    insertXp.run('demo-xp-t1', 'task', 'demo-task-1', 25, 'Tarefa concluída', isoAt(today, '08:50'));
    insertXp.run('demo-xp-t2', 'task', 'demo-task-2', 20, 'Tarefa concluída', isoAt(today, '10:05'));
    insertXp.run('demo-xp-f1', 'focus', 'demo-focus-1', 30, 'Sessão de foco concluída', isoAt(today, '08:55'));
    recomputeXp(db);
    db.prepare("UPDATE achievements SET unlocked_date = ? WHERE id IN ('first_task', 'on_fire', 'balanced')").run(today);

    // 6. Finanças (3 contas, saldos, card_status, 22 transações, 4 fixas, 3 assinaturas, 2 metas, 3 orçamentos)
    db.prepare(`
      INSERT OR REPLACE INTO finance_settings (id, reserved_car, reserved_live, snapshot_label, hide_values, salary_day, updated_at)
      VALUES ('default', 0, 2000, 'Painel demonstração', 0, 10, ?)
    `).run(nowIso);

    const insertFinAcc = db.prepare(`
      INSERT OR IGNORE INTO finance_accounts (
        id, name, kind, institution, mask, is_operational, status, sort_order, brand_color, card_last4, entity, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, 'active', ?, ?, ?, 'pf', ?, ?)
    `);
    insertFinAcc.run('demo-acc-main', 'Conta Principal', 'checking', 'Banco Horizonte', '1042', 1, 1, 'petroleo', null, nowIso, nowIso);
    insertFinAcc.run('demo-acc-reserve', 'Reserva', 'checking', 'Banco Horizonte', '8820', 0, 2, 'inter', null, nowIso, nowIso);
    insertFinAcc.run('demo-acc-black', 'Cartão Black', 'credit', 'Banco Horizonte', '4821', 0, 3, 'neutro', '4821', nowIso, nowIso);

    const insertBal = db.prepare(`
      INSERT OR IGNORE INTO finance_balances (id, account_id, as_of, amount, amount_kind, source, locked, note, created_at)
      VALUES (?, ?, ?, ?, ?, 'seed', 0, ?, ?)
    `);
    insertBal.run('demo-bal-main', 'demo-acc-main', today, 8420.00, 'available', 'Saldo disponível em conta', nowIso);
    insertBal.run('demo-bal-reserve', 'demo-acc-reserve', today, 14500.00, 'invested', 'Reserva de liquidez diária', nowIso);
    insertBal.run('demo-bal-black', 'demo-acc-black', today, 2180.00, 'official_bill', 'Fatura aberta do ciclo atual', nowIso);

    db.prepare(`
      INSERT OR REPLACE INTO finance_card_status (
        account_id, institution, last4, brand, used, limit_total, limit_available,
        bill_total, bill_minimum, bill_paid, bill_remaining, bill_due, bill_closing,
        bank_updated_at, updated_at, source, bill_paid_manual
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'seed', 0)
    `).run(
      'demo-acc-black', 'Banco Horizonte', '4821', 'Mastercard Black',
      2180.00, 12000.00, 9820.00, 2180.00, 327.00, 0.00, 2180.00,
      addDays(today, 9), addDays(today, 2), nowIso, nowIso,
    );

    const insertTx = db.prepare(`
      INSERT OR IGNORE INTO finance_transactions (
        id, account_id, posted_on, amount, direction, raw_description, merchant, category, source, note, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'seed', '', ?)
    `);
    const demoTransactions = [
      ['demo-tx-01', 'demo-acc-main', addDays(today, -27), 9600.00, 'inflow', 'Recebimento honorários mensais', 'Consultoria Mensal', 'Receita'],
      ['demo-tx-02', 'demo-acc-main', addDays(today, -25), 2400.00, 'outflow', 'Aluguel apartamento', 'Imobiliária Central', 'Moradia'],
      ['demo-tx-03', 'demo-acc-black', addDays(today, -24), 485.40, 'outflow', 'Supermercado compra semanal', 'Mercado Boa Safra', 'Mercado'],
      ['demo-tx-04', 'demo-acc-black', addDays(today, -22), 142.00, 'outflow', 'Jantar fora', 'Bistrô da Praça', 'Alimentação'],
      ['demo-tx-05', 'demo-acc-main', addDays(today, -21), 248.90, 'outflow', 'Energia elétrica', 'Concessionária Energia', 'Moradia'],
      ['demo-tx-06', 'demo-acc-black', addDays(today, -19), 210.00, 'outflow', 'Combustível posto', 'Posto Avenida', 'Transporte'],
      ['demo-tx-07', 'demo-acc-black', addDays(today, -18), 189.90, 'outflow', 'Plano academia mensal', 'Academia Movimento', 'Fitness'],
      ['demo-tx-08', 'demo-acc-main', addDays(today, -16), 139.90, 'outflow', 'Internet fibra residencial', 'Fibra Conecta', 'Moradia'],
      ['demo-tx-09', 'demo-acc-black', addDays(today, -15), 362.80, 'outflow', 'Supermercado reposição', 'Mercado Boa Safra', 'Mercado'],
      ['demo-tx-10', 'demo-acc-main', addDays(today, -14), 3200.00, 'inflow', 'Parcela implantação cliente B2B', 'Estúdio Aurora', 'Receita'],
      ['demo-tx-11', 'demo-acc-black', addDays(today, -13), 94.50, 'outflow', 'Almoço trabalho', 'Restaurante Tempero', 'Alimentação'],
      ['demo-tx-12', 'demo-acc-black', addDays(today, -12), 129.00, 'outflow', 'Assinatura nuvem e domínio', 'Cloud Suite', 'Assinaturas'],
      ['demo-tx-13', 'demo-acc-black', addDays(today, -10), 275.00, 'outflow', 'Consulta e exames de rotina', 'Clínica Vida', 'Saúde'],
      ['demo-tx-14', 'demo-acc-main', addDays(today, -9), 1500.00, 'internal', 'Aporte mensal na reserva', 'Transferência Reserva', 'Transferência'],
      ['demo-tx-15', 'demo-acc-black', addDays(today, -8), 165.00, 'outflow', 'Livros técnicos e curso', 'Livraria Horizonte', 'Educação'],
      ['demo-tx-16', 'demo-acc-black', addDays(today, -7), 418.60, 'outflow', 'Supermercado da semana', 'Mercado Boa Safra', 'Mercado'],
      ['demo-tx-17', 'demo-acc-black', addDays(today, -6), 88.00, 'outflow', 'Transporte por aplicativo', 'Mobilidade App', 'Transporte'],
      ['demo-tx-18', 'demo-acc-black', addDays(today, -5), 118.40, 'outflow', 'Café e almoço reunião', 'Café Mirante', 'Alimentação'],
      ['demo-tx-19', 'demo-acc-black', addDays(today, -4), 199.00, 'outflow', 'Suíte de IA e produtividade', 'IA Pro Suite', 'Assinaturas'],
      ['demo-tx-20', 'demo-acc-black', addDays(today, -3), 156.00, 'outflow', 'Cinema e jantar sábado', 'Cine Park', 'Lazer'],
      ['demo-tx-21', 'demo-acc-black', addDays(today, -2), 294.20, 'outflow', 'Hortifruti e mercado', 'Empório Verde', 'Mercado'],
      ['demo-tx-22', 'demo-acc-black', addDays(today, -1), 76.50, 'outflow', 'Almoço executivo', 'Restaurante Tempero', 'Alimentação'],
    ];
    for (const tx of demoTransactions) {
      insertTx.run(tx[0], tx[1], tx[2], tx[3], tx[4], tx[5], tx[6], tx[7], isoAt(tx[2], '14:00'));
    }

    const insertFixed = db.prepare(`
      INSERT OR IGNORE INTO finance_fixed_expenses (id, name, amount, due_day, category, lane, active, last_paid_month, note, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, 'personal', 1, ?, '', ?, ?)
    `);
    const fixedRows = [
      ['demo-fix-1', 'Aluguel e condomínio', 2400.00, 5, 'Moradia', currentMonth],
      ['demo-fix-2', 'Energia elétrica', 250.00, 14, 'Moradia', null],
      ['demo-fix-3', 'Internet fibra', 139.90, 18, 'Moradia', null],
      ['demo-fix-4', 'Plano de saúde', 480.00, 22, 'Saúde', null],
    ];
    for (const f of fixedRows) insertFixed.run(f[0], f[1], f[2], f[3], f[4], f[5], nowIso, nowIso);

    const insertSub = db.prepare(`
      INSERT OR IGNORE INTO finance_subscriptions (id, name, lane, amount, cadence, charge_day, account_id, status, next_charge, vendor_hint, source, locked, note, created_at, updated_at)
      VALUES (?, ?, ?, ?, 'monthly', ?, 'demo-acc-black', 'active', ?, '', 'seed', 0, '', ?, ?)
    `);
    insertSub.run('demo-sub-1', 'Cloud Suite', 'work', 129.00, 12, addDays(today, 12), nowIso, nowIso);
    insertSub.run('demo-sub-2', 'IA Pro Suite', 'work', 199.00, 19, addDays(today, 19), nowIso, nowIso);
    insertSub.run('demo-sub-3', 'Academia Movimento', 'personal', 189.90, 8, addDays(today, 8), nowIso, nowIso);

    const insertFinGoal = db.prepare(`
      INSERT OR IGNORE INTO finance_goals (id, title, target_amount, current_amount, due_date, status, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, 'active', ?, ?)
    `);
    insertFinGoal.run('demo-fgoal-1', 'Reserva de emergência (6 meses)', 25000.00, 14500.00, addDays(today, 180), nowIso, nowIso);
    insertFinGoal.run('demo-fgoal-2', 'Fundo de equipamentos e estúdio', 6000.00, 2400.00, addDays(today, 110), nowIso, nowIso);

    const insertBudget = db.prepare(`
      INSERT OR REPLACE INTO finance_budgets (category, monthly_limit, updated_at)
      VALUES (?, ?, ?)
    `);
    insertBudget.run('Mercado', 1800.00, nowIso);
    insertBudget.run('Alimentação', 900.00, nowIso);
    insertBudget.run('Transporte', 600.00, nowIso);

    // 7. Frentes (2 frentes fictícias + atualizações para Governança)
    const insertProject = db.prepare(`
      INSERT OR IGNORE INTO projects (
        id, slug, name, tagline, kind, column, focus, live, objective, status_summary,
        current_slice, next_step, sort_order, created_date, updated_date
      ) VALUES (?, ?, ?, ?, ?, 'andando', ?, 1, ?, ?, ?, ?, ?, ?, ?)
    `);
    insertProject.run(
      'demo-proj-1', 'portal-horizonte', 'Portal Horizonte',
      'Automação de agenda e pré-atendimento para clínica parceira.', 'cliente', 1,
      'Reduzir faltas e acelerar triagem de pacientes.',
      'Implantação na reta final com triagem ativa.',
      'Integração de confirmação de consultas',
      'Validar fluxo de lembrete com a recepção da Clínica Horizonte.',
      1, nowIso, nowIso,
    );
    insertProject.run(
      'demo-proj-2', 'operacao-vertice', 'Operação Rede Vértice',
      'Cadência comercial e acompanhamento de carteira mensal.', 'produto', 1,
      'Elevar positivação mensal da carteira acima de 75%.',
      'Carteira sincronizada com 12 contas ativas e 3 em retomada.',
      'Reativação de contas esfriando',
      'Conduzir contato personalizado nas 3 contas do Radar.',
      2, nowIso, nowIso,
    );

    const insertProjectUpd = db.prepare(`
      INSERT OR IGNORE INTO project_updates (id, project_id, date, summary, source, created_by, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `);
    insertProjectUpd.run('demo-pupd-1', 'demo-proj-1', today, 'Homologação do fluxo de triagem concluída sem pendências.', 'seneca', 'seneca', isoAt(today, '09:30'));
    insertProjectUpd.run('demo-pupd-2', 'demo-proj-2', addDays(today, -1), 'Radar sinalizou 3 contas sem compra nos últimos 2 meses.', 'ana', 'ana', isoAt(addDays(today, -1), '17:15'));

    // 8. Negócios / Controle de Missão (3 clientes, 6 negócios, 4 custos, 4 recebíveis, 4 monitores, 10 eventos)
    const insertBizClient = db.prepare(`
      INSERT OR IGNORE INTO biz_clients (
        id, slug, name, kind, status, contact_name, contact_channel, origin, notes, revision, created_date, updated_date
      ) VALUES (?, ?, ?, 'empresa', 'ativo', ?, 'WhatsApp', ?, ?, 0, ?, ?)
    `);
    insertBizClient.run('demo-cli-1', 'estudio-aurora', 'Estúdio Aurora', 'Marina Costa', 'Indicação', 'Operação criativa e conteúdo digital.', nowIso, nowIso);
    insertBizClient.run('demo-cli-2', 'clinica-horizonte', 'Clínica Horizonte', 'Dr. Rafael Nogueira', 'Inbound', 'Clínica multidisciplinar em expansão.', nowIso, nowIso);
    insertBizClient.run('demo-cli-3', 'rede-vertice', 'Rede Vértice', 'Carla Menezes', 'Parceria', 'Rede regional de varejo especializado.', nowIso, nowIso);

    const insertBizDeal = db.prepare(`
      INSERT OR IGNORE INTO biz_deals (
        id, slug, client_id, title, type, category, stage, frente_slug, scope_summary,
        next_step, next_step_due, est_value_cents, setup_total_cents, monthly_cents,
        contract_start, contract_months, money_confirmed, money_source, hours_setup,
        hours_support_month, stack, sort_order, revision, created_date, updated_date
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 'joao', ?, ?, ?, ?, 0, ?, ?)
    `);
    const deals = [
      ['demo-deal-1', 'aurora-agente-atendimento', 'demo-cli-1', 'Agente de Atendimento Aurora', 'servico_recorrente', 'agente_ia', 'operacao', null, 'Triagem comercial e agendamento automático.', 'Revisar taxa de conversão mensal', addDays(today, 4), null, 450000, 180000, addDays(today, -90), 12, 24, 4, 'Node + LLM', 1],
      ['demo-deal-2', 'horizonte-site-institucional', 'demo-cli-2', 'Portal Institucional Horizonte', 'servico_recorrente', 'site', 'operacao', 'portal-horizonte', 'Site de alta conversão e agendamento online.', 'Publicar página de especialidades novas', addDays(today, 6), null, 380000, 95000, addDays(today, -60), 12, 18, 2, 'React + Vite', 2],
      ['demo-deal-3', 'vertice-painel-carteira', 'demo-cli-3', 'Painel de Carteira Vértice', 'servico_recorrente', 'software', 'operacao', 'operacao-vertice', 'Monitoramento de positivação e recompra.', 'Apresentar fechamento do mês ao diretor', addDays(today, 3), null, 600000, 220000, addDays(today, -120), 12, 32, 5, 'Node + SQLite', 3],
      ['demo-deal-4', 'horizonte-triagem-ia', 'demo-cli-2', 'Triagem Inteligente Horizonte', 'projeto', 'agente_ia', 'implantacao', 'portal-horizonte', 'Fluxo de pré-consulta automatizado.', 'Concluir testes assistidos com recepção', addDays(today, 2), null, 520000, 150000, addDays(today, -15), 12, 28, 3, 'Node + API', 4],
      ['demo-deal-5', 'aurora-campanha-conteudo', 'demo-cli-1', 'Fábrica de Conteúdo Aurora', 'servico_recorrente', 'conteudo', 'negociacao', null, 'Produção mensal de roteiros e reels.', 'Enviar cronograma final de aprovação', addDays(today, 1), 240000, null, 240000, null, 6, 10, 6, 'Editorial + IA', 5],
      ['demo-deal-6', 'vertice-automacao-pos-venda', 'demo-cli-3', 'Pós-Venda Automatizado Vértice', 'projeto', 'agente_ia', 'prospeccao', 'operacao-vertice', 'Pesquisa de satisfação e recompra assistida.', 'Agendar demonstração executiva', addDays(today, 7), 420000, 420000, 120000, null, 12, 20, 3, 'Node + Webhook', 6],
    ];
    for (const d of deals) insertBizDeal.run(...d, nowIso, nowIso);

    const insertCost = db.prepare(`
      INSERT OR IGNORE INTO biz_costs (id, key, name, amount_cents, cadence, incurred_on, category, paid_by, active, note, source, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, 'empresa', 1, '', 'midas', ?, ?)
    `);
    insertCost.run('demo-cost-1', 'vps-operacao', 'Servidor VPS Principal', 18000, 'mensal', today, 'infra', nowIso, nowIso);
    insertCost.run('demo-cost-2', 'llm-tokens', 'Créditos de API de IA', 34000, 'mensal', today, 'ia', nowIso, nowIso);
    insertCost.run('demo-cost-3', 'monitoramento-cloud', 'Observabilidade e Backups', 9500, 'mensal', today, 'ferramenta', nowIso, nowIso);
    insertCost.run('demo-cost-4', 'dominio-ssl-anual', 'Domínios e Certificados (anual)', 48000, 'anual', addDays(today, -40), 'infra', nowIso, nowIso);

    const insertAlloc = db.prepare(`
      INSERT OR IGNORE INTO biz_cost_allocations (id, cost_id, deal_id, share_bps, created_at)
      VALUES (?, ?, ?, ?, ?)
    `);
    insertAlloc.run('demo-alloc-1', 'demo-cost-1', 'demo-deal-1', 5000, nowIso);
    insertAlloc.run('demo-alloc-2', 'demo-cost-1', 'demo-deal-3', 5000, nowIso);
    insertAlloc.run('demo-alloc-3', 'demo-cost-2', 'demo-deal-1', 6000, nowIso);
    insertAlloc.run('demo-alloc-4', 'demo-cost-2', 'demo-deal-4', 4000, nowIso);

    const insertRec = db.prepare(`
      INSERT OR IGNORE INTO biz_receivables (id, deal_id, kind, description, amount_cents, due_on, status, received_on, method, external_ref, source, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'midas', ?, ?)
    `);
    insertRec.run('demo-rec-1', 'demo-deal-1', 'mensalidade', 'Mensalidade ciclo atual Estúdio Aurora', 180000, addDays(today, -5), 'recebida', addDays(today, -5), 'pix', 'demo-ext-rec-1', nowIso, nowIso);
    insertRec.run('demo-rec-2', 'demo-deal-3', 'mensalidade', 'Mensalidade ciclo atual Rede Vértice', 220000, addDays(today, -2), 'recebida', addDays(today, -2), 'boleto', 'demo-ext-rec-2', nowIso, nowIso);
    insertRec.run('demo-rec-3', 'demo-deal-2', 'mensalidade', 'Mensalidade Portal Horizonte', 95000, addDays(today, 4), 'prevista', null, 'pix', 'demo-ext-rec-3', nowIso, nowIso);
    insertRec.run('demo-rec-4', 'demo-deal-4', 'implantacao', 'Parcela final implantação Triagem IA', 260000, addDays(today, 10), 'prevista', null, 'pix', 'demo-ext-rec-4', nowIso, nowIso);

    // 4 monitores de infra (3 ok, 1 atenção) + leituras recentes
    const insertMon = db.prepare(`
      INSERT OR IGNORE INTO ops_monitors (id, key, kind, name, host_label, expected_every_minutes, active, sort_order, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?, ?)
    `);
    insertMon.run('demo-mon-1', 'vps-principal', 'servidor', 'Servidor VPS Principal', 'vps-demo-01', 15, 1, nowIso, nowIso);
    insertMon.run('demo-mon-2', 'portal-horizonte', 'site', 'Portal Clínica Horizonte', 'horizonte.demo', 15, 2, nowIso, nowIso);
    insertMon.run('demo-mon-3', 'agente-aurora', 'agente', 'Agente Atendimento Aurora', 'aurora-bot', 15, 3, nowIso, nowIso);
    insertMon.run('demo-mon-4', 'backup-noturno', 'backup', 'Backup Diário SQLite', 'cofre-local', 1440, 4, nowIso, nowIso);

    const insertLink = db.prepare(`
      INSERT OR IGNORE INTO ops_monitor_links (id, monitor_id, deal_id, created_at)
      VALUES (?, ?, ?, ?)
    `);
    insertLink.run('demo-mlink-1', 'demo-mon-2', 'demo-deal-2', nowIso);
    insertLink.run('demo-mlink-2', 'demo-mon-3', 'demo-deal-1', nowIso);

    const insertReading = db.prepare(`
      INSERT OR IGNORE INTO ops_readings (id, monitor_id, status, summary, metrics_json, checked_at, received_at, source)
      VALUES (?, ?, ?, ?, ?, ?, ?, 'argos')
    `);
    const freshCheck = new Date().toISOString();
    insertReading.run('demo-read-1', 'demo-mon-1', 'ok', 'CPU 24% e memória estável', JSON.stringify({ cpu_pct: 24, ram_pct: 52 }), freshCheck, freshCheck);
    insertReading.run('demo-read-2', 'demo-mon-2', 'ok', 'HTTP 200 em 180 ms', JSON.stringify({ latency_ms: 180 }), freshCheck, freshCheck);
    insertReading.run('demo-read-3', 'demo-mon-3', 'atencao', 'Latência acima de 1,8 s na última janela', JSON.stringify({ latency_ms: 1890 }), freshCheck, freshCheck);
    insertReading.run('demo-read-4', 'demo-mon-4', 'ok', 'Último snapshot íntegro e verificado', JSON.stringify({ verified: true }), freshCheck, freshCheck);

    // 10 eventos de atividade (biz_events) com autores variados
    const insertBizEvent = db.prepare(`
      INSERT OR IGNORE INTO biz_events (id, entity_type, entity_id, kind, summary, actor, date, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const bizEvents = [
      ['demo-be-01', 'deal', 'demo-deal-4', 'entrega', 'Fluxo de pré-triagem validado em ambiente de homologação.', 'ana', today, isoAt(today, '12:40')],
      ['demo-be-02', 'deal', 'demo-deal-1', 'incidente', 'Latência pontual detectada no agente; monitoramento em atenção.', 'argos', today, isoAt(today, '11:55')],
      ['demo-be-03', 'deal', 'demo-deal-3', 'dinheiro', 'Mensalidade da Rede Vértice conciliada como recebida.', 'midas', addDays(today, -1), isoAt(addDays(today, -1), '18:10')],
      ['demo-be-04', 'deal', 'demo-deal-5', 'decisao', 'Escopo de 8 peças mensais aprovado para proposta final.', 'joao', addDays(today, -1), isoAt(addDays(today, -1), '15:20')],
      ['demo-be-05', 'client', 'demo-cli-2', 'nota', 'Reunião semanal confirmada para quinta às 10h30.', 'alfred', addDays(today, -2), isoAt(addDays(today, -2), '14:05')],
      ['demo-be-06', 'deal', 'demo-deal-1', 'dinheiro', 'Recebimento de mensalidade Estúdio Aurora registrado.', 'midas', addDays(today, -3), isoAt(addDays(today, -3), '16:45')],
      ['demo-be-07', 'deal', 'demo-deal-2', 'entrega', 'Nova seção de convênios publicada no Portal Horizonte.', 'ana', addDays(today, -4), isoAt(addDays(today, -4), '17:30')],
      ['demo-be-08', 'deal', 'demo-deal-6', 'nota', 'Cliente demonstrou interesse em automatizar pós-venda no próximo mês.', 'alfred', addDays(today, -5), isoAt(addDays(today, -5), '11:00')],
      ['demo-be-09', 'client', 'demo-cli-3', 'decisao', 'Meta de positivação ajustada para 75% da carteira ativa.', 'joao', addDays(today, -6), isoAt(addDays(today, -6), '10:20')],
      ['demo-be-10', 'deal', 'demo-deal-3', 'incidente', 'Rotina de backup verificada sem falhas após atualização.', 'argos', addDays(today, -7), isoAt(addDays(today, -7), '07:15')],
    ];
    for (const ev of bizEvents) insertBizEvent.run(...ev);

    // 9. CRM (12 contas fictícias, 12 contatos, demanda 6 meses + faturado mês corrente, 3 contas esfriando, metas e eventos)
    const insertCrmAcc = db.prepare(`
      INSERT OR IGNORE INTO crm_accounts (
        id, name, legal_name, cnpj, city, state, phone, email, kind, in_portfolio, portfolio,
        buyer_name, next_action_title, next_action_due, tags_json, notes, source, revision, created_date, updated_date
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'cliente', 1, 'demo', ?, ?, ?, ?, ?, 'seed', 0, ?, ?)
    `);
    const insertCrmContact = db.prepare(`
      INSERT OR IGNORE INTO crm_contacts (
        id, account_id, name, phone, role, is_primary, blocked, source, created_date, updated_date
      ) VALUES (?, ?, ?, ?, 'Comprador', 1, 0, 'seed', ?, ?)
    `);
    const insertCrmPurchase = db.prepare(`
      INSERT OR IGNORE INTO crm_purchases (id, account_id, period, amount_cents, source, created_date)
      VALUES (?, ?, ?, ?, ?, ?)
    `);

    const crmCatalog = [
      // 6 em dia + faturadas no mês corrente
      ['Farmácia Alvorada', 'Alvorada Comércio Ltda', 'Campinas', 'SP', 'Lucas Ferreira', 'Acompanhar reposição quinzenal', addDays(today, 3), ['vip', 'recorrente'], 'em_dia_faturada', 420000],
      ['Drogaria Sol Nascente', 'Sol Nascente Farma Ltda', 'Ribeirão Preto', 'SP', 'Patrícia Lima', null, null, ['recorrente'], 'em_dia_faturada', 385000],
      ['Rede Bem Estar Sul', 'Bem Estar Sul Ltda', 'Curitiba', 'PR', 'Marcelo Rocha', 'Apresentar linha sazonal', addDays(today, 5), ['vip'], 'em_dia_faturada', 510000],
      ['Farma Popular Centro', 'Popular Centro Comércio Ltda', 'Sorocaba', 'SP', 'Juliana Alves', null, null, ['recorrente'], 'em_dia_faturada', 290000],
      ['Drogaria Vida Plena', 'Vida Plena Ltda', 'Londrina', 'PR', 'Fernando Dias', 'Confirmar entrega da semana', today, ['ativo'], 'em_dia_faturada', 340000],
      ['Rede Saúde Total', 'Saúde Total Distribuição Ltda', 'Bauru', 'SP', 'Camila Duarte', null, null, ['vip'], 'em_dia_faturada', 465000],
      // 3 em dia (compraram no mês fechado anterior, ainda sem faturado no mês corrente)
      ['Farma União Regional', 'União Regional Farma Ltda', 'Maringá', 'PR', 'Rodrigo Teixeira', 'Enviar tabela atualizada do mês', addDays(today, 1), ['recorrente'], 'em_dia_fechado', 310000],
      ['Drogaria Santa Clara', 'Santa Clara Comércio Ltda', 'Piracicaba', 'SP', 'Renata Souza', 'Ligar para fechamento do pedido', addDays(today, 2), ['ativo'], 'em_dia_fechado', 275000],
      ['Rede Essência Pharma', 'Essência Pharma Ltda', 'Joinville', 'SC', 'André Barros', null, null, ['ativo'], 'em_dia_fechado', 330000],
      // 3 ESFRIANDO (compraram nos meses M-5..M-2, mas zeradas em M-1 e M0 -> Radar Quem Esfriou!)
      ['Drogaria Planalto', 'Planalto Farma Ltda', 'Uberlândia', 'MG', 'Beatriz Mendes', 'Retomar contato com oferta de reativação', addDays(today, -2), ['prioridade', 'retomada'], 'esfriou', 495000],
      ['Rede Horizonte Verde', 'Horizonte Verde Ltda', 'Goiânia', 'GO', 'Gustavo Prado', 'Checar ruptura de mix principal', addDays(today, -1), ['retomada'], 'esfriou', 410000],
      ['Farma Nova Era', 'Nova Era Comércio Ltda', 'Florianópolis', 'SC', 'Tatiane Neres', 'Agendar visita de relacionamento', today, ['retomada'], 'esfriou', 360000],
    ];

    const m6 = shiftMonth(today, -6);
    const m5 = shiftMonth(today, -5);
    const m4 = shiftMonth(today, -4);
    const m3 = shiftMonth(today, -3);
    const m2 = shiftMonth(today, -2);
    const m1 = shiftMonth(today, -1);
    const m0 = currentMonth;

    crmCatalog.forEach((item, idx) => {
      const seq = String(idx + 1).padStart(2, '0');
      const id = `demo-crm-acc-${seq}`;
      const cnpj = `000000${seq}0001${seq}`;
      const phone = `+55009999900${seq}`;
      const email = `compras${seq}@demo-praxis.invalid`;
      const [name, legalName, city, state, buyer, nextAction, nextDue, tags, profile, baseCents] = item;

      insertCrmAcc.run(
        id, name, legalName, cnpj, city, state, phone, email, buyer,
        nextAction, nextDue, JSON.stringify(tags),
        profile === 'esfriou' ? 'Conta sem pedido no último mês fechado; priorizar reativação.' : 'Carteira ativa em acompanhamento mensal.',
        nowIso, nowIso,
      );
      insertCrmContact.run(`demo-crm-ct-${seq}`, id, buyer, phone, nowIso, nowIso);

      // Demanda histórica (M-6..M-2)
      const closedEarlier = [m6, m5, m4, m3, m2];
      closedEarlier.forEach((period, pIdx) => {
        const factor = 0.9 + ((idx + pIdx) % 3) * 0.1;
        insertCrmPurchase.run(`demo-pur-${seq}-${period}-d`, id, period, Math.round(baseCents * factor), 'demanda', nowIso);
      });
      // Último mês fechado (M-1): todas exceto as 3 que esfriaram
      if (profile !== 'esfriou') {
        insertCrmPurchase.run(`demo-pur-${seq}-${m1}-d`, id, m1, baseCents, 'demanda', nowIso);
      }
      // Mês corrente (M0): faturado para as 6 primeiras (garante cobertura e positivação real)
      if (profile === 'em_dia_faturada') {
        insertCrmPurchase.run(`demo-pur-${seq}-${m0}-f`, id, m0, Math.round(baseCents * 0.85), 'faturado', nowIso);
      }
    });

    const insertCrmGoal = db.prepare(`
      INSERT OR IGNORE INTO crm_goals (id, period, target_cents, stretch_cents, achieved_cents, source_note, updated_date)
      VALUES (?, ?, ?, ?, ?, 'Meta demonstrativa mensal', ?)
    `);
    const goalPeriods = [
      [m5, 4200000, 4620000, 4380000],
      [m4, 4300000, 4730000, 4490000],
      [m3, 4400000, 4840000, 4210000],
      [m2, 4500000, 4950000, 4680000],
      [m1, 4600000, 5060000, 3920000],
      [m0, 4800000, 5280000, 2048500],
    ];
    for (const [period, target, stretch, achieved] of goalPeriods) {
      insertCrmGoal.run(`demo-crm-goal-${period}`, period, target, stretch, achieved, nowIso);
    }

    const insertCrmEvent = db.prepare(`
      INSERT OR IGNORE INTO crm_events (id, account_id, kind, summary, actor, payload_json, created_at)
      VALUES (?, ?, ?, ?, ?, NULL, ?)
    `);
    insertCrmEvent.run('demo-ce-1', 'demo-crm-acc-10', 'alerta', 'Conta sinalizada no Radar Quem Esfriou após 2 meses sem pedido.', 'atlas', isoAt(today, '10:40'));
    insertCrmEvent.run('demo-ce-2', 'demo-crm-acc-01', 'nota', 'Pedido quinzenal confirmado pela compradora.', 'atlas', isoAt(addDays(today, -1), '16:00'));
    insertCrmEvent.run('demo-ce-3', 'demo-crm-acc-11', 'nota', 'Preparada proposta de reativação com condição de giro.', 'ana', isoAt(addDays(today, -2), '11:30'));

    // 10. Conteúdo (5 peças no funil, sendo 2 em 'aprovacao' aguardando revisão humana)
    const insertCard = db.prepare(`
      INSERT OR IGNORE INTO content_cards (
        id, title, profile, format, origin, reference_url, stage, owner, target_date,
        script_text, published_url, published_at, result, learning, revision, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const insertContentEv = db.prepare(`
      INSERT OR IGNORE INTO content_events (id, card_id, actor, kind, from_stage, to_stage, comment, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `);

    // Revisão = eventos - 1 (premissa do approved_revision) e nenhum evento depois do momento da semente:
    // um evento futuro passaria na frente de uma aprovação feita agora. Perfis fictícios (demo.*).
    const contentSeed = [
      {
        id: 'demo-content-1',
        title: 'Como estruturar 3 prioridades antes das 9h sem virar refém da lista',
        profile: 'demo.rotina',
        format: 'reels',
        origin: 'briefing',
        stage: 'aprovacao',
        owner: 'joao',
        target_date: addDays(today, 2),
        script_text: 'Gancho: sua lista infinita não é falta de tempo, é excesso de decisão. Mostre o bloco Agora com 3 passos claros.',
        revision: 1,
        events: [
          ['demo-cev-1a', 'iris', 'criado', null, 'ideia', null, isoAt(addDays(today, -3), '10:00')],
          ['demo-cev-1b', 'athena', 'moveu', 'roteiro', 'aprovacao', 'Roteiro pronto para revisão humana.', isoAt(addDays(today, -1), '12:15')],
        ],
      },
      {
        id: 'demo-content-2',
        title: 'Por que 80% das metas travam na semana 2 e o ajuste de 5 minutos',
        profile: 'demo.foco',
        format: 'carrossel',
        origin: 'radar',
        stage: 'aprovacao',
        owner: 'joao',
        target_date: addDays(today, 4),
        script_text: 'Slide 1: Consistência vence intensidade. Slide 2: Troque culpa por revisão semanal objetiva.',
        revision: 1,
        events: [
          ['demo-cev-2a', 'iris', 'criado', null, 'ideia', null, isoAt(addDays(today, -2), '14:00')],
          ['demo-cev-2b', 'athena', 'moveu', 'roteiro', 'aprovacao', 'Carrossel revisado e enviado para aprovação.', isoAt(addDays(today, -1), '14:20')],
        ],
      },
      {
        id: 'demo-content-3',
        title: 'Bastidores: rotina semanal de revisão financeira em 10 minutos',
        profile: 'demo.rotina',
        format: 'post',
        origin: 'athena',
        stage: 'roteiro',
        owner: 'athena',
        target_date: addDays(today, 6),
        script_text: 'Rascunho em elaboração destacando saldo seguro para gastar e vencimentos dos próximos 7 dias.',
        revision: 1,
        events: [
          ['demo-cev-3a', 'athena', 'criado', null, 'ideia', null, isoAt(addDays(today, -2), '09:00')],
          ['demo-cev-3b', 'athena', 'moveu', 'ideia', 'roteiro', 'Iniciado roteiro com exemplos visuais.', isoAt(addDays(today, -1), '13:10')],
        ],
      },
      {
        id: 'demo-content-4',
        title: 'Checklist de energia matinal para dias de foco profundo',
        profile: 'demo.foco',
        format: 'story',
        origin: 'radar',
        stage: 'ideia',
        owner: 'iris',
        target_date: addDays(today, 9),
        script_text: null,
        revision: 0,
        events: [
          ['demo-cev-4a', 'iris', 'criado', null, 'ideia', 'Tema capturado no radar editorial.', isoAt(addDays(today, -1), '16:40')],
        ],
      },
      {
        id: 'demo-content-5',
        title: 'Guia prático: como sair do modo reativo na segunda-feira',
        profile: 'demo.rotina',
        format: 'reels',
        origin: 'joao',
        stage: 'publicado',
        owner: 'iris',
        target_date: addDays(today, -4),
        script_text: 'Roteiro aprovado e publicado com foco em abertura de semana.',
        published_url: 'https://example.org/praxis-demo/guia-segunda',
        published_at: isoAt(addDays(today, -4), '18:00'),
        result: JSON.stringify({ alcance: 14200, curtidas: 890, salvamentos: 310, measured_at: isoAt(addDays(today, -2), '18:00') }),
        learning: 'Salvamentos cresceram quando o passo a passo cabe em 3 pontos.',
        revision: 2,
        events: [
          ['demo-cev-5a', 'iris', 'criado', null, 'ideia', null, isoAt(addDays(today, -7), '10:00')],
          ['demo-cev-5b', 'joao', 'aprovou', 'aprovacao', 'aprovacao', 'Aprovado para gravação.', isoAt(addDays(today, -6), '15:00')],
          ['demo-cev-5c', 'iris', 'moveu', 'produzido', 'publicado', 'Publicado no perfil principal.', isoAt(addDays(today, -4), '18:00')],
        ],
      },
    ];

    for (const c of contentSeed) {
      insertCard.run(
        c.id, c.title, c.profile, c.format, c.origin, c.stage, c.owner, c.target_date,
        c.script_text, c.published_url || null, c.published_at || null, c.result || null, c.learning || null,
        c.revision, c.events[0][6], c.events.at(-1)[6],
      );
      for (const ev of c.events) {
        insertContentEv.run(ev[0], c.id, ev[1], ev[2], ev[3], ev[4], ev[5], ev[6]);
      }
    }

    // 11. Compras (4 itens coerentes)
    const insertPurchase = db.prepare(`
      INSERT OR IGNORE INTO purchase_items (id, title, notes, horizon, status, price_estimate, url, sort_order, created_date, updated_date)
      VALUES (?, ?, ?, ?, 'want', ?, '', ?, ?, ?)
    `);
    insertPurchase.run('demo-buy-1', 'Garrafa térmica 1L para mesa', 'Apoia meta diária de 3L de água.', 'short', 'R$ 160', 1, nowIso, nowIso);
    insertPurchase.run('demo-buy-2', 'Microfone USB condensador', 'Melhorar áudio de gravações e capturas de voz.', 'short', 'R$ 420', 2, nowIso, nowIso);
    insertPurchase.run('demo-buy-3', 'Luminária de mesa com temperatura ajustável', 'Conforto visual no bloco de leitura noturna.', 'medium', 'R$ 290', 3, nowIso, nowIso);
    insertPurchase.run('demo-buy-4', 'Cadeira ergonômica para estação principal', 'Investimento planejado no fundo de equipamentos.', 'long', 'R$ 2.400', 4, nowIso, nowIso);
  })();
}

/**
 * Executa o seed da conta demo de forma isolada e idempotente.
 * @param {object} [options]
 * @param {string} [options.controlDbDir] Pasta do praxis.db de controle
 * @param {string} [options.dataDir] Pasta base PRAXIS_DATA_DIR (onde fica users/<id>.db)
 * @param {string} [options.password] Senha da conta demo
 * @param {boolean} [options.reset] Se true, apaga e recria apenas o banco da conta demo
 * @param {string} [options.today] Data local YYYY-MM-DD (padrão: hoje em America/Fortaleza)
 * @param {boolean} [options.adopt] Se true, assume um usuário "demo" existente que ainda não é demo
 * @param {boolean} [options.dev] Se true e sem senha informada, usa a senha fixa de desenvolvimento
 */
export function seedDemoUser({
  controlDbDir,
  dataDir,
  password,
  reset = false,
  today = localToday(),
  adopt = false,
  dev = false,
} = {}) {
  const apiDir = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
  const resolvedControlDir = controlDbDir || process.env.PRAXIS_DB_DIR || apiDir;
  const resolvedDataDir = dataDir || process.env.PRAXIS_DATA_DIR || path.join(apiDir, 'data');

  const secret = String(password || process.env.PRAXIS_DEMO_PASSWORD || (dev ? DEFAULT_DEV_PASSWORD : '')).trim();
  if (secret.length < 10) {
    throw new Error('Defina PRAXIS_DEMO_PASSWORD com pelo menos 10 caracteres (ou use --dev para a senha fixa de desenvolvimento).');
  }

  const controlDbPath = resolveDbPath(resolvedControlDir);
  const controlDb = new Database(controlDbPath);
  controlDb.pragma('busy_timeout = 5000');

  let demoUser;
  try {
    demoUser = ensureDemoAccount(controlDb, { password: secret, reset, adopt });
  } finally {
    controlDb.close();
  }

  const usersDir = path.join(resolvedDataDir, 'users');
  fs.mkdirSync(usersDir, { recursive: true, mode: 0o700 });
  fs.chmodSync(usersDir, 0o700);
  const demoDbPath = path.join(usersDir, `${demoUser.id}.db`);

  if (reset) {
    for (const suffix of ['', '-wal', '-shm']) {
      fs.rmSync(demoDbPath + suffix, { force: true });
    }
  }

  const demoDb = new Database(demoDbPath);
  demoDb.pragma('busy_timeout = 5000');
  demoDb.pragma('journal_mode = WAL');
  try {
    fs.chmodSync(demoDbPath, 0o600);
    prepareDemoSchema(demoDb);
    populateDemoDatabase(demoDb, today);

    const summary = {
      user_id: demoUser.id,
      username: demoUser.username,
      display_name: DEMO_DISPLAY_NAME,
      is_demo: true,
      db_path: demoDbPath,
      reset: Boolean(reset),
      counts: {
        tasks: demoDb.prepare("SELECT COUNT(*) FROM tasks WHERE category != 'ideias'").pluck().get(),
        ideas: demoDb.prepare("SELECT COUNT(*) FROM tasks WHERE category = 'ideias'").pluck().get(),
        habits: demoDb.prepare("SELECT COUNT(*) FROM habits WHERE kind = 'simple'").pluck().get(),
        habit_logs: demoDb.prepare('SELECT COUNT(*) FROM habit_logs').pluck().get(),
        focus_sessions: demoDb.prepare('SELECT COUNT(*) FROM focus_sessions').pluck().get(),
        finance_accounts: demoDb.prepare('SELECT COUNT(*) FROM finance_accounts').pluck().get(),
        finance_transactions: demoDb.prepare('SELECT COUNT(*) FROM finance_transactions').pluck().get(),
        biz_clients: demoDb.prepare('SELECT COUNT(*) FROM biz_clients').pluck().get(),
        biz_deals: demoDb.prepare('SELECT COUNT(*) FROM biz_deals').pluck().get(),
        ops_monitors: demoDb.prepare('SELECT COUNT(*) FROM ops_monitors').pluck().get(),
        crm_accounts: demoDb.prepare('SELECT COUNT(*) FROM crm_accounts').pluck().get(),
        content_cards: demoDb.prepare('SELECT COUNT(*) FROM content_cards').pluck().get(),
        content_pending_approval: demoDb.prepare("SELECT COUNT(*) FROM content_cards WHERE stage = 'aprovacao'").pluck().get(),
        goals: demoDb.prepare('SELECT COUNT(*) FROM goals').pluck().get(),
        purchase_items: demoDb.prepare('SELECT COUNT(*) FROM purchase_items').pluck().get(),
      },
    };
    return summary;
  } finally {
    demoDb.close();
  }
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const reset = process.argv.includes('--reset');
  const adopt = process.argv.includes('--adopt');
  const dev = process.argv.includes('--dev');
  try {
    const result = seedDemoUser({ reset, adopt, dev });
    console.log(
      `[demo-seed] conta "${result.username}" (${result.user_id.slice(0, 8)}…) ${reset ? 'reinicializada' : 'pronta'} em ${result.db_path}`,
    );
    console.log(JSON.stringify(result.counts));
  } catch (error) {
    console.error(`[demo-seed] erro: ${error.message}`);
    process.exitCode = 1;
  }
}
