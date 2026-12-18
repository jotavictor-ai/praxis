// @ts-check
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/**
 * Extrai TODAS as rotas declaradas em src/App.jsx diretamente do código do roteador.
 * Se alguém criar uma rota nova sem declarar aqui, a verificação falha.
 */
export function extractRoutesFromAppRouter(appSource = readFileSync(path.join(ROOT, 'src/App.jsx'), 'utf8')) {
  const routes = new Set();

  // 1) Todas as tags <Route path="..." />
  for (const match of appSource.matchAll(/<Route\b[^>]*\bpath=["']([^"']+)["']/g)) {
    const raw = match[1].trim();
    if (!raw || raw === '*') continue;
    routes.add(raw);
  }

  // 2) Checagens diretas location.pathname === '/...'
  for (const match of appSource.matchAll(/location\.pathname\s*===\s*['"]([^'"]+)['"]/g)) {
    const raw = match[1].trim();
    if (raw) routes.add(raw);
  }

  // 3) Checagens location.pathname.startsWith('/...') precisam ter uma rota correspondente
  const prefixes = [];
  for (const match of appSource.matchAll(/location\.pathname\.startsWith\(\s*['"]([^'"]+)['"]\s*\)/g)) {
    prefixes.push(match[1].trim());
  }
  for (const prefix of prefixes) {
    const covered = [...routes].some((r) => r.startsWith(prefix));
    if (!covered) routes.add(prefix);
  }

  return [...routes].sort();
}

/**
 * Metadados de cada rota do roteador.
 * - kind: 'app' | 'public' | 'auth-standalone' | 'redirect' | 'external-redirect'
 * - samplePath: URL concreta quando a rota tem parâmetro ou coringa
 * - expectedRedirectPrefix: destino esperado para rotas de redirecionamento interno
 */
export const APP_ROUTE_SPECS = Object.freeze({
  '/': { kind: 'app', alsoPublic: true },
  '/entrar': { kind: 'public', authRedirectsTo: '/' },
  '/pedir-acesso': { kind: 'public' },
  '/convite/:token': { kind: 'public', samplePath: '/convite/convite-teste-pc-g', usesValidInvite: true },
  '/termos': { kind: 'public' },
  '/privacidade': { kind: 'public' },
  '/conectar-ia/autorizar': { kind: 'auth-standalone' },

  '/habitos-tarefas': { kind: 'app' },
  '/habitos': { kind: 'app' },
  '/tarefas': { kind: 'app' },
  '/praxis-ia': { kind: 'app' },
  '/conexoes': { kind: 'app' },
  '/ideias': { kind: 'app' },
  '/compras': { kind: 'app' },
  '/financas': { kind: 'app' },
  '/frentes': { kind: 'app' },
  '/projetos': { kind: 'redirect', expectedPath: '/frentes' },
  '/crm': { kind: 'app', ownerOnly: true },
  '/conteudo': { kind: 'app', businessShowcase: true },
  '/negocios': { kind: 'app', businessShowcase: true },
  '/jota-fit/*': { kind: 'external-redirect', samplePath: '/jota-fit/treino' },
  '/treinos': { kind: 'external-redirect' },
  '/nutricao': { kind: 'external-redirect' },
  '/foco': { kind: 'app' },
  '/metas': { kind: 'app' },
  '/rituais': { kind: 'redirect', expectedPath: '/habitos-tarefas' },
  '/historico': { kind: 'app' },
  '/configuracoes': { kind: 'app' },
  '/assinatura': { kind: 'app' },
  '/captura': { kind: 'app' },
  '/compartilhar': { kind: 'app' },
  '/capturas': { kind: 'app' },
  '/conquistas': { kind: 'app' },
  '/revisao-semanal': { kind: 'app' },
  '/mais': { kind: 'redirect', expectedPath: '/' },
  '/perfil': { kind: 'app' },
  '/ajuda': { kind: 'app' },
});

/**
 * Garante 100% de paridade entre src/App.jsx e APP_ROUTE_SPECS.
 * Qualquer rota nova em src/App.jsx sem entrada aqui faz o teste falhar.
 */
export function assertRouterParity(appSource) {
  const routerRoutes = extractRoutesFromAppRouter(appSource);
  const specRoutes = Object.keys(APP_ROUTE_SPECS).sort();

  const missingInSpecs = routerRoutes.filter((r) => !Object.prototype.hasOwnProperty.call(APP_ROUTE_SPECS, r));
  const extraInSpecs = specRoutes.filter((r) => !routerRoutes.includes(r));

  if (missingInSpecs.length > 0 || extraInSpecs.length > 0) {
    const parts = [];
    if (missingInSpecs.length > 0) parts.push(`rotas novas em src/App.jsx sem cobertura: ${missingInSpecs.join(', ')}`);
    if (extraInSpecs.length > 0) parts.push(`rotas antigas em APP_ROUTE_SPECS fora de src/App.jsx: ${extraInSpecs.join(', ')}`);
    throw new Error(`Lista de rotas dessincronizada com src/App.jsx (${parts.join(' | ')})`);
  }

  return routerRoutes;
}

