/**
 * Regras puras dos planos, direitos (entitlements) e menu enxuto da Praxis.
 * Sem React e só imports relativos com extensão .js para rodar direto no Node.
 */
import { DEFAULT_ENABLED_MODULES, MODULE_CATALOG, isOwnerOnlyModule } from './modules.js';

export const PLAN_NAMES = Object.freeze({
  free: 'Free',
  pro: 'Pro',
  business: 'Business',
  interno: 'Interno',
  demo: 'Demo',
});

export const ENTITLEMENT_REQUIRED_PLAN = Object.freeze({
  core: 'free',
  praxia_basic: 'free',
  praxia_plus: 'pro',
  voice: 'pro',
  mcp: 'pro',
  finance_full: 'pro',
  reviews_smart: 'pro',
  crm: 'business',
  content: 'business',
  business: 'business',
  governance: 'business',
});

/** Módulos do menu lateral que exigem direito de plano pago quando `access.enforced` está ligado. */
export const MODULE_ENTITLEMENT = Object.freeze({
  negocios: 'business',
  crm: 'crm',
  conteudo: 'content',
});

/** Rótulos humanos para exibir módulos guardados no aviso de só leitura. */
export const ENTITLEMENT_HUMAN_LABELS = Object.freeze({
  business: 'Negócios',
  crm: 'CRM',
  content: 'Conteúdo',
  governance: 'Agentes',
  voice: 'Captura por voz',
  mcp: 'Conexões de IA',
  finance_full: 'Finanças automáticas',
  reviews_smart: 'Revisão inteligente',
  praxia_plus: 'PraxIA ampliada',
});

const PLAN_RANK = Object.freeze({
  free: 0,
  pro: 1,
  business: 2,
  demo: 3,
  interno: 4,
});

export function planDisplayName(planId) {
  const key = String(planId || '').trim().toLowerCase();
  return PLAN_NAMES[key] || (key ? key.charAt(0).toUpperCase() + key.slice(1) : 'Pro');
}

export function requiredPlanForEntitlement(entitlement) {
  const key = String(entitlement || '').trim();
  return ENTITLEMENT_REQUIRED_PLAN[key] || null;
}

export function requiredEntitlementForModule(moduleId) {
  return MODULE_ENTITLEMENT[String(moduleId || '').trim()] || null;
}

export function extractAccess(userOrAccess) {
  if (!userOrAccess || typeof userOrAccess !== 'object') return null;
  if ('access' in userOrAccess && userOrAccess.access && typeof userOrAccess.access === 'object') {
    return userOrAccess.access;
  }
  if ('enforced' in userOrAccess || 'entitlements' in userOrAccess || 'effective_plan' in userOrAccess) {
    return userOrAccess;
  }
  return null;
}

/** Conta do titular (`legacy_owner`) ou plano interno nunca sofre trava de plano. */
export function isLegacyOwnerUser(userOrAccess) {
  if (!userOrAccess || typeof userOrAccess !== 'object') return false;
  if (userOrAccess.legacy_owner === true) return true;
  const access = extractAccess(userOrAccess);
  return access?.plan === 'interno' || access?.effective_plan === 'interno';
}

export function isDemoAccess(userOrAccess) {
  if (!userOrAccess || typeof userOrAccess !== 'object') return false;
  if (userOrAccess.is_demo === true) return true;
  const access = extractAccess(userOrAccess);
  return access?.plan === 'demo' || access?.effective_plan === 'demo';
}

export const BUSINESS_INCLUDED_MODULE_IDS = Object.freeze(['negocios', 'conteudo']);

/** True para conta de cliente com plano Business ativo (exclui titular e demo). */
export function isBusinessPlanUser(userOrAccess) {
  if (!userOrAccess || typeof userOrAccess !== 'object') return false;
  if (isLegacyOwnerUser(userOrAccess) || isDemoAccess(userOrAccess)) return false;
  const access = extractAccess(userOrAccess);
  if (!access) return false;
  const effective = String(access.effective_plan || '').trim().toLowerCase();
  const plan = String(access.plan || '').trim().toLowerCase();
  return effective === 'business' || (plan === 'business' && access.status === 'active');
}

/** Módulos do plano Business (Negócios e Conteúdo) que ainda estão desligados no menu da conta. */
export function hiddenBusinessModules(enabledModules, userOrAccess) {
  if (!isBusinessPlanUser(userOrAccess)) return [];
  const normalized = normalizeModulesMap(enabledModules);
  return BUSINESS_INCLUDED_MODULE_IDS.filter((id) => !normalized[id]);
}

export function isFounderUser(userOrAccess) {
  if (!userOrAccess || typeof userOrAccess !== 'object') return false;
  if (isDemoAccess(userOrAccess) || isLegacyOwnerUser(userOrAccess)) return false;
  if (userOrAccess.is_founder === true) return true;
  const access = extractAccess(userOrAccess);
  return access?.reason === 'founder';
}

