/**
 * Regras puras e textos da central de conexões de IA (/conexoes) e do resumo em Configurações.
 * Sem React e só imports relativos com extensão .js para rodar direto no Node.
 */
import { fortalezaDateKey } from '../../lib/dates.js';
import { getEntitlementAccess, isDemoAccess, isPlanEnforced } from '../../lib/planAccess.js';
import { groupScopesByArea } from './consentLogic.js';

export const CONNECTIONS_COPY = Object.freeze({
  title: 'Conexões de IA',
  description:
    'Ligue o ChatGPT, o Claude, o Muse ou outra IA compatível na sua conta. Ela só enxerga o que você permitir.',
  endpointLabel: 'Endereço para colar na sua IA',
  copyButton: 'Copiar endereço',
  copiedNotice: 'Endereço copiado.',
  testButton: 'Testar conexão',
  testingButton: 'Testando...',
  testEmpty:
    'Ainda não chegou nenhuma chamada da sua IA. Depois de conectar, peça para ela listar suas tarefas de hoje e teste de novo.',
  testError: 'Não deu para testar agora. Tente de novo em instantes.',
  stepsTitle: 'Como conectar',
  steps: Object.freeze([
    'Na sua IA, adicione um conector personalizado.',
    'Cole o endereço acima.',
    'Quando ela pedir, entre no Praxis e toque em Permitir.',
  ]),
  capabilitiesLabel: 'Pode fazer',
  neverUsed: 'ainda não usou',
  unverifiedBadge: 'Não verificada',
  appDestination: (display) => `app ${display}`,
  loopbackDestination: 'um programa no seu computador',
  disconnectButton: 'Desconectar',
  confirmTitle: (name) => `Desconectar ${name}?`,
  confirmBody: 'Ela perde o acesso na hora.',
  cancelButton: 'Cancelar',
  disconnectedNotice: (name) => `${name} desconectada.`,
  empty: 'Nenhuma IA conectada ainda.',
  loadError: 'Não deu para carregar suas conexões.',
  retryButton: 'Tentar de novo',
  disconnectError: 'Não deu para concluir agora. Tente de novo em instantes.',
  statusConnected: 'Conectada',
  statusDisconnected: 'Não conectada',
  manageButton: 'Gerenciar conexões',
  openHubButton: 'Abrir conexões',
  noAccessEnforcedBadge: 'Disponível no Pro',
  noAccessEnforcedTitle: 'Disponível no Pro',
  noAccessEnforcedDescription:
    'Conectar o ChatGPT, o Claude, o Muse ou outra IA faz parte do plano Pro. Escolha um plano para liberar o endereço da sua conta.',
  noAccessClosedBadge: 'Acesso fechado',
  noAccessClosedTitle: 'Conexão externa desligada nesta conta',
  noAccessClosedDescription:
    'A conexão com IAs externas ainda não está liberada para a sua conta. Você pode usar a Praxis IA aqui dentro ou ver os planos disponíveis.',
  demoBlockedTitle: 'A conta de exemplo não conecta IA externa.',
  demoBlockedDescription:
    'Peça seu convite para conectar o ChatGPT, o Claude, o Muse ou outra IA na sua própria conta.',
});

