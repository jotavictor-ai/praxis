/**
 * Implementação das 6 ferramentas de escrita da V1 do MCP (FROZEN §7, §8).
 */
import { z } from 'zod';
import { MCP_ACTOR } from '../../../services/business/actor.js';
import { FINANCE_CATEGORIES } from '../../../finance.js';
import { FORMATS, ORIGINS, PROFILES } from '../../contentVocabulary.js';
import { MAX_SESSION_SECONDS } from '../../focusLimits.js';
import {
  categorySchema,
  dateKeySchema,
  entityIdSchema,
  habitIdSchema,
  httpUrlSchema,
  timeHmSchema,
} from '../schemas.js';
import {
  createTruncator,
  projectBusinessEvent,
  projectCapture,
  projectContentCard,
  projectFinanceTransaction,
  projectFocusSession,
  projectGoal,
  projectHabit,
  projectHabitLog,
  projectPurchase,
  projectTask,
  resolveLocalDate,
  withDateMeta,
} from '../format.js';

function unwrapEnvelope(result) {
  if (result && typeof result === 'object' && 'status' in result && 'body' in result) {
    if (result.status >= 400) {
      const err = new Error(result.body?.error || 'Erro ao salvar registro.');
      err.status = result.status;
      err.code = result.body?.code || (result.status === 404 ? 'not_found' : result.status === 409 ? 'conflict' : 'invalid_input');
      err.envelope = result;
      throw err;
    }
    return result.body;
  }
  return result;
}

const recurrenceDaysSchema = z
  .array(z.number().int().min(0).max(6))
  .max(7)
  .refine((days) => new Set(days).size === days.length, 'Dias de recorrência repetidos');

