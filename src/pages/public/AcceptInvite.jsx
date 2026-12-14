import React, { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  AlertCircle,
  ArrowRight,
  Eye,
  EyeOff,
  Loader2,
  LogOut,
  MailCheck,
  RefreshCw,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { praxisApi } from '@/api/praxisClient';
import { useAuth } from '@/lib/AuthContext';
import { mapAuthApiError } from '@/lib/authErrors';
import {
  checkEmailVerification,
  createEmailAccount,
  resendEmailVerification,
  signInWithGoogle,
  signOut as signOutExternal,
} from '@/lib/firebaseAuth';
import { LEGAL_TERMS_VERSION } from '@/lib/legalDoc';
import { usePublicDemo } from '@/components/landing/usePublicDemo';
import GoogleMark from '@/components/auth/GoogleMark';
import TermsCheckbox from '@/components/auth/TermsCheckbox';
import PublicPageShell, { PublicBrandHeader } from './PublicPageShell';
import {
  formatInviteExpiry,
  mapAcceptInviteError,
  suggestUsername,
  validateAcceptInvite,
  validateAcceptInviteEmail,
} from './publicForms';

export default function AcceptInvite() {
  const { token } = useParams();
  const navigate = useNavigate();
  const { isAuthenticated, authConfig, acceptInvite, onLoginSuccess, logout } = useAuth();
  const { demoEnabled, demoLoading, demoError, triggerDemo } = usePublicDemo();

  const firebaseConfig = authConfig?.firebase || null;
  const hasExternalAuth = Boolean(firebaseConfig);
  const termsVersion = authConfig?.termsVersion || LEGAL_TERMS_VERSION;

  const [status, setStatus] = useState('checking'); // checking | valid | invalid | network_error
  const [expiresAt, setExpiresAt] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [termsAccepted, setTermsAccepted] = useState(false);

  // Modo quando o servidor habilita Google e e-mail: 'email' | 'password'.
  const [method, setMethod] = useState('email');

  // Campos de usuário e senha (legado / sempre disponível).
  const [username, setUsername] = useState('');
  const [usernameEdited, setUsernameEdited] = useState(false);
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  // Campos de e-mail e senha (entrada externa com confirmação de e-mail).
  const [email, setEmail] = useState('');
  const [emailPassword, setEmailPassword] = useState('');
  const [showEmailPassword, setShowEmailPassword] = useState(false);
  const [verificationPending, setVerificationPending] = useState(null); // null | { email }
  const [verifyNotice, setVerifyNotice] = useState('');
  const [resendLoading, setResendLoading] = useState(false);

  const [fieldErrors, setFieldErrors] = useState({});
  const [formError, setFormError] = useState('');
  const [googleError, setGoogleError] = useState('');
  const [submittingKind, setSubmittingKind] = useState(''); // '' | 'password' | 'google' | 'email' | 'verify'
  const [signingOut, setSigningOut] = useState(false);

  const busy = Boolean(submittingKind);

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

  const finishExternalInvite = async (idToken) => {
    const trimmedName = displayName.trim();
    const session = await praxisApi.auth.firebase({
      id_token: idToken,
      invite_token: token,
      accept_terms: { version: termsVersion },
      ...(trimmedName ? { display_name: trimmedName } : {}),
    });
    onLoginSuccess(session);
    navigate('/');
  };

  const handleExternalError = (err) => {
    if (err?.status === 404 && err?.body?.code === 'invite_invalid') {
      setVerificationPending(null);
      setStatus('invalid');
      return;
    }
    setFormError(mapAuthApiError(err).message);
  };

  const handleGoogleAccept = async () => {
    if (!firebaseConfig || !termsAccepted || busy) return;
    setFormError('');
    setGoogleError('');
    setFieldErrors({});
    setSubmittingKind('google');
    try {
      const result = await signInWithGoogle(firebaseConfig);
      await finishExternalInvite(result.idToken);
    } catch (err) {
      if (err?.status === 404 && err?.body?.code === 'invite_invalid') {
        setVerificationPending(null);
        setStatus('invalid');
      } else {
        setGoogleError(mapAuthApiError(err).message);
      }
      setSubmittingKind('');
    }
  };

  const handleEmailCreate = async (event) => {
    event.preventDefault();
    if (!firebaseConfig || !termsAccepted || busy) return;
    setFormError('');

    const validation = validateAcceptInviteEmail({
      displayName,
      email,
      password: emailPassword,
    });
    if (Object.keys(validation).length > 0) {
      setFieldErrors(validation);
      return;
    }

    setFieldErrors({});
    setSubmittingKind('email');
    try {
      const created = await createEmailAccount(firebaseConfig, email, emailPassword);
      if (created.emailVerified) {
        const checked = await checkEmailVerification(firebaseConfig);
        if (checked.verified && checked.idToken) {
          await finishExternalInvite(checked.idToken);
          return;
        }
      }
      setVerifyNotice('');
      setVerificationPending({ email: created.email || email.trim() });
      setSubmittingKind('');
    } catch (err) {
      handleExternalError(err);
      setSubmittingKind('');
    }
  };

  const handleCheckVerified = async () => {
    if (!firebaseConfig || busy) return;
    setFormError('');
    setVerifyNotice('');
    setSubmittingKind('verify');
    try {
      const result = await checkEmailVerification(firebaseConfig);
      if (!result.verified || !result.idToken) {
        setVerifyNotice(
          'Seu e-mail ainda não apareceu como confirmado. Abra o link que enviamos e tente de novo.',
        );
        setSubmittingKind('');
        return;
      }
      await finishExternalInvite(result.idToken);
    } catch (err) {
      handleExternalError(err);
      setSubmittingKind('');
    }
  };

  const handleResendVerification = async () => {
    if (!firebaseConfig || resendLoading || busy) return;
    setFormError('');
    setVerifyNotice('');
    setResendLoading(true);
    try {
      await resendEmailVerification(firebaseConfig);
      setVerifyNotice('E-mail reenviado. Confira sua caixa de entrada e a pasta de spam.');
    } catch (err) {
      setFormError(mapAuthApiError(err).message);
    } finally {
      setResendLoading(false);
    }
  };

  const handleChangeEmail = async () => {
    if (busy) return;
    await signOutExternal(firebaseConfig);
    setVerificationPending(null);
    setVerifyNotice('');
    setFormError('');
  };

  const handlePasswordSubmit = async (event) => {
    event.preventDefault();
    if (!termsAccepted || busy) return;
    setFormError('');

    const validation = validateAcceptInvite({ displayName, username, password });
    if (Object.keys(validation).length > 0) {
      setFieldErrors(validation);
      return;
    }

    setFieldErrors({});
    setSubmittingKind('password');
    try {
      await acceptInvite(token, {
        display_name: displayName.trim(),
        username: username.trim().toLowerCase(),
        password,
        accept_terms: { version: termsVersion },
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
      setSubmittingKind('');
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
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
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
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            ) : (
              <LogOut className="h-4 w-4" aria-hidden="true" />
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
            <Loader2 className="h-6 w-6 animate-spin text-primary" aria-hidden="true" />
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
            <AlertCircle className="h-6 w-6 text-warning-foreground" aria-hidden="true" />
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
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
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

  if (verificationPending) {
    return (
      <PublicPageShell>
        <div className="space-y-3 text-center">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl border border-primary/30 bg-primary/10 text-primary">
            <MailCheck className="h-6 w-6" aria-hidden="true" />
          </div>
          <p className="praxis-kicker text-primary">Praxis</p>
          <h1 className="praxis-title text-2xl font-bold">Confira seu e-mail</h1>
          <p className="text-sm leading-relaxed text-muted-foreground [overflow-wrap:anywhere]">
            Enviamos um link de confirmação para{' '}
            <strong className="font-medium text-foreground">{verificationPending.email}</strong>.
            Abra o link no seu e-mail e volte aqui para liberar o acesso.
          </p>
        </div>

        {verifyNotice ? (
          <Alert className="border-warning/35 bg-warning/[0.08] text-left">
            <AlertDescription role="status" className="text-warning-foreground">
              {verifyNotice}
            </AlertDescription>
          </Alert>
        ) : null}

        {formError ? (
          <Alert variant="destructive" className="text-left">
            <AlertDescription role="alert">{formError}</AlertDescription>
          </Alert>
        ) : null}

        <div className="space-y-2.5">
          <Button
            type="button"
            shape="pill"
            disabled={busy}
            aria-busy={submittingKind === 'verify' || undefined}
            onClick={handleCheckVerified}
            className="praxis-touch-target w-full font-semibold"
          >
            {submittingKind === 'verify' ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                <span>Conferindo confirmação…</span>
              </>
            ) : (
              'Já confirmei'
            )}
          </Button>

          <Button
            type="button"
            variant="outline"
            shape="pill"
            disabled={busy || resendLoading}
            onClick={handleResendVerification}
            className="praxis-touch-target w-full border-white/15 bg-white/[0.03] hover:bg-white/[0.07]"
          >
            {resendLoading ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                <span>Reenviando…</span>
              </>
            ) : (
              <>
                <RefreshCw className="h-4 w-4" aria-hidden="true" />
                <span>Reenviar e-mail</span>
              </>
            )}
          </Button>

          <Button
            type="button"
            variant="ghost"
            shape="pill"
            disabled={busy}
            onClick={handleChangeEmail}
            className="praxis-touch-target w-full text-muted-foreground hover:bg-white/[0.05] hover:text-foreground"
          >
            Usar outro e-mail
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

      {hasExternalAuth ? (
        <div className="space-y-5">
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
              disabled={busy}
              className="praxis-touch-target text-base sm:text-sm"
            />
            {fieldErrors.display_name ? (
              <p id="invite-display-name-error" role="alert" className="text-xs text-destructive">
                {fieldErrors.display_name}
              </p>
            ) : null}
          </div>

          <TermsCheckbox
            id="invite-accept-terms"
            checked={termsAccepted}
            onCheckedChange={setTermsAccepted}
            disabled={busy}
          />

          <Button
            type="button"
            shape="pill"
            disabled={busy || !termsAccepted}
            aria-busy={submittingKind === 'google' || undefined}
            onClick={handleGoogleAccept}
            className="praxis-touch-target w-full border border-white/20 bg-white font-medium text-[#1f1f1f] shadow-sm hover:bg-white/90 focus-visible:ring-2 focus-visible:ring-primary"
          >
            {submittingKind === 'google' ? (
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

          {googleError ? (
            <Alert variant="destructive" className="text-left">
              <AlertDescription role="alert">{googleError}</AlertDescription>
            </Alert>
          ) : null}

          <div className="relative flex items-center">
            <span className="h-px flex-1 bg-white/[0.08]" aria-hidden="true" />
            <span className="px-3 text-xs text-muted-foreground">ou crie com</span>
            <span className="h-px flex-1 bg-white/[0.08]" aria-hidden="true" />
          </div>

          <div
            role="group"
            aria-label="Escolha como criar o acesso"
            className="grid grid-cols-2 gap-1.5 rounded-full border border-white/[0.08] bg-background/50 p-1"
          >
            <button
              type="button"
              aria-pressed={method === 'email'}
              disabled={busy}
              onClick={() => {
                setMethod('email');
                setFieldErrors({});
                setFormError('');
              }}
              className={`min-h-11 rounded-full px-3 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:text-sm ${
                method === 'email'
                  ? 'bg-primary/15 text-primary ring-1 ring-primary/35'
                  : 'text-muted-foreground hover:text-foreground'
              }`}
            >
              E-mail
            </button>
            <button
              type="button"
              aria-pressed={method === 'password'}
              disabled={busy}
              onClick={() => {
                setMethod('password');
                setFieldErrors({});
                setFormError('');
              }}
              className={`min-h-11 rounded-full px-3 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:text-sm ${
                method === 'password'
                  ? 'bg-primary/15 text-primary ring-1 ring-primary/35'
                  : 'text-muted-foreground hover:text-foreground'
              }`}
            >
              Usuário e senha
            </button>
          </div>

          {method === 'email' ? (
            <form onSubmit={handleEmailCreate} noValidate className="space-y-4">
              <div className="space-y-2">
                <Label htmlFor="invite-email" className="text-muted-foreground">
                  E-mail
                </Label>
                <Input
                  id="invite-email"
                  name="email"
                  type="email"
                  inputMode="email"
                  autoComplete="email"
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  value={email}
                  onChange={(e) => {
                    setEmail(e.target.value);
                    if (fieldErrors.email) setFieldErrors((prev) => ({ ...prev, email: undefined }));
                  }}
                  placeholder="voce@exemplo.com"
                  aria-invalid={Boolean(fieldErrors.email)}
                  aria-describedby={fieldErrors.email ? 'invite-email-error' : undefined}
                  disabled={busy}
                  className="praxis-touch-target text-base sm:text-sm"
                />
                {fieldErrors.email ? (
                  <p id="invite-email-error" role="alert" className="text-xs text-destructive">
                    {fieldErrors.email}
                  </p>
                ) : null}
              </div>

              <div className="space-y-2">
                <Label htmlFor="invite-email-password" className="text-muted-foreground">
                  Senha
                </Label>
                <div className="relative">
                  <Input
                    id="invite-email-password"
                    name="email_password"
                    type={showEmailPassword ? 'text' : 'password'}
                    autoComplete="new-password"
                    value={emailPassword}
                    onChange={(e) => {
                      setEmailPassword(e.target.value);
                      if (fieldErrors.email_password) {
                        setFieldErrors((prev) => ({ ...prev, email_password: undefined }));
                      }
                    }}
                    aria-invalid={Boolean(fieldErrors.email_password)}
                    aria-describedby={
                      fieldErrors.email_password ? 'invite-email-password-error invite-email-password-hint' : 'invite-email-password-hint'
                    }
                    disabled={busy}
                    className="praxis-touch-target pr-12 text-base sm:text-sm"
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
                <p id="invite-email-password-hint" className="text-xs text-muted-foreground">
                  Pelo menos 8 caracteres. Você vai confirmar esse e-mail antes de entrar.
                </p>
                {fieldErrors.email_password ? (
                  <p id="invite-email-password-error" role="alert" className="text-xs text-destructive">
                    {fieldErrors.email_password}
                  </p>
                ) : null}
              </div>

              {formError ? (
                <Alert variant="destructive" className="text-left">
                  <AlertDescription role="alert">{formError}</AlertDescription>
                </Alert>
              ) : null}

              <Button
                type="submit"
                shape="pill"
                disabled={busy || !termsAccepted}
                aria-busy={submittingKind === 'email' || undefined}
                className="praxis-touch-target w-full font-semibold"
              >
                {submittingKind === 'email' ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                    <span>Criando…</span>
                  </>
                ) : (
                  'Criar conta com e-mail'
                )}
              </Button>
            </form>
          ) : (
            <form onSubmit={handlePasswordSubmit} noValidate className="space-y-4">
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
                  disabled={busy}
                  className="praxis-touch-target text-base sm:text-sm"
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
                    disabled={busy}
                    className="praxis-touch-target pr-12 text-base sm:text-sm"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((prev) => !prev)}
                    aria-label={showPassword ? 'Esconder senha' : 'Mostrar senha'}
                    aria-pressed={showPassword}
                    className="absolute right-0 top-1/2 flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-md text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    {showPassword ? <EyeOff className="h-4 w-4" aria-hidden="true" /> : <Eye className="h-4 w-4" aria-hidden="true" />}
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
                  <AlertDescription role="alert">{formError}</AlertDescription>
                </Alert>
              ) : null}

              <Button
                type="submit"
                shape="pill"
                disabled={busy || !termsAccepted}
                aria-busy={submittingKind === 'password' || undefined}
                className="praxis-touch-target w-full font-semibold"
              >
                {submittingKind === 'password' ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                    <span>Criando…</span>
                  </>
                ) : (
                  'Criar meu acesso'
                )}
              </Button>
            </form>
          )}

          {expiryText ? (
            <p className="text-center text-xs tabular-nums text-muted-foreground">
              O convite vale até {expiryText}.
            </p>
          ) : null}
        </div>
      ) : (
        <form onSubmit={handlePasswordSubmit} noValidate className="space-y-4">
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
              disabled={busy}
              className="praxis-touch-target text-base sm:text-sm"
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
              disabled={busy}
              className="praxis-touch-target text-base sm:text-sm"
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
                disabled={busy}
                className="praxis-touch-target pr-12 text-base sm:text-sm"
              />
              <button
                type="button"
                onClick={() => setShowPassword((prev) => !prev)}
                aria-label={showPassword ? 'Esconder senha' : 'Mostrar senha'}
                aria-pressed={showPassword}
                className="absolute right-0 top-1/2 flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-md text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                {showPassword ? <EyeOff className="h-4 w-4" aria-hidden="true" /> : <Eye className="h-4 w-4" aria-hidden="true" />}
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

          <TermsCheckbox
            id="invite-accept-terms"
            checked={termsAccepted}
            onCheckedChange={setTermsAccepted}
            disabled={busy}
          />

          {formError ? (
            <Alert variant="destructive" className="text-left">
              <AlertDescription role="status">{formError}</AlertDescription>
            </Alert>
          ) : null}

          <Button
            type="submit"
            shape="pill"
            disabled={busy || !termsAccepted}
            aria-busy={submittingKind === 'password' || undefined}
            className="praxis-touch-target w-full font-semibold"
          >
            {submittingKind === 'password' ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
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
      )}
    </PublicPageShell>
  );
}
