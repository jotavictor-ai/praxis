import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { request as httpRequest } from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));

test('origem externa não lê resposta autenticada nem grava captura com cookie', async t => {
  const sandbox = fs.mkdtempSync(path.join(os.tmpdir(), 'praxis-origem-'));
  const apiDir = path.join(sandbox, 'api');
  fs.cpSync(here, apiDir, {
    recursive: true,
    filter: src => !['node_modules', '.env', 'uploads', 'data'].includes(path.basename(src))
      && !/\.db(?:-shm|-wal)?$/.test(path.basename(src)),
  });
  fs.symlinkSync(fs.realpathSync(path.join(here, 'node_modules')), path.join(apiDir, 'node_modules'));
  const port = 20000 + Math.floor(Math.random() * 10000);
  const base = `http://127.0.0.1:${port}`;
  const server = spawn(process.execPath, ['server.js'], {
    cwd: apiDir,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: {
      ...process.env, PORT: String(port), HOST: '127.0.0.1', PRAXIS_ENV_ONLY: '1',
      PRAXIS_WEB_AUTH: '1', PRAXIS_APP_PASSWORD: 'senha-local-de-teste',
      FORJA_APP_PASSWORD: 'senha-local-de-teste', PRAXIS_COOKIE_SECURE: '0',
      FORJA_CALENDAR_SYNC_ENABLED: '0', FORJA_API_KEY: 'chave-local-de-teste',
      OPENAI_API_KEY: '', GEMINI_API_KEY: '', PRAXIS_DATA_DIR: path.join(apiDir, 'data'),
    },
  });
  let output = '';
  server.stdout.on('data', chunk => { output += chunk; });
  server.stderr.on('data', chunk => { output += chunk; });
  t.after(() => {
    server.kill('SIGTERM');
    fs.rmSync(sandbox, { recursive: true, force: true });
  });
  let ready = false;
  for (let i = 0; i < 80; i += 1) {
    try { if ((await fetch(base + '/api/health')).ok) { ready = true; break; } } catch {}
    await new Promise(resolve => setTimeout(resolve, 150));
  }
  assert.ok(ready, output.slice(-1000));
  const login = await fetch(base + '/api/auth/login', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ password: 'senha-local-de-teste' }),
  });
  assert.equal(login.status, 200);
  const cookie = login.headers.get('set-cookie').split(';')[0];
  const sameOrigin = await fetch(base + '/api/auth/login', {
    method: 'POST', headers: { 'Content-Type': 'application/json', Origin: base },
    body: JSON.stringify({ password: 'senha-local-de-teste' }),
  });
  assert.equal(sameOrigin.status, 200);
  const proxiedLocalStatus = await new Promise((resolve, reject) => {
    const request = httpRequest(base + '/api/auth/login', {
      method: 'POST', headers: {
        'Content-Type': 'application/json', Origin: 'http://127.0.0.1:4331', Host: '127.0.0.1:4331',
      },
    }, response => {
      response.resume();
      response.on('end', () => resolve(response.statusCode));
    });
    request.on('error', reject);
    request.end(JSON.stringify({ password: 'senha-local-de-teste' }));
  });
  assert.equal(proxiedLocalStatus, 200);
  const evil = 'https://evil.onepraxis.app';
  const read = await fetch(base + '/api/auth/me', { headers: { Cookie: cookie, Origin: evil } });
  assert.notEqual(read.headers.get('access-control-allow-origin'), evil);
  const write = await fetch(base + '/api/captures/text', {
    method: 'POST', headers: { Cookie: cookie, Origin: evil, 'Content-Type': 'application/json' },
    body: JSON.stringify({ text: 'captura indevida' }),
  });
  assert.equal(write.status, 403);
  const allowed = await fetch(base + '/api/auth/me', {
    headers: { Cookie: cookie, Origin: 'https://onepraxis.app' },
  });
  assert.equal(allowed.headers.get('access-control-allow-origin'), 'https://onepraxis.app');
  // Só onepraxis.app (15/12/2026): endereços antigos e o www (que só redireciona) não leem nem gravam.
  for (const retired of [
    'https://dopraxis.vercel.app',
    'https://praxis-jota.vercel.app',
    'https://forja-do-jota.vercel.app',
    'https://dopraxis.app',
    'https://www.onepraxis.app',
    'https://praxis-jotaai.vercel.app',
  ]) {
    const r = await fetch(base + '/api/auth/me', { headers: { Cookie: cookie, Origin: retired } });
    assert.notEqual(r.headers.get('access-control-allow-origin'), retired, retired);
    const w = await fetch(base + '/api/captures/text', {
      method: 'POST', headers: { Cookie: cookie, Origin: retired, 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: 'captura indevida' }),
    });
    assert.equal(w.status, 403, retired);
  }
});
