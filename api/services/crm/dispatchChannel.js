import { BusinessError } from '../business/rules.js';
import { phoneNumber } from './fields.js';

const locked = () => new BusinessError(409,'real_locked','Envio real travado nesta versão.');
const demoBlocked = () => new BusinessError(403,'demo_blocked','Envio real de WhatsApp está desativado no modo demonstração.');

async function sendText({url,token,item,signal}) {
  const phone = phoneNumber(item.phone);
  if (!phone) return {status:'falhou',code:'telefone_invalido'};
  try {
    const timeout = AbortSignal.timeout(10000);
    const res = await fetch(url.replace(/\/+$/,'')+'/send/text',{
      method:'POST',redirect:'manual',signal:signal ? AbortSignal.any([signal,timeout]) : timeout,
      headers:{'content-type':'application/json',token},
      body:JSON.stringify({number:phone.slice(1),text:item.rendered_text}),
    });
    const code = 'http_'+res.status;
    if (!res.ok) {
      await res.body?.cancel();
      return {status:res.status >= 500 ? 'incerto' : 'falhou',code};
    }
    const data = await res.json().catch(() => null);
    const id = data?.id ?? data?.messageid;
    return {status:'enviado',code,external_id:id == null ? null : String(id)};
  } catch {
    return {status:'incerto',code:'canal_sem_resposta'};
  }
}

export function createChannel({env = process.env,sendReal = sendText,ownsChannel = () => true,isDemo = () => false} = {}) {
  const available = () => env.PRAXIS_CRM_SEND_MODE === 'real' && ownsChannel() && !isDemo() && Boolean(env.PRAXIS_CRM_UAZAPI_TOKEN?.trim())
    && /^https?:\/\/[^/\s]+/i.test(env.PRAXIS_CRM_UAZAPI_URL ?? '');
  function check(mode) {
    if (mode === 'real' && isDemo()) throw demoBlocked();
    if (mode === 'real' && !available()) throw locked();
    if (!['simulado','real'].includes(mode)) throw new BusinessError(400,'invalid_mode','Escolha um modo de envio válido.');
  }
  return {
    get mode() { return available() ? 'real' : 'simulado'; },
    check,
    async send(mode,item,signal) {
      check(mode);
      if (mode === 'simulado') return {status:'simulado',code:'simulacao_local'};
      return sendReal({url:env.PRAXIS_CRM_UAZAPI_URL,token:env.PRAXIS_CRM_UAZAPI_TOKEN,item,signal});
    },
  };
}