export const AI_PROVIDERS = Object.freeze([
  Object.freeze({
    id: 'chatgpt',
    name: 'ChatGPT',
    avatarName: 'ChatGPT',
    summary: 'Consulte seu dia, organize tarefas e marque hábitos direto numa conversa do ChatGPT.',
    steps: Object.freeze([
      'Copie o endereço acima.',
      'No ChatGPT, abra Configurações, vá em Conectores e toque em Adicionar conector personalizado.',
      'Cole o endereço e toque em Permitir quando o Praxis abrir.',
    ]),
  }),
  Object.freeze({
    id: 'claude',
    name: 'Claude',
    avatarName: 'Claude',
    summary: 'Leia tarefas, hábitos, metas e finanças e registre novidades direto no Claude.',
    steps: Object.freeze([
      'Copie o endereço acima.',
      'No Claude, abra Configurações, vá em Conectores e toque em Adicionar conector personalizado.',
      'Cole o endereço e toque em Permitir quando o Praxis abrir.',
    ]),
  }),
  Object.freeze({
    id: 'muse',
    name: 'Muse',
    avatarName: 'Muse',
    summary: 'Use suas tarefas, hábitos e rotina do Praxis direto dentro do Muse.',
    steps: Object.freeze([
      'Copie o endereço acima.',
      'No Muse, abra as configurações de conectores personalizados da sua conta.',
      'Cole o endereço e confirme em Permitir quando o Praxis abrir.',
    ]),
  }),
  Object.freeze({
    id: 'other',
    name: 'Outra IA',
    avatarName: 'IA',
    summary: 'Conecte qualquer assistente compatível que aceite conectores personalizados.',
    steps: Object.freeze([
      'Copie o endereço acima.',
      'Na sua IA, abra a opção de adicionar um conector personalizado.',
      'Cole o endereço e confirme em Permitir na tela do Praxis.',
    ]),
  }),
]);

const FORTALEZA_FULL_DATE = new Intl.DateTimeFormat('pt-BR', {
  timeZone: 'America/Fortaleza',
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
});

const FORTALEZA_TIME_HM = new Intl.DateTimeFormat('pt-BR', {
  timeZone: 'America/Fortaleza',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});

/** Retorna o host limpo da conexão (FROZEN 11.1) ou null quando ausente. */
export function getConnectionHost(connection) {
  const host = typeof connection?.host === 'string' ? connection.host.trim() : '';
  return host || null;
}

/**
 * Indica quando `destination` em `https` tem `display` diferente de `host` (Argos I-1, FROZEN 5.2).
 */
export function hasDifferentHttpsDestination(connection) {
  const host = getConnectionHost(connection);
  const destination = connection?.destination;
  if (!destination || typeof destination !== 'object' || destination.kind !== 'https') {
    return false;
  }
  const display = typeof destination.display === 'string' ? destination.display.trim() : '';
  if (!display || !host) return false;
  return display.toLowerCase() !== host.toLowerCase();
}

/**
 * Devolve o destino exibido na linha da conexão (FROZEN 12.6 + Argos I-1 / FROZEN 5.2):
 * - quando `destination.kind === 'https'` e `destination.display` difere do `host`, mostra `destination.display` (I-1);
 * - quando há `host` e não há divergência em `https`, mantém o `host`;
 * - sem `host`, usa `destination` (`app` -> "app {display}", `loopback` -> "um programa no seu computador", `https` -> "{display}");
 * - sem `host` e sem `destination` válido, devolve null.
 */
export function getConnectionDestination(connection) {
  const host = getConnectionHost(connection);
  const destination = connection?.destination;
  const kind = destination && typeof destination === 'object' ? destination.kind : null;
  const display = destination && typeof destination === 'object' && typeof destination.display === 'string'
    ? destination.display.trim()
    : '';

  if (kind === 'https' && display && (!host || display.toLowerCase() !== host.toLowerCase())) {
    return display;
  }

  if (host) return host;

  if (kind === 'loopback') {
    return CONNECTIONS_COPY.loopbackDestination;
  }
  if (kind === 'app') {
    return display ? CONNECTIONS_COPY.appDestination(display) : null;
  }
  if (kind === 'https') {
    return display || null;
  }
  return null;
}

/**
 * Devolve as partes visíveis da origem/destino para renderização sem perder o `host` nem esconder
 * um `destination.display` divergente em `https` (Argos I-1).
 */
