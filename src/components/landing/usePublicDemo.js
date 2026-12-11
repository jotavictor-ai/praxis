import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { praxisApi } from '@/api/praxisClient';
import { useAuth } from '@/lib/AuthContext';
import { classifyDemoError } from './demoHelpers';

/**
 * Gerencia o botao Experimentar e a leitura de publicDemo em /api/auth/config.
 * Garante um unico POST /api/auth/demo por clique e trata 200/201, 409, 403, 429 e 503.
 */
export function usePublicDemo() {
  const { startDemo } = useAuth();
  const navigate = useNavigate();
  const [demoEnabled, setDemoEnabled] = useState(true);
  const [accessRequestsEnabled, setAccessRequestsEnabled] = useState(true);
  const [demoLoading, setDemoLoading] = useState(false);
  const [demoError, setDemoError] = useState('');
  const [demoOrigin, setDemoOrigin] = useState(null);
  const busyRef = useRef(false);

  useEffect(() => {
    let active = true;
    praxisApi.auth
      .config()
      .then((cfg) => {
        if (!active || !cfg) return;
        if (cfg.publicDemo === false) setDemoEnabled(false);
        if (cfg.accessRequests === false) setAccessRequestsEnabled(false);
      })
      .catch(() => {
        // Sem config (rede lenta/offline): mantem estado padrao sem travar a pagina.
      });
    return () => {
      active = false;
    };
  }, []);

  const triggerDemo = useCallback(
    async (origin = 'hero') => {
      if (busyRef.current) return;
      busyRef.current = true;
      setDemoLoading(true);
      setDemoError('');
      setDemoOrigin(origin);
      try {
        await startDemo();
        navigate('/');
      } catch (err) {
        const outcome = classifyDemoError(err);
        if (outcome.action === 'navigate_app') {
          setDemoError('');
          navigate('/');
          return;
        }
        if (outcome.action === 'disable_demo') {
          setDemoEnabled(false);
          setDemoError('');
        } else {
          setDemoError(outcome.message);
        }
        busyRef.current = false;
        setDemoLoading(false);
      }
    },
    [navigate, startDemo],
  );

  return {
    demoEnabled,
    accessRequestsEnabled,
    demoLoading,
    demoError,
    demoOrigin,
    triggerDemo,
  };
}
