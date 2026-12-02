// Regras puras do bloco Atividade da visão geral de Negócios (Mission Control, fase 5B).
// A API (GET /api/business/activity) lista as gravações do mais recente para o mais antigo, com cursor
// `before` = `created_at` do último item da página anterior. Um lote gravado no mesmo instante vem
// sempre inteiro, então a página pode passar do limite: a tela mostra de 10 em 10 e só pede a página
// seguinte quando o que já chegou acabou. Aqui ficam o nome de quem gravou, o "quando" com relógio
// injetado e fuso de Fortaleza, os autores do filtro (com a sondagem de quem tem gravação além da página
// carregada), a junção das páginas e o resumo de tela.

import { MONEY_MASK, actorLabel, describeEvent, formatDueDate, STAGES } from './business.js';
import { fortalezaAddDays, fortalezaDateKey } from './dates.js';

/** Tamanho da página pedida à API e quantas linhas cada "Ver mais" acrescenta. */
export const ACTIVITY_PAGE_SIZE = 10;

/** Ordem dos autores no filtro. A sessão do navegador grava como `joao` ("Jota", pelo `actorLabel`). */
export const ACTIVITY_ACTORS = Object.freeze(['ana', 'alfred', 'midas', 'argos', 'seneca', 'athena', 'joao']);

/** Autor ausente na Atividade: "Alguém" (nunca linha sem sujeito). */
export const ACTIVITY_NO_ACTOR = 'Alguém';

const TIME_ZONE = 'America/Fortaleza';

/** Hora de Fortaleza no jeito falado: "14h", "9h05". */
function spokenHour(date) {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: TIME_ZONE, hour: 'numeric', minute: '2-digit', hour12: false })
    .formatToParts(date);
  const hour = Number(parts.find((p) => p.type === 'hour')?.value) % 24;
  const minute = parts.find((p) => p.type === 'minute')?.value ?? '00';
  return minute === '00' ? `${hour}h` : `${hour}h${minute}`;
}

/**
 * Quando foi gravado, a partir do `created_at` (instante ISO) e do relógio injetado, no fuso de Fortaleza:
 * "hoje às 14h", "hoje às 9h05", "ontem", "28/11" (mesmo ano) ou "28/11/25" (outro ano).
 * Instante no futuro (relógio do aparelho atrasado) no mesmo dia continua "hoje às". Data inválida: null.
 */
export function activityWhen(createdAt, nowMs) {
  const at = typeof createdAt === 'string' ? Date.parse(createdAt) : NaN;
  if (!Number.isFinite(at) || !Number.isFinite(nowMs)) return null;
  const date = new Date(at);
  const day = fortalezaDateKey(date);
  const today = fortalezaDateKey(new Date(nowMs));
  if (day === today) return `hoje às ${spokenHour(date)}`;
  if (day === fortalezaAddDays(today, -1)) return 'ontem';
  return formatDueDate(day, today);
}

const AUTO_STAGE = /^De ([a-z_]+) para ([a-z_]+)$/;

/**
 * Resumo de tela de um item. A troca de estágio sem nota chega como "De negociacao para implantacao"
 * (a atividade não traz o payload): vira "Negociação → Implantação", como na linha do tempo.
 * O resto passa pela mesma regra da linha do tempo (dinheiro cita o autor pelo nome). Com valores
 * ocultos, valor em reais escrito no resumo também some.
 */
export function activitySummary(item, hidden = false) {
  const summary = String(item?.summary ?? '').trim();
  let payload = null;
  if (item?.kind === 'estagio') {
    const match = AUTO_STAGE.exec(summary);
    if (match && STAGES.includes(match[1]) && STAGES.includes(match[2])) payload = { from: match[1], to: match[2] };
  }
  const view = describeEvent({ kind: item?.kind, summary, payload });
  return { label: view.label, text: maskMoneyText(view.text, hidden) || 'Sem resumo' };
}

const MONEY_IN_TEXT = /R\$\s?\d[\d.]*(?:,\d{1,2})?/g;

/** Com valores ocultos, todo "R$ 1.500,00" escrito num resumo livre vira a máscara. */
export function maskMoneyText(text, hidden) {
  const value = String(text ?? '');
  return hidden ? value.replace(MONEY_IN_TEXT, MONEY_MASK) : value;
}

