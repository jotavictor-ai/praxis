import { routineDays } from '../../api/lib/dayStreak.js';

/** Para quem já tem os itens do dia em memória, usa a mesma contagem servida em /day-streak. */
export function computeDayLeft({ tasks, habits = [], habitLogs, today }) {
  const [day] = routineDays({ tasks, habits: habits.map(h => ({ status: 'active', ...h })), habitLogs, today, from: today });
  const { left, total, openTasks, openHabits } = day;
  return { left, total, openTasks, openHabits };
}

export function countOpenTasksForDay(tasks, today) {
  return computeDayLeft({ tasks, today }).openTasks;
}
