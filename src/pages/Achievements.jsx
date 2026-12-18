import { SectionRead } from '@/components/shared/SectionRead';
import { StatusBadge } from '@/components/shared/StatusBadge';
import { buildSectionRead } from '@/lib/readState';
import React from 'react';
import { Link } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { Progress } from '@/components/ui/progress';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { praxisApi } from '@/api/praxisClient';
import { Card, CardContent } from '@/components/ui/card';
import { Trophy, Calendar, ExternalLink, Lock, Star } from 'lucide-react';
import { PageHero, PraxisEmptyState, SectionHeading, StatTile } from '@/components/layout/PraxisPage';
import { Skeleton } from '@/components/ui/skeleton';
import { cn } from '@/lib/utils';
import { format } from 'date-fns';
import { toast } from 'sonner';

const MAX_FEATURED = 3;

function AchievementCard({ achievement, isFeatured, canFeatureMore, isSaving, onToggleFeature }) {
  const { id, emoji, name, description, xp_reward } = achievement;
  const unlocked = Boolean(achievement.unlocked ?? achievement.unlocked_date);
  const unlockedAt = achievement.unlocked_at ?? achievement.unlocked_date;

  return (
    <Card
      data-testid={`achievement-card-${id}`}
      className={cn(
        'h-full min-w-0',
        unlocked
          ? isFeatured
            ? 'praxis-panel border-primary/60'
            : 'praxis-panel border-primary/30 hover:border-primary/45'
          : 'border-border/50 bg-card/50 opacity-75',
      )}
    >
      <CardContent className="flex h-full flex-col items-center gap-2.5 p-4 text-center">
        <span className={cn('text-4xl', !unlocked && 'grayscale')}>
          {unlocked ? (emoji || '🏆') : '🔒'}
        </span>

        <h3 className={cn('text-sm font-semibold', unlocked ? 'text-foreground' : 'text-muted-foreground')}>
          {name}
        </h3>

        {description ? (
          <p className="line-clamp-2 text-xs leading-relaxed text-muted-foreground">
            {description}
          </p>
        ) : null}

        <StatusBadge tone={unlocked ? 'gold' : 'neutral'} className="text-[10px] tabular-nums">
          +{xp_reward} XP
        </StatusBadge>

        {unlocked && unlockedAt ? (
          <div className="flex items-center gap-1 text-[10px] tabular-nums text-muted-foreground">
            <Calendar className="h-3 w-3" aria-hidden />
            {format(new Date(`${String(unlockedAt).slice(0, 10)}T12:00:00`), 'dd/MM/yyyy')}
          </div>
        ) : (
          <span className="inline-flex items-center gap-1 text-[10px] text-muted-foreground/75">
            <Lock className="h-3 w-3" aria-hidden />
            Bloqueado
          </span>
        )}

        {unlocked ? (
          <div className="mt-auto w-full pt-2">
            <Button
              type="button"
              size="sm"
              shape="pill"
              variant={isFeatured ? 'default' : 'outline'}
              disabled={isSaving || (!isFeatured && !canFeatureMore)}
              aria-pressed={isFeatured}
              onClick={() => onToggleFeature(id)}
              className="min-h-11 w-full gap-1.5 text-xs"
            >
              <Star className={cn('h-3.5 w-3.5 shrink-0', isFeatured && 'fill-current')} aria-hidden />
              <span>{isFeatured ? 'No perfil' : 'Destacar'}</span>
            </Button>
          </div>
        ) : null}
      </CardContent>
    </Card>
  );
}

