import React, { useEffect, useRef, useState } from 'react';
import { PraxisEmptyState } from '@/components/layout/PraxisPage';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ExternalLink, Pencil, Plus } from 'lucide-react';
import { toast } from 'sonner';
import { praxisApi } from '@/api/praxisClient';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { SectionLoadError, SectionLoading } from '@/components/shared/SectionRead';
import { PlanReadOnlyCard } from '@/components/shared/PlanRequiredCard';
import { buildSectionRead } from '@/lib/readState';
import {
  OPPORTUNITY_STAGES,
  STAGES,
  STAGE_LABELS,
  businessErrorMessage,
  categoryLabel,
  clientKindLabel,
  clientStatusLabel,
  formatCents,
  formatDueDate,
  isOpportunityStage,
  isRevisionConflict,
  needsMoneyConfirmation,
  typeLabel,
} from '@/lib/business';
import { cn } from '@/lib/utils';
import { BusinessTimeline, DetailSection, DueLabel, FOCUS_RING, FrenteStep, PRESS, ROW_SURFACE, StageLabel, StageTag } from './BusinessBits';
import { ClientForm, DealForm } from './BusinessForms';
import DealHealth from './infra/DealHealth';
import DealMoneyConfirm from './money/DealMoneyConfirm';

const SHEET_CLASS =
  'w-full max-w-none overflow-y-auto border-white/10 bg-[#101319] px-4 pb-6 pt-6 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden sm:w-[min(680px,96vw)] sm:max-w-[680px] sm:px-7';
const OUTLINE_PILL = cn('h-10 rounded-full border-white/10 px-4 text-xs font-medium text-stone-200 hover:border-white/20 hover:bg-white/[0.05]', PRESS);

function useInvalidateBusiness() {
  const queryClient = useQueryClient();
  return () => queryClient.invalidateQueries({ queryKey: ['business'] });
}

/** Uma gravação por vez: o segundo toque antes do primeiro voltar não sai. */
function useSingleFlight(mutation) {
  const flying = useRef(false);
  return (variables) => {
    if (flying.current || mutation.isPending) return;
    flying.current = true;
    mutation.mutate(variables, {
      onSettled: () => {
        flying.current = false;
      },
    });
  };
}

function useFrentes(enabled) {
  return useQuery({ queryKey: ['projects'], queryFn: () => praxisApi.projects.list(), enabled, staleTime: 60_000 });
}

function useClients(enabled = true) {
  return useQuery({ queryKey: ['business', 'clients'], queryFn: () => praxisApi.business.clients.list(), enabled });
}

function SheetHead({ title, description, actions }) {
  return (
    <SheetHeader className="space-y-2 pr-8 text-left">
      <SheetTitle className="praxis-title text-left text-2xl leading-tight [overflow-wrap:anywhere]">{title}</SheetTitle>
      <SheetDescription asChild>
        <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-left text-sm text-muted-foreground">{description}</div>
      </SheetDescription>
      {actions ? <div className="flex flex-wrap gap-2 pt-1">{actions}</div> : null}
    </SheetHeader>
  );
}

// --- Negócio ---

function NextStepBlock({ deal, frente, today }) {
  const commercial = isOpportunityStage(deal.stage);
  if (commercial) {
    const step = String(deal.next_step || '').trim();
    return (
      <section className="space-y-2 rounded-2xl border border-domain-gold/20 bg-domain-gold/[0.04] p-4" data-testid="detalhe-proximo-passo">
        <h3 className="text-sm font-semibold text-domain-gold">Próximo passo</h3>
        {step ? (
          <p className="text-base font-medium leading-snug text-stone-100 [overflow-wrap:anywhere] [text-wrap:pretty]">{step}</p>
        ) : (
          <p className="text-sm text-muted-foreground">Sem próximo passo marcado.</p>
        )}
        {deal.next_step_due ? <DueLabel deal={deal} today={today} className="text-sm" /> : <p className="text-xs text-muted-foreground">Sem data de retorno.</p>}
        {frente ? <FrenteStep frente={frente} className="border-t border-white/[0.06] pt-2" /> : null}
      </section>
    );
  }
  if (!frente) return null;
  return (
    <section className="space-y-2 rounded-2xl border border-domain-gold/20 bg-domain-gold/[0.04] p-4" data-testid="detalhe-proximo-passo">
      <h3 className="text-sm font-semibold text-domain-gold">Próximo passo da frente</h3>
      <FrenteStep frente={frente} />
    </section>
  );
}

