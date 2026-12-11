import React from 'react';
import { useQuery } from '@tanstack/react-query';
import { Database } from 'lucide-react';
import { praxisApi } from '@/api/praxisClient';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { SectionRead } from '@/components/shared/SectionRead';
import { buildSectionRead } from '@/lib/readState';
import { formatBytes } from '@/lib/voiceCaptureLimits';

function dataLocal(value) {
  const data = new Date(value);
  if (!Number.isFinite(data.getTime())) return 'data indisponível';
  return data.toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });
}

function Resultado({ ultimo, diarios }) {
  const falhou = ultimo.verified === false;
  const titulo = falhou ? 'Falha no backup' : ultimo.verified ? 'Backup verificado' : 'Backup sem verificação';
  return (
    <div className="space-y-2">
      <p className="font-medium">{titulo}</p>
      {falhou && <p className="text-destructive">{ultimo.reason || 'Não foi possível verificar o arquivo.'}</p>}
      {ultimo.stale && <p className="text-warning-foreground">A última cópia tem mais de 36 horas.</p>}
      <p className="text-muted-foreground tabular-nums">
        {falhou ? 'Última tentativa em ' : 'Cópia de '}{dataLocal(ultimo.at)}
      </p>
      {falhou && ultimo.last_success_at && (
        <p className="text-muted-foreground">Última cópia concluída em {dataLocal(ultimo.last_success_at)}.</p>
      )}
      {!falhou && ultimo.daily && (
        <p className="break-all font-mono text-xs text-muted-foreground">
          {ultimo.daily}{Number.isFinite(ultimo.bytes) && ' · ' + formatBytes(ultimo.bytes).replace('.', ',')}
        </p>
      )}
      {Number.isInteger(diarios) && (
        <p className="text-xs text-muted-foreground">{diarios} {diarios === 1 ? 'cópia diária guardada' : 'cópias diárias guardadas'}</p>
      )}
    </div>
  );
}

export default function BackupCard() {
  const query = useQuery({
    queryKey: ['ops', 'backup-meta'], queryFn: () => praxisApi.ops.backupMeta(),
    staleTime: 60_000, refetchInterval: 60_000,
  });
  return (
    <Card role="region" aria-labelledby="titulo-backup" className="min-w-0">
      <CardHeader className="pb-3">
        <CardTitle id="titulo-backup" className="flex items-center gap-2 text-base">
          <Database className="h-4 w-4" aria-hidden />Backup (servidor)
        </CardTitle>
      </CardHeader>
      <CardContent className="text-sm">
        <SectionRead read={buildSectionRead([query])} what="o backup">
          {query.data?.last
            ? <Resultado ultimo={query.data.last} diarios={query.data.daily_snapshots} />
            : <p className="text-muted-foreground">Nenhum backup registrado ainda.</p>}
        </SectionRead>
      </CardContent>
    </Card>
  );
}
