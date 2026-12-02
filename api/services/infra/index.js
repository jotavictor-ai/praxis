/**
 * Mission Control, fase 4A: infra (monitores e leituras enviadas pelo Argos) sobre a camada assíncrona.
 * A Praxis não monitora nada nem manda alerta: guarda o que o Argos envia e mostra a última leitura com
 * a idade dela.
 *
 * Autor (`actor`, decidido pela rota em `business/actor.js`): o envio aceita o Argos ou a sessão do João.
 */
import { BusinessError } from '../business/rules.js';
import { createInfraIngest } from './ingest.js';

const INGEST_ACTORS = Object.freeze(['argos', 'joao']);

export function createInfraService({ storage, now = () => new Date(), writeBudget } = {}) {
  if (!storage?.opsMonitors || !storage?.opsMonitorLinks || !storage?.opsReadings || !storage?.bizDeals || typeof storage.transaction !== 'function') {
    throw new TypeError('infra service requires storage');
  }
  const ingest = createInfraIngest({ storage, now, writeBudget });

  async function ingestArgos(body, actor) {
    if (!INGEST_ACTORS.includes(actor)) throw new BusinessError(403, 'actor_forbidden', 'Só o Argos ou a sessão do João enviam leituras de infra');
    return ingest.ingestArgos(body, actor);
  }

  return Object.freeze({ ingestArgos });
}
