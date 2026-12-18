// Uma coluna nova com nome de credencial já nasce fechada nos dois motores.
const sensitive = /senha|password|passwd|passphrase|hash|digest|token|chave|segredo|secret|session|sessao|sessoes|cookie|nonce|p256dh|push_?(?:subscription|assinatura)|assinaturas?_(?:de_)?push|(?:^|_)(?:(?:api)?keys?|auth|authorization|bearer|endpoint|credentials?)(?:_|$)/;

export function isSensitiveName(name) {
  const normalized = name.normalize('NFD').replace(/\p{M}/gu, '')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1_$2').replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .toLowerCase().replace(/[^a-z0-9]+/g, '_');
  return sensitive.test(normalized);
}

// Sessões de atividade e referências de catálogo são dados do dono.
const activityNames = new Set([
  'focus_sessions', 'workout_sessions', 'workout_session_exercises', 'workout_session_sets',
  'workout_session_exercises.session_id', 'workout_session_sets.session_id', 'workout_session_sets.session_exercise_id',
  'workout_exercises.equipment_key', 'biz_costs.key', 'ops_monitors.key', 'ops_monitors.parent_key',
]);

const privateColumns = new Set([
  'push_deliveries.devices_json', 'capture_queue.audio_path', 'capture_queue.error_message', 'transcriptions.audio_path',
]);

const controlTables = new Set([
  'praxis_users',
  'praxis_sessions',
  'praxis_invites',
  'praxis_access_requests',
  'praxis_oauth_clients',
  'praxis_oauth_requests',
  'praxis_oauth_codes',
  'praxis_oauth_tokens',
  'praxis_oauth_grants',
  'praxis_mcp_audit',
  'praxis_mcp_daily_writes',
  // Fase E: ranking da temporada vive no banco de controle (uma linha por conta que entrou).
  'praxis_ranking_entries',
  'praxis_identities',
  'praxis_account_deletions',
  'praxis_pending_purges',
  'praxis_devices',
  // Eventos de cobrança: fora da exportação da conta (ela exporta só o próprio resumo de plano).
  'praxis_billing_events',
  'praxis_pending_billing_cancels',
  // Medidor da PraxIA (Fase 5): fora da exportação genérica; a conta exporta só as próprias linhas (ai_usage).
  'praxis_ai_usage',
  // Pedidos de suporte (Fase G): tabela de controle; a conta exporta só os próprios pedidos (support_requests).
  'praxis_support_requests',
]);

export function exportableName(table, column) {
  // Cadastro global de identidades, convites, pedidos e mapa de assinaturas usadas em cada entrega de push.
  if (controlTables.has(table) || (isSensitiveName(table) && !activityNames.has(table))) return false;
  if (column === undefined) return true;
  if (privateColumns.has(table + '.' + column)) return false;
  return !isSensitiveName(column) || activityNames.has(table + '.' + column);
}
