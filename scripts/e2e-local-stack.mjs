#!/usr/bin/env node
/**
 * Pilha local descartável para os testes de navegador que gravam dados.
 *
 *   node scripts/e2e-local-stack.mjs -- npx playwright test e2e/check-do-dia.spec.js
 *
 * - Copia api/ para uma pasta temporária: o banco nasce vazio lá e some no fim.
 *   Nunca abre o api/praxis.db da árvore (que em produção é o banco de verdade).
 * - Agenda externa desligada, senha de teste própria, cookie sem Secure.
 * - Serve o dist/ e repassa /api na mesma origem, como a Vercel faz em produção.
 * Requer `npm run build` antes. Sem comando depois de `--`, fica no ar até Ctrl+C.
 * Com PRAXIS_E2E_FIREBASE=1 sobe também o Firebase Auth Emulator (projeto demo-praxis-auth, sem projeto
 * real nem rede externa), liga o login Firebase da API nele e abre a CSP da pilha só para o emulador.
 */
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { disposableVapidEnv } from '../api/test-support/webPush.mjs';
import { copySandboxApi } from '../api/test-support/sandboxApi.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dist = path.join(root, 'dist');
const vercel = JSON.parse(fs.readFileSync(path.join(root, 'vercel.json'), 'utf8'));
const pageHeaders = Object.fromEntries(vercel.headers.find(({ source }) => source === '/(.*)').headers.map(({ key, value }) => [key, value]));
const apiPort = Number(process.env.PRAXIS_E2E_API_PORT || 18599);
const webPort = Number(process.env.PRAXIS_E2E_WEB_PORT || 4179);
const password = process.env.PRAXIS_E2E_PASSWORD || `e2e-${Math.random().toString(36).slice(2, 12)}`;
// Chave de agente própria da pilha: a API de teste nunca cai na chave real da VPS.
const agentKey = `e2e-k-${Math.random().toString(36).slice(2, 14)}`;
// Segunda conta, sintética, para as provas de separação entre pessoas (fase 4).
const secondUser = 'visita.e2e';
const secondPassword = `e2e-b-${Math.random().toString(36).slice(2, 14)}`;
const useFirebase = process.env.PRAXIS_E2E_FIREBASE === '1';
const firebasePort = Number(process.env.PRAXIS_E2E_FIREBASE_PORT || 19099);
const firebaseProject = 'demo-praxis-auth';
const firebaseHost = `127.0.0.1:${firebasePort}`;
{
  // A CSP da Vercel só conhece o Google de verdade; na pilha o SDK fala com um emulador local.
  // Os specs com emulador simulado (conta-stubs.js: emulatorHost 127.0.0.1:9099, respondido por
  // page.route) precisam do mesmo furo que o emulador real; sem ele o navegador barra o fetch
  // antes da rota e o SDK devolve "network-request-failed". Só a pilha local, nunca a Vercel.
  const csp = pageHeaders['Content-Security-Policy'] || '';
  const emus = ['http://127.0.0.1:9099'];
  if (useFirebase) emus.push(`http://${firebaseHost}`);
  const emu = emus.join(' ');
  pageHeaders['Content-Security-Policy'] = csp
    .replace(/connect-src ([^;]*)/, `connect-src $1 ${emu}`)
    .replace(/frame-src ([^;]*)/, `frame-src $1 ${emu}`);
  if (!/frame-src/.test(csp)) pageHeaders['Content-Security-Policy'] += `; frame-src ${emu}`;
}
const separator = process.argv.indexOf('--');
const command = separator >= 0 ? process.argv.slice(separator + 1) : [];

if (!fs.existsSync(path.join(dist, 'index.html'))) {
  console.error('dist/ não existe. Rode `npm run build` antes.');
  process.exit(2);
}

