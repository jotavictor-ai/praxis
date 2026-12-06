import express, { Router } from 'express';
import { createHash } from 'node:crypto';
import { asyncRoute } from '../lib/asyncRoute.js';
import { resolveActor } from '../services/business/actor.js';
import { authorize } from '../services/business/permissions.js';
import { BusinessError, invalid } from '../services/business/rules.js';
import { crmReads } from '../services/crm/read.js';
import { crmWrites } from '../services/crm/write.js';
import { crmImporter } from '../services/crm/import.js';

// O script envia os bytes do arquivo e o modo na query. O JSON direto também aceita dry_run no corpo.
export const crmImportParser = express.json({limit:'2mb',verify(req,_res,buffer) {
  req.crmFileHash = createHash('sha256').update(buffer).digest('hex');
}});
export function crmBodyError(err,_req,res,_next) {
  return res.status(err.status || 400).json({error:'invalid_import',message:err.status === 413 ? 'O arquivo excede 2 MB.' : 'Confira o formato do arquivo JSON.'});
}

export function createCrmRouter({storage,now = () => new Date()}) {
  const router = Router(), reads = crmReads(storage,now), writes = crmWrites(storage,now), importFile = crmImporter(storage,now);
  router.use((req,res,next) => {
    if (!req.praxisAuth) return res.status(401).json({error:'auth_required',message:'Entre na Praxis para abrir o CRM.'});
    if (['GET','HEAD','OPTIONS'].includes(req.method)) return next();
    req.crmActor = resolveActor(req);
    if (!req.crmActor) return res.status(400).json({error:'ACTOR_REQUIRED',message:'Informe o agente em X-Praxis-Actor.'});
    next();
  });
  const send = (run,status = 200) => asyncRoute(async (req,res) => {
    const result = await run(req);
    if (result === null) return res.status(404).json({error:'not_found',message:'Conta não encontrada.'});
    return res.status(status).json(result);
  });
  router.get('/counts',send(() => reads.counts()));
  router.get('/accounts',send(req => reads.accounts(req.query)));
  router.get('/accounts/:id',send(req => reads.get(req.params.id)));
  router.get('/radar',send(() => reads.radar()));
  router.get('/goals',send(req => reads.goals(req.query.months)));
  router.get('/summary',send(() => reads.summary()));
  router.post('/import',send(req => {
    authorize(req.crmActor,'crm.import');
    const mode = req.query.dry_run;
    if (mode !== undefined && !['true','false'].includes(mode)) throw invalid('invalid_mode','Use true ou false em dry_run.');
    return importFile(req.body,mode === undefined ? undefined : mode === 'true',req.crmFileHash);
  }));
  router.use((req,_res,next) => { authorize(req.crmActor,'crm.write'); next(); });
  router.post('/accounts',send(req => writes.create(req.body,req.crmActor),201));
  const account = method => send(req => writes[method](req.params.id,req.body ?? {},req.crmActor));
  router.patch('/accounts/:id',account('patch'));
  router.put('/accounts/:id/next-action',account('action'));
  router.post('/accounts/:id/next-action/done',account('done'));
  router.post('/accounts/:id/notes',account('note'));
  router.put('/accounts/:id/biz-client',account('link'));
  const contact = (method,status) => send(req => writes.contact(req.params.id,req.body ?? {},req.crmActor,method),status);
  router.post('/accounts/:id/contacts',contact('create',201));
  router.patch('/contacts/:id',contact('patch',200));
  router.delete('/contacts/:id',contact('remove',200));
  router.use((err,_req,res,_next) => {
    if (err instanceof BusinessError) return res.status(err.status).json({error:err.code,message:err.message,...err.extra});
    if (err.code === 'already_exists') return res.status(409).json({error:'already_exists',message:'Esse cadastro ou vínculo já existe.'});
    return res.status(500).json({error:'internal_error',message:'Não foi possível concluir. Tente novamente.'});
  });
  return router;
}
