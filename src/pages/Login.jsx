import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { toast } from 'sonner';
import { Loader2, Lock, User } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { praxisApi } from '@/api/praxisClient';
import { readPendingIntent } from '@/lib/pendingIntent';
import { usePublicDemo } from '@/components/landing/usePublicDemo';
import PublicPageShell, { PublicBrandHeader } from '@/pages/public/PublicPageShell';

export default function Login({ onSuccess, sessionLost = false }) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [pending] = useState(() => (sessionLost ? readPendingIntent() : null));
  const { demoEnabled, demoLoading, demoError, triggerDemo } = usePublicDemo();

  // Os erros genéricos das chamadas que estavam no ar perdem o sentido: o aviso é este.
  useEffect(() => {
    if (!sessionLost) return undefined;
    toast.dismiss();
    const timer = setTimeout(() => toast.dismiss(), 1500);
    return () => clearTimeout(timer);
  }, [sessionLost]);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    const pwd = password.trim();
    if (!pwd) return;
    setLoading(true);
    try {
      const session = await praxisApi.auth.login(pwd, username);
      onSuccess?.(session);
    } catch (err) {
      const msg = err?.message || '';
      const status = err?.status;
      if (msg.includes('503') || status === 503) {
        setError('Login ainda não configurado no servidor. Defina PRAXIS_APP_PASSWORD na VPS.');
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
      setLoading(false);
    }
  };

  return (
    <PublicPageShell>
      <PublicBrandHeader
        title="Entrar"
        description="Use o usuário e a senha que você criou pelo convite."
      />

      {sessionLost ? (
        <Alert className="border-warning/35 bg-warning/[0.08] text-left" data-testid="session-lost-notice">
          <AlertDescription role="status" className="text-warning-foreground">
            Sua sessão terminou. Entre de novo para continuar de onde parou.
            {pending?.title ? ` A tarefa "${pending.title}" ainda não foi alterada.` : ''}
          </AlertDescription>
        </Alert>
      ) : null}

      <form onSubmit={handleSubmit} className="space-y-4">
        <div className="space-y-2">
          <Label htmlFor="username" className="text-muted-foreground">
            Usuário
          </Label>
          <div className="relative">
            <User className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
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
              disabled={loading}
              className="praxis-touch-target pl-10"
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
            <Lock className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
            <Input
              id="password"
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="••••••••"
              disabled={loading}
              className="praxis-touch-target pl-10"
            />
          </div>
        </div>

        {error ? (
          <Alert variant="destructive" className="text-left">
            <AlertDescription role="alert">{error}</AlertDescription>
          </Alert>
        ) : null}

        <Button
          type="submit"
          shape="pill"
          className="praxis-touch-target w-full font-semibold"
          disabled={loading || !password.trim()}
        >
          {loading ? 'Entrando…' : 'Entrar no Praxis'}
        </Button>
      </form>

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
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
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
      </div>
    </PublicPageShell>
  );
}
