/**
 * Registro único dos mascotes da PraxIA e preferência salva por conta.
 * Sem React e com imports relativos com extensão .js para rodar direto no Node.
 */
import { accountKeyOf, activeAccount } from './accountScope.js';

export const PRAXIA_MASCOT_STORAGE_PREFIX = 'praxis:praxia-mascot:';
export const PRAXIA_MASCOT_EVENT = 'praxis:praxia-mascot-changed';
export const DEFAULT_PRAXIA_MASCOT_ID = 'opcao-1';

export const PRAXIA_MASCOT_STATES = Object.freeze(['parado', 'pensando', 'comemorando']);

export const PRAXIA_MASCOTS = Object.freeze([
  Object.freeze({
    id: 'opcao-1',
    name: 'Raia',
    tagline: 'A cauda leva a seta da Praxis para cima. Serena no dia a dia e abre as asas na vitória.',
    ariaLabel: 'PraxIA: Raia',
    assetFile: 'opcao-1.svg',
    rootClass: 'px0',
  }),
  Object.freeze({
    id: 'opcao-2',
    name: 'Íris',
    tagline: 'Coruja atenta com a estrela da PraxIA entre os olhos. Olha de lado quando investiga.',
    ariaLabel: 'PraxIA: Íris',
    assetFile: 'opcao-2.svg',
    rootClass: 'px1',
  }),
  Object.freeze({
    id: 'opcao-3',
    name: 'Lume',
    tagline: 'Vaga-lume com o dourado da Praxis na barriga. Acende aos poucos e comemora quando dá certo.',
    ariaLabel: 'PraxIA: Lume',
    assetFile: 'opcao-3.svg',
    rootClass: 'px2',
  }),
]);

/**
 * Registro único de seleção do mascote.
 * Enquanto o desenho definitivo não for fixado, `provisional` permanece `true` e
 * Configurações › Aparência exibe as três opções para escolha por conta.
 */
export const PRAXIA_MASCOT_REGISTRY = Object.freeze({
  provisional: true,
  status: 'provisório',
  defaultId: DEFAULT_PRAXIA_MASCOT_ID,
  options: PRAXIA_MASCOTS,
});

const MASCOT_BY_ID = new Map(PRAXIA_MASCOTS.map((item) => [item.id, item]));
const VALID_STATES = new Set(PRAXIA_MASCOT_STATES);

const SIZE_PRESETS = Object.freeze({
  xs: 24,
  sm: 32,
  md: 44,
  lg: 56,
  xl: 72,
  hero: 88,
});

export function normalizeMascotState(state) {
  const clean = typeof state === 'string' ? state.trim() : '';
  return VALID_STATES.has(clean) ? clean : 'parado';
}

export function resolveMascotEntry(id) {
  const clean = typeof id === 'string' ? id.trim() : '';
  return MASCOT_BY_ID.get(clean) || MASCOT_BY_ID.get(DEFAULT_PRAXIA_MASCOT_ID);
}

export function resolveMascotSize(size) {
  if (typeof size === 'number' && Number.isFinite(size) && size >= 16) {
    return Math.round(size);
  }
  if (typeof size === 'string' && Object.prototype.hasOwnProperty.call(SIZE_PRESETS, size)) {
    return SIZE_PRESETS[size];
  }
  return 48;
}

function sanitizePrefix(instanceId) {
  const cleaned = String(instanceId || 'm')
    .replace(/[^a-zA-Z0-9_-]+/g, '')
    .replace(/^[^a-zA-Z]+/, '');
  return cleaned ? `pxm_${cleaned}` : 'pxm_inst';
}

