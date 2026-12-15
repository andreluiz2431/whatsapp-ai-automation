import { useCallback, useEffect, useRef, useState } from 'react';
import { OnboardingWizard } from './components/OnboardingWizard';
import { NavTab, Sidebar } from './components/Sidebar';
import { api } from './lib/api';
import {
  canUserAccessTab,
  getLegalPath,
  getTabPath,
  getTabTitle,
  navigateHistory,
  parseAppLocation,
} from './lib/router';
import { socket } from './lib/socket';
import { AdminPage } from './pages/AdminPage';
import { AuthPage } from './pages/AuthPage';
import { CalendarPage } from './pages/CalendarPage';
import { CampaignsPage } from './pages/CampaignsPage';
import { ConversationsPage } from './pages/ConversationsPage';
import { DashboardPage } from './pages/DashboardPage';
import { GuidePage } from './pages/GuidePage';
import { LandingPage } from './pages/LandingPage';
import { LegalPage } from './pages/LegalPage';
import { PipelinePage } from './pages/PipelinePage';
import { RulesPage } from './pages/RulesPage';
import { SettingsPage } from './pages/SettingsPage';
import { TeamPage } from './pages/TeamPage';
import { TrainingPage } from './pages/TrainingPage';
import {
  AiHealth,
  AiUsageSummary,
  AuthUser,
  CampaignRuntimeState,
  Conversation,
  WhatsAppState,
} from './types';

const INITIAL_WA_STATE: WhatsAppState = {
  status: 'DISCONNECTED',
  connectedPhone: null,
  connectedName: null,
  qrDataUrl: null,
  globalAutomationPaused: false,
  defaultNewConversationMode: 'AUTO',
  hasSavedSession: false,
  lastError: null,
};

const INITIAL_RUNTIME: CampaignRuntimeState = {
  activeCampaignId: null,
  activeCampaignName: null,
  phase: 'IDLE',
  nextSendAt: null,
  currentContactName: null,
  batchSentCounter: 0,
};

