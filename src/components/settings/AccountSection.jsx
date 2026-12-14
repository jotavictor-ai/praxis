import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  Check,
  Download,
  KeyRound,
  Loader2,
  Lock,
  Mail,
  ShieldAlert,
  Trash2,
  Unlink2,
} from 'lucide-react';
import { praxisApi } from '@/api/praxisClient';
import { useAuth } from '@/lib/AuthContext';
import { mapAuthApiError } from '@/lib/authErrors';
import {
  deleteFirebaseUser,
  reauthEmail,
  reauthGoogle,
  signInWithGoogle,
  signOut as signOutExternal,
} from '@/lib/firebaseAuth';
import { isDemoUser } from '@/lib/demoUser';
import { buildSectionRead } from '@/lib/readState';
import { formatBytes } from '@/lib/voiceCaptureLimits';
import { SectionHeading } from '@/components/layout/PraxisPage';
import { SectionRead } from '@/components/shared/SectionRead';
import { StatusBadge } from '@/components/shared/StatusBadge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Alert, AlertDescription } from '@/components/ui/alert';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import GoogleMark from '@/components/auth/GoogleMark';
import DataExportCard, { baixarDados } from './DataExportCard';

const IDENTITIES_KEY = ['auth', 'identities'];

function providerLabel(identity) {
  if (!identity) return 'Google';
  return identity.sign_in_provider === 'password' ? 'E-mail e senha' : 'Google';
}

