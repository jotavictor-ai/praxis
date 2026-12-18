import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Coins, Check, Palette, Frame, Image as ImageIcon } from 'lucide-react';
import { toast } from 'sonner';
import { praxisApi } from '@/api/praxisClient';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { SectionHeading } from '@/components/layout/PraxisPage';
import PillTabs from '@/components/layout/PillTabs';
import { SectionRead } from '@/components/shared/SectionRead';
import { StatusBadge } from '@/components/shared/StatusBadge';
import { buildSectionRead } from '@/lib/readState';
import { applyPraxisTheme } from '@/lib/praxisTheme';
import { AvatarWithFrame, ProfileCover } from './ProfileVisuals';
import { cn } from '@/lib/utils';

const CATEGORY_TABS = [
  { id: 'theme', label: 'Temas', icon: Palette },
  { id: 'frame', label: 'Molduras', icon: Frame },
  { id: 'cover', label: 'Capas', icon: ImageIcon },
];

function ItemPreview({ item, displayName, avatarUrl }) {
  if (item.category === 'theme') {
    const p = item.preview || {};
    return (
      <div
        className="flex h-20 w-full items-center justify-between rounded-xl border border-border/70 px-4"
        style={{ backgroundColor: p.bg || '#0e0e11' }}
      >
        <div className="flex items-center gap-2">
          <span
            className="h-7 w-7 rounded-full border border-white/15"
            style={{ backgroundColor: p.accent || '#d4af67' }}
            aria-hidden="true"
          />
          <span
            className="h-5 w-5 rounded-full border border-white/10"
            style={{ backgroundColor: p.accentSoft || '#e2c997' }}
            aria-hidden="true"
          />
        </div>
        <span
          className="rounded-full px-3 py-1 text-xs font-semibold"
          style={{ backgroundColor: p.accent || '#d4af67', color: '#101014' }}
        >
          Destaque
        </span>
      </div>
    );
  }
  if (item.category === 'frame') {
    return (
      <div className="flex h-20 w-full items-center justify-center rounded-xl border border-border/70 bg-background/70">
        <AvatarWithFrame name={displayName} avatarUrl={avatarUrl} frameId={item.id} size="md" />
      </div>
    );
  }
  return (
    <ProfileCover coverId={item.id} className="h-20 rounded-xl border border-border/70" />
  );
}

export default function ShopPanel({ displayName = 'Você', avatarUrl = null }) {
  const [category, setCategory] = useState('theme');
  const queryClient = useQueryClient();

  const shopQuery = useQuery({
    queryKey: ['gamification-shop'],
    queryFn: () => praxisApi.gamification.shop(),
  });
  const read = buildSectionRead([shopQuery]);
  const shop = shopQuery.data;

  const buyMutation = useMutation({
    mutationFn: (itemId) => praxisApi.gamification.buyItem(itemId),
    onSuccess: (res) => {
      queryClient.invalidateQueries({ queryKey: ['gamification-shop'] });
      queryClient.invalidateQueries({ queryKey: ['gamification'] });
      if (res?.purchased) {
        toast.success(`${res.item?.name || 'Item'} adicionado à sua coleção`);
      } else if (res?.already_owned) {
        toast.info('Este item já está na sua coleção');
      }
    },
    onError: (err) => {
      toast.error(err?.body?.error || err?.message || 'Não foi possível concluir a compra agora.');
    },
  });

  const equipMutation = useMutation({
    mutationFn: (itemId) => praxisApi.gamification.equipItem(itemId),
    onSuccess: (res) => {
      if (res?.equipped?.theme) applyPraxisTheme(res.equipped.theme);
      queryClient.invalidateQueries({ queryKey: ['gamification-shop'] });
      queryClient.invalidateQueries({ queryKey: ['gamification'] });
      queryClient.invalidateQueries({ queryKey: ['gamification-ranking'] });
      toast.success(`${res?.item?.name || 'Item'} equipado`);
    },
    onError: (err) => {
      toast.error(err?.body?.error || err?.message || 'Não foi possível equipar este item agora.');
    },
  });

  const balance = Number(shop?.coins_balance) || 0;
  const visibleItems = (shop?.items || []).filter((item) => item.category === category);
  const busy = buyMutation.isPending || equipMutation.isPending;

  return (
    <section className="space-y-4" aria-label="Loja da Praxis" data-testid="shop-panel">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-1">
          <SectionHeading title="Loja da Praxis" />
          <p className="text-xs text-muted-foreground">
            Use suas moedas ganhas na rotina (1 moeda a cada 10 XP líquido). Sem cobrança real.
          </p>
        </div>
        <div
          data-testid="shop-coins-balance"
          className="inline-flex min-h-11 items-center gap-2 rounded-full border border-primary/35 bg-primary/10 px-4 py-2 text-sm font-semibold tabular-nums text-primary"
        >
          <Coins className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{balance.toLocaleString('pt-BR')} {balance === 1 ? 'moeda' : 'moedas'}</span>
        </div>
      </div>

      <PillTabs
        items={CATEGORY_TABS}
        value={category}
        onChange={setCategory}
        label="Categorias da loja"
      />

      <SectionRead
        read={read}
        what="os itens da loja"
        loading={(
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {Array.from({ length: 4 }).map((_, i) => (
              <div key={i} className="praxis-skel h-56 rounded-2xl" />
            ))}
          </div>
        )}
      >
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {visibleItems.map((item) => {
            const affordable = balance >= item.price;
            return (
              <Card
                key={item.id}
                data-testid={`shop-item-${item.id}`}
                className={cn(
                  'praxis-panel flex h-full min-w-0 flex-col',
                  item.equipped && 'border-primary/60',
                )}
              >
                <CardContent className="flex h-full flex-col gap-3 p-4">
                  <ItemPreview item={item} displayName={displayName} avatarUrl={avatarUrl} />

                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h3 className="text-sm font-semibold text-foreground">{item.name}</h3>
                      {item.equipped ? (
                        <StatusBadge tone="gold">Equipado</StatusBadge>
                      ) : item.owned ? (
                        <StatusBadge tone="neutral">Na coleção</StatusBadge>
                      ) : (
                        <StatusBadge tone="gold" className="tabular-nums">
                          {item.price} moedas
                        </StatusBadge>
                      )}
                    </div>
                    <p className="text-xs leading-relaxed text-muted-foreground">
                      {item.description}
                    </p>
                  </div>

                  <div className="mt-auto pt-2">
                    {item.equipped ? (
                      <Button
                        type="button"
                        variant="outline"
                        shape="pill"
                        disabled
                        className="min-h-11 w-full gap-1.5"
                      >
                        <Check className="h-4 w-4" aria-hidden="true" />
                        <span>Equipado</span>
                      </Button>
                    ) : item.owned ? (
                      <Button
                        type="button"
                        variant="default"
                        shape="pill"
                        disabled={busy}
                        onClick={() => equipMutation.mutate(item.id)}
                        className="min-h-11 w-full"
                      >
                        Equipar
                      </Button>
                    ) : (
                      <Button
                        type="button"
                        variant={affordable ? 'default' : 'outline'}
                        shape="pill"
                        disabled={busy || !affordable}
                        onClick={() => buyMutation.mutate(item.id)}
                        className="min-h-11 w-full"
                      >
                        {affordable ? `Comprar por ${item.price} moedas` : `Faltam ${item.price - balance} moedas`}
                      </Button>
                    )}
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </div>
      </SectionRead>
    </section>
  );
}
