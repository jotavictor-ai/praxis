import { INFRA_STATES, kindLabel } from './infra.js';
import { isReadable } from './readState.js';

/** Uma tela que ficou aberta também expira a última leitura, mesmo entre duas consultas. */
export function currentMonitor(monitor, now) {
  const expired = now - Date.parse(monitor.checked_at) > 2 * monitor.expected_every_minutes * 60_000;
  const state = !monitor.checked_at || monitor.stale || expired ? 'sem_leitura' : monitor.state;
  return state === monitor.state ? monitor : { ...monitor, state, stale: Boolean(monitor.checked_at) };
}

export function currentInfra(overview, now) {
  if (!overview) return null;
  const counts = Object.fromEntries(INFRA_STATES.map((state) => [state, 0]));
  const groups = (overview.groups || []).map((group) => ({
    ...group,
    monitors: group.monitors.map((monitor) => {
      const current = currentMonitor(monitor, now);
      counts[current.state]++;
      return current;
    }),
  }));
  const monitors = groups.flatMap((group) => group.monitors);
  const previousWorst = monitors.find((card) => card.key === overview.worst?.key);
  const worst = previousWorst && previousWorst.state === overview.worst.state ? previousWorst
    : ['falha', 'atencao', 'sem_leitura'].map((state) => monitors.find((card) => card.state === state)).find(Boolean) || null;
  return { ...overview, groups, counts, worst };
}

export function infraBlockState(read, overview) {
  if (read.status === 'error') return 'error';
  if (!isReadable(read) || !overview) return 'loading';
  if (!overview.available || !overview.groups.some((group) => group.monitors.length)) return 'empty';
  return overview.counts.ok + overview.counts.atencao + overview.counts.falha > 0 ? 'ready' : 'noReading';
}

export function infraGroupSeries(groups) {
  return (groups || []).map(({ kind, monitors }) => ({
    kind, label: kindLabel(kind), count: monitors.length,
    ...Object.fromEntries(INFRA_STATES.map((state) => [state, monitors.filter((card) => card.state === state).length])),
  }));
}

/** Os pontos são leituras históricas. Não prolongar o último ponto até o presente. */
export function monitorSeries(readings) {
  return (readings || []).filter((row) => INFRA_STATES.includes(row.status) && Number.isFinite(Date.parse(row.checked_at)))
    .map(({ status, checked_at, metrics }) => ({
      time: Date.parse(checked_at), status, level: INFRA_STATES.indexOf(status),
      latency: Number.isFinite(metrics?.latency_ms) && metrics.latency_ms >= 0 ? metrics.latency_ms : null,
    })).sort((a, b) => a.time - b.time);
}
