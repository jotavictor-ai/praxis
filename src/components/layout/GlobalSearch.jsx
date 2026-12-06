import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { ArrowUpRight, CheckCheck, FileText, Layers, Lightbulb, ListTodo, UsersRound } from 'lucide-react';
import { praxisApi } from '@/api/praxisClient';
import { itemHref } from '@/lib/urlDeepLinks';
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog';
import { Command, CommandInput, CommandItem, CommandList } from '@/components/ui/command';

const types = { task: ['Tarefa', ListTodo], habit: ['Hábito', CheckCheck], project: ['Frente', Layers], idea: ['Ideia', Lightbulb],
  crm_account: ['Conta CRM', UsersRound], content_card: ['Peça de Conteúdo', FileText] };

function SearchContents({ onChoose }) {
  const [input, setInput] = useState('');
  const term = input.trim();
  const [query, setQuery] = useState('');
  useEffect(() => {
    const timer = setTimeout(() => setQuery(term), 160);
    return () => clearTimeout(timer);
  }, [term]);
  const ready = [...term].length >= 2;
  const search = useQuery({
    queryKey: ['globalSearch', query], queryFn: ({ signal }) => praxisApi.search(query, signal),
    enabled: ready && query === term, retry: false, gcTime: 0,
  });
  const waiting = term !== query || search.isFetching;
  const results = ready && !waiting && !search.isError ? search.data?.results : null;
  let message;
  if (!ready) message = 'Digite pelo menos 2 caracteres.';
  else if (search.fetchStatus === 'paused' || search.isError) message = 'Não consegui buscar. Tente novamente.';
  else if (waiting) message = 'Buscando…';
  else if (!results?.length) message = 'Nenhum resultado para essa busca.';

  return (
    <Command shouldFilter={false} label="Busca global" className="rounded-2xl">
      <CommandInput value={input} onValueChange={setInput} aria-label="Buscar na Praxis" className="h-14 pr-8"
        placeholder="Buscar na Praxis" autoComplete="off" />
      <CommandList className="max-h-[min(55dvh,24rem)] p-2">
        {message && <p role="status" className="p-4 text-sm text-muted-foreground">{message}</p>}
        {results?.map(row => {
          const [label, Icon] = types[row.type];
          return <CommandItem key={row.type + row.id} value={row.type + ':' + row.id}
            className="min-h-12 cursor-pointer gap-3 rounded-xl px-3 data-[selected=true]:bg-primary/10 data-[selected=true]:text-foreground" onSelect={() => onChoose(row)}>
            <Icon aria-hidden className="text-primary" />
            <span className="min-w-0 flex-1"><span className="block break-words">{row.title}</span>
              <span className="block text-xs text-muted-foreground">{label}</span></span>
            <ArrowUpRight aria-hidden className="text-muted-foreground" />
          </CommandItem>;
        })}
      </CommandList>
    </Command>
  );
}

export default function GlobalSearch({ open, onOpenChange }) {
  const navigate = useNavigate();
  const destination = useRef(null);
  const origin = useRef(null);
  useEffect(() => {
    const shortcut = event => {
      if ((event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        onOpenChange(true);
      }
    };
    window.addEventListener('keydown', shortcut);
    return () => window.removeEventListener('keydown', shortcut);
  }, [onOpenChange]);
  return <Dialog open={open} onOpenChange={onOpenChange}>
    <DialogContent aria-describedby={undefined} className="top-[max(1rem,env(safe-area-inset-top))] sm:top-[18vh] w-[calc(100%-2rem)] -translate-y-0 gap-0 overflow-hidden rounded-2xl p-0 sm:max-w-xl sm:rounded-2xl"
      onOpenAutoFocus={() => { origin.current = document.activeElement; }}
      onCloseAutoFocus={event => {
        event.preventDefault();
        if (destination.current) {
          navigate(destination.current);
          destination.current = null;
        } else if (origin.current?.isConnected) {
          origin.current.focus({ preventScroll: true });
        }
        origin.current = null;
      }}>
      <DialogTitle className="sr-only">Busca global</DialogTitle>
      <SearchContents onChoose={row => { destination.current = itemHref(row); onOpenChange(false); }} />
    </DialogContent>
  </Dialog>;
}