export default function Achievements() {
  const queryClient = useQueryClient();
  const achievementsQuery = useQuery({
    queryKey: ['gamification'],
    queryFn: () => praxisApi.gamification.get(),
  });
  const { data } = achievementsQuery;
  const read = buildSectionRead([achievementsQuery]);

  const featureMutation = useMutation({
    mutationFn: (ids) => praxisApi.gamification.setFeaturedAchievements(ids),
    onSuccess: (updated) => {
      queryClient.setQueryData(['gamification'], (prev) => {
        if (!prev) return prev;
        const set = new Set(updated.featured_achievement_ids || []);
        return {
          ...prev,
          featured_achievement_ids: updated.featured_achievement_ids || [],
          featured_achievements: updated.featured_achievements || [],
          achievements: (prev.achievements || []).map((item) => ({
            ...item,
            featured: set.has(item.id),
          })),
        };
      });
      toast.success('Destaques do perfil atualizados');
    },
    onError: (err) => {
      toast.error(err?.data?.error || err?.message || 'Não foi possível salvar os destaques agora.');
    },
  });

  const achievements = data?.achievements || [];
  const featuredIds = data?.featured_achievement_ids || [];
  const featuredSet = new Set(featuredIds);

  const isUnlocked = (a) => Boolean(a.unlocked ?? a.unlocked_date);

  const sorted = [...achievements].sort((a, b) => {
    const aUnlocked = isUnlocked(a);
    const bUnlocked = isUnlocked(b);
    if (aUnlocked && !bUnlocked) return -1;
    if (!aUnlocked && bUnlocked) return 1;
    return 0;
  });

  const unlockedCount = achievements.filter(isUnlocked).length;

  const handleToggleFeature = (id) => {
    if (featuredSet.has(id)) {
      featureMutation.mutate(featuredIds.filter((item) => item !== id));
      return;
    }
    if (featuredIds.length >= MAX_FEATURED) {
      toast.error(`Você pode destacar até ${MAX_FEATURED} conquistas no perfil.`);
      return;
    }
    featureMutation.mutate([...featuredIds, id]);
  };

  const xpTotal = Number(data?.xp_total) || 0;
  const nextLevelXp = data?.next_level_xp ?? null;
  const progressPct = Math.max(0, Math.min(100, Number(data?.progress_pct) || 0));
  const xpToday = Number(data?.xp_today) || 0;
  const xpDailyCap = Number(data?.xp_daily_cap) || 300;
  const remainingXp = nextLevelXp !== null ? Math.max(0, nextLevelXp - xpTotal) : 0;

  return (
    <div className="praxis-page space-y-6">
      <PageHero
        kicker="Progresso"
        kickerIcon={Trophy}
        kickerClassName="text-primary"
        title="Conquistas"
        action={(
          <div className="flex flex-wrap items-center gap-2">
            <Button asChild variant="outline" shape="pill"><Link to="/perfil">Abrir perfil</Link></Button>
            <Button asChild variant="outline" shape="pill"><Link to="/perfil?aba=ranking">Ranking</Link></Button>
            {data?.community_url ? (
              <Button asChild variant="outline" shape="pill" className="gap-1.5" data-testid="community-link">
                <a href={data.community_url} target="_blank" rel="noopener noreferrer">
                  <ExternalLink className="h-4 w-4" aria-hidden="true" />
                  <span>Entrar na comunidade</span>
                </a>
              </Button>
            ) : null}
            <Button asChild variant="outline" shape="pill"><Link to="/habitos-tarefas">Ver minha rotina</Link></Button>
          </div>
        )}
        description={unlockedCount ? `${unlockedCount} de ${achievements.length} conquistas desbloqueadas.` : 'Suas tarefas, hábitos e blocos de foco somam XP e liberam medalhas.'}
      />

      {data ? (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <div className="min-w-0">
            <StatTile
              label={data.level_name || 'Nível atual'}
              value={`Nível ${data.level}`}
              period={`${xpTotal} XP no total${nextLevelXp && nextLevelXp > xpTotal ? ` · Faltam ${remainingXp} XP para o próximo nível` : ' · Nível máximo alcançado'}`}
              emphasis="hero"
              tone="gold"
            />
          </div>
          <Card className="praxis-panel min-w-0">
            <CardContent className="flex h-full flex-col justify-between gap-4 p-5">
              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-sm font-semibold text-foreground">
                    Progresso do nível {data.level}{data.max_level ? ` de ${data.max_level}` : ''}
                  </span>
                  <span className="text-xs font-medium tabular-nums text-primary" data-testid="level-progress-pct">
                    {progressPct}%
                  </span>
                </div>
                <Progress value={progressPct} aria-label="Progresso até o próximo nível" className="h-2" />
                <p className="text-xs tabular-nums text-muted-foreground">
                  {nextLevelXp !== null
                    ? `${xpTotal.toLocaleString('pt-BR')} de ${nextLevelXp.toLocaleString('pt-BR')} XP para o nível ${data.level + 1}`
                    : `${xpTotal.toLocaleString('pt-BR')} XP acumulados no nível máximo`}
                </p>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/60 pt-3 text-xs text-muted-foreground">
                <span className="tabular-nums">
                  Hoje: {xpToday} / {xpDailyCap} XP
                </span>
                <span className="tabular-nums" data-testid="featured-count">
                  {featuredIds.length}/{MAX_FEATURED} destacadas no perfil
                </span>
              </div>
            </CardContent>
          </Card>
        </div>
      ) : read.status === 'loading' ? (
        <Skeleton className="h-32 max-w-md rounded-2xl" aria-label="Carregando nível" />
      ) : null}

      <SectionRead
        read={read}
        what="as conquistas"
        loading={(
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5">
            {Array.from({ length: 8 }).map((_, i) => (
              <Skeleton key={i} className="h-48 w-full rounded-xl" />
            ))}
          </div>
        )}
      >
        {achievements.length === 0 ? (
          <div className="mx-auto w-full max-w-xl">
            <PraxisEmptyState
              icon={Trophy}
              title="Nenhuma conquista disponível ainda"
              description="Conclua tarefas e hábitos no dia a dia para liberar medalhas."
              action={<Button asChild variant="outline" shape="pill"><Link to="/">Ver o dia</Link></Button>}
            />
          </div>
        ) : (
          <div className="space-y-4">
            {unlockedCount === 0 ? (
              <PraxisEmptyState
                compact
                icon={Trophy}
                tone="gold"
                title="Nenhuma conquista desbloqueada ainda"
                description="Conclua sua primeira tarefa ou hábito hoje para ganhar XP e liberar medalhas."
                action={<Button asChild variant="outline" shape="pill"><Link to="/">Ir para o Hoje</Link></Button>}
              />
            ) : null}
            <div className="space-y-1">
              <SectionHeading
                title="Medalhas e destaques"
                count={unlockedCount}
              />
              <p className="text-xs text-muted-foreground">
                Escolha até 3 conquistas desbloqueadas para mostrar no seu perfil.
              </p>
            </div>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4">
              {sorted.map((achievement, index) => (
                <AchievementCard
                  key={achievement.id || achievement.slug || index}
                  achievement={achievement}
                  isFeatured={featuredSet.has(achievement.id)}
                  canFeatureMore={featuredIds.length < MAX_FEATURED}
                  isSaving={featureMutation.isPending}
                  onToggleFeature={handleToggleFeature}
                />
              ))}
            </div>
          </div>
        )}
      </SectionRead>
    </div>
  );
}
