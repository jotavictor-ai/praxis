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
  MessagesSquare,
} from "lucide-react";

export const JOTA_FIT_URL = "https://jota-fit.web.app";

/** Dia a dia — bottom nav + topo da sidebar (sem hub /mais) */
// Falar fora do primary até o João pedir de volta
export const primaryNavItems = [
  { path: "/", label: "Hoje", icon: LayoutDashboard, end: true },
  { path: "/habitos-tarefas", label: "Hábitos e tarefas", shortLabel: "Hábitos", icon: ListTodo },
  { path: "/foco", label: "Modo Foco", icon: Timer },
  { path: "/revisao-semanal", label: "Revisar", icon: BookOpen },
];

/** Barra de baixo do celular: o que se abre todo dia. O resto fica no menu do cabeçalho. */
export const mobileNavItems = [
  { path: "/", label: "Hoje", icon: LayoutDashboard, end: true },
  { path: "/habitos", label: "Hábitos", icon: Flame },
  { path: "/tarefas", label: "Tarefas", icon: ListTodo },
  { path: "/financas", label: "Finanças", icon: Wallet },
];

/** Ferramentas na aba lateral (sidebar / menu hambúrguer) — sem página hub */
export const secondaryNavItems = [
  { path: "/frentes", label: "Frentes", icon: Layers, group: "Frentes" },
  { path: "/negocios", label: "Negócios", icon: Briefcase, group: "Frentes" },
  { path: "/crm", label: "CRM", icon: UsersRound, group: "Frentes" },
  { path: "/conteudo", label: "Conteúdo", icon: Clapperboard, group: "Frentes" },
  { path: "/ideias", label: "Ideias", icon: Lightbulb, group: "Frentes" },
  { path: "/metas", label: "Metas", icon: Target, group: "Organização" },
  { path: "/financas", label: "Finanças", icon: Wallet, group: "Organização" },
  { path: "/compras", label: "Compras", icon: ShoppingBag, group: "Organização" },
  { path: "/historico", label: "Histórico", icon: BarChart3, group: "Organização" },
  { path: "/praxis-ia", label: "Praxis IA", icon: MessagesSquare, group: "Ferramentas" },
  // Jota Fit virou app próprio (fase 7, 2026-10-15): a aba só abre o app novo.
  { path: "/jota-fit", label: "Jota Fit", icon: Dumbbell, external: JOTA_FIT_URL, group: "Ferramentas" },
  // /capturas fica acessível por links diretos — fora do menu (João 2026-07-16)
  { path: "/conquistas", label: "Conquistas", icon: Trophy, requiresUnlockedAchievements: true, group: "Ferramentas" },
  { path: "/configuracoes", label: "Configurações", icon: Settings, group: "Ferramentas" },
];

export function filterSecondaryNav(items, ctx) {
  const {
    unlockedAchievementCount = 0,
  } = ctx;
  return items.filter((item) => {
    if (item.requiresUnlockedAchievements) return unlockedAchievementCount > 0;
    return true;
  });
}
