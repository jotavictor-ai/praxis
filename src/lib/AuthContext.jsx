import React, { createContext, useContext, useState, useCallback, useEffect, useRef } from 'react';
import { praxisApi } from '@/api/praxisClient';
import { setSessionHint } from '@/lib/sessionHint';
import { clearSessionLost, subscribeSessionLost } from '@/lib/sessionGate';
import { clearTermsRequired, subscribeTermsRequired } from '@/lib/termsGate';
import { clearPendingIntent, userKeyOf } from '@/lib/pendingIntent';
import { queryClientInstance } from '@/lib/query-client';
import { adoptAccount, purgeTabData, releaseAccount, subscribeAccountChanged, watchOtherTabs } from '@/lib/accountScope';
import { writeEnabledModules } from '@/lib/modules';
import { isLegacyOwnerUser } from '@/lib/planAccess';

const AuthContext = createContext();

export const AuthProvider = ({ children }) => {
  const [user, setUser] = useState(null);
  const [terms, setTerms] = useState(null);
  const [authConfig, setAuthConfig] = useState(null);
  const [isAuthenticated, setIsAuthenticated] = useState(false);
  const [isLoadingAuth, setIsLoadingAuth] = useState(true);
  const [isLoadingPublicSettings] = useState(false);
  const [authError, setAuthError] = useState(null);
  const [appPublicSettings] = useState(null);
  const [authChecked, setAuthChecked] = useState(false);
  const [webAuthEnabled, setWebAuthEnabled] = useState(true);
  // O login pode responder antes da checagem inicial (a landing/login já pintam sem esperar
  // por ela). Cada checagem tem um número; resposta de checagem velha é descartada.
  const checkSeq = useRef(0);
  const authedRef = useRef(false);
  authedRef.current = isAuthenticated;
  const authConfigRef = useRef(null);
  authConfigRef.current = authConfig;

  // A sessão caiu no meio do uso (401 em qualquer chamada protegida): um pedido de login só,
  // na mesma tela. O usuário anterior fica guardado para conferir quem entra de volta.
  useEffect(
    () =>
      subscribeSessionLost(({ reason }) => {
        if (!authedRef.current) return;
        setIsAuthenticated(false);
        setAuthError({ type: 'auth_required', sessionLost: true, reason });
      }),
    [],
  );

  // FROZEN 12.10 (F10): se qualquer chamada protegida devolver 403 terms_required, abre o reaceite.
  useEffect(
    () =>
      subscribeTermsRequired(({ required_version: requiredVersion }) => {
        if (!authedRef.current) return;
        setTerms((current) => ({
          required_version: requiredVersion || current?.required_version || authConfigRef.current?.termsVersion || '',
          accepted_version: current?.accepted_version ?? null,
          accepted_at: current?.accepted_at ?? null,
          needs_acceptance: true,
        }));
      }),
    [],
  );

  // A conta deste navegador mudou por fora desta aba (outra aba saiu ou entrou com outra conta,
  // ou o servidor respondeu por outra conta). Nada do que está na tela vale: recomeça do zero.
  useEffect(() => {
    const restart = () => {
      purgeTabData();
      queryClientInstance.clear();
      window.location.reload();
    };
    const offChanged = subscribeAccountChanged(restart);
    const offTabs = watchOtherTabs();
    return () => {
      offChanged();
      offTabs();
    };
  }, []);

  /** O servidor confirmou a conta: o que estiver guardado de outra conta sai antes de a tela pintar. */
  const enterAccount = useCallback((nextUser) => {
    const { switched } = adoptAccount(userKeyOf(nextUser));
    if (switched) queryClientInstance.clear();
    // Preferências de módulos vindas do servidor vencem o cache local (FROZEN 7.1).
    const serverModules = !isLegacyOwnerUser(nextUser)
      ? nextUser?.onboarding?.preferences?.modules
      : null;
    if (serverModules && typeof serverModules === 'object') {
      writeEnabledModules(serverModules);
    }
    return switched;
  }, []);

  const checkUserAuth = useCallback(async () => {
    const seq = ++checkSeq.current;
    const stale = () => seq !== checkSeq.current;
    setIsLoadingAuth(true);
    setAuthError(null);
    try {
      const config = await praxisApi.auth.config();
      if (stale()) return;
      setAuthConfig(config || null);
      setWebAuthEnabled(Boolean(config.webAuthEnabled));
      if (!config.webAuthEnabled) {
        enterAccount({ username: 'local' });
        setUser({ username: 'local', display_name: 'Local dev' });
        setTerms(null);
        setIsAuthenticated(true);
        setAuthChecked(true);
        return;
      }
      if (!config.loginAvailable) {
        setAuthError({ type: 'auth_required', message: 'login_not_configured' });
        setIsAuthenticated(false);
        setAuthChecked(true);
        return;
      }
      const me = await praxisApi.auth.me();
      if (stale()) return;
      clearSessionLost();
      if (!me?.terms?.needs_acceptance) clearTermsRequired();
      enterAccount(me.user);
      setUser(me.user);
      setTerms(me?.terms ?? null);
      setIsAuthenticated(true);
      setAuthChecked(true);
      setSessionHint(true);
    } catch (err) {
      if (stale()) return;
      const status = err?.status || (err?.message?.includes('401') ? 401 : null);
      if (status === 401 || err?.message?.includes('401')) {
        setIsAuthenticated(false);
        setUser(null);
        setTerms(null);
        setAuthError({ type: 'auth_required' });
        setSessionHint(false);
      } else {
        setAuthError({ type: 'network', message: err?.message });
      }
      setAuthChecked(true);
    } finally {
      if (!stale()) setIsLoadingAuth(false);
    }
  }, [enterAccount]);

  useEffect(() => {
    checkUserAuth();
  }, [checkUserAuth]);

  const clearLocalSession = useCallback(() => {
    setUser(null);
    setTerms(null);
    setIsAuthenticated(false);
    setAuthError({ type: 'auth_required' });
    setSessionHint(false);
    clearPendingIntent();
    clearTermsRequired();
    // Saiu ou excluiu: nada desta conta fica no navegador nem na memória da aba.
    releaseAccount();
    queryClientInstance.clear();
  }, []);

  const logout = async () => {
    try {
      await praxisApi.auth.logout();
    } catch {}
    clearLocalSession();
  };

  const navigateToLogin = () => {
    setAuthError({ type: 'auth_required' });
    setIsAuthenticated(false);
  };

  const onLoginSuccess = (session) => {
    setAuthError(null);
    clearSessionLost();
    if (!session?.terms?.needs_acceptance) clearTermsRequired();
    // Entrou outra pessoa: nada do que estava guardado, em memória ou pendente vale para ela.
    // Quem diz se é a mesma conta é o que o navegador guardava, não o que esta aba lembra.
    if (session?.user) {
      const switched = enterAccount(session.user);
      if (switched) clearPendingIntent();
      else queryClientInstance.invalidateQueries();
    }
    if (session?.user) {
      checkSeq.current += 1;
      setSessionHint(true);
      setUser(session.user);
      setTerms(session?.terms ?? null);
      setIsAuthenticated(true);
      setAuthChecked(true);
      setIsLoadingAuth(false);
    } else {
      checkUserAuth();
    }
  };

  /** Aceite dos termos após atualização de versão (FROZEN 5.7). */
  const acceptTerms = async (version) => {
    const result = await praxisApi.auth.acceptTerms(version);
    clearTermsRequired();
    setTerms(
      result?.terms ?? {
        required_version: version,
        accepted_version: version,
        accepted_at: new Date().toISOString(),
        needs_acceptance: false,
      },
    );
    queryClientInstance.invalidateQueries();
    return result;
  };

  /** Demonstração por visitante: o servidor cria a conta de exemplo e já devolve a sessão. */
  const startDemo = async () => {
    const session = await praxisApi.auth.demo();
    onLoginSuccess(session);
    return session;
  };

  /** Convite aceito: a conta nasce com a sessão aberta e o onboarding pendente. */
  const acceptInvite = async (token, payload) => {
    const session = await praxisApi.auth.acceptInvite(token, payload);
    onLoginSuccess(session);
    return session;
  };

  /**
   * actionOrPayload: 'complete' | 'skip' | 'dismiss_first_steps' | { action: 'save_preferences', modules, ai_mode, goals } | { action: ... }.
   * Atualiza user.onboarding (e o cache local de módulos quando houver preferências).
   */
  const updateOnboarding = async (actionOrPayload) => {
    const payload = typeof actionOrPayload === 'string'
      ? { action: actionOrPayload }
      : (actionOrPayload || {});
    const result = await praxisApi.auth.onboarding(payload);
    setUser((current) => {
      if (!current) return current;
      const prevOnboarding = current.onboarding || {};
      const nextOnboarding = result?.onboarding
        ? { ...prevOnboarding, ...result.onboarding }
        : { ...prevOnboarding };
      if (payload.action === 'save_preferences') {
        const nextPrefs = result?.onboarding?.preferences
          || result?.preferences
          || {
            modules: payload.modules ?? prevOnboarding?.preferences?.modules ?? null,
            ai_mode: payload.ai_mode ?? prevOnboarding?.preferences?.ai_mode ?? null,
            goals: payload.goals ?? prevOnboarding?.preferences?.goals ?? [],
          };
        nextOnboarding.preferences = nextPrefs;
      } else if (prevOnboarding.preferences && !nextOnboarding.preferences) {
        nextOnboarding.preferences = prevOnboarding.preferences;
      }
      return { ...current, onboarding: nextOnboarding };
    });
    const savedModules = result?.onboarding?.preferences?.modules
      || result?.preferences?.modules
      || (payload.action === 'save_preferences' ? payload.modules : null);
    if (savedModules && typeof savedModules === 'object') {
      writeEnabledModules(savedModules);
    }
    return result;
  };

  /** Atualiza user.access em memória depois de mudanças de assinatura vindas do servidor. */
  const updateUserAccess = useCallback((nextAccess) => {
    if (!nextAccess || typeof nextAccess !== 'object') return;
    setUser((current) => {
      if (!current) return current;
      return {
        ...current,
        access: {
          ...(current.access || {}),
          plan: nextAccess.plan ?? current.access?.plan,
          effective_plan: nextAccess.effective_plan ?? current.access?.effective_plan,
          status: nextAccess.status ?? current.access?.status,
          enforced: nextAccess.enforced ?? current.access?.enforced,
          entitlements: Array.isArray(nextAccess.entitlements) ? nextAccess.entitlements : current.access?.entitlements,
          read_only: Array.isArray(nextAccess.read_only) ? nextAccess.read_only : current.access?.read_only,
        },
      };
    });
  }, []);

  const checkAppState = () => {};

  return (
    <AuthContext.Provider value={{
      user,
      terms,
      authConfig,
      isAuthenticated,
      isLoadingAuth,
      isLoadingPublicSettings,
      authError,
      appPublicSettings,
      authChecked,
      webAuthEnabled,
      logout,
      clearLocalSession,
      navigateToLogin,
      checkUserAuth,
      checkAppState,
      onLoginSuccess,
      acceptTerms,
      startDemo,
      acceptInvite,
      updateOnboarding,
      updateUserAccess,
    }}>
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
};