import React, { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Lock, User } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Card, CardContent } from '@/components/ui/card';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { praxisApi } from '@/api/praxisClient';
import { PraxisCenteredShell } from '@/components/layout/PraxisPage';
import { readPendingIntent } from '@/lib/pendingIntent';

export default function Login({ onSuccess, sessionLost = false }) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [pending] = useState(() => (sessionLost ? readPendingIntent() : null));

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
    <PraxisCenteredShell>
      <div className="relative">
        <div className="pointer-events-none absolute -inset-x-3 -inset-y-6 -z-10 rounded-3xl sm:-inset-6 bg-[radial-gradient(circle_at_30%_15%,hsl(var(--primary)/0.14),transparent_55%),radial-gradient(circle_at_80%_90%,hsl(var(--ai)/0.14),transparent_55%)] blur-2xl" aria-hidden />
        <Card className="praxis-surface-elevated border-white/10 shadow-elev-3">
          <CardContent className="space-y-6 p-6 sm:p-8">
            <div className="space-y-3 text-center">
              <div className="mx-auto flex h-14 w-14 items-center justify-center overflow-hidden rounded-2xl border border-primary/30 bg-background/80 shadow-[0_0_24px_-6px_hsl(var(--ai)/0.35)]">
                <img src="/praxis-logo-112.png?v=8" alt="" width={40} height={40} className="h-9 w-9 object-contain" />
              </div>
              <p className="praxis-kicker text-primary">Praxis</p>
              <h1 className="praxis-title text-2xl font-bold">Entrar</h1>
              <p className="text-sm leading-relaxed text-muted-foreground">
                Acesso privado. A senha fica validada só no servidor, nunca no navegador.
              </p>
            </div>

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
                    placeholder="opcional (contas convidadas ou demo)"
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
          </CardContent>
        </Card>
      </div>
    </PraxisCenteredShell>
  );
}
