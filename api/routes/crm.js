import express, { Router } from 'express';
import { createHash } from 'node:crypto';
import { asyncRoute } from '../lib/asyncRoute.js';
import { resolveActor } from '../services/business/actor.js';
import { authorize } from '../services/business/permissions.js';
import { BusinessError, invalid } from '../services/business/rules.js';
import { crmReads } from '../services/crm/read.js';
import { crmWrites } from '../services/crm/write.js';
import { createCampaignService } from '../services/crm/campaigns.js';
import { createDispatchHealth } from '../services/crm/dispatchHealth.js';
import { crmInbound } from '../services/crm/inbound.js';
import { crmImporter } from '../services/crm/import.js';

// O script envia os bytes do arquivo e o modo na query. O JSON direto também aceita dry_run no corpo.
export const crmImportParser = express.json({limit:'2mb',verify(req,_res,buffer) {
  req.crmFileHash = createHash('sha256').update(buffer).digest('hex');
}});
export function crmBodyError(err,_req,res,_next) {
  return res.status(err.status || 400).json({error:'invalid_import',message:err.status === 413 ? 'O arquivo excede 2 MB.' : 'Confira o formato do arquivo JSON.'});
}

export function createCrmRouter({storage,now = () => new Date(),channel,onQueueChange = () => {},getLastClockRun = () => null}) {
  const router = Router(), reads = crmReads(storage,now), writes = crmWrites(storage,now), importFile = crmImporter(storage,now);
  const campaigns = createCampaignService({storage,now,channel}), inbound = crmInbound(storage,now);
  const dispatchHealth = createDispatchHealth({storage,now,getLastClockRun});
  router.use((req,res,next) => {
    if (!req.praxisAuth) return res.status(401).json({error:'auth_required',message:'Entre na Praxis para abrir o CRM.'});
    next();
  });
  const send = (run,status = 200) => asyncRoute(async (req,res) => {
    const result = await run(req);
    if (result === null) return res.status(404).json({error:'not_found',message:'Conta não encontrada.'});
    return res.status(status).json(result);
  });
  router.post('/inbound',send(req => {
    if (req.praxisAuth.type !== 'api_key' || !req.get('authorization')?.startsWith('Bearer ') || req.get('x-praxis-actor') !== 'whatsapp-control') {
      throw new BusinessError(403,'inbound_forbidden','O retorno exige a chave de API e o ator whatsapp-control.');
    }
    return inbound(req.body);
  }));
  router.use((req,res,next) => {
    if (['GET','HEAD','OPTIONS'].includes(req.method)) return next();
    req.crmActor = resolveActor(req);
    if (!req.crmActor) return res.status(400).json({error:'ACTOR_REQUIRED',message:'Informe o agente em X-Praxis-Actor.'});
    next();
  });
  router.get('/campaigns',send(req => campaigns.list(req.query)));
  router.get('/dispatch/health',send(() => dispatchHealth()));
  router.get('/campaigns/:id/preview',send(req => campaigns.previewFull(req.params.id)));
  router.get('/campaigns/:id',send(async req => {
    const result = await campaigns.get(req.params.id);
    if (!result) throw new BusinessError(404,'not_found','Campanha não encontrada.');
    return result;
  }));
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
    return importFile(req.body,mode === undefined ? undefined : mode === 'true',req.crmFileHash,req.crmActor || 'ana');
  }));
  router.use((req,_res,next) => { authorize(req.crmActor,'crm.write'); next(); });
  router.post('/campaigns',send(req => campaigns.create(req.body,req.crmActor),201));
  router.patch('/campaigns/:id',send(req => campaigns.edit(req.params.id,req.body)));
  router.post('/campaigns/preview',send(req => campaigns.preview(req.body)));
  router.post('/campaigns/:id/items/:itemId/reconcile',send(async req => {
    if (req.praxisAuth.type !== 'session') throw new BusinessError(403,'real_needs_session','Só o João, com a sessão aberta, reconcilia um envio incerto.');
    const result = await campaigns.reconcile(req.params.id,req.params.itemId,req.body,req.crmActor);
    onQueueChange();
    return result;
  }));
  for (const action of ['enqueue','pause','resume','cancel']) {
    router.post('/campaigns/:id/'+action,send(async req => {
      // Aprovação por campanha: envio real só começa ou volta com a sessão do João aberta, nunca por chave de agente.
      if (['enqueue','resume'].includes(action) && req.praxisAuth.type === 'api_key') {
        const current = await campaigns.get(req.params.id);
        if (current?.mode === 'real') throw new BusinessError(403,'real_needs_session','Só o João, com a sessão aberta, inicia ou retoma um envio real.');
      }
      const result = action === 'enqueue' ? await campaigns.enqueue(req.params.id,req.body) : await campaigns.control(req.params.id,action);
      onQueueChange();
      return result;
    }));
  }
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