/**
 * Executa a auditoria visual e textual no DOM atual:
 * 1) sem rolagem lateral (scrollWidth <= innerWidth);
 * 2) sem barra de rolagem vertical visível em painel/cartão cujo conteúdo cabe (ou barra visível em contêiner interno);
 * 3) sem texto cortado em título, rótulo de botão, aba ou número (reticências só em lista longa com texto inteiro em title/aria-label);
 * 4) sem "undefined", "NaN", "null" ou "[object Object]" na tela;
 * 5) tela nunca branca.
 */
export async function auditRenderedPage(page) {
  return page.evaluate(() => {
    const doc = document.documentElement;
    const viewportWidth = window.innerWidth;
    const horizontalOverflow = doc.scrollWidth - viewportWidth;

    const bodyText = (document.body.innerText || '').trim();
    const blankScreen = bodyText.length < 15;

    const brokenTokens = [];
    const tokenMatchers = [
      { label: 'undefined', re: /\bundefined\b/ },
      { label: 'NaN', re: /\bNaN\b/ },
      { label: 'null', re: /\bnull\b/ },
      { label: '[object Object]', re: /\[object Object\]/ },
    ];
    for (const { label, re } of tokenMatchers) {
      const m = bodyText.match(re);
      if (m) {
        const idx = m.index ?? 0;
        const snippet = bodyText.slice(Math.max(0, idx - 24), idx + 36).replace(/\s+/g, ' ');
        brokenTokens.push(`${label} ("${snippet}")`);
      }
    }

    const isVisuallyHiddenSrOnly = (el, style, rect) => {
      if (rect.width <= 1.5 && rect.height <= 1.5 && style.position === 'absolute') {
        if (style.clip === 'rect(0px, 0px, 0px, 0px)' || style.clipPath === 'inset(50%)') return true;
      }
      return false;
    };

    const isVisible = (el) => {
      if (!el || el.closest('.sr-only') || el.closest('[aria-hidden="true"]')) return false;
      const style = getComputedStyle(el);
      if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0) return false;
      const rect = el.getBoundingClientRect();
      if (rect.width < 1 || rect.height < 1) return false;
      if (isVisuallyHiddenSrOnly(el, style, rect)) return false;
      // Elementos fora da área visível horizontal (ex.: gaveta recolhida via transform)
      if (rect.right <= 0 || rect.left >= viewportWidth) return false;
      return true;
    };

    const describeEl = (el) => {
      const tag = el.tagName.toLowerCase();
      const testid = el.getAttribute('data-testid');
      const role = el.getAttribute('role');
      const id = el.id;
      const txt = (el.innerText || el.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 48);
      return [
        tag,
        id ? `#${id}` : '',
        testid ? `[data-testid=${testid}]` : '',
        role ? `[role=${role}]` : '',
        txt ? `"${txt}"` : '',
      ].filter(Boolean).join(' ');
    };

    const scrollbarIssues = [];
    const clippedTexts = [];

    const hasDirectText = (el) => {
      for (const node of el.childNodes) {
        if (node.nodeType === Node.TEXT_NODE && node.nodeValue && node.nodeValue.trim().length > 0) {
          return true;
        }
      }
      return false;
    };

    const isProtectedLabel = (el) => {
      if (el.matches('h1, h2, h3, h4, h5, h6, button, [role="tab"], .praxis-title, .forja-title, .praxis-card-title, .praxis-stat-value, .praxis-stat-label')) {
        return true;
      }
      if (el.closest('header') && el.matches('p, span, h1, h2, a, button')) return true;
      if (el.closest('button, [role="tab"]')) return true;
      if (el.matches('[data-testid*="hero"], [data-testid*="stat"], [data-testid*="value"]')) return true;
      return false;
    };

    const hasFullTextTooltip = (el, text) => {
      const normalized = text.replace(/\s+/g, ' ').trim();
      if (!normalized) return true;
      let cur = el;
      for (let depth = 0; depth < 4 && cur && cur !== document.body; depth += 1) {
        const titleAttr = (cur.getAttribute('title') || '').replace(/\s+/g, ' ').trim();
        const ariaAttr = (cur.getAttribute('aria-label') || '').replace(/\s+/g, ' ').trim();
        if (titleAttr && titleAttr.includes(normalized)) return true;
        if (ariaAttr && ariaAttr.includes(normalized)) return true;
        cur = cur.parentElement;
      }
      return false;
    };

    const seenClipped = new Set();

    for (const el of document.querySelectorAll('*')) {
      if (el === document.documentElement || el === document.body) continue;
      if (el.matches('svg, svg *, script, style, noscript, path, circle, rect, line, polygon')) continue;
      if (!isVisible(el)) continue;

      const style = getComputedStyle(el);

      // 1) Checagem de barra de rolagem vertical/horizontal visível em painel/cartão/contêiner
      if (!el.matches('textarea, select, input')) {
        const oy = style.overflowY;
        const ox = style.overflowX;
        const sbHidden = style.scrollbarWidth === 'none';
        const vDiff = el.scrollHeight - el.clientHeight;
        const hDiff = el.scrollWidth - el.clientWidth;

        // overflow-y: scroll sempre desenha barra se não estiver oculta, mesmo quando conteúdo cabe
        if (oy === 'scroll' && !sbHidden) {
          scrollbarIssues.push(`overflow-y:scroll visível em ${describeEl(el)} (${el.scrollHeight}/${el.clientHeight})`);
        }
        // overflow-y: auto com rolagem vertical visível (barra aparecendo) em painel/cartão/modal
        if ((oy === 'auto' || oy === 'scroll') && vDiff > 1 && !sbHidden) {
          scrollbarIssues.push(`barra vertical visível em ${describeEl(el)} (scrollH=${el.scrollHeight} > clientH=${el.clientHeight})`);
        }
        // Painel/cartão dentro do main que transborda verticalmente à toa (conteúdo cabe com ajuste)
        if ((oy === 'auto' || oy === 'scroll') && vDiff > 1 && vDiff <= 28 && el.closest('main') && !el.closest('[role="dialog"]')) {
          scrollbarIssues.push(`painel/cartão com sobra vertical desnecessária em ${describeEl(el)} (+${vDiff}px)`);
        }
        // Barra horizontal visível em contêiner interno
        if ((ox === 'auto' || ox === 'scroll') && hDiff > 2 && !sbHidden) {
          scrollbarIssues.push(`barra horizontal visível em ${describeEl(el)} (scrollW=${el.scrollWidth} > clientW=${el.clientWidth})`);
        }
      }

      // 2) Checagem de texto cortado (overflow hidden/clip + scrollWidth > clientWidth)
      const ox = style.overflowX;
      const clipsHorizontal = ox === 'hidden' || ox === 'clip';
      if (clipsHorizontal && el.scrollWidth > el.clientWidth + 1) {
        const text = (el.innerText || '').replace(/\s+/g, ' ').trim();
        if (!text) continue;

        const protectedEl = isProtectedLabel(el);
        const isEllipsis = style.textOverflow === 'ellipsis';
        const leafOrDirect = hasDirectText(el) || el.children.length === 0 || protectedEl;

        if (!leafOrDirect && !isEllipsis) continue;
        // Evitar duplicar erro do container pai se um filho direto já é o elemento truncado
        const childAlsoTruncated = [...el.children].some((child) => {
          if (!isVisible(child)) return false;
          const cs = getComputedStyle(child);
          return (cs.overflowX === 'hidden' || cs.overflowX === 'clip') && child.scrollWidth > child.clientWidth + 1;
        });
        if (childAlsoTruncated) continue;

        // Ignorar input/textarea com valor digitado longo (não é texto estático cortado)
        if (el.matches('input, textarea')) continue;

        // Títulos, botões, abas e números NUNCA podem cortar.
        if (protectedEl) {
          const key = `${el.tagName}:${text}`;
          if (!seenClipped.has(key)) {
            seenClipped.add(key);
            clippedTexts.push(`cortado (título/botão/aba/número): ${describeEl(el)} (scrollW=${el.scrollWidth} > clientW=${el.clientWidth})`);
          }
        } else if (isEllipsis) {
          // Em lista longa, reticências só valem se o texto inteiro estiver em title ou aria-label
          if (!hasFullTextTooltip(el, text)) {
            const key = `${el.tagName}:${text}`;
            if (!seenClipped.has(key)) {
              seenClipped.add(key);
              clippedTexts.push(`reticências sem title/aria-label completo: ${describeEl(el)} (scrollW=${el.scrollWidth} > clientW=${el.clientWidth})`);
            }
          }
        } else if (hasDirectText(el)) {
          const key = `${el.tagName}:${text}`;
          if (!seenClipped.has(key)) {
            seenClipped.add(key);
            clippedTexts.push(`texto cortado (overflow:hidden): ${describeEl(el)} (scrollW=${el.scrollWidth} > clientW=${el.clientWidth})`);
          }
        }
      }
    }

    return {
      horizontalOverflow,
      scrollWidth: doc.scrollWidth,
      viewportWidth,
      blankScreen,
      brokenTokens,
      scrollbarIssues,
      clippedTexts,
    };
  });
}
