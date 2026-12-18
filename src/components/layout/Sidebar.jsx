import React, { useEffect, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { Lock, LogOut, X } from 'lucide-react';
import { useQuery } from '@tanstack/react-query';
import { praxisApi } from '@/api/praxisClient';
import { cn } from '@/lib/utils';
import { useAuth } from '@/lib/AuthContext';
import { primaryNavItems, secondaryNavItems } from '@/lib/praxisNav';
import { readEnabledModules, subscribeEnabledModules } from '@/lib/modules';
import { hiddenBusinessModules, resolveNavItemsWithAccess, resolvePreferredModules } from '@/lib/planAccess';
import PraxisBrand from '@/components/brand/PraxisBrand';
import { prefetchHandlers } from '@/lib/routePrefetch';

const SECONDARY_GROUPS = ['Trabalho e negócios', 'Organização', 'Sistema'];

function AvatarRing({ progress, level }) {
  const size = 48;
  const stroke = 3.5;
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const offset = c * (1 - Math.max(0, Math.min(100, progress)) / 100);
  const gradId = React.useId();

  return (
    <div className="relative shrink-0" style={{ width: size, height: size }}>
      <svg width={size} height={size} className="-rotate-90" aria-hidden>
        <defs>
          <linearGradient id={gradId} x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="hsl(var(--ai))" />
            <stop offset="100%" stopColor="hsl(var(--primary))" />
          </linearGradient>
        </defs>
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="hsl(0 0% 100% / 0.07)" strokeWidth={stroke} />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          stroke={`url(#${gradId})`}
          strokeWidth={stroke}
          strokeLinecap="round"
          strokeDasharray={c}
          strokeDashoffset={offset}
          style={{ transition: 'stroke-dashoffset 700ms cubic-bezier(0.22, 1, 0.36, 1)' }}
        />
      </svg>
      <div className="absolute inset-[7px] flex items-center justify-center rounded-full border border-primary/20 bg-primary/10">
        <span className="text-sm font-bold tabular-nums text-foreground">{level}</span>
      </div>
    </div>
  );
}

function SidebarGamificationBar() {
  const { data } = useQuery({
    queryKey: ['gamification'],
    queryFn: () => praxisApi.gamification.get(),
    staleTime: 30_000,
  });

  if (!data) return null;

  const { level, level_name, xp_total, next_level_xp, progress_pct } = data;
  const xpToNext = next_level_xp ? Math.max(0, next_level_xp - xp_total) : 0;

  return (
    <div className="border-t border-sidebar-border/70 px-4 pb-3.5 pt-3">
      <div className="flex items-center gap-3 rounded-2xl border border-white/[0.06] bg-white/[0.025] px-3 py-2.5">
        <AvatarRing progress={progress_pct} level={level} />
        <div className="min-w-0 flex-1">
          <p className="truncate font-display text-sm font-semibold text-foreground/95">{level_name}</p>
          <p className="mt-0.5 text-xs tabular-nums text-muted-foreground">
            {xp_total.toLocaleString('pt-BR')} XP
          </p>
          {next_level_xp ? (
            <p className="mt-0.5 text-[11px] text-muted-foreground/80">
              {xpToNext.toLocaleString('pt-BR')} para o próximo nível
            </p>
          ) : null}
        </div>
      </div>
    </div>
  );
}

function isNavActive(location, item) {
  if (item.end) return location.pathname === '/';
  if (item.path === '/habitos-tarefas') {
    return ['/habitos-tarefas', '/habitos', '/tarefas'].includes(location.pathname);
  }
  if (item.path === '/captura') return location.pathname === '/captura';
  if (item.path === '/capturas') return location.pathname === '/capturas';
  return location.pathname === item.path || location.pathname.startsWith(`${item.path}/`);
}

function NavLinkRow({ item, isActive, onClose, density = 'primary' }) {
  const Icon = item.icon;
  const isAiAccent = item.accent === 'ai';
  const isLocked = Boolean(item.isPlanLocked);
  const destination = item.targetPath || item.path;
  const LinkTag = !isLocked && item.external ? 'a' : Link;
  const linkProps = !isLocked && item.external
    ? { href: item.external, target: '_blank', rel: 'noopener noreferrer' }
    : {
      to: destination,
      'aria-current': isActive && !isLocked ? 'page' : undefined,
      ...prefetchHandlers(isLocked ? '/assinatura' : item.path),
    };

  return (
    <LinkTag
      {...linkProps}
      onClick={onClose}
      data-module-id={item.moduleId || undefined}
      data-plan-locked={isLocked ? item.planState?.requiredPlan : undefined}
      className={cn(
        'praxis-interactive group relative flex min-h-11 items-center gap-3 rounded-xl border font-medium transition-[background-color,border-color,color,box-shadow,transform] duration-200 active:scale-[0.98] motion-reduce:transform-none motion-reduce:transition-none',
        density === 'primary' ? 'px-3.5 py-2.5 text-[15px]' : 'px-3.5 py-2 text-[14px]',
        isActive && !isLocked
          ? isAiAccent
            ? 'border-ai/25 bg-gradient-to-r from-ai/[0.15] via-ai/[0.06] to-transparent text-foreground shadow-[inset_0_1px_0_hsl(0_0%_100%/0.04)]'
            : 'border-primary/22 bg-gradient-to-r from-primary/[0.13] via-primary/[0.05] to-transparent text-foreground shadow-[inset_0_1px_0_hsl(0_0%_100%/0.04)]'
          : 'border-transparent text-sidebar-foreground/72 hover:border-white/[0.05] hover:bg-white/[0.035] hover:text-sidebar-foreground',
      )}
    >
      {isActive && !isLocked ? (
        <span
          className={cn(
            'absolute left-0 top-2.5 bottom-2.5 w-[2.5px] rounded-full',
            isAiAccent ? 'bg-ai shadow-[0_0_10px_hsl(var(--ai)/0.7)]' : 'bg-primary shadow-[0_0_10px_hsl(var(--primary)/0.7)]',
          )}
          aria-hidden
        />
      ) : null}
      <span
        className={cn(
          'flex h-7 w-7 shrink-0 items-center justify-center rounded-lg transition-colors',
          isActive && !isLocked
            ? isAiAccent
              ? 'bg-ai/15 text-ai-foreground'
              : 'bg-primary/14 text-primary'
            : isAiAccent
              ? 'text-ai-foreground/75 group-hover:text-ai-foreground'
              : 'text-sidebar-foreground/60 group-hover:text-sidebar-foreground/90',
        )}
      >
        <Icon className="h-[17px] w-[17px]" aria-hidden />
      </span>
      <span className="min-w-0 flex-1 truncate">{item.label}</span>
      {isLocked && item.planState?.badgeLabel ? (
        <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-primary/30 bg-primary/10 px-2 py-0.5 text-[10px] font-semibold leading-4 text-primary">
          <Lock className="h-2.5 w-2.5" aria-hidden />
          <span>{item.planState.badgeLabel}</span>
        </span>
      ) : item.isReadOnly && item.planState?.badgeLabel ? (
        <span className="inline-flex shrink-0 items-center rounded-full border border-white/10 bg-white/[0.05] px-2 py-0.5 text-[10px] font-medium leading-4 text-muted-foreground">
          {item.planState.badgeLabel}
        </span>
      ) : null}
    </LinkTag>
  );
}

export default function Sidebar({ open, onClose }) {
  const location = useLocation();
  const { logout, user } = useAuth();
  const closeRef = useRef(null);
  const [localModules, setLocalModules] = useState(() => readEnabledModules());

  useEffect(() => {
    setLocalModules(readEnabledModules());
    return subscribeEnabledModules(setLocalModules);
  }, [user]);

  useEffect(() => {
    if (!open || !closeRef.current?.getClientRects().length) return undefined;
    const trigger = document.activeElement;
    const frame = requestAnimationFrame(() => closeRef.current?.focus({ preventScroll: true }));
    return () => {
      cancelAnimationFrame(frame);
      trigger?.focus({ preventScroll: true });
    };
  }, [open]);

  const handleMenuKey = (event) => {
    if (!open || !closeRef.current?.getClientRects().length) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      onClose();
      return;
    }
    if (event.key !== 'Tab') return;
    const controls = [...event.currentTarget.querySelectorAll('a[href], button:not(:disabled)')]
      .filter((node) => node.getClientRects().length);
    const first = controls[0];
    const last = controls[controls.length - 1];
    if (event.shiftKey && event.target === first) {
      event.preventDefault();
      last?.focus();
    } else if (!event.shiftKey && event.target === last) {
      event.preventDefault();
      first?.focus();
    }
  };

  const handleLogout = async () => {
    onClose?.();
    await logout();
    window.location.href = '/';
  };

  const { data: gamificationNav } = useQuery({
    queryKey: ['gamification'],
    queryFn: () => praxisApi.gamification.get(),
    staleTime: 120_000,
  });

  const unlockedAchievementCount = (gamificationNav?.achievements || []).filter((a) => a.unlocked).length;
  const enabledModules = resolvePreferredModules({ user, localModules });

  const visiblePrimary = resolveNavItemsWithAccess(primaryNavItems, {
    enabledModules,
    user,
  });
  const secondary = resolveNavItemsWithAccess(secondaryNavItems, {
    unlockedAchievementCount,
    enabledModules,
    user,
  });
  const missingBusinessModules = hiddenBusinessModules(enabledModules, user);
  const missingBusinessLabels = missingBusinessModules.map((id) => (id === 'negocios' ? 'Negócios' : 'Conteúdo'));

  return (
    <>
      {open ? (
        <button
          type="button"
          className="fixed inset-0 z-40 bg-black/65 backdrop-blur-sm lg:hidden"
          onClick={onClose}
          aria-hidden="true"
          tabIndex={-1}
        />
      ) : null}

      <aside
        id="praxis-menu"
        onKeyDown={handleMenuKey}
        className={cn(
          'fixed left-0 top-0 z-50 flex h-full w-72 flex-col border-r border-sidebar-border/80 bg-sidebar transition-transform duration-300 motion-reduce:transition-none lg:translate-x-0',
          open ? 'translate-x-0' : 'hidden -translate-x-full lg:flex',
        )}
      >
        <div className="flex h-20 shrink-0 items-center justify-between border-b border-sidebar-border/70 px-5">
          <PraxisBrand
            tagline="Você no comando."
            taglineClassName="whitespace-normal text-balance leading-snug text-muted-foreground tracking-[0.1em]"
            nameClassName="text-sidebar-foreground"
            className="min-w-0"
          />
          <button
            type="button"
            onClick={onClose}
            className="praxis-touch-target flex h-10 w-10 items-center justify-center rounded-xl text-muted-foreground transition-colors hover:bg-white/[0.05] hover:text-foreground lg:hidden"
            ref={closeRef}
            aria-label="Fechar menu"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="relative min-h-0 flex-1">
          <nav aria-label="Navegação lateral" className="praxis-sidebar-scroll h-full overflow-y-auto overscroll-contain px-4 py-4">
            <h2 className="mb-2 px-2 text-[11px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">Dia a dia</h2>
            <div className="space-y-1">
              {visiblePrimary.map((item) => (
                <NavLinkRow
                  key={item.path}
                  item={item}
                  isActive={isNavActive(location, item)}
                  onClose={onClose}
                  density="primary"
                />
              ))}
            </div>

            {SECONDARY_GROUPS.map((group) => {
              const items = secondary.filter((item) => item.group === group);
              const showBusinessInvite = group === 'Trabalho e negócios' && missingBusinessLabels.length > 0;
              if (!items.length && !showBusinessInvite) return null;
              return (
                <section key={group} aria-label={group} className="mt-5 border-t border-sidebar-border/60 pt-4">
                  <h2 className="mb-2 px-2 text-[11px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">{group}</h2>
                  <div className="space-y-0.5">
                    {items.map((item) => (
                      <NavLinkRow
                        key={item.path}
                        item={item}
                        isActive={isNavActive(location, item)}
                        onClose={onClose}
                        density="secondary"
                      />
                    ))}
                  </div>
                  {showBusinessInvite ? (
                    <Link
                      to="/configuracoes#settings-modulos"
                      onClick={onClose}
                      data-testid="sidebar-business-modules-invite"
                      className="mt-2 block rounded-xl border border-primary/25 bg-primary/[0.06] px-3 py-2.5 text-xs leading-relaxed text-sidebar-foreground/90 transition-colors hover:border-primary/45 hover:bg-primary/[0.11] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      <span className="block font-medium text-foreground">
                        Ativar {missingBusinessLabels.join(' e ')}
                      </span>
                      <span className="mt-0.5 block text-[11px] text-muted-foreground">
                        Incluído no seu plano Business.
                      </span>
                    </Link>
                  ) : null}
                </section>
              );
            })}
          </nav>

          <div className="pointer-events-none absolute inset-x-0 top-0 h-5 bg-gradient-to-b from-sidebar-background to-transparent" aria-hidden />
          <div className="pointer-events-none absolute inset-x-0 bottom-0 h-7 bg-gradient-to-t from-sidebar-background to-transparent" aria-hidden />
        </div>

        <SidebarGamificationBar />

        <div className="border-t border-sidebar-border/70 px-4 py-3">
          <button
            type="button"
            onClick={handleLogout}
            className="group flex w-full items-center gap-3 rounded-xl px-3.5 py-2.5 text-sm font-medium text-muted-foreground transition-colors hover:bg-white/[0.04] hover:text-sidebar-foreground"
          >
            <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-muted-foreground group-hover:text-sidebar-foreground">
              <LogOut className="h-[17px] w-[17px]" aria-hidden />
            </span>
            <span className="truncate">Sair da conta</span>
          </button>
        </div>
      </aside>
    </>
  );
}
