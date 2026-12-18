/**
 * Catálogo da loja da Praxis (Fase E).
 * Regras puras compartilhadas entre API e front (cópia exata em src/lib/apiShared/shopCatalog.js).
 * Nenhum dinheiro real, nenhum link de pagamento, nenhuma imagem externa.
 */

export const SHOP_CATEGORIES = Object.freeze(['theme', 'frame', 'cover']);

export const DEFAULT_EQUIPPED = Object.freeze({
  theme: 'theme_ouro',
  frame: 'frame_none',
  cover: 'cover_obsidian',
});

export const SHOP_ITEMS = Object.freeze([
  // --- Temas de cor do app (preto obsidian + variações metálicas/joia de destaque) ---
  {
    id: 'theme_ouro',
    category: 'theme',
    name: 'Ouro Champanhe',
    description: 'Identidade clássica da Praxis em preto e ouro champanhe.',
    price: 0,
    default: true,
    preview: { bg: '#0e0e11', surface: '#17171c', accent: '#d4af67', accentSoft: '#e2c997' },
    cssVars: {
      '--primary': '40 58% 62%',
      '--primary-foreground': '240 12% 7%',
      '--gold': '40 58% 62%',
      '--gold-soft': '40 52% 74%',
      '--ring': '40 58% 62%',
      '--sidebar-primary': '40 58% 62%',
      '--sidebar-ring': '40 58% 62%',
      '--chart-1': '40 58% 62%',
      '--domain-gold': '40 58% 62%',
      '--domain-ember': '40 58% 62%',
    },
  },
  {
    id: 'theme_ambar',
    category: 'theme',
    name: 'Âmbar Forjado',
    description: 'Destaque quente em âmbar dourado sobre superfície escura.',
    price: 20,
    default: false,
    preview: { bg: '#0e0e11', surface: '#17171c', accent: '#e59a42', accentSoft: '#f0b975' },
    cssVars: {
      '--primary': '32 76% 58%',
      '--primary-foreground': '240 12% 7%',
      '--gold': '32 76% 58%',
      '--gold-soft': '34 72% 72%',
      '--ring': '32 76% 58%',
      '--sidebar-primary': '32 76% 58%',
      '--sidebar-ring': '32 76% 58%',
      '--chart-1': '32 76% 58%',
      '--domain-gold': '32 76% 58%',
      '--domain-ember': '32 76% 58%',
    },
  },
  {
    id: 'theme_prata',
    category: 'theme',
    name: 'Prata Titânio',
    description: 'Acabamento sóbrio em prata polida com alto contraste.',
    price: 25,
    default: false,
    preview: { bg: '#0e0e11', surface: '#17171c', accent: '#bbc3d0', accentSoft: '#d5dbe5' },
    cssVars: {
      '--primary': '218 18% 77%',
      '--primary-foreground': '240 12% 7%',
      '--gold': '218 18% 77%',
      '--gold-soft': '218 22% 86%',
      '--ring': '218 18% 77%',
      '--sidebar-primary': '218 18% 77%',
      '--sidebar-ring': '218 18% 77%',
      '--chart-1': '218 18% 77%',
      '--domain-gold': '218 18% 77%',
      '--domain-ember': '218 18% 77%',
    },
  },
  {
    id: 'theme_esmeralda',
    category: 'theme',
    name: 'Esmeralda Real',
    description: 'Preto obsidian com destaque em verde esmeralda contido.',
    price: 30,
    default: false,
    preview: { bg: '#0e0e11', surface: '#17171c', accent: '#3fc694', accentSoft: '#7ddbb6' },
    cssVars: {
      '--primary': '158 55% 51%',
      '--primary-foreground': '240 12% 7%',
      '--gold': '158 55% 51%',
      '--gold-soft': '158 56% 68%',
      '--ring': '158 55% 51%',
      '--sidebar-primary': '158 55% 51%',
      '--sidebar-ring': '158 55% 51%',
      '--chart-1': '158 55% 51%',
      '--domain-gold': '158 55% 51%',
      '--domain-ember': '158 55% 51%',
    },
  },
  {
    id: 'theme_ametista',
    category: 'theme',
    name: 'Ametista Real',
    description: 'Destaque violeta ametista sobre a base escura da Praxis.',
    price: 40,
    default: false,
    preview: { bg: '#0e0e11', surface: '#17171c', accent: '#a27cf7', accentSoft: '#c2a8fb' },
    cssVars: {
      '--primary': '258 88% 73%',
      '--primary-foreground': '240 12% 7%',
      '--gold': '258 88% 73%',
      '--gold-soft': '258 90% 83%',
      '--ring': '258 88% 73%',
      '--sidebar-primary': '258 88% 73%',
      '--sidebar-ring': '258 88% 73%',
      '--chart-1': '258 88% 73%',
      '--domain-gold': '258 88% 73%',
      '--domain-ember': '258 88% 73%',
    },
  },

  // --- Molduras de avatar (CSS/SVG puro) ---
  {
    id: 'frame_none',
    category: 'frame',
    name: 'Sem moldura',
    description: 'Borda limpa e discreta no avatar.',
    price: 0,
    default: true,
    accentHex: '#3f3f46',
  },
  {
    id: 'frame_ouro_fino',
    category: 'frame',
    name: 'Aro Dourado',
    description: 'Anel duplo dourado com traço fino e elegante.',
    price: 10,
    default: false,
    accentHex: '#d4af67',
  },
  {
    id: 'frame_ambar_solar',
    category: 'frame',
    name: 'Coroa Âmbar',
    description: 'Aro âmbar com marcações geométricas nos quatro pontos.',
    price: 20,
    default: false,
    accentHex: '#e59a42',
  },
  {
    id: 'frame_esmeralda_folha',
    category: 'frame',
    name: 'Aro Esmeralda',
    description: 'Contorno esmeralda com halo suave ao redor do avatar.',
    price: 25,
    default: false,
    accentHex: '#3fc694',
  },
  {
    id: 'frame_ametista_prisma',
    category: 'frame',
    name: 'Prisma Ametista',
    description: 'Moldura facetada em ametista e ouro sobre obsidian.',
    price: 35,
    default: false,
    accentHex: '#a27cf7',
  },

  // --- Capas de perfil (desenhadas em CSS/SVG, sem imagem de terceiros) ---
  {
    id: 'cover_obsidian',
    category: 'cover',
    name: 'Obsidian Limpo',
    description: 'Superfície escura com linha fina dourada no horizonte.',
    price: 0,
    default: true,
    accentHex: '#d4af67',
  },
  {
    id: 'cover_linhas_ouro',
    category: 'cover',
    name: 'Linhas de Ouro',
    description: 'Curvas topográficas douradas desenhadas sobre preto.',
    price: 15,
    default: false,
    accentHex: '#d4af67',
  },
  {
    id: 'cover_grade_ambar',
    category: 'cover',
    name: 'Horizonte Âmbar',
    description: 'Malha arquitetônica geométrica com brilho âmbar discreto.',
    price: 20,
    default: false,
    accentHex: '#e59a42',
  },
  {
    id: 'cover_esmeralda_ondas',
    category: 'cover',
    name: 'Trama Esmeralda',
    description: 'Ondas geométricas esmeralda com ritmo calmo.',
    price: 25,
    default: false,
    accentHex: '#3fc694',
  },
  {
    id: 'cover_ametista_constelacao',
    category: 'cover',
    name: 'Constelação Ametista',
    description: 'Nós e linhas em ametista e ouro sobre fundo obsidian.',
    price: 35,
    default: false,
    accentHex: '#a27cf7',
  },
]);

