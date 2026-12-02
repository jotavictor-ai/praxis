/**
 * Vocabulário e validação da infra do Mission Control. O lote do Argos é conferido inteiro antes da
 * primeira escrita: cada item inválido vira um problema `{ list, index, reason }` e qualquer problema
 * recusa o lote todo (400 `invalid_batch`). Nada aqui lê banco: as referências (pai, negócio, monitor
 * da leitura) são conferidas contra um retrato do estado passado por quem chama.
 */
import { BusinessError, isDate } from '../business/rules.js';

export const MONITOR_KINDS = Object.freeze(['servidor', 'agente', 'site', 'banco', 'automacao', 'backup']);
export const READING_STATUSES = Object.freeze(['ok', 'atencao', 'falha']);
/** `tipo:nome`: minúsculas, números e hífen, separados por dois pontos (ex.: servidor:hermes). */
const MONITOR_KEY = /^[a-z0-9]+(?:-[a-z0-9]+)*(?::[a-z0-9]+(?:-[a-z0-9]+)*)+$/;
const KEY_MAX = 80;
const NAME_MAX = 120;
const SUMMARY_MAX = 1000;
export const MAX_MONITORS = 100;
export const MAX_READINGS = 300;
/** Vínculos por monitor: segura o tamanho de um monitor por commit do Firestore (ver ingest.js). */
export const MAX_DEALS_PER_MONITOR = 20;
export const MAX_LEVELS = 3;
export const RETENTION = 200;
const METRICS_MAX_BYTES = 4096;
const FUTURE_TOLERANCE_MS = 5 * 60000;
const ISO_DATETIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,9})?)?(?:Z|[+-]\d{2}:\d{2})$/;

const BATCH_FIELDS = ['generated_at', 'monitors', 'readings'];
const MONITOR_FIELDS = ['key', 'kind', 'name', 'host_label', 'parent_key', 'expected_every_minutes', 'active', 'deal_slugs'];
const READING_FIELDS = ['monitor_key', 'status', 'summary', 'metrics', 'checked_at'];

export const isMonitorKey = (value) => typeof value === 'string' && value.length <= KEY_MAX && MONITOR_KEY.test(value);
const plain = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value)
  && [Object.prototype, null].includes(Object.getPrototypeOf(value));

/** Instante ISO com fuso (Z ou ±hh:mm) e data de calendário válida -> ISO canônico; senão null. */
export function canonicalInstant(value) {
  if (typeof value !== 'string' || !ISO_DATETIME.test(value) || !isDate(value.slice(0, 10))) return null;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
}

function text(value, { required, max }) {
  if (value === undefined || value === null) return required ? { error: 'é obrigatório' } : { value: null };
  if (typeof value !== 'string') return { error: 'precisa ser texto' };
  const trimmed = value.trim();
  if (!trimmed) return required ? { error: 'não pode ser vazio' } : { value: null };
  if (trimmed.length > max) return { error: `passa de ${max} caracteres` };
  return { value: trimmed };
}

function parseMonitor(item, index, problem) {
  const fail = (reason) => problem('monitors', index, reason);
  if (!plain(item)) { fail('o monitor precisa ser um objeto'); return null; }
  let ok = true;
  const bad = (reason) => { ok = false; fail(reason); };
  for (const key of Object.keys(item)) if (!MONITOR_FIELDS.includes(key)) bad(`campo desconhecido: ${key}`);
  if (!isMonitorKey(item.key)) bad('key fora do formato tipo:nome (minúsculas, números, hífen e dois pontos, até 80)');
  if (!MONITOR_KINDS.includes(item.kind)) bad(`kind desconhecido: use ${MONITOR_KINDS.join(', ')}`);
  const name = text(item.name, { required: true, max: NAME_MAX });
  if (name.error) bad(`name ${name.error}`);
  const host = text(item.host_label, { required: false, max: NAME_MAX });
  if (host.error) bad(`host_label ${host.error}`);
  const parent = item.parent_key ?? null;
  if (parent !== null && !isMonitorKey(parent)) bad('parent_key fora do formato tipo:nome');
  if (!Number.isSafeInteger(item.expected_every_minutes) || item.expected_every_minutes <= 0) bad('expected_every_minutes precisa ser inteiro maior que zero');
  if (item.active !== undefined && item.active !== 0 && item.active !== 1) bad('active precisa ser 0 ou 1');
  let deals;
  if (item.deal_slugs !== undefined) {
    const list = item.deal_slugs;
    if (!Array.isArray(list) || list.some((slug) => typeof slug !== 'string' || !slug.trim())) bad('deal_slugs precisa ser uma lista de slugs');
    else if (list.length > MAX_DEALS_PER_MONITOR) bad(`deal_slugs passa de ${MAX_DEALS_PER_MONITOR} negócios`);
    else if (new Set(list.map((slug) => slug.trim())).size !== list.length) bad('deal_slugs com negócio repetido');
    else deals = list.map((slug) => slug.trim());
  }
  if (!ok) return null;
  return {
    index, key: item.key, kind: item.kind, name: name.value, host_label: host.value, parent_key: parent,
    expected_every_minutes: item.expected_every_minutes, active: item.active, deal_slugs: deals,
  };
}

