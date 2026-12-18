// Dados fictícios e textos curtos da vitrine honesta para contas Free e Pro.
// Nenhum dado real de nenhuma conta entra aqui.

export const SHOWCASE_PLANS_HREF = '/configuracoes#settings-assinatura';

export const BUSINESS_SHOWCASE_CONTENT = Object.freeze({
  conteudo: Object.freeze({
    id: 'conteudo',
    title: 'Conteúdo',
    kicker: 'Plano Business',
    exampleBadge: 'Exemplo',
    ctaLabel: 'Ver planos',
    sentences: Object.freeze([
      'Organize seus posts num calendário visual por mês no computador e por semana no celular.',
      'Arraste cada post entre dias e veja por cor o que está em ideia, gravação, publicação ou resultado.',
      'Peça ideias e roteiros à PraxIA como rascunho para aceitar ou descartar sem sobrescrever seu texto.',
    ]),
    samplePosts: Object.freeze([
      { day: 'Seg 08', title: 'Bastidores do estúdio', stage: 'postar', stageLabel: 'Postar', format: 'Reels' },
      { day: 'Qua 10', title: '3 dicas práticas para começar', stage: 'gravar', stageLabel: 'Gravar', format: 'Carrossel' },
      { day: 'Sex 12', title: 'História real de atendimento', stage: 'ideia', stageLabel: 'Ideia', format: 'Story' },
      { day: 'Sáb 13', title: 'Resumo dos resultados da semana', stage: 'resultado', stageLabel: 'Resultado', format: 'Post' },
    ]),
    sampleDraft: 'Gancho sugerido: "O que muda quando você organiza todos os posts da semana em 15 minutos."',
  }),
  negocios: Object.freeze({
    id: 'negocios',
    title: 'Negócios',
    kicker: 'Plano Business',
    exampleBadge: 'Exemplo',
    ctaLabel: 'Ver planos',
    sentences: Object.freeze([
      'Reúna clientes e propostas abertas, ganhas e perdidas numa tela visual e direta.',
      'Veja o que falta receber no mês, o que já caiu na conta e o que está atrasado sem planilhas.',
      'Defina sua meta do mês e acompanhe o progresso conforme você marca cada recebimento.',
    ]),
    sampleGoal: Object.freeze({
      receivedLabel: 'R$ 6.000,00',
      goalLabel: 'R$ 10.000,00',
      percent: 60,
      remainingLabel: 'Faltam R$ 4.000,00',
    }),
    sampleMetrics: Object.freeze([
      { label: 'A receber neste mês', value: 'R$ 3.500,00', note: '2 recebimentos previstos' },
      { label: 'Recebido no mês', value: 'R$ 6.000,00', note: '3 recebimentos baixados' },
      { label: 'Atrasado', value: 'R$ 800,00', note: '1 recebimento vencido' },
    ]),
    sampleProposals: Object.freeze([
      { label: 'Abertas', count: 3, value: 'R$ 7.200,00' },
      { label: 'Ganhas', count: 2, value: 'R$ 6.000,00' },
      { label: 'Perdidas', count: 1, value: 'R$ 1.500,00' },
    ]),
    sampleClients: Object.freeze([
      { name: 'Ateliê Serra', status: 'Ativo', detail: '2 propostas' },
      { name: 'Estúdio Norte', status: 'Ativo', detail: '1 proposta' },
      { name: 'Café Central', status: 'Em conversa', detail: '1 proposta' },
    ]),
  }),
});
