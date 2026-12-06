/** Normaliza ?tab= para Hábitos & Tarefas */
export function habitTasksTabFromSearchParams(searchParams) {
  const tab = searchParams.get('tab');
  if (tab === 'habits' || tab === 'tasks') return tab;
  return 'all';
}

export function setHabitTasksTabInSearchParams(searchParams, view) {
  const next = new URLSearchParams(searchParams);
  if (view === 'all') next.delete('tab');
  else next.set('tab', view);
  return next;
}

export function stripQueryParam(searchParams, key) {
  const next = new URLSearchParams(searchParams);
  next.delete(key);
  return next;
}

const TASK_SCOPES = new Set(['today', 'inbox', 'week', 'overdue', 'all']);

export function taskScopeFromSearchParams(searchParams) {
  const scope = searchParams.get('scope');
  return TASK_SCOPES.has(scope) ? scope : 'today';
}

export function setTaskScopeInSearchParams(searchParams, scope) {
  const next = new URLSearchParams(searchParams);
  if (!scope || scope === 'today') next.delete('scope');
  else next.set('scope', scope);
  return next;
}

const TASK_LENSES = new Set(['list', 'board', 'week']);

export function taskLensFromSearchParams(searchParams, savedLens = 'list') {
  const lens = searchParams.get('lens');
  if (lens) return TASK_LENSES.has(lens) ? lens : 'list';
  if (['day', 'scope'].some(k => searchParams.has(k)) || searchParams.get('tab') === 'habits') return 'list';
  return TASK_LENSES.has(savedLens) ? savedLens : 'list';
}

const LENS_KEY = 'praxis:task-lens';
export function preferredTaskLens(params) {
  try { return taskLensFromSearchParams(params, localStorage.getItem(LENS_KEY)); }
  catch { return taskLensFromSearchParams(params); }
}

export function rememberTaskLens(lens) {
  try { localStorage.setItem(LENS_KEY, lens); } catch { /* A seleção ainda fica na URL. */ }
}

export function setTaskLensInSearchParams(searchParams, lens) {
  const next = new URLSearchParams(searchParams);
  if (!lens || lens === 'list') next.delete('lens');
  else next.set('lens', lens);
  return next;
}

/** ?task=<id> abre o painel de detalhe daquela tarefa. */
export function taskIdFromSearchParams(searchParams) {
  const id = String(searchParams.get('task') || '').trim();
  return id || null;
}

export function setTaskIdInSearchParams(searchParams, taskId) {
  const next = new URLSearchParams(searchParams);
  if (taskId === null || taskId === undefined || taskId === '') next.delete('task');
  else next.set('task', String(taskId));
  return next;
}

const DAY_KEY_RE = /^\d{4}-\d{2}-\d{2}$/;

/** ?day=YYYY-MM-DD escolhe o dia na faixa da semana (inválido = nenhum). */
export function taskDayFromSearchParams(searchParams) {
  const day = String(searchParams.get('day') || '').trim();
  if (!DAY_KEY_RE.test(day)) return null;
  const [y, m, d] = day.split('-').map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  const valid = date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d;
  return valid ? day : null;
}

export function setTaskDayInSearchParams(searchParams, day) {
  const next = new URLSearchParams(searchParams);
  if (!day) next.delete('day');
  else next.set('day', day);
  return next;
}

/** Link para Tarefas › Semana com o dia escolhido. */
export function weekDayHref(day) {
  let params = setTaskScopeInSearchParams(new URLSearchParams(), 'week');
  params = setTaskDayInSearchParams(params, day);
  return `/tarefas?${params.toString()}`;
}

/** Cada resultado abre o próprio item, inclusive quando está fora do filtro atual da tela. */
export function itemHref({ type, id, target }) {
  const key = encodeURIComponent(id);
  if (target === 'crm_account') return '/crm?conta=' + key;
  if (target === 'content_card') return '/conteudo?peca=' + key;
  switch (type) {
    case 'task': return '/tarefas?task=' + key;
    case 'habit': return '/habitos?habit=' + key;
    case 'project': return '/frentes?project=' + key;
    case 'idea': return '/ideias?idea=' + key;
  }
}