export function getConnectionDisplayParts(connection) {
  const host = getConnectionHost(connection);
  const destinationText = getConnectionDestination(connection);
  const httpsDiff = hasDifferentHttpsDestination(connection);

  if (httpsDiff) {
    // Se display já começa com "host:" (ex.: evil.example:8443), mostra só o display para evitar repetição.
    const sameHostWithPort = destinationText.toLowerCase().startsWith(`${host.toLowerCase()}:`);
    return {
      hostLabel: sameHostWithPort ? null : host,
      destinationLabel: destinationText,
      isDifferentHttps: true,
      isMonospaceDestination: true,
    };
  }

  if (host) {
    return {
      hostLabel: host,
      destinationLabel: null,
      isDifferentHttps: false,
      isMonospaceDestination: true,
    };
  }

  return {
    hostLabel: null,
    destinationLabel: destinationText,
    isDifferentHttps: false,
    isMonospaceDestination: connection?.destination?.kind !== 'loopback',
  };
}

/** Indica quando o cartão deve mostrar o selo "Não verificada" (verified === false). */
export function isConnectionUnverified(connection) {
  return connection?.verified === false;
}

/**
 * Classifica uma conexão da API em um dos 4 cartões da central (`chatgpt`, `claude`, `muse`, `other`).
 * Segurança: cliente não verificado (`verified !== true`) nunca ocupa o cartão oficial de ChatGPT, Claude ou Muse.
 */
export function classifyConnectionProvider(connection) {
  if (!connection || typeof connection !== 'object') return 'other';
  if (connection.verified !== true) return 'other';

  const host = (getConnectionHost(connection) || '').toLowerCase();
  const name = String(connection.name || '').trim().toLowerCase();

  if (/(^|\.)(chatgpt\.com|openai\.com)$/.test(host) || (!host && name.includes('chatgpt'))) {
    return 'chatgpt';
  }
  if (/(^|\.)(claude\.ai|anthropic\.com)$/.test(host) || (!host && name.includes('claude'))) {
    return 'claude';
  }
  if (/(^|\.)(meta\.ai|meta\.com|muse\.meta\.com)$/.test(host) || (!host && /\bmuse\b/.test(name))) {
    return 'muse';
  }
  return 'other';
}

/** Agrupa as conexões retornadas por GET /api/oauth/connections pelos 4 provedores. */
export function groupConnectionsByProvider(connections) {
  const grouped = { chatgpt: [], claude: [], muse: [], other: [] };
  if (!Array.isArray(connections)) return grouped;
  for (const conn of connections) {
    const providerId = classifyConnectionProvider(conn);
    grouped[providerId].push(conn);
  }
  return grouped;
}

/**
 * Decide o modo de acesso da central de conexões (zero "Em breve"):
 * - `'demo'`: conta de exemplo;
 * - `'enabled'`: conta com `mcp_enabled` verdadeiro;
 * - `'plan_required'`: sem direito com `enforced` ligado -> "Disponível no Pro" + link `/assinatura`;
 * - `'closed'`: conexão externa desligada para esta conta -> explica por que e o que fazer.
 */
export function resolveConnectionsAccessMode(user) {
  if (isDemoAccess(user)) return 'demo';
  if (isPlanEnforced(user) && getEntitlementAccess(user, 'mcp') !== 'allowed') {
    return 'plan_required';
  }
  if (user?.mcp_enabled === true) return 'enabled';
  if (isPlanEnforced(user)) return 'plan_required';
  return 'closed';
}

/** Qualquer conta real liberada vê o passo a passo do Muse (sem "Em breve"). */
export function canViewMuseSteps(user) {
  return Boolean(user && !isDemoAccess(user));
}

/** Lista curta em português claro do que cada conexão ativa pode fazer. */
export function summarizeConnectionCapabilities(scopes = []) {
  const groups = groupScopesByArea(scopes);
  const functional = groups.filter((group) => group.id !== 'connection').map((group) => group.title);
  if (functional.length > 0) return functional;
  return groups.map((group) => group.title);
}

