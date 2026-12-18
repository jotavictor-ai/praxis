import assert from 'node:assert/strict';
import { test } from 'node:test';
import { resolveProfileDisplayName, resolveProfileTab, splitCollectionByCategory } from './profileDisplay.js';

test('resolveProfileDisplayName prefere apelido do ranking, depois nome da conta, nunca expõe e-mail', () => {
  assert.equal(
    resolveProfileDisplayName({
      rankingNickname: 'Jota',
      userSettings: { full_name: 'João Victor' },
      authUser: { display_name: 'João', username: 'joao@example.com' },
    }),
    'Jota',
  );
  assert.equal(
    resolveProfileDisplayName({
      rankingNickname: null,
      userSettings: { full_name: 'Ana Silva' },
      authUser: { username: 'ana@example.com' },
    }),
    'Ana Silva',
  );
  assert.equal(
    resolveProfileDisplayName({
      rankingNickname: null,
      userSettings: { full_name: 'pessoa@email.com' },
      authUser: { display_name: 'pessoa@email.com', username: 'pessoa@email.com' },
    }),
    'Você',
  );
});

test('splitCollectionByCategory agrupa apenas itens possuídos por categoria na ordem do catálogo', () => {
  const groups = splitCollectionByCategory(['theme_ouro', 'theme_ambar', 'frame_none', 'frame_ouro_fino', 'cover_obsidian']);
  assert.deepEqual(groups.theme.map((i) => i.id), ['theme_ouro', 'theme_ambar']);
  assert.deepEqual(groups.frame.map((i) => i.id), ['frame_none', 'frame_ouro_fino']);
  assert.deepEqual(groups.cover.map((i) => i.id), ['cover_obsidian']);
});

test('resolveProfileTab lê ?aba= com fallback seguro para visao', () => {
  assert.equal(resolveProfileTab(''), 'visao');
  assert.equal(resolveProfileTab('?aba=loja'), 'loja');
  assert.equal(resolveProfileTab('?aba=ranking'), 'ranking');
  assert.equal(resolveProfileTab('?aba=invalida'), 'visao');
});
