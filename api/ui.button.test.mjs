import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createServer } from 'vite';
import { fileURLToPath } from 'node:url';

test('variante de produto oferece pílula, foco visível e alvo mínimo de 44 px', async () => {
  globalThis.window = { self: {}, top: {} };
  const vite = await createServer({ root: fileURLToPath(new URL('..', import.meta.url)), server: { middlewareMode: true }, appType: 'custom' });
  try {
    const { buttonVariants } = await vite.ssrLoadModule('/src/components/ui/button.jsx');
    for (const size of ['default', 'sm', 'lg', 'icon']) {
      const classes = buttonVariants({ size, shape: 'pill' });
      assert.match(classes, /rounded-full/, `raio ${size}`);
      assert.match(classes, /min-h-11|h-11|h-12/, `altura ${size}`);
      assert.match(classes, /focus-visible:(?:outline|ring)-[2-9]/, `foco ${size}`);
    }
  } finally {
    await vite.close();
    delete globalThis.window;
  }
});

test('guia da raiz aponta para a tipografia normativa ativa', async () => {
  const root = await readFile(new URL('../DESIGN.md', import.meta.url), 'utf8');
  assert.match(root, /docs\/DESIGN\.md/);
  assert.match(root, /Bricolage Grotesque/);
  assert.match(root, /Geist Mono/);
  assert.doesNotMatch(root, /Space Grotesk|JetBrains Mono/);
});
