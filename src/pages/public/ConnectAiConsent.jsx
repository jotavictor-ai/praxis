/**
 * Esboço da tela de autorização OAuth/MCP (/conectar-ia/autorizar).
 * A Frente C substitui o corpo mantendo a rota e o PublicPageShell.
 */
import PublicPageShell, { PublicBrandHeader } from './PublicPageShell';

export default function ConnectAiConsent() {
  return (
    <PublicPageShell>
      <PublicBrandHeader title="Conectar sua IA" />
    </PublicPageShell>
  );
}
