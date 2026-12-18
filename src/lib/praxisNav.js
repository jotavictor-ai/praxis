import {
  LayoutDashboard,
  ListTodo,
  BookOpen,
  Lightbulb,
  ShoppingBag,
  Timer,
  Target,
  Trophy,
  BarChart3,
  Settings,
  Dumbbell,
  Wallet,
  Layers,
  Flame,
  Briefcase,
  Clapperboard,
  UsersRound,
  Sparkles,
  User,
  HelpCircle,
} from "lucide-react";

export const JOTA_FIT_URL = "https://jota-fit.web.app";

/** Dia a dia — topo da sidebar */
export const primaryNavItems = [
  { path: "/", label: "Hoje", icon: LayoutDashboard, end: true, moduleId: "hoje" },
  { path: "/habitos-tarefas", label: "Hábitos e tarefas", shortLabel: "Hábitos", icon: ListTodo, moduleId: "habitos-tarefas" },
  { path: "/foco", label: "Modo Foco", icon: Timer, moduleId: "foco", accent: "ai" },
  { path: "/revisao-semanal", label: "Revisar", icon: BookOpen, moduleId: "revisao" },
];

/** Barra de baixo do celular: o que se abre todo dia. O resto fica no menu do cabeçalho. */
export const mobileNavItems = [
  { path: "/", label: "Hoje", icon: LayoutDashboard, end: true, moduleId: "hoje" },
  { path: "/habitos", label: "Hábitos", icon: Flame, moduleId: "habitos-tarefas" },
  { path: "/tarefas", label: "Tarefas", icon: ListTodo, moduleId: "habitos-tarefas" },
  { path: "/financas", label: "Finanças", icon: Wallet, moduleId: "financas" },
];

/** Barra de baixo respeita o módulo desligado, como o menu lateral. */
export function filterMobileNav(items, enabledModules = null) {
  if (!enabledModules) return items;
  return items.filter((item) => !item.moduleId || enabledModules[item.moduleId] !== false);
}

/** Ferramentas modulares na aba lateral (sidebar / menu hambúrguer) */
export const secondaryNavItems = [
  { path: "/negocios", label: "Negócios", icon: Briefcase, group: "Trabalho e negócios", moduleId: "negocios" },
  { path: "/crm", label: "CRM", icon: UsersRound, group: "Trabalho e negócios", moduleId: "crm", ownerOnly: true },
  { path: "/conteudo", label: "Conteúdo", icon: Clapperboard, group: "Trabalho e negócios", moduleId: "conteudo" },
  // Decisão do João (10/12): Frentes oculta do menu padrão (dados e rotas /api/projects* intactos para agentes).
  { path: "/frentes", label: "Frentes", icon: Layers, group: "Trabalho e negócios", moduleId: "frentes", hiddenByDefault: true },
  { path: "/financas", label: "Finanças", icon: Wallet, group: "Organização", moduleId: "financas" },
  { path: "/metas", label: "Metas", icon: Target, group: "Organização", moduleId: "metas" },
  { path: "/ideias", label: "Ideias", icon: Lightbulb, group: "Organização", moduleId: "ideias" },
  { path: "/compras", label: "Compras", icon: ShoppingBag, group: "Organização", moduleId: "compras" },
  { path: "/historico", label: "Histórico", icon: BarChart3, group: "Organização", moduleId: "historico" },
  { path: "/praxis-ia", label: "PraxIA", icon: Sparkles, group: "Sistema", moduleId: "praxis-ia", accent: "ai" },
  // Jota Fit segue produto independente (link externo oficial).
  { path: "/jota-fit", label: "Jota Fit", icon: Dumbbell, external: JOTA_FIT_URL, group: "Sistema", moduleId: "jota-fit" },
  { path: "/conquistas", label: "Conquistas", icon: Trophy, requiresUnlockedAchievements: true, group: "Sistema" },
  { path: "/configuracoes", label: "Configurações", icon: Settings, group: "Sistema", moduleId: "configuracoes" },
  { path: "/perfil", label: "Perfil", icon: User, group: "Sistema" },
  { path: "/ajuda", label: "Ajuda", icon: HelpCircle, group: "Sistema" },
];

export function filterSecondaryNav(items, ctx = {}) {
  const {
    unlockedAchievementCount = 0,
    enabledModules = null,
    user = null,
    legacyOwner = null,
  } = ctx;
  const isOwner = legacyOwner !== null
    ? Boolean(legacyOwner)
    : Boolean(user?.legacy_owner === true || user?.access?.plan === 'interno' || user?.access?.effective_plan === 'interno');
  return items.filter((item) => {
    if (item.ownerOnly && !isOwner) return false;
    if (item.requiresUnlockedAchievements) return unlockedAchievementCount > 0;
    if (enabledModules && item.moduleId && Object.prototype.hasOwnProperty.call(enabledModules, item.moduleId)) {
      return Boolean(enabledModules[item.moduleId]);
    }
    if (item.hiddenByDefault) return false;
    return true;
  });
}
