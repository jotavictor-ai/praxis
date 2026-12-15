/*
 * Últimas atualizações da Praxis, a mais nova primeiro.
 *
 * REGRA: toda publicação nova que o usuário percebe adiciona UMA release no TOPO deste array,
 * com id novo (data + apelido curto). O diálogo "Últimas atualizações" aparece uma vez para
 * quem ainda não viu esse id. Texto em PT-BR simples, sem jargão, no máximo 6 itens,
 * só o que muda para quem usa. O teste src/lib/changelog.test.mjs confere o formato.
 */
export const changelog = [
  {
    id: '2026-12-praxia-conversa',
    date: '2026-12-15',
    title: 'praxIA em conversa e conexões de IA',
    items: [
      'A praxIA virou conversa: pergunte do seu jeito ou peça para anotar. O que dá para responder com os seus dados vem na hora.',
      'Quando a praxIA vai mudar algo que já existe, como concluir uma tarefa, ela mostra um cartão e só faz depois que você confirma.',
      'Nova tela Conexões de IA, com o passo a passo para ligar o ChatGPT, o Claude e outras IAs na sua conta, e o botão para desligar.',
      'Um contador discreto mostra quantas conversas você já usou no dia.',
    ],
  },
  {
    id: '2026-12-primeiro-minuto',
    date: '2026-12-15',
    title: 'Primeiro minuto e planos',
    items: [
      'Conta nova começa com a praxIA: você escolhe o que quer organizar e como quer usar IA, e o menu já vem com a sua cara.',
      'Logo no começo, você escreve o que precisa fazer hoje, conclui a primeira e ganha os primeiros pontos.',
      'Configurações ganhou Assinatura: mostra o seu plano e compara Free, Pro e Business. No beta, tudo segue liberado.',
      'O que você escolhe mostrar no menu agora vale em todos os aparelhos da sua conta.',
      'Página inicial nova, com a praxIA organizando um dia de exemplo na sua frente e os planos explicados.',
    ],
  },
  {
    id: '2026-12-porta-de-entrada',
    date: '2026-12-11',
    title: 'Porta de entrada nova',
    items: [
      'Página inicial nova: mostra as telas de verdade do app e explica em poucas linhas o que ele faz.',
      'Quem visita pode experimentar sem cadastro, numa conta de exemplo só dela, com dados inventados, que some sozinha depois de algumas horas.',
      'Pedido de convite pela página inicial. Os pedidos chegam em Configurações, na seção Convites, onde você gera o link para mandar.',
      'Quem recebe o link cria o próprio acesso em um minuto.',
      'Conta nova começa com três passos rápidos: o que aparece no menu, até 3 hábitos e o que precisa sair hoje.',
      'A conta de exemplo ganhou um tour de 1 minuto pelas telas principais.',
    ],
  },
  {
    id: '2026-12-master-polish',
    date: '2026-12-11',
    title: 'Praxis de cara nova',
    items: [
      'Visual novo em todas as telas: preto, dourado e roxo para a praxIA e o Modo Foco.',
      'A praxIA ganhou um atalho no topo: abra as perguntas sem sair da tela em que você está.',
      'Em Configurações, escolha quais módulos aparecem no menu. Frentes sai do menu padrão e volta por lá quando quiser.',
      'Negócios e CRM dizem de onde vem cada número: data da última carga e aviso quando o quadro dos agentes não foi lido.',
      'Finanças: carteira em grade no computador e formulários para dívida, assinatura, orçamento e meta.',
      'Nova Central de Agentes em Configurações, com as áreas em que cada agente é conferido e as que ainda não são.',
    ],
  },
  {
    id: '2026-12-quadro-agentes',
    date: '2026-12-10',
    title: 'Quadro dos agentes em Negócios',
    items: [
      'Nova aba Quadro na área Negócios, somente leitura direto do quadro do Hermes.',
      'Veja a fila de aprovações e itens abertos, as entregas recentes e o volume dos últimos 7 dias por agente e por projeto.',
    ],
  },
  {
    id: '2026-12-revisao-do-periodo',
    date: '2026-12-06',
    title: 'Sua semana e seu mês em revisão',
    items: [
      'Em Revisar, escolha Semana ou Mês para comparar sua rotina e seu trabalho com o período anterior.',
      'Abra cada área para ver de onde vêm os números. Sua reflexão continua na aba Semana.',
    ],
  },
  {
    id: '2026-12-praxis-conteudo',
    date: '2026-12-06',
    title: 'Um quadro para acompanhar suas peças de conteúdo',
    items: [
      'Abra Conteúdo no menu para ver as peças de @jotav.fit e @jotav.sg, da ideia ao resultado.',
      'Na ficha, leia o roteiro, aprove a peça, peça ajuste ou registre o motivo da reprovação.',
      'Você pode criar uma tarefa de revisão com horário e registrar o link e o resultado depois que publicar.',
    ],
  },
  {
    id: '2026-12-praxis-backup-exportacao',
    date: '2026-12-06',
    title: 'Uma cópia dos seus dados',
    items: [
      'Em Configurações, baixe seus dados pessoais e financeiros em um arquivo JSON.',
      'Acompanhe a verificação do backup do servidor e veja se a última cópia passou de 36 horas.',
    ],
  },
  {
    id: '2026-12-praxis-crm-disparos',
    date: '2026-12-06',
    title: 'Campanhas do CRM em simulação',
    items: [
      'Em Disparos, escolha o público e confira o texto de cada conta antes de colocar a campanha na fila.',
      'A fila simula o ritmo e o limite de 200 por dia. Nenhuma mensagem sai pelo WhatsApp.',
      'A ficha reúne os disparos simulados e as respostas registradas.',
    ],
  },
  {
    id: '2026-12-praxis-crm',
    date: '2026-12-06',
    title: 'A carteira de clientes chegou à Praxis',
    items: [
      'O CRM reúne clientes, leads, contatos e próximos retornos.',
      'O Radar mostra quem esfriou e o valor médio das compras dessas contas.',
      'Em Metas, acompanhe quanto o setor realizou e quantas contas compraram no mês.',
    ],
  },
  {
    id: '2026-12-praxis-push',
    date: '2026-12-06',
    title: 'Lembretes da Praxis no seu aparelho',
    items: [
      'Em Configurações, ative os avisos de tarefas e hábitos com horário.',
      'Escolha quando receber os lembretes e em quais horários prefere silêncio.',
      'Se quiser, receba um resumo no fim do dia quando ainda houver algo em aberto.',
    ],
  },
  {
    id: '2026-12-praxis-negocios-visual',
    date: '2026-12-06',
    title: 'Gráficos nas cinco abas de Negócios',
    items: [
      'Veja os negócios por estágio, as mensalidades por cliente e há quanto tempo cada oportunidade está parada.',
      'Compare seis meses de recebimentos e custos e veja quanto sobra por negócio.',
      'Acompanhe os monitores por estado e consulte as leituras que o Argos enviou.',
    ],
  },
  {
    id: '2026-12-praxis-tipografia',
    date: '2026-12-06',
    title: 'Letra nova na Praxis',
    items: [
      'Os títulos e números ganharam destaque. No cronômetro do Foco, os dígitos ficam alinhados enquanto os segundos passam.',
    ],
  },
  {
    id: '2026-12-praxis-ia-quadro',
    date: '2026-12-05',
    title: 'Pergunte à Praxis IA sobre a sua rotina',
    items: [
      'A Praxis IA responde sobre sua semana, hábitos, tarefas adiadas e foco com os registros da sua conta.',
      'Tarefas lembra se você prefere lista, quadro ou linha do tempo.',
      'Ao criar um hábito ou uma tarefa repetida, você pode usar o item que já existe.',
      'Busque tarefas, hábitos, frentes e ideias com Ctrl+K ou pela lupa no celular.',
    ],
  },
  {
    id: '2026-12-sistema-visual',
    date: '2026-12-05',
    title: 'Um padrão para as abas da Praxis',
    items: [
      'Os títulos, botões e números seguem o mesmo padrão em cada aba.',
      'No celular, deslize pelas opções para trocar de aba.',
      'Listas vazias mostram o que você pode fazer a seguir.',
    ],
  },
  {
    id: '2026-12-sequencia',
    date: '2026-12-05',
    title: 'Sequência do dia e mapa do ano',
    items: [
      'A sequência aparece no topo. Toque nela para ver seus marcos.',
      'O Histórico ganhou um mapa do ano para hábitos, foco e bem-estar.',
      'O foco tem limite de 24 horas por dia.',
    ],
  },
  {
    id: '2026-12-02-negocios-receita',
    date: '2026-12-02',
    title: 'Negócios: receita recorrente e atividade',
    items: [
      'Produtos próprios sem mensalidade não escondem mais a receita dos contratos ativos.',
      'Ao consultar outro mês, A receber mostra a data de hoje para deixar claro de quando é o saldo em aberto.',
      'Suas alterações aparecem como Jota. O filtro de atividade inclui quem gravou antes da primeira página.',
    ],
  },
  {
    id: '2026-12-02-negocios-atividade',
    date: '2026-12-02',
    title: 'Negócios: quem mudou o quê',
    items: [
      'A visão geral ganhou o bloco Atividade, com as últimas mudanças feitas por você e pelos agentes.',
      'Dá para filtrar por agente e tocar no negócio para abrir o detalhe.',
      'Na aba Infra, o aviso do pior item fica recolhido em três linhas, com ver tudo.',
      'Ao sair da aba Dinheiro, o mês escolhido não fica mais preso no endereço.',
    ],
  },
  {
    id: '2026-12-01-negocios-dinheiro-infra',
    date: '2026-12-01',
    title: 'Negócios: abas Dinheiro e Infra',
    items: [
      'Dinheiro mostra recebido, receita recorrente, custos e resultado do mês, sem misturar negociado com recebido.',
      'Parcelas aparecem separadas em atrasadas, a receber e recebidas.',
      'Cada custo pode ser rateado entre negócios, e a margem de cada um aparece ao lado.',
      'Quando falta um número, a tela diz sem dado e o motivo, em vez de mostrar zero.',
      'Infra mostra a saúde de servidores, agentes e sites, e quais clientes cada falha afeta.',
      'Leitura antiga aparece como Sem leitura, nunca como tudo certo.',
    ],
  },
  {
    id: '2026-12-01-negocios',
    date: '2026-12-01',
    title: 'Negócios: clientes, projetos e oportunidades',
    items: [
      'Novo item Negócios no menu, logo depois de Frentes.',
      'Visão geral mostra cada cliente com seus negócios e os produtos próprios.',
      'Oportunidades ficam separadas por estágio: Potencial, Prospecção e Negociação.',
      'Negócio ligado a uma frente mostra o próximo passo dela.',
      'Abrir um negócio mostra escopo, combinado, links e a linha do tempo.',
      'Dinheiro e Infra aparecem como Sem leitura até os números começarem a chegar.',
    ],
  },
  {
    id: '2026-11-14-hoje-habitos-tarefas',
    date: '2026-11-14',
    title: 'Hoje, Hábitos e Tarefas mais curtos',
    items: [
      'A barra de baixo agora tem Hoje, Hábitos, Tarefas e Finanças. O resto continua no menu.',
      'No Hoje, a próxima tarefa e o primeiro hábito aparecem sem rolar a tela.',
      'Hábitos e Tarefas abrem direto na lista. Filtros e planejamento ficam em um botão.',
      'Hábito com quantidade só conta como feito quando bate a meta.',
      'Se algo não carregar, a tela avisa e oferece Tentar novamente, em vez de parecer vazia.',
      'O aviso de novidades espera você terminar o que está preenchendo.',
    ],
  },
  {
    id: '2026-11-13-check-do-dia',
    date: '2026-11-13',
    title: 'Concluir tarefa sem susto',
    items: [
      'Se a sessão terminar, a Praxis pede a senha uma vez, na mesma tela, e pergunta se você ainda quer concluir a tarefa.',
      'Sem conexão a tarefa não é marcada: aparece o aviso e nada fica concluído só na tela.',
      'Se a conexão cair no meio, a Praxis confere se salvou antes de avisar.',
      'Toque duplo conclui só a tarefa tocada, não a de baixo.',
      'Concluir vale inteiro: tarefa, pontos e próxima repetição juntos. A agenda sincroniza depois.',
    ],
  },
  {
    id: '2026-10-26-frentes',
    date: '2026-10-26',
    title: 'Frentes mais simples',
    items: [
      'Frentes agora em dois grupos: Dinheiro e Pessoal e estudo.',
      'Uma frente pode ficar dentro de outra. A de fora mostra quantas tem e se alguma está bloqueada.',
      'O detalhe da frente abre no próximo passo. Objetivo, bloqueio e links ficam em Mais.',
      'Quando o Sêneca não vê prioridade nova no dia, a tela diz isso com todas as letras.',
    ],
  },
  {
    id: '2026-10-15-hoje',
    date: '2026-10-15',
    title: 'O Hoje com suas ferramentas',
    items: [
      'O Hoje agora mostra suas ferramentas: finanças, foco, frentes, metas e revisão.',
      'Hábitos do dia viram uma linha de marcas que você toca para concluir.',
      'Semana com barras do que foi feito em cada dia.',
    ],
  },
  {
    id: '2026-10-15-evolucao',
    date: '2026-10-15',
    title: 'Praxis mais clara e mais rápida',
    items: [
      'O Hoje ficou mais curto: o que fazer agora, a trilha do dia com seus horários e os hábitos.',
      'Tarefa que ficou aberta de um dia anterior vira "não rolou" sozinha, sem pesar na lista.',
      'Desmarcar uma tarefa ou um hábito tira o XP que ele deu.',
      'Meta semanal de foco opcional, em Configurações ou no Foco.',
      'Telas carregam mais rápido e trocar de aba não pisca mais.',
      'Com "reduzir movimento" ligado no celular, a Praxis fica sem confete e sem animação.',
    ],
  },
];

export const latestRelease = changelog[0];
