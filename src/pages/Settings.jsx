import React, { useState, useEffect } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { praxisApi } from '@/api/praxisClient';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import {
  Save,
  User,
  Timer,
  LogOut,
  Camera,
  Target,
  Settings as SettingsIcon,
  Palette,
  Shield,
  SlidersHorizontal,
  HelpCircle,
} from 'lucide-react';
import { PageHero, SectionHeading, StatTile } from '@/components/layout/PraxisPage';
import { Skeleton } from '@/components/ui/skeleton';
import { SectionRead } from '@/components/shared/SectionRead';
import { StatusBadge } from '@/components/shared/StatusBadge';
import { buildSectionRead } from '@/lib/readState';
import DataExportCard from '@/components/settings/DataExportCard';
import BackupCard from '@/components/settings/BackupCard';
import PushCard from '@/components/settings/PushCard';
import ModulesCard from '@/components/settings/ModulesCard';
import AgentsGovernanceCard from '@/components/settings/AgentsGovernanceCard';
import AiConnectionsCard from '@/components/settings/AiConnectionsCard';
import AccountSection from '@/components/settings/AccountSection';
import SubscriptionCard from '@/components/settings/SubscriptionCard';
import PraxiaMascotPicker from '@/components/settings/PraxiaMascotPicker';
import { Switch } from '@/components/ui/switch';
import { toast } from 'sonner';
import { useAuth } from '@/lib/AuthContext';
import { isDemoUser } from '@/lib/demoUser';
import { openWhatsNew } from '@/lib/whatsNew';

const AVATAR_MAX_DIMENSION = 256;
const AVATAR_MAX_DATA_URL_LENGTH = 80_000;
const AVATAR_QUALITY_STEPS = [0.82, 0.72, 0.62, 0.52];
const FOCUS_GOAL_MIN = 30;
const FOCUS_GOAL_MAX = 3000;

const SETTINGS_SECTIONS = [
  { id: 'perfil', label: 'Perfil e Aparência' },
  { id: 'modulos', label: 'Módulos' },
  { id: 'agentes', label: 'Agentes', ownerOnly: true },
  { id: 'notificacoes', label: 'Notificações' },
  { id: 'privacidade', label: 'Privacidade e Dados' },
  { id: 'conta', label: 'Conta', nonDemoOnly: true },
  { id: 'assinatura', label: 'Assinatura', nonDemoOnly: true },
  { id: 'convites', label: 'Convites', ownerOnly: true },
  { id: 'suporte', label: 'Suporte', ownerOnly: true },
];

const AccessInvitesCard = React.lazy(() => import('@/components/settings/AccessInvitesCard'));
const SupportRequestsCard = React.lazy(() => import('@/components/settings/SupportRequestsCard'));

function loadImageFromFile(file) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const objectUrl = URL.createObjectURL(file);

    img.onload = () => {
      URL.revokeObjectURL(objectUrl);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error('Não consegui ler essa imagem.'));
    };
    img.src = objectUrl;
  });
}

async function compressAvatar(file) {
  const img = await loadImageFromFile(file);
  const ratio = Math.min(AVATAR_MAX_DIMENSION / img.width, AVATAR_MAX_DIMENSION / img.height, 1);
  const width = Math.max(1, Math.round(img.width * ratio));
  const height = Math.max(1, Math.round(img.height * ratio));
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');

  canvas.width = width;
  canvas.height = height;
  ctx.fillStyle = '#111111';
  ctx.fillRect(0, 0, width, height);
  ctx.drawImage(img, 0, 0, width, height);

  for (const quality of AVATAR_QUALITY_STEPS) {
    const dataUrl = canvas.toDataURL('image/jpeg', quality);
    if (dataUrl.length <= AVATAR_MAX_DATA_URL_LENGTH) return dataUrl;
  }

  throw new Error('A foto ficou grande demais. Tenta uma imagem menor ou já cortada em quadrado.');
}

