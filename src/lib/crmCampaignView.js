import { fortalezaDateKey } from './dates.js';
import { isDemoUser } from './demoUser.js';

export const campaignStates = {rascunho:'Rascunho',na_fila:'Na fila',rodando:'Rodando',pausada:'Pausada',incerta:'Resultado incerto',concluida:'Concluída',cancelada:'Cancelada'};
export const itemStates = {pendente:'Pendente',enviando:'Em andamento',enviado:'Enviado',simulado:'Simulado',incerto:'Resultado incerto',falhou:'Falhou',pulado:'Pulado'};
export const excludedReasons = {sem_contato:'Sem contato',bloqueado:'Contato bloqueado',telefone_invalido:'Telefone inválido',ja_na_fila:'Já na fila aberta'};
const zone = 'America/Fortaleza';
const time = new Intl.DateTimeFormat('pt-BR',{timeZone:zone,hour:'2-digit',minute:'2-digit'});
const weekday = new Intl.DateTimeFormat('pt-BR',{timeZone:zone,weekday:'long'});
export const stamp = iso => new Date(iso).toLocaleString('pt-BR',{timeZone:zone,dateStyle:'short',timeStyle:'short'});

export function when(iso,now) {
  const at = new Date(iso), start = new Date(now);
  const days = (Date.parse(fortalezaDateKey(at))-Date.parse(fortalezaDateKey(start)))/86400000;
  let day = days === 0 ? 'hoje' : days === 1 ? 'amanhã' : weekday.format(at).replace('-feira','');
  if (days < 0 || days > 6) day = 'em '+at.toLocaleDateString('pt-BR',{timeZone:zone});
  return day+' às '+time.format(at);
}
export function estimateLabel(preview) {
  const e = preview.estimate;
  if (!e.finish_at) return 'Sem contas para enfileirar.';
  if (e.continues_at) return 'Continua '+when(e.continues_at,preview.now)+(e.reason === 'teto_do_dia' ? ' (teto de 200).' : ' (abertura da janela).');
  return 'Termina '+when(e.finish_at,preview.now)+'.';
}
export function waitLabel(c) {
  if (c.status === 'incerta') return 'Confira no canal o resultado antes de confirmar ou reenfileirar.';
  if (c.status === 'pausada') return 'A fila espera você retomar.';
  if (c.wait_reason === 'outra_campanha') return 'Aguarda a campanha anterior.';
  if (c.wait_reason === 'janela_fechada') return 'Fora da janela: volta '+when(c.next_send_at,c.now)+'.';
  if (c.wait_reason === 'teto_do_dia') return 'Teto de 200 atingido. Continua '+when(c.next_send_at,c.now)+'.';
  if (c.wait_reason === 'ritmo') {
    const seconds = Math.ceil((Date.parse(c.next_send_at)-Date.parse(c.now))/1000);
    return seconds < 60 ? 'Próximo envio em '+seconds+' s.' : 'Próximo envio '+when(c.next_send_at,c.now)+'.';
  }
  if (['rodando','na_fila'].includes(c.status)) return 'Preparando o próximo item.';
  return null;
}
export const apiError = e => e?.body?.message || 'Não foi possível salvar. Tente novamente.';

/**
 * FROZEN seção 7: modo real e qualquer texto sobre ativação do envio real só aparecem
 * para o titular (legacy_owner true). Convidado e demo veem só o modo simulado, sem citar o João.
 */
export function crmChannelPolicy(user, serverMode) {
  const isDemo = isDemoUser(user);
  const isOwner = Boolean(user?.legacy_owner) && !isDemo;
  const allowReal = isOwner && serverMode === 'real';

  if (allowReal) {
    return {
      isOwner,
      isDemo,
      allowReal: true,
      effectiveServerMode: 'real',
      kind: 'real',
      title: 'Canal real ativo:',
      description: 'campanhas marcadas como reais saem pelo WhatsApp na janela configurada.',
      badgeLabel: 'Real',
      badgeTone: 'danger',
    };
  }
  if (isOwner) {
    return {
      isOwner: true,
      isDemo: false,
      allowReal: false,
      effectiveServerMode: 'simulado',
      kind: 'owner_locked',
      title: 'Envio real travado:',
      description: 'nada sai pelo WhatsApp. Tudo aqui é simulação até o João ativar.',
      badgeLabel: 'Simulação segura',
      badgeTone: 'info',
    };
  }
  if (isDemo) {
    return {
      isOwner: false,
      isDemo: true,
      allowReal: false,
      effectiveServerMode: 'simulado',
      kind: 'demo',
      title: 'Modo demonstração:',
      description: 'nenhuma mensagem externa é enviada pelo servidor.',
      badgeLabel: 'Modo demonstração',
      badgeTone: 'ai',
    };
  }
  return {
    isOwner: false,
    isDemo: false,
    allowReal: false,
    effectiveServerMode: 'simulado',
    kind: 'guest_simulated',
    title: 'Modo simulado:',
    description: 'as campanhas simulam a fila e a prévia das mensagens, sem envio externo.',
    badgeLabel: 'Simulação segura',
    badgeTone: 'info',
  };
}
