/**
 * Catálogo das 16 ferramentas da V1 do servidor MCP (FROZEN §8).
 * Fonte única para nomes, descrições, escopos, classificação leitura/escrita e regras de acesso.
 */
import { z } from 'zod';

const EMPTY_STRICT_SCHEMA = z.object({}).strict();

export const TOOL_DEFINITIONS = Object.freeze([
  // 10 leituras
  {
    name: 'praxis.today.summary',
    description: 'Mostra o dia: tarefas de hoje e atrasadas, hábitos que ainda faltam e o foco do dia.',
    scope: 'routine:read',
    kind: 'read',
    ownerOnly: false,
    idempotent: false,
  },
  {
    name: 'praxis.tasks.list',
    description: 'Lista tarefas por data, status ou categoria. Com atrasadas incluídas, devolve o retrato do dia.',
    scope: 'routine:read',
    kind: 'read',
    ownerOnly: false,
    idempotent: false,
  },
  {
    name: 'praxis.habits.list',
    description: 'Lista os hábitos com sequência, situação do dia e passos das rotinas.',
    scope: 'routine:read',
    kind: 'read',
    ownerOnly: false,
    idempotent: false,
  },
  {
    name: 'praxis.goals.list',
    description: 'Lista as metas com prazo, tipo e o andamento que a pessoa informou.',
    scope: 'routine:read',
    kind: 'read',
    ownerOnly: false,
    idempotent: false,
  },
  {
    name: 'praxis.projects.list',
    description: 'Lista as frentes de trabalho com coluna, foco e próximo passo.',
    scope: 'routine:read',
    kind: 'read',
    ownerOnly: false,
    idempotent: false,
  },
  {
    name: 'praxis.review.summary',
    description: 'Resume a semana ou o mês por blocos (hábitos, foco, tarefas, bem-estar, XP, metas), sem inventar zero.',
    scope: 'routine:read',
    kind: 'read',
    ownerOnly: false,
    idempotent: false,
  },
  {
    name: 'praxis.finance.overview',
    description: 'Mostra o retrato financeiro: caixa, quanto dá para gastar até o salário, faturas, dívidas e se os dados do banco estão em dia.',
    scope: 'finance:read',
    kind: 'read',
    ownerOnly: false,
    idempotent: false,
  },
  {
    name: 'praxis.business.overview',
    description: 'Mostra clientes, produtos próprios, oportunidades por etapa e follow-ups atrasados.',
    scope: 'business:read',
    kind: 'read',
    ownerOnly: false,
    idempotent: false,
  },
  {
    name: 'praxis.crm.radar',
    description: 'Mostra as contas da carteira que esfriaram, o que está em jogo e as metas do mês.',
    scope: 'crm:read',
    kind: 'read',
    ownerOnly: false,
    idempotent: false,
  },
  {
    name: 'praxis.governance.status',
    description: 'Mostra as aprovações de conteúdo pendentes e a atividade recente da conta.',
    scope: 'governance:read',
    kind: 'read',
    ownerOnly: true,
    idempotent: false,
  },

  // 6 escritas
  {
    name: 'praxis.tasks.create',
    description: 'Cria uma tarefa, com data, hora e prioridade opcionais. Tarefa aberta repetida no mesmo dia devolve a que já existe.',
    scope: 'routine:write',
    kind: 'write',
    ownerOnly: false,
    idempotent: true,
  },
  {
    name: 'praxis.tasks.set_status',
    description: 'Conclui, reabre ou adia para amanhã ("não hoje") uma tarefa.',
    scope: 'routine:write',
    kind: 'write',
    ownerOnly: false,
    idempotent: false,
  },
  {
    name: 'praxis.habits.log',
    description: 'Marca um hábito como feito ou "não rolou" num dia, com quantidade e motivo opcionais. Rotina com passos (kind compound) se marca passo a passo, pelo id de cada item em children. Hábito do tipo since conta dias e não aceita marcação diária.',
    scope: 'routine:write',
    kind: 'write',
    ownerOnly: false,
    idempotent: false,
  },
  {
    name: 'praxis.captures.add_text',
    description: 'Guarda um texto rápido na caixa de capturas, para a pessoa revisar no app.',
    scope: 'routine:write',
    kind: 'write',
    ownerOnly: false,
    idempotent: true,
  },
  {
    name: 'praxis.purchases.add',
    description: 'Adiciona um item à lista de compras, com prazo, observação, preço estimado e link.',
    scope: 'routine:write',
    kind: 'write',
    ownerOnly: false,
    idempotent: true,
  },
  {
    name: 'praxis.business.events.create',
    description: 'Registra uma nota, entrega ou decisão num cliente ou negócio.',
    scope: 'business:write',
    kind: 'write',
    ownerOnly: false,
    idempotent: true,
  },
]);

export function buildDefaultTools(overrides = {}) {
  return TOOL_DEFINITIONS.map((def) => {
    const impl = overrides[def.name];
    return {
      ...def,
      inputSchema: impl?.inputSchema ?? EMPTY_STRICT_SCHEMA,
      handler: impl?.handler ?? (async () => ({
        content: [{
          type: 'text',
          text: JSON.stringify({ error: { code: 'not_implemented', message: `Ferramenta ${def.name} ainda não implementada.`, retryable: false } }),
        }],
        isError: true,
      })),
    };
  });
}