function StageChanger({ deal, onSubmit, busy, message }) {
  const [stage, setStage] = useState(deal.stage);
  const [note, setNote] = useState('');
  const [reason, setReason] = useState('');
  const changed = stage !== deal.stage;
  const lost = stage === 'perdido';
  const ready = changed && (!lost || reason.trim().length > 0) && !busy;

  const submit = async (event) => {
    event.preventDefault();
    if (!ready) return;
    const ok = await onSubmit({ stage, note: note.trim() || null, lost_reason: lost ? reason.trim() : null });
    if (ok) {
      setNote('');
      setReason('');
    }
  };

  // Depois de gravar, o seletor acompanha o estágio novo.
  useEffect(() => {
    setStage(deal.stage);
  }, [deal.stage]);

  return (
    <DetailSection title="Estágio" trailing={<StageTag stage={deal.stage} />} testId="detalhe-estagio">
      <form onSubmit={submit} className="space-y-3">
        <div className="space-y-1.5">
          <Label htmlFor="estagio-novo" className="text-xs font-medium text-stone-200">
            Mudar para
          </Label>
          <Select value={stage} onValueChange={setStage}>
            <SelectTrigger id="estagio-novo" className="w-full border-white/10 bg-black/20 text-base sm:text-sm">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {STAGES.map((value) => (
                <SelectItem key={value} value={value}>
                  <StageLabel stage={value} />
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        {changed ? (
          <>
            {lost ? (
              <div className="space-y-1.5">
                <Label htmlFor="estagio-motivo" className="text-xs font-medium text-stone-200">
                  Motivo da perda
                </Label>
                <Textarea
                  id="estagio-motivo"
                  value={reason}
                  onChange={(event) => setReason(event.target.value)}
                  placeholder="Ex.: Fechou com outro fornecedor"
                  className="min-h-[64px] border-white/10 bg-black/20 text-base sm:text-sm"
                />
              </div>
            ) : null}
            <div className="space-y-1.5">
              <Label htmlFor="estagio-nota" className="text-xs font-medium text-stone-200">
                Nota <span className="font-normal text-muted-foreground">(opcional)</span>
              </Label>
              <Input
                id="estagio-nota"
                value={note}
                onChange={(event) => setNote(event.target.value)}
                className="border-white/10 bg-black/20 text-base sm:text-sm"
                autoComplete="off"
              />
            </div>
            <Button type="submit" className="h-10 rounded-full px-5 font-semibold" disabled={!ready} aria-busy={busy || undefined}>
              {busy ? 'Salvando…' : 'Mudar estágio'}
            </Button>
          </>
        ) : null}
        {message ? (
          <p role="alert" className="rounded-xl border border-domain-gold/25 bg-domain-gold/[0.06] px-3.5 py-2.5 text-sm text-stone-100" data-testid="aviso-estagio">
            {message}
          </p>
        ) : null}
      </form>
    </DetailSection>
  );
}

function MoneyBlock({ deal, hidden }) {
  const rows = [
    ['Valor estimado', formatCents(deal.est_value_cents, hidden)],
    ['Implantação', formatCents(deal.setup_total_cents, hidden)],
    ['Mensalidade', formatCents(deal.monthly_cents, hidden)],
    ['Início', deal.contract_start ? formatDueDate(deal.contract_start, '0000') : null],
    ['Meses', deal.contract_months !== null && deal.contract_months !== undefined ? String(deal.contract_months) : null],
  ].filter(([, value]) => value !== null);
  const note = String(deal.terms_note || '').trim();
  const pending = needsMoneyConfirmation(deal);
  return (
    <DetailSection
      title="Combinado"
      testId="detalhe-combinado"
      trailing={
        pending ? (
          <span className="rounded-full border border-domain-gold/30 bg-domain-gold/[0.08] px-2 py-0.5 text-[11px] font-medium text-domain-gold">
            a confirmar
          </span>
        ) : null
      }
    >
      {rows.length || note ? (
        <>
          {rows.length ? (
            <dl className="grid grid-cols-2 gap-x-4 gap-y-2.5 sm:grid-cols-3">
              {rows.map(([label, value]) => (
                <div key={label} className="min-w-0">
                  <dt className="text-[11px] text-muted-foreground">{label}</dt>
                  <dd className="text-sm font-medium tabular-nums text-stone-100">{value}</dd>
                </div>
              ))}
            </dl>
          ) : null}
          {note ? <p className="text-sm leading-relaxed text-stone-300 [overflow-wrap:anywhere]">{note}</p> : null}
        </>
      ) : (
        <p className="text-sm text-muted-foreground">Nada combinado ainda.</p>
      )}
      <DealMoneyConfirm deal={deal} hidden={hidden} />
    </DetailSection>
  );
}

function LinksBlock({ deal }) {
  const links = [
    ['Produção', deal.prod_url, true],
    ['Documentação', deal.doc_url, true],
    ['Repositório', deal.repo_path, false],
  ].filter(([, value]) => String(value || '').trim());
  if (!links.length) return null;
  return (
    <DetailSection title="Links">
      <ul className="space-y-1.5">
        {links.map(([label, value, external]) => (
          <li key={label} className="flex min-w-0 items-baseline gap-2 text-sm">
            <span className="w-24 shrink-0 text-xs text-muted-foreground">{label}</span>
            {external && /^https?:\/\//i.test(value) ? (
              <a
                href={value}
                target="_blank"
                rel="noreferrer"
                className={cn('inline-flex min-w-0 items-center gap-1 text-domain-gold hover:underline', FOCUS_RING)}
              >
                <span className="truncate">{value.replace(/^https?:\/\//i, '')}</span>
                <ExternalLink className="h-3.5 w-3.5 shrink-0" aria-hidden />
              </a>
            ) : (
              <span className="min-w-0 break-all text-stone-300">{value}</span>
            )}
          </li>
        ))}
      </ul>
    </DetailSection>
  );
}

function NoteInput({ onSubmit, busy, inputRef }) {
  const [value, setValue] = useState('');
  const send = async () => {
    const summary = value.trim();
    if (!summary || busy) return;
    const ok = await onSubmit(summary);
    if (ok) setValue('');
  };
  return (
    <div className="flex gap-2">
      <Input
        value={value}
        onChange={(event) => setValue(event.target.value)}
        ref={inputRef}
        placeholder="Registrar nota"
        aria-label="Registrar nota"
        className="border-white/10 bg-black/20 text-base sm:text-sm"
        autoComplete="off"
        onKeyDown={(event) => {
          if (event.key === 'Enter') {
            event.preventDefault();
            send();
          }
        }}
      />
      <Button type="button" variant="outline" className={cn('h-10 shrink-0 border-white/10', PRESS)} disabled={busy || !value.trim()} onClick={send}>
        {busy ? 'Salvando…' : 'Registrar'}
      </Button>
    </div>
  );
}

function DealPanel({ id, fallbackTitle, today, hidden, onOpenClient, readOnly = false }) {
  const noteRef = useRef(null);
  const invalidate = useInvalidateBusiness();
  const query = useQuery({ queryKey: ['business', 'deal', id], queryFn: () => praxisApi.business.deals.get(id) });
  const read = buildSectionRead([query]);
  const [editing, setEditing] = useState(false);
  const [formMessage, setFormMessage] = useState('');
  const [stageMessage, setStageMessage] = useState('');
  const clients = useClients(editing);
  const frentes = useFrentes(editing);
  const data = query.data;
  const deal = data?.deal;

  const conflictOrMessage = async (err, setMessage) => {
    setMessage(businessErrorMessage(err));
    if (isRevisionConflict(err)) {
      await query.refetch();
      invalidate();
    }
  };

  const save = useMutation({
    mutationFn: (changes) => praxisApi.business.deals.update(id, { ...changes, expected_revision: query.data?.deal?.revision }),
    onSuccess: () => {
      setEditing(false);
      setFormMessage('');
      invalidate();
      toast.success('Negócio salvo');
    },
    onError: (err) => conflictOrMessage(err, setFormMessage),
  });
  const sendSave = useSingleFlight(save);

  const stage = useMutation({
    mutationFn: (body) => praxisApi.business.deals.changeStage(id, { ...body, expected_revision: query.data?.deal?.revision }),
  });

  const note = useMutation({
    mutationFn: (summary) => praxisApi.business.events.create({ entity_type: 'deal', entity_id: id, kind: 'nota', summary }),
  });

  const changeStage = async ({ stage: next, note: text, lost_reason: reason }) => {
    if (stage.isPending) return false;
    const body = { stage: next };
    if (text) body.note = text;
    if (reason) body.lost_reason = reason;
    try {
      await stage.mutateAsync(body);
      setStageMessage('');
      invalidate();
      toast.success(`Agora em ${STAGE_LABELS[next]}`);
      return true;
    } catch (err) {
      await conflictOrMessage(err, setStageMessage);
      return false;
    }
  };

  const addNote = async (summary) => {
    if (note.isPending) return false;
    try {
      await note.mutateAsync(summary);
      invalidate();
      return true;
    } catch (err) {
      toast.error(businessErrorMessage(err, 'Não deu para registrar a nota. Tente de novo.'));
      return false;
    }
  };

  const title = deal?.title || fallbackTitle || 'Negócio';

  if (!deal) {
    return (
      <>
        <SheetHead title={title} description={<span>Negócio</span>} />
        <div className="mt-6">
          {read.status === 'error' ? <SectionLoadError what="o negócio" read={read} /> : <SectionLoading className="h-64" label="Carregando o negócio" />}
        </div>
      </>
    );
  }

  const client = data.client;
  const description = (
    <>
      {client ? (
        <button
          type="button"
          onClick={() => onOpenClient(client)}
          className={cn('inline-flex min-h-8 items-center gap-1 rounded-md font-medium text-stone-100 underline decoration-white/25 underline-offset-4 hover:decoration-white/60', FOCUS_RING)}
        >
          {client.name}
        </button>
      ) : null}
      {client ? <span aria-hidden>·</span> : null}
      <span>{typeLabel(deal.type)}</span>
      <span aria-hidden>·</span>
      <span>{categoryLabel(deal.category)}</span>
    </>
  );

  if (editing) {
    return (
      <>
        <SheetHead title={title} description={<span>Editando o negócio</span>} />
        <div className="mt-6">
          <DealForm
            deal={deal}
            clients={clients.data || []}
            frentes={frentes.data || []}
            submitting={save.isPending}
            message={formMessage}
            onSubmit={(changes) => {
              if (!Object.keys(changes).length) {
                setEditing(false);
                setFormMessage('');
                return;
              }
              sendSave(changes);
            }}
            onCancel={() => {
              setEditing(false);
              setFormMessage('');
            }}
          />
        </div>
      </>
    );
  }

  const scope = String(deal.scope_summary || '').trim();
  return (
    <>
      <SheetHead
        title={title}
        description={description}
        actions={!readOnly ? (
          <Button type="button" variant="outline" className={OUTLINE_PILL} onClick={() => setEditing(true)}>
            <Pencil className="mr-1.5 h-3.5 w-3.5" aria-hidden />
            Editar
          </Button>
        ) : null}
      />
      <div className="mt-6 space-y-4" data-testid="detalhe-negocio">
        {readOnly ? <PlanReadOnlyCard requiredPlan="business" moduleLabel="Negócios" /> : null}
        <NextStepBlock deal={deal} frente={data.frente} today={today} />
        {deal.stage === 'perdido' && deal.lost_reason ? (
          <p className="rounded-xl border border-white/[0.06] px-4 py-3 text-sm text-stone-300 [overflow-wrap:anywhere]">
            <span className="text-muted-foreground">Motivo da perda: </span>
            {deal.lost_reason}
          </p>
        ) : null}
        {!readOnly ? <StageChanger key={deal.id} deal={deal} onSubmit={changeStage} busy={stage.isPending} message={stageMessage} /> : null}
        {scope ? (
          <DetailSection title="Escopo">
            <p className="whitespace-pre-line text-sm leading-relaxed text-stone-200 [overflow-wrap:anywhere]">{scope}</p>
          </DetailSection>
        ) : null}
        <MoneyBlock deal={deal} hidden={hidden} />
        <LinksBlock deal={deal} />
        <DealHealth dealId={deal.id} />
        <section className="space-y-3 pt-2">
          <h3 className="text-sm font-semibold text-stone-100">Linha do tempo</h3>
          <BusinessTimeline events={data.events || []} today={today} actionLabel={readOnly ? undefined : 'Escrever nota'} onAction={readOnly ? undefined : () => noteRef.current?.focus()} />
          {!readOnly ? <NoteInput inputRef={noteRef} onSubmit={addNote} busy={note.isPending} /> : null}
        </section>
      </div>
    </>
  );
}

// --- Cliente ---

function ClientPanel({ id, fallbackTitle, today, onOpenDeal, onNewDeal, readOnly = false }) {
  const invalidate = useInvalidateBusiness();
  const query = useQuery({ queryKey: ['business', 'client', id], queryFn: () => praxisApi.business.clients.get(id) });
  const read = buildSectionRead([query]);
  const [editing, setEditing] = useState(false);
  const [formMessage, setFormMessage] = useState('');
  const client = query.data?.client;

  const save = useMutation({
    mutationFn: (changes) => praxisApi.business.clients.update(id, { ...changes, expected_revision: query.data?.client?.revision }),
    onSuccess: () => {
      setEditing(false);
      setFormMessage('');
      invalidate();
      toast.success('Cliente salvo');
    },
    onError: async (err) => {
      setFormMessage(businessErrorMessage(err));
      if (isRevisionConflict(err)) {
        await query.refetch();
        invalidate();
      }
    },
  });
  const sendSave = useSingleFlight(save);

  const title = client?.name || fallbackTitle || 'Cliente';
  if (!client) {
    return (
      <>
        <SheetHead title={title} description={<span>Cliente</span>} />
        <div className="mt-6">
          {read.status === 'error' ? <SectionLoadError what="o cliente" read={read} /> : <SectionLoading className="h-48" label="Carregando o cliente" />}
        </div>
      </>
    );
  }

  if (editing) {
    return (
      <>
        <SheetHead title={title} description={<span>Editando o cliente</span>} />
        <div className="mt-6">
          <ClientForm
            client={client}
            submitting={save.isPending}
            message={formMessage}
            onSubmit={(changes) => {
              if (!Object.keys(changes).length) {
                setEditing(false);
                setFormMessage('');
                return;
              }
              sendSave(changes);
            }}
            onCancel={() => {
              setEditing(false);
              setFormMessage('');
            }}
          />
        </div>
      </>
    );
  }

  const deals = query.data.deals || [];
  const facts = [
    ['Contato', client.contact_name],
    ['Canal', client.contact_channel],
  ].filter(([, value]) => String(value || '').trim());
  const notes = String(client.notes || '').trim();

  return (
    <>
      <SheetHead
        title={title}
        description={
          <>
            <span>{clientStatusLabel(client.status)}</span>
            <span aria-hidden>·</span>
            <span>{clientKindLabel(client.kind)}</span>
          </>
        }
        actions={!readOnly ? (
          <>
            <Button type="button" variant="outline" className={OUTLINE_PILL} onClick={() => setEditing(true)}>
              <Pencil className="mr-1.5 h-3.5 w-3.5" aria-hidden />
              Editar cliente
            </Button>
            <Button type="button" variant="outline" className={OUTLINE_PILL} onClick={() => onNewDeal(client)}>
              <Plus className="mr-1.5 h-3.5 w-3.5" aria-hidden />
              Novo negócio
            </Button>
          </>
        ) : null}
      />
      <div className="mt-6 space-y-4" data-testid="detalhe-cliente">
        {readOnly ? <PlanReadOnlyCard requiredPlan="business" moduleLabel="Negócios" /> : null}
        {facts.length || notes ? (
          <DetailSection title="Contato">
            {facts.length ? (
              <dl className="grid grid-cols-2 gap-x-4 gap-y-2">
                {facts.map(([label, value]) => (
                  <div key={label} className="min-w-0">
                    <dt className="text-[11px] text-muted-foreground">{label}</dt>
                    <dd className="text-sm text-stone-100 [overflow-wrap:anywhere]">{value}</dd>
                  </div>
                ))}
              </dl>
            ) : null}
            {notes ? <p className="whitespace-pre-line text-sm leading-relaxed text-stone-300 [overflow-wrap:anywhere]">{notes}</p> : null}
          </DetailSection>
        ) : null}

        <DetailSection title="Negócios">
          {deals.length ? (
            <ul className="space-y-2">
              {deals.map((deal) => (
                <li key={deal.id}>
                  <button
                    type="button"
                    onClick={() => onOpenDeal(deal)}
                    className={cn('group flex min-h-11 w-full min-w-0 items-center justify-between gap-3 px-3.5 py-2.5 text-left', ROW_SURFACE, FOCUS_RING, PRESS)}
                  >
                    <span className="min-w-0">
                      <span className="block text-sm font-medium text-stone-100 [overflow-wrap:anywhere] group-hover:text-white">{deal.title}</span>
                      <span className="block text-xs text-muted-foreground">{categoryLabel(deal.category)}</span>
                    </span>
                    <StageTag stage={deal.stage} />
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <PraxisEmptyState compact title="Nenhum negócio com este cliente ainda." actionLabel={readOnly ? undefined : 'Vincular novo negócio'} onAction={readOnly ? undefined : () => onNewDeal(client)} />
          )}
        </DetailSection>

        <section className="space-y-3 pt-2">
          <h3 className="text-sm font-semibold text-stone-100">Linha do tempo</h3>
          <BusinessTimeline events={query.data.events || []} today={today} actionLabel={readOnly ? undefined : 'Editar cadastro'} onAction={readOnly ? undefined : () => setEditing(true)} />
        </section>
      </div>
    </>
  );
}

// --- Criação ---

function NewClientPanel({ onCreated, onCancel }) {
  const invalidate = useInvalidateBusiness();
  const [message, setMessage] = useState('');
  const create = useMutation({
    mutationFn: (body) => praxisApi.business.clients.create(body),
    onSuccess: (row) => {
      invalidate();
      toast.success('Cliente criado');
      onCreated(row);
    },
    onError: (err) => setMessage(businessErrorMessage(err)),
  });
  const send = useSingleFlight(create);
  return (
    <>
      <SheetHead title="Novo cliente" description={<span>Quem paga ou pode vir a pagar.</span>} />
      <div className="mt-6">
        <ClientForm submitting={create.isPending} message={message} onSubmit={send} onCancel={onCancel} />
      </div>
    </>
  );
}

function NewDealPanel({ preset, onCreated, onCancel }) {
  const invalidate = useInvalidateBusiness();
  const [message, setMessage] = useState('');
  const clients = useClients(true);
  const frentes = useFrentes(true);
  const opportunity = OPPORTUNITY_STAGES.includes(preset?.stage);
  const create = useMutation({
    mutationFn: (body) => praxisApi.business.deals.create(body),
    onSuccess: (row) => {
      invalidate();
      toast.success(isOpportunityStage(row?.stage) ? 'Oportunidade criada' : 'Negócio criado');
      onCreated(row);
    },
    onError: (err) => setMessage(businessErrorMessage(err)),
  });
  const send = useSingleFlight(create);
  return (
    <>
      <SheetHead title={opportunity ? 'Nova oportunidade' : 'Novo negócio'} description={<span>{opportunity ? 'Antes de fechar.' : 'Projeto, serviço ou produto próprio.'}</span>} />
      <div className="mt-6">
        {clients.data ? (
          <DealForm
            preset={preset}
            clients={clients.data}
            frentes={frentes.data || []}
            submitting={create.isPending}
            message={message}
            submitLabel={opportunity ? 'Criar oportunidade' : 'Criar negócio'}
            onSubmit={send}
            onCancel={onCancel}
          />
        ) : clients.isError ? (
          <SectionLoadError what="os clientes" read={buildSectionRead([clients])} />
        ) : (
          <SectionLoading className="h-64" label="Carregando os clientes" />
        )}
      </div>
    </>
  );
}

/**
 * Painel de detalhe: lateral no computador, tela cheia no celular. Abre em leitura; edição sob demanda.
 * `panel`: { view: 'deal'|'client'|'newClient'|'newDeal', id?, title?, preset? }.
 */
export default function BusinessSheet({ panel, onPanel, onClose, today, hidden, readOnly = false }) {
  const contentRef = useRef(null);
  const key = panel ? `${panel.view}:${panel.id || ''}` : 'fechado';

  useEffect(() => {
    if (contentRef.current) contentRef.current.scrollTop = 0;
  }, [key]);

  const openDeal = (deal) => onPanel({ view: 'deal', id: deal.id, title: deal.title });
  const openClient = (client) => onPanel({ view: 'client', id: client.id, title: client.name });

  return (
    <Sheet open={Boolean(panel)} onOpenChange={(open) => (open ? null : onClose())}>
      <SheetContent ref={contentRef} side="right" className={SHEET_CLASS} data-testid="painel-negocios">
        {panel?.view === 'deal' ? (
          <DealPanel key={key} id={panel.id} fallbackTitle={panel.title} today={today} hidden={hidden} onOpenClient={openClient} readOnly={readOnly} />
        ) : null}
        {panel?.view === 'client' ? (
          <ClientPanel
            key={key}
            id={panel.id}
            fallbackTitle={panel.title}
            today={today}
            onOpenDeal={openDeal}
            onNewDeal={(client) => onPanel({ view: 'newDeal', preset: { client_id: client.id, stage: 'potencial' } })}
            readOnly={readOnly}
          />
        ) : null}
        {panel?.view === 'newClient' ? (
          readOnly ? <PlanReadOnlyCard requiredPlan="business" moduleLabel="Negócios" /> : <NewClientPanel key={key} onCreated={openClient} onCancel={onClose} />
        ) : null}
        {panel?.view === 'newDeal' ? (
          readOnly ? <PlanReadOnlyCard requiredPlan="business" moduleLabel="Negócios" /> : <NewDealPanel key={key} preset={panel.preset || {}} onCreated={openDeal} onCancel={onClose} />
        ) : null}
      </SheetContent>
    </Sheet>
  );
}
