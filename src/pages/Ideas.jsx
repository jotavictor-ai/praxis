import { useDuplicateChoice } from '@/components/shared/DuplicateChoice';
import { buildSectionRead } from '@/lib/readState';
import { SectionRead } from '@/components/shared/SectionRead';
// @ts-nocheck
import React, { useMemo, useState, useEffect } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { Lightbulb, Plus, Trash2, Sparkles, Archive, ArrowRightCircle, Star, Search } from 'lucide-react';
import { praxisApi } from '@/api/praxisClient';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { StatusBadge } from '@/components/shared/StatusBadge';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import IdeaForm from '@/components/ideas/IdeaForm';
import { fortalezaDateKey } from '@/lib/dates';
import {
  cleanIdeaTitle,
  IDEA_STATUS_LABELS,
  IDEA_STATUSES,
  ideasForWeeklyReview,
} from '@/lib/ideas';
import { toast } from 'sonner';
import { stripQueryParam } from '@/lib/urlDeepLinks';
import { PageHero, StatTile, PraxisBand, PraxisSplit, PraxisListSkeleton, PraxisEmptyState } from '@/components/layout/PraxisPage';

const statusFilterOptions = [
  { value: 'ativas', label: 'Ativas' },
  ...IDEA_STATUSES.map((s) => ({ value: s, label: IDEA_STATUS_LABELS[s] })),
  { value: 'all', label: 'Todas' },
];

