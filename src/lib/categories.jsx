export const CATEGORIES = {
  farmacia: { emoji: '💼', label: 'Trabalho', color: 'border border-success/25 bg-success/12 text-success-foreground' },
  gofluxo: { emoji: '🤝', label: 'GoFluxo', neutralLabel: 'Projetos', color: 'border border-primary/25 bg-primary/12 text-primary' },
  treino: { emoji: '💪', label: 'Treino', color: 'border border-destructive/25 bg-destructive/12 text-destructive' },
  estudo: { emoji: '📚', label: 'Estudo', color: 'border border-ai/30 bg-ai/14 text-ai-foreground' },
  jotav_fit: { emoji: '📸', label: '@jotav.fit', neutralLabel: 'Conteúdo', color: 'border border-domain-pink/30 bg-domain-pink/12 text-foreground/90' },
  ideias: { emoji: '💡', label: 'Ideias', color: 'border border-info/25 bg-info/12 text-info-foreground' },
  pessoal: { emoji: '🏠', label: 'Pessoal', color: 'border border-warning/25 bg-warning/12 text-warning-foreground' },
  rotina: { emoji: '🔥', label: 'Rotina', color: 'border border-primary/25 bg-primary/10 text-gold-soft' },
  wellness: { emoji: '🧘', label: 'Bem-estar', color: 'border border-success/25 bg-success/10 text-success-foreground' },
};

/**
 * Contas não-legadas (como a demo e futuras contas comerciais) recebem rótulos universais,
 * preservando os códigos internos de categoria para compatibilidade com a API.
 */
export function categoryLabelFor(category, user = null) {
  const cat = CATEGORIES[category];
  if (!cat) return category || '';
  const isNeutral = Boolean(user && (user.is_demo || user.legacy_owner === false));
  return isNeutral && cat.neutralLabel ? cat.neutralLabel : cat.label;
}

export function getCategoriesForUser(user = null) {
  const isNeutral = Boolean(user && (user.is_demo || user.legacy_owner === false));
  if (!isNeutral) return CATEGORIES;
  return Object.fromEntries(
    Object.entries(CATEGORIES).map(([key, value]) => [
      key,
      { ...value, label: value.neutralLabel || value.label },
    ]),
  );
}

export const CategoryBadge = ({ category, user = null, className = '' }) => {
  const cat = CATEGORIES[category];
  if (!cat) return null;
  const label = categoryLabelFor(category, user);
  return (
    <span className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-medium ${cat.color} ${className}`}>
      <span aria-hidden>{cat.emoji}</span>
      <span>{label}</span>
    </span>
  );
};
