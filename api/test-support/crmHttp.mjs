import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import express from 'express';
import { createApiAuthMiddleware, initAuthSchema, createSession } from '../praxisAuth.js';
import { createTestDb } from './helpers.mjs';
import { crmFixture } from './crmFixture.mjs';
import { acceptTermsInDb } from './terms.mjs';
import { createCrmRouter, crmImportParser, crmBodyError } from '../routes/crm.js';

import { once } from 'node:events';
import { request } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export async function crmHttp(kind,t, options = {}) {
  const f = crmFixture(kind), auth = createTestDb(), key = randomUUID();
  initAuthSchema(auth);
  const cookie = (name,legacy) => {
    auth.prepare('INSERT INTO praxis_users(id,username,password_hash,legacy_owner) VALUES(?,?,?,?)').run(name,name,'teste',legacy);
    acceptTermsInDb(auth,name); // conta inserida por SQL nasce sem o aceite (FROZEN 12.10); o teste é do CRM
    let value; createSession(auth,name,{setHeader:(_k,v) => { value = v.split(';')[0]; }},{secureCookie:false});
    return {cookie:value};
  };
  const session = cookie('titular',1), other = cookie('visita',0);
  const agent = actor => ({authorization:'Bearer '+key,...(actor ? {'x-praxis-actor':actor} : {})});
  const app = express();
  app.use('/api/crm/import',crmImportParser,crmBodyError);
  app.use(express.json());
  app.use(createApiAuthMiddleware({db:auth,apiKey:key,runAs:f.as}));
  app.use('/api/crm',createCrmRouter({storage:f.storage,now:() => new Date('2026-12-10T12:00:00Z'),...options}));
  const dir = mkdtempSync(join(tmpdir(),'praxis-crm-http-')), socketPath = join(dir,'crm.sock');
  const server = app.listen(socketPath);
  await once(server,'listening');
  t.after(async () => {
    await new Promise(resolve => server.close(resolve));
    auth.close(); await f.close(); rmSync(dir,{recursive:true,force:true});
  });
  async function call(method,path,body,headers = session,expected = 200) {
    const url = new URL('/api/crm'+path,'http://127.0.0.1');
    const res = await new Promise((resolve,reject) => {
      const req = request({socketPath,method,path:url.pathname+url.search,headers:{'content-type':'application/json',...headers}},resolve);
      req.on('error',reject);
      req.end(body === undefined ? undefined : JSON.stringify(body));
    });
    const chunks = [];
    for await (const chunk of res) chunks.push(chunk);
    const json = JSON.parse(Buffer.concat(chunks));
    assert.equal(res.statusCode,expected,method+' '+path+' · '+(json.error ?? res.statusCode));
    return json;
  }
  return {...f,call,session,other,agent};
}
