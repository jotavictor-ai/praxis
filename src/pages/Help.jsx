import React, { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowUpRight,
  CheckCircle2,
  HelpCircle,
  LifeBuoy,
  Mail,
  MessageSquareText,
  SendHorizontal,
} from 'lucide-react';
import { praxisApi } from '@/api/praxisClient';
import { useAuth } from '@/lib/AuthContext';
import { isDemoUser } from '@/lib/demoUser';
import { buildSectionRead } from '@/lib/readState';
import { PageHero, SectionHeading } from '@/components/layout/PraxisPage';
import { SectionLoadError, SectionLoading } from '@/components/shared/SectionRead';
import { StatusBadge } from '@/components/shared/StatusBadge';
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from '@/components/ui/accordion';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';

const SUBJECT_MAX = 120;
const MESSAGE_MAX = 2000;

function buildFaqItems(isDemo) {
  return [
    {
      id: 'comecar-o-dia',
      question: 'Como começar o dia na Praxis?',
      answer: 'Abra a tela Hoje para ver seus hábitos do dia, tarefas previstas e o bloco de agora. Você pode registrar o ritmo do dia e lançar uma captura rápida sem sair do início.',
      links: [{ to: '/', label: 'Abrir Hoje' }],
    },
    {
      id: 'habitos-sequencia',
      question: 'Como funcionam os hábitos e a sequência?',
      answer: 'Marque cada hábito como feito ou pulado com o motivo. Sua sequência conta os dias seguidos de atividade na rotina e fica visível no topo da tela e no seu histórico.',
      links: [{ to: '/habitos', label: 'Ir para Hábitos' }],
    },
    {
      id: 'conectar-ias',
      question: 'Como conectar ChatGPT, Claude ou Muse?',
      answer: 'Na tela Conexões você copia o endereço da sua conta, autoriza qual assistente pode ler ou anotar por você e revoga o acesso quando quiser.',
      links: [{ to: '/conexoes', label: 'Abrir Conexões' }],
    },
    {
      id: 'planos-cancelamento',
      question: 'Como funcionam os planos e o cancelamento?',
      answer: 'A tela Assinatura mostra seu plano atual, o que está liberado e os termos de cobrança. Quando houver assinatura ativa, você acompanha pagamentos e cancelamento por lá.',
      links: [{ to: '/assinatura', label: 'Ver Assinatura' }],
    },
    {
      id: 'exportar-dados',
      question: 'Como exportar seus dados?',
      answer: 'Você pode baixar uma cópia completa dos seus registros e dos seus pedidos de suporte a qualquer momento, direto nas Configurações.',
      links: [{ to: isDemo ? '/configuracoes#settings-privacidade' : '/configuracoes#settings-conta', label: 'Exportar dados' }],
    },
    {
      id: 'excluir-conta',
      question: 'Como excluir sua conta?',
      answer: 'Na seção Conta das Configurações você confirma a exclusão definitiva. Seus registros, preferências e pedidos de suporte são apagados junto com a conta.',
      links: [{ to: '/configuracoes#settings-conta', label: 'Ir para Conta' }],
    },
    {
      id: 'privacidade',
      question: 'Onde consulto privacidade e termos de uso?',
      answer: 'A Política de Privacidade e os Termos de Uso explicam como seus dados são guardados e quais são seus direitos. Ambos ficam abertos para consulta sempre que precisar.',
      links: [
        { to: '/privacidade', label: 'Política de Privacidade' },
        { to: '/termos', label: 'Termos de Uso' },
      ],
    },
    {
      id: 'praxia',
      question: 'O que a PraxIA faz por você?',
      answer: 'A PraxIA conversa sobre o seu dia, ajuda a organizar tarefas e revisar a semana. Antes de qualquer ação sensível, ela mostra o resumo e espera o seu toque em Confirmar.',
      links: [{ to: '/praxis-ia', label: 'Conversar com a PraxIA' }],
    },
  ];
}

