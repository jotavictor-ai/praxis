/**
 * Sobe a API de verdade numa cópia isolada (pasta temporária, banco novo, agenda desligada, sem
 * segredo de produção) para testes HTTP. Nunca abre o banco real: a cópia não leva arquivos `.db`.
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const API_DIR = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
export const SANDBOX_TIME_ZONE = 'America/Fortaleza';

/** Data local do servidor da cópia (mesmo fuso do `FORJA_TIME_ZONE` passado a ele). */
export function sandboxToday(date = new Date()) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: SANDBOX_TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit' })
    .formatToParts(date).filter((p) => p.type !== 'literal').map((p) => [p.type, p.value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
}

/** Copia o código e o manifesto usado na exportação. Os arquivos de dados ficam na origem. */
export function copySandboxApi(sandbox) {
  const apiDir = path.join(sandbox, 'api');
  fs.cpSync(API_DIR, apiDir, {
    recursive: true,
    filter: (src) => {
      const name = path.basename(src);
      return !['node_modules', 'uploads', 'data', 'backups'].includes(name)
        && !name.startsWith('.env') && !/\.db(?:-shm|-wal|\.gz)?$/.test(name);
    },
  });
  fs.symlinkSync(fs.realpathSync(path.join(API_DIR, 'node_modules')), path.join(apiDir, 'node_modules'));
  const manifest = path.join('docs', 'migration', 'schema-manifest.json');
  fs.cpSync(path.join(API_DIR, '..', manifest), path.join(sandbox, manifest));
  return apiDir;
}

/**
 * `env` acrescenta ou troca chaves do ambiente da cópia; valor `undefined` remove a chave
 * (ex.: { PRAXIS_WEB_AUTH: '0' } ou { NODE_TEST_CONTEXT: undefined }).
 */
export async function startSandboxApi({ apiKey, password, prefix = 'praxis-sandbox-', env: extraEnv = {} }) {
  const sandbox = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  const apiDir = copySandboxApi(sandbox);
  const port = 19000 + Math.floor(Math.random() * 900);
  const base = `http://127.0.0.1:${port}`;
  let log = '';
  const env = {
    ...process.env,
    PORT: String(port),
    HOST: '127.0.0.1',
    PRAXIS_WEB_AUTH: '1',
    PRAXIS_APP_PASSWORD: password,
    FORJA_APP_PASSWORD: password,
    PRAXIS_COOKIE_SECURE: '0',
    FORJA_CALENDAR_SYNC_ENABLED: '0',
    FORJA_API_KEY: apiKey,
    FORJA_TIME_ZONE: SANDBOX_TIME_ZONE,
    OPENAI_API_KEY: 'teste-sem-chave',
    PRAXIS_CAPTURE_WEBHOOK_SECRET: `gancho-${Math.random().toString(36).slice(2)}`,
    PRAXIS_API_VERSION: 'teste-sandbox',
    FORJA_TRANSCRIBE_PYTHON: '/bin/false',
    PRAXIS_DATA_DIR: path.join(apiDir, 'data'),
    ...extraEnv,
    // Trava explícita: a cópia nunca lê arquivos de segredo da VPS (depois do extraEnv, para nada sobrescrever).
    PRAXIS_ENV_ONLY: '1',
  };
  for (const [key, value] of Object.entries(env)) if (value === undefined) delete env[key];
  const server = spawn(process.execPath, ['server.js'], { cwd: apiDir, stdio: ['ignore', 'pipe', 'pipe'], env });
  server.stdout.on('data', (chunk) => { log += chunk; });
  server.stderr.on('data', (chunk) => { log += chunk; });
  const stop = () => {
    server.kill('SIGTERM');
    fs.rmSync(sandbox, { recursive: true, force: true });
  };
  for (let i = 0; i < 80; i += 1) {
    try { if ((await fetch(`${base}/api/health`)).ok) return { base, apiDir, sandbox, stop, log: () => log }; } catch { /* ainda subindo */ }
    await new Promise((resolve) => setTimeout(resolve, 150));
  }
  stop();
  throw new Error(`API não subiu:\n${log.slice(-1500)}`);
}
