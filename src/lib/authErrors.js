// Mensagens em português para erros de autenticação (login externo e API da Praxis).
// Sem jargão técnico na tela (nunca citar Firebase, token, API ou códigos internos).

export const IDENTITY_NOT_LINKED_MESSAGE =
  'Essa conta Google ainda não tem uma Praxis. Se você recebeu convite, abra o link do convite. Se já usa a Praxis, entre com seu usuário e ligue o Google em Configurações › Conta.';

const FIREBASE_ERROR_MESSAGES = {
  'auth/popup-closed-by-user': 'A janela de login foi fechada antes de concluir.',
  'auth/cancelled-popup-request': 'A janela de login foi fechada antes de concluir.',
  'auth/popup-blocked': 'O navegador bloqueou a janela do Google. Libere pop-ups para este site e tente de novo.',
  'auth/weak-password': 'A senha é muito fraca. Escolha uma senha mais forte.',
  'auth/email-already-in-use': 'Esse e-mail já está em uso. Tente entrar ou escolha outro e-mail.',
  'auth/invalid-email': 'Confira o formato do e-mail.',
  'auth/missing-email': 'Informe seu e-mail.',
  'auth/missing-password': 'Informe sua senha.',
  'auth/user-not-found': 'E-mail ou senha incorretos. Confira os dois e tente de novo.',
  'auth/wrong-password': 'E-mail ou senha incorretos. Confira os dois e tente de novo.',
  'auth/invalid-credential': 'E-mail ou senha incorretos. Confira os dois e tente de novo.',
  'auth/invalid-login-credentials': 'E-mail ou senha incorretos. Confira os dois e tente de novo.',
  'auth/too-many-requests': 'Muitas tentativas seguidas. Espere alguns minutos e tente de novo.',
  'auth/network-request-failed': 'Sem resposta da conexão. Confira sua internet e tente de novo.',
  'auth/requires-recent-login': 'Por segurança, confirme sua entrada de novo para continuar.',
  'auth/account-exists-with-different-credential': 'Esse e-mail já está ligado a outra forma de entrada.',
  'auth/user-disabled': 'Essa conta está desativada.',
  'auth/operation-not-allowed': 'Essa forma de entrada não está liberada agora.',
  'auth/unauthorized-domain': 'Este endereço não está autorizado para essa forma de entrada.',
};

const AUTH_API_ERROR_MESSAGES = {
  identity_not_linked: IDENTITY_NOT_LINKED_MESSAGE,
  email_unverified: 'Seu e-mail ainda não foi confirmado. Abra o link que enviamos para a sua caixa de entrada.',
  signup_closed: 'Novas contas estão fechadas no momento.',
  firebase_disabled: 'Essa forma de entrada não está ativa agora.',
  firebase_unavailable: 'Não foi possível confirmar sua entrada agora. Tente de novo em instantes.',
  rate_limited: 'Muitas tentativas seguidas. Espere alguns minutos e tente de novo.',
  invalid_token: 'Não foi possível confirmar sua entrada. Tente de novo.',
  account_unavailable: 'Essa conta não está disponível para entrada.',
  provider_not_allowed: 'Essa forma de entrada não é aceita aqui. Use Google ou e-mail e senha.',
  terms_required: 'Você precisa aceitar os Termos de uso e a Política de privacidade para continuar.',
  terms_version_mismatch: 'Os termos foram atualizados. Recarregue a página e aceite a versão atual.',
  reauth_required: 'Confirme sua entrada no Google de novo para continuar.',
  reauth_failed: 'Senha incorreta ou confirmação inválida. Confira e tente de novo.',
  identity_in_use: 'Essa conta Google já está ligada a outra conta na Praxis.',
  already_linked: 'Sua conta já está ligada ao Google.',
  not_linked: 'Nenhuma conta Google está ligada a esta conta.',
  last_login_method: 'Essa é a única forma de entrar na sua conta e não pode ser removida.',
  owner_cannot_delete: 'A conta principal não pode ser excluída por aqui.',
  demo_account: 'Essa opção não está disponível na conta de demonstração.',
  confirm_required: 'Digite EXCLUIR em letras maiúsculas para confirmar.',
  needs_session: 'Entre novamente no navegador para usar esta opção.',
  invite_invalid: 'Esse convite não vale mais.',
  invite_busy: 'Muitas tentativas. Espere alguns minutos e tente de novo.',
};

/** Traduz erro do provedor externo de autenticação para mensagem simples em português. */
export function mapFirebaseAuthError(err) {
  const code = String(err?.code || '');
  if (code && FIREBASE_ERROR_MESSAGES[code]) {
    return FIREBASE_ERROR_MESSAGES[code];
  }
  if (err?.kind === 'offline' || err?.kind === 'network') {
    return FIREBASE_ERROR_MESSAGES['auth/network-request-failed'];
  }
  return 'Não foi possível concluir agora. Tente de novo.';
}

/** Traduz erro devolvido pelas rotas /api/auth/* (seções 5, 8 e 12 do contrato). */
export function mapAuthApiError(err, { context = 'login' } = {}) {
  const code = String(err?.body?.code || '');
  const status = err?.status;

  if (code === 'reauth_failed' && context === 'password_reauth') {
    return {
      code,
      message: 'Senha incorreta. Confira e tente de novo.',
      canResendVerification: false,
    };
  }
  if (code && AUTH_API_ERROR_MESSAGES[code]) {
    return {
      code,
      message: AUTH_API_ERROR_MESSAGES[code],
      canResendVerification: code === 'email_unverified',
    };
  }
  if (status === 429) {
    return {
      code: code || 'rate_limited',
      message: AUTH_API_ERROR_MESSAGES.rate_limited,
      canResendVerification: false,
    };
  }
  if (status === 503) {
    return {
      code: code || 'firebase_disabled',
      message: AUTH_API_ERROR_MESSAGES.firebase_disabled,
      canResendVerification: false,
    };
  }
  if (err?.code && String(err.code).startsWith('auth/')) {
    return {
      code: String(err.code),
      message: mapFirebaseAuthError(err),
      canResendVerification: false,
    };
  }
  if (err?.kind === 'offline' || err?.kind === 'network') {
    return {
      code: 'network',
      message: FIREBASE_ERROR_MESSAGES['auth/network-request-failed'],
      canResendVerification: false,
    };
  }
  return {
    code: code || 'unknown',
    message: 'Não foi possível concluir agora. Tente de novo.',
    canResendVerification: false,
  };
}
