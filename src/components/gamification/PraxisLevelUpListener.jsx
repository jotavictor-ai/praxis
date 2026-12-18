import { useEffect } from 'react';
import { useQuery } from '@tanstack/react-query';
import { praxisApi } from '@/api/praxisClient';
import { useAuth } from '@/lib/AuthContext';
import { usePraxisLevelUpListener } from '@/lib/praxisLevelUp';
import { applyPraxisTheme, resetPraxisTheme } from '@/lib/praxisTheme';

/** Escuta praxis-level-up globalmente e aplica o tema de cor equipado para a conta ativa. */
export default function PraxisLevelUpListener() {
  usePraxisLevelUpListener();
  const { user, isAuthenticated } = useAuth();
  const { data } = useQuery({
    queryKey: ['gamification'],
    queryFn: () => praxisApi.gamification.get(),
    enabled: Boolean(isAuthenticated),
    staleTime: 30_000,
  });

  const themeId = data?.equipped?.theme;
  const userId = user?.id || '';

  useEffect(() => {
    if (!isAuthenticated) {
      resetPraxisTheme();
      return undefined;
    }
    if (themeId) applyPraxisTheme(themeId);
    else resetPraxisTheme();
    return undefined;
  }, [isAuthenticated, userId, themeId]);

  useEffect(() => () => {
    resetPraxisTheme();
  }, []);

  return null;
}
