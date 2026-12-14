export const INTEREST_OPTIONS = [
  { id: 'rotina', label: 'Rotina' },
  { id: 'trabalho', label: 'Trabalho' },
  { id: 'dinheiro', label: 'Dinheiro' },
  { id: 'estudos', label: 'Estudos' },
  { id: 'negocio', label: 'Negócio' },
];

export const ACCESS_REQUEST_MESSAGES = {
  invalid_name: 'Escreva seu nome, com 2 letras ou mais.',
  invalid_contact: 'Deixe um e-mail ou WhatsApp para a gente responder.',
  requests_busy: 'Muitos pedidos agora. Tente de novo em alguns minutos.',
  requests_full: 'A fila de convites está cheia. Tente de novo em alguns dias.',
  requests_disabled: 'Os pedidos de convite estão fechados agora.',
  network: 'Não deu para enviar agora. Tente de novo.',
};

export const ACCEPT_INVITE_MESSAGES = {
  username_taken: 'Esse usuário já existe. Tente outro.',
  invalid_username: 'Use de 3 a 32 letras minúsculas, números, ponto, hífen ou sublinhado.',
  weak_password: 'A senha precisa de pelo menos 10 caracteres.',
  weak_email_password: 'A senha precisa de pelo menos 8 caracteres.',
  invalid_email: 'Confira o formato do e-mail.',
  invalid_display_name: 'Escreva como quer ser chamado.',
  terms_required: 'Aceite os Termos de uso e a Política de privacidade para continuar.',
  invite_busy: 'Muitas tentativas. Espere alguns minutos.',
  network: 'Não deu para criar agora. Tente de novo.',
};

const USERNAME_RE = /^[a-z0-9._-]{3,32}$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function validateAccessRequest({ name, contact }) {
  const errors = {};
  const trimmedName = String(name || '').trim();
  const trimmedContact = String(contact || '').trim();
  if (trimmedName.length < 2 || trimmedName.length > 80) {
    errors.name = ACCESS_REQUEST_MESSAGES.invalid_name;
  }
  if (trimmedContact.length < 5 || trimmedContact.length > 120) {
    errors.contact = ACCESS_REQUEST_MESSAGES.invalid_contact;
  }
  return errors;
}

export function mapAccessRequestError(err) {
  const status = err?.status;
  const code = err?.body?.code;

  if (code === 'invalid_name') {
    return { field: 'name', message: ACCESS_REQUEST_MESSAGES.invalid_name };
  }
  if (code === 'invalid_contact') {
    return { field: 'contact', message: ACCESS_REQUEST_MESSAGES.invalid_contact };
  }
  if (status === 429 || code === 'requests_busy') {
    return { field: 'form', message: ACCESS_REQUEST_MESSAGES.requests_busy };
  }
  if (status === 503 || code === 'requests_full') {
    return { field: 'form', message: ACCESS_REQUEST_MESSAGES.requests_full };
  }
  if (status === 403 || code === 'requests_disabled') {
    return { field: 'form', message: ACCESS_REQUEST_MESSAGES.requests_disabled };
  }
  return { field: 'form', message: ACCESS_REQUEST_MESSAGES.network };
}

export function suggestUsername(name) {
  return String(name || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim()
    .replace(/\s+/g, '.')
    .replace(/[^a-z0-9._-]/g, '')
    .replace(/\.{2,}/g, '.')
    .replace(/^[._-]+|[._-]+$/g, '')
    .slice(0, 32);
}

export function validateAcceptInvite({ displayName, username, password }) {
  const errors = {};
  const trimmedName = String(displayName || '').trim();
  const normalizedUser = String(username || '').trim().toLowerCase();
  const pwd = String(password || '');

  if (trimmedName.length < 1 || trimmedName.length > 60) {
    errors.display_name = ACCEPT_INVITE_MESSAGES.invalid_display_name;
  }
  if (!USERNAME_RE.test(normalizedUser)) {
    errors.username = ACCEPT_INVITE_MESSAGES.invalid_username;
  }
  if (pwd.length < 10) {
    errors.password = ACCEPT_INVITE_MESSAGES.weak_password;
  }
  return errors;
}

export function validateAcceptInviteEmail({ displayName, email, password }) {
  const errors = {};
  const trimmedName = String(displayName || '').trim();
  const trimmedEmail = String(email || '').trim();
  const pwd = String(password || '');

  if (trimmedName.length > 60) {
    errors.display_name = ACCEPT_INVITE_MESSAGES.invalid_display_name;
  }
  if (!EMAIL_RE.test(trimmedEmail)) {
    errors.email = ACCEPT_INVITE_MESSAGES.invalid_email;
  }
  if (pwd.length < 8) {
    errors.email_password = ACCEPT_INVITE_MESSAGES.weak_email_password;
  }
  return errors;
}

export function mapAcceptInviteError(err) {
  const status = err?.status;
  const code = err?.body?.code;

  if (status === 404 || code === 'invite_invalid') {
    return { action: 'invalid_invite', field: 'form', message: '' };
  }
  if (status === 409 || code === 'username_taken') {
    return { action: 'error', field: 'username', message: ACCEPT_INVITE_MESSAGES.username_taken };
  }
  if (code === 'invalid_username') {
    return { action: 'error', field: 'username', message: ACCEPT_INVITE_MESSAGES.invalid_username };
  }
  if (code === 'weak_password') {
    return { action: 'error', field: 'password', message: ACCEPT_INVITE_MESSAGES.weak_password };
  }
  if (code === 'invalid_display_name') {
    return { action: 'error', field: 'display_name', message: ACCEPT_INVITE_MESSAGES.invalid_display_name };
  }
  if (code === 'terms_required') {
    return { action: 'error', field: 'form', message: ACCEPT_INVITE_MESSAGES.terms_required };
  }
  if (status === 429 || code === 'invite_busy') {
    return { action: 'error', field: 'form', message: ACCEPT_INVITE_MESSAGES.invite_busy };
  }
  return { action: 'error', field: 'form', message: ACCEPT_INVITE_MESSAGES.network };
}

export function formatInviteExpiry(isoString) {
  if (!isoString) return '';
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat('pt-BR', {
    timeZone: 'America/Fortaleza',
    day: '2-digit',
    month: '2-digit',
  }).format(date);
}
