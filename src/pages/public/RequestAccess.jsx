import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, Check, Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { praxisApi } from '@/api/praxisClient';
import { usePublicDemo } from '@/components/landing/usePublicDemo';
import PublicPageShell, { PublicBrandHeader } from './PublicPageShell';
import {
  ACCESS_REQUEST_MESSAGES,
  INTEREST_OPTIONS,
  mapAccessRequestError,
  validateAccessRequest,
} from './publicForms';

export default function RequestAccess() {
  const [name, setName] = useState('');
  const [contact, setContact] = useState('');
  const [interests, setInterests] = useState([]);
  const [website, setWebsite] = useState('');
  const [fieldErrors, setFieldErrors] = useState({});
  const [formError, setFormError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState(false);

  const {
    demoEnabled,
    accessRequestsEnabled,
    demoLoading,
    demoError,
    triggerDemo,
  } = usePublicDemo();

  const toggleInterest = (id) => {
    setInterests((current) =>
      current.includes(id) ? current.filter((item) => item !== id) : [...current, id],
    );
  };

  const handleSubmit = async (event) => {
    event.preventDefault();
    if (submitting) return;
    setFormError('');

    const validation = validateAccessRequest({ name, contact });
    if (Object.keys(validation).length > 0) {
      setFieldErrors(validation);
      return;
    }

    setFieldErrors({});
    setSubmitting(true);
    try {
      await praxisApi.auth.accessRequest({
        name: name.trim(),
        contact: contact.trim(),
        interests,
        website,
      });
      setSubmitted(true);
    } catch (err) {
      const mapped = mapAccessRequestError(err);
      if (mapped.field === 'name' || mapped.field === 'contact') {
        setFieldErrors({ [mapped.field]: mapped.message });
      } else {
        setFormError(mapped.message);
      }
    } finally {
      setSubmitting(false);
    }
  };

  if (submitted) {
    return (
      <PublicPageShell>
        <div className="space-y-4 text-center">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl border border-success/35 bg-success/12">
            <Check className="h-6 w-6 text-success-foreground" aria-hidden />
          </div>
          <h1 className="praxis-title text-2xl font-bold">Pedido recebido.</h1>
          <p className="text-sm leading-relaxed text-muted-foreground">
            Quando abrir vaga, você recebe o link no contato que deixou. Enquanto isso, dá uma olhada na conta de exemplo.
          </p>
        </div>

        <div className="space-y-3">
          {demoEnabled ? (
            <Button
              type="button"
              shape="pill"
              disabled={demoLoading}
              aria-busy={demoLoading || undefined}
              onClick={() => triggerDemo('request-success')}
              className="praxis-touch-target w-full font-semibold"
            >
              {demoLoading ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
                  <span>Abrindo a demonstração…</span>
                </>
              ) : (
                <>
                  <span>Experimentar agora</span>
                  <ArrowRight className="h-4 w-4" aria-hidden />
                </>
              )}
            </Button>
          ) : null}

          {demoError ? (
            <p role="status" aria-live="polite" className="text-center text-sm text-destructive">
              {demoError}
            </p>
          ) : null}

          <div className="text-center">
            <Link
              to="/"
              className="inline-flex min-h-11 items-center px-3 text-sm text-primary underline-offset-4 hover:underline"
            >
              Voltar para o início
            </Link>
          </div>
        </div>
      </PublicPageShell>
    );
  }

  return (
    <PublicPageShell maxWidth="max-w-lg">
      <PublicBrandHeader
        title="Peça seu convite"
        description="O Praxis está em beta fechado. Deixe seu nome e um contato. Quando abrir vaga, você recebe o link para criar seu acesso."
      />

      {!accessRequestsEnabled ? (
        <Alert className="border-warning/35 bg-warning/[0.08] text-left">
          <AlertDescription role="status" className="text-warning-foreground">
            {ACCESS_REQUEST_MESSAGES.requests_disabled}
          </AlertDescription>
        </Alert>
      ) : null}

      <form onSubmit={handleSubmit} noValidate className="relative space-y-5 overflow-hidden">
        {/* Armadilha para robo: fora da tela, sem foco e fora da arvore de acessibilidade. */}
        <div
          aria-hidden="true"
          style={{
            position: 'absolute',
            left: '-9999px',
            width: '1px',
            height: '1px',
            overflow: 'hidden',
            opacity: 0,
            pointerEvents: 'none',
          }}
        >
          <label htmlFor="access-website">Website</label>
          <input
            id="access-website"
            name="website"
            type="text"
            value={website}
            onChange={(e) => setWebsite(e.target.value)}
            tabIndex={-1}
            autoComplete="off"
          />
        </div>

        <div className="space-y-2">
          <Label htmlFor="access-name" className="text-muted-foreground">
            Seu nome
          </Label>
          <Input
            id="access-name"
            name="name"
            type="text"
            autoComplete="name"
            maxLength={80}
            value={name}
            onChange={(e) => {
              setName(e.target.value);
              if (fieldErrors.name) setFieldErrors((prev) => ({ ...prev, name: undefined }));
            }}
            aria-invalid={Boolean(fieldErrors.name)}
            aria-describedby={fieldErrors.name ? 'access-name-error' : undefined}
            disabled={submitting || !accessRequestsEnabled}
            className="praxis-touch-target"
          />
          {fieldErrors.name ? (
            <p id="access-name-error" role="alert" className="text-xs text-destructive">
              {fieldErrors.name}
            </p>
          ) : null}
        </div>

        <div className="space-y-2">
          <Label htmlFor="access-contact" className="text-muted-foreground">
            E-mail ou WhatsApp
          </Label>
          <Input
            id="access-contact"
            name="contact"
            type="text"
            maxLength={120}
            value={contact}
            onChange={(e) => {
              setContact(e.target.value);
              if (fieldErrors.contact) setFieldErrors((prev) => ({ ...prev, contact: undefined }));
            }}
            aria-invalid={Boolean(fieldErrors.contact)}
            aria-describedby={fieldErrors.contact ? 'access-contact-error' : undefined}
            disabled={submitting || !accessRequestsEnabled}
            className="praxis-touch-target"
          />
          {fieldErrors.contact ? (
            <p id="access-contact-error" role="alert" className="text-xs text-destructive">
              {fieldErrors.contact}
            </p>
          ) : null}
        </div>

        <fieldset className="space-y-2.5" disabled={submitting || !accessRequestsEnabled}>
          <legend className="text-sm font-medium text-muted-foreground">
            O que você quer organizar? (opcional)
          </legend>
          <div className="flex flex-wrap gap-2">
            {INTEREST_OPTIONS.map((option) => {
              const selected = interests.includes(option.id);
              return (
                <button
                  key={option.id}
                  type="button"
                  aria-pressed={selected}
                  onClick={() => toggleInterest(option.id)}
                  className={`inline-flex min-h-11 items-center gap-1.5 rounded-full border px-4 py-2 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                    selected
                      ? 'border-primary/50 bg-primary/15 text-primary'
                      : 'border-white/10 bg-white/[0.03] text-muted-foreground hover:border-white/20 hover:text-foreground'
                  }`}
                >
                  {selected ? <Check className="h-3.5 w-3.5" aria-hidden /> : null}
                  {option.label}
                </button>
              );
            })}
          </div>
        </fieldset>

        {formError ? (
          <Alert variant="destructive" className="text-left">
            <AlertDescription role="status">{formError}</AlertDescription>
          </Alert>
        ) : null}

        <div className="space-y-3 pt-1">
          <Button
            type="submit"
            shape="pill"
            disabled={submitting || !accessRequestsEnabled}
            aria-busy={submitting || undefined}
            className="praxis-touch-target w-full font-semibold"
          >
            {submitting ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
                <span>Enviando…</span>
              </>
            ) : (
              'Pedir convite'
            )}
          </Button>

          <p className="text-center text-xs leading-relaxed text-muted-foreground">
            Usamos seu nome e contato só para responder este pedido. Pedido sem resposta é apagado em 90 dias.
          </p>
        </div>
      </form>

      <div className="border-t border-white/[0.08] pt-4 text-center">
        <Link
          to="/"
          className="inline-flex min-h-11 items-center px-3 text-sm text-primary underline-offset-4 hover:underline"
        >
          Voltar para o início
        </Link>
      </div>
    </PublicPageShell>
  );
}