const sandbox = fs.mkdtempSync(path.join(os.tmpdir(), 'praxis-e2e-'));
const safeRuntimeEnv = { PATH: '/usr/bin:/bin', HOME: sandbox, TZ: 'UTC' };
const apiDir = copySandboxApi(sandbox);
let firebaseEmu = null;
if (useFirebase) {
  const cfg = path.join(sandbox, 'firebase.json');
  fs.writeFileSync(cfg, JSON.stringify({ emulators: { auth: { host: '127.0.0.1', port: firebasePort }, ui: { enabled: false }, singleProjectMode: true } }));
  firebaseEmu = spawn('firebase', ['emulators:start', '--only', 'auth', '--project', firebaseProject, '--config', cfg], {
    cwd: sandbox,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...safeRuntimeEnv, PATH: '/usr/bin:/bin:/usr/local/bin' },
  });
  const emuLog = fs.createWriteStream(path.join(sandbox, 'firebase.log'));
  firebaseEmu.stdout.pipe(emuLog);
  firebaseEmu.stderr.pipe(emuLog);
}
const testDispatch = command.some(arg => arg.endsWith('crm-disparos.spec.js'));
const clockFile = path.join(sandbox, 'hora-disparos');
const testTime = '2026-12-05T20:59:59.500Z';
if (testDispatch) fs.writeFileSync(clockFile,testTime);

const api = spawn(process.env.PRAXIS_API_NODE || process.execPath, ['server.js'], {
  cwd: apiDir,
  stdio: ['ignore', 'pipe', 'pipe'],
  env: {
    ...safeRuntimeEnv,
    ...disposableVapidEnv(),
    PRAXIS_ENV_ONLY: '1',
    PRAXIS_CRM_SEND_MODE: 'simulado',
    PRAXIS_CRM_UAZAPI_URL: '',
    PRAXIS_CRM_UAZAPI_TOKEN: '',
    ...(testDispatch ? {NODE_ENV:'test',PRAXIS_TEST_NOW:testTime,PRAXIS_TEST_CLOCK_FILE:clockFile,PRAXIS_TEST_RANDOM:'0.5'} : {}),
    PORT: String(apiPort),
    HOST: '127.0.0.1',
    PRAXIS_WEB_AUTH: '1',
    PRAXIS_APP_PASSWORD: password,
    FORJA_APP_PASSWORD: password,
    FORJA_API_KEY: agentKey,
    PRAXIS_COOKIE_SECURE: '0',
    FORJA_CALENDAR_SYNC_ENABLED: '0',
    PRAXIS_API_VERSION: 'e2e',
    // Sem isto o server.js da cópia carregaria a chave real da OpenAI da pasta de segredos.
    OPENAI_API_KEY: '',
    GEMINI_API_KEY: '',
    FORJA_CALENDAR_ID: 'e2e-local',
    PRAXIS_DATA_DIR: path.join(apiDir, 'data'),
    FORJA_TRANSCRIBE_PYTHON: '/bin/false',
    PRAXIS_PUBLIC_ORIGIN: process.env.PRAXIS_PUBLIC_ORIGIN || `http://127.0.0.1:${webPort}`,
    ...(useFirebase ? {
      PRAXIS_FIREBASE_PROJECT_ID: firebaseProject,
      PRAXIS_FIREBASE_API_KEY: 'fake-api-key',
      PRAXIS_FIREBASE_AUTH_EMULATOR: firebaseHost,
    } : {}),
    ...(process.env.PRAXIS_MCP ? { PRAXIS_MCP: process.env.PRAXIS_MCP } : {}),
    ...(process.env.PRAXIS_MCP_ACCOUNTS ? { PRAXIS_MCP_ACCOUNTS: process.env.PRAXIS_MCP_ACCOUNTS } : {}),
    ...(process.env.PRAXIS_COMMUNITY_URL ? { PRAXIS_COMMUNITY_URL: process.env.PRAXIS_COMMUNITY_URL } : {}),
    ...(process.env.PRAXIS_SUPPORT_EMAIL ? { PRAXIS_SUPPORT_EMAIL: process.env.PRAXIS_SUPPORT_EMAIL } : {}),
  },
});
const apiLogPath = path.join(sandbox, 'api.log');
const apiLog = fs.createWriteStream(apiLogPath);
api.stdout.pipe(apiLog);
api.stderr.pipe(apiLog);

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.webmanifest': 'application/manifest+json',
  '.woff2': 'font/woff2',
};

