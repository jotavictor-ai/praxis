import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import Database from 'better-sqlite3';

const raiz = fileURLToPath(new URL('../', import.meta.url));
const contagens = { tasks: 2, habits: 1, finance_transactions: 0 };

function criarBanco(arquivo, vazio = false) {
  const db = new Database(arquivo);
  db.exec('CREATE TABLE tasks (id); CREATE TABLE habits (id); CREATE TABLE finance_transactions (id)');
  if (!vazio) db.exec('INSERT INTO tasks VALUES (1),(2); INSERT INTO habits VALUES (3)');
  db.close();
}

function ambiente(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'praxis-backup-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const banco = path.join(dir, 'atual.db');
  const destino = path.join(dir, 'cópias de teste');
  const dados = path.join(dir, 'dados');
  const bin = path.join(dir, 'bin');
  fs.mkdirSync(bin);
  fs.mkdirSync(path.join(dados, 'users'), { recursive: true });
  criarBanco(banco);
  const env = {
    PATH: bin + ':/usr/bin:/bin', PRAXIS_API_DIR: path.join(raiz, 'api'),
    FORJA_DB: banco, BACKUP_DIR: destino, PRAXIS_DATA_DIR: dados, TMPDIR: dir,
  };
  const executar = (script, args = [], mudancas = {}) => spawnSync('bash', [path.join(raiz, 'scripts', script), ...args], {
    env: { ...env, ...mudancas }, encoding: 'utf8',
  });
  return { dir, banco, destino, dados, bin, executar,
    backup: (mudancas) => executar('praxis-backup.sh', [], mudancas),
    meta: () => JSON.parse(fs.readFileSync(path.join(destino, 'last-backup.json'), 'utf8')),
  };
}

test('verifica o gzip reaberto e conta três tabelas, inclusive numa conta nova sem registros', t => {
  const f = ambiente(t);
  criarBanco(path.join(f.dados, 'users', 'nova.db'), true);
  const resultado = f.backup();
  assert.equal(resultado.status, 0, resultado.stderr);
  const meta = f.meta();
  assert.equal(meta.verified, true);
  assert.deepEqual(meta.counts, contagens);
  assert.equal(meta.user_databases, 1);
  assert.deepEqual(meta.user_counts, { nova: { tasks: 0, habits: 0, finance_transactions: 0 } });
  assert.equal(meta.bytes, fs.statSync(path.join(f.destino, 'daily', meta.daily)).size);
  assert.equal(meta.last_success_at, meta.at);
});

test('gzip corrompido falha antes de publicar e conserva a última cópia boa', t => {
  const f = ambiente(t);
  assert.equal(f.backup().status, 0);
  const anterior = f.meta();
  const arquivo = path.join(f.destino, 'daily', anterior.daily);
  const original = fs.readFileSync(arquivo);
  fs.writeFileSync(path.join(f.bin, 'gzip'), [
    '#!/bin/bash', 'for arquivo; do :; done',
    'if [[ " $* " == *" -c "* ]]; then printf truncado; else /usr/bin/gzip "$@" && truncate -s 6 "$arquivo.gz"; fi',
  ].join('\n'), { mode: 0o700 });
  const falha = f.backup();
  assert.notEqual(falha.status, 0);
  assert.match(falha.stderr, /gzip/i);
  const meta = f.meta();
  assert.equal(meta.verified, false);
  assert.match(meta.reason, /gzip/i);
  assert.equal(meta.last_success_at, anterior.at);
  assert.deepEqual(fs.readFileSync(arquivo), original);
  assert.deepEqual(fs.readdirSync(path.dirname(arquivo)), [anterior.daily]);
});

test('banco sem esquema e banco de conta inválido registram a falha do conjunto', t => {
  const f = ambiente(t);
  fs.writeFileSync(f.banco, '');
  assert.notEqual(f.backup().status, 0);
  assert.equal(f.meta().verified, false);
  assert.match(f.meta().reason, /tabelas/i);
  criarBanco(f.banco);
  fs.writeFileSync(path.join(f.dados, 'users', 'outra.db'), 'arquivo inválido');
  assert.notEqual(f.backup().status, 0);
  assert.match(f.meta().reason, /conta/i);
  assert.deepEqual(f.meta().counts, contagens);
  assert.deepEqual(fs.readdirSync(path.join(f.destino, 'daily')), []);
});

