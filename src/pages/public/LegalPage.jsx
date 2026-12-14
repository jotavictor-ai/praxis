import React, { useEffect, useMemo } from 'react';
import { Link } from 'react-router-dom';
import ReactMarkdown from 'react-markdown';
import { ArrowLeft, CalendarDays, FileText, ShieldCheck } from 'lucide-react';
import PraxisBrand from '@/components/brand/PraxisBrand';
import { StatusBadge } from '@/components/shared/StatusBadge';
import { useAuth } from '@/lib/AuthContext';
import {
  LEGAL_CONTROLLER_PLACEHOLDER,
  LEGAL_TERMS_VERSION,
  LEGAL_UPDATED_AT,
  parseLegalMarkdown,
} from '@/lib/legalDoc';
import termosRaw from '@/content/legal/termos.md?raw';
import privacidadeRaw from '@/content/legal/privacidade.md?raw';

const DOCS = {
  termos: {
    raw: termosRaw,
    title: 'Termos de uso',
    otherPath: '/privacidade',
    otherLabel: 'Política de privacidade',
    icon: FileText,
  },
  privacidade: {
    raw: privacidadeRaw,
    title: 'Política de privacidade',
    otherPath: '/termos',
    otherLabel: 'Termos de uso',
    icon: ShieldCheck,
  },
};

const MARKDOWN_COMPONENTS = {
  h1: ({ children }) => (
    <h2 className="praxis-title mt-8 text-xl font-bold text-foreground sm:text-2xl">{children}</h2>
  ),
  h2: ({ children }) => (
    <h2 className="praxis-title mt-8 border-t border-white/[0.07] pt-6 text-lg font-semibold text-foreground first:mt-0 first:border-t-0 first:pt-0 sm:text-xl">
      {children}
    </h2>
  ),
  h3: ({ children }) => (
    <h3 className="mt-5 text-base font-semibold text-foreground">{children}</h3>
  ),
  p: ({ children }) => (
    <p className="mt-3 text-[15px] leading-7 text-secondary-foreground sm:text-base sm:leading-7">
      {children}
    </p>
  ),
  ul: ({ children }) => (
    <ul className="mt-3 list-disc space-y-2 pl-5 text-[15px] leading-7 text-secondary-foreground sm:text-base">
      {children}
    </ul>
  ),
  ol: ({ children }) => (
    <ol className="mt-3 list-decimal space-y-2 pl-5 text-[15px] leading-7 text-secondary-foreground sm:text-base">
      {children}
    </ol>
  ),
  li: ({ children }) => <li className="pl-1">{children}</li>,
  strong: ({ children }) => <strong className="font-semibold text-foreground">{children}</strong>,
  code: ({ children }) => (
    <code className="rounded bg-white/[0.06] px-1.5 py-0.5 font-mono text-[0.875em] text-foreground">
      {children}
    </code>
  ),
  a: ({ href, children }) => {
    if (href && href.startsWith('/')) {
      return (
        <Link to={href} className="text-primary underline underline-offset-4 hover:text-primary/85">
          {children}
        </Link>
      );
    }
    return (
      <a
        href={href}
        target="_blank"
        rel="noopener noreferrer"
        className="text-primary underline underline-offset-4 hover:text-primary/85"
      >
        {children}
      </a>
    );
  },
};

