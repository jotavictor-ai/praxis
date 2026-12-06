import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { startTestServer } from './test-support/helpers.mjs';

test('script confere o plano independente, imprime apenas contagens e sinaliza divergência', async t => {
  const dir = await mkdtemp(join(tmpdir(),'crm-cli-'));
  const file = join(dir,'exemplo.json');
  await writeFile(file,JSON.stringify({empresas:[{id:'ficticia',trade_name:'Cadastro privado de exemplo'}]}));
  const app = express(), modes = [];
  let accounts = 0, mismatch = false;
  app.get('/api/crm/counts',(_req,res) => res.json({accounts}));
  app.post('/api/crm/import',(req,res) => {
    const dry = req.query.dry_run === 'true';
    modes.push(dry);
    if (!dry) accounts += mismatch ? 2 : 1;
    res.json({counts:{accounts:{created:1,updated:0,unchanged:0,refused:0,reasons:{},conflicts:{}}}});
  });
  const server = await startTestServer(app);
  t.after(async () => { await server.close(); await rm(dir,{recursive:true,force:true}); });
  const cli = fileURLToPath(new URL('./scripts/crm-import.mjs',import.meta.url));
  const run = (...extra) => promisify(execFile)(process.execPath,[cli,'--base',server.base,'--file',file,...extra],
    {env:{...process.env,FORJA_API_KEY:'somente-teste-cli'}});
  await run();
  assert.equal(accounts,0);
  const {stdout} = await run('--apply');
  assert.deepEqual(modes,[true,true,false]);
  for (const label of ['Arquivo','Antes','Plano','Depois']) assert.ok(stdout.includes(label),label);
  assert.doesNotMatch(stdout,/Cadastro privado|somente-teste-cli/);
  mismatch = true;
  await assert.rejects(run('--apply'),{code:1});
});