const WELL_KNOWN_PROXY_PATHS = new Set([
  '/.well-known/oauth-protected-resource',
  '/.well-known/oauth-authorization-server',
  '/.well-known/openid-configuration',
]);

function isProxiedApiPath(rawUrl) {
  const pathname = String(rawUrl || '').split('?')[0];
  return pathname.startsWith('/api/')
    || WELL_KNOWN_PROXY_PATHS.has(pathname)
    || pathname.startsWith('/.well-known/oauth-protected-resource/');
}

const web = http.createServer((req, res) => {
  if (isProxiedApiPath(req.url)) {
    const upstream = http.request(
      { host: '127.0.0.1', port: apiPort, path: req.url, method: req.method, headers: req.headers },
      (answer) => {
        res.writeHead(answer.statusCode || 502, answer.headers);
        answer.pipe(res);
      },
    );
    upstream.on('error', () => {
      res.writeHead(502, { 'Content-Type': 'application/json' });
      res.end('{"error":"api indisponível"}');
    });
    req.pipe(upstream);
    return;
  }
  const pathname = decodeURIComponent(req.url.split('?')[0]);
  const candidate = path.join(dist, path.normalize(pathname));
  const isFile = candidate.startsWith(dist) && fs.existsSync(candidate) && fs.statSync(candidate).isFile();
  const file = isFile ? candidate : path.join(dist, 'index.html');
  res.writeHead(200, {
    'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream',
    'Cache-Control': 'no-store',
    ...pageHeaders,
  });
  fs.createReadStream(file).pipe(res);
});

