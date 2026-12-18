import { useEffect, useMemo, useState } from 'react';
import { useAuth } from '@/lib/AuthContext';
import { readEnabledModules, subscribeEnabledModules } from '@/lib/modules';
import { resolvePreferredModules } from '@/lib/planAccess';
import { resolvePraxiaAccess } from '@/lib/praxiaPresence';

export function usePraxiaAccess() {
  const { user, isAuthenticated } = useAuth();
  const [localModules, setLocalModules] = useState(() => readEnabledModules());

  useEffect(() => {
    setLocalModules(readEnabledModules());
    return subscribeEnabledModules(setLocalModules);
  }, [user]);

  const enabledModules = useMemo(
    () => resolvePreferredModules({ user, localModules }),
    [user, localModules],
  );

  const access = useMemo(
    () => resolvePraxiaAccess({ user: isAuthenticated ? user : null, enabledModules }),
    [isAuthenticated, user, enabledModules],
  );

  return {
    ...access,
    enabledModules,
    user,
    isAuthenticated,
  };
}
