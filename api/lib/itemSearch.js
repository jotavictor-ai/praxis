/** Chave de comparação. O título exibido continua sendo o texto da conta. */
export function normalizeTitle(value) {
  return String(value ?? '').normalize('NFD').replace(/\p{M}/gu, '')
    .toLocaleLowerCase('pt-BR').trim().replace(/\s+/gu, ' ');
}

export const validSearch = query => typeof query === 'string' && [...normalizeTitle(query)].length >= 2;

export function searchItems(query, { tasks, habits, projects }) {
  if (!validSearch(query)) return [];
  const needle = normalizeTitle(query);
  const matches = [];
  function match(type, id, title) {
    const key = normalizeTitle(title);
    if (!key.includes(needle)) return;
    const rank = key === needle ? 0 : key.startsWith(needle) ? 1 : 2;
    matches.push({ rank, key, item: { type, id, title } });
  }
  for (const task of tasks) match(task.category === 'ideias' ? 'idea' : 'task', task.id, task.title);
  for (const habit of habits) match('habit', habit.id, habit.title);
  for (const project of projects) match('project', project.id, project.name);
  return matches.sort((a, b) => a.rank - b.rank || a.key.localeCompare(b.key, 'pt-BR')
    || a.item.type.localeCompare(b.item.type) || String(a.item.id).localeCompare(String(b.item.id)))
    .slice(0, 20).map(match => match.item);
}

export function duplicateConflict(rows, title, type) {
  const key = normalizeTitle(title);
  const existing = rows.find(row => normalizeTitle(row.title) === key);
  if (!existing) return null;
  return { status: 409, body: {
    error: type === 'habit' ? 'Já existe um hábito ativo com esse título.' : 'Já existe uma tarefa em aberto com esse título.',
    existing: { id: existing.id, title: existing.title },
  } };
}
