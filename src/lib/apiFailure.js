// Uma falha de API tem causas bem diferentes e cada uma pede uma mensagem diferente.
// "offline" = a escrita nem saiu do aparelho. "network" = saiu e a resposta não voltou:
// não dá para saber se gravou sem perguntar de novo ao servidor.
import { planDisplayName } from './planAccess.js';

export function kindFromStatus(status) {
  if (status === 401) return 'session';
  if (status === 402) return 'plan_required';
  if (status === 403) return 'forbidden';
  if (status === 404) return 'not_found';
  if (status >= 500) return 'server';
  if (status >= 400) return 'client';
  return 'unknown';
}

/** @returns {'session'|'plan_required'|'forbidden'|'offline'|'network'|'not_found'|'server'|'client'|'unknown'} */
export function classifyFailure(err) {
  if (!err) return 'unknown';
  if (err.kind) return err.kind;
  if (err.status) return kindFromStatus(err.status);
  return 'unknown';
}

const MESSAGES = {
  session: 'Sua sessão terminou. Entre de novo para continuar.',
  plan_required: 'Este recurso faz parte de um plano superior. Veja os planos disponíveis em Assinatura.',
  forbidden: 'Você não tem permissão para alterar isso.',
  offline: 'Sem conexão. Nada foi salvo; tente quando a rede voltar.',
  network: 'A conexão caiu no meio. Confira se a mudança ficou antes de repetir.',
  not_found: 'Esse item não existe mais. Atualizei a lista.',
  server: 'O servidor falhou ao salvar. Tente de novo.',
};

const CODE_MESSAGES = {
  billing_disabled: 'A assinatura ainda não está aberta. Sua conta segue liberada no beta.',
  invalid_document: 'CPF ou CNPJ inválido. Confira os números digitados e tente de novo.',
  already_subscribed: 'Você já tem uma assinatura ativa. Use a opção de trocar plano.',
  no_subscription: 'Não encontramos uma assinatura ativa nesta conta.',
  internal_plan: 'A conta principal já tem tudo liberado e não usa assinatura.',
  demo_account: 'A conta de demonstração não pode assinar planos. Crie sua conta para escolher um plano.',
  invalid_plan: 'Escolha um plano e um ciclo válidos antes de continuar.',
  invalid_preferences: 'Não foi possível salvar essas preferências. Confira suas escolhas e tente de novo.',
  rate_limited: 'Muitas tentativas em sequência. Aguarde alguns minutos e tente de novo.',
};

function planRequiredMessage(err) {
  const body = err?.body && typeof err.body === 'object' ? err.body : {};
  const required = body.required_plan || err?.required_plan;
  const planName = required ? planDisplayName(required) : '';
  if (body.read_only || err?.read_only) {
    return planName
      ? `Seus dados continuam visíveis, mas para editar de novo é preciso reativar o plano ${planName}.`
      : 'Seus dados continuam visíveis, mas para editar de novo é preciso reativar seu plano.';
  }
  return planName
    ? `Este recurso faz parte do plano ${planName}.`
    : MESSAGES.plan_required;
}

/** Mensagem para o usuário. `fallback` cobre o que não tem causa conhecida. */
export function failureMessage(err, fallback = 'Não deu para salvar. Tente de novo.') {
  const code = String(err?.body?.code || err?.code || '').trim();
  if (code === 'plan_required') return planRequiredMessage(err);
  if (code && CODE_MESSAGES[code]) return CODE_MESSAGES[code];

  const kind = classifyFailure(err);
  if (kind === 'plan_required') return planRequiredMessage(err);
  // Erro de pedido (400/409/422) já vem do servidor com a explicação em português ("A peça mudou desde a sua
  // leitura..."): usar a dele em vez de um texto genérico.
  const serverMessage = typeof err?.body?.message === 'string' ? err.body.message.trim() : '';
  if (kind === 'client' && serverMessage && serverMessage.length <= 300) return serverMessage;
  const base = MESSAGES[kind] || fallback;
  // O código curto casa com a linha [req] do log da API (campo rid).
  if (kind === 'server' && err?.requestId) return `${base} (ref. ${String(err.requestId).slice(0, 8)})`;
  return base;
}
