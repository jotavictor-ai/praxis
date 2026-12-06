import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { STAGES } from './business.js';
import { STAGE_COLORS, stageColor } from './businessStageColors.js';

const css = readFileSync(new URL('../index.css', import.meta.url), 'utf8');

function channelValues(name, source = css) {
  const value = source.match(new RegExp(`--${name}: ([^;]+);`))?.[1];
  assert.ok(value, `Token ausente: ${name}`);
  const alias = value.match(/^var\(--([\w-]+)\)$/);
  return alias ? channelValues(alias[1], source) : value.split(' ').map(parseFloat);
}

function luminance([h, saturation, lightness]) {
  const s = saturation / 100;
  const l = lightness / 100;
  const linear = (n) => {
    const k = (n + h / 30) % 12;
    const v = l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1));
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * linear(0) + 0.7152 * linear(8) + 0.0722 * linear(4);
}

test('os nove estágios têm token próprio e cor para estágio desconhecido', () => {
  assert.deepEqual(Object.keys(STAGE_COLORS), STAGES);
  for (const stage of STAGES) assert.equal(stageColor(stage), `hsl(var(--stage-${stage}))`);
  assert.match(stageColor(null), /muted-foreground/);
});

test('texto e marca de cada estágio alcançam contraste AA no fundo e nos cartões', () => {
  for (const stage of STAGES) {
    for (const surface of ['background', 'card', 'muted']) {
      const ratio = (luminance(channelValues(`stage-${stage}`)) + 0.05) / (luminance(channelValues(surface)) + 0.05);
      assert.ok(ratio >= 4.5, `${stage} sobre ${surface}: ${ratio.toFixed(2)}`);
    }
  }
});

test('texto secundário alcança AA nas superfícies secundárias dos dois temas', () => {
  for (const seletor of [':root', '.dark']) {
    const bloco = css.slice(css.indexOf(seletor + ' {')).split('}')[0];
    const contraste = (luminance(channelValues('muted-foreground', bloco)) + 0.05) / (luminance(channelValues('muted', bloco)) + 0.05);
    assert.ok(contraste >= 4.5, `${seletor} tem contraste ${contraste.toFixed(2)}`);
  }
});
