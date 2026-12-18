/**
 * Formatação, lista branca de campos, paginação e truncamento das respostas MCP (FROZEN §7, §8).
 */
import { fortalezaDay, shiftDay } from '../dayStreak.js';

export const MCP_TIMEZONE = 'America/Fortaleza';
export const MAX_TEXT_LENGTH = 2000;
export const MAX_LIST_LIMIT = 200;

export function createTruncator(parent = null) {
  let truncated = false;
  const mark = () => {
    truncated = true;
    if (parent) parent.mark();
  };
  return {
    mark,
    text(value, max = MAX_TEXT_LENGTH) {
      if (typeof value !== 'string') return value ?? null;
      if (value.length > max) {
        mark();
        return value.slice(0, max);
      }
      return value;
    },
    wasTruncated() {
      return truncated;
    },
  };
}

export function resolveLocalDate(services, now = () => Date.now(), explicitDate = null) {
  if (typeof explicitDate === 'string' && explicitDate.length === 10) return explicitDate;
  if (typeof services?.getLocalDateString === 'function') {
    return services.getLocalDateString(new Date(now()));
  }
  return fortalezaDay(new Date(now()));
}

export function paginateSlice(rows, { limit = MAX_LIST_LIMIT, offset = 0 } = {}) {
  const safeLimit = Math.min(MAX_LIST_LIMIT, Math.max(1, Number(limit) || MAX_LIST_LIMIT));
  const safeOffset = Math.max(0, Number(offset) || 0);
  const list = Array.isArray(rows) ? rows : [];
  const items = list.slice(safeOffset, safeOffset + safeLimit);
  const next_offset = safeOffset + safeLimit < list.length ? safeOffset + safeLimit : null;
  return { items, limit: safeLimit, offset: safeOffset, next_offset };
}

export function withDateMeta(payload, { date, truncated = false }) {
  return {
    ...payload,
    date,
    timezone: MCP_TIMEZONE,
    truncated: Boolean(truncated),
  };
}

export function projectTask(row, parentTrunc = null) {
  const tr = createTruncator(parentTrunc);
  const out = {
    id: row.id,
    title: tr.text(row.title ?? ''),
    description: tr.text(row.description ?? ''),
    date: row.date ?? null,
    time: row.time ?? null,
    status: row.status ?? 'pending',
    priority: row.priority ?? 'medium',
    category: row.category ?? null,
    category_emoji: row.category_emoji ?? null,
    category_label: row.category_label ?? null,
    duration_minutes: row.duration_minutes ?? null,
    goal_id: row.goal_id ?? null,
    recurrence: row.recurrence ?? 'none',
    recurrence_days: row.recurrence_days ?? '[]',
    day_outcome: row.day_outcome ?? null,
    day_outcome_date: row.day_outcome_date ?? null,
    day_outcome_reason: row.day_outcome_reason ?? null,
    completed_date: row.completed_date ?? null,
    checklist_total: Number(row.checklist_total ?? 0),
    checklist_done: Number(row.checklist_done ?? 0),
    created_date: row.created_date ?? null,
    updated_date: row.updated_date ?? null,
  };
  if (tr.wasTruncated()) out.truncated = true;
  return out;
}

