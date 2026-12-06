import test from 'node:test';
import assert from 'node:assert/strict';
import { localDay, monthWindow, portfolioRead } from './crmFreshness.js';

const today = localDay(new Date('2027-01-01T02:59:59Z'));
const account = (id, extra = {}) => ({ id, name: id, in_portfolio: 1, ...extra });
const buy = (account_id, period, amount_cents, source = 'demanda') => ({ account_id, period, amount_cents, source });
const read = (accounts, purchases) => portfolioRead(accounts, purchases, today);
const coverage = [buy('Base','2026-11',0), buy('Base','2026-12',null,'faturado')];
const closed = [buy('Conta','2026-08',100), buy('Conta','2026-09',101)];
const together = (...purchases) => read([account('Conta'), account('Base')], [...coverage, ...purchases]);
const freshness = result => result.byAccount.get('Conta').freshness;

test('Fortaleza vira a janela e o papel das fontes às 03h UTC na passagem do ano', () => {
  const january = localDay(new Date('2027-01-01T03:00:00Z'));
  assert.equal(today, '2026-12-31');
  assert.equal(january, '2027-01-01');
  assert.deepEqual([monthWindow(today)[0], monthWindow(today).at(-1), monthWindow(today).length], ['2025-12','2026-12',13]);
  const accounts = [account('Conta'),account('Base')];
  const rows = [...coverage, ...closed, buy('Conta','2026-12',500,'faturado'), buy('Base','2026-12',null), buy('Base','2027-01',0,'faturado')];
  assert.equal(freshness(portfolioRead(accounts,rows,today)).last_purchase,'2026-12');
  assert.equal(freshness(portfolioRead(accounts,rows,january)).last_purchase,'2026-09');
  assert.equal(freshness(portfolioRead(accounts,rows,january)).months_since,4);
});

test('faturado de mês fechado não substitui demanda nem evita que a conta esfrie', () => {
  const r = together(...closed, buy('Conta','2026-11',900,'faturado'));
  assert.deepEqual(freshness(r),{state:'esfriou',last_purchase:'2026-09',months_since:3,buying_months:2,at_stake_cents:101});
  assert.equal(r.byAccount.get('Conta').history.at(-2).source,null);
  for (const value of [0, null, -1]) {
    const withDemand = together(...closed,buy('Conta','2026-11',900,'faturado'),buy('Conta','2026-11',value));
    assert.equal(freshness(withDemand).last_purchase,'2026-09');
  }
});

test('demanda no mês corrente não comprova compra mesmo quando o faturado está ausente, nulo, zerado ou negativo', () => {
  for (const billed of [undefined, null, 0, -30]) {
    const rows = [...closed, buy('Conta','2026-12',600)];
    if (billed !== undefined) rows.push(buy('Conta','2026-12',billed,'faturado'));
    const r = together(...rows);
    assert.equal(freshness(r).state,'esfriou');
    assert.equal(r.byAccount.get('Conta').history.at(-1).amount_cents,billed ?? null);
  }
  const r = together(buy('Conta','2026-12',0),buy('Conta','2026-12',9,'faturado'));
  assert.deepEqual(freshness(r),{state:'em_dia',last_purchase:'2026-12',months_since:0,buying_months:1,at_stake_cents:null});
});

test('ausência de demanda do último fechado suspende o Radar mesmo com faturado naquele mês', () => {
  const r = read([account('Conta')],[...closed,buy('Conta','2026-11',1,'faturado'),buy('Conta','2026-12',0,'faturado')]);
  assert.deepEqual(r.missing_months,['2026-11']);
  assert.deepEqual(r.radar,[]);
});

test('ausência de faturado corrente suspende o Radar mesmo com demanda no mês corrente', () => {
  const accounts = [account('Conta')];
  const r = read(accounts,[...closed,buy('Conta','2026-11',null),buy('Conta','2026-12',30)]);
  assert.deepEqual(r.missing_months,['2026-12']);
  assert.deepEqual(r.radar,[]);
  assert.deepEqual(read(accounts,closed).missing_months,['2026-11','2026-12']);
});

