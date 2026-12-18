/**
 * Implementação das 10 ferramentas de leitura da V1 do MCP (FROZEN §7, §8).
 */
import { z } from 'zod';
import { MCP_ACTOR } from '../../../services/business/actor.js';
import { CLIENT_STATUSES, DEAL_TYPES, STAGES as BUSINESS_STAGES } from '../../../services/business/rules.js';
import { FORMATS, ORIGINS, OWNERS, PROFILES, STAGES as CONTENT_STAGES } from '../../contentVocabulary.js';
import { shiftDay } from '../../dayStreak.js';
import { isHabitDueOnDate } from '../../weeklyInsights.js';
import {
  EMPTY_STRICT_SCHEMA,
  categorySchema,
  dateKeySchema,
  entityIdSchema,
  monthKeySchema,
} from '../schemas.js';
import {
  MAX_LIST_LIMIT,
  createTruncator,
  paginateSlice,
  projectBusinessClient,
  projectBusinessDeal,
  projectBusinessOverview,
  projectContentCard,
  projectCrmRadar,
  projectFinanceMonthSummary,
  projectFinanceOverview,
  projectFinanceTransaction,
  projectFocusSession,
  projectGoal,
  projectGovernance,
  projectHabit,
  projectProject,
  projectPurchase,
  projectTask,
  resolveLocalDate,
  weekDaysFor,
  withDateMeta,
} from '../format.js';

const CLOSED_TASK_STATUSES = new Set(['completed', 'done', 'cancelled']);
const DONE_TASK_STATUSES = new Set(['completed', 'done']);
const ROUTINE_REVIEW_SOURCES = Object.freeze(['habits', 'focus', 'tasks', 'wellness', 'xp', 'goals']);

function unwrapEnvelope(result) {
  if (result && typeof result === 'object' && 'status' in result && 'body' in result) {
    if (result.status >= 400) {
      const err = new Error(result.body?.error || 'Erro ao consultar serviço.');
      err.status = result.status;
      err.code = result.body?.code || 'service_error';
      err.envelope = result;
      throw err;
    }
    return result.body;
  }
  return result;
}

function collectPendingHabits(tree, dateStr, trunc) {
  const pending = [];
  for (const habit of tree || []) {
    if (habit.kind === 'compound') {
      for (const step of habit.children || []) {
        if (isHabitDueOnDate(step, dateStr) && step.day_outcome === 'open') {
          pending.push({
            ...projectHabit(step, trunc),
            parent_title: trunc.text(habit.title ?? ''),
          });
        }
      }
      continue;
    }
    if (isHabitDueOnDate(habit, dateStr) && habit.day_outcome === 'open') {
      pending.push(projectHabit(habit, trunc));
    }
  }
  return pending.slice(0, MAX_LIST_LIMIT);
}

function buildHabitWeekGrid(habit, weekDays, logIndex) {
  return weekDays.map((day) => {
    const log = logIndex.get(`${habit.id}::${day}`) || null;
    const outcome = log
      ? (log.outcome === 'skipped' ? 'skipped' : (log.outcome === 'done' || Number(log.completed) === 1 ? 'done' : 'open'))
      : 'open';
    return {
      date: day,
      due: isHabitDueOnDate(habit, day),
      outcome,
      value: log?.value ?? null,
    };
  });
}

function attachHabitWeekGrid(projected, rawHabit, weekDays, logIndex) {
  const out = { ...projected };
  if (rawHabit.kind === 'compound' && Array.isArray(out.children)) {
    const rawChildren = Array.isArray(rawHabit.children) ? rawHabit.children : [];
    out.children = out.children.map((child, idx) =>
      attachHabitWeekGrid(child, rawChildren[idx] || child, weekDays, logIndex),
    );
    out.week_grid = weekDays.map((day) => {
      const dueSteps = out.children.filter((c) => c.week_grid?.find((g) => g.date === day)?.due);
      if (dueSteps.length === 0) return { date: day, due: false, outcome: 'open', value: null };
      const allResolved = dueSteps.every((c) => {
        const cell = c.week_grid?.find((g) => g.date === day);
        return cell && (cell.outcome === 'done' || cell.outcome === 'skipped');
      });
      return { date: day, due: true, outcome: allResolved ? 'done' : 'open', value: null };
    });
    return out;
  }
  out.week_grid = buildHabitWeekGrid(rawHabit, weekDays, logIndex);
  return out;
}

