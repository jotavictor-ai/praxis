/** Chave de comparação. O título exibido continua sendo o texto da conta. */
export function normalizeTitle(value) {
  return String(value ?? '').normalize('NFD').replace(/\p{M}/gu, '')
    .toLocaleLowerCase('pt-BR').trim().replace(/\s+/gu, ' ');
}

export const validSearch = query => typeof query === 'string' && [...normalizeTitle(query)].length >= 2;

export function searchItems(query, { tasks, habits, projects, accounts = [], cards = [] }) {
  if (!validSearch(query)) return [];
  const needle = normalizeTitle(query);
  const matches = [];
  function match(type, id, title, target, displayTitle = title) {
    const key = normalizeTitle(title);
    if (!key.includes(needle)) return;
    const rank = key === needle ? 0 : key.startsWith(needle) ? 1 : 2;
    matches.push({ rank, key, item: { type, id, title: displayTitle, ...(target ? { target } : {}) } });
  }
  for (const task of tasks) match(task.category === 'ideias' ? 'idea' : 'task', task.id, task.title);
  for (const habit of habits) match('habit', habit.id, habit.title);
  for (const project of projects) match('project', project.id, project.name);
  for (const account of accounts) match('crm_account', account.id, account.name, 'crm_account', `Conta CRM: ${account.name}`);
  for (const card of cards) match('content_card', card.id, card.title, 'content_card', `Peça de Conteúdo: ${card.title}`);
  return matches.sort((a, b) => a.rank - b.rank || a.key.localeCompare(b.key, 'pt-BR')
    || a.item.type.localeCompare(b.item.type) || String(a.item.id).localeCompare(String(b.item.id)))
    .slice(0, 20).map(match => match.item);
}

export function duplicateConflict(rows, title, type) {
  const key = normalizeTitle(title);
  const existing = rows.find(row => normalizeTitle(row.title) === key);
  if (!existing) return null;
  const isHabit = type === 'habit';
  return { status: 409, body: {
    error: isHabit ? 'Já existe um hábito ativo com esse título.' : 'Já existe uma tarefa em aberto com esse título.',
    code: isHabit ? 'duplicate_habit' : 'duplicate_task',
    existing: { id: existing.id, title: existing.title },
  } };
}
