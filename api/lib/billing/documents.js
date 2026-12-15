/**
 * CPF/CNPJ pelos dígitos verificadores (FROZEN LF2/3 6.3). O documento só passa pelo pedido ao Asaas:
 * nunca é gravado no banco nem escrito em log.
 */
export function onlyDigits(value) {
  return typeof value === 'string' ? value.replace(/[.\-/\s]/g, '') : '';
}

function cpfOk(d) {
  if (!/^\d{11}$/.test(d) || /^(\d)\1{10}$/.test(d)) return false;
  for (const size of [9, 10]) {
    let sum = 0;
    for (let i = 0; i < size; i += 1) sum += Number(d[i]) * (size + 1 - i);
    const digit = ((sum * 10) % 11) % 10;
    if (digit !== Number(d[size])) return false;
  }
  return true;
}

function cnpjOk(d) {
  if (!/^\d{14}$/.test(d) || /^(\d)\1{13}$/.test(d)) return false;
  const weights = [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
  for (const size of [12, 13]) {
    let sum = 0;
    for (let i = 0; i < size; i += 1) sum += Number(d[i]) * weights[i + (13 - size)];
    const rest = sum % 11;
    const digit = rest < 2 ? 0 : 11 - rest;
    if (digit !== Number(d[size])) return false;
  }
  return true;
}

export function isValidDocument(value) {
  if (typeof value !== 'string') return false;
  if (!/^[\d.\-/\s]+$/.test(value)) return false;
  const d = onlyDigits(value);
  return d.length === 11 ? cpfOk(d) : d.length === 14 ? cnpjOk(d) : false;
}
