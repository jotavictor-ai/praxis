import { countsFor } from './campaigns.js';

export function createDispatchHealth({storage,now = () => new Date(),getLastClockRun = () => null}) {
  return () => storage.transaction(async tx => {
    const [items,events] = await Promise.all([tx.crmCampaignItems.list(),tx.crmEvents.list()]);
    const at = now();
    const queuedAt = new Map(events.filter(event => event.kind === 'disparo_enfileirado')
      .map(event => [JSON.parse(event.payload_json).item_id,Date.parse(event.created_at)]));
    const pending = items.filter(item => item.status === 'pendente')
      .map(item => queuedAt.get(item.id) ?? Date.parse(item.next_attempt_at)).filter(Number.isFinite);
    const attempts = events.filter(event => event.kind === 'disparo_tentativa'
      && Date.parse(event.created_at) >= +at-24*60*60*1000 && Date.parse(event.created_at) <= +at)
      .map(event => JSON.parse(event.payload_json));
    const failed = attempts.filter(attempt => ['falhou','incerto','repetir'].includes(attempt.status)).length;
    return {counts:countsFor(items),oldest_pending_age_seconds:pending.length
      ? Math.max(0,Math.floor((+at-pending.reduce((oldest,time) => Math.min(oldest,time),Infinity))/1000)) : null,
    last_clock_run_at:getLastClockRun(),failure_rate_24h:{failed,total:attempts.length,rate:attempts.length ? failed/attempts.length : 0}};
  });
}