function parseReading(item, index, problem, nowMs) {
  const fail = (reason) => problem('readings', index, reason);
  if (!plain(item)) { fail('a leitura precisa ser um objeto'); return null; }
  let ok = true;
  const bad = (reason) => { ok = false; fail(reason); };
  for (const key of Object.keys(item)) if (!READING_FIELDS.includes(key)) bad(`campo desconhecido: ${key}`);
  if (!isMonitorKey(item.monitor_key)) bad('monitor_key fora do formato tipo:nome');
  if (!READING_STATUSES.includes(item.status)) bad(`status desconhecido: use ${READING_STATUSES.join(', ')}`);
  const summary = text(item.summary, { required: true, max: SUMMARY_MAX });
  if (summary.error) bad(`summary ${summary.error}`);
  let metrics = null;
  if (item.metrics !== undefined && item.metrics !== null) {
    if (!plain(item.metrics)) bad('metrics precisa ser um objeto simples');
    else {
      metrics = JSON.stringify(item.metrics);
      if (Buffer.byteLength(metrics) > METRICS_MAX_BYTES) bad('metrics passa de 4 KB');
    }
  }
  const checkedAt = canonicalInstant(item.checked_at);
  if (!checkedAt) bad('checked_at precisa ser data e hora ISO válida, com fuso');
  else if (Date.parse(checkedAt) > nowMs + FUTURE_TOLERANCE_MS) bad('checked_at está mais de 5 minutos no futuro');
  if (!ok) return null;
  return { index, monitor_key: item.monitor_key, status: item.status, summary: summary.value, metrics_json: metrics, checked_at: checkedAt };
}

export const batchTooLarge = () => new BusinessError(400, 'batch_too_large',
  `Lote grande demais: até ${MAX_MONITORS} monitores e ${MAX_READINGS} leituras por envio`);

export function invalidBatch(problems) {
  return new BusinessError(400, 'invalid_batch', `Lote recusado com ${problems.length} problema(s): nada foi gravado`, { problems });
}

/**
 * Forma do lote, sem banco. Devolve `{ monitors, readings, problems }` (itens já normalizados, só os
 * válidos). Lote acima do limite é recusado antes de olhar item por item.
 */
export function parseBatch(body, nowMs) {
  if (!plain(body)) throw invalidBatch([{ list: 'lote', index: null, reason: 'o corpo precisa ser um objeto JSON' }]);
  const problems = [];
  const problem = (list, index, reason) => problems.push({ list, index, reason });
  for (const key of Object.keys(body)) if (!BATCH_FIELDS.includes(key)) problem('lote', null, `campo desconhecido: ${key}`);
  if (!canonicalInstant(body.generated_at)) problem('lote', null, 'generated_at precisa ser data e hora ISO válida, com fuso');
  const rawMonitors = body.monitors ?? [], rawReadings = body.readings ?? [];
  if (!Array.isArray(rawMonitors)) problem('lote', null, 'monitors precisa ser uma lista');
  if (!Array.isArray(rawReadings)) problem('lote', null, 'readings precisa ser uma lista');
  if (problems.length) throw invalidBatch(problems);
  if (rawMonitors.length > MAX_MONITORS || rawReadings.length > MAX_READINGS) throw batchTooLarge();

  const monitors = [], seenKeys = new Set();
  rawMonitors.forEach((item, index) => {
    const monitor = parseMonitor(item, index, problem);
    const key = plain(item) ? item.key : undefined;
    if (isMonitorKey(key)) {
      if (seenKeys.has(key)) { problem('monitors', index, `key repetida no lote: ${key}`); return; }
      seenKeys.add(key);
    }
    if (monitor) monitors.push(monitor);
  });
  const readings = [], seenReadings = new Set();
  rawReadings.forEach((item, index) => {
    const reading = parseReading(item, index, problem, nowMs);
    if (!reading) return;
    const pair = `${reading.monitor_key}@${reading.checked_at}`;
    if (seenReadings.has(pair)) { problem('readings', index, 'leitura repetida no lote (mesmo monitor e checked_at)'); return; }
    seenReadings.add(pair);
    readings.push(reading);
  });
  return { monitors, readings, problems, keys: seenKeys };
}