export default function App() {
  const initialRouteRef = useRef(
    parseAppLocation(window.location.pathname, window.location.search)
  );
  const [authChecked, setAuthChecked] = useState(false);
  const [user, setUser] = useState<AuthUser | null>(null);
  const [theme, setTheme] = useState<'dark' | 'light'>(() => {
    try {
      return localStorage.getItem('zapflow_theme') === 'light' ? 'light' : 'dark';
    } catch {
      return 'dark';
    }
  });
  const [publicView, setPublicView] = useState<'landing' | 'auth'>(
    () => initialRouteRef.current.publicView
  );
  const [authInitialMode, setAuthInitialMode] = useState<'login' | 'register'>(
    () => initialRouteRef.current.authMode
  );
  const [legalPage, setLegalPage] = useState<'privacy' | 'terms' | null>(
    () => initialRouteRef.current.legalPage
  );
  const [activeTab, setActiveTab] = useState<NavTab>(
    () => initialRouteRef.current.tab
  );
  const [waState, setWaState] = useState<WhatsAppState>(INITIAL_WA_STATE);
  const [campaignRuntime, setCampaignRuntime] =
    useState<CampaignRuntimeState>(INITIAL_RUNTIME);
  const [aiUsage, setAiUsage] = useState<AiUsageSummary | null>(null);
  const [aiReady, setAiReady] = useState(false);
  const [showOnboarding, setShowOnboarding] = useState(false);
  const [unreadTotal, setUnreadTotal] = useState(0);
  const [attentionTotal, setAttentionTotal] = useState(0);
  const [calendarPendingCount, setCalendarPendingCount] = useState(0);
  const [calendarOAuthNotice, setCalendarOAuthNotice] = useState<{
    ok: boolean;
    message: string;
  } | null>(null);
  const [focusConversationId, setFocusConversationId] = useState<string | null>(
    () => initialRouteRef.current.conversationId
  );

  const navigateToTab = useCallback(
    (
      tab: NavTab,
      opts?: { conversationId?: string | null; replace?: boolean }
    ) => {
      const safeTab = user && !canUserAccessTab(user, tab) ? 'dashboard' : tab;
      const nextConvId =
        safeTab === 'conversations' ? (opts?.conversationId ?? null) : null;
      setActiveTab(safeTab);
      setFocusConversationId(nextConvId);
      navigateHistory(getTabPath(safeTab, nextConvId), Boolean(opts?.replace));
    },
    [user]
  );

  const handleSelectedConversationChange = useCallback(
    (convId: string | null) => {
      setFocusConversationId(convId);
      if (activeTab === 'conversations' && !legalPage) {
        navigateHistory(getTabPath('conversations', convId), false);
      }
    },
    [activeTab, legalPage]
  );

  const openLegalPage = useCallback((page: 'privacy' | 'terms') => {
    setLegalPage(page);
    navigateHistory(getLegalPath(page), false);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, []);

  const closeLegalPage = useCallback(() => {
    setLegalPage(null);
    if (user) {
      const safeTab = canUserAccessTab(user, activeTab) ? activeTab : 'dashboard';
      const safeConvId = safeTab === 'conversations' ? focusConversationId : null;
      navigateHistory(getTabPath(safeTab, safeConvId), false);
    } else {
      setPublicView('landing');
      navigateHistory('/', false);
    }
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, [user, activeTab, focusConversationId]);

  const isTeamAgent = Boolean(user?.isTeamAgent);

  const canUseCalendar = Boolean(
    user &&
      !isTeamAgent &&
      (user.isOwner ||
        user.role === 'ADMIN' ||
        user.permissions?.calendar !== false)
  );

  const canUsePipeline = Boolean(
    user &&
      (isTeamAgent
        ? user.teamCanViewPipeline
        : user.isOwner ||
          user.role === 'ADMIN' ||
          user.permissions?.pipeline !== false)
  );

  const refreshCalendarPending = useCallback(async () => {
    if (!user || !canUseCalendar) {
      setCalendarPendingCount(0);
      return;
    }
    try {
      const res = await api.get<{ pendingCount: number }>(
        '/calendar/pending-count'
      );
      setCalendarPendingCount(res.pendingCount || 0);
    } catch {
      // ignora erro temporário
    }
  }, [user, canUseCalendar]);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const tabParam = params.get('tab');
    const connected = params.get('calendar_connected');
    const calErr = params.get('calendar_error');
    if (tabParam === 'calendar' || connected || calErr) {
      setActiveTab('calendar');
      setFocusConversationId(null);
      if (connected === '1') {
        setCalendarOAuthNotice({
          ok: true,
          message:
            'Google Agenda conectado com sucesso! A IA já pode consultar seus horários livres e enviar eventos aprovados.',
        });
      } else if (calErr) {
        setCalendarOAuthNotice({
          ok: false,
          message: calErr,
        });
      }
      navigateHistory(getTabPath('calendar'), true);
    }
  }, []);

  const refreshUnread = useCallback(async () => {
    if (
      user &&
      !user.isOwner &&
      user.role !== 'ADMIN' &&
      user.permissions?.conversations === false
    ) {
      setUnreadTotal(0);
      setAttentionTotal(0);
      return;
    }
    try {
      const convs = await api.get<Conversation[]>('/conversations');
      setUnreadTotal(convs.reduce((acc, c) => acc + (c.unreadCount || 0), 0));
      setAttentionTotal(convs.filter((c) => c.needsHumanAttention).length);
    } catch {
      // ignora erro temporário
    }
  }, [user]);

  useEffect(() => {
    api
      .get<{ user: AuthUser | null }>('/auth/me')
      .then((res) => setUser(res.user))
      .catch(() => setUser(null))
      .finally(() => setAuthChecked(true));
  }, []);

  useEffect(() => {
    if (!user) {
      socket.disconnect();
      setWaState(INITIAL_WA_STATE);
      setCampaignRuntime(INITIAL_RUNTIME);
      setAiUsage(null);
      setAiReady(false);
      setShowOnboarding(false);
      setUnreadTotal(0);
      setAttentionTotal(0);
      return;
    }

    socket.connect();

    if (user.isTeamAgent) {
      // Atendente herda apenas o status do WhatsApp e suas conversas/alertas (sem onboarding nem /settings)
      api
        .get<WhatsAppState>('/whatsapp/status')
        .then(setWaState)
        .catch(() => setWaState(INITIAL_WA_STATE));
      setShowOnboarding(false);
    } else {
      Promise.all([
        api.get<WhatsAppState>('/whatsapp/status').catch(() => INITIAL_WA_STATE),
        api
          .get<{ aiHealth: AiHealth }>('/settings')
          .then((r) => Boolean(r.aiHealth?.ready))
          .catch(() => false),
      ]).then(([statusData, isAiReady]) => {
        setWaState(statusData);
        setAiReady(isAiReady);

        const doneKey = `zapflow_onboarding_done_${user.id}`;
        const alreadyDismissed = localStorage.getItem(doneKey) === '1';
        const waNotReady =
          statusData.status === 'DISCONNECTED' && !statusData.hasSavedSession;
        if (!alreadyDismissed && (!isAiReady || waNotReady)) {
          setShowOnboarding(true);
        }
      });

      api
        .get<AiUsageSummary>('/dashboard/ai-usage')
        .then(setAiUsage)
        .catch(() => {});
    }
    void refreshUnread();
    void refreshCalendarPending();

    const onStatus = (state: WhatsAppState) => setWaState(state);
    const onQr = ({ qrDataUrl }: { qrDataUrl: string | null }) =>
      setWaState((prev) => ({ ...prev, qrDataUrl }));
    const onRuntime = (rt: CampaignRuntimeState) => setCampaignRuntime(rt);
    const onAiUsage = (usage: AiUsageSummary) => setAiUsage(usage);
    const onConvUpdated = () => void refreshUnread();
    const onCalendarUpdated = () => void refreshCalendarPending();

    socket.on('whatsapp:status', onStatus);
    socket.on('whatsapp:qr', onQr);
    socket.on('campaign:runtime', onRuntime);
    socket.on('ai:usage', onAiUsage);
    socket.on('conversation:updated', onConvUpdated);
    socket.on('calendar:updated', onCalendarUpdated);

    return () => {
      socket.off('whatsapp:status', onStatus);
      socket.off('whatsapp:qr', onQr);
      socket.off('campaign:runtime', onRuntime);
      socket.off('ai:usage', onAiUsage);
      socket.off('conversation:updated', onConvUpdated);
      socket.off('calendar:updated', onCalendarUpdated);
      socket.disconnect();
    };
  }, [user, refreshUnread, refreshCalendarPending]);

  const handleToggleGlobalPause = async () => {
    try {
      const res = await api.post<{ state: WhatsAppState }>(
        '/whatsapp/pause-global',
        { paused: !waState.globalAutomationPaused }
      );
      setWaState(res.state);
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Erro ao alternar pausa global');
    }
  };

  const handleToggleNewConversationMode = async () => {
    const nextMode: 'AUTO' | 'MANUAL' =
      waState.defaultNewConversationMode === 'MANUAL' ? 'AUTO' : 'MANUAL';
    try {
      const res = await api.post<{ state: WhatsAppState }>(
        '/whatsapp/new-conversation-mode',
        { mode: nextMode }
      );
      setWaState(res.state);
    } catch (err) {
      alert(
        err instanceof Error
          ? err.message
          : 'Erro ao alterar modo padrão de novas conversas.'
      );
    }
  };

  const handleLogout = async () => {
    try {
      await api.post('/auth/logout');
    } catch {
      // ignora
    }
    socket.disconnect();
    setUser(null);
    setPublicView('landing');
    setActiveTab('dashboard');
    setFocusConversationId(null);
    navigateHistory('/', false);
  };

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    try {
      localStorage.setItem('zapflow_theme', theme);
    } catch {
      // ignora restrição de storage
    }
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) {
      meta.setAttribute('content', theme === 'light' ? '#f1f5f9' : '#020617');
    }
  }, [theme]);

  useEffect(() => {
    if (user?.themePreference === 'light' || user?.themePreference === 'dark') {
      setTheme(user.themePreference);
    }
  }, [user?.id, user?.themePreference]);

  const handleSetTheme = useCallback(
    async (nextTheme: 'dark' | 'light') => {
      setTheme(nextTheme);
      setUser((prev) =>
        prev ? { ...prev, themePreference: nextTheme } : prev
      );
      if (user) {
        try {
          await api.patch('/auth/theme', { theme: nextTheme });
        } catch {
          // mantém escolha aplicada localmente se houver oscilação momentânea
        }
      }
    },
    [user]
  );

  // Sincroniza URL canônica e permissões de rota ao autenticar ou trocar de menu
  useEffect(() => {
    if (legalPage) {
      const canonical = getLegalPath(legalPage);
      if (window.location.pathname !== canonical) {
        navigateHistory(canonical, true);
      }
      return;
    }
    if (!authChecked || !user) return;
    const allowed = canUserAccessTab(user, activeTab);
    const safeTab: NavTab = allowed ? activeTab : 'dashboard';
    const safeConvId = safeTab === 'conversations' ? focusConversationId : null;
    if (!allowed) {
      setActiveTab('dashboard');
      setFocusConversationId(null);
    }
    const targetPath = getTabPath(safeTab, safeConvId);
    if (window.location.pathname !== targetPath) {
      navigateHistory(targetPath, true);
    }
  }, [authChecked, user, activeTab, focusConversationId, legalPage]);

  // Suporte completo aos botões Voltar / Avançar do navegador (popstate)
  useEffect(() => {
    const onPopState = () => {
      const parsed = parseAppLocation(
        window.location.pathname,
        window.location.search
      );
      if (parsed.kind === 'legal' && parsed.legalPage) {
        setLegalPage(parsed.legalPage);
        return;
      }
      setLegalPage(null);
      if (user) {
        const requestedTab = parsed.kind === 'app' ? parsed.tab : 'dashboard';
        const safeTab = canUserAccessTab(user, requestedTab)
          ? requestedTab
          : 'dashboard';
        const safeConvId =
          safeTab === 'conversations' ? parsed.conversationId : null;
        setActiveTab(safeTab);
        setFocusConversationId(safeConvId);
        const canonical = getTabPath(safeTab, safeConvId);
        if (window.location.pathname !== canonical) {
          navigateHistory(canonical, true);
        }
      } else {
        setPublicView(parsed.publicView);
        setAuthInitialMode(parsed.authMode);
        if (parsed.kind === 'app') {
          setActiveTab(parsed.tab);
          setFocusConversationId(parsed.conversationId);
        }
      }
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, [user]);

  // Atualiza o título da aba do navegador conforme a rota ativa
  useEffect(() => {
    if (legalPage === 'privacy') {
      document.title = 'Política de Privacidade — ZapFlow AI';
      return;
    }
    if (legalPage === 'terms') {
      document.title = 'Termos de Serviço — ZapFlow AI';
      return;
    }
    if (!authChecked) return;
    if (user) {
      document.title = getTabTitle(activeTab, Boolean(user.isTeamAgent));
    } else if (publicView === 'auth') {
      document.title =
        authInitialMode === 'register'
          ? 'Criar Conta — ZapFlow AI'
          : 'Entrar — ZapFlow AI';
    } else {
      document.title = 'ZapFlow AI — Automação Inteligente para WhatsApp';
    }
  }, [authChecked, user, activeTab, publicView, authInitialMode, legalPage]);

  // Páginas públicas de Política de Privacidade e Termos de Serviço (acessíveis logado ou deslogado)
  if (legalPage) {
    return (
      <LegalPage
        type={legalPage}
        isAuthenticated={Boolean(user)}
        onBack={closeLegalPage}
        onSwitch={openLegalPage}
      />
    );
  }

  if (!authChecked) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-950 text-sm text-slate-400">
        Verificando sessão...
      </div>
    );
  }

  if (!user) {
    if (publicView === 'landing') {
      return (
        <LandingPage
          onGoToAuth={(mode) => {
            setAuthInitialMode(mode);
            setPublicView('auth');
            navigateHistory(mode === 'register' ? '/cadastro' : '/login');
            window.scrollTo({ top: 0, behavior: 'smooth' });
          }}
          onOpenLegal={openLegalPage}
        />
      );
    }
    return (
      <AuthPage
        initialMode={authInitialMode}
        onAuthenticated={(loggedUser) => {
          setUser(loggedUser);
        }}
        onBackToLanding={() => {
          setPublicView('landing');
          setActiveTab('dashboard');
          setFocusConversationId(null);
          navigateHistory('/');
          window.scrollTo({ top: 0, behavior: 'smooth' });
        }}
        onOpenLegal={openLegalPage}
      />
    );
  }

  const isFullHeightTab = activeTab === 'conversations';

  return (
    <div
      className={`flex flex-col bg-slate-950 text-slate-100 lg:h-screen lg:flex-row lg:overflow-hidden ${
        isFullHeightTab ? 'h-[100dvh] overflow-hidden' : 'min-h-screen'
      }`}
    >
      <Sidebar
        user={user}
        activeTab={activeTab}
        onSelectTab={(tab) => navigateToTab(tab)}
        waState={waState}
        aiUsage={aiUsage}
        unreadTotal={unreadTotal}
        attentionTotal={attentionTotal}
        calendarPendingCount={calendarPendingCount}
        theme={theme}
        onChangeTheme={(next) => void handleSetTheme(next)}
        onToggleGlobalPause={handleToggleGlobalPause}
        onToggleNewConversationMode={handleToggleNewConversationMode}
        onLogout={handleLogout}
      />

      <main
        className={`flex-1 ${
          isFullHeightTab
            ? 'flex min-h-0 flex-col overflow-hidden p-2 sm:p-4 lg:p-6'
            : 'overflow-y-auto p-3 sm:p-4 lg:p-6'
        }`}
      >
        {activeTab === 'dashboard' && (
          <DashboardPage
            user={user}
            waState={waState}
            campaignRuntime={campaignRuntime}
            onToggleGlobalPause={handleToggleGlobalPause}
            onToggleNewConversationMode={handleToggleNewConversationMode}
            onGoToSettings={() => navigateToTab('settings')}
            onGoToConversations={() => navigateToTab('conversations')}
            onGoToPipeline={() => navigateToTab('pipeline')}
            onOpenOnboarding={() => setShowOnboarding(true)}
            onOpenConversation={(convId) =>
              navigateToTab('conversations', { conversationId: convId })
            }
          />
        )}
        {activeTab === 'conversations' && (
          <ConversationsPage
            user={user}
            waState={waState}
            onUnreadChange={refreshUnread}
            initialConversationId={focusConversationId}
            onSelectedConversationChange={handleSelectedConversationChange}
            canUseCalendar={canUseCalendar}
            canUsePipeline={canUsePipeline}
            onOpenCalendar={() => navigateToTab('calendar')}
            onOpenPipeline={() => navigateToTab('pipeline')}
          />
        )}
        {activeTab === 'pipeline' && canUsePipeline && (
          <PipelinePage
            user={user}
            onOpenConversation={(convId) =>
              navigateToTab('conversations', { conversationId: convId })
            }
          />
        )}
        {activeTab === 'team' && !isTeamAgent && <TeamPage />}
        {activeTab === 'rules' && !isTeamAgent && <RulesPage />}
        {activeTab === 'training' && !isTeamAgent && <TrainingPage />}
        {activeTab === 'campaigns' && !isTeamAgent && (
          <CampaignsPage
            waState={waState}
            campaignRuntime={campaignRuntime}
          />
        )}
        {activeTab === 'calendar' && canUseCalendar && !isTeamAgent && (
          <CalendarPage
            userEmail={user.email}
            isAdmin={Boolean(user.isOwner || user.role === 'ADMIN')}
            onOpenConversation={(convId) =>
              navigateToTab('conversations', { conversationId: convId })
            }
            onPendingCountChange={setCalendarPendingCount}
            oauthNotice={calendarOAuthNotice}
            onClearOAuthNotice={() => setCalendarOAuthNotice(null)}
          />
        )}
        {activeTab === 'settings' && !isTeamAgent && (
          <SettingsPage
            user={user}
            theme={theme}
            onChangeTheme={(next) => void handleSetTheme(next)}
          />
        )}
        {activeTab === 'guide' && !isTeamAgent && (
          <GuidePage
            onNavigate={(tab) => navigateToTab(tab)}
            onOpenOnboarding={() => setShowOnboarding(true)}
          />
        )}
        {activeTab === 'admin' && !isTeamAgent && (user.isOwner || user.role === 'ADMIN') && (
          <AdminPage currentUser={user} />
        )}
      </main>

      {showOnboarding && (
        <OnboardingWizard
          userName={user.name}
          waState={waState}
          aiReady={aiReady}
          onAiConfigured={() => setAiReady(true)}
          onFinish={(targetTab) => {
            localStorage.setItem(`zapflow_onboarding_done_${user.id}`, '1');
            setShowOnboarding(false);
            if (targetTab) {
              navigateToTab(targetTab);
            }
          }}
        />
      )}
    </div>
  );
}
