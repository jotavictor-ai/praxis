import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  AlertCircle,
  Briefcase,
  Check,
  CheckSquare,
  Loader2,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Users,
  Wallet,
} from 'lucide-react';
import { praxisApi } from '@/api/praxisClient';
import { useAuth } from '@/lib/AuthContext';
import { readEnabledModules, subscribeEnabledModules } from '@/lib/modules';
import { Button } from '@/components/ui/button';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Skeleton } from '@/components/ui/skeleton';
import PublicPageShell from './PublicPageShell';
import AiInitialAvatar from '@/components/connect-ai/AiInitialAvatar';
import {
  CONSENT_COPY,
  classifyConsentError,
  computeGrantedScopes,
  formatRedirectDestination,
  groupScopesByArea,
  isNavigableRedirect,
  resolveClientIdentity,
} from '@/components/connect-ai/consentLogic';

const AREA_ICONS = {
  routine: CheckSquare,
  finance: Wallet,
  business: Briefcase,
  crm: Users,
  governance: ShieldCheck,
  connection: RefreshCw,
};

function ConsentBrandMark() {
  return (
    <div className="flex items-center justify-center gap-2">
      <span className="flex h-6 w-6 items-center justify-center overflow-hidden rounded-lg border border-primary/30 bg-background/80">
        <img
          src="/praxis-logo-112.png?v=8"
          alt=""
          width={18}
          height={18}
          decoding="async"
          className="h-4 w-4 object-contain"
        />
      </span>
      <span className="praxis-kicker text-primary">{CONSENT_COPY.brand}</span>
    </div>
  );
}

function ConsentIdentity({
  verified,
  avatarName,
  badge,
  title,
  notice,
  destination,
  subtitle,
}) {
  return (
    <div className="min-w-0 space-y-3 text-center">
      <ConsentBrandMark />
      <div className="flex flex-col items-center gap-2 pt-1">
        {verified ? (
          <AiInitialAvatar name={avatarName} size="lg" />
        ) : (
          <span
            aria-hidden="true"
            className="inline-flex h-14 w-14 shrink-0 items-center justify-center rounded-full border border-warning/35 bg-warning/12 text-warning-foreground"
          >
            <ShieldAlert className="h-6 w-6" />
          </span>
        )}
        {badge ? (
          verified ? (
            <div className="flex flex-wrap items-center justify-center gap-1.5">
              <span
                data-testid="consent-verified-badge"
                className="inline-flex items-center gap-1 rounded-full border border-primary/35 bg-primary/12 px-2.5 py-0.5 text-xs font-medium text-primary"
              >
                <Check className="h-3 w-3 shrink-0" aria-hidden="true" />
                <span>{CONSENT_COPY.verifiedBadge}</span>
              </span>
              <p
                data-testid="consent-client-host"
                className="max-w-full break-all rounded-full border border-white/15 bg-white/[0.04] px-3 py-0.5 font-mono text-xs text-foreground"
              >
                <span>{badge}</span>
              </p>
            </div>
          ) : (
            <p
              data-testid="consent-unverified-badge"
              className="inline-flex max-w-full items-center gap-1.5 rounded-full border border-warning/35 bg-warning/12 px-3 py-0.5 text-xs font-medium text-warning-foreground"
            >
              <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-warning" aria-hidden="true" />
              <span>{badge}</span>
            </p>
          )
        ) : null}
      </div>
      <h1 className="praxis-title text-2xl font-bold leading-[1.15] text-foreground [text-wrap:balance] sm:text-[1.65rem]">
        {title}
      </h1>
      {notice ? (
        <div
          data-testid="consent-unverified-notice"
          className="flex items-start gap-2.5 rounded-xl border border-warning/30 bg-background/60 px-3.5 py-3 text-left text-xs leading-relaxed text-foreground/95 sm:text-sm"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-warning-foreground" aria-hidden="true" />
          <p className="min-w-0 break-words [text-wrap:pretty]">{notice}</p>
        </div>
      ) : null}
      {destination ? (
        <p
          data-testid="consent-redirect-destination"
          className={
            verified
              ? 'max-w-full min-w-0 rounded-xl border border-primary/25 bg-primary/[0.08] px-3.5 py-2 text-center text-xs font-medium leading-relaxed text-foreground [overflow-wrap:anywhere] sm:text-sm'
              : 'max-w-full min-w-0 rounded-xl border border-warning/35 bg-warning/12 px-3.5 py-2 text-center text-xs font-medium leading-relaxed text-warning-foreground [overflow-wrap:anywhere] sm:text-sm'
          }
        >
          {destination}
        </p>
      ) : null}
      {subtitle ? (
        <p className="text-sm leading-relaxed text-muted-foreground [text-wrap:pretty]">{subtitle}</p>
      ) : null}
    </div>
  );
}