/**
 * Referências do lote contra o estado gravado: pai existente (no lote ou gravado), sem apontar para si,
 * sem ciclo, até 3 níveis (inclusive para monitores gravados que ficam abaixo de um monitor do lote),
 * negócios existentes e leitura de monitor conhecido. `stored` = linhas de ops_monitors; `dealIdOf(ref)`
 * devolve o id do negócio (por slug ou id) ou null.
 */
export function checkReferences(parsed, stored, dealIdOf) {
  const problems = [...parsed.problems];
  const problem = (list, index, reason) => problems.push({ list, index, reason });
  const batchByKey = new Map(parsed.monitors.map((monitor) => [monitor.key, monitor]));
  const parentOf = new Map(stored.map((row) => [row.key, row.parent_key]));
  for (const monitor of parsed.monitors) parentOf.set(monitor.key, monitor.parent_key);
  const known = (key) => parentOf.has(key) || parsed.keys.has(key);

  /** Sobe a cadeia de pais: níveis (o próprio = 1) e se volta a um monitor já visto (ciclo). */
  const climb = (start) => {
    const seen = new Set([start]);
    let current = start, levels = 1;
    while (parentOf.get(current)) {
      current = parentOf.get(current);
      if (seen.has(current)) return { cycle: true, path: [...seen] };
      seen.add(current);
      levels += 1;
    }
    return { cycle: false, levels, path: [...seen] };
  };

  const flagged = new Set();
  for (const monitor of parsed.monitors) {
    const { key, parent_key: parent, index } = monitor;
    if (parent === null) continue;
    if (parent === key) { problem('monitors', index, 'parent_key aponta para o próprio monitor'); flagged.add(key); continue; }
    if (!known(parent)) { problem('monitors', index, `parent_key não existe: ${parent}`); flagged.add(key); continue; }
    const chain = climb(key);
    if (chain.cycle) { problem('monitors', index, 'parent_key forma um ciclo de dependência'); flagged.add(key); continue; }
    if (chain.levels > MAX_LEVELS) { problem('monitors', index, `mais de ${MAX_LEVELS} níveis de dependência`); flagged.add(key); }
  }
  // Monitor gravado (fora do lote) que passa a ficar fundo demais por causa de um monitor do lote.
  for (const key of parentOf.keys()) {
    if (batchByKey.has(key)) continue;
    const chain = climb(key);
    if (chain.cycle || chain.levels <= MAX_LEVELS) continue;
    const culprit = chain.path.map((step) => batchByKey.get(step)).find(Boolean);
    if (culprit && !flagged.has(culprit.key)) {
      problem('monitors', culprit.index, `deixa ${key} com mais de ${MAX_LEVELS} níveis de dependência`);
      flagged.add(culprit.key);
    }
  }
  for (const monitor of parsed.monitors) {
    for (const slug of monitor.deal_slugs ?? []) {
      if (!dealIdOf(slug)) problem('monitors', monitor.index, `negócio não encontrado: ${slug}`);
    }
  }
  for (const reading of parsed.readings) {
    if (!known(reading.monitor_key)) problem('readings', reading.index, `monitor desconhecido: ${reading.monitor_key}`);
  }
  return problems.sort((a, b) => (a.list === b.list ? 0 : a.list === 'monitors' ? -1 : 1) || (a.index ?? -1) - (b.index ?? -1));
}

/** Limite da leitura do histórico: inteiro de 1 a 200 (padrão 30). */
export function readingsLimit(raw) {
  if (raw === undefined) return 30;
  const value = typeof raw === 'string' && /^\d+$/.test(raw) ? Number(raw) : NaN;
  if (!Number.isSafeInteger(value) || value < 1 || value > RETENTION) {
    throw new BusinessError(400, 'invalid_limit', `limit precisa ser inteiro de 1 a ${RETENTION}`);
  }
  return value;
}
