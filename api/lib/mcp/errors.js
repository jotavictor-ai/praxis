/**
 * Tradução dos 6 formatos de erro da Praxis para um único formato MCP (FROZEN §8):
 * { error: { code, message, retryable } } com isError: true.
 */
import { StorageError, TransactionContentionError } from '../../storage/contract.js';
import { TenantScopeError } from '../tenantDb.js';
import { publicOrigin } from '../oauth/config.js';
import { BusinessError } from '../../services/business/rules.js';

export const FORBIDDEN_ACTION_LINKS = Object.freeze({
  'content.review': { path: '/conteudo', label: 'Aprovação de conteúdo exige decisão humana no app.' },
  'crm.dispatch.real': { path: '/crm', label: 'Disparo real de campanha no CRM exige confirmação humana no app.' },
  'whatsapp.send': { path: '/crm', label: 'Disparo real no WhatsApp exige confirmação humana no app.' },
  'crm.whatsapp.send': { path: '/crm', label: 'Disparo real no WhatsApp exige confirmação humana no app.' },
  'business.deal.confirm': { path: '/negocios', label: 'Confirmação de valores de negócio exige ação humana no app.' },
  'business.money.confirm': { path: '/negocios', label: 'Confirmação de dinheiro exige ação humana no app.' },
  'account.delete': { path: '/configuracoes', label: 'Exclusão de conta exige confirmação humana no app.' },
  'ops.export': { path: '/configuracoes', label: 'Exportação de dados da conta deve ser feita diretamente no app.' },
  'account.export': { path: '/configuracoes', label: 'Exportação de dados da conta deve ser feita diretamente no app.' },
  'finance.budgets.remove': { path: '/financas', label: 'Remoção de orçamento financeiro exige confirmação humana no app.' },
});

const SAFE_CODE = /^[a-z0-9_.:-]{2,64}$/i;

function safeCode(value, fallback) {
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (SAFE_CODE.test(trimmed)) return trimmed;
  }
  return fallback;
}

function safeMessage(value, fallback = 'Não foi possível concluir a operação.') {
  if (typeof value !== 'string') return fallback;
  const cleaned = value.trim();
  if (!cleaned) return fallback;
  return cleaned.length > 400 ? `${cleaned.slice(0, 400)}…` : cleaned;
}

function defaultCodeForStatus(status) {
  if (status === 400) return 'invalid_input';
  if (status === 401) return 'unauthorized';
  if (status === 403) return 'forbidden';
  if (status === 404) return 'not_found';
  if (status === 409) return 'conflict';
  if (status === 429) return 'rate_limit_exceeded';
  return 'internal_error';
}