function collectHabitsDueOnDate(tree, dateStr, logIndex, trunc) {
  const list = [];
  for (const habit of tree || []) {
    if (habit.kind === 'compound') {
      for (const step of habit.children || []) {
        if (!isHabitDueOnDate(step, dateStr)) continue;
        const log = logIndex.get(`${step.id}::${dateStr}`) || null;
        const outcome = log
          ? (log.outcome === 'skipped' ? 'skipped' : (log.outcome === 'done' || Number(log.completed) === 1 ? 'done' : 'open'))
          : 'open';
        list.push({
          id: step.id,
          title: trunc.text(step.title ?? ''),
          parent_title: trunc.text(habit.title ?? ''),
          preferred_time: step.preferred_time ?? '',
          outcome,
        });
      }
      continue;
    }
    if (!isHabitDueOnDate(habit, dateStr)) continue;
    const log = logIndex.get(`${habit.id}::${dateStr}`) || null;
    const outcome = log
      ? (log.outcome === 'skipped' ? 'skipped' : (log.outcome === 'done' || Number(log.completed) === 1 ? 'done' : 'open'))
      : 'open';
    list.push({
      id: habit.id,
      title: trunc.text(habit.title ?? ''),
      preferred_time: habit.preferred_time ?? '',
      outcome,
    });
  }
  return list.slice(0, MAX_LIST_LIMIT);
}

