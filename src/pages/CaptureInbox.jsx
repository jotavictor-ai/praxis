import { buildSectionRead } from '@/lib/readState';
import { SectionRead } from '@/components/shared/SectionRead';
import React from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate } from 'react-router-dom';
import { praxisApi } from '@/api/praxisClient';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { PageHero, PraxisListSkeleton, PraxisEmptyState, StatTile } from '@/components/layout/PraxisPage';
import PraxiaAvatar, { praxiaStateLabel } from '@/components/praxia/PraxiaAvatar';
import { StatusBadge } from '@/components/shared/StatusBadge';
import { Inbox, Mic, RefreshCw } from 'lucide-react';
import { format } from 'date-fns';
import { ptBR } from 'date-fns/locale';
import { toast } from 'sonner';
import { humanizeCaptureError, humanizeStoredCaptureError } from '@/lib/captureErrorMessage';
import { useAuth } from '@/lib/AuthContext';
import { getEntitlementAccess } from '@/lib/planAccess';
import { PlanReadOnlyCard } from '@/components/shared/PlanRequiredCard';
import { cn } from '@/lib/utils';

const STATUS_LABELS = {
  failed: { label: 'Falhou', tone: 'danger' },
  transcribed: { label: 'Transcrito', tone: 'info' },
  parsed: { label: 'Revisar itens', tone: 'ai' },
  processing: { label: 'Transcrevendo', tone: 'warning' },
  pending: { label: 'Na fila', tone: 'neutral' },
};

const SOURCE_LABELS = {
  voice: 'Voz',
  text: 'Texto',
  share: 'Compartilhar',
  telegram: 'Telegram',
  app: 'App',
};

function formatWhen(iso) {
  if (!iso) return '';
  try {
    return format(new Date(iso), 'dd/MM HH:mm', { locale: ptBR });
  } catch {
    return iso;
  }
}

export default function CaptureInbox() {
  const { user } = useAuth();
  const voiceAccess = getEntitlementAccess(user, 'voice');
  const voiceAllowed = voiceAccess === 'allowed';
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const capturesQuery = useQuery({
    queryKey: ['captures', 'inbox'],
    queryFn: () => praxisApi.captures.list({ status: 'failed,transcribed,parsed', limit: 40 }),
    refetchInterval: 20_000,
  });
  const { data: captures = [] } = capturesQuery;
  const read = buildSectionRead([capturesQuery]);

  const retryMutation = useMutation({
    mutationFn: (id) => praxisApi.captures.retry(id),
    onSuccess: (data, id) => {
      queryClient.invalidateQueries({ queryKey: ['captures'] });
      toast('Transcrição concluída', { description: 'Abrindo revisão dos itens.' });
      if (data?.text) {
        navigate(`/captura?capture=${id}`);
      }
    },
    onError: (error) => {
      const { title, detail } = humanizeCaptureError({
        status: error.status,
        body: error.body || {},
        message: error.message,
      });
      toast.error(title, { description: detail });
      queryClient.invalidateQueries({ queryKey: ['captures'] });
    },
  });

  const avatarState = retryMutation.isPending
    ? 'consultando'
    : read.status === 'error'
      ? 'erro'
      : captures.some((c) => c.status === 'failed')
        ? 'atencao'
        : capturesQuery.data && captures.length === 0
          ? 'concluido'
          : 'disponivel';

  return (
    <div className="praxis-page max-w-2xl">
      <PageHero
        accent="ai"
        kicker={`Entrada · ${praxiaStateLabel(avatarState)}`}
        kickerIcon={Inbox}
        title="Capturas"
        description="Revise suas gravações ou tente transcrever o áudio outra vez."
        accessory={<PraxiaAvatar state={avatarState} size="lg" showStatusDot />}
        action={voiceAllowed ? (
          <Button asChild size="sm" shape="pill" className="praxis-touch-target rounded-full px-4">
            <Link to="/captura">
              <Mic className="w-4 h-4 mr-1" />
              Nova gravação
            </Link>
          </Button>
        ) : undefined}
      />

      {voiceAccess === 'read_only' ? (
        <PlanReadOnlyCard requiredPlan="pro" moduleLabel="captura por voz" className="mb-4" />
      ) : null}

      {capturesQuery.data ? (
        <div className="max-w-md">
          <StatTile label="Capturas para revisar" value={captures.length} period="Na sua fila agora" emphasis="hero" tone="ai" />
        </div>
      ) : null}

      <SectionRead read={read} what="as capturas" loading={<PraxisListSkeleton rows={4} />}>
        {captures.length === 0 && (
          <PraxisEmptyState
            icon={Inbox}
            title="Fila zerada"
            description="Nenhuma captura pendente. Grave algo por voz quando surgir."
            action={voiceAllowed ? (
              <Button asChild shape="pill" className="rounded-full praxis-touch-target">
                <Link to="/captura">
                  <Mic className="mr-1.5 h-4 w-4" /> Nova captura
                </Link>
              </Button>
            ) : undefined}
          />
        )}

        <div className="space-y-3">
          {captures.map((cap) => {
            const meta = STATUS_LABELS[cap.status] || STATUS_LABELS.pending;
            const preview = cap.transcript
              ? `${cap.transcript.slice(0, 120)}${cap.transcript.length > 120 ? '…' : ''}`
              : 'Sem transcrição ainda';
            const failDetail = cap.status === 'failed' ? humanizeStoredCaptureError(cap.error_message) : null;

            return (
              <Card key={cap.id} className="praxis-panel">
                <CardContent className="p-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <StatusBadge tone={meta.tone} dot>
                        {meta.label}
                      </StatusBadge>
                      {cap.source && cap.source !== 'voice' && (
                        <StatusBadge tone="neutral">
                          {SOURCE_LABELS[cap.source] || cap.source}
                        </StatusBadge>
                      )}
                    </div>
                    <span className="font-mono text-xs tabular-nums text-muted-foreground">
                      {formatWhen(cap.updated_date || cap.created_date)}
                    </span>
                  </div>
                  <p className="text-sm italic text-muted-foreground break-words">&quot;{preview}&quot;</p>
                  {failDetail && (
                    <div className="rounded-xl border border-destructive/25 bg-destructive/10 px-3 py-2 text-xs text-destructive space-y-1">
                      <p className="font-medium">Por que falhou</p>
                      <p>{failDetail}</p>
                    </div>
                  )}
                  <div className="flex flex-wrap gap-2">
                    {cap.status === 'failed' && voiceAllowed && (
                      <Button
                        size="sm"
                        variant="subtle"
                        shape="pill"
                        className="praxis-touch-target rounded-full px-4"
                        disabled={retryMutation.isPending}
                        onClick={() => retryMutation.mutate(cap.id)}
                      >
                        <RefreshCw className={cn('w-4 h-4 mr-1', retryMutation.isPending && 'animate-spin')} />
                        Tentar de novo
                      </Button>
                    )}
                    {(cap.status === 'transcribed' || cap.status === 'parsed') && cap.transcript && (
                      <Button
                        size="sm"
                        variant="ai"
                        shape="pill"
                        className="praxis-touch-target rounded-full px-4"
                        onClick={() => navigate(`/captura?capture=${cap.id}`)}
                      >
                        Continuar revisão
                      </Button>
                    )}
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </div>
      </SectionRead>
    </div>
  );
}
