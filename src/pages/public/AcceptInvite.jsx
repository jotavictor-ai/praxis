import React, { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { AlertCircle, ArrowRight, Eye, EyeOff, Loader2, LogOut } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { praxisApi } from '@/api/praxisClient';
import { useAuth } from '@/lib/AuthContext';
import { usePublicDemo } from '@/components/landing/usePublicDemo';
import PublicPageShell, { PublicBrandHeader } from './PublicPageShell';
import {
  formatInviteExpiry,
  mapAcceptInviteError,
  suggestUsername,
  validateAcceptInvite,
} from './publicForms';

export default function AcceptInvite() {
  const { token } = useParams();
  const navigate = useNavigate();
  const { isAuthenticated, acceptInvite, logout } = useAuth();
  const { demoEnabled, demoLoading, demoError, triggerDemo } = usePublicDemo();

  const [status, setStatus] = useState('checking'); // checking | valid | invalid | network_error
  const [expiresAt, setExpiresAt] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [username, setUsername] = useState('');
  const [usernameEdited, setUsernameEdited] = useState(false);
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [fieldErrors, setFieldErrors] = useState({});
  const [formError, setFormError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [signingOut, setSigningOut] = useState(false);

  const loadInvite = useCallback(async () => {
    if (!token) {
      setStatus('invalid');
      return;
    }
    setStatus('checking');
    try {
      const data = await praxisApi.auth.checkInvite(token);
      if (!data?.valid) {
        setStatus('invalid');
        return;
      }
      const hint = String(data.name_hint || '');
      setDisplayName(hint);
      setUsername(suggestUsername(hint));
      setUsernameEdited(false);
      setExpiresAt(data.expires_at || '');
      setStatus('valid');
    } catch (err) {
      if (err?.status === 404 || err?.body?.code === 'invite_invalid') {
        setStatus('invalid');
      } else {
        setStatus('network_error');
      }
    }
  }, [token]);

  useEffect(() => {
    if (isAuthenticated) return;
    loadInvite();
  }, [isAuthenticated, loadInvite]);

  const handleDisplayNameChange = (value) => {
    setDisplayName(value);
    if (!usernameEdited) {
      setUsername(suggestUsername(value));
    }
    if (fieldErrors.display_name) {
      setFieldErrors((prev) => ({ ...prev, display_name: undefined }));
    }
  };

  const handleUsernameChange = (value) => {
    setUsernameEdited(true);
    setUsername(value.toLowerCase());
    if (fieldErrors.username) {
      setFieldErrors((prev) => ({ ...prev, username: undefined }));
    }
  };

  const handleSignOutAndUseInvite = async () => {
    setSigningOut(true);
    try {
      await logout();
    } finally {
      window.location.reload();
    }
  };

  const handleSubmit = async (event) => {
    event.preventDefault();
    if (submitting) return;
    setFormError('');

    const validation = validateAcceptInvite({ displayName, username, password });
    if (Object.keys(validation).length > 0) {
      setFieldErrors(validation);
      return;
    }

    setFieldErrors({});
    setSubmitting(true);
    try {
      await acceptInvite(token, {
        display_name: displayName.trim(),
        username: username.trim().toLowerCase(),
        password,
      });
      navigate('/');
    } catch (err) {
      const mapped = mapAcceptInviteError(err);
      if (mapped.action === 'invalid_invite') {
        setStatus('invalid');
      } else if (mapped.field !== 'form') {
        setFieldErrors({ [mapped.field]: mapped.message });
      } else {
        setFormError(mapped.message);
      }
      setSubmitting(false);
    }
  };

  if (isAuthenticated) {
    return (
      <PublicPageShell>
        <PublicBrandHeader title="Você já está numa conta." />
        <div className="space-y-3">
          <Button asChild shape="pill" className="praxis-touch-target w-full font-semibold">
            <Link to="/">
              <span>Abrir o app</span>
              <ArrowRight className="h-4 w-4" aria-hidden />
            </Link>
          </Button>
          <Button
            type="button"
            variant="outline"
            shape="pill"
            disabled={signingOut}
            onClick={handleSignOutAndUseInvite}
            className="praxis-touch-target w-full border-white/15 bg-white/[0.03] hover:bg-white/[0.07]"
          >
            {signingOut ? (
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
            ) : (
              <LogOut className="h-4 w-4" aria-hidden />
            )}
            <span>Sair e usar o convite</span>
          </Button>
        </div>
      </PublicPageShell>
    );
  }

  if (status === 'checking') {
    return (
      <PublicPageShell maxWidth="max-w-sm">
        <div className="space-y-4 py-4 text-center">
          <p className="praxis-kicker text-primary">Praxis</p>
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl border border-primary/30 bg-primary/10">
            <Loader2 className="h-6 w-6 animate-spin text-primary" aria-hidden />
          </div>
          <h1 className="praxis-title text-xl font-semibold">Conferindo seu convite…</h1>
        </div>
      </PublicPageShell>
    );
  }

  if (status === 'network_error') {
    return (
      <PublicPageShell>
        <PublicBrandHeader
          title="Não deu para conferir o convite"
          description="Não deu para criar agora. Tente de novo."
        />
        <div className="space-y-3">
          <Button type="button" shape="pill" onClick={loadInvite} className="praxis-touch-target w-full font-semibold">
            Tentar de novo
          </Button>
          <div className="text-center">
            <Link
              to="/"
              className="inline-flex min-h-11 items-center px-3 text-sm text-primary underline-offset-4 hover:underline"
            >
              Voltar para o início
            </Link>
          </div>
        </div>
      </PublicPageShell>
    );
  }

  if (status === 'invalid') {
    return (
      <PublicPageShell>
        <div className="space-y-3 text-center">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl border border-warning/35 bg-warning/10">
            <AlertCircle className="h-6 w-6 text-warning-foreground" aria-hidden />
          </div>
          <h1 className="praxis-title text-2xl font-bold">Esse convite não vale mais</h1>
          <p className="text-sm leading-relaxed text-muted-foreground">
            Ele pode ter vencido ou já ter sido usado. Peça um novo para quem te convidou.
          </p>
        </div>

        <div className="space-y-3">
          {demoEnabled ? (
            <Button
              type="button"
              shape="pill"
              disabled={demoLoading}
              aria-busy={demoLoading || undefined}
              onClick={() => triggerDemo('invite-invalid')}
              className="praxis-touch-target w-full font-semibold"
            >
              {demoLoading ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
                  <span>Abrindo a demonstração…</span>
                </>
              ) : (
                'Experimentar a demonstração'
              )}
            </Button>
          ) : null}

          {demoError ? (
            <p role="status" aria-live="polite" className="text-center text-sm text-destructive">
              {demoError}
            </p>
          ) : null}

          <Button
            asChild
            variant="outline"
            shape="pill"
            className="praxis-touch-target w-full border-white/15 bg-white/[0.03] hover:bg-white/[0.07]"
          >
            <Link to="/">Voltar para o início</Link>
          </Button>
        </div>
      </PublicPageShell>
    );
  }

  const expiryText = formatInviteExpiry(expiresAt);

  return (
    <PublicPageShell>
      <PublicBrandHeader
        title="Você foi convidado para o Praxis"
        description="Crie seu acesso. Leva um minuto."
      />

      <form onSubmit={handleSubmit} noValidate className="space-y-4">
        <div className="space-y-2">
          <Label htmlFor="invite-display-name" className="text-muted-foreground">
            Como quer ser chamado?
          </Label>
          <Input
            id="invite-display-name"
            name="display_name"
            type="text"
            autoComplete="name"
            maxLength={60}
            value={displayName}
            onChange={(e) => handleDisplayNameChange(e.target.value)}
            aria-invalid={Boolean(fieldErrors.display_name)}
            aria-describedby={fieldErrors.display_name ? 'invite-display-name-error' : undefined}
            disabled={submitting}
            className="praxis-touch-target"
          />
          {fieldErrors.display_name ? (
            <p id="invite-display-name-error" role="alert" className="text-xs text-destructive">
              {fieldErrors.display_name}
            </p>
          ) : null}
        </div>

        <div className="space-y-2">
          <Label htmlFor="invite-username" className="text-muted-foreground">
            Usuário
          </Label>
          <Input
            id="invite-username"
            name="username"
            type="text"
            autoComplete="username"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            maxLength={32}
            value={username}
            onChange={(e) => handleUsernameChange(e.target.value)}
            aria-invalid={Boolean(fieldErrors.username)}
            aria-describedby={
              fieldErrors.username ? 'invite-username-error invite-username-hint' : 'invite-username-hint'
            }
            disabled={submitting}
            className="praxis-touch-target"
          />
          <p id="invite-username-hint" className="text-xs text-muted-foreground">
            Letras minúsculas, números, ponto ou hífen.
          </p>
          {fieldErrors.username ? (
            <p id="invite-username-error" role="alert" className="text-xs text-destructive">
              {fieldErrors.username}
            </p>
          ) : null}
        </div>

        <div className="space-y-2">
          <Label htmlFor="invite-password" className="text-muted-foreground">
            Senha
          </Label>
          <div className="relative">
            <Input
              id="invite-password"
              name="password"
              type={showPassword ? 'text' : 'password'}
              autoComplete="new-password"
              value={password}
              onChange={(e) => {
                setPassword(e.target.value);
                if (fieldErrors.password) {
                  setFieldErrors((prev) => ({ ...prev, password: undefined }));
                }
              }}
              aria-invalid={Boolean(fieldErrors.password)}
              aria-describedby={
                fieldErrors.password ? 'invite-password-error invite-password-hint' : 'invite-password-hint'
              }
              disabled={submitting}
              className="praxis-touch-target pr-12"
            />
            <button
              type="button"
              onClick={() => setShowPassword((prev) => !prev)}
              aria-label={showPassword ? 'Esconder senha' : 'Mostrar senha'}
              aria-pressed={showPassword}
              className="absolute right-0 top-1/2 flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-md text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              {showPassword ? <EyeOff className="h-4 w-4" aria-hidden /> : <Eye className="h-4 w-4" aria-hidden />}
            </button>
          </div>
          <p id="invite-password-hint" className="text-xs text-muted-foreground">
            Pelo menos 10 caracteres.
          </p>
          {fieldErrors.password ? (
            <p id="invite-password-error" role="alert" className="text-xs text-destructive">
              {fieldErrors.password}
            </p>
          ) : null}
        </div>

        {formError ? (
          <Alert variant="destructive" className="text-left">
            <AlertDescription role="status">{formError}</AlertDescription>
          </Alert>
        ) : null}

        <Button
          type="submit"
          shape="pill"
          disabled={submitting}
          aria-busy={submitting || undefined}
          className="praxis-touch-target w-full font-semibold"
        >
          {submitting ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
              <span>Criando…</span>
            </>
          ) : (
            'Criar meu acesso'
          )}
        </Button>

        {expiryText ? (
          <p className="text-center text-xs tabular-nums text-muted-foreground">
            O convite vale até {expiryText}.
          </p>
        ) : null}
      </form>
    </PublicPageShell>
  );
}
