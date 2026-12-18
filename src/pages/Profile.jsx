import React, { useMemo } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Check,
  Coins,
  ExternalLink,
  Palette,
  Settings,
  ShoppingBag,
  Sparkles,
  Star,
  Trophy,
  User,
} from 'lucide-react';
import { toast } from 'sonner';
import { praxisApi } from '@/api/praxisClient';
import { useAuth } from '@/lib/AuthContext';
import { DEFAULT_EQUIPPED } from '@/lib/apiShared/shopCatalog';
import { applyPraxisTheme } from '@/lib/praxisTheme';
import { resolveProfileDisplayName, resolveProfileTab, splitCollectionByCategory } from '@/lib/profileDisplay';
import { buildSectionRead } from '@/lib/readState';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Progress } from '@/components/ui/progress';
import { Skeleton } from '@/components/ui/skeleton';
import { PraxisEmptyState, SectionHeading } from '@/components/layout/PraxisPage';
import PillTabs from '@/components/layout/PillTabs';
import { SectionRead } from '@/components/shared/SectionRead';
import { StatusBadge } from '@/components/shared/StatusBadge';
import { AvatarWithFrame, ProfileCover } from '@/components/gamification/ProfileVisuals';
import ShopPanel from '@/components/gamification/ShopPanel';
import RankingPanel from '@/components/gamification/RankingPanel';
import { cn } from '@/lib/utils';

const COLLECTION_GROUPS = [
  { key: 'theme', title: 'Temas', empty: 'Tema clássico ativo.' },
  { key: 'frame', title: 'Molduras de avatar', empty: 'Moldura padrão ativa.' },
  { key: 'cover', title: 'Capas de perfil', empty: 'Capa padrão ativa.' },
];

function CollectionMiniPreview({ item, displayName, avatarUrl }) {
  if (item.category === 'theme') {
    const p = item.preview || {};
    return (
      <div
        className="flex h-12 w-full items-center justify-between rounded-xl border border-border/70 px-3"
        style={{ backgroundColor: p.bg || '#0e0e11' }}
      >
        <div className="flex items-center gap-1.5">
          <span className="h-4 w-4 rounded-full border border-white/15" style={{ backgroundColor: p.accent || '#d4af67' }} aria-hidden="true" />
          <span className="h-3 w-3 rounded-full border border-white/10" style={{ backgroundColor: p.accentSoft || '#e2c997' }} aria-hidden="true" />
        </div>
        <span className="text-[11px] font-medium text-muted-foreground">Tema</span>
      </div>
    );
  }
  if (item.category === 'frame') {
    return (
      <div className="flex h-12 w-full items-center justify-center rounded-xl border border-border/70 bg-background/70">
        <AvatarWithFrame name={displayName} avatarUrl={avatarUrl} frameId={item.id} size="sm" />
      </div>
    );
  }
  return <ProfileCover coverId={item.id} className="h-12 rounded-xl border border-border/70" />;
}

