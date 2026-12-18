import { randomUUID } from 'node:crypto';
import { METRICS, SIMPLE_TO_CANONICAL_STAGE, simpleStageOf } from '../../lib/contentVocabulary.js';
import { BusinessError, expectedRevision, invalid, isDate, oneOf, optionalText, plainBody, rejectUnknown, requiredText } from '../business/rules.js';
import { can, requirePermission } from './permissions.js';
import { availableMoves, cardFields, conflict, draftInput, filters, measurement, moveInput, movementFields, quickResultInput, simpleStageInput, stageOwner } from './rules.js';

const present = card => ({
  ...card,
  result: card.result === null ? null : JSON.parse(card.result),
  ai_draft: card.ai_draft == null ? null : JSON.parse(card.ai_draft),
});
const decisions = {
  approve: { kind: 'aprovou', stage: 'aprovacao' },
  reject: { kind: 'reprovou', stage: 'pauta' },
  'request-adjustment': { kind: 'pediu_ajuste', stage: 'roteiro' },
};

// O histórico vem em ordem de gravação. Uma edição após aprovar pede outra leitura do João.
const approvedForProduction = (card, events) => card.stage === 'aprovacao' && events.at(-1)?.kind === 'aprovou';
// approved_revision é deduzido: cada evento depois de 'criado' (revisão 0) soma 1 à revisão, como em change().
// content_events não tem campo livre para guardar a revisão; a premissa fica travada em teste.

async function loadCard(tx, id) {
  const card = await tx.contentCards.get(id);
  if (!card) throw new BusinessError(404, 'not_found', 'Peça não encontrada.');
  return card;
}

