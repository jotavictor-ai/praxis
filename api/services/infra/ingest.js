/**
 * Mission Control, fase 4A: `POST /api/infra/ingest/argos`. A Praxis não monitora nada sozinha: só guarda
 * o que o Argos manda (monitores e leituras) e poda o histórico.
 *
 * Copia o padrão do envio do Midas (`services/finance/ingest.js`):
 * - Valida o lote INTEIRO antes da primeira escrita (forma e referências contra o estado gravado). Um
 *   item inválido, mesmo o último, recusa tudo com a lista dos problemas.
 * - Planeja DENTRO de cada transação, lendo antes de escrever (regra do Firestore, valendo nos dois
 *   motores): monitores, negócios, vínculos e leituras dos monitores do lote; refaz a conferência das
 *   referências sobre essa leitura fresca e só então escreve. Outro envio que gravou no meio não vira
 *   duplicata: a leitura tem id determinístico (monitor@checked_at) e o plano novo a vê como repetida.
 * - Idempotente: monitor casa por key e só muda quando um campo do Argos mudou; leitura repetida é
 *   ignorada. O mesmo lote de novo não cria nem altera nada.
 * - Retenção: no máximo 200 leituras por monitor. Entre as gravadas e as novas ficam as 200 mais
 *   recentes; as gravadas que sobram são apagadas na mesma transação e as novas que já nasceriam fora
 *   das 200 nem são gravadas (as duas contam em `pruned`).
 *
 * Tamanho do commit: no SQLite tudo vai numa transação só. No Firestore cada commit aceita até 500
 * escritas (apagar conta); acima de `writeBudget` (450, com folga para as sequências) o envio sai em
 * blocos, cada bloco com monitores INTEIROS (o monitor, os vínculos, as leituras novas e a poda dele
 * juntos), pais antes dos filhos. Nenhum monitor fica pela metade: entre um bloco e outro um monitor
 * ou já está com o lote aplicado ou ainda está como antes. Se um bloco falhar, a resposta é erro (nunca
 * 200 com parte do lote) e reenviar o mesmo lote completa o que faltou. O emulador não aplica esse limite:
 * o teste de contrato conta as escritas por commit.
 * Pior caso de um monitor: 1 + 2 x 20 vínculos + 200 leituras novas + 200 podadas = 441 escritas.
 */
import { StorageError } from '../../storage/contract.js';
import { opsMonitorId, opsLinkId, opsReadingId } from '../../storage/sqlite/infraTables.js';
import { parseBatch, checkReferences, invalidBatch, RETENTION } from './rules.js';

const DEFAULT_WRITE_BUDGET = 450;
/** Sequências de ordem de inserção (uma escrita por coleção que recebe criação no commit). */
const SEQUENCE_WRITES = 3;
const MONITOR_FIELDS = ['kind', 'name', 'host_label', 'parent_key', 'expected_every_minutes', 'active'];

/** Índice de negócios por id e por slug (o lote manda slug; aceita também o id). */
export function dealIndex(deals) {
  const byRef = new Map();
  for (const deal of deals) byRef.set(deal.slug, deal.id);
  for (const deal of deals) byRef.set(deal.id, deal.id);
  return (ref) => byRef.get(ref) ?? null;
}

/** Pais antes dos filhos (profundidade na cadeia), depois a ordem do lote. */
function unitOrder(parsed, storedByKey) {
  const parentOf = new Map([...storedByKey.values()].map((row) => [row.key, row.parent_key]));
  for (const monitor of parsed.monitors) parentOf.set(monitor.key, monitor.parent_key);
  const depth = (key) => { let levels = 0, current = key; while (parentOf.get(current) && levels < 10) { current = parentOf.get(current); levels += 1; } return levels; };
  const keys = [...new Set([...parsed.monitors.map((m) => m.key), ...parsed.readings.map((r) => r.monitor_key)])];
  return keys.map((key, position) => ({ key, position, depth: depth(key) }))
    .sort((a, b) => a.depth - b.depth || a.position - b.position).map(({ key }) => key);
}

