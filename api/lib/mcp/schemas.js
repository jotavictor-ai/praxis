/**
 * Primitivas Zod estritas compartilhadas pelas 16 ferramentas MCP (FROZEN §8).
 */
import { z } from 'zod';
import { isDateKey } from '../dayStreak.js';

export const EMPTY_STRICT_SCHEMA = z.object({}).strict();

export const dateKeySchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Use data no formato AAAA-MM-DD')
  .refine((val) => isDateKey(val), 'Data de calendário inválida');

export const monthKeySchema = z
  .string()
  .regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Use mês no formato AAAA-MM');

export const timeHmSchema = z
  .string()
  .regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use horário no formato HH:MM');

export const categorySchema = z
  .string()
  .min(1)
  .max(128)
  .regex(/^[A-Za-z0-9][A-Za-z0-9_-]*$/, 'Categoria inválida');

export const habitIdSchema = z
  .string()
  .min(1)
  .max(128)
  .regex(/^[A-Za-z0-9][A-Za-z0-9_-]*$/, 'Identificador de hábito inválido');

export const entityIdSchema = z
  .string()
  .trim()
  .min(1)
  .max(128);

export const httpUrlSchema = z
  .string()
  .max(2000)
  .refine((value) => {
    const trimmed = value.trim();
    if (!trimmed) return true;
    try {
      const parsed = new URL(trimmed);
      return parsed.protocol === 'http:' || parsed.protocol === 'https:';
    } catch {
      return false;
    }
  }, 'URL deve usar http:// ou https://');