export default function Settings() {
  const queryClient = useQueryClient();
  const { hash } = useLocation();
  const { logout, user: authUser } = useAuth();
  const isOwner = Boolean(authUser?.legacy_owner);
  const isDemo = isDemoUser(authUser);

  useEffect(() => {
    if (!hash) return;
    const target = document.getElementById(hash.slice(1));
    target?.scrollIntoView({ block: 'start' });
  }, [hash]);

  const userQuery = useQuery({ queryKey: ['me'], queryFn: () => praxisApi.user.getSettings() });
  const { data: user } = userQuery;
  const [fullName, setFullName] = useState('');
  const [pomodoroFocus, setPomodoroFocus] = useState('25');
  const [pomodoroBreak, setPomodoroBreak] = useState('5');
  const [avatarUrl, setAvatarUrl] = useState(null);
  const [uploadingAvatar, setUploadingAvatar] = useState(false);
  const [focusGoalOn, setFocusGoalOn] = useState(false);
  const [focusGoalInput, setFocusGoalInput] = useState('');
  const [savingFocusGoal, setSavingFocusGoal] = useState(false);

  useEffect(() => {
    if (user?.full_name !== undefined) setFullName(user.full_name || '');
    if (user?.pomodoro_focus) setPomodoroFocus(String(user.pomodoro_focus));
    if (user?.pomodoro_break) setPomodoroBreak(String(user.pomodoro_break));
    setAvatarUrl(user?.avatar_url || null);
    const goal = user?.focus_weekly_goal_minutes ?? null;
    setFocusGoalOn(goal != null);
    setFocusGoalInput(goal != null ? String(goal) : '');
  }, [user]);

  const saveFocusGoal = async (minutes) => {
    setSavingFocusGoal(true);
    try {
      await praxisApi.user.updateSettings({ focus_weekly_goal_minutes: minutes });
      queryClient.invalidateQueries({ queryKey: ['me'] });
      toast.success(minutes == null ? 'Meta semanal de foco desligada' : 'Meta semanal de foco salva');
    } catch (err) {
      toast.error(err?.message || 'Não consegui salvar a meta agora.');
    } finally {
      setSavingFocusGoal(false);
    }
  };

  const handleFocusGoalToggle = (on) => {
    setFocusGoalOn(on);
    if (!on && user?.focus_weekly_goal_minutes != null) saveFocusGoal(null);
  };

  const focusGoalValue = Number(focusGoalInput);
  const focusGoalValid = /^\d+$/.test(focusGoalInput.trim())
    && focusGoalValue >= FOCUS_GOAL_MIN
    && focusGoalValue <= FOCUS_GOAL_MAX;

  const handleAvatarChange = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';

    if (!file) return;
    if (!file.type.startsWith('image/')) {
      toast.error('Escolhe um arquivo de imagem.');
      return;
    }

    setUploadingAvatar(true);
    try {
      const nextAvatarUrl = await compressAvatar(file);
      setAvatarUrl(nextAvatarUrl);
      await praxisApi.user.updateSettings({ avatar_url: nextAvatarUrl });
      queryClient.invalidateQueries({ queryKey: ['me'] });
      toast.success('Foto de perfil atualizada!');
    } catch (err) {
      setAvatarUrl(user?.avatar_url || null);
      toast.error(err?.message || 'Não consegui atualizar a foto agora.');
    } finally {
      setUploadingAvatar(false);
    }
  };

  const saveProfile = useMutation({
    mutationFn: (payload) => praxisApi.user.updateSettings(payload),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['me'] });
      toast.success('Perfil e aparência atualizados');
    },
    onError: (err) => toast.error(err?.message || 'Não deu para salvar o perfil agora.'),
  });

  const savePomodoro = useMutation({
    mutationFn: () => praxisApi.user.updateSettings({
      pomodoro_focus: Number(pomodoroFocus),
      pomodoro_break: Number(pomodoroBreak),
    }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['me'] });
      toast.success('Configurações salvas!');
    },
  });

  const handleLogout = async () => {
    await logout();
    window.location.href = '/';
  };

  const profileDirty = Boolean(
    user && fullName.trim() !== (user.full_name || '').trim(),
  );

  return (
    <div className="praxis-page max-w-3xl space-y-8">
      <PageHero
        kicker="Conta e sistema"
        kickerIcon={SettingsIcon}
        title="Configurações"
        action={(
          <div className="flex flex-wrap items-center gap-2">
            <Button asChild variant="outline" shape="pill" className="praxis-touch-target">
              <Link to="/ajuda">
                <HelpCircle className="h-4 w-4 text-primary" aria-hidden="true" />
                <span>Ajuda</span>
              </Link>
            </Button>
            <Button variant="outline" shape="pill" className="praxis-touch-target" onClick={openWhatsNew}>
              Últimas atualizações
            </Button>
          </div>
        )}
        description={isOwner
          ? 'Personalize sua rotina, escolha quais módulos ficam visíveis no menu e acompanhe as permissões dos agentes.'
          : 'Personalize sua rotina, escolha quais módulos ficam visíveis no menu e gerencie sua conta.'}
      />

      {/* Atalhos para as seções da página: links comuns, sem papel de aba. */}
      <nav aria-label="Seções de Configurações" className="praxis-hide-scrollbar -mx-1 overflow-x-auto px-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        <ul className="flex w-max gap-2">
          {SETTINGS_SECTIONS.filter((section) => (!section.ownerOnly || isOwner) && (!section.nonDemoOnly || !isDemo)).map((section) => (
            <li key={section.id}>
              <a
                href={`#settings-${section.id}`}
                className="inline-flex min-h-11 items-center whitespace-nowrap rounded-full border border-border bg-card/60 px-3.5 text-sm font-medium text-secondary-foreground transition-colors duration-150 hover:border-foreground/30 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none"
              >
                {section.label}
              </a>
            </li>
          ))}
        </ul>
      </nav>

      {/* 1. Perfil e Aparência */}
      <section id="settings-perfil" className="scroll-mt-20 space-y-4">
        <SectionHeading title="Perfil e Aparência" icon={SlidersHorizontal} />

        {user ? (
          <div aria-live="polite">
            <StatTile
              label="Ciclo de foco"
              value={`${user.pomodoro_focus} min`}
              period="Duração salva para cada sessão"
              emphasis="hero"
              tone="gold"
            />
          </div>
        ) : userQuery.isLoading ? (
          <Skeleton className="h-32 rounded-2xl" aria-label="Carregando duração de foco" />
        ) : null}

        <SectionRead read={buildSectionRead([userQuery])} what="as preferências">
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <Card className="praxis-panel min-w-0">
              <CardHeader className="pb-3">
                <CardTitle className="flex items-center gap-2 text-base">
                  <User className="h-4 w-4 text-primary" aria-hidden />
                  Perfil
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="flex items-center gap-4">
                  <label className={`relative group shrink-0 rounded-full focus-within:outline focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-ring ${uploadingAvatar ? 'cursor-wait opacity-80' : 'cursor-pointer'}`}>
                    <div className="flex h-16 w-16 items-center justify-center overflow-hidden rounded-full border-2 border-border bg-secondary">
                      {avatarUrl
                        ? <img src={avatarUrl} alt="avatar" className="h-full w-full object-cover" />
                        : <User className="h-7 w-7 text-muted-foreground" />
                      }
                    </div>
                    <div className="absolute inset-0 flex items-center justify-center rounded-full bg-black/50 opacity-0 transition-opacity group-hover:opacity-100">
                      <Camera className="h-5 w-5 text-white" />
                    </div>
                    <input type="file" accept="image/*" aria-label="Alterar foto do perfil" className="sr-only" onChange={handleAvatarChange} disabled={uploadingAvatar} />
                  </label>
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium text-foreground">{user?.full_name || 'Não informado'}</p>
                    <p className="truncate text-xs text-muted-foreground">{user?.email || 'Não informado'}</p>
                    <p className="mt-1 text-xs text-muted-foreground">{uploadingAvatar ? 'Enviando foto…' : 'Toque na foto para alterar'}</p>
                  </div>
                </div>

                <form
                  className="space-y-3"
                  onSubmit={(e) => {
                    e.preventDefault();
                    saveProfile.mutate({ full_name: fullName.trim() || user?.full_name });
                  }}
                >
                  <div className="space-y-1.5">
                    <Label htmlFor="settings-full-name" className="text-xs text-muted-foreground">Nome de exibição</Label>
                    <Input
                      id="settings-full-name"
                      value={fullName}
                      onChange={(e) => setFullName(e.target.value)}
                      placeholder="Seu nome"
                      className="h-11 bg-secondary/50"
                    />
                  </div>
                  <Button
                    type="submit"
                    variant="outline"
                    shape="pill"
                    className="w-full"
                    disabled={saveProfile.isPending || !profileDirty}
                  >
                    <Save className="h-4 w-4" aria-hidden />
                    <span>{saveProfile.isPending ? 'Salvando…' : 'Salvar perfil'}</span>
                  </Button>
                </form>
              </CardContent>
            </Card>

            <Card className="praxis-panel min-w-0">
              <CardHeader className="pb-3">
                <CardTitle className="flex items-center gap-2 text-base">
                  <Palette className="h-4 w-4 text-primary" aria-hidden />
                  Aparência e identidade
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="rounded-xl border border-white/[0.07] bg-background/45 p-3.5 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-sm font-medium text-foreground">Obsidian · Dourado · Roxo Ametista</p>
                    <StatusBadge tone="gold">Ativo</StatusBadge>
                  </div>
                  <p className="text-xs leading-relaxed text-muted-foreground">
                    Superfície escura calma para uso diário, dourado para navegação e progresso, roxo reservado à PraxIA e ao Modo Foco.
                  </p>
                  <div className="flex items-center gap-2 pt-1" aria-label="Paleta oficial da Praxis">
                    <span className="inline-flex items-center gap-1.5 rounded-full border border-white/10 bg-background px-2.5 py-1 text-[11px] text-muted-foreground">
                      <span className="h-2.5 w-2.5 rounded-full bg-card ring-1 ring-white/20" aria-hidden />
                      Obsidian
                    </span>
                    <span className="inline-flex items-center gap-1.5 rounded-full border border-primary/30 bg-primary/10 px-2.5 py-1 text-[11px] text-primary">
                      <span className="h-2.5 w-2.5 rounded-full bg-primary" aria-hidden />
                      Dourado
                    </span>
                    <span className="inline-flex items-center gap-1.5 rounded-full border border-ai/35 bg-ai/10 px-2.5 py-1 text-[11px] text-ai-foreground">
                      <span className="h-2.5 w-2.5 rounded-full bg-ai" aria-hidden />
                      Roxo IA
                    </span>
                  </div>
                </div>

                {/* Foco (Meta semanal) */}
                <div className="space-y-3 border-t border-white/[0.06] pt-3">
                  <div className="flex items-center justify-between gap-4">
                    <div className="min-w-0">
                      <Label htmlFor="focus-goal-switch" className="flex items-center gap-1.5 text-sm font-medium">
                        <Target className="h-4 w-4 text-ai-foreground" aria-hidden />
                        Meta semanal de foco
                      </Label>
                      <p className="text-xs text-muted-foreground">Aparece no Foco e na Revisar só quando ligada.</p>
                    </div>
                    <Switch
                      id="focus-goal-switch"
                      checked={focusGoalOn}
                      onCheckedChange={handleFocusGoalToggle}
                      disabled={savingFocusGoal}
                    />
                  </div>
                  {focusGoalOn ? (
                    <form
                      className="space-y-2"
                      onSubmit={(e) => {
                        e.preventDefault();
                        if (focusGoalValid) saveFocusGoal(focusGoalValue);
                      }}
                    >
                      <Label htmlFor="focus-goal-minutes" className="text-xs text-muted-foreground">Minutos por semana</Label>
                      <div className="flex gap-2">
                        <Input
                          id="focus-goal-minutes"
                          type="number"
                          inputMode="numeric"
                          min={FOCUS_GOAL_MIN}
                          max={FOCUS_GOAL_MAX}
                          step={1}
                          placeholder="minutos"
                          value={focusGoalInput}
                          onChange={(e) => setFocusGoalInput(e.target.value)}
                          className="bg-secondary/50 tabular-nums"
                        />
                        <Button
                          type="submit"
                          variant="outline"
                          shape="pill"
                          className="shrink-0"
                          disabled={!focusGoalValid || savingFocusGoal || focusGoalValue === user?.focus_weekly_goal_minutes}
                        >
                          Salvar meta
                        </Button>
                      </div>
                      <p className="text-xs text-muted-foreground">De {FOCUS_GOAL_MIN} a {FOCUS_GOAL_MAX} minutos.</p>
                    </form>
                  ) : null}
                </div>
              </CardContent>
            </Card>
          </div>

          <PraxiaMascotPicker />

          {/* Pomodoro */}
          <Card className="praxis-panel mt-4 min-w-0">
            <CardHeader className="pb-3">
              <CardTitle className="flex items-center gap-2 text-base">
                <Timer className="h-4 w-4 text-ai-foreground" aria-hidden />
                Pomodoro
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <Label htmlFor="pomodoro-focus" className="text-sm text-muted-foreground">Duração do foco (minutos)</Label>
                  <Select value={pomodoroFocus} onValueChange={setPomodoroFocus}>
                    <SelectTrigger id="pomodoro-focus" className="mt-1 h-11 bg-secondary/50"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      {[15, 20, 25, 30, 45, 60].map((v) => <SelectItem key={v} value={String(v)}>{v} min</SelectItem>)}
                    </SelectContent>
                  </Select>
                </div>
                <div>
                  <Label htmlFor="pomodoro-break" className="text-sm text-muted-foreground">Duração da pausa (minutos)</Label>
                  <Select value={pomodoroBreak} onValueChange={setPomodoroBreak}>
                    <SelectTrigger id="pomodoro-break" className="mt-1 h-11 bg-secondary/50"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      {[3, 5, 10, 15].map((v) => <SelectItem key={v} value={String(v)}>{v} min</SelectItem>)}
                    </SelectContent>
                  </Select>
                </div>
              </div>
              {savePomodoro.isError && (
                <p role="alert" className="text-sm text-warning-foreground">Não deu para salvar as durações. Tente novamente.</p>
              )}
              <Button disabled={savePomodoro.isPending} shape="pill" onClick={() => savePomodoro.mutate()} className="w-full sm:w-auto sm:px-6">
                <Save className="h-4 w-4" aria-hidden />
                <span>Salvar Configurações</span>
              </Button>
            </CardContent>
          </Card>
        </SectionRead>
      </section>

      {/* 2. Módulos ativos */}
      <section id="settings-modulos" className="scroll-mt-20 space-y-4">
        <ModulesCard />
      </section>

      {/* 3. Central de Agentes e Permissões (exclusivo do titular) */}
      {isOwner ? (
        <section id="settings-agentes" className="scroll-mt-20 space-y-4">
          <AgentsGovernanceCard />
        </section>
      ) : null}

      {/* 4. Notificações (Push) */}
      <section id="settings-notificacoes" className="scroll-mt-20 space-y-4">
        <PushCard />
      </section>

      {/* 5. Privacidade, Segurança, Backup e Exportação */}
      <section id="settings-privacidade" className="scroll-mt-20 space-y-4">
        <SectionHeading title="Privacidade, Backup e Dados" icon={Shield} />
        {isDemo ? (
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <BackupCard />
            <DataExportCard />
          </div>
        ) : (
          <BackupCard />
        )}
        <Card className="praxis-panel">
          <CardContent className="flex flex-col gap-3 py-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0">
              <p className="text-sm font-medium text-foreground">Encerrar sessão neste aparelho</p>
              <p className="text-xs text-muted-foreground">Você voltará para a página inicial e precisará da senha para entrar de novo.</p>
            </div>
            <Button onClick={handleLogout} variant="outline" shape="pill" className="w-full border-destructive/25 text-destructive hover:bg-destructive/10 sm:w-auto sm:px-5">
              <LogOut className="h-4 w-4" aria-hidden />
              <span>Sair da conta</span>
            </Button>
          </CardContent>
        </Card>
      </section>

      {/* 5b. Conta (formas de entrar, exportar e exclusão; escondida na demo) */}
      {!isDemo ? <AccountSection /> : null}

      {/* 5b2. Assinatura e planos (FROZEN seção 8) */}
      {!isDemo ? (
        <section id="settings-assinatura" className="scroll-mt-20 space-y-4">
          <SubscriptionCard />
        </section>
      ) : null}

      {/* 5c. Conexões de IA (OAuth/MCP) */}
      <AiConnectionsCard />

      {/* 6. Convites e pedidos de acesso (só o titular) */}
      {isOwner ? (
        <section id="settings-convites" className="scroll-mt-20 space-y-4">
          <React.Suspense fallback={null}>
            <AccessInvitesCard />
          </React.Suspense>
        </section>
      ) : null}

      {/* 7. Pedidos de suporte (só o titular) */}
      {isOwner ? (
        <section id="settings-suporte" className="scroll-mt-20 space-y-4">
          <React.Suspense fallback={null}>
            <SupportRequestsCard />
          </React.Suspense>
        </section>
      ) : null}
    </div>
  );
}
