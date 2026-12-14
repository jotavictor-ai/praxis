import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { FileText, Loader2, LogOut, ShieldCheck } from 'lucide-react';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { useAuth } from '@/lib/AuthContext';
import { mapAuthApiError } from '@/lib/authErrors';
import { LEGAL_TERMS_VERSION } from '@/lib/legalDoc';

/**
 * Diálogo bloqueante exibido antes do aplicativo quando o servidor indica terms.needs_acceptance = true
 * (FROZEN seções 5.6, 5.7, 8 e 12.10). Não possui botão de fechar nem dispensa por Esc.
 */
export default function TermsReacceptGate() {
  const { terms, authConfig, acceptTerms, logout } = useAuth();
  const [submitting, setSubmitting] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [error, setError] = useState('');

  const version = terms?.required_version || authConfig?.termsVersion || LEGAL_TERMS_VERSION;

  const handleAccept = async () => {
    if (submitting) return;
    setError('');
    setSubmitting(true);
    try {
      await acceptTerms(version);
    } catch (err) {
      setError(mapAuthApiError(err).message);
      setSubmitting(false);
    }
  };

  const handleSignOut = async () => {
    if (signingOut) return;
    setSigningOut(true);
    try {
      await logout();
    } finally {
      window.location.href = '/';
    }
  };

  return (
    <div className="relative isolate flex min-h-screen items-center justify-center overflow-x-clip bg-background px-4 py-10 text-foreground selection:bg-primary/30 selection:text-white">
      <div className="landing-grid pointer-events-none absolute inset-0 -z-20 opacity-35" aria-hidden="true" />
      <div
        className="pointer-events-none absolute left-1/2 top-0 -z-10 h-[440px] w-[580px] -translate-x-1/2 rounded-full bg-[radial-gradient(circle,hsl(var(--primary)/0.11),transparent_64%)] blur-3xl"
        aria-hidden="true"
      />

      <main className="relative w-full max-w-md min-w-0">
        <Card
          role="dialog"
          aria-modal="true"
          aria-labelledby="terms-reaccept-title"
          aria-describedby="terms-reaccept-desc"
          data-testid="terms-reaccept-dialog"
          className="praxis-surface-elevated border-white/10 shadow-elev-3"
        >
          <CardContent className="space-y-6 p-6 sm:p-8">
            <div className="space-y-3 text-center">
              <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl border border-primary/30 bg-primary/10 text-primary">
                <ShieldCheck className="h-6 w-6" aria-hidden="true" />
              </div>
              <p className="praxis-kicker text-primary">Praxis</p>
              <h1 id="terms-reaccept-title" className="praxis-title text-2xl font-bold">
                Aceite os termos para continuar
              </h1>
              <p id="terms-reaccept-desc" className="text-sm leading-relaxed text-muted-foreground">
                Antes de abrir sua conta, confirme que você leu e concorda com a versão vigente dos nossos documentos.
              </p>
            </div>

            <div className="space-y-2 rounded-xl border border-white/[0.08] bg-background/50 p-3.5 text-sm">
              <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
                <span>Versão vigente</span>
                <span className="font-mono text-foreground">{version}</span>
              </div>
              <div className="flex flex-col gap-1 border-t border-white/[0.06] pt-2">
                <Link
                  to="/termos"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex min-h-11 items-center gap-2 rounded-lg px-2 text-sm font-medium text-primary underline-offset-4 hover:bg-white/[0.04] hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <FileText className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>Ler Termos de uso</span>
                </Link>
                <Link
                  to="/privacidade"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex min-h-11 items-center gap-2 rounded-lg px-2 text-sm font-medium text-primary underline-offset-4 hover:bg-white/[0.04] hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <ShieldCheck className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>Ler Política de privacidade</span>
                </Link>
              </div>
            </div>

            {error ? (
              <Alert variant="destructive" className="text-left">
                <AlertDescription role="alert">{error}</AlertDescription>
              </Alert>
            ) : null}

            <div className="space-y-2.5">
              <Button
                type="button"
                shape="pill"
                disabled={submitting || signingOut}
                aria-busy={submitting || undefined}
                onClick={handleAccept}
                className="praxis-touch-target w-full font-semibold"
              >
                {submitting ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                    <span>Confirmando…</span>
                  </>
                ) : (
                  'Aceito'
                )}
              </Button>

              <Button
                type="button"
                variant="ghost"
                shape="pill"
                disabled={submitting || signingOut}
                onClick={handleSignOut}
                className="praxis-touch-target w-full text-muted-foreground hover:bg-white/[0.05] hover:text-foreground"
              >
                {signingOut ? (
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                ) : (
                  <LogOut className="h-4 w-4" aria-hidden="true" />
                )}
                <span>Sair da conta</span>
              </Button>
            </div>
          </CardContent>
        </Card>
      </main>
    </div>
  );
}