export default function ConnectAiConsent() {
  const [searchParams] = useSearchParams();
  const { user, logout } = useAuth();
  const pedido = (searchParams.get('pedido') || '').trim();

  const [phase, setPhase] = useState(() => (pedido ? 'loading' : 'error'));
  const [requestData, setRequestData] = useState(null);
  const [errorKind, setErrorKind] = useState(() => (pedido ? null : 'request_not_found'));
  const [submitError, setSubmitError] = useState(false);
  const [lastAttempt, setLastAttempt] = useState(null);
  const [submitting, setSubmitting] = useState(null);
  const [signingOut, setSigningOut] = useState(false);
  const [redirectOutcome, setRedirectOutcome] = useState(null);
  const [enabledModules, setEnabledModules] = useState(() => readEnabledModules());

  useEffect(() => {
    setEnabledModules(readEnabledModules());
    return subscribeEnabledModules((next) => setEnabledModules(next));
  }, [user?.id, user?.username]);

  const loadRequest = useCallback(async () => {
    if (!pedido) {
      setRequestData(null);
      setErrorKind('request_not_found');
      setPhase('error');
      return;
    }

    setPhase('loading');
    setErrorKind(null);
    setSubmitError(false);
    setLastAttempt(null);

    try {
      const data = await praxisApi.oauth.getRequest(pedido);
      if (!data || !data.client || !data.account) {
        setRequestData(null);
        setErrorKind('request_not_found');
        setPhase('error');
        return;
      }
      setEnabledModules(readEnabledModules());
      setRequestData(data);
      setPhase('ready');
    } catch (err) {
      setRequestData(null);
      setErrorKind(classifyConsentError(err));
      setPhase('error');
    }
  }, [pedido]);

  useEffect(() => {
    loadRequest();
  }, [loadRequest]);

  useEffect(() => {
    if (!redirectOutcome?.url || !isNavigableRedirect(redirectOutcome.url)) return undefined;
    const timer = window.setTimeout(() => {
      window.location.assign(redirectOutcome.url);
    }, 120);
    return () => window.clearTimeout(timer);
  }, [redirectOutcome]);

  const grantedScopes = useMemo(() => {
    if (!requestData) return [];
    return computeGrantedScopes({
      enabledModules,
      isOwner: Boolean(requestData.account?.is_owner),
      requestedScopes: requestData.requested_scopes,
    });
  }, [enabledModules, requestData]);

  const scopeGroups = useMemo(() => groupScopesByArea(grantedScopes), [grantedScopes]);

  const identity = useMemo(
    () => resolveClientIdentity(requestData?.client),
    [requestData?.client],
  );
  const accountName =
    String(requestData?.account?.display_name || '').trim()
    || String(user?.display_name || user?.username || '').trim();

  const submitDecision = async (approve) => {
    if (!pedido || !requestData || submitting) return;
    setSubmitError(false);
    setLastAttempt(approve);
    setSubmitting(approve ? 'approve' : 'deny');

    try {
      const payload = approve ? { approve: true, scopes: grantedScopes } : { approve: false };
      const response = await praxisApi.oauth.decide(pedido, payload, requestData.csrf);
      const nextUrl = String(response?.redirect || '').trim();
      if (!nextUrl || !isNavigableRedirect(nextUrl)) {
        setSubmitError(true);
        setSubmitting(null);
        return;
      }
      setRedirectOutcome({
        kind: approve ? 'approved' : 'cancelled',
        verified: identity.verified,
        clientName: identity.declaredName,
        message: approve ? identity.approvedMessage : identity.cancelledMessage,
        url: nextUrl,
      });
      setPhase('done');
    } catch (err) {
      const kind = classifyConsentError(err);
      if (kind !== 'submit_failed') {
        setErrorKind(kind);
        setPhase('error');
      } else {
        setSubmitError(true);
      }
      setSubmitting(null);
    }
  };

  const handleSignOut = async () => {
    if (signingOut || submitting) return;
    setSigningOut(true);
    try {
      await logout();
    } finally {
      setSigningOut(false);
    }
  };

  if (phase === 'loading') {
    return (
      <PublicPageShell maxWidth="max-w-lg">
        <div role="status" aria-busy="true" aria-label={CONSENT_COPY.submitting} className="space-y-6">
          <div className="flex flex-col items-center space-y-3">
            <ConsentBrandMark />
            <Skeleton className="h-14 w-14 rounded-full" />
            <Skeleton className="h-5 w-32 rounded-full" />
            <Skeleton className="h-7 w-64 rounded-lg" />
            <Skeleton className="h-4 w-72 rounded-md" />
          </div>
          <Skeleton className="h-12 w-full rounded-xl" />
          <div className="space-y-2.5">
            <Skeleton className="h-4 w-44 rounded-md" />
            <Skeleton className="h-28 w-full rounded-xl" />
          </div>
          <div className="space-y-2.5">
            <Skeleton className="h-11 w-full rounded-full" />
            <Skeleton className="h-11 w-full rounded-full" />
          </div>
        </div>
      </PublicPageShell>
    );
  }

  if (phase === 'done' && redirectOutcome) {
    const isApproved = redirectOutcome.kind === 'approved';

    return (
      <PublicPageShell maxWidth="max-w-md">
        <div role="status" aria-live="polite" className="space-y-4 py-2 text-center">
          <ConsentBrandMark />
          <div className="flex justify-center pt-1">
            {isApproved ? (
              <span className="flex h-12 w-12 items-center justify-center rounded-full border border-success/35 bg-success/12 text-success-foreground">
                <Check className="h-6 w-6" aria-hidden="true" />
              </span>
            ) : redirectOutcome.verified ? (
              <AiInitialAvatar name={redirectOutcome.clientName} size="lg" />
            ) : (
              <span className="flex h-12 w-12 items-center justify-center rounded-full border border-warning/35 bg-warning/12 text-warning-foreground">
                <ShieldAlert className="h-6 w-6" aria-hidden="true" />
              </span>
            )}
          </div>
          <h1 className="praxis-title text-xl font-bold leading-snug text-foreground [text-wrap:balance] sm:text-2xl">
            {redirectOutcome.message}
          </h1>
          <div className="flex justify-center pt-1">
            <Loader2 className="h-5 w-5 animate-spin text-primary motion-reduce:animate-none" aria-hidden="true" />
          </div>
        </div>
      </PublicPageShell>
    );
  }

  if (phase === 'error') {
    if (errorKind === 'demo_account') {
      const copy = CONSENT_COPY.errors.demo_account;
      return (
        <PublicPageShell maxWidth="max-w-md">
          <div className="space-y-4 text-center">
            <ConsentBrandMark />
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl border border-primary/35 bg-primary/12 text-primary">
              <AlertCircle className="h-6 w-6" aria-hidden="true" />
            </div>
            <h1 className="praxis-title text-xl font-bold leading-snug text-foreground [text-wrap:balance] sm:text-2xl">
              {copy.title}
            </h1>
            <p className="text-sm leading-relaxed text-muted-foreground [text-wrap:pretty]">{copy.body}</p>
          </div>
          <Button asChild shape="pill" className="praxis-touch-target w-full font-semibold">
            <Link to="/pedir-acesso">{copy.cta}</Link>
          </Button>
        </PublicPageShell>
      );
    }

    if (errorKind === 'mcp_not_enabled') {
      const copy = CONSENT_COPY.errors.mcp_not_enabled;
      return (
        <PublicPageShell maxWidth="max-w-md">
          <div className="space-y-4 text-center">
            <ConsentBrandMark />
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl border border-primary/35 bg-primary/12 text-primary">
              <AlertCircle className="h-6 w-6" aria-hidden="true" />
            </div>
            <h1 className="praxis-title text-xl font-bold leading-snug text-foreground [text-wrap:balance] sm:text-2xl">
              {copy.title}
            </h1>
          </div>
          <Button asChild shape="pill" className="praxis-touch-target w-full font-semibold">
            <Link to="/">{copy.cta}</Link>
          </Button>
        </PublicPageShell>
      );
    }

    if (errorKind === 'request_expired') {
      const copy = CONSENT_COPY.errors.request_expired;
      return (
        <PublicPageShell maxWidth="max-w-md">
          <div className="space-y-4 text-center">
            <ConsentBrandMark />
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl border border-warning/35 bg-warning/10 text-warning-foreground">
              <AlertCircle className="h-6 w-6" aria-hidden="true" />
            </div>
            <h1 className="praxis-title text-xl font-bold leading-snug text-foreground [text-wrap:balance] sm:text-2xl">
              {copy.title}
            </h1>
            <p className="text-sm leading-relaxed text-muted-foreground [text-wrap:pretty]">{copy.body}</p>
          </div>
        </PublicPageShell>
      );
    }

    if (errorKind === 'request_not_found') {
      const copy = CONSENT_COPY.errors.request_not_found;
      return (
        <PublicPageShell maxWidth="max-w-md">
          <div className="space-y-4 text-center">
            <ConsentBrandMark />
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl border border-warning/35 bg-warning/10 text-warning-foreground">
              <AlertCircle className="h-6 w-6" aria-hidden="true" />
            </div>
            <h1 className="praxis-title text-xl font-bold leading-snug text-foreground [text-wrap:balance] sm:text-2xl">
              {copy.title}
            </h1>
            <p className="text-sm leading-relaxed text-muted-foreground [text-wrap:pretty]">{copy.body}</p>
          </div>
        </PublicPageShell>
      );
    }

    const copy = CONSENT_COPY.errors.submit_failed;
    return (
      <PublicPageShell maxWidth="max-w-md">
        <div role="alert" className="space-y-4 text-center">
          <ConsentBrandMark />
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl border border-destructive/35 bg-destructive/10 text-destructive">
            <AlertCircle className="h-6 w-6" aria-hidden="true" />
          </div>
          <h1 className="praxis-title text-xl font-bold leading-snug text-foreground [text-wrap:balance] sm:text-2xl">
            {copy.title}
          </h1>
          <p className="text-sm leading-relaxed text-muted-foreground [text-wrap:pretty]">{copy.body}</p>
        </div>
        <Button type="button" shape="pill" onClick={loadRequest} className="praxis-touch-target w-full font-semibold">
          {copy.cta}
        </Button>
      </PublicPageShell>
    );
  }

  // Pedido sem acesso possível: interseção vazia entre módulos da conta e requested_scopes.
  if (grantedScopes.length === 0) {
    const copy = CONSENT_COPY.errors.no_access;
    const isDenying = submitting === 'deny';
    return (
      <PublicPageShell maxWidth="max-w-md">
        <ConsentIdentity
          verified={identity.verified}
          avatarName={identity.declaredName}
          badge={identity.badge}
          title={copy.title}
          notice={identity.notice}
        />

        {submitError ? (
          <Alert variant="destructive" className="border-destructive/40 bg-destructive/10 text-left">
            <AlertDescription className="flex flex-col gap-3 text-sm text-foreground sm:flex-row sm:items-center sm:justify-between">
              <span>{CONSENT_COPY.errors.submit_failed.message}</span>
              <Button
                type="button"
                variant="outline"
                shape="pill"
                size="sm"
                disabled={Boolean(submitting)}
                onClick={() => submitDecision(false)}
                className="praxis-touch-target shrink-0 border-destructive/40 text-foreground hover:bg-destructive/15"
              >
                {CONSENT_COPY.errors.submit_failed.cta}
              </Button>
            </AlertDescription>
          </Alert>
        ) : null}

        <Button
          type="button"
          shape="pill"
          disabled={Boolean(submitting)}
          aria-busy={isDenying || undefined}
          onClick={() => submitDecision(false)}
          className="praxis-touch-target w-full font-semibold"
        >
          {isDenying ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" aria-hidden="true" />
              <span>{CONSENT_COPY.submitting}</span>
            </>
          ) : (
            copy.cta
          )}
        </Button>
      </PublicPageShell>
    );
  }

  const destinationText = formatRedirectDestination(requestData?.redirect);
  const isApproving = submitting === 'approve';
  const isDenying = submitting === 'deny';

  return (
    <PublicPageShell maxWidth="max-w-lg">
      <ConsentIdentity
        verified={identity.verified}
        avatarName={identity.declaredName}
        badge={identity.badge}
        title={identity.title}
        notice={identity.notice}
        destination={destinationText}
        subtitle={CONSENT_COPY.subtitle}
      />

      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/[0.08] bg-background/50 px-3.5 py-2">
        <p className="min-w-0 flex-1 text-xs leading-relaxed text-secondary-foreground sm:text-sm">
          {CONSENT_COPY.accountLine(accountName)}
        </p>
        <Button
          type="button"
          variant="ghost"
          shape="pill"
          size="sm"
          disabled={signingOut || Boolean(submitting)}
          onClick={handleSignOut}
          className="praxis-touch-target shrink-0 px-3.5 text-xs font-medium text-primary hover:bg-white/[0.06] hover:text-primary sm:text-sm"
        >
          {CONSENT_COPY.signOut}
        </Button>
      </div>

      <section aria-labelledby="consent-scopes-heading" className="space-y-2.5">
        <h2 id="consent-scopes-heading" className="praxis-card-title text-sm font-semibold text-foreground">
          {CONSENT_COPY.scopesHeading}
        </h2>
        <ul
          data-testid="consent-scopes-list"
          className="divide-y divide-white/[0.06] rounded-xl border border-primary/20 bg-background/50"
        >
          {scopeGroups.map((group) => {
            const Icon = AREA_ICONS[group.icon] || Check;
            return (
              <li
                key={group.id}
                data-area={group.id}
                data-scopes={group.scopes.join(' ')}
                className="flex items-start gap-3 px-3.5 py-3 text-left"
              >
                <span
                  aria-hidden="true"
                  className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-primary/25 bg-primary/12 text-primary"
                >
                  <Icon className="h-3.5 w-3.5" />
                </span>
                <div className="min-w-0 space-y-0.5">
                  <p className="text-sm font-medium leading-snug text-foreground">{group.title}</p>
                  {group.detail ? (
                    <p className="text-xs leading-relaxed text-muted-foreground">{group.detail}</p>
                  ) : null}
                </div>
              </li>
            );
          })}
        </ul>
      </section>

      <div
        data-testid="consent-forbidden-line"
        className="flex items-start gap-2.5 rounded-xl border border-primary/20 bg-background/40 px-3.5 py-3 text-xs leading-relaxed text-secondary-foreground sm:text-sm"
      >
        <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
        <p className="min-w-0">{CONSENT_COPY.forbiddenLine}</p>
      </div>

      {submitError ? (
        <Alert variant="destructive" className="border-destructive/40 bg-destructive/10 text-left">
          <AlertDescription className="flex flex-col gap-3 text-sm text-foreground sm:flex-row sm:items-center sm:justify-between">
            <span>{CONSENT_COPY.errors.submit_failed.message}</span>
            <Button
              type="button"
              variant="outline"
              shape="pill"
              size="sm"
              disabled={Boolean(submitting)}
              onClick={() => submitDecision(lastAttempt ?? true)}
              className="praxis-touch-target shrink-0 border-destructive/40 text-foreground hover:bg-destructive/15"
            >
              {CONSENT_COPY.errors.submit_failed.cta}
            </Button>
          </AlertDescription>
        </Alert>
      ) : null}

      <div className="flex flex-col gap-2.5">
        <Button
          type="button"
          shape="pill"
          disabled={Boolean(submitting)}
          aria-busy={isApproving || undefined}
          onClick={() => submitDecision(true)}
          className="praxis-touch-target w-full font-semibold"
        >
          {isApproving ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" aria-hidden="true" />
              <span>{CONSENT_COPY.submitting}</span>
            </>
          ) : (
            CONSENT_COPY.allow
          )}
        </Button>

        <Button
          type="button"
          variant="outline"
          shape="pill"
          disabled={Boolean(submitting)}
          aria-busy={isDenying || undefined}
          onClick={() => submitDecision(false)}
          className="praxis-touch-target w-full border-white/15 bg-white/[0.03] hover:bg-white/[0.07]"
        >
          {isDenying ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" aria-hidden="true" />
              <span>{CONSENT_COPY.submitting}</span>
            </>
          ) : (
            CONSENT_COPY.cancel
          )}
        </Button>
      </div>
    </PublicPageShell>
  );
}
