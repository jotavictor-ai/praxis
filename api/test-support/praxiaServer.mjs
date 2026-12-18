/**
 * Sobe o server.js de verdade numa cópia isolada da pasta api/ para os testes da Fase 5 (PraxIA).
 * Regras do contrato (TASK, regra 4): ambiente mínimo montado aqui (não herda o env do terminal),
 * PRAXIS_ENV_ONLY=1, GEMINI_API_KEY vazio, agenda desligada e porta própria. Nada de banco real nem rede.
 * A cópia pode ser parada e subida de novo na MESMA pasta (prova de reinício).
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const API_DIR = path.dirname(path.dirname(fileURLToPath(import.meta.url)));

export function copyApi(prefix = 'praxis-f5-') {
  const sandbox = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  const apiDir = path.join(sandbox, 'api');
  fs.cpSync(API_DIR, apiDir, {
    recursive: true,
    filter: (src) => {
      const base = path.basename(src);
      return !['node_modules', 'uploads', 'data', 'backups'].includes(base)
        && !base.startsWith('.env') && !/\.db(?:-shm|-wal|\.gz)?$/.test(base);
    },
  });
  fs.symlinkSync(fs.realpathSync(path.join(API_DIR, 'node_modules')), path.join(apiDir, 'node_modules'));
  const manifest = path.join('docs', 'migration', 'schema-manifest.json');
  fs.mkdirSync(path.join(sandbox, 'docs', 'migration'), { recursive: true });
  fs.cpSync(path.join(API_DIR, '..', manifest), path.join(sandbox, manifest));
  return { sandbox, apiDir, remove: () => fs.rmSync(sandbox, { recursive: true, force: true }) };
}

/** Sobe o servidor na pasta dada; devolve { base, stop, log }. Porta na faixa 33000-34999 (própria desta frente). */
export async function bootServer(apiDir, { password, apiKey, env = {} }) {
  const port = 33000 + Math.floor(Math.random() * 2000);
  const base = `http://127.0.0.1:${port}`;
  let log = '';
  const proc = spawn(process.execPath, ['server.js'], {
    cwd: apiDir,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: {
      PATH: process.env.PATH,
      HOME: process.env.HOME,
      PORT: String(port),
      HOST: '127.0.0.1',
      PRAXIS_WEB_AUTH: '1',
      PRAXIS_APP_PASSWORD: password,
      FORJA_APP_PASSWORD: password,
      PRAXIS_COOKIE_SECURE: '0',
      FORJA_API_KEY: apiKey,
      FORJA_TIME_ZONE: 'America/Fortaleza',
      FORJA_TRANSCRIBE_PYTHON: '/bin/false',
      PRAXIS_API_VERSION: 'teste-f5',
      PRAXIS_DATA_DIR: path.join(apiDir, 'data'),
      ...env,
      // Travas que nenhum teste desliga (ficam por último).
      PRAXIS_ENV_ONLY: '1',
      GEMINI_API_KEY: '',
      FORJA_CALENDAR_SYNC_ENABLED: '0',
    },
  });
  proc.stdout.on('data', (chunk) => { log += chunk; });
  proc.stderr.on('data', (chunk) => { log += chunk; });
  const exited = new Promise((resolve) => proc.once('exit', resolve));
  const stop = async () => {
    if (proc.exitCode === null) proc.kill('SIGTERM');
    await exited;
  };
  for (let i = 0; i < 120; i += 1) {
    try { if ((await fetch(`${base}/api/health`)).ok) return { base, stop, log: () => log }; } catch { /* subindo */ }
    await new Promise((resolve) => setTimeout(resolve, 150));
  }
  await stop();
  throw new Error(`API não subiu:\n${log.slice(-1500)}`);
}

export async function httpCall(base, method, url, { cookie, key, body } = {}) {
  const res = await fetch(base + url, {
    method,
    headers: {
      ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
      ...(cookie ? { cookie } : {}),
      ...(key ? { authorization: `Bearer ${key}` } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch { /* não é JSON */ }
  return { status: res.status, json, text, headers: res.headers, cookie: (res.headers.get('set-cookie') || '').split(';')[0] };
}
