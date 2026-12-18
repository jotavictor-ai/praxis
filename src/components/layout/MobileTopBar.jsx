import React from 'react';
import { useLocation } from 'react-router-dom';
import { Menu, Search } from 'lucide-react';
import PraxisBrand from '@/components/brand/PraxisBrand';
import DayStreakPill from './DayStreakPill';

const ROUTE_TITLES = [
  { prefix: '/praxis-ia', title: 'PraxIA' },
  { prefix: '/habitos-tarefas', title: 'Hábitos e tarefas', mobileTitle: 'Hábitos e tarefas' },
  { prefix: '/habitos', title: 'Hábitos' },
  { prefix: '/tarefas', title: 'Tarefas' },
  { prefix: '/capturas', title: 'Revisar capturas', mobileTitle: 'Capturas' },
  { prefix: '/captura', title: 'Captura por voz', mobileTitle: 'Captura' },
  { prefix: '/compartilhar', title: 'Compartilhar' },
  { prefix: '/ideias', title: 'Ideias' },
  { prefix: '/compras', title: 'Compras' },
  { prefix: '/financas', title: 'Finanças' },
  { prefix: '/negocios', title: 'Negócios' },
  { prefix: '/crm', title: 'CRM' },
  { prefix: '/conteudo', title: 'Conteúdo' },
  { prefix: '/frentes', title: 'Frentes' },
  { prefix: '/projetos', title: 'Frentes' },
  { prefix: '/foco', title: 'Modo Foco', mobileTitle: 'Foco' },
  { prefix: '/metas', title: 'Metas' },
  { prefix: '/conquistas', title: 'Conquistas' },
  { prefix: '/perfil', title: 'Perfil' },
  { prefix: '/revisao-semanal', title: 'Revisão' },
  { prefix: '/historico', title: 'Histórico' },
  { prefix: '/configuracoes', title: 'Configurações' },
  { prefix: '/assinatura', title: 'Assinatura' },
  { prefix: '/conexoes', title: 'Conexões de IA', mobileTitle: 'Conexões' },
  { prefix: '/ajuda', title: 'Ajuda' },
  { prefix: '/login', title: 'Entrar' },
];

export function titleForPath(pathname) {
  if (pathname === '/') return 'Hoje';
  const match = ROUTE_TITLES.find((r) => pathname.startsWith(r.prefix));
  return match?.title ?? 'Praxis';
}

export function mobileTitleForPath(pathname, search = '') {
  if (pathname === '/') return 'Hoje';
  // Tela conjunta: o topo diz a aba aberta, com o mesmo nome do menu de baixo (Hábitos, Tarefas).
  if (pathname.startsWith('/habitos-tarefas')) {
    const tab = new URLSearchParams(search).get('tab');
    if (tab === 'tasks') return 'Tarefas';
    if (tab === 'habits' || tab === 'month') return 'Hábitos';
  }
  const match = ROUTE_TITLES.find((r) => pathname.startsWith(r.prefix));
  return match?.mobileTitle ?? match?.title ?? 'Praxis';
}

export default function MobileTopBar({ onOpenMenu, onSearch, menuOpen, streakQuery, menuRef, searchRef }) {
  const { pathname, search } = useLocation();
  const title = mobileTitleForPath(pathname, search);
  const compactTitle = title.length > 11;

  return (
    <header className="sticky top-0 z-30 flex h-14 items-center gap-1.5 border-b border-border/90 bg-background/90 px-3 backdrop-blur-xl pt-[env(safe-area-inset-top)] lg:hidden">
      <button
        type="button"
        onClick={onOpenMenu}
        className="praxis-touch-target -ml-1 flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-muted-foreground hover:text-foreground"
        aria-label="Menu"
        aria-expanded={menuOpen}
        aria-controls="praxis-menu"
        ref={menuRef}
      >
        <Menu className="h-5 w-5" />
      </button>
      <PraxisBrand compact markClassName="h-8 w-8 rounded-lg" />
      <p
        className={`praxis-title min-w-0 whitespace-nowrap font-semibold ${compactTitle ? 'text-[15px] leading-tight sm:text-base' : 'text-base sm:text-lg'}`}
      >
        {title}
      </p>
      <div className="ml-auto flex shrink-0 items-center gap-0.5">
        <button
          type="button"
          onClick={onSearch}
          aria-label="Buscar na Praxis"
          ref={searchRef}
          className="flex size-11 shrink-0 items-center justify-center rounded-full text-muted-foreground hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
        >
          <Search className="size-5" aria-hidden />
        </button>
        <DayStreakPill query={streakQuery} />
      </div>
    </header>
  );
}
