import { SectionRead } from '@/components/shared/SectionRead';
import { buildSectionRead } from '@/lib/readState';
import React from 'react';
import { Link } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { useQuery } from '@tanstack/react-query';
import { praxisApi } from '@/api/praxisClient';
import { Card, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Trophy, Calendar } from 'lucide-react';
import { PageHero, PraxisEmptyState } from '@/components/layout/PraxisPage';
import { Skeleton } from '@/components/ui/skeleton';
import { cn } from '@/lib/utils';
import { format } from 'date-fns';

const levelEmojis = {
  1: '🌱',
  2: '📖',
  3: '💪',
  4: '🎯',
  5: '🔥',
  6: '🧠',
  7: '👑',
};

function AchievementCard({ achievement }) {
  const { emoji, name, description, xp_reward, unlocked, unlocked_at } = achievement;

  return (
    <Card
      className={cn(
        'h-full',
        unlocked
          ? 'bg-card border-gold/30 hover:border-gold/50 hover:shadow-lg hover:shadow-gold/10'
          : 'bg-card/50 border-border/50 grayscale'
      )}
    >
      <CardContent className="p-4 flex flex-col items-center text-center gap-2.5">
        {/* Emoji */}
        <span className={cn('text-4xl', !unlocked && 'filter grayscale')}>
          {unlocked ? (emoji || '🏆') : '🔒'}
        </span>

        {/* Name */}
        <h3 className={cn(
          'text-sm font-semibold',
          unlocked ? 'text-foreground' : 'text-muted-foreground'
        )}>
          {name}
        </h3>

        {/* Description */}
        {description && (
          <p className="text-xs text-muted-foreground leading-relaxed line-clamp-2">
            {description}
          </p>
        )}

        {/* XP Reward */}
        <Badge
          variant="outline"
          className={cn(
            'text-[10px]',
            unlocked
              ? 'bg-gold/10 text-gold border-gold/20'
              : 'bg-secondary/40 text-muted-foreground border-border/50'
          )}
        >
          +{xp_reward} XP
        </Badge>

        {/* Unlock date or locked status */}
        {unlocked && unlocked_at ? (
          <div className="flex items-center gap-1 text-[10px] text-muted-foreground">
            <Calendar className="w-3 h-3" />
            {format(new Date(unlocked_at), 'dd/MM/yyyy')}
          </div>
        ) : (
          <span className="text-[10px] text-muted-foreground/60">
            🔒 Bloqueado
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

  const unlockedCount = achievements.filter(a => a.unlocked).length;

  return (
    <div className="praxis-page">
      <PageHero
        kicker="Progresso"
        kickerIcon={Trophy}
        kickerClassName="text-gold"
        title="Conquistas"
        action={<Button asChild variant="outline" className="rounded-full"><Link to="/habitos-tarefas">Ver minha rotina</Link></Button>}
        description={unlockedCount ? `${unlockedCount} de ${achievements.length} conquistas desbloqueadas.` : 'Suas tarefas e hábitos somam XP e liberam medalhas.'}
      />

      {data && (
        <Card className="bg-card border-gold/20">
          <CardContent className="p-4 flex items-center gap-4">
            <span className="text-4xl">{levelEmojis[data.level] || '⭐'}</span>
            <div>
              <p className="praxis-stat-label">{data.level_name}</p>
              <p className="praxis-stat-value text-gold">
                Nível {data.level}
              </p>
              <p className="text-xs text-muted-foreground tabular-nums">
                {data.xp_total} XP no total{data.next_level_xp > data.xp_total ? ` · Faltam ${data.next_level_xp - data.xp_total} XP para o próximo nível` : ''}
              </p>
            </div>
          </CardContent>
        </Card>
      )}

      <SectionRead read={read} what="as conquistas" loading={(
        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-4">
          {Array.from({ length: 8 }).map((_, i) => (
            <Skeleton key={i} className="h-48 w-full rounded-xl" />
          ))}
        </div>
      )}>
      {achievements.length === 0 && (
        <div className="mx-auto w-full max-w-xl">
          <PraxisEmptyState
            icon={Trophy}
            title="Nenhuma conquista disponível ainda"
            action={<Button asChild variant="outline" className="rounded-full"><Link to="/">Ver o dia</Link></Button>}
          />
        </div>
      )}

      {/* Grid */}
      {achievements.length > 0 && (
        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-4">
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
