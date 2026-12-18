/**
 * Link configurável da comunidade no WhatsApp (Fase E, Unidade 6).
 *
 * Só aceita links reais de convite no formato `https://chat.whatsapp.com/<codigo>`.
 * Qualquer valor ausente, inválido ou fora desse domínio vira `null` e esconde o botão na tela.
 */
const INVITE_PATH_RE = /^\/([A-Za-z0-9_-]{6,64})\/?$/;

export function resolveCommunityUrl(env = process.env) {
  const raw = typeof env?.PRAXIS_COMMUNITY_URL === 'string' ? env.PRAXIS_COMMUNITY_URL.trim() : '';
  if (!raw) return null;
  let parsed;
  try {
    parsed = new URL(raw);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:') return null;
  if (parsed.hostname.toLowerCase() !== 'chat.whatsapp.com') return null;
  if (parsed.username || parsed.password || parsed.port) return null;
  const match = parsed.pathname.match(INVITE_PATH_RE);
  if (!match) return null;
  return `https://chat.whatsapp.com/${match[1]}`;
}
