import { setTimeout as esperar } from 'node:timers/promises';
import { assertUserId } from '../../lib/tenantDb.js';
import { TransactionContentionError } from '../contract.js';
import { firestoreTasks } from './tasks.js';
import { firestoreWeeklyReviews } from './weeklyReviews.js';
import { firestorePurchases } from './purchases.js';
import { EXTRA_DOMAINS, checkDomains } from '../domains/index.js';

const ABORTED = 10;
const RECUOS_POR_DISPUTA_MS = [100, 200, 400];

/**
 * SDK injetado: importar este módulo não lê credencial nem abre rede.
 * `root` é escolhido pelo servidor (banco/namespace), nunca vem do corpo da requisição.
 */
export function createFirestoreDriver({ client, root = client, domains: extra = EXTRA_DOMAINS }) {
  if (!client || typeof client.runTransaction !== 'function' || typeof client.batch !== 'function' || !root || typeof root.collection !== 'function') {
    throw new TypeError('Firestore client and root required');
  }
  const userDoc = (owner) => root.collection('users').doc(assertUserId(owner));
  const domains = {
    tasks: (owner, tx) => firestoreTasks(userDoc(owner).collection('tasks'), tx),
    weeklyReviews: (owner, tx) => firestoreWeeklyReviews(userDoc(owner), tx, client),
    purchases: (owner, tx) => firestorePurchases(userDoc(owner), tx, client),
    ...Object.fromEntries(checkDomains(extra).map((domain) => [domain.name, (owner, tx) => domain.firestore(userDoc(owner), tx, client)])),
  };
  const driver = {
    kind: 'firestore',
    transaction: async (owner, callback) => {
      assertUserId(owner);
      const executar = (tx) => callback(Object.fromEntries(Object.entries(domains).map(([name, make]) => [name, make(owner, tx)])));
      // O SDK faz as cinco tentativas habituais. Só um aborto confirmado permite repetir
      // depois desse limite. Cada repetição relê a posição e prepara as escritas do zero.
      for (let extra = 0; ; extra += 1) {
        try {
          return await client.runTransaction(executar, { maxAttempts: extra === 0 ? 5 : 1 });
        } catch (erro) {
          if (erro?.code !== ABORTED) throw erro;
          const recuo = RECUOS_POR_DISPUTA_MS[extra];
          if (recuo === undefined) throw new TransactionContentionError(erro);
          await esperar(recuo * (1 + Math.random()));
        }
      }
    },
  };
  for (const [name, make] of Object.entries(domains)) driver[name] = (owner) => make(owner);
  return driver;
}
