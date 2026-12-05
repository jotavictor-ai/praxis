import React from 'react';
import PillTabs from '@/components/layout/PillTabs';
import { CalendarClock, Columns3, List } from 'lucide-react';
/** Valor interno "week" continua igual na URL (?lens=week); só o rótulo mudou. */
const LENS_OPTIONS = [
  { id: 'list', label: 'Lista', icon: List },
  { id: 'board', label: 'Quadro', icon: Columns3 },
  { id: 'week', label: 'Linha do tempo', icon: CalendarClock },
];

export default function TaskLensSwitch({ value, onChange, className }) {
  return <PillTabs label="Visão das tarefas" items={LENS_OPTIONS} value={value} onChange={onChange} className={className} />;
}
