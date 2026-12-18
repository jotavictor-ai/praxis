/**
 * Regras puras e textos da tela de autorização OAuth/MCP (/conectar-ia/autorizar).
 * Sem React e sem aliases Vite para rodar direto com /usr/bin/node --test.
 */

export const SCOPE_ORDER = Object.freeze([
  'routine:read',
  'routine:write',
  'finance:read',
  'finance:write',
  'business:read',
  'business:write',
  'crm:read',
  'governance:read',
  'offline_access',
]);

export const SCOPE_COPY = Object.freeze({
  'routine:read': 'Ver suas tarefas, hábitos, agenda, foco, metas, ideias, compras e revisão',
  'routine:write': 'Criar e editar tarefas, hábitos, foco, metas, ideias, capturas e compras',
  'finance:read': 'Ver o resumo e os lançamentos das suas finanças',
  'finance:write': 'Lançar entradas e saídas manuais nas suas finanças',
  'business:read': 'Ver a visão geral dos seus negócios, clientes e quadro de conteúdo',
  'business:write': 'Criar e preparar conteúdo e registrar notas nos seus negócios',
  'crm:read': 'Ver contas esfriando e metas do CRM',
  'governance:read': 'Ver aprovações pendentes e atividade recente',
  offline_access: 'Continuar conectada sem pedir para você entrar de novo',
});