export function isPlanEnforced(userOrAccess) {
  if (isLegacyOwnerUser(userOrAccess) || isDemoAccess(userOrAccess)) return false;
  const access = extractAccess(userOrAccess);
  return Boolean(access?.enforced);
}

/**
 * Avalia um direito para a conta atual:
 * - `'allowed'`: liberado (sem trava, titular, demo, ou presente em `entitlements`);
 * - `'read_only'`: período pago acabou após carência e a conta já foi paga (pode abrir e consultar);
 * - `'locked'`: trava ligada e direito ausente.
 */
export function getEntitlementAccess(userOrAccess, entitlement) {
  const key = String(entitlement || '').trim();
  if (!key || key === 'core') return 'allowed';
  if (!isPlanEnforced(userOrAccess)) return 'allowed';

  const access = extractAccess(userOrAccess);
  const entitlements = Array.isArray(access?.entitlements) ? access.entitlements : [];
  if (entitlements.includes(key)) return 'allowed';

  const readOnly = Array.isArray(access?.read_only) ? access.read_only : [];
  if (readOnly.includes(key)) return 'read_only';

  return 'locked';
}

/**
 * Estado de acesso de um módulo no menu e no onboarding.
 */
export function getModulePlanState(moduleId, userOrAccess) {
  const entitlement = requiredEntitlementForModule(moduleId);
  if (!entitlement) {
    return {
      access: 'allowed',
      entitlement: null,
      requiredPlan: null,
      planName: null,
      badgeLabel: null,
      onboardingBadge: null,
    };
  }

  const requiredPlan = requiredPlanForEntitlement(entitlement);
  const planName = requiredPlan ? planDisplayName(requiredPlan) : null;
  const access = getEntitlementAccess(userOrAccess, entitlement);

  if (access === 'locked' && requiredPlan && requiredPlan !== 'free') {
    return {
      access,
      entitlement,
      requiredPlan,
      planName,
      badgeLabel: planName,
      onboardingBadge: `no ${planName}`,
    };
  }

  if (access === 'read_only') {
    return {
      access,
      entitlement,
      requiredPlan,
      planName,
      badgeLabel: 'Só leitura',
      onboardingBadge: null,
    };
  }

  return {
    access: 'allowed',
    entitlement,
    requiredPlan,
    planName,
    badgeLabel: null,
    onboardingBadge: null,
  };
}

/**
 * Normaliza um mapa de módulos contra o catálogo oficial (core sempre ligado).
 */
export function normalizeModulesMap(rawMap, fallbackMap = DEFAULT_ENABLED_MODULES) {
  const base = fallbackMap || DEFAULT_ENABLED_MODULES;
  const source = rawMap && typeof rawMap === 'object' ? rawMap : null;
  const next = {};
  for (const mod of MODULE_CATALOG) {
    if (mod.core) {
      next[mod.id] = true;
    } else if (source && typeof source[mod.id] === 'boolean') {
      next[mod.id] = source[mod.id];
    } else {
      next[mod.id] = Boolean(base[mod.id] ?? mod.defaultOn);
    }
  }
  return next;
}

/**
 * Fonte de verdade do menu: preferências do servidor vencem o localStorage, que vence o padrão.
 * Conta legada (titular) ignora preferências de onboarding e mantém escolha local / padrão de hoje.
 */
export function resolvePreferredModules({ user = null, localModules = null } = {}) {
  const serverModules = !isLegacyOwnerUser(user)
    ? user?.onboarding?.preferences?.modules
    : null;
  if (serverModules && typeof serverModules === 'object') {
    return normalizeModulesMap(serverModules, DEFAULT_ENABLED_MODULES);
  }
  if (localModules && typeof localModules === 'object') {
    return normalizeModulesMap(localModules, DEFAULT_ENABLED_MODULES);
  }
  return { ...DEFAULT_ENABLED_MODULES };
}

/**
 * Calcula a interseção módulos ligados ∩ direitos do plano (FROZEN 7.4).
 * Devolve os módulos ativos sem bloqueio, os ligados em só leitura e os ligados com selo de plano.
 */
export function resolveMenuAccess(enabledModules, userOrAccess) {
  const normalized = normalizeModulesMap(enabledModules);
  const active = [];
  const readOnly = [];
  const locked = [];

  const isOwner = isLegacyOwnerUser(userOrAccess);
  for (const mod of MODULE_CATALOG) {
    if (mod.ownerOnly && !isOwner) continue;
    if (!normalized[mod.id]) continue;
    const state = getModulePlanState(mod.id, userOrAccess);
    if (state.access === 'locked') {
      locked.push({ moduleId: mod.id, ...state });
    } else if (state.access === 'read_only') {
      readOnly.push({ moduleId: mod.id, ...state });
    } else {
      active.push(mod.id);
    }
  }

  return { modules: normalized, active, readOnly, locked };
}