export function projectHabit(row, parentTrunc = null) {
  const tr = createTruncator(parentTrunc);
  const out = {
    id: row.id,
    title: tr.text(row.title ?? ''),
    description: tr.text(row.description ?? ''),
    kind: row.kind ?? 'simple',
    status: row.status ?? 'active',
    frequency: row.frequency ?? 'daily',
    recurrence_days: row.recurrence_days ?? null,
    preferred_time: row.preferred_time ?? '',
    time_of_day: row.time_of_day ?? null,
    tracking_mode: row.tracking_mode ?? 'check',
    target_value: row.target_value ?? null,
    unit: row.unit ?? '',
    quick_increment: row.quick_increment ?? null,
    goal_id: row.goal_id ?? null,
    current_streak: row.current_streak ?? null,
    best_streak: row.best_streak ?? null,
    completed_today: Boolean(row.completed_today),
    skipped_today: Boolean(row.skipped_today),
    day_outcome: row.day_outcome ?? 'open',
    skip_reason: row.skip_reason ?? null,
    skip_note: row.skip_note ? tr.text(row.skip_note) : null,
    value_today: row.value_today ?? null,
    emoji: row.emoji ?? null,
  };
  if (row.parent_id) out.parent_id = row.parent_id;
  if (row.kind === 'compound') {
    out.children = Array.isArray(row.children)
      ? row.children.map((child) => projectHabit(child, tr))
      : [];
    out.completed_steps = Number(row.completed_steps ?? 0);
    out.skipped_steps = Number(row.skipped_steps ?? 0);
    out.total_steps = Number(row.total_steps ?? out.children.length);
  }
  if (row.tracking_mode === 'since') {
    if (row.since_date !== undefined) out.since_date = row.since_date;
    if (row.days_since !== undefined) out.days_since = row.days_since;
  }
  if (tr.wasTruncated()) out.truncated = true;
  return out;
}

export function projectGoal(row, parentTrunc = null) {
  const tr = createTruncator(parentTrunc);
  const out = {
    id: row.id,
    title: tr.text(row.title ?? ''),
    description: tr.text(row.description ?? ''),
    deadline: row.deadline ?? null,
    timeframe: row.timeframe ?? null,
    category: row.category ?? null,
    status: row.status ?? 'active',
    manual_progress: Number(row.manual_progress ?? 0),
    created_date: row.created_date ?? null,
  };
  if (tr.wasTruncated()) out.truncated = true;
  return out;
}

export function projectProject(row, parentTrunc = null) {
  const tr = createTruncator(parentTrunc);
  const out = {
    id: row.id,
    slug: row.slug,
    name: tr.text(row.name ?? ''),
    tagline: tr.text(row.tagline ?? ''),
    kind: row.kind ?? null,
    column: row.column ?? null,
    focus: row.focus ? 1 : 0,
    live: row.live ? 1 : 0,
    objective: tr.text(row.objective ?? ''),
    status_summary: tr.text(row.status_summary ?? ''),
    current_slice: tr.text(row.current_slice ?? ''),
    next_step: tr.text(row.next_step ?? ''),
    last_move_at: row.last_move_at ?? null,
    last_move_note: tr.text(row.last_move_note ?? ''),
    last_reviewed_at: row.last_reviewed_at ?? null,
    notes: tr.text(row.notes ?? ''),
    shipped_note: tr.text(row.shipped_note ?? ''),
    blocked_note: tr.text(row.blocked_note ?? ''),
    prod_url: row.prod_url ?? '',
    parent_slug: row.parent_slug ?? '',
    sort_order: row.sort_order ?? null,
    created_date: row.created_date ?? null,
    updated_date: row.updated_date ?? null,
  };
  if (tr.wasTruncated()) out.truncated = true;
  return out;
}

function projectSyncRow(row) {
  if (!row || typeof row !== 'object') return null;
  return {
    id: row.id ?? null,
    source: row.source ?? null,
    actor: row.actor ?? null,
    ok: row.ok !== undefined ? Boolean(row.ok) : null,
    created_at: row.created_at ?? null,
  };
}

function projectNextStep(nextStep, tr) {
  if (!nextStep) return null;
  if (typeof nextStep === 'string') return tr.text(nextStep);
  if (typeof nextStep === 'object') {
    const out = {};
    for (const key of ['kind', 'tone', 'title', 'detail', 'message', 'action', 'href']) {
      if (nextStep[key] !== undefined) {
        out[key] = typeof nextStep[key] === 'string' ? tr.text(nextStep[key]) : nextStep[key];
      }
    }
    return out;
  }
  return null;
}

