/**
 * Cliente da API v3 do Asaas (FROZEN LF2/3 seção 3 e 12.15). `fetch` injetável (testes usam o Asaas falso),
 * base pelo PRAXIS_ASAAS_ENV, cabeçalhos access_token e User-Agent, timeout curto.
 *
 * Erros viram AsaasError com `kind` (network | not_found | server | client | unauthorized | invalid_id) e um código
 * curto (`asaas_<status>` ou `asaas_network`). O corpo do Asaas NUNCA é lido para log nem repassado: o erro dele pode
 * repetir o CPF/CNPJ e o nome da pessoa (12.15).
 */
import { billingConfig } from './config.js';

export const ASAAS_TIMEOUT_MS = 8000;
const USER_AGENT = 'Praxis/1.0 (cobranca)';
const ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

export class AsaasError extends Error {
  constructor(kind, status = 0) {
    const code = kind === 'network' ? 'asaas_network' : kind === 'invalid_id' ? 'asaas_invalid_id' : `asaas_${status}`;
    super(code);
    this.name = 'AsaasError';
    this.kind = kind;
    this.status = status;
    this.code = code;
  }
}

function kindFor(status) {
  if (status === 404) return 'not_found';
  if (status === 401 || status === 403) return 'unauthorized';
  if (status >= 500) return 'server';
  return 'client';
}

function safeId(id) {
  if (typeof id !== 'string' || !ID_PATTERN.test(id)) throw new AsaasError('invalid_id');
  return id;
}

/** URL vinda do Asaas só passa se for https de asaas.com ou subdomínio, sem credenciais. */
export function safeAsaasUrl(url) {
  if (typeof url !== 'string' || !url.trim()) return null;
  let parsed;
  try { parsed = new URL(url.trim()); } catch { return null; }
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password) return null;
  const host = parsed.hostname.toLowerCase();
  return host === 'asaas.com' || host.endsWith('.asaas.com') ? parsed.href : null;
}

const FORBIDDEN_INSTALLMENT_FIELDS = ['installmentCount', 'installmentValue', 'totalValue'];

/** Trava de contrato: cobrança anual e avulsa da Praxis NUNCA é parcelada. */
function assertNoInstallments(fields) {
  if (!fields || typeof fields !== 'object') return;
  for (const key of FORBIDDEN_INSTALLMENT_FIELDS) {
    if (fields[key] !== undefined && fields[key] !== null) {
      throw new AsaasError('client', 400);
    }
  }
}

const cents = (value) => Math.round(Number(value) * 100);
export const reaisFromCents = (value) => Math.round(value) / 100;
export const centsFromReais = cents;

export function createAsaasClient({ fetch: fetchImpl = globalThis.fetch, config = () => billingConfig(), timeoutMs = ASAAS_TIMEOUT_MS } = {}) {
  async function request(method, path, body) {
    const { apiKey, baseUrl } = config();
    const headers = { access_token: apiKey, 'User-Agent': USER_AGENT, accept: 'application/json' };
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    let response;
    try {
      response = await fetchImpl(`${baseUrl}${path}`, {
        method,
        headers,
        body: body !== undefined ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch {
      throw new AsaasError('network');
    }
    if (!response.ok) {
      // Descarta o corpo sem ler o conteúdo para nada (12.15).
      try { await response.body?.cancel(); } catch { /* nada */ }
      throw new AsaasError(kindFor(response.status), response.status);
    }
    try {
      return await response.json();
    } catch {
      throw new AsaasError('server', response.status);
    }
  }

  return {
    request,
    createCustomer: ({ name, cpfCnpj, externalReference }) => request('POST', '/customers', { name, cpfCnpj, externalReference }),
    deleteCustomer: (id) => request('DELETE', `/customers/${safeId(id)}`),
    createSubscription: async (fields) => {
      assertNoInstallments(fields);
      return request('POST', '/subscriptions', fields);
    },
    getSubscription: (id) => request('GET', `/subscriptions/${safeId(id)}`),
    updateSubscription: async (id, fields) => {
      assertNoInstallments(fields);
      return request('POST', `/subscriptions/${safeId(id)}`, fields);
    },
    deleteSubscription: (id) => request('DELETE', `/subscriptions/${safeId(id)}`),
    listSubscriptionPayments: (id) => request('GET', `/subscriptions/${safeId(id)}/payments`),
    createPayment: async (fields) => {
      assertNoInstallments(fields);
      return request('POST', '/payments', fields);
    },
    getPayment: (id) => request('GET', `/payments/${safeId(id)}`),
    deletePayment: (id) => request('DELETE', `/payments/${safeId(id)}`),
    getPixQrCode: (id) => request('GET', `/payments/${safeId(id)}/pixQrCode`),
    getBoletoIdentificationField: (id) => request('GET', `/payments/${safeId(id)}/identificationField`),
    listCustomerPayments: (customerId, { limit = 50, offset = 0 } = {}) => {
      const safeLimit = Math.max(1, Math.min(100, Number.isInteger(limit) ? limit : 50));
      const safeOffset = Math.max(0, Number.isInteger(offset) ? offset : 0);
      return request('GET', `/payments?customer=${encodeURIComponent(safeId(customerId))}&limit=${safeLimit}&offset=${safeOffset}`);
    },
  };
}