/** Formata horário HH:MM em America/Fortaleza. */
export function formatFortalezaTime(iso) {
  if (!iso) return '';
  const date = new Date(iso);
  if (!Number.isFinite(date.getTime())) return '';
  const parts = Object.fromEntries(
    FORTALEZA_TIME_HM.formatToParts(date)
      .filter((part) => part.type !== 'literal')
      .map((part) => [part.type, part.value]),
  );
  if (!parts.hour || !parts.minute) return '';
  return `${parts.hour}:${parts.minute}`;
}

/** Formata o retorno de GET /api/oauth/connections/test para o banner "Testar conexão". */
export function formatTestConnectionMessage(result) {
  if (!result || !result.has_call || !result.last_call) {
    return {
      ok: false,
      text: CONNECTIONS_COPY.testEmpty,
    };
  }
  const action = String(result.last_call.action_label || '').trim() || 'usou sua conta';
  const time = formatFortalezaTime(result.last_call.ts);
  return {
    ok: true,
    text: time
      ? `Funcionou: a IA ${action} às ${time}`
      : `Funcionou: a IA ${action}`,
  };
}

/** O cartão some em Configurações quando a conexão externa está desligada (404) ou não liberada/demo (403/401). */
export function shouldHideConnectionsCard(error) {
  if (!error) return false;
  const status = error.status;
  const code = String(error.body?.code || '').trim();
  return (
    status === 404
    || status === 403
    || status === 401
    || code === 'demo_account'
    || code === 'mcp_not_enabled'
  );
}

/** Formata ISO em dd/MM/yyyy no fuso America/Fortaleza. */
export function formatConnectionDate(iso) {
  if (!iso) return '';
  const date = new Date(iso);
  if (!Number.isFinite(date.getTime())) return '';
  const parts = Object.fromEntries(
    FORTALEZA_FULL_DATE.formatToParts(date)
      .filter((part) => part.type !== 'literal')
      .map((part) => [part.type, part.value]),
  );
  if (!parts.day || !parts.month || !parts.year) return '';
  return `${parts.day}/${parts.month}/${parts.year}`;
}

/** Formata último uso relativo em America/Fortaleza, ou "ainda não usou" quando ausente. */
export function formatLastUsed(iso, now = Date.now()) {
  if (!iso) return CONNECTIONS_COPY.neverUsed;
  const date = new Date(iso);
  if (!Number.isFinite(date.getTime())) return CONNECTIONS_COPY.neverUsed;

  const diffMs = Math.max(0, now - date.getTime());
  if (diffMs < 60_000) return 'há instantes';
  if (diffMs < 3_600_000) return `há ${Math.floor(diffMs / 60_000)} min`;
  if (diffMs < 86_400_000) return `há ${Math.floor(diffMs / 3_600_000)} h`;

  const thenKey = fortalezaDateKey(date);
  const nowKey = fortalezaDateKey(new Date(now));
  const days = Math.max(
    1,
    Math.round((Date.parse(`${nowKey}T00:00:00Z`) - Date.parse(`${thenKey}T00:00:00Z`)) / 86_400_000),
  );
  if (days === 1) return 'há 1 dia';
  if (days <= 30) return `há ${days} dias`;
  return `em ${formatConnectionDate(iso)}`;
}

/**
 * Copia o endereço via navigator.clipboard; sem permissão ou suporte, seleciona o texto do campo
 * e tenta document.execCommand('copy') como plano B.
 */
export async function copyEndpointText(text, { clipboard, inputEl, execCommand } = {}) {
  const value = String(text || '');
  if (!value) return { copied: false, selected: false };

  try {
    if (clipboard?.writeText) {
      await clipboard.writeText(value);
      return { copied: true, selected: false };
    }
  } catch {
    // Sem acesso à área de transferência: segue para o plano B por seleção do campo.
  }

  let selected = false;
  if (inputEl) {
    inputEl.focus?.();
    inputEl.select?.();
    inputEl.setSelectionRange?.(0, value.length);
    selected = true;
    try {
      if (execCommand?.('copy')) {
        return { copied: true, selected: true };
      }
    } catch {
      // Mantém o endereço selecionado no campo para cópia manual.
    }
  }

  return { copied: false, selected };
}