export function projectFinanceOverview(raw, parentTrunc = null) {
  const tr = createTruncator(parentTrunc);
  const accounts = (Array.isArray(raw.accounts) ? raw.accounts : []).slice(0, MAX_LIST_LIMIT).map((acc) => ({
    id: acc.id,
    name: tr.text(acc.name ?? ''),
    kind: acc.kind ?? null,
    institution: tr.text(acc.institution ?? ''),
    entity: acc.entity ?? 'pf',
    is_operational: Boolean(acc.is_operational),
    status: acc.status ?? 'active',
    available: Number(acc.available ?? 0),
    available_as_of: acc.available_as_of ?? null,
    invested: Number(acc.invested ?? 0),
    invested_as_of: acc.invested_as_of ?? null,
    official_bill: acc.official_bill ?? null,
    projected_bill: acc.projected_bill ?? null,
  }));

  const cards_status = (Array.isArray(raw.cards_status) ? raw.cards_status : []).slice(0, MAX_LIST_LIMIT).map((card) => ({
    account_id: card.account_id ?? null,
    account_name: card.account_name ? tr.text(card.account_name) : null,
    institution: card.institution ? tr.text(card.institution) : null,
    bill_total: card.bill_total ?? null,
    bill_paid: card.bill_paid ?? null,
    bill_minimum: card.bill_minimum ?? null,
    bill_due: card.bill_due ?? null,
    limit_total: card.limit_total ?? null,
    limit_available: card.limit_available ?? null,
    card_situation: card.card_situation ?? null,
    bill_cycle_stale: Boolean(card.bill_cycle_stale),
    bank_updated_at: card.bank_updated_at ?? null,
  }));

  const debts = (Array.isArray(raw.debts) ? raw.debts : []).slice(0, MAX_LIST_LIMIT).map((debt) => ({
    id: debt.id,
    title: tr.text(debt.title ?? ''),
    kind: debt.kind ?? null,
    balance: Number(debt.balance ?? 0),
    due_date: debt.due_date ?? null,
    status: debt.status ?? null,
  }));

  const commitments_until_salary = (Array.isArray(raw.commitments_until_salary) ? raw.commitments_until_salary : [])
    .slice(0, MAX_LIST_LIMIT)
    .map((item) => ({
      kind: item.kind ?? null,
      id: item.id ?? null,
      name: tr.text(item.name ?? ''),
      amount: Number(item.amount ?? 0),
      due_date: item.due_date ?? null,
    }));

  const commitments_unknown_day = (Array.isArray(raw.commitments_unknown_day) ? raw.commitments_unknown_day : [])
    .slice(0, MAX_LIST_LIMIT)
    .map((item) => ({
      kind: item.kind ?? null,
      id: item.id ?? null,
      name: tr.text(item.name ?? ''),
      amount: Number(item.amount ?? 0),
    }));

  const month = raw.month
    ? {
        month: raw.month.month ?? null,
        from: raw.month.from ?? null,
        to: raw.month.to ?? null,
        total_out: Number(raw.month.total_out ?? 0),
        total_in: Number(raw.month.total_in ?? 0),
        off_budget_out: Number(raw.month.off_budget_out ?? 0),
        manual_out: Number(raw.month.manual_out ?? 0),
        manual_in: Number(raw.month.manual_in ?? 0),
        manual_tx_count: Number(raw.month.manual_tx_count ?? 0),
        budget_total: Number(raw.month.budget_total ?? 0),
        coverage: raw.month.coverage ?? null,
        categories: Array.isArray(raw.month.categories)
          ? raw.month.categories.slice(0, MAX_LIST_LIMIT).map((c) => ({
              category: c.category,
              spent: Number(c.spent ?? 0),
              limit: c.limit ?? null,
              pct: c.pct ?? null,
              tx_count: Number(c.tx_count ?? 0),
            }))
          : [],
        pending_card: raw.month.pending_card ?? null,
        entity: raw.month.entity ?? 'pf',
      }
    : null;

  return {
    today: raw.today ?? null,
    snapshot_label: tr.text(raw.snapshot_label ?? ''),
    entity: raw.entity ?? 'pf',
    caixa: Number(raw.caixa ?? 0),
    caixa_banco: Number(raw.caixa_banco ?? 0),
    manual_pending_out: Number(raw.manual_pending_out ?? 0),
    invested: Number(raw.invested ?? 0),
    patrimonio_liquido_curto: Number(raw.patrimonio_liquido_curto ?? 0),
    reserved_car: Number(raw.reserved_car ?? 0),
    reserved_live: Number(raw.reserved_live ?? 0),
    reserved: Number(raw.reserved ?? 0),
    livre: Number(raw.livre ?? 0),
    salary_day: raw.salary_day ?? null,
    next_salary_date: raw.next_salary_date ?? null,
    committed_until_salary: Number(raw.committed_until_salary ?? 0),
    commitments_until_salary,
    commitments_unknown_day,
    safe_to_spend: Number(raw.safe_to_spend ?? 0),
    bills_due_7d: Number(raw.bills_due_7d ?? 0),
    debts_total: Number(raw.debts_total ?? 0),
    cards_total: Number(raw.cards_total ?? 0),
    credit_available_total: Number(raw.credit_available_total ?? 0),
    bank_data_as_of: raw.bank_data_as_of ?? null,
    subscriptions_month: Number(raw.subscriptions_month ?? 0),
    work_month: Number(raw.work_month ?? 0),
    personal_month: Number(raw.personal_month ?? 0),
    installments_remaining: Number(raw.installments_remaining ?? 0),
    installments_month: Number(raw.installments_month ?? 0),
    installments_n: Number(raw.installments_n ?? 0),
    installments_last: raw.installments_last ?? null,
    pj_accounts_n: Number(raw.pj_accounts_n ?? 0),
    next_due: raw.next_due
      ? {
          id: raw.next_due.id,
          title: tr.text(raw.next_due.title ?? ''),
          amount: Number(raw.next_due.amount ?? 0),
          due_date: raw.next_due.due_date ?? null,
        }
      : null,
    next_step: projectNextStep(raw.next_step, tr),
    month,
    cards_status,
    debts,
    accounts,
    last_sync: projectSyncRow(raw.last_sync),
    last_midas_sync: projectSyncRow(raw.last_midas_sync),
  };
}

