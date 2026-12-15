/**
 * Máscara e validação local de CPF e CNPJ (dígitos verificadores).
 * Sem React e sem logs: o documento nunca é persistido localmente nem registrado.
 */

export function stripDocument(raw) {
  return String(raw ?? '').replace(/\D/g, '').slice(0, 14);
}

/** Formata progressivamente como CPF (até 11 dígitos) ou CNPJ (12 a 14 dígitos). */
export function formatCpfCnpj(raw) {
  const digits = stripDocument(raw);
  if (digits.length <= 11) {
    return digits
      .replace(/^(\d{3})(\d)/, '$1.$2')
      .replace(/^(\d{3})\.(\d{3})(\d)/, '$1.$2.$3')
      .replace(/\.(\d{3})(\d)/, '.$1-$2');
  }
  return digits
    .replace(/^(\d{2})(\d)/, '$1.$2')
    .replace(/^(\d{2})\.(\d{3})(\d)/, '$1.$2.$3')
    .replace(/\.(\d{3})(\d)/, '.$1/$2')
    .replace(/(\d{4})(\d)/, '$1-$2');
}

export function isValidCpf(raw) {
  const digits = stripDocument(raw);
  if (digits.length !== 11) return false;
  if (/^(\d)\1{10}$/.test(digits)) return false;

  let sum = 0;
  for (let i = 0; i < 9; i += 1) {
    sum += Number(digits[i]) * (10 - i);
  }
  let check = (sum * 10) % 11;
  if (check === 10) check = 0;
  if (check !== Number(digits[9])) return false;

  sum = 0;
  for (let i = 0; i < 10; i += 1) {
    sum += Number(digits[i]) * (11 - i);
  }
  check = (sum * 10) % 11;
  if (check === 10) check = 0;
  return check === Number(digits[10]);
}

export function isValidCnpj(raw) {
  const digits = stripDocument(raw);
  if (digits.length !== 14) return false;
  if (/^(\d)\1{13}$/.test(digits)) return false;

  const calc = (slice, weights) => {
    let total = 0;
    for (let i = 0; i < weights.length; i += 1) {
      total += Number(slice[i]) * weights[i];
    }
    const rem = total % 11;
    return rem < 2 ? 0 : 11 - rem;
  };

  const w1 = [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
  const w2 = [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
  const d1 = calc(digits.slice(0, 12), w1);
  if (d1 !== Number(digits[12])) return false;
  const d2 = calc(digits.slice(0, 13), w2);
  return d2 === Number(digits[13]);
}

export function validateCpfCnpj(raw) {
  const digits = stripDocument(raw);
  if (!digits) {
    return { valid: false, type: null, digits: '', error: 'Digite seu CPF ou CNPJ.' };
  }
  if (digits.length < 11) {
    return { valid: false, type: 'cpf', digits, error: 'CPF incompleto. Digite os 11 números.' };
  }
  if (digits.length === 11) {
    return isValidCpf(digits)
      ? { valid: true, type: 'cpf', digits, error: null }
      : { valid: false, type: 'cpf', digits, error: 'CPF inválido. Confira os números digitados.' };
  }
  if (digits.length < 14) {
    return { valid: false, type: 'cnpj', digits, error: 'CNPJ incompleto. Digite os 14 números.' };
  }
  return isValidCnpj(digits)
    ? { valid: true, type: 'cnpj', digits, error: null }
    : { valid: false, type: 'cnpj', digits, error: 'CNPJ inválido. Confira os números digitados.' };
}