export const WRITE_TOOLS_IMPL = Object.freeze({
  'praxis.tasks.create': {
    inputSchema: z.object({
      title: z.string().trim().min(1).max(500),
      description: z.string().max(20_000).optional(),
      date: dateKeySchema.optional(),
      time: timeHmSchema.optional(),
      priority: z.enum(['low', 'medium', 'high']).optional(),
      category: categorySchema.optional(),
      duration_minutes: z.number().int().min(1).max(1440).optional(),
      goal_id: entityIdSchema.optional(),
      recurrence: z.enum(['none', 'daily', 'weekly', 'monthly']).optional(),
      recurrence_days: recurrenceDaysSchema.optional(),
    }).strict(),
    handler: async (args, { services, now }) => {
      const today = resolveLocalDate(services, now, args.date);
      const payload = {
        title: args.title,
        ...(args.description !== undefined ? { description: args.description } : {}),
        ...(args.date !== undefined ? { date: args.date } : {}),
        ...(args.time !== undefined ? { time: args.time } : {}),
        ...(args.priority !== undefined ? { priority: args.priority } : {}),
        ...(args.category !== undefined ? { category: args.category } : {}),
        ...(args.duration_minutes !== undefined ? { duration_minutes: args.duration_minutes } : {}),
        ...(args.goal_id !== undefined ? { goal_id: args.goal_id } : {}),
        ...(args.recurrence !== undefined ? { recurrence: args.recurrence } : {}),
        ...(args.recurrence_days !== undefined ? { recurrence_days: args.recurrence_days } : {}),
        source: 'mcp',
      };

      const result = await services.tasks.create(payload);
      const trunc = createTruncator();

      // 409 de título aberto duplicado no mesmo dia -> sucesso com duplicate: true e tarefa existente
      if (result && result.status === 409 && result.body?.existing?.id) {
        let existingTask = null;
        if (typeof services.tasks.get === 'function') {
          const fetched = await services.tasks.get(result.body.existing.id);
          if (fetched && fetched.status === 200 && fetched.body) {
            existingTask = projectTask(fetched.body, trunc);
          }
        }
        if (!existingTask) {
          existingTask = {
            id: result.body.existing.id,
            title: trunc.text(result.body.existing.title ?? args.title),
          };
        }
        return withDateMeta(
          { task: existingTask, duplicate: true },
          { date: today, truncated: trunc.wasTruncated() },
        );
      }

      const body = unwrapEnvelope(result);
      const task = projectTask(body, trunc);
      return withDateMeta(
        {
          task,
          duplicate: false,
          xp_sync: body.xp_sync ?? null,
          next_occurrence: body.next_occurrence ?? null,
        },
        { date: today, truncated: trunc.wasTruncated() },
      );
    },
  },

  'praxis.tasks.set_status': {
    inputSchema: z.object({
      id: entityIdSchema,
      status: z.enum(['completed', 'pending', 'in_progress', 'not_today']),
      reason: z.enum(['time', 'energy', 'context', 'other']).optional(),
    }).strict().refine(
      (data) => data.reason === undefined || data.status === 'not_today',
      { message: 'reason só pode ser informado quando status for not_today', path: ['reason'] },
    ),
    handler: async (args, { services, now }) => {
      const today = resolveLocalDate(services, now);
      const result = args.status === 'not_today'
        ? await services.tasks.notToday(args.id, args.reason ? { reason: args.reason } : {})
        : await services.tasks.update(args.id, { status: args.status });

      const body = unwrapEnvelope(result);
      const trunc = createTruncator();
      const task = projectTask(body, trunc);
      return withDateMeta(
        {
          task,
          xp_sync: body.xp_sync ?? null,
          next_occurrence: body.next_occurrence ?? null,
        },
        { date: today, truncated: trunc.wasTruncated() },
      );
    },
  },

  'praxis.habits.log': {
    inputSchema: z.object({
      habit_id: habitIdSchema,
      date: dateKeySchema,
      outcome: z.enum(['done', 'skipped']),
      value: z.number().finite().min(0).max(1_000_000).optional(),
      skip_reason: z.enum(['time', 'energy', 'context', 'other']).optional(),
      note: z.string().max(280).optional(),
    }).strict(),
    handler: async (args, { services }) => {
      const payload = {
        habit_id: args.habit_id,
        date: args.date,
        outcome: args.outcome,
        ...(args.value !== undefined ? { value: args.value } : {}),
        ...(args.skip_reason !== undefined ? { skip_reason: args.skip_reason } : {}),
        ...(args.note !== undefined ? { note: args.note } : {}),
      };
      const body = unwrapEnvelope(await services.habitLogs.save(payload));
      const trunc = createTruncator();
      return withDateMeta(
        { log: projectHabitLog(body, trunc) },
        { date: args.date, truncated: trunc.wasTruncated() },
      );
    },
  },

  'praxis.captures.add_text': {
    inputSchema: z.object({
      text: z.string().trim().min(2).max(8000),
    }).strict(),
    handler: async (args, { services, now }) => {
      const today = resolveLocalDate(services, now);
      const result = await services.enqueueTextCapture({
        text: args.text,
        source: 'mcp',
      });
      if (!result || result.ok === false) {
        const err = new Error(result?.error || 'Não foi possível salvar a captura.');
        err.status = 400;
        err.code = result?.code || 'capture_failed';
        err.captureError = result;
        throw err;
      }
      const trunc = createTruncator();
      return withDateMeta(
        { capture: projectCapture(result, trunc) },
        { date: today, truncated: trunc.wasTruncated() },
      );
    },
  },

  'praxis.purchases.add': {
    inputSchema: z.object({
      title: z.string().trim().min(1).max(500),
      notes: z.string().max(4000).optional(),
      horizon: z.enum(['short', 'medium', 'long']).optional(),
      status: z.enum(['want', 'bought', 'paused']).optional(),
      price_estimate: z.string().max(100).optional(),
      url: httpUrlSchema.optional(),
    }).strict(),
    handler: async (args, { services, now }) => {
      const today = resolveLocalDate(services, now);
      const payload = {
        title: args.title,
        ...(args.notes !== undefined ? { notes: args.notes } : {}),
        ...(args.horizon !== undefined ? { horizon: args.horizon } : {}),
        ...(args.status !== undefined ? { status: args.status } : {}),
        ...(args.price_estimate !== undefined ? { price_estimate: args.price_estimate } : {}),
        ...(args.url !== undefined ? { url: args.url.trim() } : {}),
      };
      const created = await services.purchases.create(payload);
      const trunc = createTruncator();
      return withDateMeta(
        { item: projectPurchase(created, trunc) },
        { date: today, truncated: trunc.wasTruncated() },
      );
    },
  },

  'praxis.business.events.create': {
    inputSchema: z.object({
      entity_type: z.enum(['client', 'deal']),
      entity_id: entityIdSchema,
      kind: z.enum(['nota', 'entrega', 'decisao']),
      summary: z.string().trim().min(1).max(4000),
      date: dateKeySchema.optional(),
    }).strict(),
    handler: async (args, { services, now }) => {
      const today = resolveLocalDate(services, now, args.date);
      const payload = {
        entity_type: args.entity_type,
        entity_id: args.entity_id,
        kind: args.kind,
        summary: args.summary,
        ...(args.date !== undefined ? { date: args.date } : {}),
      };
      const created = await services.business.createEvent(payload, MCP_ACTOR);
      const trunc = createTruncator();
      const event = projectBusinessEvent(created, trunc);
      return withDateMeta(
        { event },
        { date: event.date || today, truncated: trunc.wasTruncated() },
      );
    },
  },

  'praxis.tasks.update': {
    inputSchema: z.object({
      id: entityIdSchema,
      title: z.string().trim().min(1).max(500).optional(),
      description: z.string().max(20_000).optional(),
      date: dateKeySchema.optional(),
      time: timeHmSchema.optional(),
      priority: z.enum(['low', 'medium', 'high']).optional(),
      category: categorySchema.optional(),
      duration_minutes: z.number().int().min(1).max(1440).optional(),
      goal_id: entityIdSchema.nullable().optional(),
      recurrence: z.enum(['none', 'daily', 'weekly', 'monthly']).optional(),
      recurrence_days: recurrenceDaysSchema.optional(),
    }).strict().refine(
      (data) => Object.keys(data).some((key) => key !== 'id' && data[key] !== undefined),
      { message: 'Informe pelo menos um campo para editar na tarefa.' },
    ),
    handler: async (args, { services, now }) => {
      const today = resolveLocalDate(services, now, args.date);
      const patch = {};
      for (const key of ['title', 'description', 'date', 'time', 'priority', 'category', 'duration_minutes', 'goal_id', 'recurrence', 'recurrence_days']) {
        if (args[key] !== undefined) patch[key] = args[key];
      }
      const body = unwrapEnvelope(await services.tasks.update(args.id, patch));
      const trunc = createTruncator();
      return withDateMeta(
        { task: projectTask(body, trunc) },
        { date: today, truncated: trunc.wasTruncated() },
      );
    },
  },

  'praxis.tasks.archive': {
    inputSchema: z.object({
      id: entityIdSchema,
    }).strict(),
    handler: async (args, { services, now }) => {
      const today = resolveLocalDate(services, now);
      const body = unwrapEnvelope(await services.tasks.update(args.id, { status: 'cancelled' }));
      const trunc = createTruncator();
      return withDateMeta(
        { task: projectTask(body, trunc), archived: true },
        { date: today, truncated: trunc.wasTruncated() },
      );
    },
  },

  'praxis.habits.create': {
    inputSchema: z.object({
      title: z.string().trim().min(1).max(200),
      description: z.string().max(2000).optional(),
      frequency: z.enum(['daily', 'weekly', 'weekdays', 'weekends', 'custom']).optional(),
      category: categorySchema.optional(),
      recurrence_days: recurrenceDaysSchema.optional(),
      preferred_time: timeHmSchema.optional(),
      tracking_mode: z.enum(['check', 'quantity', 'since']).optional(),
      target_value: z.number().finite().positive().max(1_000_000).optional(),
      unit: z.string().trim().max(40).optional(),
      quick_increment: z.number().finite().positive().max(1_000_000).optional(),
      since_date: dateKeySchema.optional(),
      goal_id: entityIdSchema.optional(),
      emoji: z.string().trim().max(16).optional(),
      allow_duplicate: z.boolean().optional(),
    }).strict(),
    handler: async (args, { services, now }) => {
      const today = resolveLocalDate(services, now);
      const payload = {
        title: args.title,
        source: 'mcp',
        ...(args.description !== undefined ? { description: args.description } : {}),
        ...(args.frequency !== undefined ? { frequency: args.frequency } : {}),
        ...(args.category !== undefined ? { category: args.category } : {}),
        ...(args.recurrence_days !== undefined ? { recurrence_days: args.recurrence_days } : {}),
        ...(args.preferred_time !== undefined ? { preferred_time: args.preferred_time } : {}),
        ...(args.tracking_mode !== undefined ? { tracking_mode: args.tracking_mode } : {}),
        ...(args.target_value !== undefined ? { target_value: args.target_value } : {}),
        ...(args.unit !== undefined ? { unit: args.unit } : {}),
        ...(args.quick_increment !== undefined ? { quick_increment: args.quick_increment } : {}),
        ...(args.since_date !== undefined ? { since_date: args.since_date } : {}),
        ...(args.goal_id !== undefined ? { goal_id: args.goal_id } : {}),
        ...(args.emoji !== undefined ? { emoji: args.emoji } : {}),
        ...(args.allow_duplicate === true ? { allow_duplicate: true } : {}),
      };
      const body = unwrapEnvelope(await services.habits.create(payload));
      const trunc = createTruncator();
      return withDateMeta(
        { habit: projectHabit(body, trunc) },
        { date: today, truncated: trunc.wasTruncated() },
      );
    },
  },

  'praxis.focus.log': {
    inputSchema: z.object({
      duration_seconds: z.number().int().min(1).max(MAX_SESSION_SECONDS),
      date: dateKeySchema.optional(),
      task_id: entityIdSchema.optional(),
      task_title: z.string().trim().min(1).max(300).optional(),
    }).strict(),
    handler: async (args, { services, now }) => {
      const targetDate = resolveLocalDate(services, now, args.date);
      const created = await services.focus.create({
        duration_seconds: args.duration_seconds,
        date: targetDate,
        ...(args.task_id !== undefined ? { task_id: args.task_id } : {}),
        ...(args.task_title !== undefined ? { task_title: args.task_title } : {}),
      });
      const trunc = createTruncator();
      return withDateMeta(
        { session: projectFocusSession(created, trunc) },
        { date: targetDate, truncated: trunc.wasTruncated() },
      );
    },
  },

  'praxis.goals.create': {
    inputSchema: z.object({
      title: z.string().trim().min(1).max(300),
      description: z.string().max(4000).optional(),
      deadline: dateKeySchema.nullable().optional(),
      timeframe: z.enum(['short', 'medium', 'long']).optional(),
      category: categorySchema.optional(),
      manual_progress: z.number().int().min(0).max(100).optional(),
    }).strict(),
    handler: async (args, { services, now }) => {
      const today = resolveLocalDate(services, now);
      const body = unwrapEnvelope(await services.goals.create({
        title: args.title,
        ...(args.description !== undefined ? { description: args.description } : {}),
        ...(args.deadline !== undefined ? { deadline: args.deadline } : {}),
        ...(args.timeframe !== undefined ? { timeframe: args.timeframe } : {}),
        ...(args.category !== undefined ? { category: args.category } : {}),
        ...(args.manual_progress !== undefined ? { manual_progress: args.manual_progress } : {}),
      }));
      const trunc = createTruncator();
      return withDateMeta(
        { goal: projectGoal(body.goal ?? body, trunc) },
        { date: today, truncated: trunc.wasTruncated() },
      );
    },
  },

  'praxis.goals.update': {
    inputSchema: z.object({
      id: entityIdSchema,
      title: z.string().trim().min(1).max(300).optional(),
      description: z.string().max(4000).optional(),
      deadline: dateKeySchema.nullable().optional(),
      timeframe: z.enum(['short', 'medium', 'long']).optional(),
      category: categorySchema.optional(),
      status: z.enum(['active', 'completed', 'paused', 'archived']).optional(),
      manual_progress: z.number().int().min(0).max(100).optional(),
    }).strict().refine(
      (data) => Object.keys(data).some((key) => key !== 'id' && data[key] !== undefined),
      { message: 'Informe pelo menos um campo para atualizar na meta.' },
    ),
    handler: async (args, { services, now }) => {
      const today = resolveLocalDate(services, now);
      const patch = {};
      for (const key of ['title', 'description', 'deadline', 'timeframe', 'category', 'status', 'manual_progress']) {
        if (args[key] !== undefined) patch[key] = args[key];
      }
      const body = unwrapEnvelope(await services.goals.update(args.id, patch));
      const trunc = createTruncator();
      return withDateMeta(
        { goal: projectGoal(body, trunc) },
        { date: today, truncated: trunc.wasTruncated() },
      );
    },
  },

  'praxis.ideas.add': {
    inputSchema: z.object({
      title: z.string().trim().min(1).max(500),
      description: z.string().max(20_000).optional(),
      priority: z.enum(['low', 'medium', 'high']).optional(),
      goal_id: entityIdSchema.optional(),
    }).strict(),
    handler: async (args, { services, now }) => {
      const today = resolveLocalDate(services, now);
      const result = await services.tasks.create({
        title: args.title,
        category: 'ideias',
        source: 'mcp',
        ...(args.description !== undefined ? { description: args.description } : {}),
        ...(args.priority !== undefined ? { priority: args.priority } : {}),
        ...(args.goal_id !== undefined ? { goal_id: args.goal_id } : {}),
      });
      const trunc = createTruncator();
      if (result && result.status === 409 && result.body?.existing?.id) {
        let existingIdea = null;
        if (typeof services.tasks.get === 'function') {
          const fetched = await services.tasks.get(result.body.existing.id);
          if (fetched && fetched.status === 200 && fetched.body) {
            existingIdea = projectTask(fetched.body, trunc);
          }
        }
        if (!existingIdea) {
          existingIdea = {
            id: result.body.existing.id,
            title: trunc.text(result.body.existing.title ?? args.title),
            category: 'ideias',
          };
        }
        return withDateMeta(
          { idea: existingIdea, duplicate: true },
          { date: today, truncated: trunc.wasTruncated() },
        );
      }
      const body = unwrapEnvelope(result);
      return withDateMeta(
        { idea: projectTask(body, trunc), duplicate: false },
        { date: today, truncated: trunc.wasTruncated() },
      );
    },
  },

  'praxis.purchases.mark_bought': {
    inputSchema: z.object({
      id: entityIdSchema,
      status: z.enum(['bought', 'want', 'paused']).optional(),
    }).strict(),
    handler: async (args, { services, now }) => {
      const today = resolveLocalDate(services, now);
      const updated = await services.purchases.update(args.id, { status: args.status ?? 'bought' });
      if (!updated) {
        const err = new Error('Item da lista de compras não encontrado.');
        err.status = 404;
        err.code = 'not_found';
        throw err;
      }
      const trunc = createTruncator();
      return withDateMeta(
        { item: projectPurchase(updated, trunc) },
        { date: today, truncated: trunc.wasTruncated() },
      );
    },
  },

  'praxis.finance.transactions.create': {
    inputSchema: z.object({
      amount: z.number().finite().positive().max(100_000_000),
      direction: z.enum(['outflow', 'inflow']),
      merchant: z.string().trim().min(1).max(120),
      category: z.enum(FINANCE_CATEGORIES).optional(),
      posted_on: dateKeySchema.optional(),
      account_id: entityIdSchema.optional(),
      note: z.string().max(500).optional(),
      intent_key: z.string().trim().min(1).max(120).optional(),
    }).strict(),
    handler: async (args, { services, now }) => {
      const postedOn = resolveLocalDate(services, now, args.posted_on);
      const { row, replayed } = await services.financeLedger.createTransactionOnce({
        amount: args.amount,
        direction: args.direction,
        merchant: args.merchant,
        category: args.category ?? 'Outros',
        posted_on: postedOn,
        source: 'joao',
        ...(args.account_id !== undefined ? { account_id: args.account_id } : {}),
        ...(args.note !== undefined ? { note: args.note } : {}),
        ...(args.intent_key !== undefined ? { intent_key: args.intent_key } : {}),
      });
      const trunc = createTruncator();
      return withDateMeta(
        { transaction: projectFinanceTransaction(row, trunc), replayed: Boolean(replayed) },
        { date: postedOn, truncated: trunc.wasTruncated() },
      );
    },
  },

  'praxis.content.create': {
    inputSchema: z.object({
      title: z.string().trim().min(1).max(300),
      profile: z.enum(PROFILES),
      format: z.enum(Object.keys(FORMATS)),
      origin: z.enum(Object.keys(ORIGINS)),
      reference_url: httpUrlSchema.optional(),
      target_date: dateKeySchema.optional(),
      script_text: z.string().max(20_000).optional(),
      script_url: httpUrlSchema.optional(),
    }).strict(),
    handler: async (args, { services, now }) => {
      const today = resolveLocalDate(services, now);
      const payload = {
        title: args.title,
        profile: args.profile,
        format: args.format,
        origin: args.origin,
        ...(args.reference_url !== undefined ? { reference_url: args.reference_url.trim() } : {}),
        ...(args.target_date !== undefined ? { target_date: args.target_date } : {}),
        ...(args.script_text !== undefined ? { script_text: args.script_text } : {}),
        ...(args.script_url !== undefined ? { script_url: args.script_url.trim() } : {}),
      };
      const created = await services.content.create(payload, MCP_ACTOR);
      const trunc = createTruncator();
      return withDateMeta(
        { card: projectContentCard(created, trunc) },
        { date: today, truncated: trunc.wasTruncated() },
      );
    },
  },

  'praxis.content.move': {
    inputSchema: z.object({
      id: entityIdSchema,
      stage: z.enum(['ideia', 'pauta', 'roteiro', 'aprovacao']),
      expected_revision: z.number().int().min(0),
    }).strict(),
    handler: async (args, { services, now }) => {
      const today = resolveLocalDate(services, now);
      const updated = await services.content.move(
        args.id,
        { stage: args.stage, expected_revision: args.expected_revision },
        MCP_ACTOR,
      );
      const trunc = createTruncator();
      return withDateMeta(
        { card: projectContentCard(updated, trunc) },
        { date: today, truncated: trunc.wasTruncated() },
      );
    },
  },
});
