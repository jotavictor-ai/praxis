/**
 * QA Q1: a ligação do modo demo não pode falhar aberta. Sem isDemoScope, os três registradores
 * recusam montar as rotas (e o servidor nem sobe), em vez de tratar todo mundo como titular.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import { registerPraxiaRoutes } from './routes/insights.js';
import { registerParseVoiceRoutes } from './routes/parseVoice.js';
import { registerCaptureRoutes } from './routes/captures.js';

const insights = { ask: async () => ({}), avoidance: async () => ({}) };

test('registerPraxiaRoutes lança TypeError sem isDemoScope', () => {
  assert.throws(() => registerPraxiaRoutes(express(), { insights, getLocalDateString: () => '2026-12-11' }),
    { name: 'TypeError', message: /isDemoScope/ });
});

test('registerParseVoiceRoutes lança TypeError sem isDemoScope', () => {
  assert.throws(() => registerParseVoiceRoutes(express(), { getLocalDateString: () => '2026-12-11', addDaysLocal: () => '2026-12-12' }),
    { name: 'TypeError', message: /isDemoScope/ });
});

test('registerCaptureRoutes lança TypeError sem isDemoScope', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'praxis-scope-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  assert.throws(() => registerCaptureRoutes(express(), { apiDir: dir, uploadDir: dir }),
    { name: 'TypeError', message: /isDemoScope/ });
});

test('isDemoScope precisa ser função, não um valor qualquer', () => {
  assert.throws(() => registerPraxiaRoutes(express(), { insights, getLocalDateString: () => '2026-12-11', isDemoScope: false }),
    { name: 'TypeError', message: /isDemoScope/ });
});
