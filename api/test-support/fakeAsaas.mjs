/**
 * Asaas falso em memória (FROZEN LF2/3 princípio 4): um `fetch` que atende as rotas da API v3 que a Praxis usa.
 * Nada sai para a rede. Conta as chamadas, confere o cabeçalho access_token e deixa o teste injetar
 * falha de rede, 5xx, atraso e mudar o status de um pagamento "no painel".
 */
export const FAKE_KEY = 'chave-falsa-do-asaas';

export function createFakeAsaas({ apiKey = FAKE_KEY, baseUrl = 'https://api-sandbox.asaas.com/v3' } = {}) {
  const customers = new Map();
  const subscriptions = new Map();
  const payments = new Map();
  const calls = [];
  const failures = [];
  let seq = 0;
  let delayMs = 0;
  let inFlight = 0;
  let maxInFlight = 0;
  const nextId = (prefix) => `${prefix}_${String(++seq).padStart(6, '0')}`;

  function json(status, body) {
    return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  }

  function newPayment(sub, dueDate, value = sub.value) {
    const id = nextId('pay');
    const payment = {
      object: 'payment', id, customer: sub.customer, subscription: sub.id, value, netValue: value,
      billingType: sub.billingType, status: 'PENDING', dueDate,
      paymentDate: null, confirmedDate: null,
      description: sub.description ?? null,
      invoiceUrl: `https://sandbox.asaas.com/i/${id}`,
      bankSlipUrl: sub.billingType === 'BOLETO' ? `https://sandbox.asaas.com/b/pdf/${id}` : null,
      transactionReceiptUrl: null,
      externalReference: sub.externalReference, deleted: false,
    };
    payments.set(id, payment);
    return payment;
  }

  function newStandalonePayment(body) {
    const id = nextId('pay');
    const payment = {
      object: 'payment', id, customer: body.customer, subscription: null, value: body.value, netValue: body.value,
      billingType: body.billingType, status: 'PENDING', dueDate: body.dueDate,
      paymentDate: null, confirmedDate: null,
      description: body.description ?? null,
      invoiceUrl: `https://sandbox.asaas.com/i/${id}`,
      bankSlipUrl: body.billingType === 'BOLETO' ? `https://sandbox.asaas.com/b/pdf/${id}` : null,
      transactionReceiptUrl: null,
      externalReference: body.externalReference ?? null, deleted: false,
      ...(body.installmentCount !== undefined ? { installmentCount: body.installmentCount } : {}),
    };
    payments.set(id, payment);
    return payment;
  }

  const extraLeakedPayments = [];

  async function handle(method, path, body, query) {
    let m;
    if (method === 'POST' && path === '/customers') {
      const id = nextId('cus');
      const customer = { object: 'customer', id, name: body.name, cpfCnpj: body.cpfCnpj, externalReference: body.externalReference };
      customers.set(id, customer);
      return json(200, customer);
    }
    if (method === 'POST' && path === '/subscriptions') {
      if (!customers.has(body.customer)) return json(400, { errors: [{ code: 'invalid_customer', description: 'Cliente inexistente.' }] });
      const id = nextId('sub');
      const sub = {
        object: 'subscription', id, customer: body.customer, billingType: body.billingType, cycle: body.cycle,
        value: body.value, nextDueDate: body.nextDueDate, description: body.description,
        externalReference: body.externalReference, status: 'ACTIVE', deleted: false,
      };
      subscriptions.set(id, sub);
      newPayment(sub, body.nextDueDate);
      return json(200, sub);
    }
    if ((m = path.match(/^\/subscriptions\/([^/]+)\/payments$/)) && method === 'GET') {
      const sub = subscriptions.get(m[1]);
      if (!sub) return json(404, { errors: [{ code: 'not_found' }] });
      const data = [...payments.values()].filter((p) => p.subscription === sub.id && !p.deleted);
      return json(200, { object: 'list', hasMore: false, totalCount: data.length, data });
    }
    if ((m = path.match(/^\/subscriptions\/([^/]+)$/))) {
      const sub = subscriptions.get(m[1]);
      if (!sub) return json(404, { errors: [{ code: 'not_found' }] });
      if (method === 'GET') return json(200, sub);
      if (method === 'POST') {
        if (sub.deleted) return json(400, { errors: [{ code: 'invalid_action' }] });
        for (const key of ['value', 'cycle', 'billingType', 'nextDueDate', 'description']) if (body[key] !== undefined) sub[key] = body[key];
        if (body.updatePendingPayments === true) {
          for (const p of payments.values()) if (p.subscription === sub.id && ['PENDING', 'OVERDUE'].includes(p.status)) p.value = sub.value;
        }
        return json(200, sub);
      }
      if (method === 'DELETE') {
        sub.deleted = true;
        sub.status = 'INACTIVE';
        return json(200, { deleted: true, id: sub.id });
      }
    }
    if (method === 'POST' && path === '/payments') {
      if (!customers.has(body.customer)) return json(400, { errors: [{ code: 'invalid_customer', description: 'Cliente inexistente.' }] });
      return json(200, newStandalonePayment(body));
    }
    if (method === 'GET' && path === '/payments') {
      const cus = query.get('customer');
      const limit = Math.max(1, Math.min(100, Number(query.get('limit') || 50)));
      const offset = Math.max(0, Number(query.get('offset') || 0));
      let data = [...payments.values()].filter((p) => !p.deleted && (!cus || p.customer === cus));
      if (extraLeakedPayments.length > 0) data = [...data, ...extraLeakedPayments];
      const slice = data.slice(offset, offset + limit);
      return json(200, { object: 'list', hasMore: offset + limit < data.length, totalCount: data.length, data: slice });
    }
    if ((m = path.match(/^\/payments\/([^/]+)\/pixQrCode$/)) && method === 'GET') {
      const payment = payments.get(m[1]);
      if (!payment || payment.deleted) return json(404, { errors: [{ code: 'not_found' }] });
      return json(200, {
        success: true,
        encodedImage: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
        payload: `00020126360014br.gov.bcb.pix0114praxis${payment.id}5204000053039865802BR5913PRAXIS6009FORTALEZA6304ABCD`,
        expirationDate: `${payment.dueDate} 23:59:59`,
      });
    }
    if ((m = path.match(/^\/payments\/([^/]+)\/identificationField$/)) && method === 'GET') {
      const payment = payments.get(m[1]);
      if (!payment || payment.deleted) return json(404, { errors: [{ code: 'not_found' }] });
      return json(200, {
        identificationField: `23793.38128 60000.000003 00000.000400 1 999900000${String(Math.round(payment.value * 100)).padStart(5, '0')}`,
        nossoNumero: `0000${payment.id.replace(/\D/g, '')}`,
        barCode: `23791999900000${String(Math.round(payment.value * 100)).padStart(5, '0')}33812600000000030000000040`,
      });
    }
    if ((m = path.match(/^\/payments\/([^/]+)$/)) && method === 'DELETE') {
      const payment = payments.get(m[1]);
      if (!payment || payment.deleted) return json(404, { errors: [{ code: 'not_found' }] });
      payment.deleted = true;
      return json(200, { deleted: true, id: payment.id });
    }
    if ((m = path.match(/^\/payments\/([^/]+)$/)) && method === 'GET') {
      const payment = payments.get(m[1]);
      if (!payment) return json(404, { errors: [{ code: 'not_found' }] });
      return json(200, payment);
    }
    if ((m = path.match(/^\/customers\/([^/]+)$/)) && method === 'DELETE') {
      const customer = customers.get(m[1]);
      if (!customer || customer.deleted) return json(404, { errors: [{ code: 'not_found' }] });
      customer.deleted = true;
      return json(200, { deleted: true, id: customer.id });
    }
    if (method === 'GET' && path === '/customers') {
      return json(200, { object: 'list', data: [...customers.values()].slice(0, Number(query.get('limit') || 10)) });
    }
    return json(404, { errors: [{ code: 'not_found' }] });
  }

  async function fetchImpl(url, init = {}) {
    const parsed = new URL(url);
    const method = (init.method || 'GET').toUpperCase();
    const path = parsed.pathname.replace(new URL(baseUrl).pathname, '');
    const headers = Object.fromEntries(Object.entries(init.headers || {}).map(([k, v]) => [k.toLowerCase(), v]));
    const body = init.body ? JSON.parse(init.body) : undefined;
    calls.push({ method, path, body, headers, url: String(url) });
    inFlight += 1;
    maxInFlight = Math.max(maxInFlight, inFlight);
    try {
      return await answer(url, init, method, path, body, headers, parsed);
    } finally {
      inFlight -= 1;
    }
  }

  async function answer(url, init, method, path, body, headers, parsed) {
    if (delayMs) await new Promise((resolve) => setTimeout(resolve, delayMs));
    const failure = failures.findIndex((f) => f.match(method, path));
    if (failure !== -1) {
      const [f] = failures.splice(failure, 1);
      if (f.kind === 'network') throw new TypeError('fetch failed');
      return json(f.status, f.body ?? { errors: [{ code: 'erro_simulado' }] });
    }
    if (!url.startsWith(baseUrl)) return json(404, { errors: [{ code: 'host_errado' }] });
    if (method === 'GET' && init.body) return json(403, { errors: [{ code: 'get_com_corpo' }] });
    if (headers.access_token !== apiKey) return json(401, { errors: [{ code: 'invalid_access_token' }] });
    return handle(method, path, body, parsed.searchParams);
  }

  return {
    fetch: fetchImpl,
    calls,
    customers,
    subscriptions,
    payments,
    count: (method, pathPattern) => calls.filter((c) => c.method === method && (pathPattern instanceof RegExp ? pathPattern.test(c.path) : c.path === pathPattern)).length,
    /** Próxima chamada que casar falha: kind 'network' (fetch lança) ou 'status' (resposta com status e corpo). */
    failNext({ method = null, path = null, kind = 'network', status = 500, body = null } = {}) {
      failures.push({ kind, status, body, match: (mm, pp) => (!method || mm === method) && (!path || (path instanceof RegExp ? path.test(pp) : pp === path)) });
    },
    setDelay(ms) { delayMs = ms; },
    /** Maior número de pedidos ao mesmo tempo desde o último reset (serialização por conta, 12.9). */
    maxInFlight: () => maxInFlight,
    resetInFlight() { maxInFlight = inFlight; },
    /** "No painel": muda o status (e opcionalmente o valor) de um pagamento. */
    setPayment(id, fields) {
      const p = payments.get(id);
      Object.assign(p, fields);
      if (['CONFIRMED', 'RECEIVED', 'RECEIVED_IN_CASH'].includes(p.status)) {
        p.confirmedDate ??= p.dueDate;
        p.paymentDate ??= p.dueDate;
        p.transactionReceiptUrl ??= `https://sandbox.asaas.com/comprovantes/h/${p.id}`;
      }
      return p;
    },
    /** Simula vazamento no retorno de GET /payments para testar filtro de isolamento do servidor. */
    injectLeakedPayment(payment) { extraLeakedPayments.push(payment); },
    clearLeakedPayments() { extraLeakedPayments.length = 0; },
    /** Cria um pagamento novo para a assinatura (próximo ciclo). */
    addPayment(subscriptionId, dueDate, fields = {}) {
      const payment = newPayment(subscriptions.get(subscriptionId), dueDate);
      return Object.assign(payment, fields);
    },
    paymentsOf(subscriptionId) { return [...payments.values()].filter((p) => p.subscription === subscriptionId); },
  };
}
