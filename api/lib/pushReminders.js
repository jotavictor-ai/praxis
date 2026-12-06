import { createHash } from 'node:crypto';
import { fortalezaDay } from './dayStreak.js';
import { isHabitLogDone, isHabitLogSkipped } from './habitStreaks.js';
import { isHabitDueOnDate } from './weeklyInsights.js';

export const PUSH_TIME = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
const clock = new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Fortaleza', hourCycle: 'h23', hour: '2-digit', minute: '2-digit' });
const minutes = hhmm => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));
const count = (n, singular, plural) => n + ' ' + (n === 1 ? singular : plural);

function civilTime(value) {
  const parts = /^(\d{1,2}):([0-5]\d)(?::[0-5]\d)?$/.exec(value || '');
  if (!parts || Number(parts[1]) > 23) return null;
  return parts[1].padStart(2, '0') + ':' + parts[2];
}

function quiet(minute, prefs) {
  const start = minutes(prefs.quiet_start), end = minutes(prefs.quiet_end);
  const at = (minute + 1440) % 1440;
  return start <= end ? at >= start && at < end : at >= start || at < end;
}

function shortTitle(item, fallback) {
  const title = String(item.title || fallback).replace(/\s+/g, ' ').trim() || fallback;
  const chars = Array.from(title);
  return chars.length > 88 ? chars.slice(0, 87).join('') + '…' : title;
}

function openTask(task, date) {
  return task.date?.slice(0, 10) === date && ['pending', 'in_progress'].includes(task.status) && task.category !== 'ideias'
    && !(['not_today', 'missed', 'nao_rolou'].includes(task.day_outcome) && (task.day_outcome_date || date) === date);
}

/** Nenhuma leitura de banco ou do relógio de parede. Todas as decisões usam o mesmo instante. */
export function selectReminders({ now, preferences, tasks, habits, logs }) {
  const date = fortalezaDay(now);
  const minute = minutes(clock.format(now));
  if (quiet(minute, preferences)) return [];
  const due = at => minute >= at && minute <= at + 15 && !quiet(at, preferences);
  const open = tasks.filter(item => openTask(item, date));
  const decided = new Set(logs.filter(log => log.date === date && (isHabitLogDone(log) || isHabitLogSkipped(log))).map(log => log.habit_id));
  const parents = new Set(habits.filter(h => h.kind === 'compound' && h.status === 'active').map(h => h.id));
  const pending = habits.filter(h => h.kind !== 'compound' && (!h.parent_id || parents.has(h.parent_id))
    && isHabitDueOnDate(h, date) && !decided.has(h.id));
  const items = [];
  function add(kind, id, time, title, body, url) {
    const tag = 'praxis-' + kind + '-' + createHash('sha256').update(id).digest('base64url').slice(0, 16);
    items.push({ kind, item_id: id, local_date: date, item_time: time, title, body, url, tag });
  }
  if (preferences.tasks_enabled) for (const task of open) {
    const time = civilTime(task.time);
    if (!time || !due(minutes(time) - preferences.lead_minutes)) continue;
    const left = minutes(time) - minute;
    const title = left > 0 ? 'Daqui a ' + left + ' min' : left === 0 ? 'Hora da tarefa' : 'Tarefa de hoje';
    add('task', task.id, time, title, shortTitle(task, 'Tarefa') + ' (' + time + ')', '/habitos-tarefas?tab=tasks&lens=list&day=' + date);
  }
  if (preferences.habits_enabled) for (const habit of pending) {
    const time = civilTime(habit.preferred_time);
    if (time && due(minutes(time))) add('habit', habit.id, time, 'Hora do hábito', shortTitle(habit, 'Hábito') + ' (' + time + ')', '/');
  }
  if (preferences.closing_enabled && (open.length || pending.length) && due(minutes(preferences.closing_time))) {
    const counts = [open.length && count(open.length, 'tarefa', 'tarefas'), pending.length && count(pending.length, 'hábito', 'hábitos')].filter(Boolean);
    add('closing', date, preferences.closing_time, 'Fechamento do dia', 'Para hoje: ' + counts.join(' e ') + '.', '/');
  }
  return items;
}

export function groupReminders(items) {
  if (items.length <= 3) return items.map(item => {
    const { title, body, url, tag } = item;
    return { items: [item], payload: { title, body, url, tag } };
  });
  const first = items[0];
  return [{ items, payload: {
    title: items.length + ' coisas agora',
    body: items.slice(0, 3).map(i => i.body).join(' · ') + ' e mais ' + (items.length - 3) + '.',
    tag: 'praxis-grupo-' + first.local_date + '-' + first.item_time.replace(':', ''), url: '/',
  } }];
}
