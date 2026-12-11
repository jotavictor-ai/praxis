/**
 * Implementação das 6 ferramentas de escrita da V1 do MCP (FROZEN §7, §8).
 */
import { z } from 'zod';
import { MCP_ACTOR } from '../../../services/business/actor.js';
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
});