export default function Profile() {
  const { user: authUser } = useAuth();
  const queryClient = useQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();
  const activeTab = resolveProfileTab(`?${searchParams.toString()}`);

  const gamificationQuery = useQuery({
    queryKey: ['gamification'],
    queryFn: () => praxisApi.gamification.get(),
  });
  const settingsQuery = useQuery({
    queryKey: ['me'],
    queryFn: () => praxisApi.user.getSettings(),
  });
  const rankingQuery = useQuery({
    queryKey: ['gamification-ranking'],
    queryFn: () => praxisApi.gamification.ranking(),
  });

  const equipMutation = useMutation({
    mutationFn: (itemId) => praxisApi.gamification.equipItem(itemId),
    onSuccess: (res) => {
      if (res?.equipped?.theme) applyPraxisTheme(res.equipped.theme);
      queryClient.invalidateQueries({ queryKey: ['gamification'] });
      queryClient.invalidateQueries({ queryKey: ['gamification-shop'] });
      queryClient.invalidateQueries({ queryKey: ['gamification-ranking'] });
      toast.success(`${res?.item?.name || 'Item'} equipado no perfil`);
    },
    onError: (err) => {
      toast.error(err?.body?.error || err?.message || 'Não foi possível equipar agora.');
    },
  });

  const gam = gamificationQuery.data;
  const userSettings = settingsQuery.data;
  const read = buildSectionRead([gamificationQuery]);

  const equipped = gam?.equipped || DEFAULT_EQUIPPED;
  const displayName = resolveProfileDisplayName({
    rankingNickname: rankingQuery.data?.me?.nickname,
    userSettings,
    authUser,
  });
  const avatarUrl = userSettings?.avatar_url || null;

  const xpTotal = Number(gam?.xp_total) || 0;
  const level = Number(gam?.level) || 1;
  const levelName = gam?.level_name || 'Iniciante';
  const nextLevelXp = gam?.next_level_xp ?? null;
  const progressPct = Math.max(0, Math.min(100, Number(gam?.progress_pct) || 0));
  const xpToday = Number(gam?.xp_today) || 0;
  const xpDailyCap = Number(gam?.xp_daily_cap) || 300;
  const coinsBalance = Number(gam?.coins_balance) || 0;
  const featured = gam?.featured_achievements || [];

  const collectionGroups = useMemo(
    () => splitCollectionByCategory(gam?.owned_item_ids || []),
    [gam?.owned_item_ids],
  );

  const tabs = [
    { id: 'visao', label: 'Visão geral', icon: User },
    { id: 'loja', label: 'Loja', icon: ShoppingBag },
    { id: 'ranking', label: 'Ranking', icon: Trophy },
  ];

  const handleTabChange = (nextTab) => {
    const next = new URLSearchParams(searchParams);
    if (nextTab === 'visao') next.delete('aba');
    else next.set('aba', nextTab);
    setSearchParams(next, { replace: true });
  };

  return (
    <div className="praxis-page space-y-6">
      <SectionRead
        read={read}
        what="o perfil"
        loading={(
          <div className="space-y-4">
            <Skeleton className="h-64 w-full rounded-2xl" aria-label="Carregando perfil" />
            <Skeleton className="h-44 w-full rounded-2xl" />
          </div>
        )}
      >
        <Card className="praxis-panel overflow-hidden" data-testid="profile-card">
          <ProfileCover coverId={equipped.cover} className="h-32 sm:h-40" />
          <CardContent className="px-4 pb-5 pt-0 sm:px-6 sm:pb-6">
            <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
              <div className="flex min-w-0 items-end gap-4">
                <div className="-mt-10 shrink-0 rounded-full bg-card p-1">
                  <AvatarWithFrame
                    name={displayName}
                    avatarUrl={avatarUrl}
                    frameId={equipped.frame}
                    size="lg"
                  />
                </div>
                <div className="min-w-0 pb-1">
                  <p className="praxis-kicker text-primary">Seu perfil</p>
                  <h1
                    data-testid="profile-name"
                    className="praxis-title truncate text-2xl font-bold text-foreground sm:text-3xl"
                  >
                    {displayName}
                  </h1>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <div
                  data-testid="profile-coins"
                  className="inline-flex min-h-11 items-center gap-2 rounded-full border border-primary/35 bg-primary/10 px-3.5 py-2 text-sm font-semibold tabular-nums text-primary"
                >
                  <Coins className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>{coinsBalance.toLocaleString('pt-BR')} {coinsBalance === 1 ? 'moeda' : 'moedas'}</span>
                </div>
                <Button asChild variant="outline" shape="pill" className="min-h-11 gap-1.5">
                  <Link to="/configuracoes#settings-perfil">
                    <Settings className="h-4 w-4" aria-hidden="true" />
                    <span>Editar foto e nome</span>
                  </Link>
                </Button>
              </div>
            </div>

            <div className="mt-5 grid grid-cols-1 gap-4 rounded-xl border border-border/70 bg-background/50 p-4 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center">
              <div className="min-w-0 space-y-2">
                <div className="flex flex-wrap items-center gap-2">
                  <StatusBadge tone="gold" data-testid="profile-level-badge">
                    Nível {level} · {levelName}
                  </StatusBadge>
                  <span className="text-xs tabular-nums text-muted-foreground" data-testid="profile-xp-total">
                    {xpTotal.toLocaleString('pt-BR')} XP no total
                  </span>
                </div>
                <Progress value={progressPct} aria-label="Progresso de nível no perfil" className="h-2" />
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs tabular-nums text-muted-foreground">
                  <span>
                    {nextLevelXp !== null
                      ? `Faltam ${Math.max(0, nextLevelXp - xpTotal).toLocaleString('pt-BR')} XP para o nível ${level + 1}`
                      : 'Nível máximo alcançado'}
                  </span>
                  <span>Hoje: {xpToday} / {xpDailyCap} XP</span>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Button asChild variant="outline" shape="pill" className="min-h-11">
                  <Link to="/conquistas">Conquistas</Link>
                </Button>
                {gam?.community_url ? (
                  <Button asChild variant="outline" shape="pill" className="min-h-11 gap-1.5" data-testid="community-link">
                    <a href={gam.community_url} target="_blank" rel="noopener noreferrer">
                      <ExternalLink className="h-4 w-4" aria-hidden="true" />
                      <span>Entrar na comunidade</span>
                    </a>
                  </Button>
                ) : null}
              </div>
            </div>
          </CardContent>
        </Card>

        <PillTabs
          items={tabs}
          value={activeTab}
          onChange={handleTabChange}
          label="Seções do perfil"
        />

        {activeTab === 'loja' ? (
          <ShopPanel displayName={displayName} avatarUrl={avatarUrl} />
        ) : activeTab === 'ranking' ? (
          <RankingPanel />
        ) : (
          <div className="space-y-6">
            <section className="space-y-4" aria-label="Conquistas destacadas" data-testid="profile-featured">
              <div className="space-y-1">
                <SectionHeading
                  title="Conquistas destacadas"
                  icon={Star}
                  count={featured.length}
                  trailing={(
                    <Button asChild variant="outline" shape="pill" className="min-h-11">
                      <Link to="/conquistas">Escolher destaques</Link>
                    </Button>
                  )}
                />
                <p className="text-xs text-muted-foreground">
                  Até 3 medalhas escolhidas para representar sua consistência.
                </p>
              </div>

              {featured.length === 0 ? (
                <PraxisEmptyState
                  icon={Trophy}
                  title="Nenhuma conquista destacada ainda"
                  description="Desbloqueie medalhas na sua rotina e escolha até 3 para mostrar aqui."
                  action={(
                    <Button asChild variant="outline" shape="pill" className="min-h-11">
                      <Link to="/conquistas">Ver conquistas</Link>
                    </Button>
                  )}
                />
              ) : (
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                  {featured.map((achievement) => (
                    <Card key={achievement.id} className="praxis-panel min-w-0 border-primary/35">
                      <CardContent className="flex items-center gap-3.5 p-4">
                        <span className="text-3xl leading-none" aria-hidden="true">
                          {achievement.emoji || '🏆'}
                        </span>
                        <div className="min-w-0 flex-1">
                          <h3 className="truncate text-sm font-semibold text-foreground">
                            {achievement.name}
                          </h3>
                          {achievement.description ? (
                            <p className="mt-0.5 line-clamp-2 text-xs text-muted-foreground">
                              {achievement.description}
                            </p>
                          ) : null}
                        </div>
                      </CardContent>
                    </Card>
                  ))}
                </div>
              )}
            </section>

            <section className="space-y-4" aria-label="Minha coleção" data-testid="profile-collection">
              <div className="space-y-1">
                <SectionHeading
                  title="Minha coleção"
                  icon={Palette}
                  trailing={(
                    <Button
                      type="button"
                      variant="outline"
                      shape="pill"
                      className="min-h-11 gap-1.5"
                      onClick={() => handleTabChange('loja')}
                    >
                      <Sparkles className="h-4 w-4" aria-hidden="true" />
                      <span>Abrir loja</span>
                    </Button>
                  )}
                />
                <p className="text-xs text-muted-foreground">
                  Temas, molduras e capas disponíveis para equipar na sua conta.
                </p>
              </div>

              <div className="space-y-5">
                {COLLECTION_GROUPS.map((group) => {
                  const items = collectionGroups[group.key] || [];
                  return (
                    <div key={group.key} className="space-y-2.5">
                      <h3 className="text-sm font-semibold text-foreground/90">{group.title}</h3>
                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                        {items.map((item) => {
                          const isEquipped = equipped[item.category] === item.id;
                          return (
                            <Card
                              key={item.id}
                              data-testid={`collection-item-${item.id}`}
                              className={cn(
                                'praxis-panel min-w-0',
                                isEquipped && 'border-primary/60',
                              )}
                            >
                              <CardContent className="flex flex-col gap-3 p-4">
                                <CollectionMiniPreview item={item} displayName={displayName} avatarUrl={avatarUrl} />
                                <div className="flex items-center justify-between gap-2">
                                  <span className="truncate text-sm font-medium text-foreground">{item.name}</span>
                                  {isEquipped ? (
                                    <StatusBadge tone="gold">Equipado</StatusBadge>
                                  ) : null}
                                </div>
                                <Button
                                  type="button"
                                  size="sm"
                                  shape="pill"
                                  variant={isEquipped ? 'outline' : 'default'}
                                  disabled={isEquipped || equipMutation.isPending}
                                  onClick={() => equipMutation.mutate(item.id)}
                                  className="min-h-11 w-full gap-1.5"
                                >
                                  {isEquipped ? (
                                    <>
                                      <Check className="h-4 w-4" aria-hidden="true" />
                                      <span>Equipado</span>
                                    </>
                                  ) : (
                                    <span>Equipar</span>
                                  )}
                                </Button>
                              </CardContent>
                            </Card>
                          );
                        })}
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          </div>
        )}
      </SectionRead>
    </div>
  );
}
