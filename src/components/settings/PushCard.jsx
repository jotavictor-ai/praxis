import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Bell, BellOff, ChevronDown } from 'lucide-react';
import { praxisApi } from '@/api/praxisClient';
import { Card, CardHeader, CardContent, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { StatusBadge } from '@/components/shared/StatusBadge';
import { browserPushEnvironment, deviceCapabilities, deviceState, currentSubscription, enablePush, disablePush } from '@/lib/push';

const api = praxisApi.push;
const queryKey = ['pushStatus'];
const states = {
  ready: ['Não ativadas', 'Ative os avisos para receber seus lembretes aqui.', 'neutral'],
  active: ['Ativas', 'Este aparelho recebe os lembretes que você escolher.', 'success'],
  blocked: ['Bloqueadas', 'Libere as notificações da Praxis nas configurações do navegador ou do aparelho. Depois, volte aqui.', 'warning'],
  unsupported: ['Sem suporte', 'Este navegador não recebe notificações. Você pode ativá-las em outro navegador ou aparelho.', 'neutral'],
  install: ['Instale na Tela de Início', 'No iPhone ou iPad com iOS 16.4 ou mais recente, abra a Praxis no Safari. Toque em Compartilhar, depois em Adicionar à Tela de Início. Abra a Praxis pelo novo ícone.', 'info'],
};

async function readStatus() {
  const env = browserPushEnvironment();
  const capabilities = deviceCapabilities(env);
  const sub = capabilities.needsInstall ? null : await currentSubscription(env);
  const status = await api.status(sub?.endpoint);
  return { ...status, state: deviceState(capabilities, Boolean(sub && status.subscribed)) };
}

function Toggle({ id, label, value, onChange }) {
  return (
    <div className="flex min-h-11 items-center justify-between gap-4">
      <Label htmlFor={id} className="flex min-h-11 flex-1 cursor-pointer items-center text-sm">{label}</Label>
      <Switch id={id} checked={value} onCheckedChange={onChange} className="relative before:absolute before:-inset-3" />
    </div>
  );
}

function TimeField({ id, label, value, onChange }) {
  return (
    <div className="min-w-0 space-y-1.5">
      <Label htmlFor={id} className="text-sm text-muted-foreground">{label}</Label>
      <Input id={id} type="time" required value={value} onChange={e => onChange(e.target.value)}
        className="h-11 w-full min-w-0 bg-secondary/50 tabular-nums" />
    </div>
  );
}

function Preferences({ saved, onSave }) {
  const [edits, setEdits] = useState({});
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState('');
  const prefs = { ...saved, ...edits };
  const change = field => value => {
    setFeedback('');
    setEdits(prev => ({ ...prev, [field]: value }));
  };
  const patch = Object.fromEntries(Object.entries(edits).filter(([field, value]) => saved[field] !== value));
  async function save(e) {
    e.preventDefault();
    setSaving(true);
    try {
      onSave(await api.preferences(patch));
      setEdits({});
      setFeedback('Preferências salvas.');
    } catch { setFeedback('Não foi possível salvar. Tente de novo.'); }
    finally { setSaving(false); }
  }
  return (
    <details className="group border-t border-border pt-1">
      <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 rounded-md text-sm font-medium focus-visible:outline focus-visible:outline-ring [&::-webkit-details-marker]:hidden">
        Preferências dos lembretes <ChevronDown className="size-4 text-muted-foreground group-open:rotate-180" aria-hidden />
      </summary>
      <form onSubmit={save}>
        <fieldset disabled={saving} className="min-w-0 space-y-3 pt-1">
          <Toggle id="push-tasks" label="Tarefas com horário" value={prefs.tasks_enabled} onChange={change('tasks_enabled')} />
          {prefs.tasks_enabled && <div className="space-y-1.5">
            <Label htmlFor="push-lead" className="text-sm text-muted-foreground">Quando avisar</Label>
            <Select value={String(prefs.lead_minutes)} onValueChange={v => change('lead_minutes')(Number(v))}>
              <SelectTrigger id="push-lead" className="h-11 bg-secondary/50"><SelectValue /></SelectTrigger>
              <SelectContent>{[0, 5, 10, 15].map(n => <SelectItem key={n} value={String(n)}>{n ? n + ' minutos antes' : 'Na hora da tarefa'}</SelectItem>)}</SelectContent>
            </Select>
          </div>}
          <Toggle id="push-habits" label="Hábitos com horário preferido" value={prefs.habits_enabled} onChange={change('habits_enabled')} />
          <Toggle id="push-closing" label="Fechamento do dia" value={prefs.closing_enabled} onChange={change('closing_enabled')} />
          {prefs.closing_enabled && <TimeField id="push-closing-time" label="Horário do fechamento" value={prefs.closing_time} onChange={change('closing_time')} />}
          <div className="space-y-2 border-t border-border pt-4">
            <p className="text-sm font-medium">Horário de silêncio</p>
            <div className="grid grid-cols-2 gap-3">
              <TimeField id="push-from" label="Das" value={prefs.quiet_start} onChange={change('quiet_start')} />
              <TimeField id="push-to" label="Até" value={prefs.quiet_end} onChange={change('quiet_end')} />
            </div>
            <p className="text-xs leading-relaxed text-muted-foreground">Horário de Fortaleza. Use horários iguais para receber avisos a qualquer hora.</p>
          </div>
          <Button type="submit" variant="outline" className="min-h-11 rounded-full" disabled={!Object.keys(patch).length || saving}>
            {saving ? 'Salvando…' : 'Salvar preferências'}
          </Button>
          {feedback && <p role="status" className="text-sm">{feedback}</p>}
        </fieldset>
      </form>
    </details>
  );
}

export default function PushCard() {
  const client = useQueryClient();
  const status = useQuery({ queryKey, queryFn: readStatus, retry: false, refetchOnWindowFocus: 'always', staleTime: 0 });
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState('');
  const data = status.data;
  const isServiceOff = status.isError && status.error?.status === 503;

  async function act(action) {
    setBusy(true);
    setFeedback('');
    try {
      if (action === 'test') {
        const { delivered, failed } = await api.test();
        const sent = delivered === 1 ? 'Teste enviado a 1 aparelho.' : 'Teste enviado a ' + delivered + ' aparelhos.';
        setFeedback(failed ? sent + ' Falhas no envio: ' + failed + '.' : sent);
      } else if (action === 'enable') await enablePush(api);
      else await disablePush(api);
    } catch (err) {
      setFeedback(err.status === 429 ? 'Espere 30 segundos entre dois testes.' : 'Não foi possível concluir. Confira a permissão e tente de novo.');
    } finally {
      await status.refetch();
      setBusy(false);
    }
  }

  return (
    <Card role="region" aria-label="Notificações" className="praxis-panel min-w-0">
      <CardHeader className="pb-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle className="flex items-center gap-2 text-base">
            <Bell className="h-4 w-4 text-primary" aria-hidden />
            Notificações
          </CardTitle>
          {isServiceOff ? (
            <StatusBadge tone="neutral" icon={BellOff}>Desativadas no servidor</StatusBadge>
          ) : data ? (
            <StatusBadge tone={states[data.state][2]} dot>{states[data.state][0]}</StatusBadge>
          ) : null}
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        {isServiceOff ? (
          <div className="space-y-2 rounded-xl border border-white/[0.07] bg-background/40 p-4">
            <p role="status" className="text-sm font-medium text-foreground">
              Avisos push não estão ligados neste servidor.
            </p>
            <p className="text-xs leading-relaxed text-muted-foreground">
              Isso é normal em modo demonstração ou quando as chaves VAPID estão desativadas. Todo o restante do aplicativo funciona normalmente.
            </p>
          </div>
        ) : status.isError ? (
          <div className="space-y-3">
            <p role="status" className="text-sm text-warning-foreground">Não foi possível consultar seus avisos agora.</p>
            <Button variant="outline" className="min-h-11 rounded-full" onClick={() => status.refetch()}>Tentar de novo</Button>
          </div>
        ) : !data ? (
          <div role="status" aria-label="Carregando notificações" className="space-y-3">
            <span className="sr-only">Consultando este aparelho…</span>
            <Skeleton className="h-4 w-32" /><Skeleton className="h-9 w-48 max-w-full" /><Skeleton className="h-4 w-full max-w-sm" />
          </div>
        ) : (
          <>
            <div className="space-y-1">
              <p className="praxis-stat-label">Neste aparelho</p>
              <h3 className="praxis-stat-value">{states[data.state][0]}</h3>
              <p className="max-w-prose text-sm leading-relaxed text-muted-foreground">{states[data.state][1]}</p>
            </div>
            {(data.state === 'ready' || data.subscribed || data.activeDevices > 0) && <div className="flex flex-wrap gap-2">
              {data.state === 'ready' && <Button disabled={busy} className="min-h-11 rounded-full" onClick={() => act('enable')}>Ativar neste aparelho</Button>}
              {data.subscribed && <Button disabled={busy} variant="outline" className="min-h-11 rounded-full" onClick={() => act('disable')}>Desativar neste aparelho</Button>}
              {data.activeDevices > 0 && <Button disabled={busy} variant="outline" className="min-h-11 rounded-full" onClick={() => act('test')}>Enviar teste</Button>}
            </div>}
            <p className="text-xs text-muted-foreground">{data.activeDevices === 0 ? 'Nenhum aparelho ativo na sua conta.' :
              data.activeDevices === 1 ? '1 aparelho ativo na sua conta.' : data.activeDevices + ' aparelhos ativos na sua conta.'}</p>
            {feedback && <p role="status" className="text-sm">{feedback}</p>}
            <Preferences saved={data.preferences} onSave={prefs => client.setQueryData(queryKey, prev => ({ ...prev, preferences: prefs }))} />
          </>
        )}
      </CardContent>
    </Card>
  );
}