/** Quanto a sondagem dos autores vale em cache antes de ser refeita. */
export const ACTIVITY_PROBE_STALE_MS = 5 * 60_000;

/**
 * Autores com pelo menos uma gravação, pela sondagem leve (uma leitura `limit=1` por autor conhecido).
 * `probes`: [{ actor, data, isError }]. Sondagem vazia, que falhou ou que ainda não voltou não conta.
 */
export function activityProbeActors(probes) {
  const out = [];
  for (const probe of probes || []) {
    if (!probe?.actor || probe.isError || !Array.isArray(probe.data) || !probe.data.length) continue;
    out.push(probe.actor);
  }
  return out;
}

/**
 * Autores do filtro: "Todos" e quem tem gravação, na ordem fixa da tela: quem aparece na lista carregada
 * mais quem a sondagem achou (`probed`, de activityProbeActors), mesmo que só exista em página seguinte.
 * Sem sondagem (falhou ou não voltou), só a lista carregada. Autor fora da lista conhecida entra no fim.
 * O autor escolhido continua no filtro mesmo que tenha saído da lista (para dar para voltar a "Todos" sem
 * sumir o chip ativo). Um autor só (e nenhum escolhido): filtro não aparece (lista vazia).
 */
export function activityFilterOptions(items, selected = null, probed = []) {
  const seen = new Set(probed || []);
  for (const item of items || []) if (item?.actor) seen.add(item.actor);
  if (selected) seen.add(selected);
  if (seen.size < 2 && !selected) return [];
  const known = ACTIVITY_ACTORS.filter((actor) => seen.has(actor));
  const others = [...seen].filter((actor) => !ACTIVITY_ACTORS.includes(actor)).sort();
  return [
    { actor: null, label: 'Todos' },
    ...[...known, ...others].map((actor) => ({ actor, label: actorLabel(actor, ACTIVITY_NO_ACTOR) })),
  ];
}

/** Junta as páginas na ordem em que chegaram, sem repetir item (mesmo `id`) nem aceitar item sem id. */
export function mergeActivityPages(pages) {
  const seen = new Set();
  const out = [];
  for (const page of pages || []) {
    if (!Array.isArray(page)) continue;
    for (const item of page) {
      const id = item?.id;
      if (id === undefined || id === null || seen.has(id)) continue;
      seen.add(id);
      out.push(item);
    }
  }
  return out;
}

/**
 * Cursor da página seguinte: o `created_at` do último item, se a página veio cheia (pode haver mais).
 * Página menor que o limite (ou vazia) encerra: undefined, como o React Query espera.
 */
export function nextActivityCursor(page, limit = ACTIVITY_PAGE_SIZE) {
  if (!Array.isArray(page) || page.length < limit) return undefined;
  const last = page[page.length - 1]?.created_at;
  return typeof last === 'string' && last ? last : undefined;
}

/**
 * O que o bloco mostra: as primeiras `visible` linhas do que já chegou, e se ainda há o que mostrar
 * (sobra do que chegou ou página seguinte na API). `needsFetch`: o próximo "Ver mais" precisa da API.
 */
export function activityWindow(items, visible, hasNextPage) {
  const list = Array.isArray(items) ? items : [];
  const count = Math.max(0, Math.floor(Number(visible) || 0));
  const rows = list.slice(0, count);
  const buffered = list.length - rows.length;
  return {
    rows,
    canShowMore: buffered > 0 || Boolean(hasNextPage),
    needsFetch: buffered < ACTIVITY_PAGE_SIZE && Boolean(hasNextPage),
  };
}

/** Texto e alvo do registro de cada linha: negócio ou cliente tocável; registro apagado, sem toque. */
export function activityEntity(item) {
  const entity = item?.entity;
  if (!entity || !entity.id || (entity.type !== 'deal' && entity.type !== 'client')) {
    return { kind: null, id: null, title: 'Registro removido', clientName: null };
  }
  const title = String(entity.title || '').trim() || (entity.type === 'deal' ? 'Negócio' : 'Cliente');
  const clientName = entity.type === 'deal' ? String(entity.client?.name || '').trim() || null : null;
  return { kind: entity.type, id: entity.id, title, clientName };
}