function projectBusinessDealCard(card, { includeFrente }, parentTrunc) {
  const tr = createTruncator(parentTrunc);
  const out = {
    id: card.id,
    slug: card.slug,
    title: tr.text(card.title ?? ''),
    type: card.type ?? null,
    category: card.category ?? null,
    stage: card.stage ?? null,
    client: card.client ? { id: card.client.id, slug: card.client.slug, name: tr.text(card.client.name ?? '') } : null,
    next_step: card.next_step ? tr.text(card.next_step) : null,
    next_step_due: card.next_step_due ?? null,
    followup_overdue: Boolean(card.followup_overdue),
    est_value_cents: card.est_value_cents ?? null,
    setup_total_cents: card.setup_total_cents ?? null,
    monthly_cents: card.monthly_cents ?? null,
    money_confirmed: Boolean(card.money_confirmed),
    updated_date: card.updated_date ?? null,
  };
  if (includeFrente && card.frente) {
    out.frente = {
      id: card.frente.id ?? null,
      slug: card.frente.slug ?? null,
      name: card.frente.name ? tr.text(card.frente.name) : null,
      column: card.frente.column ?? null,
    };
  }
  if (tr.wasTruncated()) out.truncated = true;
  return out;
}

export function projectBusinessOverview(raw, { includeFrente = false } = {}, parentTrunc = null) {
  const tr = createTruncator(parentTrunc);
  const clients = (raw.portfolio?.clients || []).slice(0, MAX_LIST_LIMIT).map((group) => ({
    client: group.client
      ? {
          id: group.client.id,
          slug: group.client.slug,
          name: tr.text(group.client.name ?? ''),
          kind: group.client.kind ?? null,
          status: group.client.status ?? null,
        }
      : null,
    deals: (group.deals || []).slice(0, MAX_LIST_LIMIT).map((d) => projectBusinessDealCard(d, { includeFrente }, tr)),
  }));

  const own = (raw.portfolio?.own || []).slice(0, MAX_LIST_LIMIT).map((d) => projectBusinessDealCard(d, { includeFrente }, tr));

  const opportunities = {
    potencial: (raw.opportunities?.potencial || []).slice(0, MAX_LIST_LIMIT).map((d) => projectBusinessDealCard(d, { includeFrente }, tr)),
    prospeccao: (raw.opportunities?.prospeccao || []).slice(0, MAX_LIST_LIMIT).map((d) => projectBusinessDealCard(d, { includeFrente }, tr)),
    negociacao: (raw.opportunities?.negociacao || []).slice(0, MAX_LIST_LIMIT).map((d) => projectBusinessDealCard(d, { includeFrente }, tr)),
  };

  return {
    generated_at: raw.generated_at ?? null,
    portfolio: { clients, own },
    opportunities,
    counts: {
      clients_active: Number(raw.counts?.clients_active ?? 0),
      deals_portfolio: Number(raw.counts?.deals_portfolio ?? 0),
      deals_opportunities: Number(raw.counts?.deals_opportunities ?? 0),
      followups_overdue: Number(raw.counts?.followups_overdue ?? 0),
      archived: Number(raw.counts?.archived ?? 0),
    },
  };
}

