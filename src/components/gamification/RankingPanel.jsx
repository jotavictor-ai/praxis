import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Calendar, LogOut, Pencil, ShieldCheck, Trophy, Users } from 'lucide-react';
import { toast } from 'sonner';
import { praxisApi } from '@/api/praxisClient';
import { buildSectionRead } from '@/lib/readState';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { PraxisEmptyState, SectionHeading } from '@/components/layout/PraxisPage';
import { SectionRead } from '@/components/shared/SectionRead';
import { StatusBadge } from '@/components/shared/StatusBadge';
import { AvatarWithFrame } from '@/components/gamification/ProfileVisuals';
import { cn } from '@/lib/utils';

export default function RankingPanel() {
  const queryClient = useQueryClient();
  const [nickname, setNickname] = useState('');
  const [editing, setEditing] = useState(false);
  const [formError, setFormError] = useState('');

  const rankingQuery = useQuery({
    queryKey: ['gamification-ranking'],
    queryFn: () => praxisApi.gamification.ranking(),
  });

  const joinMutation = useMutation({
    mutationFn: (chosen) => praxisApi.gamification.joinRanking(chosen),
    onSuccess: (board) => {
      queryClient.setQueryData(['gamification-ranking'], board);
      setFormError('');
      setEditing(false);
      setNickname('');
      toast.success(editing ? 'Apelido atualizado no ranking' : 'Você entrou no ranking da temporada');
    },
    onError: (err) => {
      const msg = err?.body?.error || err?.message || 'Não foi possível salvar seu apelido agora.';
      setFormError(msg);
    },
  });

  const leaveMutation = useMutation({
    mutationFn: () => praxisApi.gamification.leaveRanking(),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['gamification-ranking'] });
      setFormError('');
      setEditing(false);
      setNickname('');
      toast.success('Você saiu do ranking da temporada');
    },
    onError: (err) => {
      toast.error(err?.body?.error || err?.message || 'Não foi possível sair do ranking agora.');
    },
  });

  const board = rankingQuery.data;
  const read = buildSectionRead([rankingQuery]);
  const me = board?.me;
  const top = board?.top || [];
  const total = Number(board?.total_participants) || 0;
  const seasonLabel = board?.season?.label || 'Temporada atual';

  const handleSubmit = (event) => {
    event.preventDefault();
    const clean = nickname.trim();
    if (clean.includes('@')) {
      setFormError('Não use e-mail como apelido no ranking.');
      return;
    }
    if (clean.length < 3 || clean.length > 20) {
      setFormError('Escolha um apelido entre 3 e 20 caracteres.');
      return;
    }
    setFormError('');
    joinMutation.mutate(clean);
  };

  return (
    <SectionRead
      read={read}
      what="o ranking da temporada"
      loading={(
        <div className="space-y-4">
          <Skeleton className="h-36 w-full rounded-2xl" aria-label="Carregando ranking" />
          <Skeleton className="h-56 w-full rounded-2xl" />
        </div>
      )}
    >
      <div className="space-y-6" data-testid="ranking-panel">
        <div className="flex flex-col gap-3 rounded-2xl border border-border/70 bg-card/80 p-4 sm:flex-row sm:items-center sm:justify-between sm:p-5">
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <StatusBadge tone="gold" icon={Calendar} data-testid="ranking-season-badge">
                {seasonLabel}
              </StatusBadge>
              <span className="inline-flex items-center gap-1 text-xs tabular-nums text-muted-foreground">
                <Users className="h-3.5 w-3.5" aria-hidden="true" />
                {total} {total === 1 ? 'participante' : 'participantes'}
              </span>
            </div>
            <p className="text-sm text-muted-foreground">
              O ranking recomeça todo mês e é opcional. Outras contas veem apenas seu apelido, nível, moldura e XP da temporada.
            </p>
          </div>
          <div className="inline-flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground">
            <ShieldCheck className="h-4 w-4 text-primary" aria-hidden="true" />
            <span>Entrada e saída livres</span>
          </div>
        </div>

        {me?.opted_in && !editing ? (
          <Card className="praxis-panel border-primary/40" data-testid="ranking-my-status">
            <CardContent className="flex flex-col gap-4 p-4 sm:flex-row sm:items-center sm:justify-between sm:p-5">
              <div className="flex min-w-0 items-center gap-3.5">
                <span
                  data-testid="ranking-my-position"
                  className="inline-flex h-11 min-w-11 shrink-0 items-center justify-center rounded-full border border-primary/45 bg-primary/15 px-3 text-base font-bold tabular-nums text-primary"
                >
                  #{me.position}
                </span>
                <AvatarWithFrame name={me.nickname} avatarUrl={null} frameId={me.frame_id} size="sm" />
                <div className="min-w-0">
                  <p className="truncate text-base font-semibold text-foreground" data-testid="ranking-my-nickname">
                    {me.nickname}
                  </p>
                  <p className="text-xs tabular-nums text-muted-foreground">
                    Nível {me.level} · {Number(me.season_xp || 0).toLocaleString('pt-BR')} XP nesta temporada
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <Button
                  type="button"
                  variant="outline"
                  shape="pill"
                  className="min-h-11 gap-1.5"
                  onClick={() => {
                    setNickname(me.nickname || '');
                    setFormError('');
                    setEditing(true);
                  }}
                >
                  <Pencil className="h-4 w-4" aria-hidden="true" />
                  <span>Trocar apelido</span>
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  shape="pill"
                  data-testid="ranking-leave-btn"
                  disabled={leaveMutation.isPending}
                  onClick={() => leaveMutation.mutate()}
                  className="min-h-11 gap-1.5 border-destructive/40 text-destructive hover:bg-destructive/10 hover:text-destructive"
                >
                  <LogOut className="h-4 w-4" aria-hidden="true" />
                  <span>{leaveMutation.isPending ? 'Saindo...' : 'Sair do ranking'}</span>
                </Button>
              </div>
            </CardContent>
          </Card>
        ) : (
          <Card className="praxis-panel" data-testid="ranking-optin-card">
            <CardContent className="space-y-4 p-4 sm:p-5">
              <div className="space-y-1">
                <h2 className="text-base font-semibold text-foreground">
                  {editing ? 'Trocar seu apelido público' : 'Entrar no ranking da temporada'}
                </h2>
                <p className="text-xs text-muted-foreground">
                  {editing
                    ? 'Escolha um novo apelido único de 3 a 20 caracteres, sem e-mail.'
                    : `Seu progresso atual no mês é ${Number(me?.season_xp || 0).toLocaleString('pt-BR')} XP. Escolha um apelido único para participar.`}
                </p>
              </div>

              <form onSubmit={handleSubmit} className="flex flex-col gap-3 sm:flex-row sm:items-start">
                <div className="min-w-0 flex-1 space-y-1.5">
                  <label htmlFor="ranking-nickname-input" className="sr-only">
                    Apelido público no ranking
                  </label>
                  <Input
                    id="ranking-nickname-input"
                    data-testid="ranking-nickname-input"
                    type="text"
                    value={nickname}
                    onChange={(e) => {
                      setNickname(e.target.value);
                      if (formError) setFormError('');
                    }}
                    placeholder="Seu apelido (3 a 20 caracteres)"
                    maxLength={20}
                    autoComplete="off"
                    className="min-h-11"
                  />
                  {formError ? (
                    <p role="alert" data-testid="ranking-error" className="text-xs text-destructive">
                      {formError}
                    </p>
                  ) : null}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    type="submit"
                    shape="pill"
                    data-testid="ranking-join-btn"
                    disabled={joinMutation.isPending}
                    className="min-h-11 px-5"
                  >
                    {joinMutation.isPending
                      ? 'Salvando...'
                      : editing
                        ? 'Salvar apelido'
                        : 'Entrar no ranking'}
                  </Button>
                  {editing ? (
                    <Button
                      type="button"
                      variant="outline"
                      shape="pill"
                      className="min-h-11"
                      onClick={() => {
                        setEditing(false);
                        setFormError('');
                      }}
                    >
                      Cancelar
                    </Button>
                  ) : null}
                </div>
              </form>
            </CardContent>
          </Card>
        )}

        <section className="space-y-4" aria-label="Placar da temporada" data-testid="ranking-board">
          <div className="space-y-1">
            <SectionHeading
              title="Top 20 da temporada"
              icon={Trophy}
              count={top.length}
            />
            <p className="text-xs text-muted-foreground">
              Ordenado pelo XP líquido conquistado neste mês.
            </p>
          </div>

          {top.length === 0 ? (
            <PraxisEmptyState
              icon={Trophy}
              title="Ninguém entrou nesta temporada ainda"
              description="Escolha seu apelido acima para abrir o placar deste mês."
            />
          ) : (
            <div className="space-y-2">
              {top.map((entry) => {
                const isTopThree = entry.position <= 3;
                return (
                  <div
                    key={`${entry.position}-${entry.nickname}`}
                    data-testid={`ranking-row-${entry.position}`}
                    className={cn(
                      'flex min-w-0 items-center justify-between gap-3 rounded-xl border px-3.5 py-2.5 sm:px-4',
                      entry.is_me
                        ? 'border-primary/60 bg-primary/10'
                        : 'border-border/70 bg-card/70',
                    )}
                  >
                    <div className="flex min-w-0 items-center gap-3">
                      <span
                        className={cn(
                          'inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-xs font-bold tabular-nums',
                          isTopThree
                            ? 'border border-primary/45 bg-primary/15 text-primary'
                            : 'bg-muted/60 text-muted-foreground',
                        )}
                      >
                        {entry.position}º
                      </span>
                      <AvatarWithFrame
                        name={entry.nickname}
                        avatarUrl={null}
                        frameId={entry.frame_id}
                        size="sm"
                      />
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="truncate text-sm font-semibold text-foreground">
                            {entry.nickname}
                          </span>
                          {entry.is_me ? (
                            <StatusBadge tone="gold" className="text-[10px]">
                              Você
                            </StatusBadge>
                          ) : null}
                        </div>
                        <p className="text-xs tabular-nums text-muted-foreground">
                          Nível {entry.level}
                        </p>
                      </div>
                    </div>

                    <div className="shrink-0 text-right">
                      <span className="text-sm font-semibold tabular-nums text-foreground">
                        {Number(entry.season_xp || 0).toLocaleString('pt-BR')} XP
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      </div>
    </SectionRead>
  );
}
