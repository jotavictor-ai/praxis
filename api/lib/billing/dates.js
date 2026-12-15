/**
 * Datas de cobrança no fuso da Praxis (America/Fortaleza, UTC-3 o ano todo). Funções puras com relógio injetado.
 */
const TZ = 'America/Fortaleza';
const DAY_MS = 24 * 60 * 60 * 1000;
const formatter = new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' });

/** 'YYYY-MM-DD' do instante em Fortaleza. */
export function dateInFortaleza(ms) {
  return formatter.format(new Date(ms));
}

export const todayInFortaleza = (nowMs) => dateInFortaleza(nowMs);

/** Fim do dia (23:59:59.999) em Fortaleza, em ms. */
export function endOfDayFortaleza(ymd) {
  return Date.parse(`${ymd}T23:59:59.999-03:00`);
}

/** Início do dia (00:00) em Fortaleza, em ms. */
export function startOfDayFortaleza(ymd) {
  return Date.parse(`${ymd}T00:00:00.000-03:00`);
}

/** Soma meses a 'YYYY-MM-DD' prendendo no último dia do mês (31/01 + 1 mês = 28 ou 29/02). */
export function addMonths(ymd, months) {
  const [y, m, d] = ymd.split('-').map(Number);
  const total = (y * 12 + (m - 1)) + months;
  const year = Math.floor(total / 12);
  const month = total % 12;
  const last = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  const day = Math.min(d, last);
  return `${String(year).padStart(4, '0')}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

export const isYmd = (value) => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)
  && dateInFortaleza(startOfDayFortaleza(value) + DAY_MS / 2) === value;