function LinkGoogleDialog({ open, onOpenChange, firebaseConfig, onLinked }) {
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) {
      setPassword('');
      setError('');
      setBusy(false);
    }
  }, [open]);

  const handleSubmit = async (event) => {
    event.preventDefault();
    if (!firebaseConfig || !password.trim() || busy) return;
    setError('');
    setBusy(true);
    try {
      const result = await signInWithGoogle(firebaseConfig);
      await praxisApi.auth.linkFirebase(result.idToken, password);
      onLinked();
      onOpenChange(false);
    } catch (err) {
      setError(mapAuthApiError(err, { context: 'password_reauth' }).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!busy) onOpenChange(next); }}>
      <DialogContent
        data-testid="link-google-dialog"
        className="max-h-[90dvh] max-w-[calc(100vw-2rem)] overflow-y-auto rounded-2xl border-white/10 sm:max-w-md"
      >
        <DialogHeader>
          <DialogTitle>Entrar também com Google</DialogTitle>
          <DialogDescription>
            Confirme sua senha atual da Praxis e escolha sua conta Google na janela seguinte. As outras sessões abertas serão encerradas.
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="link-google-password" className="text-muted-foreground">
              Sua senha atual
            </Label>
            <Input
              id="link-google-password"
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="••••••••"
              disabled={busy}
              className="h-11 bg-secondary/50 text-base sm:text-sm"
            />
          </div>

          {error ? (
            <Alert variant="destructive" className="text-left">
              <AlertDescription role="alert">{error}</AlertDescription>
            </Alert>
          ) : null}

          <DialogFooter className="gap-2 sm:gap-2">
            <Button
              type="button"
              variant="outline"
              shape="pill"
              disabled={busy}
              onClick={() => onOpenChange(false)}
              className="min-h-11"
            >
              Cancelar
            </Button>
            <Button
              type="submit"
              shape="pill"
              disabled={busy || !password.trim()}
              aria-busy={busy || undefined}
              className="min-h-11 border border-white/20 bg-white font-medium text-[#1f1f1f] hover:bg-white/90"
            >
              {busy ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin text-[#1f1f1f]" aria-hidden="true" />
                  <span>Ligando…</span>
                </>
              ) : (
                <>
                  <GoogleMark className="h-4 w-4 shrink-0" />
                  <span>Continuar com Google</span>
                </>
              )}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function UnlinkIdentityDialog({ open, onOpenChange, identity, onUnlinked }) {
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) {
      setPassword('');
      setError('');
      setBusy(false);
    }
  }, [open]);

  const label = providerLabel(identity);

  const handleSubmit = async (event) => {
    event.preventDefault();
    if (!password.trim() || busy) return;
    setError('');
    setBusy(true);
    try {
      await praxisApi.auth.unlinkFirebase(password);
      onUnlinked();
      onOpenChange(false);
    } catch (err) {
      setError(mapAuthApiError(err, { context: 'password_reauth' }).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!busy) onOpenChange(next); }}>
      <DialogContent
        data-testid="unlink-google-dialog"
        className="max-h-[90dvh] max-w-[calc(100vw-2rem)] overflow-y-auto rounded-2xl border-white/10 sm:max-w-md"
      >
        <DialogHeader>
          <DialogTitle>Desligar {label} da sua conta?</DialogTitle>
          <DialogDescription>
            Você continuará entrando com seu usuário e senha. Por segurança, todas as outras sessões abertas serão encerradas.
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="unlink-identity-password" className="text-muted-foreground">
              Sua senha atual
            </Label>
            <Input
              id="unlink-identity-password"
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="••••••••"
              disabled={busy}
              className="h-11 bg-secondary/50 text-base sm:text-sm"
            />
          </div>

          {error ? (
            <Alert variant="destructive" className="text-left">
              <AlertDescription role="alert">{error}</AlertDescription>
            </Alert>
          ) : null}

          <DialogFooter className="gap-2 sm:gap-2">
            <Button
              type="button"
              variant="outline"
              shape="pill"
              disabled={busy}
              onClick={() => onOpenChange(false)}
              className="min-h-11"
            >
              Cancelar
            </Button>
            <Button
              type="submit"
              variant="destructive"
              shape="pill"
              disabled={busy || !password.trim()}
              aria-busy={busy || undefined}
              className="min-h-11 font-semibold"
            >
              {busy ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  <span>Desligando…</span>
                </>
              ) : (
                `Desligar ${label}`
              )}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function DeleteAccountDialog({
  open,
  onOpenChange,
  passwordLogin,
  firebaseIdentity,
  firebaseConfig,
  onFinished,
}) {
  const defaultReauthMode = passwordLogin
    ? 'password'
    : firebaseIdentity?.sign_in_provider === 'password'
      ? 'email'
      : 'google';

  const [step, setStep] = useState(1); // 1 exportar | 2 o que some | 3 reauth | 4 EXCLUIR | 5 resultado
  const [reauthMode, setReauthMode] = useState(defaultReauthMode);
  const [reauthPassword, setReauthPassword] = useState('');
  const [reauthEmailInput, setReauthEmailInput] = useState('');
  const [reauthEmailPassword, setReauthEmailPassword] = useState('');
  const [reauthIdToken, setReauthIdToken] = useState('');
  const [reauthBusy, setReauthBusy] = useState(false);
  const [reauthError, setReauthError] = useState('');
  const [confirmWord, setConfirmWord] = useState('');
  const [deleteError, setDeleteError] = useState('');
  const [deleteErrorCode, setDeleteErrorCode] = useState('');
  const [deleting, setDeleting] = useState(false);
  const [resultInfo, setResultInfo] = useState(null);

  const exportMutation = useMutation({ mutationFn: baixarDados });

  useEffect(() => {
    if (open) {
      setStep(1);
      setReauthMode(defaultReauthMode);
      setReauthPassword('');
      setReauthEmailInput('');
      setReauthEmailPassword('');
      setReauthIdToken('');
      setReauthBusy(false);
      setReauthError('');
      setConfirmWord('');
      setDeleteError('');
      setDeleteErrorCode('');
      setDeleting(false);
      setResultInfo(null);
      exportMutation.reset();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, defaultReauthMode]);

  const canUseGoogleReauth = Boolean(
    firebaseConfig && firebaseIdentity?.sign_in_provider === 'google.com',
  );

  const handleGoogleReauth = async () => {
    if (!firebaseConfig || reauthBusy) return;
    setReauthError('');
    setReauthBusy(true);
    try {
      const res = await reauthGoogle(firebaseConfig);
      setReauthIdToken(res.idToken);
    } catch (err) {
      setReauthError(mapAuthApiError(err).message);
    } finally {
      setReauthBusy(false);
    }
  };

  const handleEmailReauth = async (event) => {
    event.preventDefault();
    if (!firebaseConfig || reauthBusy || !reauthEmailInput.trim() || !reauthEmailPassword) return;
    setReauthError('');
    setReauthBusy(true);
    try {
      const res = await reauthEmail(firebaseConfig, reauthEmailInput, reauthEmailPassword);
      setReauthIdToken(res.idToken);
    } catch (err) {
      setReauthError(mapAuthApiError(err).message);
    } finally {
      setReauthBusy(false);
    }
  };

  const reauthReady = reauthMode === 'password'
    ? Boolean(reauthPassword.trim())
    : Boolean(reauthIdToken);

  const handleConfirmDelete = async (event) => {
    event.preventDefault();
    if (deleting || confirmWord.trim() !== 'EXCLUIR') return;
    setDeleteError('');
    setDeleteErrorCode('');
    setDeleting(true);
    try {
      const payload = reauthMode === 'password'
        ? { confirm: 'EXCLUIR', password: reauthPassword }
        : { confirm: 'EXCLUIR', id_token: reauthIdToken };
      const res = await praxisApi.auth.deleteAccount(payload);
      if (res?.firebase_delete && firebaseConfig) {
        await deleteFirebaseUser(firebaseConfig);
      } else if (firebaseConfig) {
        await signOutExternal(firebaseConfig);
      }
      setResultInfo({ filesPending: Boolean(res?.files_pending) });
      setStep(5);
    } catch (err) {
      const mapped = mapAuthApiError(err, {
        context: reauthMode === 'password' ? 'password_reauth' : 'delete',
      });
      setDeleteError(mapped.message);
      setDeleteErrorCode(mapped.code);
    } finally {
      setDeleting(false);
    }
  };

  const handleDialogOpenChange = (next) => {
    if (deleting || reauthBusy) return;
    if (step === 5) {
      onFinished();
      return;
    }
    onOpenChange(next);
  };

  return (
    <Dialog open={open} onOpenChange={handleDialogOpenChange}>
      <DialogContent
        data-testid="delete-account-dialog"
        onEscapeKeyDown={(e) => {
          if (step === 5 || deleting) e.preventDefault();
        }}
        onPointerDownOutside={(e) => {
          if (step === 5 || deleting) e.preventDefault();
        }}
        className="max-h-[90dvh] max-w-[calc(100vw-2rem)] overflow-y-auto rounded-2xl border-white/10 sm:max-w-lg"
      >
        {step < 5 ? (
          <p className="text-xs font-medium tabular-nums text-muted-foreground">
            Etapa {step} de 4
          </p>
        ) : null}

        {step === 1 ? (
          <>
            <DialogHeader>
              <DialogTitle>Quer exportar seus dados antes?</DialogTitle>
              <DialogDescription>
                Baixe uma cópia em JSON se quiser guardar seus registros. Depois da exclusão, não é possível recuperar a conta.
              </DialogDescription>
            </DialogHeader>

            <div className="space-y-3 rounded-xl border border-white/[0.08] bg-card/70 p-4">
              <Button
                type="button"
                variant="outline"
                shape="pill"
                disabled={exportMutation.isPending}
                onClick={() => exportMutation.mutate()}
                className="min-h-11 w-full sm:w-auto"
              >
                {exportMutation.isPending ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                    <span>Preparando arquivo…</span>
                  </>
                ) : (
                  <>
                    <Download className="h-4 w-4" aria-hidden="true" />
                    <span>Baixar cópia em JSON</span>
                  </>
                )}
              </Button>

              {exportMutation.isError ? (
                <p role="alert" className="text-xs text-warning-foreground">
                  Não foi possível exportar agora. Você pode tentar de novo ou continuar.
                </p>
              ) : null}

              {exportMutation.isSuccess ? (
                <p role="status" className="text-xs font-medium text-success-foreground">
                  Download iniciado ({formatBytes(exportMutation.data).replace('.', ',')}).
                </p>
              ) : null}
            </div>

            <DialogFooter className="gap-2 sm:gap-2">
              <Button type="button" variant="outline" shape="pill" className="min-h-11" onClick={() => onOpenChange(false)}>
                Cancelar
              </Button>
              <Button type="button" shape="pill" className="min-h-11 font-semibold" onClick={() => setStep(2)}>
                Continuar
              </Button>
            </DialogFooter>
          </>
        ) : null}

        {step === 2 ? (
          <>
            <DialogHeader>
              <DialogTitle>O que some e o que fica</DialogTitle>
              <DialogDescription>
                Confira exatamente o que acontece ao confirmar a exclusão da sua conta.
              </DialogDescription>
            </DialogHeader>

            <ul className="space-y-2.5 rounded-xl border border-white/[0.08] bg-card/70 p-4 text-sm leading-relaxed text-secondary-foreground">
              <li>
                <strong className="font-semibold text-foreground">Apagado agora:</strong>{' '}
                seu perfil, tarefas, hábitos, finanças, metas, notas, áudios enviados, sessões e conexões de IA.
              </li>
              <li>
                <strong className="font-semibold text-foreground">Cópias de segurança da conta:</strong>{' '}
                removidas junto com a exclusão. Se um backup estiver em andamento, a remoção termina automaticamente em seguida.
              </li>
              <li>
                <strong className="font-semibold text-foreground">Cópias do banco principal:</strong>{' '}
                dados de cadastro podem ficar por até 12 meses nas cópias do banco principal, fora do alcance da exclusão imediata.
              </li>
              <li>
                <strong className="font-semibold text-foreground">Recibo sem dado pessoal:</strong>{' '}
                guardamos apenas um registro anônimo confirmando a exclusão.
              </li>
            </ul>

            <DialogFooter className="gap-2 sm:gap-2">
              <Button type="button" variant="outline" shape="pill" className="min-h-11" onClick={() => setStep(1)}>
                Voltar
              </Button>
              <Button type="button" shape="pill" className="min-h-11 font-semibold" onClick={() => setStep(3)}>
                Entendi, continuar
              </Button>
            </DialogFooter>
          </>
        ) : null}

        {step === 3 ? (
          <>
            <DialogHeader>
              <DialogTitle>Confirme que é você</DialogTitle>
              <DialogDescription>
                Por segurança, confirme sua identidade antes de seguir para a exclusão definitiva.
              </DialogDescription>
            </DialogHeader>

            {reauthMode === 'password' ? (
              <div className="space-y-3">
                <div className="space-y-2">
                  <Label htmlFor="delete-reauth-password" className="text-muted-foreground">
                    Sua senha atual
                  </Label>
                  <Input
                    id="delete-reauth-password"
                    type="password"
                    autoComplete="current-password"
                    value={reauthPassword}
                    onChange={(e) => {
                      setReauthPassword(e.target.value);
                      setReauthError('');
                    }}
                    placeholder="••••••••"
                    className="h-11 bg-secondary/50 text-base sm:text-sm"
                  />
                </div>
                {canUseGoogleReauth ? (
                  <button
                    type="button"
                    onClick={() => {
                      setReauthMode('google');
                      setReauthPassword('');
                      setReauthError('');
                    }}
                    className="inline-flex min-h-11 items-center text-xs font-medium text-primary underline-offset-4 hover:underline"
                  >
                    Ou confirmar com Google
                  </button>
                ) : null}
              </div>
            ) : null}

            {reauthMode === 'google' ? (
              <div className="space-y-3">
                {reauthIdToken ? (
                  <div
                    role="status"
                    className="flex items-center gap-2 rounded-xl border border-success/35 bg-success/10 px-3.5 py-3 text-sm font-medium text-success-foreground"
                  >
                    <Check className="h-4 w-4 shrink-0" aria-hidden="true" />
                    <span>Conta Google confirmada.</span>
                  </div>
                ) : (
                  <Button
                    type="button"
                    shape="pill"
                    disabled={reauthBusy || !firebaseConfig}
                    aria-busy={reauthBusy || undefined}
                    onClick={handleGoogleReauth}
                    className="min-h-11 w-full border border-white/20 bg-white font-medium text-[#1f1f1f] hover:bg-white/90"
                  >
                    {reauthBusy ? (
                      <>
                        <Loader2 className="h-4 w-4 animate-spin text-[#1f1f1f]" aria-hidden="true" />
                        <span>Confirmando com Google…</span>
                      </>
                    ) : (
                      <>
                        <GoogleMark className="h-4 w-4 shrink-0" />
                        <span>Confirmar com Google</span>
                      </>
                    )}
                  </Button>
                )}
                {passwordLogin ? (
                  <button
                    type="button"
                    onClick={() => {
                      setReauthMode('password');
                      setReauthIdToken('');
                      setReauthError('');
                    }}
                    className="inline-flex min-h-11 items-center text-xs font-medium text-primary underline-offset-4 hover:underline"
                  >
                    Ou confirmar com senha
                  </button>
                ) : null}
              </div>
            ) : null}

            {reauthMode === 'email' ? (
              <form onSubmit={handleEmailReauth} className="space-y-3">
                {reauthIdToken ? (
                  <div
                    role="status"
                    className="flex items-center gap-2 rounded-xl border border-success/35 bg-success/10 px-3.5 py-3 text-sm font-medium text-success-foreground"
                  >
                    <Check className="h-4 w-4 shrink-0" aria-hidden="true" />
                    <span>Identidade confirmada.</span>
                  </div>
                ) : (
                  <>
                    <div className="space-y-2">
                      <Label htmlFor="delete-reauth-email" className="text-muted-foreground">
                        E-mail da conta
                      </Label>
                      <Input
                        id="delete-reauth-email"
                        type="email"
                        inputMode="email"
                        autoComplete="email"
                        value={reauthEmailInput}
                        onChange={(e) => setReauthEmailInput(e.target.value)}
                        placeholder="voce@exemplo.com"
                        disabled={reauthBusy}
                        className="h-11 bg-secondary/50 text-base sm:text-sm"
                      />
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="delete-reauth-email-password" className="text-muted-foreground">
                        Senha
                      </Label>
                      <Input
                        id="delete-reauth-email-password"
                        type="password"
                        autoComplete="current-password"
                        value={reauthEmailPassword}
                        onChange={(e) => setReauthEmailPassword(e.target.value)}
                        placeholder="••••••••"
                        disabled={reauthBusy}
                        className="h-11 bg-secondary/50 text-base sm:text-sm"
                      />
                    </div>
                    <Button
                      type="submit"
                      variant="outline"
                      shape="pill"
                      disabled={reauthBusy || !reauthEmailInput.trim() || !reauthEmailPassword}
                      className="min-h-11 w-full"
                    >
                      {reauthBusy ? 'Confirmando…' : 'Confirmar e-mail e senha'}
                    </Button>
                  </>
                )}
              </form>
            ) : null}

            {reauthError ? (
              <Alert variant="destructive" className="text-left">
                <AlertDescription role="alert">{reauthError}</AlertDescription>
              </Alert>
            ) : null}

            <DialogFooter className="gap-2 sm:gap-2">
              <Button type="button" variant="outline" shape="pill" className="min-h-11" onClick={() => setStep(2)}>
                Voltar
              </Button>
              <Button
                type="button"
                shape="pill"
                className="min-h-11 font-semibold"
                disabled={!reauthReady || reauthBusy}
                onClick={() => {
                  setDeleteError('');
                  setDeleteErrorCode('');
                  setStep(4);
                }}
              >
                Continuar
              </Button>
            </DialogFooter>
          </>
        ) : null}

        {step === 4 ? (
          <form onSubmit={handleConfirmDelete} className="space-y-4">
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2 text-destructive">
                <AlertTriangle className="h-5 w-5 shrink-0" aria-hidden="true" />
                <span>Confirmação final</span>
              </DialogTitle>
              <DialogDescription>
                Essa ação não pode ser desfeita. Digite <strong className="font-semibold text-foreground">EXCLUIR</strong> em letras maiúsculas para apagar sua conta.
              </DialogDescription>
            </DialogHeader>

            <div className="space-y-2">
              <Label htmlFor="delete-confirm-word" className="text-muted-foreground">
                Digite EXCLUIR para confirmar
              </Label>
              <Input
                id="delete-confirm-word"
                type="text"
                autoComplete="off"
                spellCheck={false}
                value={confirmWord}
                onChange={(e) => setConfirmWord(e.target.value)}
                placeholder="EXCLUIR"
                disabled={deleting}
                className="h-11 bg-secondary/50 font-mono text-base sm:text-sm"
              />
            </div>

            {deleteError ? (
              <Alert variant="destructive" className="space-y-2.5 text-left">
                <AlertDescription role="alert">{deleteError}</AlertDescription>
                {deleteErrorCode === 'reauth_failed' || deleteErrorCode === 'reauth_required' ? (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    shape="pill"
                    onClick={() => {
                      setDeleteError('');
                      setDeleteErrorCode('');
                      setReauthIdToken('');
                      setStep(3);
                    }}
                    className="min-h-11 w-full border-destructive/40 bg-background/70 text-foreground hover:bg-background"
                  >
                    Voltar para confirmar novamente
                  </Button>
                ) : null}
              </Alert>
            ) : null}

            <DialogFooter className="gap-2 sm:gap-2">
              <Button
                type="button"
                variant="outline"
                shape="pill"
                disabled={deleting}
                className="min-h-11"
                onClick={() => setStep(3)}
              >
                Voltar
              </Button>
              <Button
                type="submit"
                variant="destructive"
                shape="pill"
                disabled={deleting || confirmWord.trim() !== 'EXCLUIR'}
                aria-busy={deleting || undefined}
                className="min-h-11 font-semibold"
              >
                {deleting ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                    <span>Excluindo conta…</span>
                  </>
                ) : (
                  'Excluir conta definitivamente'
                )}
              </Button>
            </DialogFooter>
          </form>
        ) : null}

        {step === 5 ? (
          <div className="space-y-5 py-2 text-center" data-testid="delete-account-done">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl border border-success/35 bg-success/12 text-success-foreground">
              <Check className="h-6 w-6" aria-hidden="true" />
            </div>
            <div className="space-y-2">
              <DialogTitle className="text-center">Sua conta foi excluída.</DialogTitle>
              <DialogDescription className="text-center leading-relaxed">
                Seu acesso e os dados da sua conta foram encerrados.
                {resultInfo?.filesPending
                  ? ' A remoção das cópias em andamento termina automaticamente nos próximos minutos.'
                  : ''}
              </DialogDescription>
            </div>
            <Button
              type="button"
              shape="pill"
              onClick={onFinished}
              className="min-h-11 w-full font-semibold"
            >
              Voltar para o início
            </Button>
          </div>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

export default function AccountSection() {
  const queryClient = useQueryClient();
  const { user: authUser, authConfig, clearLocalSession } = useAuth();
  const isDemo = isDemoUser(authUser);
  const isOwner = Boolean(authUser?.legacy_owner);
  const firebaseConfig = authConfig?.firebase || null;

  const [linkOpen, setLinkOpen] = useState(false);
  const [unlinkOpen, setUnlinkOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [statusNotice, setStatusNotice] = useState('');

  const identitiesQuery = useQuery({
    queryKey: IDENTITIES_KEY,
    queryFn: () => praxisApi.auth.identities(),
    retry: false,
    enabled: !isDemo,
  });

  if (isDemo) return null;

  const identities = Array.isArray(identitiesQuery.data?.identities)
    ? identitiesQuery.data.identities
    : [];
  const passwordLogin = identitiesQuery.data?.password_login !== false;
  const firebaseIdentity = identities.find((item) => item.provider === 'firebase') || null;
  const canLinkGoogle = Boolean(firebaseConfig && passwordLogin && !firebaseIdentity);
  const canUnlinkExternal = Boolean(firebaseIdentity && passwordLogin);

  const handleLinked = () => {
    setStatusNotice('Conta Google ligada com sucesso.');
    queryClient.invalidateQueries({ queryKey: IDENTITIES_KEY });
  };

  const handleUnlinked = () => {
    setStatusNotice(`${providerLabel(firebaseIdentity)} desligado da sua conta.`);
    queryClient.invalidateQueries({ queryKey: IDENTITIES_KEY });
  };

  const handleDeleteFinished = () => {
    clearLocalSession();
    window.location.assign('/?conta=excluida');
  };

  return (
    <section id="settings-conta" className="scroll-mt-20 space-y-4">
      <SectionHeading title="Conta" icon={KeyRound} />

      <Card className="praxis-panel min-w-0" data-testid="account-signin-methods">
        <CardHeader className="pb-3">
          <CardTitle className="flex items-center gap-2 text-base">
            <Lock className="h-4 w-4 text-primary" aria-hidden="true" />
            <span>Formas de entrar</span>
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          {statusNotice ? (
            <p
              role="status"
              aria-live="polite"
              data-testid="account-identity-status"
              className="rounded-xl border border-success/30 bg-success/10 px-3.5 py-2.5 text-sm font-medium text-success-foreground"
            >
              {statusNotice}
            </p>
          ) : null}

          <SectionRead read={buildSectionRead([identitiesQuery])} what="as formas de entrar">
            <ul className="divide-y divide-white/[0.06] rounded-xl border border-white/[0.08] bg-background/40">
              {passwordLogin ? (
                <li className="flex flex-col gap-2 px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between">
                  <div className="min-w-0 space-y-0.5">
                    <p className="text-sm font-medium text-foreground">Usuário e senha</p>
                    <p className="truncate text-xs text-muted-foreground">
                      {authUser?.username || 'Acesso por senha'}
                    </p>
                  </div>
                  <StatusBadge tone="gold" className="w-fit shrink-0">Ativo</StatusBadge>
                </li>
              ) : null}

              {firebaseIdentity ? (
                <li className="flex flex-col gap-3 px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between">
                  <div className="flex min-w-0 items-center gap-3">
                    {firebaseIdentity.sign_in_provider === 'google.com' ? (
                      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-white">
                        <GoogleMark className="h-4 w-4" />
                      </span>
                    ) : (
                      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-white/10 bg-secondary">
                        <Mail className="h-4 w-4 text-primary" aria-hidden="true" />
                      </span>
                    )}
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="text-sm font-medium text-foreground">
                          {providerLabel(firebaseIdentity)}
                        </p>
                        <StatusBadge tone="success">Ligado</StatusBadge>
                      </div>
                      {firebaseIdentity.email_hint ? (
                        <p className="truncate text-xs text-muted-foreground" data-testid="identity-email-hint">
                          {firebaseIdentity.email_hint}
                        </p>
                      ) : null}
                    </div>
                  </div>

                  {canUnlinkExternal ? (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      shape="pill"
                      onClick={() => {
                        setStatusNotice('');
                        setUnlinkOpen(true);
                      }}
                      className="min-h-11 w-full shrink-0 border-destructive/30 px-4 text-xs font-medium text-destructive hover:bg-destructive/10 sm:w-auto"
                    >
                      <Unlink2 className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>
                        {firebaseIdentity.sign_in_provider === 'google.com'
                          ? 'Desligar Google'
                          : 'Desligar e-mail'}
                      </span>
                    </Button>
                  ) : null}
                </li>
              ) : canLinkGoogle ? (
                <li className="flex flex-col gap-3 px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between">
                  <div className="min-w-0 space-y-0.5">
                    <p className="text-sm font-medium text-foreground">Google</p>
                    <p className="text-xs text-muted-foreground">
                      Ligue sua conta Google para entrar com um toque.
                    </p>
                  </div>
                  <Button
                    type="button"
                    shape="pill"
                    onClick={() => {
                      setStatusNotice('');
                      setLinkOpen(true);
                    }}
                    className="min-h-11 w-full shrink-0 border border-white/20 bg-white px-4 text-xs font-medium text-[#1f1f1f] hover:bg-white/90 sm:w-auto sm:text-sm"
                  >
                    <GoogleMark className="h-4 w-4 shrink-0" />
                    <span>Entrar também com Google</span>
                  </Button>
                </li>
              ) : null}
            </ul>

            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 pt-1 text-xs text-muted-foreground">
              <Link
                to="/termos"
                className="inline-flex min-h-11 items-center text-primary underline-offset-4 hover:underline"
              >
                Termos de uso
              </Link>
              <Link
                to="/privacidade"
                className="inline-flex min-h-11 items-center text-primary underline-offset-4 hover:underline"
              >
                Política de privacidade
              </Link>
            </div>
          </SectionRead>
        </CardContent>
      </Card>

      <DataExportCard />

      <Card
        className={`praxis-panel min-w-0 ${isOwner ? '' : 'border-destructive/25'}`}
        data-testid="account-delete-card"
      >
        <CardHeader className="pb-3">
          <CardTitle className="flex items-center gap-2 text-base">
            <ShieldAlert
              className={`h-4 w-4 ${isOwner ? 'text-muted-foreground' : 'text-destructive'}`}
              aria-hidden="true"
            />
            <span>Excluir conta</span>
          </CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          {isOwner ? (
            <p className="text-sm leading-relaxed text-muted-foreground">
              A conta principal não pode ser excluída por aqui.
            </p>
          ) : (
            <>
              <div className="min-w-0 space-y-1">
                <p className="text-sm font-medium text-foreground">Apagar minha conta definitivamente</p>
                <p className="text-xs leading-relaxed text-muted-foreground">
                  Remove seus dados, sessões e cópias da conta após confirmação em etapas.
                </p>
              </div>
              <Button
                type="button"
                variant="outline"
                shape="pill"
                onClick={() => setDeleteOpen(true)}
                className="min-h-11 w-full shrink-0 border-destructive/35 px-5 text-destructive hover:bg-destructive/10 sm:w-auto"
              >
                <Trash2 className="h-4 w-4" aria-hidden="true" />
                <span>Excluir minha conta</span>
              </Button>
            </>
          )}
        </CardContent>
      </Card>

      <LinkGoogleDialog
        open={linkOpen}
        onOpenChange={setLinkOpen}
        firebaseConfig={firebaseConfig}
        onLinked={handleLinked}
      />

      <UnlinkIdentityDialog
        open={unlinkOpen}
        onOpenChange={setUnlinkOpen}
        identity={firebaseIdentity}
        onUnlinked={handleUnlinked}
      />

      {!isOwner ? (
        <DeleteAccountDialog
          open={deleteOpen}
          onOpenChange={setDeleteOpen}
          passwordLogin={passwordLogin}
          firebaseIdentity={firebaseIdentity}
          firebaseConfig={firebaseConfig}
          onFinished={handleDeleteFinished}
        />
      ) : null}
    </section>
  );
}
