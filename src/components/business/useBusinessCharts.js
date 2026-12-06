import { useQuery } from '@tanstack/react-query';
import { praxisApi } from '@/api/praxisClient';
import { mergeActivityPages, nextActivityCursor } from '@/lib/businessActivity';
import { activityStart } from '@/lib/businessChartSeries';

export const allDealsQuery = {
  queryKey: ['business', 'deals', 'todos'],
  queryFn: () => praxisApi.business.deals.list(),
};

const PAGE_SIZE = 100;

// A API preserva o grupo inteiro de eventos com o mesmo created_at na fronteira da página.
async function readActivity(params, since, signal) {
  const pages = [];
  let before;
  do {
    signal.throwIfAborted();
    const page = await praxisApi.business.activity({ ...params, limit: PAGE_SIZE, before });
    pages.push(page);
    before = nextActivityCursor(page, PAGE_SIZE);
  } while (before && (!since || Date.parse(before) >= since));
  return mergeActivityPages(pages);
}

export function useActivityDays(today) {
  const start = activityStart(today);
  return useQuery({
    queryKey: ['business', 'activity', 'dias', start],
    queryFn: ({ signal }) => readActivity({}, Date.parse(start + 'T00:00:00-03:00'), signal),
  });
}

export function useStageHistory(enabled) {
  return useQuery({
    queryKey: ['business', 'activity', 'trocas-de-estagio'],
    queryFn: ({ signal }) => readActivity({ kind: 'estagio', entity_type: 'deal' }, null, signal),
    enabled,
  });
}
