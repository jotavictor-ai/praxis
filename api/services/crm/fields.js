import { randomUUID } from 'node:crypto';
import { invalid, oneOf, optionalText, plainBody, rejectUnknown, requiredText } from '../business/rules.js';

export const stampId = () => randomUUID();
export const fold = text => String(text ?? '').normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase('pt-BR').trim();
export function phoneNumber(value) {
  if (typeof value !== 'string' || !/^[+\d\s().-]+$/.test(value)) return null;
  let digits = value.replace(/\D/g,'');
  if (digits.length === 10 || digits.length === 11) digits = '55' + digits;
  return /^55[1-9]\d[2-9]\d{7,8}$/.test(digits) ? '+' + digits : null;
}
function flag(value) {
  if (![true,false,0,1].includes(value)) throw invalid('invalid_flag','Escolha sim ou não.');
  return Number(value);
}
function tags(value) {
  if (value === null) return [];
  if (!Array.isArray(value) || value.some(t => typeof t !== 'string')) throw invalid('invalid_tags','Envie as etiquetas em uma lista.');
  const normalized = [...new Set(value.map(t => fold(t).replace(/\s+/g,' ')).filter(Boolean))];
  if (normalized.length > 12 || normalized.some(t => [...t].length > 30)) throw invalid('invalid_tags','Use até 12 etiquetas de até 30 caracteres cada.');
  return normalized;
}
const textFields = ['legal_name','city','state','district','email','portfolio','buyer_name','support_name','support_status','opella_status','caution_note','notes'];
export function accountFields(input) {
  const body = plainBody(input);
  rejectUnknown(body,['name','kind','cnpj','phone','in_portfolio','tags',...textFields]);
  const fields = {};
  for (const [key,value] of Object.entries(body)) {
    if (key === 'name') fields.name = requiredText(value,'name_required','Informe o nome da conta.');
    else if (key === 'kind') fields.kind = oneOf(value,['lead','cliente'],'invalid_kind','Tipo');
    else if (key === 'in_portfolio') fields.in_portfolio = flag(value);
    else if (key === 'tags') fields.tags_json = JSON.stringify(tags(value));
    else if (key === 'cnpj') {
      const raw = optionalText(value,key);
      fields.cnpj = raw?.replace(/[.\/\s-]/g,'') ?? null;
      if (raw && !/^\d{14}$/.test(fields.cnpj)) throw invalid('invalid_cnpj','Informe um CNPJ de 14 dígitos.');
    } else if (key === 'phone') {
      fields.phone = value === null ? null : phoneNumber(value);
      if (value !== null && !fields.phone) throw invalid('invalid_phone','Informe um telefone com DDD.');
    } else fields[key] = optionalText(value,key);
  }
  return fields;
}
export function newAccount(fields, at, extra = {}) {
  return { id:stampId(),...Object.fromEntries(textFields.map(f => [f,null])),cnpj:null,phone:null,kind:'lead',
    in_portfolio:0,tags_json:'[]',biz_client_id:null,next_action_title:null,next_action_due:null,
    source:'manual',source_ref:null,import_values_json:null,revision:0,created_date:at,updated_date:at,...fields,...extra };
}
export function contactFields(body) {
  rejectUnknown(plainBody(body),['name','phone','role','is_primary','blocked']);
  const fields = {};
  for (const [key,value] of Object.entries(body)) {
    if (key === 'phone') {
      fields.phone = phoneNumber(value);
      if (!fields.phone) throw invalid('invalid_phone','Informe um telefone com DDD.');
    } else if (key === 'is_primary' || key === 'blocked') fields[key] = flag(value);
    else fields[key] = optionalText(value,key);
  }
  return fields;
}
export const newContact = (account_id, fields, at) => ({id:stampId(),account_id,name:null,role:null,is_primary:0,blocked:0,
  source:'manual',source_ref:null,import_values_json:null,created_date:at,updated_date:at,...fields});
export const publicContact = ({import_values_json: _baseline,...row}) => row;
export const publicAccount = ({import_values_json: _baseline,tags_json,...row}) => ({...row,tags:JSON.parse(tags_json)});
export function eventRow(account_id, kind, summary, actor, at, payload = null) {
  return {id:stampId(),account_id,kind,summary,actor,created_at:at,payload_json:payload === null ? null : JSON.stringify(payload)};
}
