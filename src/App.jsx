import { Toaster } from "@/components/ui/sonner"
import { QueryClientProvider } from '@tanstack/react-query'
import { queryClientInstance } from '@/lib/query-client'
import { lazy, Suspense, useState } from 'react';
import { BrowserRouter as Router, Route, Routes, Navigate, useLocation } from 'react-router-dom';
import PageNotFound from './lib/PageNotFound';
import { AuthProvider, useAuth } from '@/lib/AuthContext';
import UserNotRegisteredError from '@/components/UserNotRegisteredError';
import { routeLoaders } from '@/lib/routePrefetch';
import { hasSessionHint } from '@/lib/sessionHint';
import { PraxisLoadingSplash, PraxisCenteredShell } from '@/components/layout/PraxisPage';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';

// Cada tela é um chunk próprio: quem abre a landing não baixa o app logado (recharts, dnd, finanças…).
const Landing = lazy(routeLoaders.landing);
const Login = lazy(routeLoaders.login);
const RequestAccess = lazy(routeLoaders.requestAccess);
const AcceptInvite = lazy(routeLoaders.acceptInvite);
const TermsPage = lazy(routeLoaders.terms);
const PrivacyPage = lazy(routeLoaders.privacy);
const TermsReacceptGate = lazy(() => import('@/components/auth/TermsReacceptGate'));
const ConnectAiConsent = lazy(() => import('@/pages/public/ConnectAiConsent'));
const AppLayout = lazy(routeLoaders.layout);
const Dashboard = lazy(routeLoaders['/']);
const HabitsTasks = lazy(routeLoaders['/habitos-tarefas']);
const PraxisIa = lazy(routeLoaders['/praxis-ia']);
const Conexoes = lazy(routeLoaders['/conexoes']);
const Ideas = lazy(routeLoaders['/ideias']);
const Compras = lazy(routeLoaders['/compras']);
const Financas = lazy(routeLoaders['/financas']);
const Projects = lazy(routeLoaders['/frentes']);
const Crm = lazy(routeLoaders['/crm']);
const Conteudo = lazy(routeLoaders['/conteudo']);
const Negocios = lazy(routeLoaders['/negocios']);
const Focus = lazy(routeLoaders['/foco']);
const Goals = lazy(routeLoaders['/metas']);
const History = lazy(routeLoaders['/historico']);
const Settings = lazy(routeLoaders['/configuracoes']);
const Subscription = lazy(routeLoaders['/assinatura']);
const VoiceCapture = lazy(routeLoaders['/captura']);
const ShareCapture = lazy(routeLoaders['/compartilhar']);
const CaptureInbox = lazy(routeLoaders['/capturas']);
const Achievements = lazy(routeLoaders['/conquistas']);
const WeeklyReview = lazy(routeLoaders['/revisao-semanal']);
const Profile = lazy(routeLoaders['/perfil']);
const Help = lazy(routeLoaders['/ajuda']);
const JotaFitRedirect = lazy(() => import('@/components/jota-fit/JotaFitRedirect'));

/** Página pública: enquanto o chunk chega, fica o fundo escuro do index.html (sem splash, sem branco). */
function PublicPage({ children }) {
  return <Suspense fallback={null}>{children}</Suspense>;
}

