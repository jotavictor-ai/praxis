import React, { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { LayoutGrid, Lock, RotateCcw } from 'lucide-react';
import { toast } from 'sonner';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { StatusBadge } from '@/components/shared/StatusBadge';
import { useAuth } from '@/lib/AuthContext';
import { isDemoUser } from '@/lib/demoUser';
import { failureMessage } from '@/lib/apiFailure';
import {
  DEFAULT_ENABLED_MODULES,
  MODULE_CATALOG,
  readEnabledModules,
  subscribeEnabledModules,
  visibleModulesForUser,
  writeEnabledModules,
} from '@/lib/modules';
import {
  getModulePlanState,
  isLegacyOwnerUser,
  resolvePreferredModules,
} from '@/lib/planAccess';

const GROUP_ORDER = [
  'Organização pessoal',
  'Vida pessoal',
  'Trabalho e negócios',
  'Sistema',
];

export default function ModulesCard() {
  const { user, updateOnboarding } = useAuth();
  const [localModules, setLocalModules] = useState(() => readEnabledModules());
  const [saving, setSaving] = useState(false);

  const persistToServer = Boolean(
    user
    && !isLegacyOwnerUser(user)
    && !isDemoUser(user)
    && user?.onboarding?.status !== 'legacy',
  );

  useEffect(() => {
    setLocalModules(readEnabledModules());
    return subscribeEnabledModules((next) => setLocalModules(next));
  }, [user]);

  const enabled = useMemo(
    () => resolvePreferredModules({ user, localModules }),
    [user, localModules],
  );

  const isOwner = isLegacyOwnerUser(user);
  const catalog = useMemo(() => visibleModulesForUser(MODULE_CATALOG, user), [user]);

  const grouped = useMemo(() => {
    const map = new Map(GROUP_ORDER.map((g) => [g, []]));
    for (const mod of catalog) {
      if (!map.has(mod.group)) map.set(mod.group, []);
      map.get(mod.group).push(mod);
    }
    return [...map.entries()].filter(([, items]) => items.length > 0);
  }, [catalog]);

  const activeCount = useMemo(
    () => catalog.filter((m) => Boolean(enabled[m.id])).length,
    [catalog, enabled],
  );

  const hasCustomChanges = useMemo(
    () => catalog.some((m) => !m.core && Boolean(enabled[m.id]) !== Boolean(DEFAULT_ENABLED_MODULES[m.id])),
    [catalog, enabled],
  );

  async function applyModules(nextMap, successMessage) {
    const previous = { ...enabled };
    const updated = writeEnabledModules(nextMap);
    setLocalModules(updated);

    if (!persistToServer) {
      toast.success(successMessage);
      return;
    }

    setSaving(true);
    try {
      const prefs = user?.onboarding?.preferences || {};
      await updateOnboarding({
        action: 'save_preferences',
        modules: updated,
        ai_mode: prefs.ai_mode || 'praxia',
        goals: Array.isArray(prefs.goals) ? prefs.goals : [],
      });
      toast.success(successMessage);
    } catch (err) {
      const rolledBack = writeEnabledModules(previous);
      setLocalModules(rolledBack);
      toast.error(failureMessage(err, 'Não deu para salvar os módulos agora. Tente de novo.'));
    } finally {
      setSaving(false);
    }
  }

  function handleToggle(mod, nextVal) {
    if (mod.core || saving) return;
    applyModules(
      { ...enabled, [mod.id]: nextVal },
      `${mod.label} ${nextVal ? 'exibido no menu' : 'ocultado do menu'}`,
    );
  }

  function handleReset() {
    if (saving) return;
    applyModules({ ...DEFAULT_ENABLED_MODULES }, 'Menu restaurado para o padrão');
  }

  return (
    <Card role="region" aria-labelledby="titulo-modulos" className="praxis-panel min-w-0">
      <CardHeader className="pb-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle id="titulo-modulos" className="flex items-center gap-2 text-base">
            <LayoutGrid className="h-4 w-4 text-primary" aria-hidden />
            Módulos ativos
          </CardTitle>
          <div className="flex items-center gap-2">
            <StatusBadge tone="gold">{activeCount} de {catalog.length} no menu</StatusBadge>
            {hasCustomChanges ? (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                shape="pill"
                disabled={saving}
                className="h-8 px-2.5 text-xs text-muted-foreground hover:text-foreground"
                onClick={handleReset}
              >
                <RotateCcw className="h-3.5 w-3.5" aria-hidden />
                <span>Restaurar padrão</span>
              </Button>
            ) : null}
          </div>
        </div>
        <p className="text-xs leading-relaxed text-muted-foreground">
          {isOwner
            ? 'Ligue ou desligue abas na barra lateral conforme sua rotina. Ocultar um módulo não apaga dados nem bloqueia links diretos ou agentes.'
            : 'Ligue ou desligue abas na barra lateral conforme sua rotina. Ocultar um módulo não apaga seus dados.'}
        </p>
      </CardHeader>
      <CardContent className="space-y-5">
        {grouped.map(([groupName, items]) => (
          <div key={groupName} className="space-y-2">
            <p className="text-xs font-medium uppercase tracking-[0.12em] text-muted-foreground">
              {groupName}
            </p>
            <ul className="divide-y divide-white/[0.06] rounded-xl border border-white/[0.06] bg-background/35">
              {items.map((mod) => {
                const isOn = Boolean(enabled[mod.id]);
                const switchId = `module-switch-${mod.id}`;
                const planState = getModulePlanState(mod.id, user);
                const displayLabel = !isOwner && mod.id === 'negocios' ? 'Negócios' : mod.label;
                return (
                  <li key={mod.id} className="flex min-h-12 items-center justify-between gap-3 px-3.5 py-2.5">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <Label htmlFor={switchId} className={mod.core ? 'text-sm font-medium text-foreground' : 'cursor-pointer text-sm font-medium text-foreground'}>
                          {displayLabel}
                        </Label>
                        {mod.core ? (
                          <StatusBadge tone="neutral">Essencial</StatusBadge>
                        ) : mod.externalApp ? (
                          <StatusBadge tone="info">App externo</StatusBadge>
                        ) : mod.id === 'frentes' ? (
                          <StatusBadge tone="ai">Agentes</StatusBadge>
                        ) : null}
                        {planState.access === 'locked' && planState.badgeLabel ? (
                          <Link
                            to={`/assinatura?plano=${encodeURIComponent(planState.requiredPlan || 'business')}&modulo=${encodeURIComponent(mod.id)}`}
                            className="inline-flex items-center gap-1 rounded-full border border-primary/30 bg-primary/10 px-2 py-0.5 text-[11px] font-medium text-primary transition-colors hover:bg-primary/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                          >
                            <Lock className="h-3 w-3" aria-hidden />
                            <span>no {planState.badgeLabel}</span>
                          </Link>
                        ) : planState.access === 'read_only' ? (
                          <StatusBadge tone="warning">Só leitura</StatusBadge>
                        ) : null}
                      </div>
                      <p className="truncate font-mono text-[11px] text-muted-foreground">
                        {mod.path}
                      </p>
                    </div>
                    <Switch
                      id={switchId}
                      checked={isOn}
                      disabled={mod.core || saving}
                      aria-label={`${displayLabel} no menu`}
                      onCheckedChange={(checked) => handleToggle(mod, checked)}
                    />
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </CardContent>
    </Card>
  );
}