function escapeAttr(value) {
  return String(value || '')
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

/**
 * Prepara o SVG inline do mascote para uma instância específica:
 * - prefixa todos os atributos `id`, referências `url(#...)` e `href="#..."`
 * - prefixa a classe raiz do SVG e suas regras no `<style>` interno
 * - define `data-estado`, `width`, `height` e acessibilidade sem colidir entre instâncias
 */
export function scopeMascotSvg(rawSvg, options = {}) {
  if (typeof rawSvg !== 'string' || !rawSvg.includes('<svg')) return '';

  const prefix = sanitizePrefix(options.instanceId);
  const safeState = normalizeMascotState(options.state);
  const sizePx = resolveMascotSize(options.size);
  const decorative = Boolean(options.decorative);

  let out = rawSvg;

  // Coleta todos os IDs declarados para prefixar declarações e referências com exatidão.
  const declaredIds = new Set();
  for (const match of out.matchAll(/\bid="([^"]+)"/g)) {
    declaredIds.add(match[1]);
  }

  for (const origId of declaredIds) {
    const nextId = `${prefix}_${origId}`;
    const escaped = origId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    out = out.replace(new RegExp(`\\bid="${escaped}"`, 'g'), `id="${nextId}"`);
    out = out.replace(new RegExp(`url\\(#${escaped}\\)`, 'g'), `url(#${nextId})`);
    out = out.replace(new RegExp(`((?:xlink:)?href="#)${escaped}(")`, 'g'), `$1${nextId}$2`);
  }

  // Isola a classe raiz (ex.: px0, px1, px2) por instância para evitar qualquer interferência.
  const rootClassMatch = out.match(/<svg\b[^>]*\bclass="([^"]+)"/);
  if (rootClassMatch) {
    const origClass = rootClassMatch[1].trim();
    if (origClass) {
      const nextClass = `${prefix}_${origClass}`;
      const escapedClass = origClass.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      out = out.replace(
        new RegExp(`(<svg\\b[^>]*\\bclass=")${escapedClass}(")`),
        `$1${nextClass}$2`,
      );
      out = out.replace(
        new RegExp(`\\.${escapedClass}(?=[\\s.\\[:{])`, 'g'),
        `.${nextClass}`,
      );
    }
  }

  // Ajusta atributos na tag raiz <svg ...>
  out = out.replace(/<svg\b([^>]*)>/, (_full, attrs) => {
    let nextAttrs = attrs
      .replace(/\s+data-estado="[^"]*"/g, '')
      .replace(/\s+width="[^"]*"/g, '')
      .replace(/\s+height="[^"]*"/g, '');

    if (decorative) {
      nextAttrs = nextAttrs
        .replace(/\s+role="[^"]*"/g, '')
        .replace(/\s+aria-label="[^"]*"/g, '')
        .replace(/\s+aria-hidden="[^"]*"/g, '')
        .replace(/\s+focusable="[^"]*"/g, '');
      nextAttrs += ' aria-hidden="true" focusable="false"';
    } else if (options.label) {
      nextAttrs = nextAttrs.replace(/\s+aria-label="[^"]*"/g, '');
      nextAttrs += ` aria-label="${escapeAttr(options.label)}"`;
    }

    return `<svg${nextAttrs} width="${sizePx}" height="${sizePx}" data-estado="${safeState}">`;
  });

  return out;
}

function defaultLocalStorage() {
  try {
    return typeof globalThis.localStorage !== 'undefined' ? globalThis.localStorage : null;
  } catch {
    return null;
  }
}

export function mascotStorageKey(accountOrUser) {
  const resolved = accountOrUser !== undefined
    ? (typeof accountOrUser === 'string' ? accountOrUser.trim() : accountKeyOf(accountOrUser))
    : activeAccount();
  const clean = String(resolved || '').trim();
  return clean ? `${PRAXIA_MASCOT_STORAGE_PREFIX}${clean}` : null;
}

export function readPreferredMascotId(accountOrUser, storage = defaultLocalStorage()) {
  if (!PRAXIA_MASCOT_REGISTRY.provisional) {
    return PRAXIA_MASCOT_REGISTRY.defaultId;
  }
  const key = mascotStorageKey(accountOrUser);
  if (!key || !storage) return DEFAULT_PRAXIA_MASCOT_ID;
  try {
    const raw = storage.getItem(key);
    return resolveMascotEntry(raw).id;
  } catch {
    return DEFAULT_PRAXIA_MASCOT_ID;
  }
}

export function writePreferredMascotId(mascotId, accountOrUser, storage = defaultLocalStorage()) {
  const resolved = resolveMascotEntry(mascotId).id;
  const key = mascotStorageKey(accountOrUser);
  if (key && storage) {
    try {
      storage.setItem(key, resolved);
    } catch {
      // storage indisponível (modo privado / cota): segue com o valor em memória
    }
  }
  if (typeof globalThis.window !== 'undefined' && typeof globalThis.window.dispatchEvent === 'function') {
    try {
      globalThis.window.dispatchEvent(new CustomEvent(PRAXIA_MASCOT_EVENT, { detail: { mascotId: resolved, key } }));
    } catch {
      // ignora em ambiente sem CustomEvent
    }
  }
  return resolved;
}

export function subscribePreferredMascot(listener) {
  if (typeof globalThis.window === 'undefined' || typeof globalThis.window.addEventListener !== 'function') {
    return () => {};
  }
  const handler = (event) => listener(event?.detail?.mascotId || readPreferredMascotId());
  globalThis.window.addEventListener(PRAXIA_MASCOT_EVENT, handler);
  return () => globalThis.window.removeEventListener(PRAXIA_MASCOT_EVENT, handler);
}