export function translateMcpError(err) {
  // 6a. Contenção de transação -> repetível
  if (err instanceof TransactionContentionError || err?.code === 'transaction_contention') {
    return {
      code: 'transaction_contention',
      message: 'Outra gravação está em andamento. Tente novamente.',
      retryable: true,
    };
  }

  // Escopo de conta ausente (falha fechada)
  if (err instanceof TenantScopeError || err?.code === 'tenant_scope_missing') {
    return {
      code: 'tenant_scope_missing',
      message: 'Escopo de conta ausente.',
      retryable: false,
    };
  }

  // 6b. StorageError genérico (não vaza caminho ou detalhe de banco)
  if (err instanceof StorageError || err?.name === 'StorageError') {
    return {
      code: safeCode(err.code, 'storage_error'),
      message: 'Não foi possível acessar os dados da conta.',
      retryable: false,
    };
  }

  // 2. BusinessError (negócios e CRM)
  if (err instanceof BusinessError || err?.name === 'BusinessError') {
    const status = Number(err.status) || 400;
    return {
      code: safeCode(err.code, defaultCodeForStatus(status)),
      message: safeMessage(err.message, 'Operação recusada.'),
      retryable: false,
    };
  }

  // 4. Erro de captura { ok: false, error, code }
  if (err?.captureError || (err && typeof err === 'object' && err.ok === false)) {
    const src = err.captureError || err;
    return {
      code: safeCode(src.code, 'capture_failed'),
      message: safeMessage(src.error, 'Não foi possível salvar a captura.'),
      retryable: false,
    };
  }

  // 1. Envelope { status, body } (tarefas, hábitos, habitLogs)
  if (err?.envelope || (err && typeof err === 'object' && typeof err.status === 'number' && 'body' in err)) {
    const env = err.envelope || err;
    const status = Number(env.status) || 500;
    const body = env.body && typeof env.body === 'object' ? env.body : {};
    const code = safeCode(body.code, defaultCodeForStatus(status));
    const retryable = code === 'transaction_contention' || status === 503;
    const message = status >= 500 && !body.code
      ? 'Erro interno ao processar a ferramenta.'
      : safeMessage(body.error || body.message, 'Não foi possível concluir a operação.');
    return { code, message, retryable };
  }

  // 3 & 5. Erro lançado com .status (finanças, foco, frentes, compras, validação)
  const numericStatus = Number(err?.status ?? err?.statusCode);
  if (Number.isFinite(numericStatus) && numericStatus >= 400 && numericStatus < 600) {
    const code = safeCode(err?.code, defaultCodeForStatus(numericStatus));
    const retryable = code === 'transaction_contention' || numericStatus === 503;
    const message = numericStatus >= 500
      ? 'Erro interno ao processar a ferramenta.'
      : safeMessage(err?.message, 'Requisição inválida.');
    return { code, message, retryable };
  }

  // Fallback seguro: nunca vaza pilha ou caminhos internos
  return {
    code: 'internal_error',
    message: 'Erro interno ao processar a ferramenta.',
    retryable: false,
  };
}

export function translateSdkErrorMessage(rawMessage) {
  if (typeof rawMessage === 'string') {
    const trimmed = rawMessage.trim();
    if (trimmed.startsWith('{')) {
      try {
        const parsed = JSON.parse(trimmed);
        if (parsed?.error && typeof parsed.error.code === 'string' && typeof parsed.error.message === 'string') {
          return {
            code: safeCode(parsed.error.code, 'internal_error'),
            message: safeMessage(parsed.error.message),
            retryable: Boolean(parsed.error.retryable),
          };
        }
      } catch {
        // segue para tradução textual
      }
    }

    if (/Input validation error|Invalid arguments/i.test(trimmed)) {
      const cleaned = trimmed
        .replace(/^MCP error -?\d+:\s*/i, '')
        .replace(/^Input validation error:\s*/i, '');
      return {
        code: 'invalid_input',
        message: safeMessage(cleaned, 'Parâmetros inválidos.'),
        retryable: false,
      };
    }

    const notFoundMatch = trimmed.match(/Tool\s+([^\s]+)\s+(?:not found|disabled)/i);
    if (notFoundMatch) {
      const rawName = notFoundMatch[1].replace(/^praxis\./i, '').toLowerCase();
      const forbidden = FORBIDDEN_ACTION_LINKS[rawName];
      if (forbidden) {
        return {
          code: 'needs_human',
          message: forbidden.label,
          link: forbidden.path,
          action_url: `${publicOrigin()}${forbidden.path}`,
          retryable: false,
        };
      }
      return {
        code: 'tool_not_found',
        message: 'Ferramenta indisponível.',
        retryable: false,
      };
    }
  }

  return {
    code: 'internal_error',
    message: 'Erro interno ao processar a ferramenta.',
    retryable: false,
  };
}

export function toToolErrorResult(normalizedError) {
  const errorPayload = {
    code: normalizedError.code,
    message: normalizedError.message,
    retryable: Boolean(normalizedError.retryable),
  };
  if (typeof normalizedError.link === 'string' && normalizedError.link) {
    errorPayload.link = normalizedError.link;
  }
  if (typeof normalizedError.action_url === 'string' && normalizedError.action_url) {
    errorPayload.action_url = normalizedError.action_url;
  }
  return {
    content: [{
      type: 'text',
      text: JSON.stringify({ error: errorPayload }),
    }],
    isError: true,
  };
}
