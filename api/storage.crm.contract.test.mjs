import test from 'node:test';
import assert from 'node:assert/strict';
import { crmFixture } from './test-support/crmFixture.mjs';

const stamp = '2026-09-02T12:00:00.000Z';
const contact = (id, account_id, phone) => ({
  id, account_id, phone, name:null, role:null, is_primary:0, blocked:1, source:'manual', source_ref:null,
  import_values_json:null, created_date:stamp, updated_date:stamp,
});
for (const kind of ['sqlite','firestore']) {
  test(kind + ': tipos, chaves compostas, troca de telefone, rollback e isolamento do CRM',
    {skip:kind === 'firestore' && !process.env.FIRESTORE_EMULATOR_HOST}, async t => {
      const f = crmFixture(kind); t.after(f.close);
      const s = f.storage;
      await assert.rejects(s.crmContacts.list(), {code:'tenant_scope_missing'});
      await f.as('teste-a', async () => {
        const a = contact('um','conta-a','+5585999990001');
        await s.crmContacts.create(a);
        await assert.rejects(s.crmContacts.create({...a,id:'outro'}), {code:'already_exists'});
        await s.crmContacts.create({...a,id:'dois',account_id:'conta-b'});
        await s.crmContacts.patch(a.id,{phone:'+5585999990002'});
        await s.crmContacts.create({...a,id:'tres'});
        await assert.rejects(s.crmContacts.patch('tres',{phone:'+5585999990002'}), {code:'already_exists'});
        assert.equal((await s.crmContacts.get('tres')).phone,a.phone);
        await s.crmContacts.remove('tres');
        await s.crmContacts.patch('um',{phone:a.phone});
        assert.deepEqual(await s.crmContacts.list({account_id:'conta-a'}),[a]);
        const reading = Promise.withResolvers(), release = Promise.withResolvers();
        const transaction = s.transaction(async tx => {
          await tx.crmContacts.get('um');
          reading.resolve();
          await release.promise;
        });
        await reading.promise;
        const queued = s.crmContacts.patch('um',{role:'Compras'});
        release.resolve();
        await transaction;
        assert.equal((await queued).role,'Compras');
        const buy = {id:'p',account_id:'conta-a',period:'2026-09',amount_cents:-19,source:'faturado',created_date:stamp};
        await s.crmPurchases.create(buy);
        await assert.rejects(s.crmPurchases.create({...buy,id:'p2'}), {code:'already_exists'});
        await assert.rejects(s.crmPurchases.patch('p',{amount_cents:1.5}), {code:'invalid_business_value'});
        await assert.rejects(s.transaction(async tx => {
          await tx.crmPurchases.get('p');
          await tx.crmPurchases.patch('p',{amount_cents:null});
          await tx.crmContacts.create({...a,id:'tambem'});
        }),{code:'already_exists'});
        assert.equal((await s.crmPurchases.get('p')).amount_cents,-19);
        assert.equal(typeof s.crmEvents.remove,'undefined');
      });
      assert.deepEqual(await f.as('teste-b',() => s.crmContacts.list()),[]);
    });
}
