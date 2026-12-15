/**
 * Persistência do rascunho do onboarding em sessionStorage, isolada por conta (FROZEN 7.3).
 * Recarregar a página no meio volta exatamente para a etapa e escolhas da pessoa.
 */
import { accountKeyOf } from '@/lib/accountScope';
import { normalizeAiMode, normalizeGoalIds } from '@/lib/onboardingGoals';

const DRAFT_PREFIX = 'praxis:onboarding-draft:';

function draftKey(user) {
  const key = accountKeyOf(user);
  return key ? `${DRAFT_PREFIX}${key}` : null;
}

export function readOnboardingDraft(user) {
  if (typeof window === 'undefined') return null;
  const key = draftKey(user);
  if (!key) return null;
  try {
    const raw = window.sessionStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return null;
    const stepNum = Number(parsed.step);
    const step = Number.isInteger(stepNum) && stepNum >= 1 && stepNum <= 5 ? stepNum : 1;
    const createdItems = Array.isArray(parsed.createdItems)
      ? parsed.createdItems.filter((item) => item && item.id != null && typeof item.title === 'string')
      : [];
    const conqueredIds = Array.isArray(parsed.conqueredIds)
      ? parsed.conqueredIds.map((id) => String(id))
      : [];
    return {
      step,
      selectedGoals: normalizeGoalIds(parsed.selectedGoals),
      aiMode: normalizeAiMode(parsed.aiMode, 'praxia'),
      tasksText: typeof parsed.tasksText === 'string' ? parsed.tasksText : '',
      asHabit: Boolean(parsed.asHabit),
      createdItems,
      conqueredIds,
      awardedXp: Number.isFinite(Number(parsed.awardedXp)) ? Math.max(0, Number(parsed.awardedXp)) : 0,
    };
  } catch {
    return null;
  }
}

export function writeOnboardingDraft(user, draft) {
  if (typeof window === 'undefined') return;
  const key = draftKey(user);
  if (!key) return;
  try {
    window.sessionStorage.setItem(key, JSON.stringify(draft));
  } catch {
    // armazenamento indisponível: segue apenas em memória
  }
}

export function clearOnboardingDraft(user) {
  if (typeof window === 'undefined') return;
  const key = draftKey(user);
  if (!key) return;
  try {
    window.sessionStorage.removeItem(key);
  } catch {
    // nada a limpar
  }
}
