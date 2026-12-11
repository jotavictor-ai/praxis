/**
 * Regras puras e textos da tela de autorização OAuth/MCP (/conectar-ia/autorizar).
 * Sem React e sem aliases Vite para rodar direto com /usr/bin/node --test.
 */

export const SCOPE_ORDER = Object.freeze([
  'routine:read',
  'routine:write',
  'finance:read',
  'business:read',
  'business:write',
  'crm:read',
  'governance:read',
  'offline_access',
]);

export const SCOPE_COPY = Object.freeze({
  'routine:read': 'Ver suas tarefas, hábitos, metas, frentes e revisão',
  'routine:write': 'Criar tarefas, concluir ou reabrir, marcar hábitos, anotar capturas e itens de compra',
  'finance:read': 'Ver o resumo das suas finanças',
  'business:read': 'Ver a visão geral dos seus negócios',
  'business:write': 'Registrar notas, entregas e decisões nos seus negócios',
  'crm:read': 'Ver contas esfriando e metas do CRM',
  'governance:read': 'Ver aprovações pendentes e atividade recente',
  offline_access: 'Continuar conectada sem pedir para você entrar de novo',
});

export const CONSENT_COPY = Object.freeze({
  brand: 'Praxis',
  title: (name) => `${name} quer acessar sua conta`,
  subtitle: 'Ela vai agir no seu Praxis em seu nome. Você desconecta quando quiser em Configurações.',
  accountLine: (name) => `Conectando à conta de ${name}. Não é você?`,
  signOut: 'Sair',
  scopesHeading: 'O que ela vai poder fazer',
  forbiddenLine:
    'Ela nunca vai aprovar conteúdo, disparar WhatsApp, confirmar dinheiro, exportar seus dados ou apagar limites de orçamento. Isso continua só com você.',
  allow: 'Permitir acesso',
  cancel: 'Cancelar',
  submitting: 'Conectando...',
  approved: (name) => `Pronto. Voltando para ${name}.`,
  cancelled: (name) => `Conexão cancelada. Voltando para ${name}.`,
  errors: Object.freeze({
    demo_account: Object.freeze({
      title: 'A conta de exemplo não conecta IA.',
      body: 'Peça seu convite para conectar a IA que você usa na sua própria conta.',
      cta: 'Pedir convite',
    }),
    mcp_not_enabled: Object.freeze({
      title: 'A conexão de IA ainda não está aberta para esta conta.',
      cta: 'Voltar ao Praxis',
    }),
    request_expired: Object.freeze({
      title: 'Este pedido de conexão expirou.',
      body: 'Volte para a sua IA e tente conectar de novo.',
    }),
    request_not_found: Object.freeze({
      title: 'Não achamos este pedido de conexão.',
      body: 'Volte para a sua IA e tente de novo.',
    }),
    submit_failed: Object.freeze({
      title: 'Não deu para concluir agora.',
      body: 'Tente de novo em instantes.',
      message: 'Não deu para concluir agora. Tente de novo em instantes.',
      cta: 'Tentar de novo',
    }),
    no_access: Object.freeze({
      title: 'Esta IA pediu acesso a partes do Praxis que você não usa.',
      cta: 'Voltar para a sua IA',
    }),
  }),
});

/**
 * Calcula os escopos concedidos conforme FROZEN seção 6:
 * - sempre: routine:read, routine:write, offline_access
 * - finance:read quando módulo financas ligado
 * - business:read e business:write quando módulo negocios ligado
 * - crm:read quando módulo crm ligado
 * - governance:read só quando account.is_owner é verdadeiro
 * - quando requestedScopes vier preenchido, vale a interseção com ele.
 */
export function computeGrantedScopes({ enabledModules = {}, isOwner = false, requestedScopes = null } = {}) {
  const modules = enabledModules && typeof enabledModules === 'object' ? enabledModules : {};
  const eligible = [];

  for (const scope of SCOPE_ORDER) {
    if (scope === 'routine:read' || scope === 'routine:write' || scope === 'offline_access') {
      eligible.push(scope);
    } else if (scope === 'finance:read') {
      if (Boolean(modules.financas)) eligible.push(scope);
    } else if (scope === 'business:read' || scope === 'business:write') {
      if (Boolean(modules.negocios)) eligible.push(scope);
    } else if (scope === 'crm:read') {
      if (Boolean(modules.crm)) eligible.push(scope);
    } else if (scope === 'governance:read') {
      if (Boolean(isOwner)) eligible.push(scope);
    }
  }

  if (Array.isArray(requestedScopes) && requestedScopes.length > 0) {
    const requestedSet = new Set(requestedScopes.map((item) => String(item || '').trim()));
    return eligible.filter((scope) => requestedSet.has(scope));
  }

  return eligible;
}

/** Frase de destino conforme redirect.kind (https, app, loopback). */
export function formatRedirectDestination(redirect) {
  const kind = redirect?.kind;
  const label = String(redirect?.label || '').trim();
  if (kind === 'https' && label) {
    return `Depois de permitir, você volta para ${label}.`;
  }
  if (kind === 'app' && label) {
    return `Depois de permitir, você volta para o app ${label}.`;
  }
  return 'Depois de permitir, você volta para um programa no seu computador.';
}

/** Classifica erros de GET /api/oauth/requests/:id e POST .../decision nos estados do COPY. */
export function classifyConsentError(err) {
  const status = err?.status;
  const code = String(err?.body?.code || '').trim();

  if (code === 'demo_account') return 'demo_account';
  if (code === 'mcp_not_enabled') return 'mcp_not_enabled';
  if (code === 'request_expired' || code === 'request_used' || status === 410 || status === 409) {
    return 'request_expired';
  }
  if (code === 'request_not_found' || status === 404) return 'request_not_found';
  if (code === 'csrf_invalid' || code === 'invalid_scope') return 'submit_failed';
  return 'submit_failed';
}

const BLOCKED_REDIRECT_PROTOCOLS = new Set(['javascript:', 'data:', 'vbscript:', 'blob:', 'file:', 'about:']);

/**
 * Segunda trava do retorno: o servidor já valida o redirect_uri, mas a tela só navega para um
 * endereço que não executa nada na página (nunca javascript:, data:, vbscript:, blob:, file: ou about:).
 */
export function isNavigableRedirect(url) {
  if (typeof url !== 'string' || !url.trim()) return false;
  let parsed;
  try {
    parsed = new URL(url.trim());
  } catch {
    return false;
  }
  return !BLOCKED_REDIRECT_PROTOCOLS.has(parsed.protocol.toLowerCase());
}

/** Primeira letra maiúscula do nome da IA para o círculo de identidade (sem logo na V1). */
export function getClientInitial(name) {
  const clean = String(name || '').trim();
  if (!clean) return 'I';
  const [first] = Array.from(clean);
  return (first || 'I').toLocaleUpperCase('pt-BR');
}