export default function Ideas() {
  const navigate = useNavigate();
  const [showIdeaForm, setShowIdeaForm] = useState(false);
  const [statusFilter, setStatusFilter] = useState('ativas');
  const [search, setSearch] = useState('');
  const [searchParams, setSearchParams] = useSearchParams();
  const queryClient = useQueryClient();
  const saveWithChoice = useDuplicateChoice();

  useEffect(() => {
    if (searchParams.get('from') === 'capture') {
      setShowIdeaForm(true);
      setSearchParams(stripQueryParam(searchParams, 'from'), { replace: true });
    }
    if (searchParams.get('new') === '1') {
      setShowIdeaForm(true);
      setSearchParams(stripQueryParam(searchParams, 'new'), { replace: true });
    }
  }, [searchParams, setSearchParams]);

  const ideasQuery = useQuery({
    queryKey: ['ideas'],
    queryFn: () => praxisApi.ideas.list(),
  });
  const { data: ideas = [] } = ideasQuery;
  const linkedId = searchParams.get('idea');
  const linkedIdea = useQuery({
    queryKey: ['task', linkedId], queryFn: () => praxisApi.tasks.get(linkedId),
    enabled: Boolean(linkedId), retry: false,
  });
  const read = buildSectionRead([linkedId ? linkedIdea : ideasQuery]);

  const filteredIdeas = useMemo(() => {
    if (linkedId) return linkedIdea.data?.category === 'ideias' ? [linkedIdea.data] : [];
    const byStatus = statusFilter === 'all' ? ideas : statusFilter === 'ativas'
      ? ideas.filter((i) => i.idea_status !== 'arquivada' && i.idea_status !== 'virou_tarefa')
      : ideas.filter((i) => (i.idea_status || 'capturada') === statusFilter);
    const term = search.trim().toLocaleLowerCase('pt-BR');
    return term ? byStatus.filter(i => `${cleanIdeaTitle(i.title)} ${i.description || ''}`.toLocaleLowerCase('pt-BR').includes(term)) : byStatus;
  }, [ideas, statusFilter, search, linkedId, linkedIdea.data]);

  const sortedIdeas = useMemo(() => {
    return [...filteredIdeas].sort((a, b) => {
      const aTime = new Date(a.updated_date || a.created_date || 0).getTime();
      const bTime = new Date(b.updated_date || b.created_date || 0).getTime();
      return bTime - aTime;
    });
  }, [filteredIdeas]);

  const weeklyReview = useMemo(() => ideasForWeeklyReview(ideas, 7), [ideas]);

  const invalidateIdeas = () => {
    queryClient.invalidateQueries({ queryKey: ['ideas'] });
    if (linkedId) queryClient.invalidateQueries({ queryKey: ['task', linkedId] });
    queryClient.invalidateQueries({ queryKey: ['allTasks'] });
    queryClient.invalidateQueries({ queryKey: ['tasks'] });
    queryClient.invalidateQueries({ queryKey: ['dashboardTasks'] });
  };

  const createIdea = useMutation({
    mutationFn: (data) => praxisApi.tasks.create(data),
    onSuccess: () => {
      invalidateIdeas();
      setShowIdeaForm(false);
    },
  });

  function changeIdeaForm(open) {
    if (!open && createIdea.isError) createIdea.reset();
    setShowIdeaForm(open);
  }

  const updateIdea = useMutation({
    mutationFn: ({ id, data }) => praxisApi.tasks.update(id, data),
    onSuccess: invalidateIdeas,
  });

  const deleteIdea = useMutation({
    mutationFn: (id) => praxisApi.tasks.delete(id),
    onSuccess: invalidateIdeas,
  });

  const promoteIdea = useMutation({
    mutationFn: id => saveWithChoice(body => praxisApi.ideas.promoteToTask(id, body), { date: fortalezaDateKey(), priority: 'medium' }),
    onSuccess: (res) => {
      invalidateIdeas();
      if (res.reused) { navigate('/tarefas?task=' + encodeURIComponent(res.id)); return; }
      toast.success('Virou tarefa', { description: res?.task?.title ? `"${cleanIdeaTitle(res.task.title)}" está no radar de hoje.` : 'Tarefa criada.' });
    },
    onError: (err) => {
      if (!err.dismissed) toast.error('Não deu', { description: err?.message || 'Tente de novo.' });
    },
  });

  const counts = useMemo(() => {
    const c = { capturada: 0, promissora: 0, virou_tarefa: 0, arquivada: 0 };
    ideas.forEach((i) => {
      const s = i.idea_status || 'capturada';
      if (c[s] !== undefined) c[s] += 1;
    });
    return c;
  }, [ideas]);

  return (
    <div className="praxis-page">
      <PageHero
        kicker="Banco de ideias"
        kickerIcon={Lightbulb}
        title="Ideias"
        description="Guarde agora, decida depois."
        action={(
          <Button shape="pill" onClick={() => setShowIdeaForm(true)} className="px-4 transition-transform motion-safe:hover:-translate-y-0.5 motion-reduce:transition-none">
            <Plus className="h-4 w-4" aria-hidden />
            <span>Nova ideia</span>
          </Button>
        )}
      >
        {ideasQuery.data && <div className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-[minmax(0,1.4fr)_repeat(2,minmax(0,0.6fr))]">
          <StatTile emphasis="hero" tone="gold" className="sm:col-span-1" label="Ideias ativas" value={counts.capturada + counts.promissora} period="Capturadas e promissoras" />
          <StatTile label="Capturadas" value={counts.capturada} tone="info" />
          <StatTile label="Promissoras" value={counts.promissora} tone="gold" />
          <p className="col-span-2 border-t border-border/70 pt-3 text-xs text-muted-foreground sm:col-span-3">
            <strong className="mr-1 font-display text-base text-foreground tabular-nums">{counts.virou_tarefa}</strong> viraram tarefa
            <span className="mx-3 text-border">/</span>
            <strong className="mr-1 font-display text-base text-foreground tabular-nums">{counts.arquivada}</strong> arquivadas
          </p>
        </div>}
        {ideasQuery.isPending && <div data-testid="ideias-hero-skeleton" role="status" aria-label="Carregando ideias ativas" className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-[minmax(0,1.4fr)_repeat(2,minmax(0,0.6fr))]">
          <Skeleton className="col-span-2 h-32 rounded-2xl sm:col-span-1" />
          <Skeleton className="h-32 rounded-xl" /><Skeleton className="h-32 rounded-xl" />
          <Skeleton className="col-span-2 h-4 w-48 max-w-full rounded-md sm:col-span-3" />
        </div>}
      </PageHero>

      <PraxisBand
        kicker="Fila"
        title={linkedId ? 'Ideia selecionada' : 'Suas ideias'}
        trailing={linkedId ? (
          <Button variant="outline" className="min-h-11 rounded-full" onClick={() => setSearchParams(stripQueryParam(searchParams, 'idea'))}>Ver todas as ideias</Button>
        ) : (
          <div className="grid w-full grid-cols-[minmax(0,1fr)_8.75rem] gap-2 sm:w-auto sm:grid-cols-[15rem_10rem]">
            <div className="relative min-w-0">
              <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden/>
              <Input type="search" aria-label="Buscar ideias" placeholder="Buscar ideias" value={search} onChange={event => setSearch(event.target.value)}
                className="h-11 rounded-xl border-border bg-card pl-10 text-base sm:text-sm" />
            </div>
            <Select value={statusFilter} onValueChange={setStatusFilter}>
              <SelectTrigger aria-label="Filtrar ideias por situação" className="min-h-11 w-full rounded-xl border-border bg-card">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {statusFilterOptions.map((o) => (
                  <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        )}
      >
        <SectionRead read={read} what="as ideias" loading={<PraxisListSkeleton rows={5} />}>
          {sortedIdeas.length === 0 ? (
            <div className="mx-auto w-full max-w-xl">
              <PraxisEmptyState
                icon={Lightbulb}
                title={search.trim() && !linkedId ? 'Nenhuma ideia para esta busca' : ideas.length ? 'Nenhuma ideia neste filtro' : 'Nenhuma ideia ainda'}
                description={search.trim() && !linkedId ? 'Tente outro termo para encontrar a ideia.' : ideas.length ? 'Consulte as ideias dos outros filtros.' : 'Anote uma ideia para retomar depois.'}
                actionLabel={search.trim() && !linkedId ? 'Limpar busca' : 'Ver todas as ideias'}
                onAction={() => search.trim() && !linkedId ? setSearch('') : setStatusFilter('all')}
                action={!ideas.length && !search.trim() && (
                  <>
                    <Button type="button" className="rounded-full praxis-touch-target" onClick={() => setShowIdeaForm(true)}>
                      <Plus className="mr-1.5 h-4 w-4" /> Nova ideia
                    </Button>
                    <Button asChild variant="outline" className="rounded-full">
                      <Link to="/revisao-semanal">Revisão semanal</Link>
                    </Button>
                  </>
                )}
              />
            </div>
          ) : (
            <PraxisSplit
              aside={(
                <>
                  <Card className="praxis-panel">
                    <CardContent className="space-y-3 p-5">
                      <p className="praxis-kicker-row text-primary">
                        <Sparkles className="h-3.5 w-3.5" aria-hidden />
                        <span>Revisão desta semana</span>
                      </p>
                      <p className="text-sm text-muted-foreground">
                        Ideias promissoras e capturas dos últimos sete dias.
                      </p>
                      {weeklyReview.length === 0 ? (
                        <PraxisEmptyState compact title="Nenhuma ideia para revisar nesta semana" actionLabel="Nova ideia" onAction={() => setShowIdeaForm(true)} />
                      ) : (
                        <ul className="space-y-2">
                          {weeklyReview.slice(0, 8).map((idea) => (
                            <li key={idea.id} className="text-sm leading-snug">
                              <span className="font-medium text-foreground">{cleanIdeaTitle(idea.title)}</span>
                              <span className="text-muted-foreground"> · {IDEA_STATUS_LABELS[idea.idea_status || 'capturada']}</span>
                            </li>
                          ))}
                        </ul>
                      )}
                      <Button asChild variant="outline" size="sm" className="min-h-11 w-full rounded-full">
                        <Link to="/revisao-semanal">Abrir revisão semanal</Link>
                      </Button>
                    </CardContent>
                  </Card>

                </>
              )}
            >
              <div className="space-y-3">
                {sortedIdeas.map((idea) => {
                  const status = idea.idea_status || 'capturada';
                  const canPromote = status !== 'virou_tarefa' && status !== 'arquivada';
                  const statusTone = status === 'promissora'
                    ? 'gold'
                    : status === 'virou_tarefa'
                      ? 'success'
                      : status === 'arquivada'
                        ? 'neutral'
                        : 'info';
                  return (
                    <Card key={idea.id} className="praxis-panel transition-colors hover:border-white/15">
                      <CardContent className="space-y-4 p-4 sm:p-5">
                        <div className="flex items-start justify-between gap-3">
                          <div className="min-w-0 flex-1 space-y-2.5">
                            <StatusBadge tone={statusTone} dot={status === 'promissora'}>
                              {IDEA_STATUS_LABELS[status] || status}
                            </StatusBadge>
                            <p className="praxis-card-title break-words text-lg leading-snug text-foreground">
                              {cleanIdeaTitle(idea.title)}
                            </p>
                            {idea.description && (
                              <p className="line-clamp-3 whitespace-pre-wrap text-sm leading-relaxed text-muted-foreground">
                                {idea.description}
                              </p>
                            )}
                          </div>
                          <button
                            type="button"
                            onClick={() => {
                              if (window.confirm('Excluir esta ideia?')) deleteIdea.mutate(idea.id);
                            }}
                            className="flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-destructive focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                            aria-label="Excluir"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        </div>

                        {canPromote && (
                          <div className="flex flex-wrap gap-2 pt-1">
                            {status !== 'promissora' && (
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                className="min-h-11 rounded-full"
                                onClick={() => updateIdea.mutate({ id: idea.id, data: { idea_status: 'promissora' } })}
                              >
                                <Star className="mr-1 h-3.5 w-3.5" /> Promissora
                              </Button>
                            )}
                            <Button
                              type="button"
                              size="sm"
                              className="min-h-11 rounded-full"
                              disabled={promoteIdea.isPending}
                              onClick={() => promoteIdea.mutate(idea.id)}
                            >
                              <ArrowRightCircle className="mr-1 h-3.5 w-3.5" /> Transformar em tarefa
                            </Button>
                            <Button
                              type="button"
                              size="sm"
                              variant="ghost"
                              className="min-h-11 rounded-full text-muted-foreground"
                              onClick={() => updateIdea.mutate({ id: idea.id, data: { idea_status: 'arquivada' } })}
                            >
                              <Archive className="mr-1 h-3.5 w-3.5" /> Arquivar
                            </Button>
                          </div>
                        )}
                        {status === 'virou_tarefa' && (
                          <p className="text-xs text-muted-foreground">A tarefa está em Hábitos e tarefas.</p>
                        )}
                      </CardContent>
                    </Card>
                  );
                })}
              </div>
            </PraxisSplit>
          )}
        </SectionRead>
      </PraxisBand>

      <Dialog open={showIdeaForm} onOpenChange={changeIdeaForm}>
        <DialogContent>
          <DialogHeader><DialogTitle>Nova ideia</DialogTitle></DialogHeader>
          <IdeaForm
            isSaving={createIdea.isPending}
            saveFailed={createIdea.isError}
            onSubmit={(data) => createIdea.mutate(data)}
            onCancel={() => changeIdeaForm(false)}
          />
        </DialogContent>
      </Dialog>
    </div>
  );
}
