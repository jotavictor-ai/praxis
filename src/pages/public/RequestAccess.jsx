import React from 'react';
import { Link } from 'react-router-dom';

/** Esboço da fundação. A Frente B substitui por inteiro (texto em .agent-context/COPY-VITRINE.md). */
export default function RequestAccess() {
  return (
    <main className="mx-auto flex min-h-screen max-w-md flex-col justify-center gap-4 px-4 text-foreground">
      <h1 className="praxis-title text-3xl font-bold">Peça seu convite</h1>
      <Link className="text-sm text-primary underline-offset-4 hover:underline" to="/">Voltar para o início</Link>
    </main>
  );
}
