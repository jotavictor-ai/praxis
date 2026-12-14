import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { toast } from 'sonner';
import { ArrowLeft, Eye, EyeOff, Loader2, Lock, Mail, User } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { praxisApi } from '@/api/praxisClient';
import { useAuth } from '@/lib/AuthContext';
import { mapAuthApiError } from '@/lib/authErrors';
import {
  resendEmailVerification,
  signInWithEmail,
  signInWithGoogle,
} from '@/lib/firebaseAuth';
import { readPendingIntent } from '@/lib/pendingIntent';
import { usePublicDemo } from '@/components/landing/usePublicDemo';
import GoogleMark from '@/components/auth/GoogleMark';
import PublicPageShell, { PublicBrandHeader } from '@/pages/public/PublicPageShell';

export default function Login({ onSuccess, sessionLost = false }) {
  const { authConfig } = useAuth();
  const firebaseConfig = authConfig?.firebase || null;
  const hasExternalAuth = Boolean(firebaseConfig);

  const [mode, setMode] = useState('default'); // default | email
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [email, setEmail] = useState('');
  const [emailPassword, setEmailPassword] = useState('');
  const [showEmailPassword, setShowEmailPassword] = useState(false);

  const [error, setError] = useState('');
  const [errorSource, setErrorSource] = useState(''); // '' | 'google' | 'password' | 'email'
  const [canResendVerification, setCanResendVerification] = useState(false);
  const [resendLoading, setResendLoading] = useState(false);
  const [resendNotice, setResendNotice] = useState('');
  const [loadingKind, setLoadingKind] = useState(''); // '' | 'password' | 'google' | 'email'
  const [pending] = useState(() => (sessionLost ? readPendingIntent() : null));
  const { demoEnabled, demoLoading, demoError, triggerDemo } = usePublicDemo();

  const busy = Boolean(loadingKind);

  // Os erros genéricos das chamadas que estavam no ar perdem o sentido: o aviso é este.
  useEffect(() => {
    if (!sessionLost) return undefined;
    toast.dismiss();
    const timer = setTimeout(() => toast.dismiss(), 1500);
    return () => clearTimeout(timer);
  }, [sessionLost]);

  // Se o servidor desligar a entrada externa, garante volta ao modo padrão.
  useEffect(() => {
    if (!hasExternalAuth && mode === 'email') {
      setMode('default');
    }
  }, [hasExternalAuth, mode]);

  const clearFeedback = () => {
    setError('');
    setErrorSource('');
    setCanResendVerification(false);
    setResendNotice('');
  };

  const handlePasswordSubmit = async (e) => {
    e.preventDefault();
    clearFeedback();
    const pwd = password.trim();
    if (!pwd || busy) return;
    setLoadingKind('password');
    try {
      const session = await praxisApi.auth.login(pwd, username);
      onSuccess?.(session);
    } catch (err) {
      const msg = err?.message || '';
      const status = err?.status;
      setErrorSource('password');
      if (msg.includes('503') || status === 503) {
        setError('O acesso por senha não está disponível agora. Tente de novo em instantes.');
      } else if (msg.includes('401') || status === 401) {
        setError(username.trim()
          ? 'Usuário ou senha incorretos. Confere os dois e tenta de novo.'
          : 'Senha incorreta. Confere maiúsculas, símbolos e tenta de novo.');
      } else if (msg.includes('429') || status === 429) {
        setError('Muitas tentativas. Espera uns 15 min e tenta de novo.');
      } else {
        setError('Não foi possível entrar. Tenta de novo ou abre em aba anônima.');
      }
    } finally {
      setLoadingKind('');
    }
  };

  const handleGoogleSignIn = async () => {
    if (!firebaseConfig || busy) return;
    clearFeedback();
    setLoadingKind('google');
    try {
      const result = await signInWithGoogle(firebaseConfig);
      const session = await praxisApi.auth.firebase({ id_token: result.idToken });
      onSuccess?.(session);
    } catch (err) {
      const mapped = mapAuthApiError(err);
      setErrorSource('google');
      setError(mapped.message);
      setCanResendVerification(mapped.canResendVerification);
    } finally {
      setLoadingKind('');
    }
  };

  const handleEmailSubmit = async (e) => {
    e.preventDefault();
    if (!firebaseConfig || busy) return;
    clearFeedback();
    const cleanEmail = email.trim();
    if (!cleanEmail || !emailPassword) return;
    setLoadingKind('email');
    try {
      const result = await signInWithEmail(firebaseConfig, cleanEmail, emailPassword);
      const session = await praxisApi.auth.firebase({ id_token: result.idToken });
      onSuccess?.(session);
    } catch (err) {
      const mapped = mapAuthApiError(err);
      setErrorSource('email');
      setError(mapped.message);
      setCanResendVerification(mapped.canResendVerification);
    } finally {
      setLoadingKind('');
    }
  };

  const handleResendVerification = async () => {
    if (!firebaseConfig || resendLoading) return;
    setResendLoading(true);
    setResendNotice('');
    try {
      await resendEmailVerification(firebaseConfig);
      setResendNotice('E-mail de confirmação reenviado. Confira sua caixa de entrada.');
    } catch (err) {
      setError(mapAuthApiError(err).message);
    } finally {
      setResendLoading(false);
    }
  };

  const headerDescription = hasExternalAuth
    ? mode === 'email'
      ? 'Use o e-mail e a senha cadastrados na sua conta.'
      : 'Escolha como entrar na sua conta.'
    : 'Use o usuário e a senha que você criou pelo convite.';

  return (
    <PublicPageShell>
      <PublicBrandHeader title="Entrar" description={headerDescription} />

      {sessionLost ? (
        <Alert className="border-warning/35 bg-warning/[0.08] text-left" data-testid="session-lost-notice">
          <AlertDescription role="status" className="text-warning-foreground">
            Sua sessão terminou. Entre de novo para continuar de onde parou.
            {pending?.title ? ` A tarefa "${pending.title}" ainda não foi alterada.` : ''}
          </AlertDescription>
        </Alert>
      ) : null}

      {hasExternalAuth && mode === 'default' ? (
        <div className="space-y-2.5">
          <Button
            type="button"
            shape="pill"
            disabled={busy}
            aria-busy={loadingKind === 'google' || undefined}
            onClick={handleGoogleSignIn}
            className="praxis-touch-target w-full border border-white/20 bg-white font-medium text-[#1f1f1f] shadow-sm hover:bg-white/90 focus-visible:ring-2 focus-visible:ring-primary"
          >
            {loadingKind === 'google' ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin text-[#1f1f1f]" aria-hidden="true" />
                <span>Conectando com o Google…</span>
              </>
            ) : (
              <>
                <GoogleMark className="h-4 w-4 shrink-0" />
                <span>Continuar com Google</span>
              </>
            )}
          </Button>

          <Button
            type="button"
            variant="outline"
            shape="pill"
            disabled={busy}
            onClick={() => {
              clearFeedback();
              setMode('email');
            }}
            className="praxis-touch-target w-full border-white/15 bg-white/[0.03] font-medium hover:bg-white/[0.07]"
          >
            <Mail className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
            <span>Entrar com e-mail</span>
          </Button>

          {error && errorSource === 'google' ? (
            <Alert variant="destructive" className="space-y-2.5 text-left">
              <AlertDescription role="alert">{error}</AlertDescription>
              {canResendVerification ? (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  shape="pill"
                  disabled={resendLoading}
                  onClick={handleResendVerification}
                  className="min-h-11 w-full border-destructive/40 bg-background/70 text-foreground hover:bg-background"
                >
                  {resendLoading ? 'Reenviando…' : 'Reenviar e-mail de confirmação'}
                </Button>
              ) : null}
            </Alert>
          ) : null}

          {resendNotice && errorSource === 'google' ? (
            <p role="status" aria-live="polite" className="text-center text-xs font-medium text-success-foreground">
              {resendNotice}
            </p>
          ) : null}
        </div>
      ) : null}

      {hasExternalAuth && mode === 'email' ? (
        <form onSubmit={handleEmailSubmit} className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="login-email" className="text-muted-foreground">
              E-mail
            </Label>
            <div className="relative">
              <Mail
                className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
                aria-hidden="true"
              />
              <Input
                id="login-email"
                type="email"
                inputMode="email"
                autoComplete="email"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="voce@exemplo.com"
                disabled={busy}
                className="praxis-touch-target pl-10 text-base sm:text-sm"
              />
            </div>
          </div>

          <div className="space-y-2">
            <Label htmlFor="login-email-password" className="text-muted-foreground">
              Senha
            </Label>
            <div className="relative">
              <Lock
                className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
                aria-hidden="true"
              />
              <Input
                id="login-email-password"
                type={showEmailPassword ? 'text' : 'password'}
                autoComplete="current-password"
                value={emailPassword}
                onChange={(e) => setEmailPassword(e.target.value)}
                placeholder="••••••••"
                disabled={busy}
                className="praxis-touch-target pl-10 pr-12 text-base sm:text-sm"
              />
              <button
                type="button"
                onClick={() => setShowEmailPassword((prev) => !prev)}
                aria-label={showEmailPassword ? 'Esconder senha' : 'Mostrar senha'}
                aria-pressed={showEmailPassword}
                className="absolute right-0 top-1/2 flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-md text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                {showEmailPassword ? <EyeOff className="h-4 w-4" aria-hidden="true" /> : <Eye className="h-4 w-4" aria-hidden="true" />}
              </button>
            </div>
          </div>

          {error ? (
            <Alert variant="destructive" className="space-y-2.5 text-left">
              <AlertDescription role="alert">{error}</AlertDescription>
              {canResendVerification ? (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  shape="pill"
                  disabled={resendLoading}
                  onClick={handleResendVerification}
                  className="min-h-11 w-full border-destructive/40 bg-background/70 text-foreground hover:bg-background"
                >
                  {resendLoading ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                      <span>Reenviando…</span>
                    </>
                  ) : (
                    'Reenviar e-mail de confirmação'
                  )}
                </Button>
              ) : null}
            </Alert>
          ) : null}

          {resendNotice ? (
            <p role="status" aria-live="polite" className="text-center text-xs font-medium text-success-foreground">
              {resendNotice}
            </p>
          ) : null}

          <div className="space-y-2">
            <Button
              type="submit"
              shape="pill"
              className="praxis-touch-target w-full font-semibold"
              disabled={busy || !email.trim() || !emailPassword}
              aria-busy={loadingKind === 'email' || undefined}
            >
              {loadingKind === 'email' ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  <span>Entrando…</span>
                </>
              ) : (
                'Entrar com e-mail'
              )}
            </Button>

            <Button
              type="button"
              variant="ghost"
              shape="pill"
              disabled={busy}
              onClick={() => {
                clearFeedback();
                setMode('default');
              }}
              className="praxis-touch-target w-full text-muted-foreground hover:bg-white/[0.05] hover:text-foreground"
            >
              <ArrowLeft className="h-4 w-4" aria-hidden="true" />
              <span>Outras formas de entrar</span>
            </Button>
          </div>
        </form>
      ) : (
        <>
          {hasExternalAuth ? (
            <div className="relative flex items-center py-0.5">
              <span className="h-px flex-1 bg-white/[0.08]" aria-hidden="true" />
              <span className="px-3 text-xs text-muted-foreground">ou com usuário e senha</span>
              <span className="h-px flex-1 bg-white/[0.08]" aria-hidden="true" />
            </div>
          ) : null}

          <form onSubmit={handlePasswordSubmit} className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="username" className="text-muted-foreground">
                Usuário
              </Label>
              <div className="relative">
                <User className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
                <Input
                  id="username"
                  type="text"
                  autoComplete="username"
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder="seu usuário"
                  aria-describedby="username-hint"
                  disabled={busy}
                  className="praxis-touch-target pl-10 text-base sm:text-sm"
                />
              </div>
              <p id="username-hint" className="text-xs text-muted-foreground">
                Sem convite, deixe em branco e entre só com a senha.
              </p>
            </div>

            <div className="space-y-2">
              <Label htmlFor="password" className="text-muted-foreground">
                Senha
              </Label>
              <div className="relative">
                <Lock className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
                <Input
                  id="password"
                  type="password"
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••"
                  disabled={busy}
                  className="praxis-touch-target pl-10 text-base sm:text-sm"
                />
              </div>
            </div>

            {error && errorSource !== 'google' ? (
              <Alert variant="destructive" className="space-y-2.5 text-left">
                <AlertDescription role="alert">{error}</AlertDescription>
                {canResendVerification ? (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    shape="pill"
                    disabled={resendLoading}
                    onClick={handleResendVerification}
                    className="min-h-11 w-full border-destructive/40 bg-background/70 text-foreground hover:bg-background"
                  >
                    {resendLoading ? 'Reenviando…' : 'Reenviar e-mail de confirmação'}
                  </Button>
                ) : null}
              </Alert>
            ) : null}

            {resendNotice && errorSource !== 'google' ? (
              <p role="status" aria-live="polite" className="text-center text-xs font-medium text-success-foreground">
                {resendNotice}
              </p>
            ) : null}

            <Button
              type="submit"
              shape="pill"
              className="praxis-touch-target w-full font-semibold"
              disabled={busy || !password.trim()}
              aria-busy={loadingKind === 'password' || undefined}
            >
              {loadingKind === 'password' ? 'Entrando…' : 'Entrar no Praxis'}
            </Button>
          </form>
        </>
      )}

      <div className="space-y-3 border-t border-white/[0.08] pt-5 text-center">
        <p className="text-xs text-muted-foreground">Ainda não tem conta?</p>
        <div className="flex flex-col gap-2">
          {demoEnabled ? (
            <Button
              type="button"
              variant="outline"
              shape="pill"
              disabled={demoLoading}
              aria-busy={demoLoading || undefined}
              onClick={() => triggerDemo('login')}
              className="praxis-touch-target w-full border-white/15 bg-white/[0.03] hover:bg-white/[0.07]"
            >
              {demoLoading ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  <span>Abrindo a demonstração…</span>
                </>
              ) : (
                'Experimentar sem cadastro'
              )}
            </Button>
          ) : null}

          <Button
            asChild
            variant={demoEnabled ? 'ghost' : 'outline'}
            shape="pill"
            className={`praxis-touch-target w-full ${
              demoEnabled
                ? 'text-primary hover:bg-white/[0.05] hover:text-primary'
                : 'border-white/15 bg-white/[0.03] hover:bg-white/[0.07]'
            }`}
          >
            <Link to="/pedir-acesso">Pedir convite</Link>
          </Button>
        </div>
        {demoError ? (
          <p role="status" aria-live="polite" className="text-xs text-destructive">
            {demoError}
          </p>
        ) : null}

        <nav
          aria-label="Documentos legais"
          className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1 pt-2 text-xs text-muted-foreground"
        >
          <Link
            to="/termos"
            className="inline-flex min-h-11 items-center px-2 transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            Termos de uso
          </Link>
          <span aria-hidden="true" className="text-white/20">·</span>
          <Link
            to="/privacidade"
            className="inline-flex min-h-11 items-center px-2 transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            Privacidade
          </Link>
        </nav>
      </div>
    </PublicPageShell>
  );
}
