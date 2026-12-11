import { SectionRead } from '@/components/shared/SectionRead';
import { buildSectionRead } from '@/lib/readState';
import React from 'react';
import { useQuery } from '@tanstack/react-query';
import { praxisApi } from '@/api/praxisClient';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Link } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { PraxisEmptyState } from '@/components/layout/PraxisPage';
import { Badge } from '@/components/ui/badge';
import { Camera, Calendar } from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';
import { cn } from '@/lib/utils';
import { format, parseISO } from 'date-fns';

const priorityStyles = {
  high: 'bg-destructive/15 text-destructive border-destructive/20',
  medium: 'bg-domain-pink/15 text-foreground/90 border-domain-pink/25',
  low: 'bg-muted text-muted-foreground border-border',
};

const priorityLabels = {
  high: 'Alta',
  medium: 'Média',
  low: 'Baixa',
};

export default function UpcomingPosts() {
  const postsQuery = useQuery({
    queryKey: ['upcomingPosts'],
    queryFn: () => praxisApi.tasks.list({ category: 'jotav_fit', status: 'pending' }),
  });
  const { data: tasks = [] } = postsQuery;
  const read = buildSectionRead([postsQuery]);

  const upcoming = tasks
    .filter(t => t.date)
    .sort((a, b) => new Date(a.date) - new Date(b.date))
    .slice(0, 5);

  return (
    <Card className="border-domain-pink/25">
      <CardHeader className="pb-3">
        <div className="flex items-center gap-2">
          <Camera className="w-5 h-5 text-domain-pink" />
          <CardTitle>Próximos Posts</CardTitle>
        </div>
      </CardHeader>
      <CardContent className="space-y-2">
        <SectionRead read={read} what="os posts agendados">
        {upcoming.length === 0 ? (
          <PraxisEmptyState compact title="Nenhum post agendado"
            action={<Button asChild variant="outline" className="rounded-full"><Link to="/tarefas">Planejar tarefa</Link></Button>} />
        ) : (
          <AnimatePresence>
            {upcoming.map((task, i) => (
              <motion.div
                key={task.id}
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: i * 0.05 }}
                className="flex items-start gap-3 p-3 rounded-lg bg-domain-pink/10 hover:bg-domain-pink/15 transition-colors cursor-default"
              >
                <div className="flex flex-col items-center gap-0.5 min-w-[44px]">
                  <Calendar className="w-3 h-3 text-domain-pink" />
                  <span className="text-[11px] font-medium text-foreground/85">
                    {format(parseISO(task.date), 'dd/MM')}
                  </span>
                </div>
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-medium truncate">{task.title}</p>
                </div>
                <Badge
                  variant="outline"
                  className={cn(
                    'text-[10px] border shrink-0',
                    priorityStyles[task.priority || 'medium']
                  )}
                >
                  {priorityLabels[task.priority || 'medium']}
                </Badge>
              </motion.div>
            ))}
          </AnimatePresence>
        )}
        </SectionRead>
      </CardContent>
    </Card>
  );
}
