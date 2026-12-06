// Um leitor independente mantém o documento ocupado enquanto o pedido tenta confirmar a escrita.
// A liberação acompanha as tentativas reais do SDK, independentemente do relógio da máquina.
export async function comDocumentoEmDisputa(t, documento, tentativasBloqueadas, pedido) {
  const cliente = documento.firestore;
  const executar = cliente.runTransaction.bind(cliente);
  const adquiriu = Promise.withResolvers();
  const liberar = Promise.withResolvers();
  const leitor = executar(async (tx) => {
    await tx.get(documento);
    adquiriu.resolve();
    await liberar.promise;
  }, { maxAttempts: 1 });
  let observar, tentativas = 0;
  try {
    await Promise.race([adquiriu.promise, leitor]);
    observar = t.mock.method(cliente, 'runTransaction', (gravar, opcoes) => executar(async (tx) => {
      if (++tentativas > tentativasBloqueadas) {
        liberar.resolve();
        await leitor;
      }
      return gravar(tx);
    }, opcoes));
    return await pedido();
  } finally {
    observar?.mock.restore();
    liberar.resolve();
    await leitor;
    t.diagnostic(`Tentativas do pedido com o documento disputado: ${tentativas}`);
  }
}