export default function Help() {
  const queryClient = useQueryClient();
  const { user } = useAuth();
  const isDemo = isDemoUser(user);
  const faqItems = useMemo(() => buildFaqItems(isDemo), [isDemo]);

  const [subject, setSubject] = useState('');
  const [message, setMessage] = useState('');
  const [submittedNotice, setSubmittedNotice] = useState('');
  const [formError, setFormError] = useState('');

  const configQuery = useQuery({
    queryKey: ['support', 'config'],
    queryFn: () => praxisApi.support.config(),
  });
  const configRead = buildSectionRead([configQuery]);
  const config = configQuery.data;

  const dailyLimit = Number(config?.daily_limit ?? 5);
  const remainingToday = Number(config?.remaining_today ?? dailyLimit);
  const canSubmit = !isDemo && config?.can_submit !== false;
  const limitReached = canSubmit && configQuery.isSuccess && remainingToday <= 0;
  const supportEmail = typeof config?.support_email === 'string' && config.support_email.trim()
    ? config.support_email.trim()
    : null;

  const sendMutation = useMutation({
    mutationFn: (payload) => praxisApi.support.createRequest(payload),
    onSuccess: (data) => {
      setSubject('');
      setMessage('');
      setFormError('');
      setSubmittedNotice('Recebido. Respondemos pelo e-mail da sua conta.');
      if (data && typeof data.remaining_today === 'number') {
        queryClient.setQueryData(['support', 'config'], (prev) => (prev ? {
          ...prev,
          sent_today: data.sent_today,
          remaining_today: data.remaining_today,
        } : prev));
      } else {
        queryClient.invalidateQueries({ queryKey: ['support', 'config'] });
      }
      queryClient.invalidateQueries({ queryKey: ['support', 'requests'] });
    },
    onError: (err) => {
      setSubmittedNotice('');
      setFormError(err?.body?.error || err?.message || 'Não foi possível enviar seu pedido agora. Tente de novo.');
    },
  });

  const handleSubmit = (event) => {
    event.preventDefault();
    if (!canSubmit || limitReached || sendMutation.isPending) return;
    const cleanSubject = subject.trim();
    const cleanMessage = message.trim();
    if (cleanSubject.length < 2) {
      setFormError('Escreva um assunto para o pedido.');
      return;
    }
    if (!cleanMessage.length) {
      setFormError('Escreva sua mensagem antes de enviar.');
      return;
    }
    if (cleanMessage.length > MESSAGE_MAX) {
      setFormError(`A mensagem pode ter no máximo ${MESSAGE_MAX} caracteres.`);
      return;
    }
    setFormError('');
    setSubmittedNotice('');
    sendMutation.mutate({ subject: cleanSubject, message: cleanMessage });
  };

  return (
    <div className="praxis-page max-w-3xl space-y-8">
      <PageHero
        kicker="Ajuda e suporte"
        kickerIcon={LifeBuoy}
        title="Ajuda"
        description="Respostas diretas sobre o que funciona na Praxis hoje e um canal para falar com a equipe."
        action={(
          <Button asChild variant="outline" shape="pill" className="min-h-11 px-4">
            <a href="#fale-com-a-gente">
              <MessageSquareText className="h-4 w-4 text-primary" aria-hidden="true" />
              <span>Fale com a gente</span>
            </a>
          </Button>
        )}
      />

      <section aria-labelledby="titulo-perguntas-frequentes" className="space-y-4">
        <SectionHeading id="titulo-perguntas-frequentes" title="Perguntas frequentes" icon={HelpCircle} />
        <Card className="praxis-panel min-w-0">
          <CardContent className="p-2 sm:p-4">
            <Accordion type="single" collapsible defaultValue="comecar-o-dia" className="divide-y divide-white/[0.06]">
              {faqItems.map((item) => (
                <AccordionItem key={item.id} value={item.id} className="border-none px-2 sm:px-3">
                  <AccordionTrigger className="min-h-12 gap-3 py-3.5 text-left text-sm font-medium text-foreground hover:text-primary hover:no-underline sm:text-base motion-reduce:transition-none">
                    <span className="min-w-0 flex-1">{item.question}</span>
                  </AccordionTrigger>
                  <AccordionContent className="pb-4 pt-0.5 text-sm leading-relaxed text-secondary-foreground">
                    <p className="[text-wrap:pretty]">{item.answer}</p>
                    <div className="mt-3 flex flex-wrap gap-2">
                      {item.links.map((link) => (
                        <Button
                          key={link.to}
                          asChild
                          variant="outline"
                          size="sm"
                          shape="pill"
                          className="min-h-11 border-white/15 px-3.5 text-xs font-medium text-foreground hover:border-primary/40 hover:text-primary"
                        >
                          <Link to={link.to}>
                            <span>{link.label}</span>
                            <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
                          </Link>
                        </Button>
                      ))}
                    </div>
                  </AccordionContent>
                </AccordionItem>
              ))}
            </Accordion>
          </CardContent>
        </Card>
      </section>

      <section id="fale-com-a-gente" aria-labelledby="titulo-fale-com-a-gente" className="scroll-mt-20 space-y-4">
        <SectionHeading id="titulo-fale-com-a-gente" title="Fale com a gente" icon={MessageSquareText} />

        {configRead.status === 'loading' ? (
          <SectionLoading className="h-56" label="Carregando o canal de suporte" />
        ) : configRead.status === 'error' ? (
          <SectionLoadError what="o canal de suporte" read={configRead} testId="support-config-error" />
        ) : (
          <Card className="praxis-panel min-w-0">
            <CardHeader className="pb-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <CardTitle className="text-base text-foreground">Enviar pedido de suporte</CardTitle>
                {canSubmit ? (
                  <StatusBadge
                    tone={limitReached ? 'warning' : 'neutral'}
                    data-testid="support-remaining-badge"
                    className="tabular-nums"
                  >
                    {limitReached
                      ? 'Limite diário atingido'
                      : `${remainingToday} de ${dailyLimit} hoje`}
                  </StatusBadge>
                ) : null}
              </div>
              <p className="text-xs leading-relaxed text-muted-foreground [text-wrap:pretty]">
                Conte o que aconteceu ou o que você precisa. Seu pedido fica salvo com segurança na sua conta.
              </p>
            </CardHeader>

            <CardContent className="space-y-4">
              {submittedNotice ? (
                <div
                  role="status"
                  aria-live="polite"
                  data-testid="support-submit-success"
                  className="flex items-start gap-2.5 rounded-xl border border-success/35 bg-success/[0.08] px-4 py-3 text-sm text-success-foreground"
                >
                  <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>{submittedNotice}</span>
                </div>
              ) : null}

              {formError ? (
                <div
                  role="alert"
                  data-testid="support-submit-error"
                  className="rounded-xl border border-warning/35 bg-warning/[0.08] px-4 py-3 text-sm text-warning-foreground"
                >
                  {formError}
                </div>
              ) : null}

              {!canSubmit ? (
                <p
                  data-testid="support-demo-notice"
                  className="rounded-xl border border-border/80 bg-background/45 px-4 py-3 text-sm leading-relaxed text-muted-foreground"
                >
                  Na demonstração o envio fica pausado. Entre na sua conta para mandar um pedido de suporte.
                </p>
              ) : null}

              {limitReached ? (
                <p
                  data-testid="support-limit-notice"
                  className="rounded-xl border border-warning/30 bg-warning/[0.06] px-4 py-3 text-sm leading-relaxed text-warning-foreground"
                >
                  Você já enviou {dailyLimit} pedidos hoje. Amanhã o envio volta a ficar liberado.
                </p>
              ) : null}

              <form onSubmit={handleSubmit} className="space-y-4">
                <div className="space-y-1.5">
                  <Label htmlFor="support-subject" className="text-xs text-muted-foreground">
                    Assunto
                  </Label>
                  <Input
                    id="support-subject"
                    type="text"
                    value={subject}
                    onChange={(e) => setSubject(e.target.value)}
                    maxLength={SUBJECT_MAX}
                    disabled={!canSubmit || limitReached || sendMutation.isPending}
                    placeholder="Ex.: Dúvida sobre hábitos ou assinatura"
                    className="h-11 bg-secondary/50 text-base sm:text-sm"
                  />
                </div>

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <Label htmlFor="support-message" className="text-xs text-muted-foreground">
                      Mensagem
                    </Label>
                    <span className="text-xs tabular-nums text-muted-foreground">
                      {message.length} / {MESSAGE_MAX}
                    </span>
                  </div>
                  <Textarea
                    id="support-message"
                    rows={5}
                    value={message}
                    onChange={(e) => setMessage(e.target.value)}
                    maxLength={MESSAGE_MAX}
                    disabled={!canSubmit || limitReached || sendMutation.isPending}
                    placeholder="Explique com calma o que você precisa..."
                    className="min-h-28 resize-y bg-secondary/50 text-base leading-relaxed sm:text-sm"
                  />
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                  <Button
                    type="submit"
                    shape="pill"
                    disabled={!canSubmit || limitReached || sendMutation.isPending}
                    className="min-h-11 w-full px-6 font-semibold sm:w-auto"
                  >
                    <SendHorizontal className="h-4 w-4" aria-hidden="true" />
                    <span>{sendMutation.isPending ? 'Enviando…' : 'Enviar pedido'}</span>
                  </Button>

                  {supportEmail ? (
                    <a
                      href={`mailto:${supportEmail}`}
                      data-testid="support-mailto-link"
                      className="inline-flex min-h-11 items-center gap-2 rounded-full border border-white/10 bg-background/45 px-4 text-xs font-medium text-secondary-foreground transition-colors duration-150 hover:border-primary/40 hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none"
                    >
                      <Mail className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
                      <span>{supportEmail}</span>
                    </a>
                  ) : null}
                </div>
              </form>
            </CardContent>
          </Card>
        )}
      </section>
    </div>
  );
}
