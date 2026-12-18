export const STAGES = Object.freeze({
  ideia: 'Ideia', pauta: 'Pauta', roteiro: 'Roteiro', aprovacao: 'Aprovação',
  produzido: 'Produzido', publicado: 'Publicado', medido: 'Medido',
});
export const SIMPLE_STAGES = Object.freeze({
  ideia: 'Ideia',
  gravar: 'Gravar',
  postar: 'Postar',
  resultado: 'Resultado',
});
export const STAGE_TO_SIMPLE = Object.freeze({
  ideia: 'ideia',
  pauta: 'ideia',
  roteiro: 'gravar',
  aprovacao: 'gravar',
  produzido: 'gravar',
  publicado: 'postar',
  medido: 'resultado',
});
export const SIMPLE_TO_CANONICAL_STAGE = Object.freeze({
  ideia: 'ideia',
  gravar: 'roteiro',
  postar: 'publicado',
  resultado: 'medido',
});
export const SIMPLE_STAGE_TOKEN = Object.freeze({
  ideia: 'ideia',
  gravar: 'roteiro',
  postar: 'publicado',
  resultado: 'medido',
});
export function simpleStageOf(stage) {
  return STAGE_TO_SIMPLE[stage] || 'ideia';
}
export const PROFILES = Object.freeze(['jotav.fit', 'jotav.sg']);
export const FORMATS = Object.freeze({
  reels: 'Reels', carrossel: 'Carrossel', story: 'Story', post: 'Post', threads: 'Threads', tiktok: 'TikTok', outro: 'Outro',
});
export const ORIGINS = Object.freeze({
  radar: 'Radar da Íris', briefing: 'Briefing da semana', joao: 'Ideia do João', athena: 'Sugestão da Athena',
});
export const OWNERS = Object.freeze({ iris: 'Íris', athena: 'Athena', joao: 'João' });
export const METRICS = Object.freeze({
  alcance: 'Alcance', curtidas: 'Curtidas', comentarios: 'Comentários', salvamentos: 'Salvamentos',
  seguidores_no_periodo: 'Variação de seguidores',
});
