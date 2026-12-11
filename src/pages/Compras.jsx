import { buildSectionRead } from '@/lib/readState';
import { SectionRead } from '@/components/shared/SectionRead';
import React, { useMemo, useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { praxisApi } from '@/api/praxisClient';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { Card, CardContent } from '@/components/ui/card';
import { StatusBadge } from '@/components/shared/StatusBadge';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Plus, ShoppingBag, ExternalLink, Check, Pause, Trash2 } from 'lucide-react';
import { PageHero, StatGrid, StatTile, PraxisBand, PraxisEmptyState, PraxisColumnsSkeleton } from '@/components/layout/PraxisPage';
import PurchaseForm from '@/components/purchases/PurchaseForm';
import {
  PURCHASE_HORIZON_LABELS,
  PURCHASE_HORIZON_HINTS,
  PURCHASE_STATUS_LABELS,
} from '@/lib/purchases';
import { cn } from '@/lib/utils';

const HORIZON_ORDER = ['short', 'medium', 'long'];

const filterOptions = [
  { value: 'ativas', label: 'Na lista' },
  { value: 'bought', label: 'Comprei' },
  { value: 'paused', label: 'Pausados' },
  { value: 'all', label: 'Tudo' },
];

export default function Compras() {
  const queryClient = useQueryClient();
  const [showForm, setShowForm] = useState(false);
  const [formHorizon, setFormHorizon] = useState('medium');
  const openForm = (horizon) => {
    if (createItem.isError) createItem.reset();
    setFormHorizon(horizon === 'all' ? 'medium' : horizon);
    setShowForm(true);
  };
  const [statusFilter, setStatusFilter] = useState('ativas');
  const [horizonView, setHorizonView] = useState('all');

  const itemsQuery = useQuery({
    queryKey: ['purchases', statusFilter],
    queryFn: () => {
      if (statusFilter === 'ativas') return praxisApi.purchases.list({ status: 'want' });
      if (statusFilter === 'all') return praxisApi.purchases.list({ status: 'all' });
      return praxisApi.purchases.list({ status: statusFilter });
    },
  });
  const { data: items = [] } = itemsQuery;
  const read = buildSectionRead([itemsQuery]);

  const filteredView = ['bought', 'paused'].includes(statusFilter) || horizonView !== 'all';
  const clearFilters = () => {
    setStatusFilter('all');
    setHorizonView('all');
  };

  const createItem = useMutation({
    mutationFn: (data) => praxisApi.purchases.create(data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['purchases'] });
      setShowForm(false);
    },
  });

  const updateItem = useMutation({
    mutationFn: ({ id, data }) => praxisApi.purchases.update(id, data),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['purchases'] }),
  });

  const deleteItem = useMutation({
    mutationFn: (id) => praxisApi.purchases.delete(id),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['purchases'] }),
  });

  const counts = useMemo(() => {
    const c = { short: 0, medium: 0, long: 0 };
    for (const it of items) {
      if (c[it.horizon] !== undefined) c[it.horizon] += 1;
    }
    return c;
  }, [items]);
  const heroLabel = statusFilter === 'ativas' ? 'Itens para decidir' : 'Itens neste filtro';
  const heroPeriod = filterOptions.find((option) => option.value === statusFilter)?.label || 'Sua lista';

  const visible = useMemo(() => {
    let list = items;
    if (horizonView !== 'all') list = list.filter((i) => i.horizon === horizonView);
    return list;
  }, [items, horizonView]);

  const grouped = useMemo(() => {
    const map = { short: [], medium: [], long: [] };
    for (const it of visible) {
      if (map[it.horizon]) map[it.horizon].push(it);
    }
    return map;
  }, [visible]);

  return (
    <div className="praxis-page">
      <PageHero
        kicker="Planejamento"
        kickerIcon={ShoppingBag}
        title="Compras"
        description="Organize as compras pelo prazo que faz sentido para você."
        action={(
          <Button shape="pill" onClick={() => openForm(horizonView)} className="px-4 transition-transform motion-safe:hover:-translate-y-0.5 motion-reduce:transition-none">
            <Plus className="h-4 w-4" aria-hidden />
            <span>Novo item</span>
          </Button>
        )}
      >
        {itemsQuery.data && (
          <StatGrid className="sm:grid-cols-3">
            <StatTile emphasis="hero" tone="gold" label={heroLabel} value={String(visible.length)} period={heroPeriod} className="sm:col-span-3" />
            <StatTile label="Curto prazo" value={String(counts.short)} tone="info" valueClassName="tabular-nums" />
            <StatTile label="Médio prazo" value={String(counts.medium)} valueClassName="tabular-nums" />
            <StatTile label="Longo prazo" value={String(counts.long)} tone="gold" valueClassName="tabular-nums" className="col-span-2 sm:col-span-1" />
          </StatGrid>
        )}
        {itemsQuery.isPending && (
          <div data-testid="compras-hero-skeleton" role="status" aria-label="Carregando itens de compras" className="mt-4 space-y-3 rounded-2xl border border-border bg-background/40 p-4">
            <Skeleton className="h-4 w-28" /><Skeleton className="h-11 w-16" /><Skeleton className="h-3 w-40" />
          </div>
        )}
      </PageHero>

      <PraxisBand
        kicker="Filtro"
        title="Sua lista"
        trailing={(
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <Select value={statusFilter} onValueChange={setStatusFilter}>
              <SelectTrigger aria-label="Filtrar por situação" className="min-h-11 w-full rounded-full border-white/10 bg-white/[0.03] sm:w-44">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {filterOptions.map((o) => (
                  <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Select value={horizonView} onValueChange={setHorizonView}>
              <SelectTrigger aria-label="Filtrar por prazo" className="min-h-11 w-full rounded-full border-white/10 bg-white/[0.03] sm:w-44">
                <SelectValue placeholder="Prazo" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Todos os prazos</SelectItem>
                {HORIZON_ORDER.map((h) => (
                  <SelectItem key={h} value={h}>{PURCHASE_HORIZON_LABELS[h]}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        )}
      >
        <SectionRead read={read} what="as compras" loading={<PraxisColumnsSkeleton columns={3} rowsPerColumn={2} />}>
          {visible.length === 0 ? (
            <PraxisEmptyState
              icon={ShoppingBag}
              title={filteredView ? 'Nenhuma compra neste filtro' : 'Sua lista de compras está vazia'}
              description={filteredView ? 'Veja os itens dos outros prazos e situações.' : 'Anote o que quer comprar e escolha um prazo.'}
              actionLabel={filteredView ? 'Ver todas as compras' : 'Novo item'}
              onAction={filteredView ? clearFilters : () => openForm(horizonView)}
            />
          ) : (
            <div className="grid grid-cols-1 items-stretch gap-6 lg:grid-cols-3">
              {HORIZON_ORDER.map((h) => {
                const col = grouped[h];
                if (horizonView !== 'all' && horizonView !== h) return null;
                if (!col.length && horizonView === 'all') {
                  return (
                    <div key={h} className="min-w-0 flex flex-col space-y-3">
                      <div className="min-h-[2.5rem]">
                        <p className="praxis-kicker-row">{PURCHASE_HORIZON_LABELS[h]}</p>
                        <p className="mt-0.5 text-xs text-muted-foreground">{PURCHASE_HORIZON_HINTS[h]}</p>
                      </div>
                      <PraxisEmptyState
                        compact
                        title="Nenhuma compra neste prazo"
                        actionLabel="Adicionar item"
                        onAction={() => openForm(h)}
                      />
                    </div>
                  );
                }
                if (!col.length) return null;
                return (
                  <div key={h} className="min-w-0 flex flex-col space-y-3">
                    <div className="min-h-[2.5rem]">
                      <p className="praxis-kicker-row">{PURCHASE_HORIZON_LABELS[h]}</p>
                      <p className="mt-0.5 text-xs text-muted-foreground">{PURCHASE_HORIZON_HINTS[h]}</p>
                    </div>
                    <ul className="flex-1 space-y-2">
                      {col.map((item) => (
                        <li key={item.id}>
                          <Card className={cn('praxis-panel flex min-h-[9.5rem] flex-col', item.status === 'bought' && 'opacity-70')}>
                            <CardContent className="flex flex-1 flex-col justify-between gap-3 p-5 sm:p-5">
                              <div className="space-y-1.5">
                                <div className="flex items-center justify-between gap-2">
                                  <p className="praxis-card-title leading-snug">{item.title}</p>
                                  <StatusBadge
                                    tone={item.status === 'bought' ? 'success' : item.status === 'paused' ? 'warning' : 'gold'}
                                    className="shrink-0 text-[10px]"
                                  >
                                    {PURCHASE_STATUS_LABELS[item.status] || item.status}
                                  </StatusBadge>
                                </div>
                                {item.price_estimate ? (
                                  <p className="text-xs tabular-nums text-muted-foreground">{item.price_estimate}</p>
                                ) : null}
                                {item.notes ? (
                                  <p className="line-clamp-2 text-xs text-muted-foreground">{item.notes}</p>
                                ) : null}
                              </div>
                              <div className="flex flex-wrap items-center gap-1.5 pt-1">
                                {item.url ? (
                                  <Button asChild size="sm" variant="ghost" className="min-h-11 min-w-11 p-0">
                                    <a aria-label={`Abrir link de ${item.title}`} href={item.url} target="_blank" rel="noreferrer">
                                      <ExternalLink className="h-3.5 w-3.5" />
                                    </a>
                                  </Button>
                                ) : null}
                                {item.status === 'want' ? (
                                  <>
                                    <Button
                                      size="sm"
                                      variant="secondary"
                                      className="min-h-11 rounded-full px-3 text-xs"
                                      onClick={() => updateItem.mutate({ id: item.id, data: { status: 'bought' } })}
                                    >
                                      <Check className="h-3.5 w-3.5" aria-hidden />
                                      <span>Comprei</span>
                                    </Button>
                                    <Button
                                      size="sm"
                                      variant="outline"
                                      className="min-h-11 rounded-full px-3 text-xs"
                                      onClick={() => updateItem.mutate({ id: item.id, data: { status: 'paused' } })}
                                    >
                                      <Pause className="h-3.5 w-3.5" aria-hidden />
                                      <span>Pausar</span>
                                    </Button>
                                  </>
                                ) : null}
                                {item.status === 'paused' ? (
                                  <Button
                                    size="sm"
                                    variant="outline"
                                    className="min-h-11 rounded-full px-3 text-xs"
                                    onClick={() => updateItem.mutate({ id: item.id, data: { status: 'want' } })}
                                  >
                                    Voltar à lista
                                  </Button>
                                ) : null}
                                <Button
                                  size="sm"
                                  variant="ghost"
                                  className="min-h-11 min-w-11 p-0 text-destructive/80 hover:text-destructive"
                                  aria-label={`Excluir ${item.title}`}
                                  onClick={() => deleteItem.mutate(item.id)}
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </Button>
                              </div>
                            </CardContent>
                          </Card>
                        </li>
                      ))}
                    </ul>
                  </div>
                );
              })}
            </div>
          )}
        </SectionRead>
      </PraxisBand>

      <Dialog open={showForm} onOpenChange={setShowForm}>
        <DialogContent className="w-[calc(100vw-2rem)] sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Novo item</DialogTitle>
          </DialogHeader>
          <PurchaseForm
            initial={{ horizon: formHorizon }}
            isSaving={createItem.isPending}
            saveFailed={createItem.isError}
            onSubmit={(data) => createItem.mutate(data)}
            onCancel={() => setShowForm(false)}
          />
        </DialogContent>
      </Dialog>
    </div>
  );
}
