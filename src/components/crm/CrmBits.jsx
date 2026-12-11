import React from 'react';
import { Button } from '@/components/ui/button';
import { SectionRead } from '@/components/shared/SectionRead';
import { StatusBadge } from '@/components/shared/StatusBadge';
import { buildSectionRead } from '@/lib/readState';
import { cn } from '@/lib/utils';

const currency = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
const monthFormat = new Intl.DateTimeFormat('pt-BR', { month: 'short', year: 'numeric', timeZone: 'UTC' });
const longMonth = new Intl.DateTimeFormat('pt-BR', { month: 'long', timeZone: 'UTC' });
export const money = (n) => (n == null ? 'Sem dado' : currency.format(n / 100));
export const percent = (n) => (n == null ? 'Sem dado' : n.toLocaleString('pt-BR', { maximumFractionDigits: 1 }) + '%');
export const monthName = (p) => (p ? monthFormat.format(new Date(p + '-15T12:00:00Z')).replace('. de ', '/').replace(' de ', '/') : 'Sem compra');
export const missingMonthNames = (periods) => periods.map((p) => longMonth.format(new Date(p + '-15T12:00:00Z'))).join(' e ');
export const coverageNotice = (periods) => 'Ainda não chegaram os dados de ' + missingMonthNames(periods) + '. O Radar volta quando chegarem.';
export const dayName = (day) => (day ? day.slice(0, 10).split('-').reverse().join('/') : '');
export const cnpjText = (cnpj) => cnpj?.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, '$1.$2.$3/$4-$5');
export const phoneText = (phone) => phone?.replace(/^\+55(\d{2})(\d{4,5})(\d{4})$/, '($1) $2-$3');
export const place = (a) => [a.city, a.state].filter(Boolean).join(', ') || 'Cidade sem registro';
export const states = {
  em_dia: 'Em dia',
  esfriou: 'Esfriou',
  poucas_compras: 'Poucas compras',
  aguardando_dado: 'Aguardando dados',
  sem_historico: 'Sem histórico',
};
const stateTones = { em_dia: 'success', esfriou: 'warning', aguardando_dado: 'info' };
export function FreshTag({ state }) {
  return <StatusBadge tone={stateTones[state] ?? 'neutral'} className="w-fit">{states[state]}</StatusBadge>;
}
export function SmallButton({ children, className, ...props }) {
  return <Button type="button" variant="outline" className={cn('praxis-touch-target min-h-11 rounded-full px-4', className)} {...props}>{children}</Button>;
}
export function Read({ query, queries = [query], what, children }) {
  return <SectionRead read={buildSectionRead(queries)} what={what}>{children}</SectionRead>;
}
export function ActionsDue({ account }) {
  if (!account.next_action_title) return <span className="text-sm text-muted-foreground">Sem ação marcada</span>;
  return (
    <div className="min-w-0 text-sm">
      <p className="break-words">{account.next_action_title}</p>
      <div className="mt-0.5 flex flex-wrap items-center gap-1.5">
        <span className="text-xs tabular-nums text-muted-foreground">{dayName(account.next_action_due)}</span>
        {account.action_status === 'vencida' && <StatusBadge tone="danger">Vencida</StatusBadge>}
      </div>
    </div>
  );
}
