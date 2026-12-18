import { DEFAULT_EQUIPPED, getShopItem } from './apiShared/shopCatalog.js';

/**
 * Aplica as variáveis de cor do tema equipado na raiz do documento.
 * Sempre dentro da linguagem preto obsidian + destaque refinado.
 */
export function resolveThemeItem(themeId) {
  const candidate = getShopItem(themeId);
  if (candidate && candidate.category === 'theme') return candidate;
  return getShopItem(DEFAULT_EQUIPPED.theme);
}

export function applyPraxisTheme(themeId, root = typeof document !== 'undefined' ? document.documentElement : null) {
  if (!root || !root.style) return null;
  const theme = resolveThemeItem(themeId);
  if (!theme) return null;
  root.dataset.praxisTheme = theme.id;
  for (const [key, value] of Object.entries(theme.cssVars || {})) {
    root.style.setProperty(key, value);
  }
  return theme;
}

export function resetPraxisTheme(root = typeof document !== 'undefined' ? document.documentElement : null) {
  return applyPraxisTheme(DEFAULT_EQUIPPED.theme, root);
}
