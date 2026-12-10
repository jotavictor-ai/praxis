import React from 'react';
import { useQuery } from '@tanstack/react-query';
import { AlertCircle, ArrowRight, CheckCircle2, ClipboardList, Lock, RefreshCw } from 'lucide-react';
import { praxisApi } from '@/api/praxisClient';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { PraxisEmptyState, StatGrid, StatTile } from '@/components/layout/PraxisPage';
import { SectionLoadError, SectionLoading } from '@/components/shared/SectionRead';
import { buildSectionRead, isReadable } from '@/lib/readState';
import { actorLabel } from '@/lib/business';
import { cn } from '@/lib/utils';

const STATUS_LABELS = Object.freeze({
  blocked: 'Aguardando / bloqueado',
  in_progress: 'Em andamento',
  running: 'Em andamento',
  todo: 'Na fila',
  pending: 'Na fila',
  review: 'Em revisão',
  done: 'Concluído',
});

function statusLabel(status) {
  return STATUS_LABELS[status] || status || 'Aberto';
}

function formatFortalezaStamp(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  try {
    return new Intl.DateTimeFormat('pt-BR', {
      timeZone: 'America/Fortaleza',
      day: '2-digit',
      month: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    }).format(d);
  } catch {
    return iso.slice(0, 16);
  }
}

function BoardSkeleton() {
  return (
    <div className="space-y-6">
      <SectionLoading className="h-[7.5rem] lg:h-[4.75rem]" label="Carregando o quadro dos agentes" />
      <SectionLoading className="h-44" label="Carregando a fila de aprovações" />
      <SectionLoading className="h-44" label="Carregando as entregas recentes" />
    </div>
  );
}

function cleanBoardTitle(title) {
  const text = String(title || '').trim();
  const stripped = text.replace(/^[^:→]{2,32}\s*→\s*[^:]{2,32}:\s*/, '').trim();
  return stripped || text;
}

function ItemRow({ item, done = false }) {
  const from = actorLabel(item.created_by, 'Sistema');
  const to = actorLabel(item.assignee, 'Sem dono');
  const stamp = formatFortalezaStamp(done ? item.completed_at : item.created_at);
  const displayTitle = cleanBoardTitle(item.title);

  return (
    <li className="min-w-0 rounded-xl border border-white/[0.08] bg-card/70 p-3.5 transition-colors hover:border-white/15">
      <div className="flex flex-wrap items-center gap-2 text-xs text-stone-400">
        <span
          className={cn(
            'inline-flex items-center gap-1 rounded-full border px-2 py-0.5 font-medium',
            done
              ? 'border-emerald-500/25 bg-emerald-500/10 text-emerald-300'
              : item.needs_attention
                ? 'border-amber-500/30 bg-amber-500/10 text-amber-200'
                : 'border-white/10 bg-white/5 text-stone-200',
          )}
        >
          {done ? <CheckCircle2 className="size-3" aria-hidden /> : <AlertCircle className="size-3" aria-hidden />}
          {done ? 'Concluído' : statusLabel(item.status)}
        </span>
        <span className="inline-flex items-center gap-1 font-medium text-stone-200">
          {from}
          <ArrowRight className="size-3 text-stone-500" aria-hidden />
          {to}
        </span>
        {item.project ? (
          <span className="rounded-md bg-white/[0.06] px-1.5 py-0.5 text-[11px] text-stone-300">{item.project}</span>
        ) : null}
        {stamp ? <span className="ml-auto tabular-nums text-[11px] text-stone-400">{stamp}</span> : null}
      </div>
      <p className="mt-1.5 text-sm font-medium leading-snug text-stone-100 [overflow-wrap:anywhere]">{displayTitle}</p>
      {item.summary ? (
        <p className="mt-1 line-clamp-2 text-xs leading-relaxed text-stone-400 [overflow-wrap:anywhere]">{item.summary}</p>
      ) : null}
    </li>
  );
}

