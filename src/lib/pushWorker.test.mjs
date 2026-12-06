import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import fs from 'node:fs';

const origin = 'https://praxis.example.invalid';
function worker(windows = []) {
  const events = {}, shown = [], opened = [];
  const self = { location: { origin }, addEventListener: (name, fn) => { events[name] = fn; },
    registration: { showNotification: async (title, opts) => { shown.push({ title, ...opts }); } },
    clients: { matchAll: async () => windows, openWindow: async url => { opened.push(url); } } };
  vm.runInNewContext(fs.readFileSync(new URL('../../public/sw.js', import.meta.url), 'utf8'), { self, URL });
  async function emit(name, fields) {
    let promise;
    events[name]({ ...fields, waitUntil: task => { promise = task; } });
    await promise;
  }
  return { events, shown, opened, emit };
}

test('o worker só atende push e clique; mostra ícone, selo, tag e destino da Praxis', async () => {
  const w = worker();
  assert.deepEqual(Object.keys(w.events).sort(), ['notificationclick', 'push']);
  const payload = { title: 'Hora do hábito', body: 'Leitura (14:00)', tag: 'habito-leitura', url: '/' };
  await w.emit('push', { data: { json: () => payload } });
  assert.equal(w.shown[0].title, payload.title);
  assert.equal(w.shown[0].body, payload.body);
  assert.equal(w.shown[0].tag, payload.tag);
  assert.ok(w.shown[0].icon && w.shown[0].badge);
  assert.equal(new URL(w.shown[0].data.url, origin).href, origin + '/');
});

test('clique navega e foca uma janela da Praxis ou abre outra; destino externo volta a Hoje', async () => {
  let closed = 0, focused = 0, navigated;
  const win = { url: origin + '/configuracoes', navigate: async url => { navigated = url; return win; }, focus: () => { focused++; } };
  const w = worker([{ url: 'https://outra.example.invalid/' }, win]);
  const url = '/habitos-tarefas?tab=tasks&day=2026-12-05';
  const click = dest => ({ notification: { data: { url: dest }, close: () => { closed++; } } });
  await w.emit('notificationclick', click(url));
  assert.equal(navigated, origin + url);
  assert.equal(focused, 1);
  assert.equal(closed, 1);
  assert.equal(w.opened.length, 0);
  const empty = worker();
  await empty.emit('notificationclick', click('https://outra.example.invalid'));
  assert.deepEqual(empty.opened, [origin + '/']);
});
