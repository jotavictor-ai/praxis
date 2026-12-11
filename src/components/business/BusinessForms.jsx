import React, { useState } from 'react';
import { StageLabel } from './BusinessBits';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import {
  CATEGORY_LABELS,
  CLIENT_KIND_LABELS,
  CLIENT_STATUS_LABELS,
  DEAL_CATEGORIES,
  DEAL_TYPES,
  OWN_PRODUCT,
  STAGES,
  TYPE_LABELS,
  centsToInput,
  changedFields,
  isOpportunityStage,
  parseReaisToCents,
  parseWholeNumber,
} from '@/lib/business';
import { cn } from '@/lib/utils';

const NO_FRENTE = '__sem_frente__';
const FIELD_INPUT = 'border-white/10 bg-black/20 text-base sm:text-sm';
const CREATE_STAGES = STAGES.filter((stage) => stage !== 'encerrado' && stage !== 'perdido');
const MONEY_HINT = 'Ex.: 1.500,00';
const MONEY_ERROR = 'Valor inválido. Use só números, como 1.500,00.';

function Field({ id, label, hint, error, children, className }) {
  return (
    <div className={cn('min-w-0 space-y-1.5', className)}>
      <div className="flex items-end justify-between gap-3">
        <Label htmlFor={id} className="text-xs font-medium text-stone-200">
          {label}
        </Label>
        {hint ? <span className="text-[11px] text-muted-foreground/60">{hint}</span> : null}
      </div>
      {children}
      {error ? (
        <p id={`${id}-erro`} className="text-xs text-destructive">
          {error}
        </p>
      ) : null}
    </div>
  );
}

const fieldProps = (id, error) => ({
  id,
  'aria-invalid': error ? true : undefined,
  'aria-describedby': error ? `${id}-erro` : undefined,
});

