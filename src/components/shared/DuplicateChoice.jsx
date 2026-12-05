import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';

const Choice = createContext(null);
export const useDuplicateChoice = () => useContext(Choice);

export function DuplicateChoiceProvider({ children }) {
  const pending = useRef([]);
  const [current, setCurrent] = useState(null);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      pending.current.splice(0).forEach(item => item.resolve('cancel'));
    };
  }, []);

  const save = useCallback(async (write, data) => {
    try {
      return await write(data);
    } catch (error) {
      const existing = error.body?.existing;
      if (error.status !== 409 || !existing?.id || !alive.current) throw error;
      const decision = await new Promise(resolve => {
        pending.current.push({ resolve, existing, message: error.message });
        setCurrent(pending.current[0]);
      });
      if (decision === 'existing') return { ...existing, reused: true };
      if (decision === 'create') return write({ ...data, allow_duplicate: true });
      throw Object.assign(new Error('Criação cancelada.'), { dismissed: true });
    }
  }, []);

  const choose = decision => {
    const entry = pending.current.shift();
    setCurrent(pending.current[0] || null);
    entry?.resolve(decision);
  };

  return <Choice.Provider value={save}>
    {children}
    <Dialog open={Boolean(current)} onOpenChange={open => { if (!open) choose('cancel'); }}>
      <DialogContent className="w-[calc(100%-2rem)] rounded-2xl p-5 sm:max-w-md sm:rounded-2xl">
        <DialogHeader className="text-left">
          <DialogTitle className="pr-5 text-balance leading-snug">{current?.message}</DialogTitle>
          <DialogDescription className="break-words text-base">“{current?.existing.title}”</DialogDescription>
        </DialogHeader>
        <DialogFooter className="flex-col gap-2 sm:justify-start sm:space-x-0">
          <Button className="min-h-11 rounded-full" onClick={() => choose('existing')}>Usar o existente</Button>
          <Button variant="outline" className="min-h-11 rounded-full" onClick={() => choose('create')}>Criar mesmo assim</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  </Choice.Provider>;
}
