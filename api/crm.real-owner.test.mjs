/**
 * 1.7 (FROZEN 7): envio real do WhatsApp só do titular, provado pela composição real do server.js
 * (não por injeção). Canal "real" configurado com token e URL falsos (nada é enviado: a campanha fica
 * em rascunho). Convidado com campanha real = 409 real_locked; titular = aceito. Fica vermelho se o
 * ownsChannel do server.js virar () => true.
 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import { startSandboxApi } from './test-support/sandboxApi.mjs';
import { acceptTermsOver } from './test-support/terms.mjs';

const OWNER_PASSWORD = 'senha-do-titular-crm-real';
const GUEST_PASSWORD = 'senha-da-convidada-crm-real';
const draft = { name: 'Campanha real de teste', audience: ['carteira'], template: 'Olá, {nome}. Tudo bem na {loja}?', mode: 'real' };

test('campanha em modo real: convidado 409 real_locked, titular 201, pela composição do server.js', async (t) => {
  const api = await startSandboxApi({
    apiKey: 'chave-crm-real-teste', password: OWNER_PASSWORD, prefix: 'praxis-crm-real-',
    env: { PRAXIS_CRM_SEND_MODE: 'real', PRAXIS_CRM_UAZAPI_TOKEN: 'token-falso-do-teste', PRAXIS_CRM_UAZAPI_URL: 'http://127.0.0.1:9/canal-falso' },
  });
  t.after(api.stop);
  const made = spawnSync(process.execPath, ['scripts/create-user.mjs', 'convidada.crm', 'Convidada'], {
    cwd: api.apiDir, env: { ...process.env, PRAXIS_NEW_USER_PASSWORD: GUEST_PASSWORD }, encoding: 'utf8',
  });
  assert.equal(made.status, 0, made.stderr);
  const login = async (body) => {
    const res = await fetch(api.base + '/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    assert.equal(res.status, 200);
    return res.headers.get('set-cookie').split(';')[0];
  };
  const owner = await login({ password: OWNER_PASSWORD });
  const guest = await login({ username: 'convidada.crm', password: GUEST_PASSWORD });
  await acceptTermsOver(api.base, guest);
  const create = (cookie) => fetch(api.base + '/api/crm/campaigns', {
    method: 'POST', headers: { 'content-type': 'application/json', cookie }, body: JSON.stringify(draft),
  }).then(async (res) => ({ status: res.status, json: await res.json() }));

  const denied = await create(guest);
  assert.equal(denied.status, 409, JSON.stringify(denied.json));
  assert.equal(denied.json.error, 'real_locked');
  const accepted = await create(owner);
  assert.equal(accepted.status, 201, JSON.stringify(accepted.json));
  assert.equal(accepted.json.mode, 'real');
  assert.equal(accepted.json.status, 'rascunho', 'nada foi enviado');
});
