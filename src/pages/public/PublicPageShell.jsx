import React from 'react';
import { Card, CardContent } from '@/components/ui/card';

/**
 * Moldura comum das paginas publicas (/entrar, /pedir-acesso, /convite/:token),
 * no mesmo visual da Landing (obsidian, dourado champanhe, roxo ametista) e sem overflow em 360px.
 */
export default function PublicPageShell({ children, maxWidth = 'max-w-md' }) {
  return (
    <div className="relative isolate flex min-h-screen items-center justify-center overflow-x-clip bg-background px-4 py-10 text-foreground selection:bg-primary/30 selection:text-white">
      <div className="landing-grid pointer-events-none absolute inset-0 -z-20 opacity-35" aria-hidden />
      <div
        className="pointer-events-none absolute left-1/2 top-0 -z-10 h-[480px] w-[640px] -translate-x-1/2 rounded-full bg-[radial-gradient(circle,hsl(var(--primary)/0.11),transparent_64%)] blur-3xl"
        aria-hidden
      />
      <div
        className="pointer-events-none absolute bottom-0 right-0 -z-10 h-[420px] w-[420px] rounded-full bg-[radial-gradient(circle,hsl(var(--ai)/0.11),transparent_66%)] blur-3xl"
        aria-hidden
      />

      <main className={`relative w-full min-w-0 ${maxWidth}`}>
        <Card className="praxis-surface-elevated border-white/10 shadow-elev-3">
          <CardContent className="space-y-6 p-6 sm:p-8">{children}</CardContent>
        </Card>
      </main>
    </div>
  );
}

export function PublicBrandHeader({ title, description }) {
  return (
    <div className="space-y-3 text-center">
      <div className="mx-auto flex h-14 w-14 items-center justify-center overflow-hidden rounded-2xl border border-primary/30 bg-background/80 shadow-[0_0_24px_-6px_hsl(var(--ai)/0.35)]">
        <img
          src="/praxis-logo-112.png?v=8"
          alt=""
          width={40}
          height={40}
          decoding="async"
          className="h-9 w-9 object-contain"
        />
      </div>
      <p className="praxis-kicker text-primary">Praxis</p>
      <h1 className="praxis-title text-2xl font-bold sm:text-[1.65rem]">{title}</h1>
      {description ? (
        <p className="text-sm leading-relaxed text-muted-foreground">{description}</p>
      ) : null}
    </div>
  );
}
