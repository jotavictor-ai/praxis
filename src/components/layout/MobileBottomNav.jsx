import React, { useEffect, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import { cn } from "@/lib/utils";
import { useAuth } from "@/lib/AuthContext";
import { mobileNavItems } from "@/lib/praxisNav";
import { readEnabledModules, subscribeEnabledModules } from "@/lib/modules";
import { resolveNavItemsWithAccess, resolvePreferredModules } from "@/lib/planAccess";
import { prefetchHandlers } from "@/lib/routePrefetch";

const linkClass = ({ isActive }) =>
  cn(
    "praxis-interactive flex flex-1 flex-col items-center justify-center gap-1 rounded-2xl text-[11px] font-medium leading-none praxis-touch-target",
    "transition-[color,background-color,box-shadow,transform] ease-out active:scale-[0.97] motion-reduce:transition-none motion-reduce:active:scale-100",
    "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/70",
    isActive
      ? "bg-primary/[0.14] text-primary shadow-[inset_0_0_0_1px_hsl(var(--primary)/0.26)]"
      : "text-muted-foreground hover:text-foreground",
  );

/** A tela conjunta antiga acende o destino que ela está mostrando. */
function legacyDestination(location) {
  if (location.pathname !== "/habitos-tarefas") return null;
  return new URLSearchParams(location.search).get("tab") === "habits" ? "/habitos" : "/tarefas";
}

export default function MobileBottomNav() {
  const location = useLocation();
  const { user } = useAuth();
  const legacy = legacyDestination(location);
  const [localModules, setLocalModules] = useState(() => readEnabledModules());
  useEffect(() => {
    setLocalModules(readEnabledModules());
    return subscribeEnabledModules(setLocalModules);
  }, [user]);
  const enabledModules = resolvePreferredModules({ user, localModules });
  const items = resolveNavItemsWithAccess(mobileNavItems, { enabledModules, user });

  return (
    <>
      <div
        aria-hidden="true"
        className="praxis-mobile-scrim pointer-events-none fixed inset-x-0 bottom-0 z-30 h-28 lg:hidden"
      />
      <nav
        className="pointer-events-none fixed inset-x-0 bottom-0 z-40 px-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] lg:hidden"
        aria-label="Navegação principal"
      >
        <div className="praxis-nav-island pointer-events-auto mx-auto flex h-16 max-w-md items-stretch gap-1 rounded-[22px] p-1.5">
          {items.map((item) => {
            const Icon = item.icon;
            const destination = item.targetPath || item.path;
            const isActive = !item.isPlanLocked && (
              location.pathname === item.path
              || (!item.end && location.pathname.startsWith(`${item.path}/`))
              || legacy === item.path
            );
            return (
              <Link
                key={item.path}
                to={destination}
                aria-current={isActive ? 'page' : undefined}
                data-module-id={item.moduleId || undefined}
                data-plan-locked={item.isPlanLocked ? item.planState?.requiredPlan : undefined}
                {...prefetchHandlers(item.isPlanLocked ? '/assinatura' : item.path)}
                className={linkClass({ isActive })}
              >
                <Icon className="h-5 w-5 shrink-0" aria-hidden />
                <span>{item.label}</span>
              </Link>
            );
          })}
        </div>
      </nav>
    </>
  );
}