export function createContentService({ storage, tasks, now = () => new Date() }) {
  async function list(query, actor, scope = {}) {
    return {
      cards: (await storage.contentCards.list(filters(query, scope))).map(present),
      can_create: can(actor, 'edit') && !scope.readOnly,
    };
  }

  function detail(id, actor) {
    return storage.transaction(async tx => {
      const card = await loadCard(tx, id);
      const events = await tx.contentEvents.list({ card_id: id });
      const approved = approvedForProduction(card, events);
      const lastApproveIndex = events.findLastIndex(event => event.kind === 'aprovou');
      const approved_revision = lastApproveIndex === -1
        ? null
        : Math.max(0, card.revision - (events.length - 1 - lastApproveIndex));
      const approved_at = lastApproveIndex === -1 ? null : events[lastApproveIndex].created_at;
      // Só a edição feita sem a peça sair da aprovação invalida o aprovou. Reprovar ou pedir ajuste
      // tira a peça da etapa: ao voltar, é um ciclo novo aguardando a primeira leitura.
      const leftReview = lastApproveIndex !== -1
        && events.slice(lastApproveIndex + 1).some(event => event.to_stage !== 'aprovacao');
      const approval_invalidated = Boolean(
        card.stage === 'aprovacao' && !approved && lastApproveIndex !== -1 && !leftReview,
      );
      const actions = { edit: can(actor, 'edit'), moves: availableMoves(card, actor, approved),
        review: can(actor, 'review') && card.stage === 'aprovacao' && !approved,
        result: can(actor, 'record') && ['publicado', 'medido'].includes(card.stage),
        remind: can(actor, 'remind'),
        simple: can(actor, 'simple') };
      return {
        ...present(card),
        approved,
        approved_revision,
        approved_at,
        approval_invalidated,
        actions,
        events: events.reverse(),
      };
    });
  }

  async function create(body, actor, scope = {}) {
    requirePermission(actor, 'edit');
    const fields = cardFields(body, true, scope);
    return storage.transaction(async tx => {
      const at = now().toISOString();
      const card = { id: randomUUID(), reference_url: null, target_date: null, script_text: null, script_url: null,
        produced_url: null, published_url: null, published_at: null, result: null, learning: null, ai_draft: null, ...fields,
        stage: 'ideia', owner: stageOwner.ideia, revision: 0, created_at: at, updated_at: at };
      await tx.contentCards.reserve();
      await tx.contentEvents.reserve();
      await tx.contentCards.create(card);
      await tx.contentEvents.create({ id: randomUUID(), card_id: card.id, actor, kind: 'criado', from_stage: null,
        to_stage: card.stage, comment: null, created_at: at });
      return present(card);
    });
  }
  function change(id, body, actor, plan) {
    const revision = expectedRevision(plainBody(body));
    return storage.transaction(async tx => {
      const card = await loadCard(tx, id);
      if (revision !== card.revision) throw new BusinessError(409, 'REVISION_CHANGED',
        'A peça mudou desde a sua leitura. Confira a ficha atualizada.', { current_revision: card.revision });
      const at = now().toISOString();
      const update = await plan(card, tx, at);
      if (!update) return present(card);
      const fields = { ...update.fields, revision: revision + 1, updated_at: at };
      await tx.contentEvents.reserve();
      await tx.contentCards.patch(id, fields);
      await tx.contentEvents.create({ id: randomUUID(), card_id: id, actor, kind: update.kind,
        from_stage: card.stage, to_stage: fields.stage ?? card.stage, comment: update.comment ?? null, created_at: at });
      return present({ ...card, ...fields });
    });
  }

  function edit(id, body, actor, scope = {}) {
    requirePermission(actor, 'edit');
    const fields = cardFields(body, false, scope);
    return change(id, body, actor, card => {
      if (Object.entries(fields).every(([key, value]) => card[key] === value)) return null;
      return { kind: 'nota', fields, comment: 'Ficha atualizada.' };
    });
  }
  function move(id, body, actor) {
    requirePermission(actor, 'edit');
    const stage = moveInput(body);
    if (stage === 'produzido') requirePermission(actor, 'produce');
    if (stage === 'publicado') requirePermission(actor, 'record');
    return change(id, body, actor, async (card, tx, at) => {
      if (stage === card.stage) return null;
      const approved = stage === 'produzido' && approvedForProduction(card, await tx.contentEvents.list({ card_id: id }));
      if (!availableMoves(card, actor, approved).includes(stage)) throw conflict('invalid_transition', 'Essa mudança não está disponível nesta etapa.');
      return { kind: 'moveu', fields: movementFields(stage, body, at) };
    });
  }
  function review(id, action, body, actor) {
    requirePermission(actor, 'review');
    rejectUnknown(plainBody(body), ['expected_revision', 'comment']);
    const { kind, stage } = decisions[action];
    const comment = action === 'approve' ? optionalText(body.comment ?? null, 'Comentário')
      : requiredText(body.comment, 'comment_required', 'Escreva o que precisa mudar na peça.');
    return change(id, body, actor, async (card, tx) => {
      if (card.stage !== 'aprovacao' || approvedForProduction(card, await tx.contentEvents.list({ card_id: id }))) {
        throw conflict('not_awaiting_review', 'A peça precisa estar aguardando aprovação.');
      }
      return { kind, fields: { stage, owner: stageOwner[stage] }, comment };
    });
  }
  function recordResult(id, body, actor) {
    requirePermission(actor, 'record');
    rejectUnknown(plainBody(body), ['expected_revision', 'result', 'learning']);
    return change(id, body, actor, card => {
      if (!['publicado', 'medido'].includes(card.stage)) throw conflict('publication_required', 'Registre a publicação antes de medir o resultado.');
      const result = measurement(body.result);
      const learning = Object.hasOwn(body, 'learning') ? optionalText(body.learning, 'Aprendizado') : card.learning;
      if (card.result === result && card.learning === learning) return null;
      return { kind: 'resultado', fields: { stage: 'medido', owner: stageOwner.medido, result, learning } };
    });
  }
  async function remind(id, body, actor) {
    requirePermission(actor, 'remind');
    rejectUnknown(plainBody(body), ['date', 'time']);
    if (!isDate(body.date) || typeof body.time !== 'string' || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(body.time)) {
      throw invalid('invalid_reminder', 'Escolha uma data e um horário válidos para a revisão.');
    }
    const card = await loadCard(storage, id);
    const result = await tasks.create({ title: 'Revisar “' + card.title + '”', date: body.date, time: body.time,
      description: 'Ficha da peça na Praxis: /conteudo?peca=' + encodeURIComponent(id), source: 'conteudo' });
    if (result.status === 409) throw new BusinessError(409, 'task_exists', result.body.error, { existing: result.body.existing });
    if (result.status !== 201) throw new BusinessError(result.status, 'task_write_failed', 'Não foi possível criar a tarefa de revisão.');
    return result.body;
  }
  function moveSimpleStage(id, body, actor) {
    requirePermission(actor, 'simple');
    const simpleStage = simpleStageInput(body);
    return change(id, body, actor, (card, _tx, at) => {
      // Mantém a etapa detalhada quando já pertence ao mesmo grupo visual (zero perda de dado).
      if (simpleStageOf(card.stage) === simpleStage) return null;
      const target = SIMPLE_TO_CANONICAL_STAGE[simpleStage];
      const fields = { stage: target, owner: stageOwner[target] };
      if (target === 'publicado' && !card.published_at) fields.published_at = at;
      return { kind: 'moveu', fields };
    });
  }
  function recordQuickResult(id, body, actor) {
    requirePermission(actor, 'simple');
    const input = quickResultInput(body);
    return change(id, body, actor, (card, _tx, at) => {
      const prev = card.result ? JSON.parse(card.result) : {};
      const next = { ...prev };
      if (Object.hasOwn(input, 'views')) {
        if (input.views === null) delete next.alcance;
        else next.alcance = input.views;
      }
      if (Object.hasOwn(input, 'comments')) {
        if (input.comments === null) delete next.comentarios;
        else next.comentarios = input.comments;
      }
      const hasAnyMetric = Object.keys(METRICS).some(key => next[key] != null);
      const resultJson = hasAnyMetric ? JSON.stringify({ ...next, measured_at: at }) : null;
      const learning = Object.hasOwn(input, 'learning') ? input.learning : card.learning;
      if (resultJson === card.result && learning === card.learning) return null;
      const fields = { result: resultJson, learning };
      if (resultJson !== null && card.stage !== 'medido') {
        fields.stage = 'medido';
        fields.owner = stageOwner.medido;
      }
      return { kind: 'resultado', fields };
    });
  }
  function saveDraft(id, body, actor) {
    requirePermission(actor, 'simple');
    const { kind, text } = draftInput(body);
    return change(id, body, actor, (_card, _tx, at) => {
      // Grava apenas em ai_draft: nunca sobrescreve título nem roteiro sem aceite explícito.
      const ai_draft = JSON.stringify({ kind, text, created_at: at });
      const comment = kind === 'idea' ? 'Rascunho de ideia salvo pela PraxIA.' : 'Rascunho de roteiro salvo pela PraxIA.';
      return { kind: 'rascunho_ia', fields: { ai_draft }, comment };
    });
  }
  function acceptDraft(id, body, actor) {
    requirePermission(actor, 'simple');
    const raw = plainBody(body);
    rejectUnknown(raw, ['expected_revision', 'mode']);
    const mode = raw.mode === undefined ? 'replace' : oneOf(raw.mode, ['replace', 'append'], 'invalid_draft_mode', 'Modo de aceite');
    return change(id, body, actor, card => {
      if (!card.ai_draft) throw conflict('no_draft', 'Não há rascunho da PraxIA para aceitar.');
      const draft = JSON.parse(card.ai_draft);
      const script_text = mode === 'append' && card.script_text
        ? card.script_text + '\n\n' + draft.text
        : draft.text;
      return { kind: 'nota', fields: { script_text, ai_draft: null }, comment: 'Rascunho da PraxIA aceito.' };
    });
  }
  function discardDraft(id, body, actor) {
    requirePermission(actor, 'simple');
    rejectUnknown(plainBody(body), ['expected_revision']);
    return change(id, body, actor, card => {
      if (!card.ai_draft) return null;
      return { kind: 'nota', fields: { ai_draft: null }, comment: 'Rascunho da PraxIA descartado.' };
    });
  }
  return {
    list, detail, create, edit, move, moveSimpleStage, review,
    recordResult, recordQuickResult, saveDraft, acceptDraft, discardDraft, remind,
  };
}
