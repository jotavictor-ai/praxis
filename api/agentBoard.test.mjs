import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import os from 'os';
import path from 'path';
import Database from 'better-sqlite3';
import { readAgentBoard } from './lib/agentBoard.js';

function makeTempBoard(rows) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'praxis-board-test-'));
  const dbPath = path.join(dir, 'kanban.db');
  const db = new Database(dbPath);
  db.exec(`
    CREATE TABLE tasks (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      body TEXT,
      assignee TEXT,
      status TEXT NOT NULL,
      priority INTEGER DEFAULT 0,
      created_by TEXT,
      created_at INTEGER NOT NULL,
      started_at INTEGER,
      completed_at INTEGER,
      tenant TEXT,
      result TEXT
    );
  `);
  const ins = db.prepare(`
    INSERT INTO tasks (id, title, assignee, status, created_by, created_at, completed_at, tenant, result)
    VALUES (@id, @title, @assignee, @status, @created_by, @created_at, @completed_at, @tenant, @result)
  `);
  for (const row of rows) ins.run(row);
  db.close();
  return { dir, dbPath };
}

test('readAgentBoard devolve available=false quando o arquivo não existe', () => {
  const res = readAgentBoard('/tmp/nao-existe-kanban-9999.db');
  assert.equal(res.available, false);
  assert.equal(res.read_only, true);
  assert.equal(res.source, 'hermes-kanban');
});

test('readAgentBoard bloqueia outra conta que não a principal', () => {
  const res = readAgentBoard('/root/.hermes/kanban.db', { owner: 'outro-usuario' });
  assert.equal(res.available, false);
  assert.equal(res.read_only, true);
});

test('readAgentBoard lê fila de bloqueados, concluídos e contagens 7d sem alterar o arquivo', () => {
  const now = Date.UTC(2026, 11, 10, 21, 0, 0);
  const nowSec = Math.floor(now / 1000);
  const { dir, dbPath } = makeTempBoard([
    { id: 't_1', title: 'Odin → Íris: aprovar corte', assignee: 'iris', status: 'blocked', created_by: 'duet', created_at: nowSec - 600, completed_at: null, tenant: 'casa', result: 'Aguardando OK do João' },
    { id: 't_2', title: 'Íris → Midas: custos', assignee: 'midas', status: 'done', created_by: 'iris', created_at: nowSec - 3600, completed_at: nowSec - 1800, tenant: 'casa', result: 'Tabela pronta' },
    { id: 't_3', title: 'Antigo fora da janela', assignee: 'argos', status: 'done', created_by: 'default', created_at: nowSec - 15 * 86400, completed_at: nowSec - 14 * 86400, tenant: 'rise', result: 'Ok' },
  ]);
  try {
    const beforeStat = fs.statSync(dbPath);
    const res = readAgentBoard(dbPath, { now, days: 7 });
    const afterStat = fs.statSync(dbPath);

    assert.equal(res.available, true);
    assert.equal(res.read_only, true);
    assert.equal(res.summary.open_count, 1);
    assert.equal(res.summary.blocked_count, 1);
    assert.equal(res.summary.last_7d_total, 2);
    assert.equal(res.summary.last_7d_done, 1);
    assert.equal(res.summary.active_agents_7d, 2);
    assert.equal(res.queue.length, 1);
    assert.equal(res.queue[0].id, 't_1');
    assert.equal(res.queue[0].needs_attention, true);
    assert.equal(res.recent_done.length, 2);
    assert.equal(res.recent_done[0].id, 't_2');
    assert.equal(beforeStat.mtimeMs, afterStat.mtimeMs);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