export const READ_TOOLS_IMPL = Object.freeze({
  'praxis.today.summary': {
    inputSchema: z.object({
      date: dateKeySchema.optional(),
    }).strict(),
    handler: async (args, { services, now }) => {
      const targetDate = resolveLocalDate(services, now, args.date);
      const [rawTasks, habitsEnvelope, focusRows] = await Promise.all([
        services.tasks.list({ include_overdue: '1', today: targetDate, limit: MAX_LIST_LIMIT }),
        services.habits.list({ status: 'active', date: targetDate }),
        services.focus.daily(targetDate),
      ]);

      const trunc = createTruncator();
      const nonIdeaTasks = (Array.isArray(rawTasks) ? rawTasks : []).filter((t) => t.category !== 'ideias');
      const overdue = nonIdeaTasks
        .filter((t) => !CLOSED_TASK_STATUSES.has(t.status) && Boolean(t.date) && String(t.date).slice(0, 10) < targetDate)
        .slice(0, MAX_LIST_LIMIT)
        .map((t) => projectTask(t, trunc));
      const todayTasks = nonIdeaTasks
        .filter((t) => {
          const taskDate = t.date ? String(t.date).slice(0, 10) : null;
          const doneDate = t.completed_date ? String(t.completed_date).slice(0, 10) : null;
          return taskDate === targetDate || (DONE_TASK_STATUSES.has(t.status) && doneDate === targetDate);
        })
        .slice(0, MAX_LIST_LIMIT)
        .map((t) => projectTask(t, trunc));

      const habitTree = unwrapEnvelope(habitsEnvelope);
      const pending_habits = collectPendingHabits(habitTree, targetDate, trunc);

      const focusMatch = (Array.isArray(focusRows) ? focusRows : []).find((row) => row.date === targetDate)
        || (Array.isArray(focusRows) && focusRows.length === 1 ? focusRows[0] : null);
      const focus = {
        sessions: Number(focusMatch?.sessions ?? 0),
        total_seconds: Number(focusMatch?.total_seconds ?? 0),
      };

      return withDateMeta(
        {
          tasks: {
            today: todayTasks,
            overdue,
          },
          pending_habits,
          focus,
        },
        { date: targetDate, truncated: trunc.wasTruncated() },
      );
    },
  },

  'praxis.tasks.list': {
    inputSchema: z.object({
      date: dateKeySchema.optional(),
      status: z.enum(['pending', 'in_progress', 'completed', 'done', 'cancelled']).optional(),
      category: categorySchema.optional(),
      limit: z.number().int().min(1).max(MAX_LIST_LIMIT).optional(),
      offset: z.number().int().min(0).max(1_000_000).optional(),
      include_overdue: z.boolean().optional(),
    }).strict(),
    handler: async (args, { services, now }) => {
      const targetDate = resolveLocalDate(services, now, args.date);
      const limit = args.limit ?? 100;
      const offset = args.offset ?? 0;
      const includeOverdue = Boolean(args.include_overdue);

      const query = {
        ...(args.date !== undefined ? { date: args.date } : {}),
        ...(args.status !== undefined ? { status: args.status } : {}),
        ...(args.category !== undefined ? { category: args.category } : {}),
      };

      let sliced;
      let next_offset;
      if (includeOverdue) {
        const merged = await services.tasks.list({
          ...query,
          include_overdue: '1',
          today: targetDate,
          limit: MAX_LIST_LIMIT,
          offset: 0,
        });
        const page = paginateSlice(merged, { limit, offset });
        sliced = page.items;
        next_offset = page.next_offset;
      } else {
        const rows = await services.tasks.list({
          ...query,
          limit: limit + 1,
          offset,
        });
        const list = Array.isArray(rows) ? rows : [];
        if (list.length > limit) {
          sliced = list.slice(0, limit);
          next_offset = offset + limit;
        } else {
          sliced = list;
          next_offset = null;
        }
      }

      const trunc = createTruncator();
      const items = sliced.map((row) => projectTask(row, trunc));
      return withDateMeta(
        { items, limit, offset, next_offset },
        { date: targetDate, truncated: trunc.wasTruncated() },
      );
    },
  },

  'praxis.habits.list': {
    inputSchema: z.object({
      status: z.enum(['active', 'paused', 'archived', 'all']).optional(),
      date: dateKeySchema.optional(),
      include_week_grid: z.boolean().optional(),
    }).strict(),
    handler: async (args, { services, now }) => {
      const targetDate = resolveLocalDate(services, now, args.date);
      const includeWeekGrid = args.include_week_grid !== false;
      const week = weekDaysFor(targetDate);
      const [envelope, weekLogs] = await Promise.all([
        services.habits.list({
          status: args.status ?? 'active',
          date: targetDate,
        }),
        includeWeekGrid && typeof services.habitLogs?.list === 'function'
          ? services.habitLogs.list({ from: week.from, to: week.to })
          : Promise.resolve([]),
      ]);
      const rows = unwrapEnvelope(envelope);
      const page = paginateSlice(rows, { limit: MAX_LIST_LIMIT, offset: 0 });
      const logIndex = new Map();
      for (const log of Array.isArray(weekLogs) ? weekLogs : []) {
        logIndex.set(`${log.habit_id}::${log.date}`, log);
      }
      const trunc = createTruncator();
      const items = page.items.map((row) => {
        const projected = projectHabit(row, trunc);
        return includeWeekGrid ? attachHabitWeekGrid(projected, row, week.days, logIndex) : projected;
      });
      return withDateMeta(
        {
          items,
          ...(includeWeekGrid ? { week } : {}),
          limit: page.limit,
          next_offset: page.next_offset,
        },
        { date: targetDate, truncated: trunc.wasTruncated() },
      );
    },
  },

  'praxis.goals.list': {
    inputSchema: EMPTY_STRICT_SCHEMA,
    handler: async (_args, { services, now }) => {
      const targetDate = resolveLocalDate(services, now);
      const rows = await services.goals.list();
      const page = paginateSlice(rows, { limit: MAX_LIST_LIMIT, offset: 0 });
      const trunc = createTruncator();
      const items = page.items.map((row) => projectGoal(row, trunc));
      return withDateMeta(
        { items, limit: page.limit, next_offset: page.next_offset },
        { date: targetDate, truncated: trunc.wasTruncated() },
      );
    },
  },

  'praxis.projects.list': {
    inputSchema: EMPTY_STRICT_SCHEMA,
    handler: async (_args, { services, now }) => {
      const targetDate = resolveLocalDate(services, now);
      const rows = await services.projects.list();
      const page = paginateSlice(rows, { limit: MAX_LIST_LIMIT, offset: 0 });
      const trunc = createTruncator();
      const items = page.items.map((row) => projectProject(row, trunc));
      return withDateMeta(
        { items, limit: page.limit, next_offset: page.next_offset },
        { date: targetDate, truncated: trunc.wasTruncated() },
      );
    },
  },

  'praxis.review.summary': {
    inputSchema: z.object({
      period: z.enum(['week', 'month']).optional(),
      date: dateKeySchema.optional(),
      source: z.enum(['habits', 'focus', 'tasks', 'wellness', 'xp', 'goals', 'crm', 'business']).optional(),
    }).strict(),
    handler: async (args, { services, scopes, auth, now }) => {
      const today = resolveLocalDate(services, now);
      const targetDate = args.date ?? today;
      const period = args.period ?? 'week';
      const granted = new Set(scopes || []);
      const isOwner = Boolean(auth?.user?.legacy_owner);

      const allowedBlocks = new Set(ROUTINE_REVIEW_SOURCES);
      if (granted.has('crm:read') && isOwner) allowedBlocks.add('crm');
      if (granted.has('business:read')) allowedBlocks.add('business');

      if (args.source && !allowedBlocks.has(args.source)) {
        const missingScope = args.source === 'crm' ? 'crm:read' : 'business:read';
        const err = new Error(
          args.source === 'crm' && !isOwner
            ? 'Bloco de CRM restrito à conta titular.'
            : `Escopo ${missingScope} necessário para o bloco ${args.source}.`,
        );
        err.status = 403;
        err.code = 'insufficient_scope';
        throw err;
      }

      const raw = await services.reviewSummary({
        period,
        date: targetDate,
        source: args.source,
        today,
      });

      const filteredBlocks = {};
      for (const [key, value] of Object.entries(raw?.blocks || {})) {
        if (key === 'content') continue;
        if (!allowedBlocks.has(key)) continue;
        filteredBlocks[key] = value;
      }

      return withDateMeta(
        {
          period: raw?.period ?? period,
          current: raw?.current ?? null,
          previous: raw?.previous ?? null,
          blocks: filteredBlocks,
        },
        { date: targetDate, truncated: false },
      );
    },
  },

  'praxis.finance.overview': {
    inputSchema: EMPTY_STRICT_SCHEMA,
    handler: async (_args, { services, now }) => {
      const today = resolveLocalDate(services, now);
      const raw = await services.financeReads.getOverview({ today });
      const trunc = createTruncator();
      const projected = projectFinanceOverview(raw || {}, trunc);
      return withDateMeta(projected, { date: projected.today || today, truncated: trunc.wasTruncated() });
    },
  },

  'praxis.business.overview': {
    inputSchema: EMPTY_STRICT_SCHEMA,
    handler: async (_args, { services, scopes, now }) => {
      const today = resolveLocalDate(services, now);
      const raw = await services.business.overview();
      const trunc = createTruncator();
      const includeFrente = Array.isArray(scopes) && scopes.includes('routine:read');
      const projected = projectBusinessOverview(raw || {}, { includeFrente }, trunc);
      return withDateMeta(projected, { date: today, truncated: trunc.wasTruncated() });
    },
  },

  'praxis.crm.radar': {
    inputSchema: z.object({
      months: z.number().int().min(1).max(13).optional(),
    }).strict(),
    handler: async (args, { services, auth, now }) => {
      if (!auth?.user?.legacy_owner) {
        const err = new Error('Ferramenta restrita à conta titular.');
        err.status = 403;
        err.code = 'insufficient_scope';
        throw err;
      }
      const today = resolveLocalDate(services, now);
      const monthsStr = String(args.months ?? 6);
      const [radarRaw, goalsRaw] = await Promise.all([
        services.crmReads.radar(),
        services.crmReads.goals(monthsStr),
      ]);
      const trunc = createTruncator();
      const projected = projectCrmRadar(radarRaw || {}, goalsRaw || {}, trunc);
      return withDateMeta(projected, { date: radarRaw?.today || today, truncated: trunc.wasTruncated() });
    },
  },

  'praxis.agenda.read': {
    inputSchema: z.object({
      period: z.enum(['today', 'week']).optional(),
      date: dateKeySchema.optional(),
    }).strict(),
    handler: async (args, { services, now }) => {
      const targetDate = resolveLocalDate(services, now, args.date);
      const period = args.period ?? 'today';
      const week = weekDaysFor(targetDate);
      const dates = period === 'week' ? week.days : [targetDate];
      const range = { from: dates[0], to: dates[dates.length - 1] };

      const [rawTasks, habitsEnvelope, logsRaw, focusRows] = await Promise.all([
        services.tasks.list({ limit: MAX_LIST_LIMIT, offset: 0 }),
        services.habits.list({ status: 'active', date: targetDate }),
        typeof services.habitLogs?.list === 'function'
          ? services.habitLogs.list({ from: range.from, to: range.to })
          : Promise.resolve([]),
        period === 'today' ? services.focus.daily(targetDate) : services.focus.daily(null),
      ]);

      const trunc = createTruncator();
      const nonIdeaTasks = (Array.isArray(rawTasks) ? rawTasks : []).filter((t) => t.category !== 'ideias');
      const habitTree = unwrapEnvelope(habitsEnvelope);
      const logIndex = new Map();
      for (const log of Array.isArray(logsRaw) ? logsRaw : []) {
        logIndex.set(`${log.habit_id}::${log.date}`, log);
      }
      const focusByDate = new Map();
      for (const row of Array.isArray(focusRows) ? focusRows : []) {
        if (row?.date) focusByDate.set(row.date, row);
      }

      const overdue_tasks = nonIdeaTasks
        .filter((t) => !CLOSED_TASK_STATUSES.has(t.status) && Boolean(t.date) && String(t.date).slice(0, 10) < range.from)
        .slice(0, MAX_LIST_LIMIT)
        .map((t) => projectTask(t, trunc));

      const days = dates.map((day) => {
        const dayTasks = nonIdeaTasks
          .filter((t) => {
            const taskDate = t.date ? String(t.date).slice(0, 10) : null;
            const doneDate = t.completed_date ? String(t.completed_date).slice(0, 10) : null;
            return taskDate === day || (DONE_TASK_STATUSES.has(t.status) && doneDate === day);
          })
          .slice(0, MAX_LIST_LIMIT)
          .map((t) => projectTask(t, trunc));
        const focusRow = focusByDate.get(day);
        return {
          date: day,
          tasks: dayTasks,
          habits_due: collectHabitsDueOnDate(habitTree, day, logIndex, trunc),
          focus: {
            sessions: Number(focusRow?.sessions ?? 0),
            total_seconds: Number(focusRow?.total_seconds ?? 0),
          },
        };
      });

      return withDateMeta(
        { period, range, days, overdue_tasks },
        { date: targetDate, truncated: trunc.wasTruncated() },
      );
    },
  },

  'praxis.focus.summary': {
    inputSchema: z.object({
      date: dateKeySchema.optional(),
      days: z.number().int().min(1).max(90).optional(),
    }).strict(),
    handler: async (args, { services, now }) => {
      const targetDate = resolveLocalDate(services, now, args.date);
      const days = args.days ?? 7;
      const from = shiftDay(targetDate, -(days - 1));
      const to = targetDate;

      const [allDaily, recentRaw, statsRaw] = await Promise.all([
        services.focus.daily(null),
        services.focus.list(args.date ? { date: args.date } : {}),
        services.focus.stats(days),
      ]);

      const daily = (Array.isArray(allDaily) ? allDaily : [])
        .filter((row) => row?.date && row.date >= from && row.date <= to)
        .sort((a, b) => String(a.date).localeCompare(String(b.date)))
        .map((row) => ({
          date: row.date,
          sessions: Number(row.sessions ?? 0),
          total_seconds: Number(row.total_seconds ?? 0),
        }));

      const total_seconds = daily.reduce((sum, row) => sum + row.total_seconds, 0);
      const total_sessions = daily.reduce((sum, row) => sum + row.sessions, 0);

      const trunc = createTruncator();
      const recent_sessions = (Array.isArray(recentRaw) ? recentRaw : [])
        .filter((row) => !row.date || (row.date >= from && row.date <= to))
        .slice(0, 50)
        .map((row) => projectFocusSession(row, trunc));
      const by_task = (Array.isArray(statsRaw) ? statsRaw : []).slice(0, 20).map((row) => ({
        task_id: row.task_id ?? null,
        task_title: row.task_title ? trunc.text(row.task_title) : null,
        total_seconds: Number(row.total_seconds ?? 0),
        total_minutes: Number(row.total_minutes ?? Math.round(Number(row.total_seconds ?? 0) / 60)),
        sessions: Number(row.sessions ?? 0),
      }));

      return withDateMeta(
        {
          period_days: days,
          from,
          to,
          total_seconds,
          total_minutes: Math.round(total_seconds / 60),
          total_sessions,
          daily,
          by_task,
          recent_sessions,
        },
        { date: targetDate, truncated: trunc.wasTruncated() },
      );
    },
  },

  'praxis.ideas.list': {
    inputSchema: z.object({
      status: z.enum(['pending', 'in_progress', 'completed', 'done', 'cancelled']).optional(),
      limit: z.number().int().min(1).max(MAX_LIST_LIMIT).optional(),
      offset: z.number().int().min(0).max(1_000_000).optional(),
    }).strict(),
    handler: async (args, { services, now }) => {
      const targetDate = resolveLocalDate(services, now);
      const limit = args.limit ?? 100;
      const offset = args.offset ?? 0;
      const rows = await services.tasks.list({
        category: 'ideias',
        ...(args.status !== undefined ? { status: args.status } : {}),
        limit: limit + 1,
        offset,
      });
      const list = Array.isArray(rows) ? rows : [];
      const hasMore = list.length > limit;
      const sliced = hasMore ? list.slice(0, limit) : list;
      const trunc = createTruncator();
      const items = sliced.map((row) => projectTask(row, trunc));
      return withDateMeta(
        { items, limit, offset, next_offset: hasMore ? offset + limit : null },
        { date: targetDate, truncated: trunc.wasTruncated() },
      );
    },
  },

  'praxis.purchases.list': {
    inputSchema: z.object({
      status: z.enum(['want', 'bought', 'paused', 'all']).optional(),
      horizon: z.enum(['short', 'medium', 'long']).optional(),
      limit: z.number().int().min(1).max(MAX_LIST_LIMIT).optional(),
      offset: z.number().int().min(0).max(1_000_000).optional(),
    }).strict(),
    handler: async (args, { services, now }) => {
      const targetDate = resolveLocalDate(services, now);
      const rows = await services.purchases.list({
        ...(args.status !== undefined ? { status: args.status } : {}),
        ...(args.horizon !== undefined ? { horizon: args.horizon } : {}),
      });
      const page = paginateSlice(rows, { limit: args.limit ?? 100, offset: args.offset ?? 0 });
      const trunc = createTruncator();
      const items = page.items.map((row) => projectPurchase(row, trunc));
      return withDateMeta(
        { items, limit: page.limit, offset: page.offset, next_offset: page.next_offset },
        { date: targetDate, truncated: trunc.wasTruncated() },
      );
    },
  },

  'praxis.finance.month': {
    inputSchema: z.object({
      month: monthKeySchema.optional(),
      entity: z.enum(['pf', 'pj', 'all']).optional(),
      limit: z.number().int().min(1).max(MAX_LIST_LIMIT).optional(),
    }).strict(),
    handler: async (args, { services, now }) => {
      const today = resolveLocalDate(services, now);
      const entity = args.entity ?? 'pf';
      const summaryRaw = await services.financeReads.getMonthSummary({
        ...(args.month !== undefined ? { month: args.month } : {}),
        today,
        entity,
      });
      const txRows = await services.financeLedger.listTransactions({
        from: summaryRaw.from,
        to: summaryRaw.to,
        entity,
        limit: args.limit ?? 100,
      });
      const trunc = createTruncator();
      const summary = projectFinanceMonthSummary(summaryRaw);
      const transactions = (Array.isArray(txRows) ? txRows : [])
        .slice(0, args.limit ?? 100)
        .map((row) => projectFinanceTransaction(row, trunc));
      return withDateMeta(
        { summary, transactions },
        { date: today, truncated: trunc.wasTruncated() },
      );
    },
  },

  'praxis.business.clients.list': {
    inputSchema: z.object({
      status: z.enum(CLIENT_STATUSES).optional(),
      limit: z.number().int().min(1).max(MAX_LIST_LIMIT).optional(),
      offset: z.number().int().min(0).max(1_000_000).optional(),
    }).strict(),
    handler: async (args, { services, now }) => {
      const today = resolveLocalDate(services, now);
      const rows = await services.business.listClients(
        args.status !== undefined ? { status: args.status } : {},
      );
      const page = paginateSlice(rows, { limit: args.limit ?? 100, offset: args.offset ?? 0 });
      const trunc = createTruncator();
      const items = page.items.map((row) => projectBusinessClient(row, trunc));
      return withDateMeta(
        { items, limit: page.limit, offset: page.offset, next_offset: page.next_offset },
        { date: today, truncated: trunc.wasTruncated() },
      );
    },
  },

  'praxis.business.deals.list': {
    inputSchema: z.object({
      stage: z.enum(BUSINESS_STAGES).optional(),
      type: z.enum(DEAL_TYPES).optional(),
      client_id: entityIdSchema.optional(),
      limit: z.number().int().min(1).max(MAX_LIST_LIMIT).optional(),
      offset: z.number().int().min(0).max(1_000_000).optional(),
    }).strict(),
    handler: async (args, { services, now }) => {
      const today = resolveLocalDate(services, now);
      const rows = await services.business.listDeals({
        ...(args.stage !== undefined ? { stage: args.stage } : {}),
        ...(args.type !== undefined ? { type: args.type } : {}),
        ...(args.client_id !== undefined ? { client_id: args.client_id } : {}),
      });
      const page = paginateSlice(rows, { limit: args.limit ?? 100, offset: args.offset ?? 0 });
      const trunc = createTruncator();
      const items = page.items.map((row) => projectBusinessDeal(row, trunc));
      return withDateMeta(
        { items, limit: page.limit, offset: page.offset, next_offset: page.next_offset },
        { date: today, truncated: trunc.wasTruncated() },
      );
    },
  },

  'praxis.content.list': {
    inputSchema: z.object({
      profile: z.enum(PROFILES).optional(),
      format: z.enum(Object.keys(FORMATS)).optional(),
      owner: z.enum(Object.keys(OWNERS)).optional(),
      stage: z.enum(Object.keys(CONTENT_STAGES)).optional(),
      limit: z.number().int().min(1).max(MAX_LIST_LIMIT).optional(),
      offset: z.number().int().min(0).max(1_000_000).optional(),
    }).strict(),
    handler: async (args, { services, now }) => {
      const today = resolveLocalDate(services, now);
      const query = {};
      if (args.profile !== undefined) query.profile = args.profile;
      if (args.format !== undefined) query.format = args.format;
      if (args.owner !== undefined) query.owner = args.owner;
      if (args.stage !== undefined) query.stage = args.stage;
      const result = await services.content.list(query, MCP_ACTOR);
      const page = paginateSlice(result?.cards || [], { limit: args.limit ?? 100, offset: args.offset ?? 0 });
      const trunc = createTruncator();
      const items = page.items.map((row) => projectContentCard(row, trunc));
      return withDateMeta(
        { items, limit: page.limit, offset: page.offset, next_offset: page.next_offset },
        { date: today, truncated: trunc.wasTruncated() },
      );
    },
  },

  'praxis.governance.status': {
    inputSchema: EMPTY_STRICT_SCHEMA,
    handler: async (_args, { services, auth, ownerKey, now }) => {
      if (!auth?.user?.legacy_owner) {
        const err = new Error('Ferramenta restrita à conta titular.');
        err.status = 403;
        err.code = 'insufficient_scope';
        throw err;
      }
      const today = resolveLocalDate(services, now);
      const raw = await services.buildGovernanceSnapshot({
        owner: ownerKey,
        isDemo: Boolean(auth?.user?.is_demo),
      });
      const trunc = createTruncator();
      const projected = projectGovernance(raw || {}, trunc);
      return withDateMeta(projected, { date: today, truncated: trunc.wasTruncated() });
    },
  },
});
