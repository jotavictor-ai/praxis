import { TransactionContentionError } from '../storage/contract.js';
import { publicServerError } from './publicServerError.js';

/**
 * Último tratador da cadeia do Express. Sem ele, um erro que chega ao fim (JSON malformado, corpo grande
 * demais, exceção de rota) cai na página HTML padrão do Express, que mostra a pilha com caminhos do
 * servidor quando NODE_ENV não é "production" (caso da API na VPS). Aqui todo erro vira JSON curto: 5xx
 * passa pelo mesmo filtro das rotas (publicServerError), que só deixa sair as mensagens antigas que os
 * clientes reconhecem; o detalhe fica no log do servidor.
 */
export function finalErrorHandler(err, req, res, next) {
  if (res.headersSent) return next(err);
  if (err instanceof TransactionContentionError) return res.status(err.status).json({ error: err.message, code: err.code });
  const raw = Number(err?.status ?? err?.statusCode);
  const status = raw >= 400 && raw < 600 ? raw : 500;
  if (status >= 500) {
    console.error('[praxis-api] erro sem tratamento em', req.method, req.path, err);
    return res.status(status).json(publicServerError(err));
  }
  return res.status(status).json({ error: status === 413 ? 'Requisição grande demais.' : 'Requisição inválida.' });
}