export default function LegalPage({ kind = 'termos' }) {
  const { authConfig } = useAuth();
  const doc = DOCS[kind] || DOCS.termos;
  const Icon = doc.icon;

  const parsed = useMemo(
    () =>
      parseLegalMarkdown(doc.raw, {
        title: doc.title,
        version: LEGAL_TERMS_VERSION,
        updatedAt: LEGAL_UPDATED_AT,
        status: 'Rascunho',
        controller: LEGAL_CONTROLLER_PLACEHOLDER,
      }),
    [doc.raw, doc.title],
  );

  const displayVersion = authConfig?.termsVersion || parsed.meta.version;

  useEffect(() => {
    document.title = `${parsed.meta.title || doc.title} · Praxis`;
  }, [parsed.meta.title, doc.title]);

  return (
    <div className="min-h-screen overflow-x-clip bg-background text-foreground selection:bg-primary/30 selection:text-white">
      <header className="border-b border-white/[0.07] bg-background/90">
        <div className="mx-auto flex max-w-3xl items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <Link
            to="/"
            aria-label="Voltar para a página inicial da Praxis"
            className="inline-flex min-h-11 items-center rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <PraxisBrand taglineClassName="hidden sm:block" />
          </Link>

          <nav aria-label="Documentos legais" className="flex items-center gap-1">
            <Link
              to={doc.otherPath}
              className="inline-flex min-h-11 items-center rounded-full px-3 text-xs font-medium text-muted-foreground transition-colors hover:bg-white/[0.05] hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:text-sm"
            >
              {doc.otherLabel}
            </Link>
          </nav>
        </div>
      </header>

      <main className="mx-auto max-w-2xl px-4 py-8 sm:px-6 sm:py-12">
        <div className="mb-6">
          <Link
            to="/"
            className="inline-flex min-h-11 items-center gap-1.5 rounded-full pr-3 text-sm text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            <span>Voltar para o início</span>
          </Link>
        </div>

        <article className="space-y-6">
          <header className="space-y-4 border-b border-white/[0.08] pb-6">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex h-8 w-8 items-center justify-center rounded-xl border border-primary/25 bg-primary/10 text-primary">
                <Icon className="h-4 w-4" aria-hidden="true" />
              </span>
              {parsed.meta.status ? (
                <StatusBadge tone="warning">{parsed.meta.status}</StatusBadge>
              ) : null}
            </div>

            <h1 className="praxis-title text-2xl font-bold sm:text-3xl">
              {parsed.meta.title || doc.title}
            </h1>

            <dl className="flex flex-wrap gap-x-6 gap-y-2 text-xs text-muted-foreground sm:text-sm">
              <div className="flex items-center gap-1.5">
                <dt className="text-muted-foreground">Versão:</dt>
                <dd className="font-mono text-foreground" data-testid="legal-version">
                  {displayVersion}
                </dd>
              </div>
              <div className="flex items-center gap-1.5">
                <CalendarDays className="h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />
                <dt className="text-muted-foreground">Atualizado em:</dt>
                <dd className="tabular-nums text-foreground" data-testid="legal-updated-at">
                  {parsed.meta.updatedAt}
                </dd>
              </div>
            </dl>

            <div className="rounded-xl border border-white/[0.08] bg-card/70 px-4 py-3 text-xs leading-relaxed text-secondary-foreground sm:text-sm">
              <span className="font-medium text-foreground">Controlador dos dados: </span>
              <span>{parsed.meta.controller}</span>
            </div>
          </header>

          <div className="min-w-0 [overflow-wrap:anywhere]">
            <ReactMarkdown components={MARKDOWN_COMPONENTS}>{parsed.body}</ReactMarkdown>
          </div>
        </article>

        <footer className="mt-10 flex flex-wrap items-center justify-between gap-3 border-t border-white/[0.08] pt-6 text-xs text-muted-foreground sm:text-sm">
          <div className="flex flex-wrap items-center gap-4">
            <Link
              to="/termos"
              className={`inline-flex min-h-11 items-center transition-colors hover:text-foreground ${
                kind === 'termos' ? 'font-medium text-primary' : ''
              }`}
            >
              Termos de uso
            </Link>
            <Link
              to="/privacidade"
              className={`inline-flex min-h-11 items-center transition-colors hover:text-foreground ${
                kind === 'privacidade' ? 'font-medium text-primary' : ''
              }`}
            >
              Política de privacidade
            </Link>
          </div>
          <Link
            to="/entrar"
            className="inline-flex min-h-11 items-center text-primary underline-offset-4 hover:underline"
          >
            Ir para entrar
          </Link>
        </footer>
      </main>
    </div>
  );
}

export function TermsPage() {
  return <LegalPage kind="termos" />;
}

export function PrivacyPage() {
  return <LegalPage kind="privacidade" />;
}