export function projectCrmRadar(radarRaw, goalsRaw, parentTrunc = null) {
  const tr = createTruncator(parentTrunc);
  const allAccounts = Array.isArray(radarRaw?.accounts) ? radarRaw.accounts : [];
  const page = paginateSlice(allAccounts, { limit: MAX_LIST_LIMIT, offset: 0 });
  const accounts = page.items.map((account) => ({
    id: account.id,
    name: tr.text(account.name ?? ''),
    action_status: account.action_status ?? null,
    freshness: account.freshness
      ? {
          state: account.freshness.state ?? null,
          last_purchase: account.freshness.last_purchase ?? null,
          months_since: account.freshness.months_since ?? null,
          buying_months: account.freshness.buying_months ?? null,
          at_stake_cents: account.freshness.at_stake_cents ?? null,
        }
      : null,
  }));

  const months = (Array.isArray(goalsRaw?.months) ? goalsRaw.months : []).map((m) => {
    const itemTr = createTruncator(tr);
    const out = {
      period: m.period,
      target_cents: m.target_cents ?? null,
      stretch_cents: m.stretch_cents ?? null,
      achieved_cents: m.achieved_cents ?? null,
      percent_100: m.percent_100 ?? null,
      percent_110: m.percent_110 ?? null,
      remaining_cents: m.remaining_cents ?? null,
      source_note: m.source_note ? itemTr.text(m.source_note) : null,
      positivity: m.positivity ?? null,
    };
    if (itemTr.wasTruncated()) out.truncated = true;
    return out;
  });

  return {
    accounts,
    missing_months: Array.isArray(radarRaw?.missing_months) ? [...radarRaw.missing_months] : [],
    goals: { months },
    limit: page.limit,
    next_offset: page.next_offset,
  };
}

export function projectGovernance(raw, parentTrunc = null) {
  const tr = createTruncator(parentTrunc);
  const pending_approvals = (Array.isArray(raw.pending_approvals) ? raw.pending_approvals : [])
    .slice(0, MAX_LIST_LIMIT)
    .map((item) => {
      const itemTr = createTruncator(tr);
      const out = {
        domain: item.domain,
        id: item.id,
        title: itemTr.text(item.title ?? ''),
        stage: item.stage ?? null,
        href: item.href ?? null,
      };
      if (itemTr.wasTruncated()) out.truncated = true;
      return out;
    });

  const recent_activity = (Array.isArray(raw.recent_activity) ? raw.recent_activity : [])
    .slice(0, MAX_LIST_LIMIT)
    .map((ev) => {
      const itemTr = createTruncator(tr);
      const out = {
        id: ev.id,
        domain: ev.domain,
        actor: ev.actor ?? 'sistema',
        summary: itemTr.text(ev.summary ?? ''),
        at: ev.at ?? null,
        href: ev.href ?? null,
      };
      if (itemTr.wasTruncated()) out.truncated = true;
      return out;
    });

  const actors = (Array.isArray(raw.actors) ? raw.actors : []).map((a) => ({
    id: a.id,
    label: a.label,
    domains: Array.isArray(a.domains) ? [...a.domains] : [],
  }));

  return {
    account: {
      is_legacy: Boolean(raw.account?.is_legacy),
    },
    pending_approvals,
    recent_activity,
    actors,
    unchecked_domains: Array.isArray(raw.unchecked_domains) ? [...raw.unchecked_domains] : [],
  };
}