let closing = false;
/** Encerra a pilha de teste (API filha + servidor web) e apaga a pasta temporária. */
function stopStack(code) {
  if (closing) return;
  closing = true;
  web.close();
  api.kill('SIGTERM');
  if (firebaseEmu) firebaseEmu.kill('SIGTERM');
  if (code !== 0) {
    try {
      const tail = fs.readFileSync(apiLogPath, 'utf-8').split('\n').slice(-25).join('\n');
      process.stderr.write(`--- fim do log da API de teste ---\n${tail}\n`);
    } catch {
      // sem log
    }
  }
  const finish = () => {
    try {
      fs.rmSync(sandbox, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    } catch {
      // pasta temporária presa: o sistema limpa depois
    }
    process.exit(code);
  };
  // O emulador (Java) ainda escreve na pasta ao sair: espera ele antes de apagar.
  if (firebaseEmu && firebaseEmu.exitCode === null) {
    firebaseEmu.once('exit', finish);
    setTimeout(finish, 10_000).unref();
  } else {
    finish();
  }
}
process.on('SIGINT', () => stopStack(130));
process.on('SIGTERM', () => stopStack(143));
api.on('exit', (code) => {
  if (!closing) {
    console.error(`A API de teste saiu sozinha (código ${code}).`);
    stopStack(1);
  }
});

async function waitForFirebase() {
  if (!useFirebase) return;
  for (let attempt = 0; attempt < 240; attempt += 1) {
    try {
      const res = await fetch(`http://${firebaseHost}/`);
      if (res.ok) return;
    } catch {
      // emulador ainda subindo (Java demora)
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error('O Firebase Auth Emulator não respondeu em 60 s.');
}

/**
 * Conta criada pelo script não aceitou termos; com o aceite no servidor (Fase 1, FROZEN 12.10) ela levaria
 * 403 terms_required em tudo. A pilha aceita a versão vigente por ela. API sem termos (base antiga): nada a fazer.
 */
async function acceptTermsFor(username, secret) {
  const apiBase = `http://127.0.0.1:${apiPort}`;
  const config = await (await fetch(`${apiBase}/api/auth/config`)).json();
  if (!config.termsVersion) return;
  const login = await fetch(`${apiBase}/api/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ username, password: secret }),
  });
  if (!login.ok) throw new Error(`login ${login.status}`);
  const sid = (login.headers.getSetCookie?.() || []).map((c) => c.split(';')[0]).find((c) => c.startsWith('praxis_sid='));
  const accepted = await fetch(`${apiBase}/api/auth/terms`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie: sid || '' },
    body: JSON.stringify({ version: config.termsVersion }),
  });
  if (!accepted.ok) throw new Error(`termos ${accepted.status}`);
  await fetch(`${apiBase}/api/auth/logout`, { method: 'POST', headers: { cookie: sid || '' } });
}

async function waitForApi() {
  for (let attempt = 0; attempt < 60; attempt += 1) {
    try {
      const res = await fetch(`http://127.0.0.1:${apiPort}/api/health`);
      if (res.ok) return;
    } catch {
      // ainda subindo
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error('A API de teste não respondeu em 15 s.');
}

web.listen(webPort, '127.0.0.1', async () => {
  try {
    await waitForFirebase();
    await waitForApi();
  } catch (err) {
    console.error(err.message);
    stopStack(1);
    return;
  }
  const made = spawnSync(process.env.PRAXIS_API_NODE || process.execPath, ['scripts/create-user.mjs', secondUser, 'Visita'], {
    cwd: apiDir,
    env: { ...safeRuntimeEnv, PRAXIS_NEW_USER_PASSWORD: secondPassword },
    encoding: 'utf8',
  });
  if (made.status !== 0) {
    console.error(`Não criou a segunda conta de teste: ${made.stderr || made.stdout}`);
    stopStack(1);
    return;
  }
  try {
    await acceptTermsFor(secondUser, secondPassword);
  } catch (err) {
    console.error(`A segunda conta não aceitou os termos: ${err.message}`);
    stopStack(1);
    return;
  }
  const base = `http://127.0.0.1:${webPort}`;
  if (command.length === 0) {
    console.log(`Pilha de teste em ${base} (API em ${apiPort}). Ctrl+C encerra e apaga o banco.`);
    return;
  }
  const child = spawn(command[0], command.slice(1), {
    cwd: root,
    stdio: 'inherit',
    env: {
      PATH: process.env.PATH || '/usr/bin:/bin',
      HOME: process.env.HOME || sandbox,
      ...(process.env.CI ? { CI: process.env.CI } : {}),
      ...(process.env.PLAYWRIGHT_BROWSERS_PATH ? { PLAYWRIGHT_BROWSERS_PATH: process.env.PLAYWRIGHT_BROWSERS_PATH } : {}),
      ...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ? { PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH } : {}),
      PRAXIS_E2E_BASE: base,
      PRAXIS_E2E_PASSWORD: password,
      PRAXIS_E2E_API_KEY: agentKey,
      PRAXIS_E2E_USER2: secondUser,
      PRAXIS_E2E_PASSWORD2: secondPassword,
      PRAXIS_E2E_LOCAL_STACK: '1',
      ...(useFirebase ? { PRAXIS_E2E_FIREBASE_EMULATOR: firebaseHost, PRAXIS_E2E_FIREBASE_PROJECT: firebaseProject } : {}),
      ...(testDispatch ? {PRAXIS_TEST_CLOCK_FILE:clockFile} : {}),
      ...(process.env.PRAXIS_COMMUNITY_URL ? { PRAXIS_EXPECT_COMMUNITY_URL: process.env.PRAXIS_COMMUNITY_URL } : {}),
      ...(process.env.PRAXIS_PC_E_SHOTS ? { PRAXIS_PC_E_SHOTS: process.env.PRAXIS_PC_E_SHOTS } : {}),
    },
  });
  child.on('exit', (code) => stopStack(code ?? 1));
});