export const CONSENT_COPY = Object.freeze({
  brand: 'Praxis',
  title: (name) => `${name} quer acessar sua conta`,
  unverifiedTitle: 'Uma IA não verificada quer acessar sua conta',
  verifiedBadge: 'Verificada',
  unverifiedBadge: 'Não verificada',
  unverifiedNotice: (name) =>
    `Ela se apresenta como ${name}, mas o Praxis não confirma quem ela é. Só permita se foi você que pediu essa conexão agora.`,
  subtitle: 'Ela vai agir no seu Praxis em seu nome. Você desconecta quando quiser em Conexões de IA.',
  accountLine: (name) => `Conectando à conta de ${name}. Não é você?`,
  signOut: 'Sair',
  scopesHeading: 'O que ela vai poder fazer',
  forbiddenLine:
    'Ela nunca vai aprovar conteúdo, disparar WhatsApp, confirmar dinheiro, exportar seus dados ou apagar sua conta. Isso continua só com você.',
  allow: 'Permitir',
  cancel: 'Agora não',
  submitting: 'Conectando...',
  approved: (name) => `Pronto. Voltando para ${name}.`,
  cancelled: (name) => `Conexão cancelada. Voltando para ${name}.`,
  approvedUnverified: 'Pronto. Voltando para a sua IA.',
  cancelledUnverified: 'Conexão cancelada. Voltando para a sua IA.',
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
 * Agrupa escopos concedidos por área em português claro para a tela de consentimento
 * e para a lista de conexões ativas (sem jargão técnico).
 */
export function groupScopesByArea(scopes = []) {
  const granted = new Set(Array.isArray(scopes) ? scopes : []);
  const groups = [];

  const hasRoutineRead = granted.has('routine:read');
  const hasRoutineWrite = granted.has('routine:write');
  if (hasRoutineRead || hasRoutineWrite) {
    groups.push({
      id: 'routine',
      icon: 'routine',
      title: hasRoutineRead && hasRoutineWrite
        ? 'Ver e organizar suas tarefas e hábitos'
        : hasRoutineRead
          ? 'Ver suas tarefas e hábitos'
          : 'Organizar suas tarefas e hábitos',
      detail: 'Inclui agenda, foco, metas, ideias, compras e revisão.',
      scopes: [hasRoutineRead && 'routine:read', hasRoutineWrite && 'routine:write'].filter(Boolean),
    });
  }

  const hasFinanceRead = granted.has('finance:read');
  const hasFinanceWrite = granted.has('finance:write');
  if (hasFinanceRead || hasFinanceWrite) {
    groups.push({
      id: 'finance',
      icon: 'finance',
      title: hasFinanceRead && hasFinanceWrite
        ? 'Ver e lançar suas finanças'
        : hasFinanceRead
          ? 'Ver suas finanças'
          : 'Lançar movimentações nas suas finanças',
      detail: hasFinanceWrite
        ? 'Resumo do mês e lançamentos manuais.'
        : 'Resumo do mês, contas e gastos por categoria.',
      scopes: [hasFinanceRead && 'finance:read', hasFinanceWrite && 'finance:write'].filter(Boolean),
    });
  }

  const hasBizRead = granted.has('business:read');
  const hasBizWrite = granted.has('business:write');
  if (hasBizRead || hasBizWrite) {
    groups.push({
      id: 'business',
      icon: 'business',
      title: hasBizRead && hasBizWrite
        ? 'Ver e atualizar seus negócios e conteúdo'
        : hasBizRead
          ? 'Ver seus negócios e conteúdo'
          : 'Atualizar seus negócios e conteúdo',
      detail: hasBizWrite
        ? 'Clientes, projetos, notas e peças até aprovação.'
        : 'Clientes, projetos e quadro de conteúdo.',
      scopes: [hasBizRead && 'business:read', hasBizWrite && 'business:write'].filter(Boolean),
    });
  }

  if (granted.has('crm:read')) {
    groups.push({
      id: 'crm',
      icon: 'crm',
      title: 'Ver contas e metas do CRM',
      detail: 'Carteira de contas e metas do mês.',
      scopes: ['crm:read'],
    });
  }

  if (granted.has('governance:read')) {
    groups.push({
      id: 'governance',
      icon: 'governance',
      title: 'Ver aprovações e atividade da conta',
      detail: 'Aprovações pendentes e histórico recente.',
      scopes: ['governance:read'],
    });
  }

  if (granted.has('offline_access')) {
    groups.push({
      id: 'connection',
      icon: 'connection',
      title: 'Manter a conexão ativa',
      detail: 'Sem pedir para você entrar de novo a cada conversa.',
      scopes: ['offline_access'],
    });
  }

  return groups;
}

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
    } else if (scope === 'finance:read' || scope === 'finance:write') {
      if (Boolean(modules.financas)) eligible.push(scope);
    } else if (scope === 'business:read' || scope === 'business:write') {
      if (Boolean(modules.negocios)) eligible.push(scope);
    } else if (scope === 'crm:read') {
      if (Boolean(isOwner) && Boolean(modules.crm)) eligible.push(scope);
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

/**
 * Decide título, aviso, selo e mensagens de fim a partir de client (FROZEN 11.1 + COPY).
 * Se verified faltar ou não for true, trata a IA como não verificada (falha fechada).
 */
export function resolveClientIdentity(client) {
  const verified = client?.verified === true;
  const declaredName = String(client?.name || '').trim() || 'Aplicativo IA';
  const host = String(client?.client_id_host || '').trim() || null;

  if (verified) {
    return {
      verified: true,
      declaredName,
      title: CONSENT_COPY.title(declaredName),
      notice: null,
      badge: host,
      approvedMessage: CONSENT_COPY.approved(declaredName),
      cancelledMessage: CONSENT_COPY.cancelled(declaredName),
    };
  }

  return {
    verified: false,
    declaredName,
    title: CONSENT_COPY.unverifiedTitle,
    notice: CONSENT_COPY.unverifiedNotice(declaredName),
    badge: CONSENT_COPY.unverifiedBadge,
    approvedMessage: CONSENT_COPY.approvedUnverified,
    cancelledMessage: CONSENT_COPY.cancelledUnverified,
  };
}

/** Frase de destino conforme redirect.kind (https, app, loopback), usando display ou label. */
export function formatRedirectDestination(redirect) {
  const kind = redirect?.kind;
  const target = String(redirect?.display || '').trim() || String(redirect?.label || '').trim();
  if (kind === 'https' && target) {
    return `Depois de permitir, você volta para ${target}.`;
  }
  if (kind === 'app' && target) {
    return `Depois de permitir, você volta para o app ${target}.`;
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

const CONTROL_OR_SPACE_RE = /[\u0000-\u001F\u007F-\u009F\s]/;
const LOOPBACK_HOSTS = new Set(['127.0.0.1', '[::1]', 'localhost']);
const FORBIDDEN_SCHEME_PREFIXES = Object.freeze([
  'ms-',
  'microsoft',
  'search-ms',
  'x-safari',
  'googlechrome',
  'firefox',
  'opera',
  'brave',
  'edge',
  'chrome',
  'moz-',
]);
const FORBIDDEN_EXACT_SCHEMES = new Set([
  'view-source',
  'jar',
  'intent',
  'res',
  'shell',
  'file',
  'smb',
  'javascript',
  'data',
  'vbscript',
  'blob',
  'about',
  'ws',
  'wss',
  'ftp',
  'mk',
  'its',
]);
const ALLOWED_APP_SCHEMES = new Set([
  'cursor',
  'vscode',
  'vscode-insiders',
  'windsurf',
  'zed',
  'raycast',
]);
const FORBIDDEN_REVERSE_DOMAIN_PREFIXES = Object.freeze(['x-', 'vnd.']);
const REVERSE_DOMAIN_SCHEME_RE = /^[a-z][a-z0-9-]*(\.[a-z0-9-]+)+$/;

/**
 * Segunda trava do retorno por lista de permissão (FROZEN 11.2 e 12.8):
 * 1. Recusa prefixos perigosos e esquemas exatos proibidos antes de qualquer regra;
 * 2. Aceita https sem usuário e senha;
 * 3. Aceita http apenas em loopback (127.0.0.1, [::1], localhost) sem usuário e senha;
 * 4. Aceita esquema próprio da lista curta ou em domínio invertido com ponto (RFC 8252 §7.1),
 *    recusando prefixos x- e vnd. no domínio invertido;
 * 5. Recusa todo o resto.
 */
export function isNavigableRedirect(url) {
  if (typeof url !== 'string') return false;
  const trimmed = url.trim();
  if (!trimmed || CONTROL_OR_SPACE_RE.test(trimmed) || trimmed.includes('#')) {
    return false;
  }

  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    return false;
  }

  if (parsed.hash) return false;

  const scheme = parsed.protocol.endsWith(':')
    ? parsed.protocol.slice(0, -1).toLowerCase()
    : '';
  if (!scheme) return false;

  if (
    FORBIDDEN_SCHEME_PREFIXES.some((prefix) => scheme.startsWith(prefix))
    || FORBIDDEN_EXACT_SCHEMES.has(scheme)
  ) {
    return false;
  }

  if (scheme === 'https') {
    const host = parsed.hostname.toLowerCase();
    return Boolean(host) && !parsed.username && !parsed.password;
  }

  if (scheme === 'http') {
    const host = parsed.hostname.toLowerCase();
    return LOOPBACK_HOSTS.has(host) && !parsed.username && !parsed.password;
  }

  if (ALLOWED_APP_SCHEMES.has(scheme)) {
    // I-4 (reteste 2): userinfo (`user@`) em esquema de app é recusado, como no https.
    return !parsed.username && !parsed.password;
  }

  if (FORBIDDEN_REVERSE_DOMAIN_PREFIXES.some((prefix) => scheme.startsWith(prefix))) {
    return false;
  }

  return REVERSE_DOMAIN_SCHEME_RE.test(scheme) && !parsed.username && !parsed.password;
}

/** Primeira letra maiúscula do nome da IA para o círculo de identidade (sem logo na V1). */
export function getClientInitial(name) {
  const clean = String(name || '').trim();
  if (!clean) return 'I';
  const [first] = Array.from(clean);
  return (first || 'I').toLocaleUpperCase('pt-BR');
}
