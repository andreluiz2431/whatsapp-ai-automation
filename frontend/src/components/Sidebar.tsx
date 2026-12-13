import {
  BellRing,
  BookOpen,
  Bot,
  Calendar,
  GraduationCap,
  Kanban,
  LayoutDashboard,
  LogOut,
  Megaphone,
  MessageSquare,
  Moon,
  PauseCircle,
  PlayCircle,
  Settings,
  Shield,
  SlidersHorizontal,
  Sparkles,
  Sun,
  User,
  Users,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { getTabPath } from '../lib/router';
import { AiUsageSummary, AuthUser, WhatsAppState } from '../types';
import { StatusBadge } from './StatusBadge';

export type NavTab =
  | 'dashboard'
  | 'conversations'
  | 'pipeline'
  | 'rules'
  | 'training'
  | 'campaigns'
  | 'calendar'
  | 'team'
  | 'settings'
  | 'guide'
  | 'admin';

interface Props {
  user: AuthUser;
  activeTab: NavTab;
  onSelectTab: (tab: NavTab) => void;
  waState: WhatsAppState;
  aiUsage: AiUsageSummary | null;
  unreadTotal: number;
  attentionTotal?: number;
  calendarPendingCount?: number;
  theme: 'dark' | 'light';
  onChangeTheme: (next: 'dark' | 'light') => void;
  onToggleGlobalPause: () => void;
  onToggleNewConversationMode: () => void;
  onLogout: () => void;
}

function formatTokens(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}k`;
  return String(n);
}

const NAV_ITEMS: Array<{
  id: NavTab;
  label: string;
  agentLabel?: string;
  icon: typeof LayoutDashboard;
  permissionKey?:
    | 'conversations'
    | 'pipeline'
    | 'rules'
    | 'training'
    | 'campaigns'
    | 'calendar';
  adminOnly?: boolean;
  ownerOnly?: boolean;
  agentAllowed?: boolean;
}> = [
  {
    id: 'dashboard',
    label: 'Painel de Controle',
    agentLabel: 'Painel do Atendente',
    icon: LayoutDashboard,
    agentAllowed: true,
  },
  {
    id: 'conversations',
    label: 'Conversas',
    icon: MessageSquare,
    permissionKey: 'conversations',
    agentAllowed: true,
  },
  {
    id: 'pipeline',
    label: 'Pipeline (Kanban)',
    icon: Kanban,
    permissionKey: 'pipeline',
    agentAllowed: true,
  },
  {
    id: 'rules',
    label: 'Fluxos & Personas IA',
    icon: SlidersHorizontal,
    permissionKey: 'rules',
    ownerOnly: true,
  },
  {
    id: 'training',
    label: 'Treinamento IA',
    icon: GraduationCap,
    permissionKey: 'training',
    ownerOnly: true,
  },
  {
    id: 'campaigns',
    label: 'Campanhas & Disparos',
    icon: Megaphone,
    permissionKey: 'campaigns',
    ownerOnly: true,
  },
  {
    id: 'calendar',
    label: 'Agenda Google',
    icon: Calendar,
    permissionKey: 'calendar',
    ownerOnly: true,
  },
  {
    id: 'team',
    label: 'Equipe (Multi-Atendente)',
    icon: Users,
    ownerOnly: true,
  },
  { id: 'settings', label: 'Configurações IA', icon: Settings, ownerOnly: true },
  { id: 'guide', label: 'Manual & Sobre', icon: BookOpen, ownerOnly: true },
  { id: 'admin', label: 'Administração', icon: Shield, adminOnly: true },
];

export function Sidebar({
  user,
  activeTab,
  onSelectTab,
  waState,
  aiUsage,
  unreadTotal,
  attentionTotal = 0,
  calendarPendingCount = 0,
  theme,
  onChangeTheme,
  onToggleGlobalPause,
  onToggleNewConversationMode,
  onLogout,
}: Props) {
  const [accountMenuOpen, setAccountMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!accountMenuOpen) return;
    const handleOutside = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setAccountMenuOpen(false);
      }
    };
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setAccountMenuOpen(false);
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleEsc);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleEsc);
    };
  }, [accountMenuOpen]);

  const usagePct = aiUsage
    ? Math.min(
        100,
        Math.round(
          (aiUsage.requestsToday / Math.max(1, aiUsage.dailyRequestLimit)) * 100
        )
      )
    : 0;
  const barColor =
    usagePct >= 90
      ? 'bg-rose-500'
      : usagePct >= 70
        ? 'bg-amber-400'
        : 'bg-emerald-400';
  const isAgent = Boolean(user.isTeamAgent);

  return (
    <aside className="flex w-full shrink-0 flex-col border-b border-slate-800 bg-slate-900/90 lg:h-full lg:max-h-screen lg:w-64 lg:shrink-0 lg:overflow-y-auto lg:border-r lg:border-b-0">
      <div className="flex shrink-0 items-center justify-between border-b border-slate-800 px-5 py-3.5">
        <div className="flex items-center gap-2.5">
          <img
            src="/favicon.svg"
            alt="ZapFlow AI"
            className="h-9 w-9 rounded-xl shadow-sm"
          />
          <div className="min-w-0">
            <h1 className="text-sm font-bold tracking-tight text-white">ZapFlow AI</h1>
            <p className="truncate text-[11px] text-slate-400">
              {isAgent
                ? `Atendente • ${user.workspaceCompanyName || 'Equipe'}`
                : 'WhatsApp 100% Gratuito'}
            </p>
          </div>
        </div>

        {/* Seletor rápido de Tema Lua / Sol (Desktop) */}
        <div
          role="group"
          aria-label="Alternar tema claro ou escuro"
          className="hidden items-center rounded-full border border-slate-700 bg-slate-950 p-0.5 lg:inline-flex"
        >
          <button
            type="button"
            onClick={() => onChangeTheme('dark')}
            title="Tema Escuro"
            aria-label="Ativar Tema Escuro"
            className={`flex h-6 w-6 items-center justify-center rounded-full transition ${
              theme === 'dark'
                ? 'bg-emerald-500 text-slate-950 shadow-sm'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            <Moon className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => onChangeTheme('light')}
            title="Tema Claro"
            aria-label="Ativar Tema Claro"
            className={`flex h-6 w-6 items-center justify-center rounded-full transition ${
              theme === 'light'
                ? 'bg-amber-400 text-slate-950 shadow-sm'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            <Sun className="h-3.5 w-3.5" />
          </button>
        </div>

        <div className="flex shrink-0 items-center gap-2 lg:hidden">
          {!isAgent && aiUsage && (
            <button
              type="button"
              onClick={() => onSelectTab('settings')}
              title="Uso da IA hoje"
              className="inline-flex items-center gap-1 rounded-full border border-slate-700 bg-slate-950 px-2 py-0.5 font-mono text-[11px] text-emerald-300"
            >
              <Sparkles className="h-3 w-3" />
              {aiUsage.requestsToday}/{aiUsage.dailyRequestLimit}
            </button>
          )}
          <StatusBadge status={waState.status} compact />

          {/* Avatar da conta logada com menu suspenso (mobile / zoom > 125%) */}
          <div ref={menuRef} className="relative">
            <button
              type="button"
              onClick={() => setAccountMenuOpen((v) => !v)}
              title={`${user.name} (${user.email})`}
              aria-label="Menu da conta"
              className="flex h-8 w-8 items-center justify-center overflow-hidden rounded-full ring-2 ring-slate-700 transition hover:ring-emerald-400 focus:outline-none focus:ring-emerald-400"
            >
              {user.avatarUrl ? (
                <img
                  src={user.avatarUrl}
                  alt={user.name}
                  referrerPolicy="no-referrer"
                  className="h-full w-full object-cover"
                />
              ) : (
                <span className="flex h-full w-full items-center justify-center bg-emerald-500/20 text-xs font-bold text-emerald-300">
                  {user.name.slice(0, 2).toUpperCase()}
                </span>
              )}
            </button>

            {accountMenuOpen && (
              <div className="absolute right-0 top-full z-50 mt-2 w-64 space-y-2.5 rounded-2xl border border-slate-800 bg-slate-900 p-3 shadow-2xl">
                <div className="flex items-center gap-2.5 border-b border-slate-800 pb-2.5">
                  {user.avatarUrl ? (
                    <img
                      src={user.avatarUrl}
                      alt={user.name}
                      referrerPolicy="no-referrer"
                      className="h-9 w-9 shrink-0 rounded-full object-cover"
                    />
                  ) : (
                    <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-emerald-500/20 text-xs font-bold text-emerald-300">
                      {user.name.slice(0, 2).toUpperCase()}
                    </div>
                  )}
                  <div className="min-w-0">
                    <p className="truncate text-xs font-bold text-white">
                      {user.name}
                    </p>
                    <p className="truncate text-[11px] text-slate-400">
                      {user.email}
                    </p>
                  </div>
                </div>

                {!isAgent && (
                  <>
                    {/* Barra de uso da IA no menu da conta */}
                    <button
                      type="button"
                      onClick={() => {
                        setAccountMenuOpen(false);
                        onSelectTab('settings');
                      }}
                      className="block w-full rounded-xl border border-slate-800 bg-slate-950/70 p-2.5 text-left transition hover:border-slate-700"
                    >
                      <div className="flex items-center justify-between text-[11px]">
                        <span className="flex items-center gap-1 font-semibold text-slate-300">
                          <Sparkles className="h-3 w-3 text-emerald-400" />
                          Uso da IA (Hoje)
                        </span>
                        <span className="font-mono font-semibold text-white">
                          {aiUsage
                            ? `${aiUsage.requestsToday}/${aiUsage.dailyRequestLimit}`
                            : '0/250'}
                        </span>
                      </div>
                      <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-slate-800">
                        <div
                          className={`h-full rounded-full transition-all duration-500 ${barColor}`}
                          style={{ width: `${usagePct}%` }}
                        />
                      </div>
                      <div className="mt-1 flex items-center justify-between text-[10px] text-slate-400">
                        <span>
                          {aiUsage
                            ? `${formatTokens(aiUsage.totalTokensToday)} tokens`
                            : '0 tokens'}
                        </span>
                        <span>Mês: {aiUsage ? aiUsage.requestsMonth : 0} req</span>
                      </div>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        onToggleGlobalPause();
                        setAccountMenuOpen(false);
                      }}
                      className={`flex w-full items-center justify-center gap-2 rounded-xl px-3 py-2 text-xs font-semibold transition ${
                        waState.globalAutomationPaused
                          ? 'bg-amber-500/20 text-amber-300 ring-1 ring-amber-500/40'
                          : 'bg-slate-800 text-slate-200 hover:bg-slate-700'
                      }`}
                    >
                      {waState.globalAutomationPaused ? (
                        <>
                          <PlayCircle className="h-3.5 w-3.5" />
                          Retomar IA Global
                        </>
                      ) : (
                        <>
                          <PauseCircle className="h-3.5 w-3.5" />
                          Pausar IA Global
                        </>
                      )}
                    </button>

                    <button
                      type="button"
                      disabled={waState.globalAutomationPaused}
                      onClick={() => {
                        onToggleNewConversationMode();
                        setAccountMenuOpen(false);
                      }}
                      title={
                        waState.globalAutomationPaused
                          ? 'Disponível quando a Automação Global estiver ativa'
                          : waState.defaultNewConversationMode === 'MANUAL'
                            ? 'Novos contatos entram no Manual (sem IA). Clique para mudar para Automático.'
                            : 'Novos contatos entram no Automático (com IA). Clique para mudar para Manual (sem IA).'
                      }
                      className={`flex w-full items-center justify-center gap-2 rounded-xl px-3 py-2 text-xs font-semibold transition disabled:cursor-not-allowed disabled:opacity-45 ${
                        waState.defaultNewConversationMode === 'MANUAL'
                          ? 'bg-sky-500/15 text-sky-200 ring-1 ring-sky-500/35 hover:bg-sky-500/25'
                          : 'bg-emerald-500/15 text-emerald-200 ring-1 ring-emerald-500/35 hover:bg-emerald-500/25'
                      }`}
                    >
                      {waState.defaultNewConversationMode === 'MANUAL' ? (
                        <>
                          <User className="h-3.5 w-3.5 shrink-0" />
                          Novas msgs: Manual (Sem IA)
                        </>
                      ) : (
                        <>
                          <Bot className="h-3.5 w-3.5 shrink-0" />
                          Novas msgs: IA Automática
                        </>
                      )}
                    </button>
                  </>
                )}

                {/* Alternância de Tema (Lua / Sol) dentro do menu da conta */}
                <div
                  role="group"
                  aria-label="Tema da aplicação"
                  className="grid grid-cols-2 gap-1 rounded-xl border border-slate-800 bg-slate-950/70 p-1"
                >
                  <button
                    type="button"
                    onClick={() => onChangeTheme('dark')}
                    className={`flex items-center justify-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-semibold transition ${
                      theme === 'dark'
                        ? 'bg-emerald-500 text-slate-950 shadow-sm'
                        : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    <Moon className="h-3.5 w-3.5" />
                    Escuro
                  </button>
                  <button
                    type="button"
                    onClick={() => onChangeTheme('light')}
                    className={`flex items-center justify-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-semibold transition ${
                      theme === 'light'
                        ? 'bg-amber-400 text-slate-950 shadow-sm'
                        : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    <Sun className="h-3.5 w-3.5" />
                    Claro
                  </button>
                </div>

                <button
                  type="button"
                  onClick={() => {
                    setAccountMenuOpen(false);
                    onLogout();
                  }}
                  className="flex w-full items-center justify-center gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs font-semibold text-rose-300 transition hover:bg-rose-500/20"
                >
                  <LogOut className="h-3.5 w-3.5" />
                  Sair da conta
                </button>
              </div>
            )}
          </div>
        </div>
      </div>

      <nav className="flex shrink-0 gap-1 overflow-x-auto p-2.5 lg:flex-col lg:overflow-visible">
        {NAV_ITEMS.filter((item) => {
          if (isAgent) {
            if (!item.agentAllowed) return false;
            if (item.id === 'pipeline') return Boolean(user.teamCanViewPipeline);
            return true;
          }
          const isAdmin = user.isOwner || user.role === 'ADMIN';
          if (item.adminOnly) return isAdmin;
          if (item.permissionKey && !isAdmin) {
            return user.permissions?.[item.permissionKey] !== false;
          }
          return true;
        }).map((item) => {
          const Icon = item.icon;
          const active = activeTab === item.id;
          const href = getTabPath(item.id);
          return (
            <a
              key={item.id}
              href={href}
              aria-current={active ? 'page' : undefined}
              onClick={(e) => {
                if (
                  !e.metaKey &&
                  !e.ctrlKey &&
                  !e.shiftKey &&
                  !e.altKey &&
                  e.button === 0
                ) {
                  e.preventDefault();
                  onSelectTab(item.id);
                }
              }}
              className={`flex shrink-0 items-center justify-between rounded-xl px-3.5 py-2 text-sm font-medium transition ${
                active
                  ? 'bg-emerald-500/15 text-emerald-300 ring-1 ring-emerald-500/30'
                  : 'text-slate-400 hover:bg-slate-800/70 hover:text-slate-200'
              }`}
            >
              <span className="flex items-center gap-3">
                <Icon className="h-4 w-4" />
                {isAgent && item.agentLabel ? item.agentLabel : item.label}
              </span>
              {item.id === 'dashboard' && attentionTotal > 0 && (
                <span
                  title={`${attentionTotal} atendimento(s) aguardando atenção humana`}
                  className="ml-2 inline-flex items-center gap-1 rounded-full bg-amber-400 px-2 py-0.5 text-[11px] font-extrabold text-slate-950"
                >
                  <BellRing className="h-3 w-3 animate-pulse" />
                  {attentionTotal}
                </span>
              )}
              {item.id === 'calendar' && calendarPendingCount > 0 && (
                <span
                  title={`${calendarPendingCount} sugestão(ões) de evento aguardando aprovação`}
                  className="ml-2 rounded-full bg-amber-400 px-2 py-0.5 text-[11px] font-extrabold text-slate-950"
                >
                  {calendarPendingCount}
                </span>
              )}
              {item.id === 'conversations' && (unreadTotal > 0 || attentionTotal > 0) && (
                <span className="ml-2 flex items-center gap-1">
                  {attentionTotal > 0 && (
                    <span
                      title={`${attentionTotal} conversa(s) precisando de atenção humana`}
                      className="inline-flex items-center gap-0.5 rounded-full bg-amber-400/20 px-1.5 py-0.5 text-[10px] font-bold text-amber-300 ring-1 ring-amber-400/40"
                    >
                      <BellRing className="h-2.5 w-2.5" />
                      {attentionTotal}
                    </span>
                  )}
                  {unreadTotal > 0 && (
                    <span className="rounded-full bg-emerald-500 px-2 py-0.5 text-[11px] font-bold text-slate-950">
                      {unreadTotal}
                    </span>
                  )}
                </span>
              )}
            </a>
          );
        })}
      </nav>

      <div className="hidden shrink-0 space-y-2.5 border-t border-slate-800 p-3.5 lg:mt-auto lg:block">
        <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-3">
          <div className="mb-2 flex items-center justify-between">
            <span className="text-[11px] font-medium uppercase tracking-wider text-slate-500">
              {isAgent ? 'WhatsApp da Empresa' : 'Seu WhatsApp'}
            </span>
          </div>
          <StatusBadge status={waState.status} />
          {waState.connectedPhone && (
            <p className="mt-2 truncate text-xs text-slate-400">
              +{waState.connectedPhone}
            </p>
          )}
          {isAgent && (
            <p className="mt-1 text-[10px] text-slate-500">
              Conexão herdada (somente leitura)
            </p>
          )}
        </div>

        {!isAgent && (
          <>
            <button
              onClick={onToggleGlobalPause}
              className={`flex w-full items-center justify-center gap-2 rounded-xl px-3 py-2.5 text-xs font-semibold transition ${
                waState.globalAutomationPaused
                  ? 'bg-amber-500/20 text-amber-300 ring-1 ring-amber-500/40 hover:bg-amber-500/30'
                  : 'bg-slate-800 text-slate-200 hover:bg-slate-700'
              }`}
            >
              {waState.globalAutomationPaused ? (
                <>
                  <PlayCircle className="h-4 w-4" />
                  Retomar Automação Global
                </>
              ) : (
                <>
                  <PauseCircle className="h-4 w-4" />
                  Pausar Automação Global
                </>
              )}
            </button>

            <button
              type="button"
              disabled={waState.globalAutomationPaused}
              onClick={onToggleNewConversationMode}
              title={
                waState.globalAutomationPaused
                  ? 'Ative a Automação Global acima para escolher o modo inicial de novas mensagens'
                  : waState.defaultNewConversationMode === 'MANUAL'
                    ? 'Novas conversas começam no Manual (sem IA). Conversas já no Automático continuam com IA. Clique para alternar.'
                    : 'Novas conversas começam no Automático (com IA). Clique para mudar para Manual (sem IA).'
              }
              className={`flex w-full items-center justify-center gap-2 rounded-xl px-3 py-2 text-xs font-semibold transition disabled:cursor-not-allowed disabled:opacity-45 ${
                waState.defaultNewConversationMode === 'MANUAL'
                  ? 'bg-sky-500/15 text-sky-200 ring-1 ring-sky-500/35 hover:bg-sky-500/25'
                  : 'bg-emerald-500/15 text-emerald-200 ring-1 ring-emerald-500/35 hover:bg-emerald-500/25'
              }`}
            >
              {waState.defaultNewConversationMode === 'MANUAL' ? (
                <>
                  <User className="h-3.5 w-3.5 shrink-0" />
                  <span>Novas msgs: Manual (Sem IA)</span>
                </>
              ) : (
                <>
                  <Bot className="h-3.5 w-3.5 shrink-0" />
                  <span>Novas msgs: IA Automática</span>
                </>
              )}
            </button>

            {/* Barra de Uso da IA (Hoje / Mês) logo acima da conta */}
            <button
              type="button"
              onClick={() => onSelectTab('settings')}
              title={
                aiUsage
                  ? `Hoje: ${aiUsage.requestsToday}/${aiUsage.dailyRequestLimit} req • ${aiUsage.inputTokensToday.toLocaleString('pt-BR')} in / ${aiUsage.outputTokensToday.toLocaleString('pt-BR')} out tokens • Mês: ${aiUsage.requestsMonth} req (${formatTokens(aiUsage.totalTokensMonth)} tokens) • Modelo: ${aiUsage.model}`
                  : 'Carregando consumo da IA...'
              }
              className="block w-full rounded-xl border border-slate-800 bg-slate-950/60 p-3 text-left transition hover:border-slate-700"
            >
              <div className="flex items-center justify-between text-[11px]">
                <span className="flex items-center gap-1.5 font-semibold text-slate-300">
                  <Sparkles className="h-3.5 w-3.5 text-emerald-400" />
                  Uso da IA (Hoje)
                </span>
                <span className="font-mono font-semibold text-white">
                  {aiUsage ? `${aiUsage.requestsToday}/${aiUsage.dailyRequestLimit}` : '0/250'}
                </span>
              </div>

              <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-slate-800">
                <div
                  className={`h-full rounded-full transition-all duration-500 ${barColor}`}
                  style={{ width: `${usagePct}%` }}
                />
              </div>

              <div className="mt-1.5 flex items-center justify-between text-[10px] text-slate-400">
                <span>
                  {aiUsage ? `${formatTokens(aiUsage.totalTokensToday)} tokens` : '0 tokens'}
                  {aiUsage && aiUsage.visionToday > 0
                    ? ` • ${aiUsage.visionToday} img`
                    : ''}
                  {aiUsage && aiUsage.audioToday > 0
                    ? ` • ${aiUsage.audioToday} áud`
                    : ''}
                </span>
                <span>
                  Mês: {aiUsage ? aiUsage.requestsMonth : 0} req
                </span>
              </div>
            </button>
          </>
        )}

        {/* Perfil do Usuário + Logout */}
        <div className="flex items-center justify-between gap-2 rounded-xl border border-slate-800 bg-slate-950/60 p-2.5">
          <div className="flex min-w-0 items-center gap-2.5">
            {user.avatarUrl ? (
              <img
                src={user.avatarUrl}
                alt={user.name}
                referrerPolicy="no-referrer"
                className="h-8 w-8 shrink-0 rounded-full object-cover"
              />
            ) : (
              <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-emerald-500/20 text-xs font-bold text-emerald-300">
                {user.name.slice(0, 2).toUpperCase()}
              </div>
            )}
            <div className="min-w-0">
              <p className="truncate text-xs font-semibold text-white">
                {user.name}
              </p>
              <p className="truncate text-[10px] text-slate-400">{user.email}</p>
            </div>
          </div>
          <button
            onClick={onLogout}
            title="Sair da conta"
            className="shrink-0 rounded-lg p-1.5 text-slate-400 transition hover:bg-rose-500/15 hover:text-rose-300"
          >
            <LogOut className="h-4 w-4" />
          </button>
        </div>
      </div>
    </aside>
  );
}