export function createInfraIngest({ storage, now = () => new Date(), writeBudget = DEFAULT_WRITE_BUDGET }) {
  /** Plano de um monitor: o que muda nele, nos vínculos e nas leituras, com o peso em escritas. */
  function planUnit({ key, incoming, current, links, existing, readings, dealIdOf, stamp, actor }) {
    const id = opsMonitorId(key);
    const ops = { monitorCreate: null, monitorPatch: null, linkRemove: [], linkCreate: [], readingCreate: [], readingRemove: [] };
    let monitorOutcome = null;
    if (incoming) {
      const desired = {
        kind: incoming.kind, name: incoming.name, host_label: incoming.host_label, parent_key: incoming.parent_key,
        expected_every_minutes: incoming.expected_every_minutes, active: incoming.active ?? current?.active ?? 1,
      };
      if (incoming.deal_slugs !== undefined) {
        const wanted = new Set(incoming.deal_slugs.map(dealIdOf));
        const have = new Set(links.map((link) => link.deal_id));
        ops.linkRemove = links.filter((link) => !wanted.has(link.deal_id)).map((link) => link.id);
        ops.linkCreate = [...wanted].filter((dealId) => !have.has(dealId))
          .map((dealId) => ({ id: opsLinkId(id, dealId), monitor_id: id, deal_id: dealId, created_at: stamp }));
      }
      const linksChanged = ops.linkRemove.length + ops.linkCreate.length > 0;
      if (!current) {
        ops.monitorCreate = { id, key, ...desired, sort_order: null, created_at: stamp, updated_at: stamp };
        monitorOutcome = 'created';
      } else {
        const changed = Object.fromEntries(MONITOR_FIELDS.filter((field) => desired[field] !== current[field]).map((field) => [field, desired[field]]));
        if (Object.keys(changed).length || linksChanged) ops.monitorPatch = { ...changed, updated_at: stamp };
        monitorOutcome = ops.monitorPatch ? 'updated' : 'unchanged';
      }
    }
    const storedIds = new Set(existing.map((row) => row.id));
    const fresh = readings.map((reading) => ({
      id: opsReadingId(id, reading.checked_at), monitor_id: id, status: reading.status, summary: reading.summary,
      metrics_json: reading.metrics_json, checked_at: reading.checked_at, received_at: stamp, source: actor,
    })).filter((row) => !storedIds.has(row.id));
    const duplicated = readings.length - fresh.length;
    // As 200 mais recentes entre gravadas e novas (checked_at é único por monitor: sem empate).
    const kept = new Set([...existing, ...fresh].sort((a, b) => (a.checked_at < b.checked_at ? 1 : -1)).slice(0, RETENTION).map((row) => row.id));
    ops.readingCreate = fresh.filter((row) => kept.has(row.id));
    ops.readingRemove = existing.filter((row) => !kept.has(row.id)).map((row) => row.id);
    const weight = (ops.monitorCreate || ops.monitorPatch ? 1 : 0) + ops.linkRemove.length + ops.linkCreate.length
      + ops.readingCreate.length + ops.readingRemove.length;
    return {
      key, ops, weight, monitorOutcome,
      readings: { created: ops.readingCreate.length, duplicated, pruned: ops.readingRemove.length + (fresh.length - ops.readingCreate.length) },
    };
  }

  /** Lê tudo, planeja e devolve os planos por monitor (sem escrever). */
  async function plan(tx, parsed, stamp, actor) {
    const stored = await tx.opsMonitors.list();
    const deals = await tx.bizDeals.list();
    const storedByKey = new Map(stored.map((row) => [row.key, row]));
    const dealIdOf = dealIndex(deals);
    const problems = checkReferences(parsed, stored, dealIdOf);
    if (problems.length) throw invalidBatch(problems);
    const incomingByKey = new Map(parsed.monitors.map((monitor) => [monitor.key, monitor]));
    const units = [];
    for (const key of unitOrder(parsed, storedByKey)) {
      const id = opsMonitorId(key);
      const incoming = incomingByKey.get(key);
      const links = incoming?.deal_slugs !== undefined ? await tx.opsMonitorLinks.list({ monitor_id: id }) : [];
      const readings = parsed.readings.filter((reading) => reading.monitor_key === key);
      const existing = readings.length ? await tx.opsReadings.list({ monitor_id: id }) : [];
      units.push(planUnit({ key, incoming, current: storedByKey.get(key) ?? null, links, existing, readings, dealIdOf, stamp, actor }));
    }
    return units;
  }

  /** Reservas (leituras) e depois as escritas dos monitores escolhidos, na transação aberta. */
  async function execute(tx, units) {
    const all = (pick) => units.flatMap((unit) => pick(unit.ops));
    const monitorCreates = all((ops) => (ops.monitorCreate ? [ops.monitorCreate] : []));
    const linkCreates = all((ops) => ops.linkCreate), readingCreates = all((ops) => ops.readingCreate);
    if (monitorCreates.length) await tx.opsMonitors.reserve(monitorCreates.length);
    if (linkCreates.length) await tx.opsMonitorLinks.reserve(linkCreates.length);
    if (readingCreates.length) await tx.opsReadings.reserve(readingCreates.length);
    for (const unit of units) {
      const { ops } = unit;
      if (ops.monitorCreate) await tx.opsMonitors.create(ops.monitorCreate);
      if (ops.monitorPatch) await tx.opsMonitors.patch(opsMonitorId(unit.key), ops.monitorPatch);
      for (const linkId of ops.linkRemove) await tx.opsMonitorLinks.remove(linkId);
      for (const row of ops.linkCreate) await tx.opsMonitorLinks.create(row);
      for (const readingId of ops.readingRemove) await tx.opsReadings.remove(readingId);
      for (const row of ops.readingCreate) await tx.opsReadings.create(row);
    }
  }

  /** POST /api/infra/ingest/argos. `actor` já conferido pelo serviço (argos ou joao). */
  async function ingestArgos(body, actor) {
    const nowDate = now();
    const parsed = parseBatch(body, nowDate.getTime());
    const stamp = nowDate.toISOString();
    // Conferência inteira antes da primeira escrita (também vale para o primeiro bloco do Firestore).
    const problems = checkReferences(parsed, await storage.opsMonitors.list(), dealIndex(await storage.bizDeals.list()));
    if (problems.length) throw invalidBatch(problems);

    const totals = { monitors: { created: 0, updated: 0, unchanged: 0 }, readings: { created: 0, duplicated: 0, pruned: 0 } };
    const applied = new Set();
    const account = (units) => {
      for (const unit of units) {
        if (applied.has(unit.key)) continue;
        applied.add(unit.key);
        if (unit.monitorOutcome) totals.monitors[unit.monitorOutcome] += 1;
        for (const field of ['created', 'duplicated', 'pruned']) totals.readings[field] += unit.readings[field];
      }
    };
    let conflicts = 0;
    while (true) {
      let step;
      try {
        step = await storage.transaction(async (tx) => {
          const units = await plan(tx, parsed, stamp, actor);
          const pending = units.filter((unit) => !applied.has(unit.key));
          const total = pending.reduce((sum, unit) => sum + unit.weight, 0) + SEQUENCE_WRITES;
          if (storage.kind === 'sqlite' || total <= writeBudget) {
            await execute(tx, pending);
            return { units: pending, done: true };
          }
          const chunk = [];
          let weight = SEQUENCE_WRITES;
          for (const unit of pending) {
            if (weight + unit.weight > writeBudget) {
              if (!chunk.length) throw new Error('ingest_unit_over_write_budget');
              break;
            }
            chunk.push(unit);
            weight += unit.weight;
          }
          await execute(tx, chunk);
          return { units: chunk, done: false };
        });
      } catch (error) {
        // Corrida com outro envio que criou o mesmo documento entre a leitura e o commit: replaneja.
        if (error instanceof StorageError && error.code === 'already_exists' && conflicts < 3) { conflicts += 1; continue; }
        throw error;
      }
      account(step.units);
      if (step.done) return totals;
    }
  }

  return Object.freeze({ ingestArgos });
}
