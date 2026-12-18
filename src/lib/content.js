import { FORMATS, SIMPLE_STAGES, SIMPLE_STAGE_TOKEN, STAGES, simpleStageOf } from './apiShared/contentVocabulary.js';

export function boardStages(cards) {
  const groups = Object.entries(STAGES).map(([id, label]) => ({ id, label, cards: [] }));
  const byId = new Map(groups.map(group => [group.id, group]));
  for (const card of cards) byId.get(card.stage)?.cards.push(card);
  return groups;
}

export function stageColor(stage) {
  return Object.hasOwn(STAGES, stage) ? 'hsl(var(--stage-' + stage + '))' : 'hsl(var(--muted-foreground))';
}

export function simpleStageColor(simpleId) {
  const token = SIMPLE_STAGE_TOKEN[simpleId];
  return token ? 'hsl(var(--stage-' + token + '))' : 'hsl(var(--muted-foreground))';
}

export function simpleStageMeta(stage) {
  const id = simpleStageOf(stage);
  return { id, label: SIMPLE_STAGES[id], color: simpleStageColor(id) };
}

export function simpleBoardStages(cards) {
  const groups = Object.entries(SIMPLE_STAGES).map(([id, label]) => ({
    id,
    label,
    color: simpleStageColor(id),
    cards: [],
  }));
  const byId = new Map(groups.map(group => [group.id, group]));
  for (const card of cards) byId.get(simpleStageOf(card.stage))?.cards.push(card);
  return groups;
}

export const displayDate = date => date ? date.split('-').reverse().join('/') : 'Sem data alvo';