export default function AgentBoardTab() {
  const query = useQuery({
    queryKey: ['ops', 'agent-board'],
    queryFn: () => praxisApi.ops.agentBoard(),
    refetchInterval: 60_000,
  });
  const read = buildSectionRead([query]);

  if (read.status === 'error') {
    return <SectionLoadError what="o quadro dos agentes" read={read} testId="quadro-agentes-erro" />;
  }
  if (!isReadable(read) || !query.data) {
    return <BoardSkeleton />;
  }

  const data = query.data;
  if (!data.available) {
    return (
      <PraxisEmptyState
        compact
        icon={ClipboardList}
        title="Quadro indisponível"
        description={data.reason || 'O quadro do Hermes não está acessível neste ambiente.'}
      />
    );
  }

  const { summary, queue = [], recent_done: recentDone = [], by_assignee_7d: byAssignee = [], by_project_7d: byProject = [] } = data;

  return (
    <div className="space-y-6" data-testid="quadro-agentes-painel">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="inline-flex items-center gap-1.5 text-xs text-stone-400">
          <Lock className="size-3.5 text-primary" aria-hidden />
          Somente leitura · fonte única: quadro do Hermes · atualizado {formatFortalezaStamp(data.checked_at)}
        </p>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="min-h-10 gap-1.5 rounded-full border border-white/15 bg-card/70 px-3.5 text-xs text-stone-200 hover:bg-white/10 hover:text-white"
          onClick={() => query.refetch()}
          disabled={query.isFetching}
        >
          <RefreshCw className={cn('size-3.5', query.isFetching && 'animate-spin')} aria-hidden />
          Atualizar
        </Button>
      </div>

      <StatGrid className="grid-cols-1 sm:grid-cols-2 lg:grid-cols-4">
        <StatTile
          label="Fila e aprovações"
          value={summary.open_count}
          period={summary.blocked_count ? `${summary.blocked_count} bloqueado(s) ou aguardando` : 'Nada travado'}
        />
        <StatTile label="Concluídos (7 dias)" value={summary.last_7d_done} period="Pedidos fechados com retorno" />
        <StatTile label="Total (7 dias)" value={summary.last_7d_total} period="Pedidos registrados no quadro" />
        <StatTile label="Áreas ativas (7 dias)" value={summary.active_agents_7d} period="Agentes que receberam pedidos" />
      </StatGrid>

      <Card className="border-white/[0.08] bg-background/60 p-4 sm:p-5">
        <div className="mb-3 flex items-center justify-between gap-2">
          <h2 className="text-base font-semibold text-stone-100">Fila de aprovações e itens abertos</h2>
          <span className="text-xs tabular-nums text-stone-400">{queue.length}</span>
        </div>
        {queue.length === 0 ? (
          <p className="rounded-xl border border-dashed border-white/10 p-4 text-sm text-stone-400">
            Nenhum pedido aberto ou aguardando aprovação agora.
          </p>
        ) : (
          <ul className="space-y-2.5" data-testid="quadro-fila-lista">
            {queue.map((item) => <ItemRow key={item.id} item={item} />)}
          </ul>
        )}
      </Card>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <Card className="min-w-0 border-white/[0.08] bg-background/60 p-4 sm:p-5 lg:col-span-2">
          <div className="mb-3 flex items-center justify-between gap-2">
            <h2 className="text-base font-semibold text-stone-100">Entregas recentes</h2>
            <span className="text-xs tabular-nums text-stone-400">{recentDone.length}</span>
          </div>
          {recentDone.length === 0 ? (
            <p className="text-sm text-stone-400">Ainda não há pedidos concluídos registrados.</p>
          ) : (
            <ul className="space-y-2.5" data-testid="quadro-concluidos-lista">
              {recentDone.map((item) => <ItemRow key={item.id} item={item} done />)}
            </ul>
          )}
        </Card>

        <div className="min-w-0 space-y-6">
          <Card className="min-w-0 border-white/[0.08] bg-background/60 p-4 sm:p-5">
            <h2 className="mb-3 text-base font-semibold text-stone-100">Por agente (7 dias)</h2>
            {byAssignee.length === 0 ? (
              <p className="text-sm text-stone-400">Sem pedidos nos últimos 7 dias.</p>
            ) : (
              <ul className="space-y-2 text-sm">
                {byAssignee.map((row) => (
                  <li key={row.id} className="flex items-center justify-between gap-2 border-b border-white/[0.06] pb-1.5 last:border-0 last:pb-0">
                    <span className="truncate text-stone-200">{row.id === 'sem_dono' ? 'Sem dono' : actorLabel(row.id)}</span>
                    <span className="font-medium tabular-nums text-stone-300">{row.count}</span>
                  </li>
                ))}
              </ul>
            )}
          </Card>

          <Card className="min-w-0 border-white/[0.08] bg-background/60 p-4 sm:p-5">
            <h2 className="mb-3 text-base font-semibold text-stone-100">Por projeto (7 dias)</h2>
            {byProject.length === 0 ? (
              <p className="text-sm text-stone-400">Sem pedidos nos últimos 7 dias.</p>
            ) : (
              <ul className="space-y-2 text-sm">
                {byProject.map((row) => (
                  <li key={row.project || 'sem'} className="flex items-center justify-between gap-2 border-b border-white/[0.06] pb-1.5 last:border-0 last:pb-0">
                    <span className="truncate text-stone-200">{row.project || 'Sem projeto'}</span>
                    <span className="font-medium tabular-nums text-stone-300">{row.count}</span>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
      </div>
    </div>
  );
}
