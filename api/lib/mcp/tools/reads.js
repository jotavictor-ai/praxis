/**
 * Implementação das 10 ferramentas de leitura da V1 do MCP (FROZEN §7, §8).
 */
import { z } from 'zod';
import { isHabitDueOnDate } from '../../weeklyInsights.js';
import {
  EMPTY_STRICT_SCHEMA,
  categorySchema,
  dateKeySchema,
} from '../schemas.js';
import {
  MAX_LIST_LIMIT,
  createTruncator,
  paginateSlice,
  projectBusinessOverview,
  projectCrmRadar,
  projectFinanceOverview,
  projectGoal,
  projectGovernance,
  projectHabit,
  projectProject,
  projectTask,
  resolveLocalDate,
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
    }).strict(),
    handler: async (args, { services, now }) => {
      const targetDate = resolveLocalDate(services, now, args.date);
      const envelope = await services.habits.list({
        status: args.status ?? 'active',
        date: targetDate,
      });
      const rows = unwrapEnvelope(envelope);
      const page = paginateSlice(rows, { limit: MAX_LIST_LIMIT, offset: 0 });
      const trunc = createTruncator();
      const items = page.items.map((row) => projectHabit(row, trunc));
      return withDateMeta(
        { items, limit: page.limit, next_offset: page.next_offset },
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
    handler: async (args, { services, scopes, now }) => {
      const today = resolveLocalDate(services, now);
      const targetDate = args.date ?? today;
      const period = args.period ?? 'week';
      const granted = new Set(scopes || []);

      const allowedBlocks = new Set(ROUTINE_REVIEW_SOURCES);
      if (granted.has('crm:read')) allowedBlocks.add('crm');
      if (granted.has('business:read')) allowedBlocks.add('business');

      if (args.source && !allowedBlocks.has(args.source)) {
        const missingScope = args.source === 'crm' ? 'crm:read' : 'business:read';
        const err = new Error(`Escopo ${missingScope} necessário para o bloco ${args.source}.`);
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
    handler: async (args, { services, now }) => {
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