test('rotação em caminho com espaço conserva 7 dias, 4 domingos e 12 meses por banco, incluindo arquivos legados', t => {
  const f = ambiente(t);
  criarBanco(path.join(f.dados, 'users', 'ana.db'), true);
  criarBanco(path.join(f.dados, 'users', 'ana-2.db'), true);
  fs.writeFileSync(path.join(f.bin, 'date'), '#!/bin/bash\nexec /usr/bin/date -d "$DATA_QA" "$@"\n', { mode: 0o700 });
  const faixas = [
    ['daily', '', 7], ['weekly', 'weekly', 4], ['monthly', 'monthly', 12],
  ];
  for (const [faixa, subpasta] of faixas) {
    const principal = path.join(f.destino, faixa);
    const usuarios = path.join(f.destino, 'users', subpasta);
    fs.mkdirSync(principal, { recursive: true });
    fs.mkdirSync(usuarios, { recursive: true });
    for (let i = 0; i < 14; i++) {
      const dia = new Date(Date.UTC(2025, faixa === 'monthly' ? i : 9, faixa === 'monthly' ? 1 : 5 + i * 7))
        .toISOString().slice(0, 10).replaceAll('-', '');
      for (const [pasta, prefixo] of [[principal, 'forja'], [usuarios, 'praxis-user-ana'], [usuarios, 'praxis-user-ana-2']]) {
        fs.writeFileSync(path.join(pasta, prefixo + '-' + dia + '_031500.db.gz'), 'histórico');
      }
    }
  }
  for (const hora of ['03:15', '04:00']) {
    const resposta = f.backup({ DATA_QA: '2026-11-01 ' + hora }); // Domingo, primeiro dia do mês.
    assert.equal(resposta.status, 0, resposta.stderr);
  }
  for (const [faixa, subpasta, limite] of faixas) {
    const principal = fs.readdirSync(path.join(f.destino, faixa));
    assert.equal(principal.length, limite, faixa);
    assert.ok(principal.includes('praxis-20261101_040000.db.gz'), faixa);
    const contas = fs.readdirSync(path.join(f.destino, 'users', subpasta)).filter(n => n.endsWith('.gz'));
    assert.equal(contas.length, limite * 2, faixa);
    for (const id of ['ana', 'ana-2']) {
      const prefixo = 'praxis-user-' + id + '-';
      const arquivos = contas.filter(n => n.startsWith(prefixo) && /^\d{8}_\d{6}\.db\.gz$/.test(n.slice(prefixo.length)));
      assert.equal(arquivos.length, limite);
      assert.ok(arquivos.includes(prefixo + '20261101_040000.db.gz'));
    }
  }
  const segunda = f.backup({ DATA_QA: '2026-11-02 03:15' });
  assert.equal(segunda.status, 0, segunda.stderr);
  assert.ok(fs.existsSync(path.join(f.destino, 'daily', 'praxis-20261102_031500.db.gz')));
  assert.ok(!fs.existsSync(path.join(f.destino, 'weekly', 'praxis-20261102_031500.db.gz')));
  assert.ok(!fs.existsSync(path.join(f.destino, 'monthly', 'praxis-20261102_031500.db.gz')));
});

test('o wrapper respeita a origem indicada e recusa um diretório de contas inválido', t => {
  const f = ambiente(t);
  const resultado = f.backup({ FORJA_DB: '', PRAXIS_DB: f.banco });
  assert.equal(resultado.status, 0, resultado.stderr);
  assert.deepEqual(f.meta().counts, contagens);
  fs.rmdirSync(path.join(f.dados, 'users'));
  fs.writeFileSync(path.join(f.dados, 'users'), 'não é diretório');
  assert.notEqual(f.backup().status, 0);
  assert.match(f.meta().reason, /pasta.*contas/i);
});

