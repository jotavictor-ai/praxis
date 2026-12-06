/** Prepara os três gráficos do Histórico com uma leitura por conjunto de registros. */
export function buildHistorySeries({ dateRange, wellnessChecks, habitLogs, habits, focusDays }) {
  const wellnessByDate = new Map();
  for (const check of wellnessChecks) {
    if (!wellnessByDate.has(check.date)) wellnessByDate.set(check.date, check);
  }

  const completedHabitsByDate = new Map();
  let totalCompletedHabits = 0;
  for (const log of habitLogs) {
    if (!log.completed) continue;
    totalCompletedHabits++;
    completedHabitsByDate.set(log.date, (completedHabitsByDate.get(log.date) || 0) + 1);
  }

  const focusByDate = new Map();
  for (const day of focusDays) {
    if (!focusByDate.has(day.date)) focusByDate.set(day.date, day);
  }

  const label = date => `${date.slice(8, 10)}/${date.slice(5, 7)}`;
  return {
    wellnessData: dateRange.map(date => {
      const check = wellnessByDate.get(date);
      return { date: label(date), mood: check?.mood || null, sleep: check?.sleep_quality || null, productivity: check?.productivity || null };
    }),
    habitData: dateRange.map(date => ({
      date: label(date),
      rate: habits.length > 0 ? Math.round(((completedHabitsByDate.get(date) || 0) / habits.length) * 100) : 0,
    })),
    focusData: dateRange.map(date => ({
      date: label(date), minutes: Math.round((focusByDate.get(date)?.total_seconds || 0) / 60),
    })),
    totalCompletedHabits,
  };
}
