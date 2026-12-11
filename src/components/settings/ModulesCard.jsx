import React, { useEffect, useMemo, useState } from 'react';
import { LayoutGrid, RotateCcw } from 'lucide-react';
import { toast } from 'sonner';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { StatusBadge } from '@/components/shared/StatusBadge';
import {
  DEFAULT_ENABLED_MODULES,
  MODULE_CATALOG,
  readEnabledModules,
  subscribeEnabledModules,
  writeEnabledModules,
} from '@/lib/modules';

const GROUP_ORDER = [
  'Organização pessoal',
  'Vida pessoal',
  'Trabalho e negócios',
  'Sistema',
];

export default function ModulesCard() {
  const [enabled, setEnabled] = useState(() => readEnabledModules());

  useEffect(() => {
    setEnabled(readEnabledModules());
    return subscribeEnabledModules((next) => setEnabled(next));
  }, []);

  const grouped = useMemo(() => {
    const map = new Map(GROUP_ORDER.map((g) => [g, []]));
    for (const mod of MODULE_CATALOG) {
      if (!map.has(mod.group)) map.set(mod.group, []);
      map.get(mod.group).push(mod);
    }
    return [...map.entries()].filter(([, items]) => items.length > 0);
  }, []);

  const activeCount = useMemo(
    () => MODULE_CATALOG.filter((m) => Boolean(enabled[m.id])).length,
    [enabled],
  );

  const hasCustomChanges = useMemo(
    () => MODULE_CATALOG.some((m) => !m.core && Boolean(enabled[m.id]) !== Boolean(DEFAULT_ENABLED_MODULES[m.id])),
    [enabled],
  );

  function handleToggle(mod, nextVal) {
    if (mod.core) return;
    const updated = writeEnabledModules({ ...enabled, [mod.id]: nextVal });
    setEnabled(updated);
    toast.success(`${mod.label} ${nextVal ? 'exibido no menu' : 'ocultado do menu'}`);
  }

  function handleReset() {
    const updated = writeEnabledModules({ ...DEFAULT_ENABLED_MODULES });
    setEnabled(updated);
    toast.success('Menu restaurado para o padrão');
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
            <StatusBadge tone="gold">{activeCount} de {MODULE_CATALOG.length} no menu</StatusBadge>
            {hasCustomChanges ? (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                shape="pill"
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
          Ligue ou desligue abas na barra lateral conforme sua rotina. Ocultar um módulo não apaga dados nem bloqueia links diretos ou agentes.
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
                return (
                  <li key={mod.id} className="flex min-h-12 items-center justify-between gap-3 px-3.5 py-2.5">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <Label htmlFor={switchId} className={mod.core ? 'text-sm font-medium text-foreground' : 'cursor-pointer text-sm font-medium text-foreground'}>
                          {mod.label}
                        </Label>
                        {mod.core ? (
                          <StatusBadge tone="neutral">Essencial</StatusBadge>
                        ) : mod.externalApp ? (
                          <StatusBadge tone="info">App externo</StatusBadge>
                        ) : mod.id === 'frentes' ? (
                          <StatusBadge tone="ai">Agentes</StatusBadge>
                        ) : null}
                      </div>
                      <p className="truncate font-mono text-[11px] text-muted-foreground">
                        {mod.path}
                      </p>
                    </div>
                    <Switch
                      id={switchId}
                      checked={isOn}
                      disabled={mod.core}
                      aria-label={`${mod.label} no menu`}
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
