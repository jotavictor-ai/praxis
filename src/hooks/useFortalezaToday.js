import { useEffect, useState } from 'react';
import { fortalezaDateKey } from '@/lib/dates';

export function useFortalezaToday() {
  const [today, setToday] = useState(() => fortalezaDateKey());
  useEffect(() => {
    const refresh = () => setToday(fortalezaDateKey());
    const midnight = Date.parse(today + 'T00:00:00-03:00') + 86_400_000;
    const timer = window.setTimeout(refresh, Math.max(0, midnight - Date.now() + 50));
    document.addEventListener('visibilitychange', refresh);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [today]);
  return today;
}