function Choice({ id, value, onChange, options, placeholder, error, disabled }) {
  return (
    <Select value={value || ''} onValueChange={onChange} disabled={disabled}>
      <SelectTrigger {...fieldProps(id, error)} className={cn('w-full', FIELD_INPUT)}>
        <SelectValue placeholder={placeholder} />
      </SelectTrigger>
      <SelectContent>
        {options.map((option) => (
          <SelectItem key={option.value} value={option.value}>
            {option.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

/** Aviso da gravação: erro da API (ou conflito) junto dos botões, sem apagar o que foi digitado. */
function FormMessage({ message }) {
  if (!message) return null;
  return (
    <p role="alert" className="rounded-xl border border-domain-gold/25 bg-domain-gold/[0.06] px-3.5 py-2.5 text-sm leading-relaxed text-stone-100" data-testid="aviso-formulario">
      {message}
    </p>
  );
}

function FormFooter({ onCancel, submitting, submitLabel }) {
  return (
    <div className="sticky bottom-0 -mx-2 flex justify-end gap-2 border-t border-white/[0.06] bg-[#101319]/95 px-2 py-3 backdrop-blur">
      <Button type="button" variant="ghost" className="h-11 rounded-full px-4" onClick={onCancel} disabled={submitting}>
        Cancelar
      </Button>
      <Button type="submit" className="h-11 rounded-full px-5 font-semibold" disabled={submitting} aria-busy={submitting || undefined}>
        {submitting ? 'Salvando…' : submitLabel}
      </Button>
    </div>
  );
}

const text = (value) => {
  const trimmed = String(value ?? '').trim();
  return trimmed === '' ? null : trimmed;
};

// --- Cliente ---

function clientForm(client) {
  return {
    name: client?.name || '',
    kind: client?.kind || 'empresa',
    status: client?.status || 'prospect',
    contact_name: client?.contact_name || '',
    contact_channel: client?.contact_channel || '',
    notes: client?.notes || '',
  };
}

function clientPayload(form) {
  return {
    name: text(form.name),
    kind: form.kind,
    status: form.status,
    contact_name: text(form.contact_name),
    contact_channel: text(form.contact_channel),
    notes: text(form.notes),
  };
}

/**
 * Novo cliente ou edição. Em edição manda só o que mudou desde que o formulário abriu.
 * `onSubmit(payload)` devolve uma promessa; o erro chega em `message` e o formulário fica como está.
 */
export function ClientForm({ client = null, onSubmit, onCancel, submitting = false, message = '' }) {
  const [form, setForm] = useState(() => clientForm(client));
  const [snapshot] = useState(() => clientPayload(clientForm(client)));
  const [errors, setErrors] = useState({});
  const editing = Boolean(client);
  const set = (key) => (event) => setForm((prev) => ({ ...prev, [key]: event?.target ? event.target.value : event }));

  const submit = (event) => {
    event.preventDefault();
    if (submitting) return;
    const payload = clientPayload(form);
    const nextErrors = {};
    if (!payload.name) nextErrors.name = 'Informe o nome do cliente.';
    setErrors(nextErrors);
    if (Object.keys(nextErrors).length) return;
    onSubmit(editing ? changedFields(snapshot, payload) : payload);
  };

  return (
    <form onSubmit={submit} className="space-y-5" noValidate data-testid="form-cliente">
      <section className="space-y-4 rounded-2xl border border-white/[0.06] bg-white/[0.02] p-4">
        <Field id="cliente-nome" label="Nome" error={errors.name}>
          <Input {...fieldProps('cliente-nome', errors.name)} value={form.name} onChange={set('name')} placeholder="Ex.: Rede Vidal" className={FIELD_INPUT} autoComplete="off" />
        </Field>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field id="cliente-tipo" label="Tipo">
            <Choice id="cliente-tipo" value={form.kind} onChange={set('kind')} options={Object.entries(CLIENT_KIND_LABELS).map(([value, label]) => ({ value, label }))} />
          </Field>
          <Field id="cliente-situacao" label="Situação">
            <Choice id="cliente-situacao" value={form.status} onChange={set('status')} options={Object.entries(CLIENT_STATUS_LABELS).map(([value, label]) => ({ value, label }))} />
          </Field>
        </div>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field id="cliente-contato" label="Contato">
            <Input id="cliente-contato" value={form.contact_name} onChange={set('contact_name')} placeholder="Ex.: Raul" className={FIELD_INPUT} autoComplete="off" />
          </Field>
          <Field id="cliente-canal" label="Canal">
            <Input id="cliente-canal" value={form.contact_channel} onChange={set('contact_channel')} placeholder="Ex.: WhatsApp" className={FIELD_INPUT} autoComplete="off" />
          </Field>
        </div>
        <Field id="cliente-observacoes" label="Observações">
          <Textarea id="cliente-observacoes" value={form.notes} onChange={set('notes')} className={cn('min-h-[88px]', FIELD_INPUT)} />
        </Field>
      </section>
      <FormMessage message={message} />
      <FormFooter onCancel={onCancel} submitting={submitting} submitLabel={editing ? 'Salvar cliente' : 'Criar cliente'} />
    </form>
  );
}

// --- Negócio ---

function dealForm(deal, preset = {}) {
  return {
    title: deal?.title || '',
    type: deal?.type || preset.type || 'projeto',
    client_id: deal?.client_id || preset.client_id || '',
    category: deal?.category || preset.category || '',
    stage: deal?.stage || preset.stage || 'potencial',
    frente_slug: deal?.frente_slug || '',
    scope_summary: deal?.scope_summary || '',
    next_step: deal?.next_step || '',
    next_step_due: deal?.next_step_due || '',
    est_value: centsToInput(deal?.est_value_cents ?? null),
    setup_total: centsToInput(deal?.setup_total_cents ?? null),
    monthly: centsToInput(deal?.monthly_cents ?? null),
    contract_start: deal?.contract_start || '',
    contract_months: deal?.contract_months === null || deal?.contract_months === undefined ? '' : String(deal.contract_months),
    terms_note: deal?.terms_note || '',
    prod_url: deal?.prod_url || '',
    repo_path: deal?.repo_path || '',
    doc_url: deal?.doc_url || '',
  };
}

/** Formulário → corpo da API. Valores em reais viram centavos; campo limpo vira null. */
export function dealPayload(form, { withStage = false } = {}) {
  const errors = {};
  const money = {};
  for (const [field, key] of [['est_value', 'est_value_cents'], ['setup_total', 'setup_total_cents'], ['monthly', 'monthly_cents']]) {
    const parsed = parseReaisToCents(form[field]);
    if (!parsed.ok) errors[field] = MONEY_ERROR;
    else money[key] = parsed.cents;
  }
  const months = parseWholeNumber(form.contract_months);
  if (!months.ok) errors.contract_months = 'Use um número inteiro de meses.';
  const own = form.type === OWN_PRODUCT;
  const payload = {
    title: text(form.title),
    type: form.type,
    category: form.category || null,
    client_id: own ? null : form.client_id || null,
    frente_slug: form.frente_slug || null,
    scope_summary: text(form.scope_summary),
    next_step: text(form.next_step),
    next_step_due: form.next_step_due || null,
    ...money,
    contract_start: form.contract_start || null,
    contract_months: months.ok ? months.value : null,
    terms_note: text(form.terms_note),
    prod_url: text(form.prod_url),
    repo_path: text(form.repo_path),
    doc_url: text(form.doc_url),
  };
  if (withStage) payload.stage = form.stage;
  if (!payload.title) errors.title = 'Informe o título.';
  if (!payload.category) errors.category = 'Escolha a categoria.';
  if (!own && !payload.client_id) errors.client_id = 'Escolha o cliente.';
  return { payload, errors };
}

/**
 * Novo negócio (ou oportunidade) e edição. Criação manda só o que foi preenchido; edição manda
 * só o que mudou desde a abertura, para não desfazer o que outra pessoa mudou nos outros campos.
 */
export function DealForm({
  deal = null,
  preset = {},
  clients = [],
  frentes = [],
  onSubmit,
  onCancel,
  submitting = false,
  message = '',
  submitLabel,
}) {
  const [form, setForm] = useState(() => dealForm(deal, preset));
  const [snapshot] = useState(() => dealPayload(dealForm(deal, preset)).payload);
  const [errors, setErrors] = useState({});
  const editing = Boolean(deal);
  const set = (key) => (event) => setForm((prev) => ({ ...prev, [key]: event?.target ? event.target.value : event }));
  const own = form.type === OWN_PRODUCT;
  const commercial = isOpportunityStage(form.stage);

  const submit = (event) => {
    event.preventDefault();
    if (submitting) return;
    const { payload, errors: nextErrors } = dealPayload(form, { withStage: !editing });
    setErrors(nextErrors);
    if (Object.keys(nextErrors).length) return;
    if (editing) {
      onSubmit(changedFields(snapshot, payload));
      return;
    }
    // Criação: o que ficou vazio não vai (a API guarda null por conta própria).
    const body = Object.fromEntries(Object.entries(payload).filter(([, value]) => value !== null));
    onSubmit(body);
  };

  const frenteOptions = [{ value: NO_FRENTE, label: 'Nenhuma' }, ...frentes.map((f) => ({ value: f.slug, label: f.name || f.slug }))];
  if (form.frente_slug && !frentes.some((f) => f.slug === form.frente_slug)) {
    frenteOptions.push({ value: form.frente_slug, label: form.frente_slug });
  }

  return (
    <form onSubmit={submit} className="space-y-5" noValidate data-testid="form-negocio">
      <section className="space-y-4 rounded-2xl border border-white/[0.06] bg-white/[0.02] p-4">
        <Field id="negocio-titulo" label="Título" error={errors.title}>
          <Input {...fieldProps('negocio-titulo', errors.title)} value={form.title} onChange={set('title')} placeholder="Ex.: Site institucional" className={FIELD_INPUT} autoComplete="off" />
        </Field>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field id="negocio-tipo" label="Tipo">
            <Choice id="negocio-tipo" value={form.type} onChange={set('type')} options={DEAL_TYPES.map((value) => ({ value, label: TYPE_LABELS[value] }))} />
          </Field>
          {own ? null : (
            <Field id="negocio-cliente" label="Cliente" error={errors.client_id}>
              {clients.length ? (
                <Choice
                  id="negocio-cliente"
                  value={form.client_id}
                  onChange={set('client_id')}
                  placeholder="Escolha o cliente"
                  error={errors.client_id}
                  options={clients.map((client) => ({ value: client.id, label: client.name }))}
                />
              ) : (
                <p id="negocio-cliente" className="rounded-md border border-dashed border-white/10 px-3 py-2.5 text-sm text-muted-foreground">
                  Nenhum cliente cadastrado ainda.
                </p>
              )}
            </Field>
          )}
          <Field id="negocio-categoria" label="Categoria" error={errors.category}>
            <Choice
              id="negocio-categoria"
              value={form.category}
              onChange={set('category')}
              placeholder="Escolha a categoria"
              error={errors.category}
              options={DEAL_CATEGORIES.map((value) => ({ value, label: CATEGORY_LABELS[value] }))}
            />
          </Field>
          {editing ? null : (
            <Field id="negocio-estagio" label="Estágio inicial">
              <Choice id="negocio-estagio" value={form.stage} onChange={set('stage')} options={CREATE_STAGES.map((value) => ({ value, label: <StageLabel stage={value} /> }))} />
            </Field>
          )}
          <Field id="negocio-frente" label="Frente ligada" className={editing ? undefined : 'sm:col-span-2'}>
            <Choice
              id="negocio-frente"
              value={form.frente_slug || NO_FRENTE}
              onChange={(value) => setForm((prev) => ({ ...prev, frente_slug: value === NO_FRENTE ? '' : value }))}
              options={frenteOptions}
            />
          </Field>
        </div>
        <Field id="negocio-escopo" label="Escopo">
          <Textarea id="negocio-escopo" value={form.scope_summary} onChange={set('scope_summary')} placeholder="O que entra neste negócio" className={cn('min-h-[80px]', FIELD_INPUT)} />
        </Field>
      </section>

      {commercial ? (
        <section className="space-y-4 rounded-2xl border border-domain-gold/15 bg-domain-gold/[0.025] p-4">
          <Field id="negocio-proximo" label="Próximo passo">
            <Textarea id="negocio-proximo" value={form.next_step} onChange={set('next_step')} placeholder="Ex.: Mandar proposta revisada" className={cn('min-h-[72px]', FIELD_INPUT)} />
          </Field>
          <Field id="negocio-retorno" label="Retorno" className="sm:max-w-[14rem]">
            <Input id="negocio-retorno" type="date" value={form.next_step_due} onChange={set('next_step_due')} className={FIELD_INPUT} />
          </Field>
        </section>
      ) : null}

      <section className="space-y-4 rounded-2xl border border-white/[0.06] bg-white/[0.02] p-4">
        <h3 className="text-xs font-medium text-muted-foreground">Combinado</h3>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <Field id="negocio-valor" label="Valor estimado" error={errors.est_value}>
            <Input {...fieldProps('negocio-valor', errors.est_value)} inputMode="decimal" value={form.est_value} onChange={set('est_value')} placeholder={MONEY_HINT} className={FIELD_INPUT} autoComplete="off" />
          </Field>
          <Field id="negocio-implantacao" label="Implantação" error={errors.setup_total}>
            <Input {...fieldProps('negocio-implantacao', errors.setup_total)} inputMode="decimal" value={form.setup_total} onChange={set('setup_total')} placeholder={MONEY_HINT} className={FIELD_INPUT} autoComplete="off" />
          </Field>
          <Field id="negocio-mensalidade" label="Mensalidade" error={errors.monthly}>
            <Input {...fieldProps('negocio-mensalidade', errors.monthly)} inputMode="decimal" value={form.monthly} onChange={set('monthly')} placeholder={MONEY_HINT} className={FIELD_INPUT} autoComplete="off" />
          </Field>
          <Field id="negocio-inicio" label="Início">
            <Input id="negocio-inicio" type="date" value={form.contract_start} onChange={set('contract_start')} className={FIELD_INPUT} />
          </Field>
          <Field id="negocio-meses" label="Meses" error={errors.contract_months}>
            <Input {...fieldProps('negocio-meses', errors.contract_months)} inputMode="numeric" value={form.contract_months} onChange={set('contract_months')} placeholder="Ex.: 12" className={FIELD_INPUT} autoComplete="off" />
          </Field>
        </div>
        <Field id="negocio-observacao" label="Observação">
          <Textarea id="negocio-observacao" value={form.terms_note} onChange={set('terms_note')} className={cn('min-h-[64px]', FIELD_INPUT)} />
        </Field>
      </section>

      <section className="space-y-4 rounded-2xl border border-white/[0.06] bg-white/[0.02] p-4">
        <h3 className="text-xs font-medium text-muted-foreground">Links</h3>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <Field id="negocio-producao" label="Produção">
            <Input id="negocio-producao" type="url" inputMode="url" value={form.prod_url} onChange={set('prod_url')} placeholder="https://" className={FIELD_INPUT} autoComplete="off" />
          </Field>
          <Field id="negocio-repositorio" label="Repositório">
            <Input id="negocio-repositorio" value={form.repo_path} onChange={set('repo_path')} placeholder="Ex.: apps/site" className={FIELD_INPUT} autoComplete="off" />
          </Field>
          <Field id="negocio-documentacao" label="Documentação">
            <Input id="negocio-documentacao" type="url" inputMode="url" value={form.doc_url} onChange={set('doc_url')} placeholder="https://" className={FIELD_INPUT} autoComplete="off" />
          </Field>
        </div>
      </section>

      <FormMessage message={message} />
      <FormFooter
        onCancel={onCancel}
        submitting={submitting}
        submitLabel={submitLabel || (editing ? 'Salvar negócio' : 'Criar negócio')}
      />
    </form>
  );
}