export function projectHabitLog(row, parentTrunc = null) {
  const tr = createTruncator(parentTrunc);
  const out = {
    id: row.id,
    habit_id: row.habit_id,
    date: row.date,
    completed: Number(row.completed ?? 0),
    value: row.value ?? null,
    outcome: row.outcome ?? null,
    skip_reason: row.skip_reason ?? null,
    note: tr.text(row.note ?? ''),
    created_date: row.created_date ?? null,
  };
  if (tr.wasTruncated()) out.truncated = true;
  return out;
}

export function projectCapture(row, parentTrunc = null) {
  const tr = createTruncator(parentTrunc);
  const out = {
    capture_id: row.capture_id,
    id: row.id,
    text: tr.text(row.text ?? ''),
    status: row.status ?? 'transcribed',
    source: row.source ?? 'mcp',
  };
  if (tr.wasTruncated()) out.truncated = true;
  return out;
}

export function projectPurchase(row, parentTrunc = null) {
  const tr = createTruncator(parentTrunc);
  const out = {
    id: row.id,
    title: tr.text(row.title ?? ''),
    notes: tr.text(row.notes ?? ''),
    horizon: row.horizon ?? 'medium',
    status: row.status ?? 'want',
    price_estimate: tr.text(row.price_estimate ?? ''),
    url: row.url ?? '',
    sort_order: row.sort_order ?? null,
    created_date: row.created_date ?? null,
    updated_date: row.updated_date ?? null,
  };
  if (tr.wasTruncated()) out.truncated = true;
  return out;
}

export function projectBusinessEvent(row, parentTrunc = null) {
  const tr = createTruncator(parentTrunc);
  const out = {
    id: row.id,
    entity_type: row.entity_type,
    entity_id: row.entity_id,
    kind: row.kind,
    summary: tr.text(row.summary ?? ''),
    actor: row.actor,
    date: row.date,
    created_at: row.created_at ?? null,
  };
  if (tr.wasTruncated()) out.truncated = true;
  return out;
}

/** Devolve os 7 dias (segunda a domingo) da semana ISO de uma data AAAA-MM-DD. */
export function weekDaysFor(dateStr) {
  const [y, m, d] = String(dateStr).split('-').map(Number);
  const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  const offsetToMonday = dow === 0 ? -6 : 1 - dow;
  const start = shiftDay(dateStr, offsetToMonday);
  const days = [];
  for (let i = 0; i < 7; i += 1) days.push(shiftDay(start, i));
  return { from: days[0], to: days[6], days };
}

export function projectFocusSession(row, parentTrunc = null) {
  const tr = createTruncator(parentTrunc);
  const out = {
    id: row.id,
    task_id: row.task_id ?? null,
    task_title: row.task_title ? tr.text(row.task_title) : null,
    date: row.date ?? null,
    duration_seconds: Number(row.duration_seconds ?? 0),
    created_date: row.created_date ?? null,
  };
  if (tr.wasTruncated()) out.truncated = true;
  return out;
}

export function projectFinanceMonthSummary(raw) {
  if (!raw || typeof raw !== 'object') return null;
  return {
    month: raw.month ?? null,
    from: raw.from ?? null,
    to: raw.to ?? null,
    entity: raw.entity ?? 'pf',
    total_out: Number(raw.total_out ?? 0),
    total_in: Number(raw.total_in ?? 0),
    off_budget_out: Number(raw.off_budget_out ?? 0),
    manual_out: Number(raw.manual_out ?? 0),
    manual_in: Number(raw.manual_in ?? 0),
    manual_tx_count: Number(raw.manual_tx_count ?? 0),
    budget_total: Number(raw.budget_total ?? 0),
    coverage: raw.coverage ?? null,
    categories: Array.isArray(raw.categories)
      ? raw.categories.slice(0, MAX_LIST_LIMIT).map((c) => ({
          category: c.category,
          spent: Number(c.spent ?? 0),
          limit: c.limit ?? null,
          pct: c.pct ?? null,
          tx_count: Number(c.tx_count ?? 0),
        }))
      : [],
    pending_card: raw.pending_card ?? null,
  };
}

