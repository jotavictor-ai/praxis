import { SHOP_ITEMS } from './apiShared/shopCatalog.js';

const VALID_TABS = new Set(['visao', 'loja', 'ranking']);

function nonEmailLabel(value) {
  if (typeof value !== 'string') return '';
  const clean = value.trim();
  if (!clean || clean.includes('@')) return '';
  return clean;
}

/**
 * Escolhe o nome exibido no perfil: apelido do ranking (se houver), depois nome salvo na conta,
 * sem nunca exibir e-mail como apelido.
 */
export function resolveProfileDisplayName({ rankingNickname, userSettings, authUser } = {}) {
  return (
    nonEmailLabel(rankingNickname)
    || nonEmailLabel(userSettings?.full_name)
    || nonEmailLabel(authUser?.display_name)
    || nonEmailLabel(authUser?.username)
    || 'Você'
  );
}

/** Agrupa os itens que a conta possui por categoria, na ordem oficial do catálogo. */
export function splitCollectionByCategory(ownedIds = []) {
  const ownedSet = new Set(Array.isArray(ownedIds) ? ownedIds : []);
  const groups = { theme: [], frame: [], cover: [] };
  for (const item of SHOP_ITEMS) {
    if (item.default || ownedSet.has(item.id)) {
      if (groups[item.category]) groups[item.category].push(item);
    }
  }
  return groups;
}

/** Lê `?aba=` da URL do perfil com fallback seguro. */
export function resolveProfileTab(search = '') {
  try {
    const params = new URLSearchParams(search || '');
    const aba = params.get('aba');
    return aba && VALID_TABS.has(aba) ? aba : 'visao';
  } catch {
    return 'visao';
  }
}