test('com a guarda pendente, contas frias, ocasionais e sem histórico aguardam dados e as em dia conservam o estado', () => {
  const accounts = ['Conta','Uma','Vazia','Atual'].map(id => account(id));
  const r = read(accounts,[...closed,buy('Uma','2026-09',100),buy('Atual','2026-12',10,'faturado')]);
  assert.deepEqual(accounts.map(a => r.byAccount.get(a.id).freshness.state),['aguardando_dado','aguardando_dado','aguardando_dado','em_dia']);
  const lastClosed = read(accounts,[...closed,buy('Atual','2026-11',10)]);
  assert.equal(lastClosed.byAccount.get('Atual').freshness.state,'em_dia');
  assert.equal(freshness(lastClosed).state,'aguardando_dado');
});

test('uma compra antiga é poucas_compras e nunca entra no Radar', () => {
  const r = together(buy('Conta','2026-10',800),buy('Conta','2026-10',1000,'faturado'));
  assert.equal(freshness(r).state,'poucas_compras');
  assert.equal(freshness(r).months_since,2);
  assert.deepEqual(r.radar,[]);
});

test('sem compra na janela é sem histórico quando a cobertura chegou', () => {
  const r = together(buy('Conta','2025-11',1000),buy('Conta','2027-01',300,'faturado'),buy('Conta','2026-12',-10,'faturado'));
  assert.deepEqual(freshness(r),{state:'sem_historico',last_purchase:null,months_since:null,buying_months:0,at_stake_cents:null});
  assert.equal(r.byAccount.get('Conta').history.length,13);
});

test('valor em jogo usa só os meses fechados de demanda positiva e arredonda ao centavo', () => {
  const r = together(...closed,buy('Conta','2026-10',-20),buy('Conta','2026-09',999,'faturado'),buy('Conta','2026-12',4000,'faturado'));
  assert.equal(freshness(r).at_stake_cents,101);
  assert.equal(freshness(r).buying_months,3);
  assert.equal(freshness(together(buy('Conta','2026-12',4000,'faturado'))).at_stake_cents,null);
});

test('a cobertura inclui as linhas externas e o Radar inclui somente contas da carteira atual', () => {
  const accounts = [account('Conta'), account('Fora',{in_portfolio:0})];
  const rows = [...closed,buy('Fora','2026-07',3000),buy('Fora','2026-09',4000),
    buy('Fora','2026-11',null),buy('Fora','2026-12',0,'faturado')];
  const r = read(accounts,rows);
  assert.deepEqual(r.missing_months,[]);
  assert.equal(r.byAccount.get('Fora').freshness.state,'esfriou');
  assert.deepEqual(r.radar.map(a => a.id),['Conta']);
});

test('Radar ordena por valor, distância e nome, exige duas compras e conserva quem tem retorno', () => {
  const accounts = ['Bia','Ana','Cris','Dani','Uma','Base'].map(name => account(name,{next_action_due:'2027-01-02'}));
  const rows = ['Bia','Ana','Cris','Dani'].flatMap(name => [
    buy(name,'2026-08',name === 'Dani' ? 1000 : 500), buy(name,name === 'Cris' ? '2026-10' : '2026-09',500),
  ]);
  const r = read(accounts,[...rows,buy('Uma','2026-06',9000),...coverage]);
  assert.deepEqual(r.radar.map(a => a.name),['Dani','Ana','Bia','Cris']);
  assert.equal(r.radar[0].next_action_due,'2027-01-02');
});

test('positivação é nula no mês sem faturado mesmo com demanda, e zero com faturado apenas externo', () => {
  const accounts = [account('Conta'),account('Fora',{in_portfolio:0})];
  const r = read(accounts,[buy('Conta','2026-11',99),buy('Fora','2026-12',10,'faturado')]);
  assert.deepEqual(r.positivity.at(-2),{period:'2026-11',purchased:null,total:1,percent:null});
  assert.deepEqual(r.positivity.at(-1),{period:'2026-12',purchased:0,total:1,percent:0});
  assert.equal(read([accounts[1]],[buy('Fora','2026-12',10,'faturado')]).positivity.at(-1).percent,null);
});

test('a série de positivação conta só faturado positivo da carteira também nos meses fechados', () => {
  const accounts = ['A','B','C','D'].map(id => account(id));
  const rows = ['2026-11','2026-12'].flatMap(period => [
    buy('A',period,0),buy('A',period,100,'faturado'),buy('B',period,500),buy('B',period,0,'faturado'),
    buy('C',period,30),buy('C',period,-3,'faturado'),buy('D',period,null,'faturado'),
  ]);
  const r = read(accounts,rows);
  for (const p of r.positivity.slice(-2)) assert.deepEqual(p,{period:p.period,purchased:1,total:4,percent:25});
});