const BY_ID = new Map(SHOP_ITEMS.map((item) => [item.id, item]));

export function getShopItem(id) {
  if (typeof id !== 'string') return null;
  return BY_ID.get(id) ?? null;
}

export function getShopItemsByCategory(category) {
  return SHOP_ITEMS.filter((item) => item.category === category);
}

export function isDefaultShopItem(id) {
  return Boolean(getShopItem(id)?.default);
}

export function isValidShopCategory(category) {
  return SHOP_CATEGORIES.includes(category);
}

/**
 * XP que gera moeda: o total menos o XP manual ativo (PCE-3 do Argos). XP manual (add-xp) muda nível,
 * mas não compra item nem pontua ranking, porque não é atividade.
 */
export function manualXpOf(events) {
  if (!Array.isArray(events)) return 0;
  return events.reduce((sum, row) => (row && row.source_type === 'manual' && (row.reversed_date === null || row.reversed_date === undefined)
    ? sum + (Number(row.amount) || 0) : sum), 0);
}

export function coinBaseXp(xpTotal, events) {
  return Math.max(0, (Number(xpTotal) || 0) - manualXpOf(events));
}

/** 1 moeda a cada 10 XP líquido. */
export function coinsForNetXp(netXp) {
  return Math.floor(Math.max(0, Number(netXp) || 0) / 10);
}
