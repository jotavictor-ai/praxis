import assert from 'node:assert/strict';
import { test } from 'node:test';
import { applyPraxisTheme, resetPraxisTheme } from './praxisTheme.js';
import { getShopItem } from './apiShared/shopCatalog.js';

function fakeRoot() {
  const vars = new Map();
  return {
    dataset: {},
    style: {
      setProperty(k, v) { vars.set(k, v); },
      getPropertyValue(k) { return vars.get(k) || ''; },
    },
  };
}

test('applyPraxisTheme troca as variáveis de cor do app conforme o tema equipado e volta ao padrão no reset', () => {
  const root = fakeRoot();
  const esmeralda = getShopItem('theme_esmeralda');
  applyPraxisTheme('theme_esmeralda', root);
  assert.equal(root.dataset.praxisTheme, 'theme_esmeralda');
  assert.equal(root.style.getPropertyValue('--primary'), esmeralda.cssVars['--primary']);
  assert.equal(root.style.getPropertyValue('--gold'), esmeralda.cssVars['--gold']);

  const ambar = getShopItem('theme_ambar');
  applyPraxisTheme('theme_ambar', root);
  assert.equal(root.dataset.praxisTheme, 'theme_ambar');
  assert.equal(root.style.getPropertyValue('--primary'), ambar.cssVars['--primary']);

  // Reset ou tema desconhecido volta para ouro padrão
  resetPraxisTheme(root);
  const ouro = getShopItem('theme_ouro');
  assert.equal(root.dataset.praxisTheme, 'theme_ouro');
  assert.equal(root.style.getPropertyValue('--primary'), ouro.cssVars['--primary']);
});
