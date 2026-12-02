import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
const read=name=>JSON.parse(fs.readFileSync(new URL(name,import.meta.url),'utf8'));
test('all 71 declared operations have an explicitly labelled observed fixture',()=>{
 // As operações business.* (fase 5B) ainda não existem no adaptador do Alfred, que fica fora do repo:
 // não há amostra observada para elas. A prova delas é a API de teste em alfred.contract.test.mjs.
 const ops=Object.keys(read('./alfred.json').catalog.operations).filter(name=>!name.startsWith('business.'));
 const fixtures=read('./alfred-behavior-fixtures.json').operations;
 assert.equal(fixtures.length,71);
 assert.deepEqual(fixtures.map(x=>x.operation).sort(),ops.sort());
 for(const row of fixtures){assert.match(row.scope,/mocked transport/);assert.ok(row.samples.some(x=>x.result.ok===true));for(const sample of row.samples)assert.ok(sample.test);}
});
test('write success and errors are represented without claiming cloud parity',()=>{
 const fixtures=read('./alfred-behavior-fixtures.json').operations;
 const payment=fixtures.find(x=>x.operation==='finance.bill.confirm_payment');
 assert.ok(payment.samples.some(x=>x.result.ok));
 const task=fixtures.find(x=>x.operation==='tasks.create');
 assert.ok(task.samples.some(x=>x.dry_run===false&&x.result.ok));
 assert.ok(task.samples.some(x=>x.result.ok===false));
});