export function projectFinanceTransaction(row, parentTrunc = null) {
  const tr = createTruncator(parentTrunc);
  const out = {
    id: row.id,
    account_id: row.account_id ?? null,
    posted_on: row.posted_on ?? null,
    amount: Number(row.amount ?? 0),
    direction: row.direction ?? null,
    merchant: tr.text(row.merchant ?? ''),
    category: row.category ?? 'Outros',
    source: row.source ?? null,
    note: tr.text(row.note ?? ''),
    created_at: row.created_at ?? null,
  };
  if (tr.wasTruncated()) out.truncated = true;
  return out;
}

export function projectBusinessClient(row, parentTrunc = null) {
  const tr = createTruncator(parentTrunc);
  const out = {
    id: row.id,
    slug: row.slug,
    name: tr.text(row.name ?? ''),
    kind: row.kind ?? null,
    status: row.status ?? null,
    contact_name: row.contact_name ? tr.text(row.contact_name) : null,
    contact_channel: row.contact_channel ? tr.text(row.contact_channel) : null,
    origin: row.origin ? tr.text(row.origin) : null,
    notes: row.notes ? tr.text(row.notes) : null,
    revision: Number(row.revision ?? 0),
    created_date: row.created_date ?? null,
    updated_date: row.updated_date ?? null,
  };
  if (tr.wasTruncated()) out.truncated = true;
  return out;
}

export function projectBusinessDeal(row, parentTrunc = null) {
  const tr = createTruncator(parentTrunc);
  // Lista branca explícita: nunca expõe repo_path nem caminhos locais da máquina.
  const out = {
    id: row.id,
    slug: row.slug,
    client_id: row.client_id ?? null,
    title: tr.text(row.title ?? ''),
    type: row.type ?? null,
    category: row.category ?? null,
    stage: row.stage ?? null,
    frente_slug: row.frente_slug ?? null,
    scope_summary: row.scope_summary ? tr.text(row.scope_summary) : null,
    next_step: row.next_step ? tr.text(row.next_step) : null,
    next_step_due: row.next_step_due ?? null,
    est_value_cents: row.est_value_cents ?? null,
    setup_total_cents: row.setup_total_cents ?? null,
    monthly_cents: row.monthly_cents ?? null,
    money_confirmed: Boolean(row.money_confirmed),
    prod_url: row.prod_url ?? null,
    doc_url: row.doc_url ?? null,
    revision: Number(row.revision ?? 0),
    created_date: row.created_date ?? null,
    updated_date: row.updated_date ?? null,
  };
  if (tr.wasTruncated()) out.truncated = true;
  return out;
}

export function projectContentCard(row, parentTrunc = null) {
  const tr = createTruncator(parentTrunc);
  const out = {
    id: row.id,
    title: tr.text(row.title ?? ''),
    profile: row.profile ?? null,
    format: row.format ?? null,
    origin: row.origin ?? null,
    stage: row.stage ?? null,
    owner: row.owner ?? null,
    target_date: row.target_date ?? null,
    reference_url: row.reference_url ?? null,
    script_text: row.script_text ? tr.text(row.script_text) : null,
    script_url: row.script_url ?? null,
    produced_url: row.produced_url ?? null,
    published_url: row.published_url ?? null,
    published_at: row.published_at ?? null,
    revision: Number(row.revision ?? 0),
    created_at: row.created_at ?? null,
    updated_at: row.updated_at ?? null,
  };
  if (tr.wasTruncated()) out.truncated = true;
  return out;
}