test('ensaio de restauração mostra atual menos backup e não altera banco nem arquivo', t => {
  const f = ambiente(t);
  assert.equal(f.backup().status, 0);
  const arquivo = path.join(f.destino, 'daily', f.meta().daily);
  const db = new Database(f.banco);
  db.exec('INSERT INTO tasks VALUES (4); DELETE FROM habits');
  db.close();
  const bancoAntes = fs.readFileSync(f.banco);
  const gzipAntes = fs.readFileSync(arquivo);
  const ensaio = f.executar('praxis-restore-check.sh', [arquivo]);
  assert.equal(ensaio.status, 0, ensaio.stderr);
  assert.match(ensaio.stdout, /^tasks\s+2\s+3\s+\+1$/m);
  assert.match(ensaio.stdout, /^habits\s+1\s+0\s+-1$/m);
  assert.match(ensaio.stdout, /^finance_transactions\s+0\s+0\s+\+?0$/m);
  assert.deepEqual(fs.readFileSync(f.banco), bancoAntes);
  assert.deepEqual(fs.readFileSync(arquivo), gzipAntes);
  fs.unlinkSync(f.banco);
  assert.notEqual(f.executar('praxis-restore-check.sh', [arquivo]).status, 0);
  assert.equal(fs.existsSync(f.banco), false);
});

test('ensaio de um arquivo de conta usa o banco daquela conta', t => {
  const f = ambiente(t);
  const banco = path.join(f.dados, 'users', 'ana-2.db');
  criarBanco(banco, true);
  assert.equal(f.backup().status, 0);
  const nome = fs.readdirSync(path.join(f.destino, 'users')).find(n => n.endsWith('.db.gz'));
  const ensaio = f.executar('praxis-restore-check.sh', [path.join(f.destino, 'users', nome)]);
  assert.equal(ensaio.status, 0, ensaio.stderr);
  assert.match(ensaio.stdout, /^tasks\s+0\s+0\s+\+?0$/m);
});

test('um gzip legível com índice SQLite inconsistente reprova na verificação interna', t => {
  const f = ambiente(t);
  // O índice foi gravado em ordem inversa. Ao reabrir com a ordenação padrão,
  // as tabelas continuam legíveis, mas o integrity_check encontra o defeito.
  const preparo = spawnSync('python3', ['-c', [
    'import sqlite3, sys', 'with sqlite3.connect(sys.argv[1]) as db:',
    '    db.create_collation("NOCASE", lambda a,b: (a<b) - (a>b))',
    '    db.executescript("CREATE TABLE nomes(nome); INSERT INTO nomes VALUES (1),(2),(3);")',
    '    db.execute("CREATE INDEX ordem ON nomes(CAST(nome AS TEXT) COLLATE NOCASE)")',
  ].join('\n'), f.banco], { encoding: 'utf8' });
  assert.equal(preparo.status, 0, preparo.stderr);
  assert.notEqual(f.backup().status, 0);
  assert.match(f.meta().reason, /integridade/i);
  assert.equal(f.meta().verified, false);
});

test('o ensaio de sincronização da API inclui o manifesto e preserva os backups existentes', t => {
  const f = ambiente(t);
  const origem = path.join(f.dir, 'origem');
  const destino = path.join(f.dir, 'destino');
  fs.mkdirSync(path.join(origem, 'api'), { recursive: true });
  fs.mkdirSync(path.join(origem, 'docs', 'migration'), { recursive: true });
  fs.writeFileSync(path.join(origem, 'docs', 'migration', 'schema-manifest.json'), '{}');
  fs.mkdirSync(path.join(destino, 'api', 'backups', 'daily'), { recursive: true });
  fs.writeFileSync(path.join(destino, 'api', 'backups', 'daily', 'praxis-antigo.db.gz'), 'registro de teste');
  const ensaio = f.executar('sync-praxis-api-production.sh', ['--dry-run'], {
    PRAXIS_API_SRC: path.join(origem, 'api'), PRAXIS_API_DST: path.join(destino, 'api'),
  });
  assert.equal(ensaio.status, 0, ensaio.stderr);
  assert.match(ensaio.stdout, /docs\/migration\/schema-manifest\.json/);
  assert.doesNotMatch(ensaio.stdout, /deleting backups\//);
});
