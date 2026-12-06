import { TransactionContentionError } from '../storage/contract.js';

/**
 * Último tratador da cadeia do Express. Sem ele, um erro que chega ao fim (JSON malformado, corpo grande
 * demais, exceção de rota) cai na página HTML padrão do Express, que mostra a pilha com caminhos do
 * servidor quando NODE_ENV não é "production" (caso da API na VPS). Aqui todo erro vira JSON curto,
 * e o detalhe fica só no log do servidor.
 */
export function finalErrorHandler(err, req, res, next) {
  if (res.headersSent) return next(err);
  if (err instanceof TransactionContentionError) return res.status(err.status).json({ error: err.message, code: err.code });
  const raw = Number(err?.status ?? err?.statusCode);
  const status = raw >= 400 && raw < 600 ? raw : 500;
  let error = 'Não foi possível concluir a solicitação.';
  if (status === 413) error = 'Requisição grande demais.';
  else if (status < 500) error = 'Requisição inválida.';
  if (status >= 500) console.error('[praxis-api] erro sem tratamento em', req.method, req.path, err);
  return res.status(status).json({ error });
}
