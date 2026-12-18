// Junção do MCP por pessoa: o campo user.mcp_enabled de /api/auth/me diz à tela se a conta pode conectar IA.
// Segue PRAXIS_MCP e PRAXIS_MCP_ACCOUNTS, nunca liga para conta demo e a lista usa o id da conta, não o da sessão.
import test from 'node:test';
import assert from 'node:assert/strict';
import { serializeAuthUser } from './praxisAuth.js';
import { TERMS_VERSION } from './lib/legal.js';

function withEnv(vars, fn) {
  const saved = {};
  for (const [key, value] of Object.entries(vars)) {
    saved[key] = process.env[key];
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  try {
    return fn();
  } finally {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

const owner = { user_id: 'u-titular', id: 'sessao-1', username: 'jota', display_name: 'João', legacy_owner: 1, is_demo: 0 };
const guest = { user_id: 'u-visita', id: 'sessao-2', username: 'visita', display_name: 'Visita', legacy_owner: 0, is_demo: 0, terms_version: TERMS_VERSION };
const guestNoTerms = { user_id: 'u-sem-termos', id: 'sessao-4', username: 'novato', display_name: 'Novato', legacy_owner: 0, is_demo: 0, terms_version: null };
const demo = {
  user_id: 'u-demo', id: 'sessao-3', username: 'demo-x', display_name: 'Demonstração',
  legacy_owner: 0, is_demo: 1, demo_expires_at: '2999-01-01T00:00:00.000Z',
};

test('junção: user.mcp_enabled segue PRAXIS_MCP e PRAXIS_MCP_ACCOUNTS e nunca liga para a conta demo', () => {
  withEnv({ PRAXIS_MCP: undefined, PRAXIS_MCP_ACCOUNTS: 'all' }, () => {
    assert.equal(serializeAuthUser(owner).mcp_enabled, false, 'chave desligada');
    assert.equal(serializeAuthUser(guest).mcp_enabled, false, 'chave desligada');
  });
  withEnv({ PRAXIS_MCP: '1', PRAXIS_MCP_ACCOUNTS: undefined }, () => {
    assert.equal(serializeAuthUser(owner).mcp_enabled, true, 'padrão owner libera o titular');
    assert.equal(serializeAuthUser(guest).mcp_enabled, false, 'padrão owner não libera convidado');
    assert.equal(serializeAuthUser(demo).mcp_enabled, false, 'demo nunca');
  });
  withEnv({ PRAXIS_MCP: '1', PRAXIS_MCP_ACCOUNTS: 'all' }, () => {
    assert.equal(serializeAuthUser(guest).mcp_enabled, true, 'all libera convidado com termos aceitos');
    assert.equal(serializeAuthUser(guestNoTerms).mcp_enabled, false, 'all bloqueia convidado sem termos aceitos');
    assert.equal(serializeAuthUser(demo).mcp_enabled, false, 'demo nunca, nem com all');
  });
  withEnv({ PRAXIS_MCP: '1', PRAXIS_MCP_ACCOUNTS: 'u-visita' }, () => {
    assert.equal(serializeAuthUser(guest).mcp_enabled, true, 'lista com o id da conta');
    assert.equal(serializeAuthUser(owner).mcp_enabled, false, 'titular fora da lista');
  });
  withEnv({ PRAXIS_MCP: '1', PRAXIS_MCP_ACCOUNTS: 'sessao-2' }, () => {
    assert.equal(serializeAuthUser(guest).mcp_enabled, false, 'o id da sessão nunca libera a conta');
  });
});
