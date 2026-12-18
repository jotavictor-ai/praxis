/**
 * Regras puras e textos da central de conexões de IA (/conexoes) e do resumo em Configurações.
 * Sem React e só imports relativos com extensão .js para rodar direto no Node.
 */
import { fortalezaDateKey } from '../../lib/dates.js';
import { getEntitlementAccess, isDemoAccess, isLegacyOwnerUser, isPlanEnforced } from '../../lib/planAccess.js';

export const CONNECTIONS_COPY = Object.freeze({
  title: 'Conexões de IA',
  description:
    'Ligue o ChatGPT, o Claude ou outra IA compatível na sua conta. Ela só enxerga o que você permitir.',
  endpointLabel: 'Endereço para colar na sua IA',
  copyButton: 'Copiar endereço',
  copiedNotice: 'Endereço copiado.',
  stepsTitle: 'Como conectar',
  steps: Object.freeze([
    'Na sua IA, adicione um conector personalizado.',
    'Cole o endereço acima.',
    'Quando ela pedir, entre no Praxis e toque em Permitir acesso.',
  ]),
  neverUsed: 'ainda não usou',
  unverifiedBadge: 'Não verificada',
  appDestination: (display) => `app ${display}`,
  loopbackDestination: 'um programa no seu computador',
  disconnectButton: 'Desligar',
  confirmTitle: (name) => `Desligar ${name}?`,
  confirmBody: 'Ela perde o acesso na hora.',
  cancelButton: 'Cancelar',
  disconnectedNotice: (name) => `${name} desligada.`,
  empty: 'Nenhuma IA conectada ainda.',
  loadError: 'Não deu para carregar suas conexões.',
  retryButton: 'Tentar de novo',
  disconnectError: 'Não deu para concluir agora. Tente de novo em instantes.',
  statusConnected: 'Ligada',
  statusDisconnected: 'Desligada',
  comingSoonBadge: 'Em breve',
  museTestingBadge: 'em teste',
  manageButton: 'Gerenciar conexões',
  openHubButton: 'Abrir conexões',
  noAccessEnforcedBadge: 'Disponível no Pro',
  noAccessEnforcedTitle: 'Disponível no Pro',
  noAccessEnforcedDescription:
    'Ligue o ChatGPT, o Claude ou outra IA compatível à sua conta para consultar e organizar sua rotina de lá.',
  noAccessBetaTitle: 'Em breve para a sua conta',
  noAccessBetaDescription:
    'Em breve você poderá ligar o ChatGPT, o Claude ou outra IA compatível direto ao seu Praxis.',
  demoBlockedTitle: 'A conta de exemplo não conecta IA externa.',
  demoBlockedDescription:
    'Peça seu convite para ligar o ChatGPT, o Claude ou outra IA compatível na sua própria conta.',
});

export const AI_PROVIDERS = Object.freeze([
  Object.freeze({
    id: 'chatgpt',
    name: 'ChatGPT',
    avatarName: 'ChatGPT',
    summary: 'Consulte seu dia, anote tarefas e marque hábitos direto numa conversa do ChatGPT.',
    steps: Object.freeze([
      'Copie o endereço para colar na sua IA acima.',
      'No ChatGPT, abra Configurações, vá em Conectores e adicione um conector personalizado.',
      'Cole o endereço e entre no Praxis quando ele pedir para permitir o acesso.',
    ]),
  }),
  Object.freeze({
    id: 'claude',
    name: 'Claude',
    avatarName: 'Claude',
    summary: 'Leia suas tarefas, hábitos e finanças e registre novidades direto no Claude.',
    steps: Object.freeze([
      'Copie o endereço para colar na sua IA acima.',
      'No Claude, abra Configurações, vá em Conectores e toque em Adicionar conector personalizado.',
      'Cole o endereço e toque em Permitir acesso quando o Praxis abrir.',
    ]),
  }),
  Object.freeze({
    id: 'muse',
    name: 'Muse (Meta)',
    avatarName: 'Muse',
    badge: 'em teste',
    ownerOnlySteps: true,
    summary: 'Use sua rotina do Praxis dentro do Muse da Meta enquanto validamos a integração.',
    guestSummary: 'A integração com o Muse da Meta está em testes e chega em breve para a sua conta.',
    steps: Object.freeze([
      'Copie o endereço para colar na sua IA acima.',
      'No Muse, abra a área de integrações personalizadas da sua conta.',
      'Cole o endereço e confirme a autorização quando o Praxis abrir.',
    ]),
  }),
  Object.freeze({
    id: 'other',
    name: 'Outra IA',
    avatarName: 'IA',
    summary: 'Conecte qualquer assistente compatível que aceite conectores personalizados.',
    steps: Object.freeze([
      'Copie o endereço para colar na sua IA acima.',
      'Na sua IA, abra a opção de adicionar um conector personalizado.',
      'Cole o endereço e conclua a autorização na tela do Praxis.',
    ]),
  }),
]);

const FORTALEZA_FULL_DATE = new Intl.DateTimeFormat('pt-BR', {
  timeZone: 'America/Fortaleza',
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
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
 * Decide o modo de acesso da central de conexões (FROZEN 5.2 e 8.10):
 * - `'demo'`: conta de exemplo;
 * - `'enabled'`: conta com `mcp_enabled` verdadeiro;
 * - `'plan_required'`: sem direito com `enforced` ligado -> "Disponível no Pro" + link `/assinatura`;
 * - `'coming_soon'`: sem direito e sem `enforced` -> "Em breve para a sua conta".
 */
export function resolveConnectionsAccessMode(user) {
  if (isDemoAccess(user)) return 'demo';
  if (isPlanEnforced(user) && getEntitlementAccess(user, 'mcp') !== 'allowed') {
    return 'plan_required';
  }
  if (user?.mcp_enabled === true) return 'enabled';
  if (isPlanEnforced(user)) return 'plan_required';
  return 'coming_soon';
}

/** Indica se a conta atual pode ver o passo a passo do Muse (FROZEN 8.10: só o titular). */
export function canViewMuseSteps(user) {
  return isLegacyOwnerUser(user);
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
