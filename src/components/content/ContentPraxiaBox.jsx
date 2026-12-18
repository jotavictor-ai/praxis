import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, FileText, Lightbulb, Sparkles, X } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { StatusBadge } from '@/components/shared/StatusBadge';
import { praxisApi } from '@/api/praxisClient';
import { buildPraxiaContentPrompt, praxiaContentGuard } from '@/lib/content';

export default function ContentPraxiaBox({ card, isDemo = false }) {
  const qc = useQueryClient();
  const [notice, setNotice] = useState(null);
  const [activeKind, setActiveKind] = useState(null);

  const usageQuery = useQuery({
    queryKey: ['praxia', 'usage'],
    queryFn: ({ signal }) => praxisApi.praxia.usage(signal),
    enabled: !isDemo,
    staleTime: 30_000,
    retry: false,
  });

  const guard = praxiaContentGuard({ isDemo, usage: usageQuery.data });

  const askMutation = useMutation({
    mutationFn: async (kind) => {
      const prompt = buildPraxiaContentPrompt(card, kind);
      const chatReply = await praxisApi.praxia.chat({ message: prompt, history: [] });
      const text = typeof chatReply?.reply === 'string' ? chatReply.reply.trim() : '';
      if (!text) throw new Error('A PraxIA não devolveu uma sugestão agora. Tente de novo.');
      return praxisApi.content.saveDraft(card.id, {
        expected_revision: card.revision,
        kind,
        text,
      });
    },
    onSuccess: async (_saved, kind) => {
      setNotice(null);
      setActiveKind(null);
      await Promise.all([
        qc.invalidateQueries({ queryKey: ['content'] }),
        qc.invalidateQueries({ queryKey: ['praxia', 'usage'] }),
      ]);
      toast.success(kind === 'idea' ? 'Ideia salva como rascunho.' : 'Roteiro salvo como rascunho.', { id: 'praxia-draft-' + card.id });
    },
    onError: (err) => {
      setActiveKind(null);
      if (err?.body?.error === 'REVISION_CHANGED') {
        qc.invalidateQueries({ queryKey: ['content'] });
      }
      const status = err?.status;
      const msg = status === 429
        ? 'Sua franquia diária da PraxIA acabou. Volte amanhã ou veja os planos.'
        : (err?.body?.error || err?.body?.message || err?.message || 'Não deu para falar com a PraxIA agora.');
      setNotice(msg);
    },
  });

  const draftDecision = useMutation({
    mutationFn: ({ action }) => action === 'accept'
      ? praxisApi.content.acceptDraft(card.id, { expected_revision: card.revision })
      : praxisApi.content.discardDraft(card.id, { expected_revision: card.revision }),
    onSuccess: async (_res, { action }) => {
      setNotice(null);
      await qc.invalidateQueries({ queryKey: ['content'] });
      toast.success(action === 'accept' ? 'Rascunho aplicado ao roteiro.' : 'Rascunho descartado.', { id: 'praxia-draft-' + card.id });
    },
    onError: (err) => {
      if (err?.body?.error === 'REVISION_CHANGED') qc.invalidateQueries({ queryKey: ['content'] });
      setNotice(err?.body?.message || 'Não foi possível concluir. Tente novamente.');
    },
  });

  function requestDraft(kind) {
    if (!guard.allowed) {
      setNotice(guard.reason);
      return;
    }
    setNotice(null);
    setActiveKind(kind);
    askMutation.mutate(kind);
  }

  const busy = askMutation.isPending || draftDecision.isPending;

  return (
    <section
      data-testid="content-praxia-box"
      className="space-y-3 rounded-2xl border border-ai/30 bg-ai/[0.06] p-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Sparkles className="size-4 text-ai" aria-hidden />
          <h3 className="praxis-card-title text-base text-foreground">PraxIA</h3>
        </div>
        {!isDemo && usageQuery.data?.limit_today != null ? (
          <span className="font-mono text-xs tabular-nums text-muted-foreground">
            {Math.max(0, usageQuery.data.limit_today - usageQuery.data.used_today)} de {usageQuery.data.limit_today} hoje
          </span>
        ) : null}
      </div>

      <p className="text-xs leading-relaxed text-muted-foreground">
        A sugestão fica salva como rascunho. Nada substitui seu texto sem você aceitar.
      </p>

      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          variant="outline"
          className="min-h-11 rounded-full border-ai/40 bg-background/60 px-4 text-foreground hover:border-ai hover:bg-ai/15"
          disabled={busy}
          onClick={() => requestDraft('idea')}
        >
          <Lightbulb className="size-4 text-ai" aria-hidden />
          {askMutation.isPending && activeKind === 'idea' ? 'Pedindo ideia…' : 'Pedir ideia à PraxIA'}
        </Button>
        <Button
          type="button"
          variant="outline"
          className="min-h-11 rounded-full border-ai/40 bg-background/60 px-4 text-foreground hover:border-ai hover:bg-ai/15"
          disabled={busy}
          onClick={() => requestDraft('script')}
        >
          <FileText className="size-4 text-ai" aria-hidden />
          {askMutation.isPending && activeKind === 'script' ? 'Fazendo roteiro…' : 'Fazer roteiro'}
        </Button>
      </div>

      {notice ? (
        <p
          role="status"
          data-testid="praxia-content-notice"
          className="rounded-xl border border-warning/35 bg-warning/[0.08] px-3 py-2 text-xs leading-relaxed text-warning-foreground"
        >
          {notice}
        </p>
      ) : null}

      {card.ai_draft ? (
        <div
          data-testid="praxia-draft-card"
          className="space-y-3 rounded-xl border border-ai/35 bg-background/80 p-3.5"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <StatusBadge tone="ai" icon={Sparkles}>
              {card.ai_draft.kind === 'idea' ? 'Rascunho de ideia' : 'Rascunho de roteiro'}
            </StatusBadge>
            <span className="text-[11px] text-muted-foreground">Ainda não aplicado</span>
          </div>
          <p className="whitespace-pre-wrap break-words text-sm leading-relaxed text-foreground">
            {card.ai_draft.text}
          </p>
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              className="min-h-11 rounded-full px-4"
              disabled={busy}
              onClick={() => draftDecision.mutate({ action: 'accept' })}
            >
              <Check className="size-4" aria-hidden />
              Aceitar rascunho
            </Button>
            <Button
              type="button"
              variant="outline"
              className="min-h-11 rounded-full px-4"
              disabled={busy}
              onClick={() => draftDecision.mutate({ action: 'discard' })}
            >
              <X className="size-4" aria-hidden />
              Descartar
            </Button>
          </div>
        </div>
      ) : null}
    </section>
  );
}