const AuthenticatedApp = () => {
  const location = useLocation();
  const {
    isLoadingAuth,
    isLoadingPublicSettings,
    authError,
    isAuthenticated,
    terms,
    onLoginSuccess,
    webAuthEnabled,
  } = useAuth();

  const isLandingPath = location.pathname === '/';
  const isLoginPath = location.pathname === '/entrar';
  const isConnectAiConsentPath = location.pathname === '/conectar-ia/autorizar';
  // Visitante sem pista de sessão (é o caso do teste do Google): landing e login pintam
  // na hora, sem esperar /api/auth/me. Quem já entrou neste navegador vê o splash.
  const [guestFirst] = useState(() => !hasSessionHint());
  const isWaiting = isLoadingPublicSettings || isLoadingAuth;

  // Páginas públicas da porta de entrada: não esperam a checagem da sessão e valem com ou sem conta.
  if (
    location.pathname === '/pedir-acesso'
    || location.pathname.startsWith('/convite/')
    || location.pathname === '/termos'
    || location.pathname === '/privacidade'
  ) {
    return (
      <PublicPage>
        <Routes>
          <Route path="/pedir-acesso" element={<RequestAccess />} />
          <Route path="/convite/:token" element={<AcceptInvite />} />
          <Route path="/termos" element={<TermsPage />} />
          <Route path="/privacidade" element={<PrivacyPage />} />
          <Route path="*" element={<PageNotFound />} />
        </Routes>
      </PublicPage>
    );
  }

  if (isWaiting && !(guestFirst && (isLandingPath || isLoginPath))) {
    return <PraxisLoadingSplash message="Carregando o Praxis…" />;
  }

  // Sessão que caiu no meio do uso não é visita: pede login na mesma tela, sem ir para a landing.
  const sessionLost = Boolean(authError?.sessionLost);

  if (isLandingPath && !isAuthenticated && !sessionLost) {
    return (
      <PublicPage>
        <Landing />
      </PublicPage>
    );
  }

  if (isLoginPath && !isAuthenticated && webAuthEnabled) {
    return (
      <PublicPage>
        <Login onSuccess={onLoginSuccess} />
      </PublicPage>
    );
  }

  if (authError) {
    if (authError.type === 'user_not_registered') {
      return <UserNotRegisteredError />;
    }
    if (authError.type === 'network') {
      return (
        <PraxisCenteredShell>
          <Card className="glass-surface border-white/10">
            <CardContent role="alert" className="p-8 text-center space-y-4">
              <p className="praxis-kicker text-destructive">Acesso interrompido</p>
              <h1 className="praxis-title text-xl font-semibold">Não foi possível abrir a Praxis</h1>
              <p className="text-sm text-muted-foreground">A verificação da conta falhou. Tente novamente em instantes.</p>
              <Button type="button" variant="outline" className="min-h-11 rounded-full" onClick={() => window.location.reload()}>
                Tentar de novo
              </Button>
            </CardContent>
          </Card>
        </PraxisCenteredShell>
      );
    }
    if (authError.type === 'auth_required' || !isAuthenticated) {
      if (webAuthEnabled) {
        return (
          <PublicPage>
            <Login onSuccess={onLoginSuccess} sessionLost={sessionLost} />
          </PublicPage>
        );
      }
    }
  }

  if (isLoginPath && isAuthenticated) {
    return <Navigate to="/" replace />;
  }

  if (!isAuthenticated && webAuthEnabled) {
    return (
      <PublicPage>
        <Login onSuccess={onLoginSuccess} />
      </PublicPage>
    );
  }

  // Reaceite bloqueante antes de qualquer tela do app quando os termos exigem confirmação (FROZEN 5.6 / 12.10).
  if (isAuthenticated && terms?.needs_acceptance) {
    return (
      <PublicPage>
        <TermsReacceptGate />
      </PublicPage>
    );
  }

  if (isConnectAiConsentPath) {
    return (
      <PublicPage>
        <ConnectAiConsent />
      </PublicPage>
    );
  }

  // Splash só enquanto o layout (menu, topo) chega; a troca de tela usa o skeleton dentro dele.
  return (
    <Suspense fallback={<PraxisLoadingSplash message="Carregando o Praxis…" />}>
      <Routes>
        <Route element={<AppLayout />}>
          <Route path="/" element={<Dashboard />} />
          <Route path="/habitos-tarefas" element={<HabitsTasks />} />
          {/* Destinos curtos do celular; /habitos-tarefas segue igual para os links antigos. */}
          <Route path="/habitos" element={<HabitsTasks key="habitos" destination="habits" />} />
          <Route path="/tarefas" element={<HabitsTasks key="tarefas" destination="tasks" />} />
          <Route path="/praxis-ia" element={<PraxisIa />} />
          <Route path="/conexoes" element={<Conexoes />} />
          <Route path="/ideias" element={<Ideas />} />
          <Route path="/compras" element={<Compras />} />
          <Route path="/financas" element={<Financas />} />
          <Route path="/frentes" element={<Projects />} />
          <Route path="/projetos" element={<Navigate to="/frentes" replace />} />
          <Route path="/crm" element={<Crm />} />
          <Route path="/conteudo" element={<Conteudo />} />
          <Route path="/negocios" element={<Negocios />} />
          <Route path="/jota-fit/*" element={<JotaFitRedirect />} />
          <Route path="/treinos" element={<JotaFitRedirect />} />
          <Route path="/nutricao" element={<JotaFitRedirect />} />
          <Route path="/foco" element={<Focus />} />
          <Route path="/metas" element={<Goals />} />
          <Route path="/rituais" element={<Navigate to="/habitos-tarefas?tab=habits" replace />} />
          <Route path="/historico" element={<History />} />
          <Route path="/configuracoes" element={<Settings />} />
          <Route path="/assinatura" element={<Subscription />} />
          <Route path="/captura" element={<VoiceCapture />} />
          <Route path="/compartilhar" element={<ShareCapture />} />
          <Route path="/capturas" element={<CaptureInbox />} />
          <Route path="/conquistas" element={<Achievements />} />
          <Route path="/revisao-semanal" element={<WeeklyReview />} />
          <Route path="/mais" element={<Navigate to="/" replace />} />
          <Route path="/perfil" element={<Profile />} />
          <Route path="/ajuda" element={<Help />} />
        </Route>
        <Route path="*" element={<PageNotFound />} />
      </Routes>
    </Suspense>
  );
};

function App() {
  return (
    <AuthProvider>
      <QueryClientProvider client={queryClientInstance}>
        <Router>
          <AuthenticatedApp />
        </Router>
        <Toaster />
      </QueryClientProvider>
    </AuthProvider>
  )
}

export default App
