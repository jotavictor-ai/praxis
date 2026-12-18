import { SectionRead } from '@/components/shared/SectionRead';
import { StatusBadge } from '@/components/shared/StatusBadge';
import { buildSectionRead } from '@/lib/readState';
import React from 'react';
import { Link } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { useQuery } from '@tanstack/react-query';
import { praxisApi } from '@/api/praxisClient';
import { Card, CardContent } from '@/components/ui/card';
import { Trophy, Calendar, Lock } from 'lucide-react';
import { PageHero, PraxisEmptyState, StatTile } from '@/components/layout/PraxisPage';
import { Skeleton } from '@/components/ui/skeleton';
import { cn } from '@/lib/utils';
import { format } from 'date-fns';

function AchievementCard({ achievement }) {
  const { emoji, name, description, xp_reward, unlocked, unlocked_at } = achievement;

  return (
    <Card
      className={cn(
        'h-full min-w-0',
        unlocked
          ? 'praxis-panel border-primary/30 hover:border-primary/45'
          : 'border-border/50 bg-card/50 opacity-75',
      )}
    >
      <CardContent className="flex flex-col items-center gap-2.5 p-4 text-center">
        <span className={cn('text-4xl', !unlocked && 'grayscale')}>
          {unlocked ? (emoji || '🏆') : '🔒'}
        </span>

        <h3 className={cn('text-sm font-semibold', unlocked ? 'text-foreground' : 'text-muted-foreground')}>
          {name}
        </h3>

        {description && (
          <p className="line-clamp-2 text-xs leading-relaxed text-muted-foreground">
            {description}
          </p>
        )}

        <StatusBadge tone={unlocked ? 'gold' : 'neutral'} className="text-[10px] tabular-nums">
          +{xp_reward} XP
        </StatusBadge>

        {unlocked && unlocked_at ? (
          <div className="flex items-center gap-1 text-[10px] tabular-nums text-muted-foreground">
            <Calendar className="h-3 w-3" aria-hidden />
            {format(new Date(unlocked_at), 'dd/MM/yyyy')}
          </div>
        ) : (
          <span className="inline-flex items-center gap-1 text-[10px] text-muted-foreground/75">
            <Lock className="h-3 w-3" aria-hidden />
            Bloqueado
          </span>
        )}
      </CardContent>
    </Card>
  );
}

export default function Achievements() {
  const achievementsQuery = useQuery({
    queryKey: ['gamification'],
    queryFn: () => praxisApi.gamification.get(),
  });
  const { data } = achievementsQuery;
  const read = buildSectionRead([achievementsQuery]);

  const achievements = data?.achievements || [];

  // Sort: unlocked first, then locked
  const sorted = [...achievements].sort((a, b) => {
    if (a.unlocked && !b.unlocked) return -1;
    if (!a.unlocked && b.unlocked) return 1;
    return 0;
  });

  const unlockedCount = achievements.filter((a) => a.unlocked).length;

  return (
    <div className="praxis-page">
      <PageHero
        kicker="Progresso"
        kickerIcon={Trophy}
        kickerClassName="text-primary"
        title="Conquistas"
        action={<Button asChild variant="outline" shape="pill"><Link to="/habitos-tarefas">Ver minha rotina</Link></Button>}
        description={unlockedCount ? `${unlockedCount} de ${achievements.length} conquistas desbloqueadas.` : 'Suas tarefas e hábitos somam XP e liberam medalhas.'}
      />

      {data ? (
        <div className="max-w-md">
          <StatTile
            label={data.level_name || 'Nível atual'}
            value={`Nível ${data.level}`}
            period={`${data.xp_total} XP no total${data.next_level_xp > data.xp_total ? ` · Faltam ${data.next_level_xp - data.xp_total} XP para o próximo nível` : ''}`}
            emphasis="hero"
            tone="gold"
          />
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
        {achievements.length === 0 && (
          <div className="mx-auto w-full max-w-xl">
            <PraxisEmptyState
              icon={Trophy}
              title="Nenhuma conquista disponível ainda"
              description="Conclua tarefas e hábitos no dia a dia para liberar medalhas."
              action={<Button asChild variant="outline" shape="pill"><Link to="/">Ver o dia</Link></Button>}
            />
          </div>
        )}

        {achievements.length > 0 && (
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5">
            {sorted.map((achievement, index) => (
              <AchievementCard
                key={achievement.id || achievement.slug || index}
                achievement={achievement}
              />
            ))}
          </div>
        )}
      </SectionRead>
    </div>
  );
}
