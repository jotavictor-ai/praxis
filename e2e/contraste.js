import { expect } from '@playwright/test';

// Para texto sobre superfícies de cor sólida, inclusive com fundo ou texto translúcidos.
export async function verificarContrasteAA(texto, minimo = 4.5) {
  await expect(texto).toBeVisible();
  const razao = await texto.evaluate(elemento => {
    function canais(cor) {
      const [r, g, b, a = 1] = cor.match(/[\d.]+/g).map(Number);
      return { rgb: [r, g, b], alfa: a };
    }
    function compor(frente, fundo) {
      return frente.rgb.map((canal, i) => canal * frente.alfa + fundo[i] * (1 - frente.alfa));
    }
    function luminancia(rgb) {
      const [r, g, b] = rgb.map(c => {
        const v = c / 255;
        return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    }
    const fundos = [];
    for (let atual = elemento; atual; atual = atual.parentElement) {
      const fundo = canais(getComputedStyle(atual).backgroundColor);
      fundos.push(fundo);
      if (fundo.alfa === 1) break;
    }
    const fundo = fundos.reduceRight((cor, camada) => compor(camada, cor), [255, 255, 255]);
    const tinta = compor(canais(getComputedStyle(elemento).color), fundo);
    const [menor, maior] = [luminancia(fundo), luminancia(tinta)].sort((a, b) => a - b);
    return (maior + 0.05) / (menor + 0.05);
  });
  expect(razao, 'contraste de texto sobre seu fundo').toBeGreaterThanOrEqual(minimo);
}
