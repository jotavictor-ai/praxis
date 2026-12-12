/**
 * Regras puras e textos do cartão "Conexões de IA" em Configurações.
 * Sem React e só imports relativos com extensão .js para rodar direto no Node.
 */
import { fortalezaDateKey } from '../../lib/dates.js';

export const CONNECTIONS_COPY = Object.freeze({
  title: 'Conexões de IA',
  description:
    'Ligue o ChatGPT, o Claude ou outra IA que use MCP na sua conta. Ela só enxerga o que você permitir.',
  endpointLabel: 'Endereço do Praxis para a sua IA',
  copyButton: 'Copiar endereço',
  copiedNotice: 'Endereço copiado.',
  stepsTitle: 'Como conectar',
  steps: Object.freeze([
    'Na sua IA, adicione um conector MCP personalizado.',
    'Cole o endereço acima.',
    'Quando ela pedir, entre no Praxis e toque em Permitir acesso.',
  ]),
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
});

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
 * Devolve o texto exibido no lugar do domínio na linha de Configurações (FROZEN 12.6 + COPY):
 * - quando há host, mantém o host;
 * - sem host, usa destination (app -> "app {display}", loopback -> "um programa no seu computador",
 *   https -> "{display}");
 * - sem host e sem destination válido, devolve null.
 */
export function getConnectionDestination(connection) {
  const host = getConnectionHost(connection);
  if (host) return host;

  const destination = connection?.destination;
  if (!destination || typeof destination !== 'object') return null;

  const kind = destination.kind;
  const display = typeof destination.display === 'string' ? destination.display.trim() : '';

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

/** Indica quando o cartão deve mostrar o selo "Não verificada" (verified === false). */
export function isConnectionUnverified(connection) {
  return connection?.verified === false;
}

/** O cartão some quando PRAXIS_MCP está desligado (404) ou a conta não está liberada/é demo (403). */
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
