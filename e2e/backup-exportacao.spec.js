import { test, expect } from '@playwright/test';
import fs from 'node:fs/promises';
import { latestRelease } from '../src/data/changelog.js';

test.skip(process.env.PRAXIS_E2E_LOCAL_STACK !== '1', 'Usa somente contas da pilha local descartável.');

test('a exportação exige sessão e cada dono recebe apenas os dados da própria conta', async ({ request }) => {
  expect((await request.get('/api/export')).status()).toBe(401);
  const login = await request.post('/api/auth/login', { data: { password: process.env.PRAXIS_E2E_PASSWORD } });
  expect(login.ok()).toBe(true);
  const chave = process.env.PRAXIS_E2E_API_KEY;
  for (const headers of [{ Authorization: 'Bearer ' + chave }, { 'x-forja-key': chave, 'X-Praxis-Actor': 'joao' }]) {
    expect((await request.get('/api/export', { headers })).status()).toBe(403);
  }
  const titulo = 'Exclusiva do dono do ensaio de exportação';
  expect((await request.post('/api/tasks', { data: { title: titulo } })).ok()).toBe(true);
  const resposta = await request.get('/api/export');
  expect(resposta.status()).toBe(200);
  expect(resposta.headers()['cache-control']).toContain('no-store');
  const arquivo = await resposta.json();
  expect(arquivo.format_version).toBe(1);
  expect(arquivo.owner).toBe('legacy');
  expect(Number.isFinite(Date.parse(arquivo.exported_at))).toBe(true);
  expect(resposta.headers()['content-disposition']).toContain('praxis-export-' + arquivo.exported_at.slice(0, 10) + '.json');
  expect(arquivo.tables.tasks.some(tarefa => tarefa.title === titulo)).toBe(true);
  expect(Object.hasOwn(arquivo.tables, 'praxis_sessions')).toBe(false);
  expect(Object.hasOwn(arquivo.tables, 'praxis_users')).toBe(false);
  expect(Object.hasOwn(arquivo.tables, 'push_subscriptions')).toBe(false);

  const segunda = await request.post('/api/auth/login', {
    data: { username: process.env.PRAXIS_E2E_USER2, password: process.env.PRAXIS_E2E_PASSWORD2 },
  });
  expect(segunda.ok()).toBe(true);
  const visita = await request.get('/api/export?owner=legacy', { headers: { 'X-Praxis-Actor': 'joao' } });
  expect(visita.status()).toBe(200);
  const dados = await visita.json();
  expect(dados.owner).toBe((await segunda.json()).user.id);
  expect(dados.tables.tasks.some(tarefa => tarefa.title === titulo)).toBe(false);
});

async function abrirConfiguracoes(page) {
  const login = await page.request.post('/api/auth/login', { data: { password: process.env.PRAXIS_E2E_PASSWORD } });
  expect(login.ok()).toBe(true);
  await page.addInitScript(id => localStorage.setItem('praxis:last-seen-release', id), latestRelease.id);
  await page.goto('/configuracoes');
}

for (const [caso, registro, texto] of [
  ['verificado', { verified: true }, 'Backup verificado'],
  ['antigo', {}, 'Backup sem verificação'],
  ['com falha e atrasado', { verified: false, reason: 'O arquivo gzip está corrompido.', stale: true }, 'Falha no backup'],
]) {
  test('Configurações mostra o backup ' + caso, async ({ page }) => {
    await page.route('**/api/ops/backup-meta', route => route.fulfill({ json: {
      daily_snapshots: 4, last: { at: '2026-12-04T03:15:00Z', daily: 'praxis-20261204_031500.db.gz', bytes: 1200, ...registro },
    } }));
    await abrirConfiguracoes(page);
    const card = page.getByRole('region', { name: 'Backup (servidor)' });
    await expect(card.getByText(texto, { exact: true })).toBeVisible({ timeout: 3000 });
    if (registro.stale) {
      await expect(card).toContainText('O arquivo gzip está corrompido.');
      await expect(card).toContainText('mais de 36 horas');
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  });
}

test('Configurações baixa o JSON da conta por teclado e informa o tamanho do arquivo', async ({ page }) => {
  await abrirConfiguracoes(page);
  const card = page.getByRole('region', { name: 'Exportar meus dados' });
  await expect(card).toContainText('dados pessoais e financeiros', { timeout: 3000 });
  const botao = card.getByRole('button', { name: 'Baixar cópia dos dados' });
  await botao.focus();
  const [download] = await Promise.all([page.waitForEvent('download'), page.keyboard.press('Enter')]);
  const bytes = await fs.readFile(await download.path());
  const doc = JSON.parse(bytes);
  expect(download.suggestedFilename()).toBe('praxis-export-' + doc.exported_at.slice(0, 10) + '.json');
  expect(doc.owner).toBe('legacy');
  expect(Array.isArray(doc.tables.finance_transactions)).toBe(true);
  const unidade = bytes.length >= 1024 * 1024 ? 'MB' : 'KB';
  const tamanho = (bytes.length / (unidade === 'MB' ? 1024 * 1024 : 1024)).toFixed(1).replace('.', ',');
  await expect(card.getByRole('status')).toContainText(tamanho + ' ' + unidade);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
});

test('a exportação mostra o preparo, permite tentar de novo e só anuncia o download quando o arquivo chega', async ({ page }) => {
  let liberar;
  const espera = new Promise(resolve => { liberar = resolve; });
  let falhar = true;
  await page.route('**/api/export', async route => {
    if (!falhar) return route.continue();
    await espera;
    return route.fulfill({ status: 503, json: { error: 'Falha de teste' } });
  });
  try {
    await abrirConfiguracoes(page);
    const card = page.getByRole('region', { name: 'Exportar meus dados' });
    const botao = card.getByRole('button', { name: 'Baixar cópia dos dados' });
    await expect(botao).toBeVisible({ timeout: 3000 });
    await botao.click();
    await expect(card.getByRole('button', { name: /Preparando/ })).toBeDisabled();
    liberar();
    await expect(card.getByRole('alert')).toContainText('Tente de novo');
    await expect(card).not.toContainText('Download iniciado');
    falhar = false;
    const [download] = await Promise.all([page.waitForEvent('download'), botao.click()]);
    expect(await download.failure()).toBeNull();
    await expect(card.getByRole('alert')).toHaveCount(0);
  } finally {
    liberar();
  }
});
