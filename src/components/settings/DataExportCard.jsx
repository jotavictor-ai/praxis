import React from 'react';
import { useMutation } from '@tanstack/react-query';
import { Download } from 'lucide-react';
import { praxisApi } from '@/api/praxisClient';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { activeAccount } from '@/lib/accountScope';
import { formatBytes } from '@/lib/voiceCaptureLimits';

export async function baixarDados() {
  const conta = activeAccount();
  const dados = await praxisApi.ops.exportData();
  if (activeAccount() !== conta) throw new Error('A conta aberta mudou.');
  const arquivo = new Blob([JSON.stringify(dados)], { type: 'application/json' });
  const url = URL.createObjectURL(arquivo);
  const link = document.createElement('a');
  try {
    link.href = url;
    link.download = 'praxis-export-' + dados.exported_at.slice(0, 10) + '.json';
    document.body.appendChild(link);
    link.click();
  } finally {
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  return arquivo.size;
}

export default function DataExportCard() {
  const download = useMutation({ mutationFn: baixarDados });
  return (
    <Card role="region" aria-labelledby="titulo-exportar" className="min-w-0">
      <CardHeader className="pb-3">
        <CardTitle id="titulo-exportar" className="flex items-center gap-2 text-base">
          <Download className="h-4 w-4" aria-hidden />Exportar meus dados
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        <p className="text-sm leading-relaxed text-muted-foreground">
          O arquivo contém seus dados pessoais e financeiros. Guarde a cópia em um lugar seguro.
        </p>
        <Button type="button" variant="outline" className="min-h-11 w-full rounded-full sm:w-auto"
          disabled={download.isPending} onClick={() => download.mutate()}>
          {download.isPending ? 'Preparando arquivo…' : 'Baixar cópia dos dados'}
        </Button>
        {download.isError && <p role="alert" className="text-sm text-warning-foreground">Não foi possível exportar seus dados. Tente de novo.</p>}
        <p role="status" className="text-sm text-muted-foreground empty:hidden">
          {download.isSuccess && 'Download iniciado (' + formatBytes(download.data).replace('.', ',') + ').'}
        </p>
      </CardContent>
    </Card>
  );
}