export function shiftDateKey(dateKey, deltaDays) {
  const date = new Date(`${dateKey}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() + deltaDays);
  return date.toISOString().slice(0, 10);
}

export function shiftMonth(year, month, deltaMonths) {
  const date = new Date(Date.UTC(year, month - 1 + deltaMonths, 1, 12));
  return { year: date.getUTCFullYear(), month: date.getUTCMonth() + 1 };
}

export function calendarMonthGrid(year, month, cards, today) {
  const monthKey = `${year}-${String(month).padStart(2, '0')}`;
  const first = new Date(Date.UTC(year, month - 1, 1, 12));
  const last = new Date(Date.UTC(year, month, 0, 12));
  const startOffset = (first.getUTCDay() + 6) % 7; // Seg=0 .. Dom=6
  const daysInMonth = last.getUTCDate();
  const totalCells = Math.ceil((startOffset + daysInMonth) / 7) * 7;

  const byDate = new Map();
  const unscheduled = [];
  for (const card of cards) {
    if (!card.target_date) {
      unscheduled.push(card);
      continue;
    }
    if (!byDate.has(card.target_date)) byDate.set(card.target_date, []);
    byDate.get(card.target_date).push(card);
  }

  const cells = [];
  const cursor = new Date(Date.UTC(year, month - 1, 1 - startOffset, 12));
  for (let i = 0; i < totalCells; i += 1) {
    const date = cursor.toISOString().slice(0, 10);
    cells.push({
      date,
      dayNumber: cursor.getUTCDate(),
      inMonth: date.startsWith(monthKey),
      isToday: date === today,
      cards: byDate.get(date) || [],
    });
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }

  const rawLabel = new Intl.DateTimeFormat('pt-BR', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(first);
  const monthLabel = rawLabel.charAt(0).toLocaleUpperCase('pt-BR') + rawLabel.slice(1);
  return { year, month, monthKey, monthLabel, cells, unscheduled };
}

export function calendarWeekDays(anchorDate, cards, today) {
  const anchor = new Date(`${anchorDate}T12:00:00Z`);
  const mondayOffset = (anchor.getUTCDay() + 6) % 7;
  const monday = new Date(anchor.getTime());
  monday.setUTCDate(monday.getUTCDate() - mondayOffset);

  const byDate = new Map();
  for (const card of cards) {
    if (!card.target_date) continue;
    if (!byDate.has(card.target_date)) byDate.set(card.target_date, []);
    byDate.get(card.target_date).push(card);
  }

  const shortFmt = new Intl.DateTimeFormat('pt-BR', { weekday: 'short', timeZone: 'UTC' });
  const longFmt = new Intl.DateTimeFormat('pt-BR', { weekday: 'long', day: '2-digit', month: 'short', timeZone: 'UTC' });
  return Array.from({ length: 7 }, (_, offset) => {
    const day = new Date(monday.getTime());
    day.setUTCDate(day.getUTCDate() + offset);
    const date = day.toISOString().slice(0, 10);
    const shortRaw = shortFmt.format(day).replace('.', '');
    const longRaw = longFmt.format(day).replace('.', '');
    return {
      date,
      dayNumber: day.getUTCDate(),
      weekdayShort: shortRaw.charAt(0).toLocaleUpperCase('pt-BR') + shortRaw.slice(1),
      weekdayLong: longRaw.charAt(0).toLocaleUpperCase('pt-BR') + longRaw.slice(1),
      isToday: date === today,
      cards: byDate.get(date) || [],
    };
  });
}

export function contentCalendarMetrics(cards, monthKey, today) {
  const end7 = shiftDateKey(today, 6);
  let postsInMonth = 0;
  let posted = 0;
  let next7Days = 0;
  let resultCount = 0;
  let viewsTotal = 0;
  let commentsTotal = 0;
  let hasViews = false;
  let hasComments = false;

  for (const card of cards) {
    if (card.target_date && card.target_date.startsWith(monthKey)) postsInMonth += 1;
    if (card.stage === 'publicado' || card.stage === 'medido') posted += 1;
    if (card.target_date && card.target_date >= today && card.target_date <= end7) next7Days += 1;
    if (card.result && (card.result.alcance != null || card.result.comentarios != null)) {
      resultCount += 1;
      if (typeof card.result.alcance === 'number') {
        viewsTotal += card.result.alcance;
        hasViews = true;
      }
      if (typeof card.result.comentarios === 'number') {
        commentsTotal += card.result.comentarios;
        hasComments = true;
      }
    }
  }

  return {
    postsInMonth,
    posted,
    next7Days,
    annotatedResult: resultCount === 0
      ? { count: 0, views: null, comments: null }
      : { count: resultCount, views: hasViews ? viewsTotal : null, comments: hasComments ? commentsTotal : null },
  };
}

export function praxiaContentGuard({ isDemo = false, usage = null } = {}) {
  if (isDemo) {
    return {
      allowed: false,
      reason: 'Na conta de demonstração a PraxIA não gera rascunhos. Crie sua conta para usar.',
    };
  }
  if (usage && usage.limit_today != null && usage.used_today >= usage.limit_today) {
    return {
      allowed: false,
      reason: 'Sua franquia diária da PraxIA acabou. Volte amanhã ou veja os planos.',
    };
  }
  return { allowed: true, reason: null };
}

export function buildPraxiaContentPrompt(card, kind) {
  const format = FORMATS[card?.format] || card?.format || 'Post';
  const channel = card?.profile ? `Canal: ${card.profile}.` : '';
  const datePart = card?.target_date ? `Data prevista: ${displayDate(card.target_date)}.` : '';
  const note = typeof card?.script_text === 'string' && card.script_text.trim()
    ? `Notas atuais: ${card.script_text.trim().slice(0, 240)}`
    : '';
  const header = `Post: "${card?.title || 'Sem título'}". Formato: ${format}. ${channel} ${datePart} ${note}`.replace(/\s+/g, ' ').trim();
  const ask = kind === 'script'
    ? 'Escreva um roteiro curto e direto em português para gravar este post: gancho inicial, 3 pontos práticos e chamada final.'
    : 'Sugira uma ideia prática em português para este post: ângulo principal, gancho de abertura e o que mostrar.';
  return `${ask}\n${header}`.slice(0, 950);
}

export function contentOverview(cards, today) {
  const week = Array.from({ length: 7 }, (_, offset) => {
    const date = new Date(`${today}T12:00:00Z`);
    date.setUTCDate(date.getUTCDate() + offset);
    const key = date.toISOString().slice(0, 10);
    return { date: key, cards: cards.filter(card => card.target_date === key) };
  });
  return {
    approval: cards.filter(card => card.stage === 'aprovacao').length,
    inProgress: cards.filter(card => !['publicado', 'medido'].includes(card.stage)).length,
    published: cards.filter(card => ['publicado', 'medido'].includes(card.stage)).length,
    week,
  };
}