export const SHOWCASE_MODULE_IDS = Object.freeze(['conteudo', 'negocios']);

/** True quando a conta está sob enforcement sem acesso (nem read_only) a um módulo Business com vitrine. */
export function shouldShowBusinessShowcase(userOrAccess, entitlement) {
  return getEntitlementAccess(userOrAccess, entitlement) === 'locked';
}

/**
 * Filtra itens de navegação (Sidebar / drawer / barra mobile) e anota cada item com seu estado de plano.
 * Conteúdo e Negócios abrem sua vitrine honesta (sem 402); demais módulos travados levam para `/assinatura`.
 */
export function resolveNavItemsWithAccess(items, { enabledModules = null, user = null, unlockedAchievementCount = 0 } = {}) {
  const list = Array.isArray(items) ? items : [];
  const resolved = [];

  const isOwner = isLegacyOwnerUser(user);
  for (const item of list) {
    if ((item.ownerOnly || isOwnerOnlyModule(item.moduleId)) && !isOwner) continue;
    if (item.requiresUnlockedAchievements && unlockedAchievementCount <= 0) continue;
    if (enabledModules && item.moduleId && Object.prototype.hasOwnProperty.call(enabledModules, item.moduleId)) {
      if (!enabledModules[item.moduleId]) continue;
    } else if (item.hiddenByDefault) {
      continue;
    }

    const planState = item.moduleId ? getModulePlanState(item.moduleId, user) : {
      access: 'allowed',
      entitlement: null,
      requiredPlan: null,
      planName: null,
      badgeLabel: null,
      onboardingBadge: null,
    };
    const isLocked = planState.access === 'locked';
    const hasShowcase = Boolean(item.moduleId && SHOWCASE_MODULE_IDS.includes(item.moduleId));
    const targetPath = isLocked && !hasShowcase
      ? `/assinatura?plano=${encodeURIComponent(planState.requiredPlan || 'pro')}&modulo=${encodeURIComponent(item.moduleId)}`
      : item.path;

    resolved.push({
      ...item,
      planState,
      isPlanLocked: isLocked,
      isReadOnly: planState.access === 'read_only',
      targetPath,
    });
  }

  return resolved;
}

/** Detecta resposta 402 plan_required vinda do cliente da API. */
export function isPlanRequiredError(error) {
  if (!error || typeof error !== 'object') return false;
  return (
    error.status === 402
    || error.kind === 'plan_required'
    || error.code === 'plan_required'
    || error.body?.code === 'plan_required'
  );
}

/** Extrai plano necessário e estado de só leitura de um erro 402. */
export function getPlanRequiredInfo(error) {
  const body = error?.body && typeof error.body === 'object' ? error.body : {};
  const entitlement = typeof body.entitlement === 'string' ? body.entitlement : null;
  const requiredPlan = typeof body.required_plan === 'string'
    ? body.required_plan
    : requiredPlanForEntitlement(entitlement) || 'pro';
  const planName = planDisplayName(requiredPlan);
  const readOnly = Boolean(body.read_only);
  return {
    entitlement,
    requiredPlan,
    planName,
    readOnly,
  };
}

/** Lista nomes humanos dos módulos em modo só leitura e o plano necessário para reativar (FROZEN § 8). */
export function summarizeReadOnlyAccess(access) {
  const list = Array.isArray(access?.read_only) ? access.read_only : [];
  if (list.length === 0) return null;

  const labels = [];
  const seen = new Set();
  let highestPlan = 'pro';

  for (const ent of list) {
    const label = ENTITLEMENT_HUMAN_LABELS[ent];
    if (label && !seen.has(label)) {
      seen.add(label);
      labels.push(label);
    }
    const req = requiredPlanForEntitlement(ent);
    if (req && (PLAN_RANK[req] ?? 0) > (PLAN_RANK[highestPlan] ?? 0)) {
      highestPlan = req;
    }
  }

  // Se a conta tinha plano explícito (ex.: business ou pro), respeita o maior entre eles.
  const recordedPlan = String(access?.plan || '').toLowerCase();
  if ((recordedPlan === 'pro' || recordedPlan === 'business')
    && (PLAN_RANK[recordedPlan] ?? 0) >= (PLAN_RANK[highestPlan] ?? 0)) {
    highestPlan = recordedPlan;
  }

  const modulesText = labels.length === 0
    ? 'seus módulos anteriores'
    : labels.length === 1
      ? labels[0]
      : `${labels.slice(0, -1).join(', ')} e ${labels.at(-1)}`;

  return {
    labels,
    modulesText,
    requiredPlan: highestPlan,
    planName: planDisplayName(highestPlan),
  };
}
