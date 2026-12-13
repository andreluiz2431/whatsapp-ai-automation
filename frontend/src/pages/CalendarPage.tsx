import {
  AlertTriangle,
  ArrowRight,
  Bell,
  Calendar,
  CalendarCheck,
  CalendarClock,
  CalendarPlus,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Edit3,
  ExternalLink,
  Link2,
  Loader2,
  MapPin,
  Plus,
  RefreshCw,
  Save,
  Settings,
  Sparkles,
  Trash2,
  Unlink,
  X,
} from 'lucide-react';
import { FormEvent, useCallback, useEffect, useState } from 'react';
import { api } from '../lib/api';
import { socket } from '../lib/socket';
import {
  CalendarConflictCheck,
  CalendarEventSuggestion,
  CalendarListOption,
  CalendarOverviewResponse,
} from '../types';

interface Props {
  userEmail?: string;
  isAdmin?: boolean;
  onOpenConversation: (conversationId: string) => void;
  onPendingCountChange?: (count: number) => void;
  oauthNotice?: { ok: boolean; message: string } | null;
  onClearOAuthNotice?: () => void;
}

type CalendarTab = 'suggestions' | 'events' | 'settings';

const REMINDER_PRESETS: Array<{ minutes: number; label: string }> = [
  { minutes: 5, label: '5 min' },
  { minutes: 10, label: '10 min' },
  { minutes: 15, label: '15 min' },
  { minutes: 30, label: '30 min' },
  { minutes: 60, label: '1 hora' },
  { minutes: 120, label: '2 horas' },
  { minutes: 1440, label: '1 dia' },
];

function toDatetimeLocalValue(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(
    d.getHours()
  )}:${pad(d.getMinutes())}`;
}

function formatDateTimeRange(startIso: string, endIso: string): string {
  const s = new Date(startIso);
  const e = new Date(endIso);
  if (Number.isNaN(s.getTime())) return startIso;
  const datePart = s.toLocaleDateString('pt-BR', {
    weekday: 'short',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  });
  const startTime = s.toLocaleTimeString('pt-BR', {
    hour: '2-digit',
    minute: '2-digit',
  });
  const endTime = Number.isNaN(e.getTime())
    ? ''
    : e.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
  return endTime ? `${datePart} • ${startTime} – ${endTime}` : `${datePart} • ${startTime}`;
}

function formatReminderLabel(min: number): string {
  if (min >= 1440) return `${Math.round(min / 1440)} dia(s)`;
  if (min >= 60) return `${Math.round(min / 60)}h`;
  return `${min} min`;
}

export function CalendarPage({
  userEmail,
  isAdmin = false,
  onOpenConversation,
  onPendingCountChange,
  oauthNotice,
  onClearOAuthNotice,
}: Props) {
  const [tab, setTab] = useState<CalendarTab>('suggestions');
  const [overview, setOverview] = useState<CalendarOverviewResponse | null>(
    null
  );
  const [loading, setLoading] = useState(true);
  const [calendars, setCalendars] = useState<CalendarListOption[]>([]);
  const [loadingCalendars, setLoadingCalendars] = useState(false);

  // Detecção manual em conversa
  const [detectConvId, setDetectConvId] = useState('');
  const [detecting, setDetecting] = useState(false);
  const [detectBanner, setDetectBanner] = useState<{
    ok: boolean;
    message: string;
  } | null>(null);

  // Edição inline de sugestão
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editStart, setEditStart] = useState('');
  const [editEnd, setEditEnd] = useState('');
  const [editLocation, setEditLocation] = useState('');
  const [editDescription, setEditDescription] = useState('');
  const [editReminders, setEditReminders] = useState<number[]>([30, 10]);
  const [savingEdit, setSavingEdit] = useState(false);

  // Aprovação / Rejeição
  const [actionId, setActionId] = useState<string | null>(null);
  const [conflictPrompt, setConflictPrompt] = useState<{
    suggestionId: string;
    message: string;
    conflicts: CalendarConflictCheck['conflicts'];
  } | null>(null);

  // Modal Novo Evento Manual
  const [showNewModal, setShowNewModal] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const [newStart, setNewStart] = useState('');
  const [newEnd, setNewEnd] = useState('');
  const [newLocation, setNewLocation] = useState('');
  const [newDescription, setNewDescription] = useState('');
  const [newApproveNow, setNewApproveNow] = useState(true);
  const [creatingEvent, setCreatingEvent] = useState(false);

  // Form de Configurações
  const [cfgEnabled, setCfgEnabled] = useState(false);
  const [cfgAutoDetect, setCfgAutoDetect] = useState(true);
  const [cfgInjectAvail, setCfgInjectAvail] = useState(true);
  const [cfgClientId, setCfgClientId] = useState('');
  const [cfgClientSecret, setCfgClientSecret] = useState('');
  const [cfgCalendarId, setCfgCalendarId] = useState('primary');
  const [cfgCalendarName, setCfgCalendarName] = useState('Agenda Principal');
  const [cfgTimezone, setCfgTimezone] = useState('America/Sao_Paulo');
  const [cfgDuration, setCfgDuration] = useState(60);
  const [cfgReminders, setCfgReminders] = useState<number[]>([30, 10]);
  const [cfgEmailReminder, setCfgEmailReminder] = useState(0);
  const [savingConfig, setSavingConfig] = useState(false);
  const [savedConfigBanner, setSavedConfigBanner] = useState(false);
  const [connectingOAuth, setConnectingOAuth] = useState(false);
  const [copiedUri, setCopiedUri] = useState(false);

  const loadOverview = useCallback(async () => {
    try {
      const data = await api.get<CalendarOverviewResponse>('/calendar/overview');
      setOverview(data);
      onPendingCountChange?.(data.pendingCount || 0);

      setCfgEnabled(data.config.enabled);
      setCfgAutoDetect(data.config.autoDetectFromChats);
      setCfgInjectAvail(data.config.injectAvailabilityToAi);
      setCfgClientId(data.config.googleClientId || '');
      setCfgCalendarId(data.config.calendarId || 'primary');
      setCfgCalendarName(data.config.calendarName || 'Agenda Principal');
      setCfgTimezone(data.config.timezone || 'America/Sao_Paulo');
      setCfgDuration(data.config.defaultDurationMin || 60);
      setCfgReminders(
        data.config.reminderMinutes?.length ? data.config.reminderMinutes : [30, 10]
      );
      setCfgEmailReminder(data.config.emailReminderMinutes || 0);

      if (!detectConvId && data.recentConversations.length > 0) {
        setDetectConvId(data.recentConversations[0].id);
      }
    } catch {
      // ignora
    } finally {
      setLoading(false);
    }
  }, [detectConvId, onPendingCountChange]);

  const loadGoogleCalendars = async () => {
    setLoadingCalendars(true);
    try {
      const res = await api.get<{ calendars: CalendarListOption[] }>(
        '/calendar/calendars'
      );
      setCalendars(res.calendars || []);
    } catch (err) {
      alert(
        err instanceof Error
          ? err.message
          : 'Erro ao listar agendas da conta Google.'
      );
    } finally {
      setLoadingCalendars(false);
    }
  };

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  useEffect(() => {
    const onUpdated = () => void loadOverview();
    socket.on('calendar:updated', onUpdated);
    return () => {
      socket.off('calendar:updated', onUpdated);
    };
  }, [loadOverview]);

  useEffect(() => {
    if (overview?.config.isConnected && tab === 'settings' && calendars.length === 0) {
      void loadGoogleCalendars();
    }
  }, [overview?.config.isConnected, tab, calendars.length]);

  const handleSaveConfig = async (e?: FormEvent) => {
    e?.preventDefault();
    setSavingConfig(true);
    setSavedConfigBanner(false);
    try {
      await api.put('/calendar/config', {
        enabled: cfgEnabled,
        autoDetectFromChats: cfgAutoDetect,
        injectAvailabilityToAi: cfgInjectAvail,
        googleClientId: cfgClientId,
        ...(cfgClientSecret.trim() ? { googleClientSecret: cfgClientSecret } : {}),
        calendarId: cfgCalendarId,
        calendarName: cfgCalendarName,
        timezone: cfgTimezone,
        defaultDurationMin: cfgDuration,
        reminderMinutes: cfgReminders,
        emailReminderMinutes: cfgEmailReminder,
      });
      setCfgClientSecret('');
      setSavedConfigBanner(true);
      setTimeout(() => setSavedConfigBanner(false), 3000);
      await loadOverview();
    } catch (err) {
      alert(
        err instanceof Error
          ? err.message
          : 'Erro ao salvar configurações da Agenda.'
      );
    } finally {
      setSavingConfig(false);
    }
  };

  const handleConnectGoogle = async () => {
    setConnectingOAuth(true);
    try {
      // Salva credenciais digitadas antes de abrir o OAuth
      if (cfgClientId.trim() || cfgClientSecret.trim()) {
        await api.put('/calendar/config', {
          googleClientId: cfgClientId,
          ...(cfgClientSecret.trim()
            ? { googleClientSecret: cfgClientSecret }
            : {}),
        });
        setCfgClientSecret('');
      }
      const res = await api.get<{ authUrl: string }>('/calendar/oauth/url');
      window.location.href = res.authUrl;
    } catch (err) {
      alert(
        err instanceof Error
          ? err.message
          : 'Erro ao iniciar conexão com Google Agenda.'
      );
      setConnectingOAuth(false);
    }
  };

  const handleDisconnectGoogle = async () => {
    if (!confirm('Desconectar sua conta do Google Agenda?')) return;
    try {
      await api.post('/calendar/disconnect');
      setCalendars([]);
      await loadOverview();
    } catch (err) {
      alert(
        err instanceof Error
          ? err.message
          : 'Erro ao desconectar Google Agenda.'
      );
    }
  };

  const handleDetectFromConversation = async () => {
    if (!detectConvId || detecting) return;
    setDetecting(true);
    setDetectBanner(null);
    try {
      const res = await api.post<{
        detected: boolean;
        updatedExisting?: boolean;
        reason?: string;
        suggestion?: CalendarEventSuggestion;
      }>(`/calendar/detect/${detectConvId}`);
      if (res.detected && res.suggestion) {
        setDetectBanner({
          ok: true,
          message: `Compromisso ${res.updatedExisting ? 'atualizado' : 'detectado'}: "${res.suggestion.title}" — pronto para aprovar abaixo!`,
        });
        await loadOverview();
      } else {
        setDetectBanner({
          ok: false,
          message:
            res.reason ||
            'Nenhum compromisso com data e horário definidos encontrado nesta conversa.',
        });
      }
    } catch (err) {
      setDetectBanner({
        ok: false,
        message:
          err instanceof Error ? err.message : 'Erro ao analisar conversa.',
      });
    } finally {
      setDetecting(false);
    }
  };

  const startEditingSuggestion = (s: CalendarEventSuggestion) => {
    setEditingId(s.id);
    setEditTitle(s.title);
    setEditStart(toDatetimeLocalValue(s.startAt));
    setEditEnd(toDatetimeLocalValue(s.endAt));
    setEditLocation(s.location || '');
    setEditDescription(s.description || '');
    setEditReminders(s.reminderMinutes?.length ? s.reminderMinutes : [30, 10]);
  };

  const handleSaveSuggestionEdit = async (e: FormEvent, id: string) => {
    e.preventDefault();
    setSavingEdit(true);
    try {
      await api.patch(`/calendar/suggestions/${id}`, {
        title: editTitle,
        startAt: new Date(editStart).toISOString(),
        endAt: new Date(editEnd).toISOString(),
        location: editLocation,
        description: editDescription,
        reminderMinutes: editReminders,
      });
      setEditingId(null);
      await loadOverview();
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Erro ao salvar alterações.');
    } finally {
      setSavingEdit(false);
    }
  };

  const handleApproveSuggestion = async (
    s: CalendarEventSuggestion,
    forceIgnoreConflict = false
  ) => {
    if (!overview?.config.isConnected) {
      alert(
        'Conecte sua conta do Google Agenda na aba "Conexão & Configurações" antes de aprovar o envio.'
      );
      setTab('settings');
      return;
    }
    setActionId(s.id);
    setConflictPrompt(null);
    try {
      await api.post(`/calendar/suggestions/${s.id}/approve`, {
        forceIgnoreConflict,
      });
      await loadOverview();
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : 'Erro ao aprovar e enviar ao Google Agenda.';
      if (msg.toLowerCase().includes('conflito')) {
        setConflictPrompt({
          suggestionId: s.id,
          message: msg,
          conflicts: s.conflictCheck?.conflicts || [],
        });
      } else {
        alert(msg);
      }
    } finally {
      setActionId(null);
    }
  };

  const handleRejectSuggestion = async (id: string) => {
    setActionId(id);
    try {
      await api.post(`/calendar/suggestions/${id}/reject`);
      await loadOverview();
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Erro ao rejeitar sugestão.');
    } finally {
      setActionId(null);
    }
  };

  const handleDeleteSuggestion = async (id: string) => {
    try {
      await api.del(`/calendar/suggestions/${id}`);
      await loadOverview();
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Erro ao excluir sugestão.');
    }
  };

  const handleDeleteGoogleEvent = async (eventId: string, title: string) => {
    if (!confirm(`Excluir o evento "${title}" diretamente do Google Agenda?`))
      return;
    try {
      await api.del(`/calendar/events/${encodeURIComponent(eventId)}`);
      await loadOverview();
    } catch (err) {
      alert(
        err instanceof Error
          ? err.message
          : 'Erro ao excluir evento do Google Agenda.'
      );
    }
  };

  const openNewEventModal = () => {
    const start = new Date();
    start.setMinutes(0, 0, 0);
    start.setHours(start.getHours() + 1);
    const dur = overview?.config.defaultDurationMin || 60;
    const end = new Date(start.getTime() + dur * 60 * 1000);
    setNewTitle('');
    setNewStart(toDatetimeLocalValue(start.toISOString()));
    setNewEnd(toDatetimeLocalValue(end.toISOString()));
    setNewLocation('');
    setNewDescription('');
    setNewApproveNow(Boolean(overview?.config.isConnected));
    setShowNewModal(true);
  };

  const handleCreateManualEvent = async (e: FormEvent) => {
    e.preventDefault();
    if (!newTitle.trim() || !newStart || !newEnd) return;
    setCreatingEvent(true);
    try {
      await api.post('/calendar/suggestions', {
        title: newTitle.trim(),
        startAt: new Date(newStart).toISOString(),
        endAt: new Date(newEnd).toISOString(),
        location: newLocation.trim(),
        description: newDescription.trim(),
        approveImmediately: newApproveNow && Boolean(overview?.config.isConnected),
      });
      setShowNewModal(false);
      await loadOverview();
    } catch (err) {
      alert(
        err instanceof Error ? err.message : 'Erro ao criar evento na agenda.'
      );
    } finally {
      setCreatingEvent(false);
    }
  };

  const toggleReminderChip = (
    list: number[],
    setter: (next: number[]) => void,
    minutes: number
  ) => {
    if (list.includes(minutes)) {
      setter(list.filter((m) => m !== minutes));
    } else if (list.length < 4) {
      setter([...list, minutes].sort((a, b) => b - a));
    }
  };

  if (loading && !overview) {
    return (
      <div className="p-8 text-center text-sm text-slate-400">
        Carregando módulo Agenda Google...
      </div>
    );
  }

  const cfg = overview?.config;
  const pendingSuggestions = (overview?.suggestions || []).filter(
    (s) => s.status === 'PENDING'
  );
  const historySuggestions = (overview?.suggestions || []).filter(
    (s) => s.status !== 'PENDING'
  );
  const upcomingEvents = overview?.upcomingEvents || [];

  // Agrupa eventos futuros por dia
  const groupedEvents = upcomingEvents.reduce<
    Array<{ dayLabel: string; items: typeof upcomingEvents }>
  >((acc, ev) => {
    const d = new Date(ev.start);
    const dayLabel = Number.isNaN(d.getTime())
      ? ev.start
      : d.toLocaleDateString('pt-BR', {
          weekday: 'long',
          day: '2-digit',
          month: '2-digit',
        });
    const last = acc[acc.length - 1];
    if (last && last.dayLabel === dayLabel) {
      last.items.push(ev);
    } else {
      acc.push({ dayLabel, items: [ev] });
    }
    return acc;
  }, []);

  return (
    <div className="mx-auto max-w-6xl space-y-5">
      {/* Cabeçalho */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="flex items-center gap-2.5 text-2xl font-bold tracking-tight text-white">
            <Calendar className="h-6 w-6 text-emerald-400" />
            Agenda Google (Assistente IA)
          </h2>
          <p className="text-sm text-slate-400">
            A IA consulta seus horários livres ao conversar com clientes e prepara sugestões de eventos para você aprovar com 1 clique.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={openNewEventModal}
            className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-500 px-3.5 py-2 text-xs font-bold text-slate-950 transition hover:bg-emerald-400"
          >
            <CalendarPlus className="h-4 w-4" />
            Novo Evento
          </button>
          <button
            type="button"
            onClick={() => void loadOverview()}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 text-xs font-semibold text-slate-300 transition hover:bg-slate-800"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Atualizar
          </button>
        </div>
      </div>

      {/* Banner de retorno do OAuth */}
      {oauthNotice && (
        <div
          className={`flex items-center justify-between gap-3 rounded-2xl border p-4 text-xs ${
            oauthNotice.ok
              ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-200'
              : 'border-rose-500/40 bg-rose-500/15 text-rose-200'
          }`}
        >
          <div className="flex items-center gap-2">
            {oauthNotice.ok ? (
              <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
            ) : (
              <AlertTriangle className="h-4 w-4 shrink-0 text-rose-400" />
            )}
            <span>{oauthNotice.message}</span>
          </div>
          {onClearOAuthNotice && (
            <button
              type="button"
              onClick={onClearOAuthNotice}
              className="text-slate-300 hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>
      )}

      {/* Barra de Status Rápido */}
      <div className="grid gap-3 sm:grid-cols-3">
        <div
          onClick={() => setTab('settings')}
          className="cursor-pointer rounded-2xl border border-slate-800 bg-slate-900/70 p-4 transition hover:border-slate-700"
        >
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>Conexão Google Agenda</span>
            <Link2
              className={`h-4 w-4 ${
                cfg?.isConnected ? 'text-emerald-400' : 'text-amber-400'
              }`}
            />
          </div>
          <p className="mt-1.5 truncate text-sm font-bold text-white">
            {cfg?.isConnected
              ? cfg.googleEmail || 'Conta Conectada'
              : 'Não conectado'}
          </p>
          <p
            className={`mt-0.5 text-[11px] ${
              cfg?.isConnected ? 'text-emerald-400' : 'text-amber-300'
            }`}
          >
            {cfg?.isConnected
              ? `Agenda: ${cfg.calendarName}`
              : 'Clique para conectar em 30s'}
          </p>
        </div>

        <div
          onClick={() => setTab('suggestions')}
          className="cursor-pointer rounded-2xl border border-slate-800 bg-slate-900/70 p-4 transition hover:border-slate-700"
        >
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>Sugestões Aguardando Aprovação</span>
            <Sparkles className="h-4 w-4 text-amber-400" />
          </div>
          <p className="mt-1.5 text-2xl font-extrabold text-white">
            {pendingSuggestions.length}
          </p>
          <p className="mt-0.5 text-[11px] text-slate-400">
            {cfg?.autoDetectFromChats
              ? 'Detecção automática nas conversas ativa'
              : 'Detecção automática pausada'}
          </p>
        </div>

        <div
          onClick={() => setTab('events')}
          className="cursor-pointer rounded-2xl border border-slate-800 bg-slate-900/70 p-4 transition hover:border-slate-700"
        >
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>Próximos Compromissos (14 dias)</span>
            <CalendarCheck className="h-4 w-4 text-sky-400" />
          </div>
          <p className="mt-1.5 text-2xl font-extrabold text-white">
            {upcomingEvents.length}
          </p>
          <p className="mt-0.5 text-[11px] text-slate-400">
            {cfg?.injectAvailabilityToAi
              ? 'IA evita conflitos ao agendar'
              : 'Consulta de disponibilidade pausada'}
          </p>
        </div>
      </div>

      {/* Abas */}
      <div className="flex flex-wrap gap-2">
        {[
          {
            id: 'suggestions' as CalendarTab,
            label:
              pendingSuggestions.length > 0
                ? `Sugestões da IA (${pendingSuggestions.length})`
                : 'Sugestões da IA',
            icon: Sparkles,
          },
          {
            id: 'events' as CalendarTab,
            label: `Próximos Compromissos (${upcomingEvents.length})`,
            icon: CalendarClock,
          },
          {
            id: 'settings' as CalendarTab,
            label: 'Conexão & Configurações',
            icon: Settings,
          },
        ].map((t) => {
          const Icon = t.icon;
          const active = tab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={`inline-flex items-center gap-2 rounded-xl px-4 py-2.5 text-xs font-semibold transition ${
                active
                  ? 'bg-emerald-500/20 text-emerald-300 ring-1 ring-emerald-500/40'
                  : 'bg-slate-900 text-slate-400 hover:bg-slate-800 hover:text-slate-200'
              }`}
            >
              <Icon className="h-4 w-4" />
              {t.label}
            </button>
          );
        })}
      </div>

      {/* ABA 1: SUGESTÕES DA IA */}
      {tab === 'suggestions' && (
        <div className="space-y-5">
          {!cfg?.isConnected && (
            <div className="flex flex-col gap-3 rounded-2xl border border-amber-500/35 bg-amber-500/10 p-4 text-xs text-amber-100 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex items-start gap-2.5">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
                <div>
                  <p className="font-bold text-amber-200">
                    Conecte sua conta do Google Agenda para ativar o assistente completo
                  </p>
                  <p className="mt-0.5 text-amber-100/80">
                    Com o Google Agenda conectado, a IA verifica horários livres, evita conflitos e envia seus eventos aprovados direto para sua agenda com lembretes.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setTab('settings')}
                className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-xl bg-amber-400 px-3.5 py-2 text-xs font-bold text-slate-950 hover:bg-amber-300"
              >
                Configurar Conexão
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            </div>
          )}

          {/* Barra: Analisar conversa manualmente agora */}
          <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4">
            <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center">
              <div className="min-w-0 flex-1">
                <p className="text-xs font-bold text-white">
                  Extrair compromisso de uma conversa agora
                </p>
                <p className="text-[11px] text-slate-400">
                  Escolha uma conversa recente para a IA ler as últimas mensagens e criar uma sugestão de agendamento pronta para aprovar.
                </p>
              </div>
              <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                <select
                  value={detectConvId}
                  onChange={(e) => setDetectConvId(e.target.value)}
                  className="max-w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white sm:w-64"
                >
                  {(overview?.recentConversations || []).length === 0 ? (
                    <option value="">Nenhuma conversa encontrada</option>
                  ) : (
                    (overview?.recentConversations || []).map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.contactName} (+{c.contactPhone})
                      </option>
                    ))
                  )}
                </select>
                <button
                  type="button"
                  disabled={!detectConvId || detecting}
                  onClick={() => void handleDetectFromConversation()}
                  className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-xl bg-violet-500/20 px-3.5 py-2 text-xs font-semibold text-violet-200 ring-1 ring-violet-500/40 transition hover:bg-violet-500/30 disabled:opacity-50"
                >
                  {detecting ? (
                    <>
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      Analisando...
                    </>
                  ) : (
                    <>
                      <Sparkles className="h-3.5 w-3.5" />
                      Detectar Compromisso
                    </>
                  )}
                </button>
              </div>
            </div>

            {detectBanner && (
              <div
                className={`mt-3 rounded-xl border px-3 py-2 text-xs ${
                  detectBanner.ok
                    ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-200'
                    : 'border-amber-500/35 bg-amber-500/10 text-amber-200'
                }`}
              >
                {detectBanner.message}
              </div>
            )}
          </div>

          {/* Lista de Sugestões Pendentes */}
          {pendingSuggestions.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-slate-800 bg-slate-900/40 px-6 py-12 text-center">
              <CalendarCheck className="mx-auto mb-3 h-10 w-10 text-emerald-400/60" />
              <p className="text-sm font-semibold text-white">
                Nenhuma sugestão pendente no momento
              </p>
              <p className="mx-auto mt-1 max-w-md text-xs text-slate-400">
                Quando um cliente combinar dia e horário em uma conversa no WhatsApp (ou quando você clicar em &quot;Detectar Compromisso&quot;), o rascunho aparecerá aqui para aprovação com 1 clique.
              </p>
            </div>
          ) : (
            <div className="grid gap-4 lg:grid-cols-2">
              {pendingSuggestions.map((s) => {
                const isEditing = editingId === s.id;
                const isBusy = actionId === s.id;
                const conflict = s.conflictCheck;
                const hasConflict = Boolean(conflict?.hasConflict);

                return (
                  <div
                    key={s.id}
                    className={`flex flex-col justify-between rounded-2xl border p-4 transition ${
                      hasConflict
                        ? 'border-rose-500/50 bg-rose-500/5'
                        : 'border-amber-400/35 bg-slate-900/80'
                    }`}
                  >
                    <div>
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="rounded-md bg-amber-400/20 px-2 py-0.5 text-[10px] font-bold text-amber-300">
                              Aguardando Aprovação
                            </span>
                            {conflict?.checked &&
                              (hasConflict ? (
                                <span className="inline-flex items-center gap-1 rounded-md bg-rose-500/20 px-2 py-0.5 text-[10px] font-bold text-rose-200 ring-1 ring-rose-500/40">
                                  <AlertTriangle className="h-3 w-3" />
                                  Conflito de Horário
                                </span>
                              ) : (
                                <span className="inline-flex items-center gap-1 rounded-md bg-emerald-500/15 px-2 py-0.5 text-[10px] font-semibold text-emerald-300">
                                  <Check className="h-3 w-3" />
                                  Horário Livre
                                </span>
                              ))}
                          </div>
                          <h3 className="mt-1.5 text-sm font-bold text-white">
                            {s.title}
                          </h3>
                        </div>

                        <div className="flex items-center gap-1">
                          {s.conversationId && (
                            <button
                              type="button"
                              onClick={() =>
                                onOpenConversation(s.conversationId!)
                              }
                              className="rounded-lg border border-slate-700 bg-slate-800 px-2 py-1 text-[10px] font-semibold text-slate-200 hover:bg-slate-700"
                            >
                              Ver Chat
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() =>
                              isEditing
                                ? setEditingId(null)
                                : startEditingSuggestion(s)
                            }
                            className="inline-flex items-center gap-1 rounded-lg bg-slate-800 px-2 py-1 text-[10px] font-semibold text-slate-200 hover:bg-slate-700"
                          >
                            <Edit3 className="h-3 w-3" />
                            {isEditing ? 'Fechar' : 'Editar'}
                          </button>
                        </div>
                      </div>

                      {isEditing ? (
                        <form
                          onSubmit={(e) => void handleSaveSuggestionEdit(e, s.id)}
                          className="mt-3 space-y-2.5 text-xs"
                        >
                          <div>
                            <label className="mb-1 block text-[11px] text-slate-400">
                              Título do Evento
                            </label>
                            <input
                              required
                              value={editTitle}
                              onChange={(e) => setEditTitle(e.target.value)}
                              className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs text-white"
                            />
                          </div>
                          <div className="grid gap-2 sm:grid-cols-2">
                            <div>
                              <label className="mb-1 block text-[11px] text-slate-400">
                                Início
                              </label>
                              <input
                                required
                                type="datetime-local"
                                value={editStart}
                                onChange={(e) => setEditStart(e.target.value)}
                                className="w-full rounded-xl border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-white"
                              />
                            </div>
                            <div>
                              <label className="mb-1 block text-[11px] text-slate-400">
                                Término
                              </label>
                              <input
                                required
                                type="datetime-local"
                                value={editEnd}
                                onChange={(e) => setEditEnd(e.target.value)}
                                className="w-full rounded-xl border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-white"
                              />
                            </div>
                          </div>
                          <div>
                            <label className="mb-1 block text-[11px] text-slate-400">
                              Local / Link (opcional)
                            </label>
                            <input
                              value={editLocation}
                              onChange={(e) => setEditLocation(e.target.value)}
                              placeholder="Ex: Online, Escritório, Telefone"
                              className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs text-white"
                            />
                          </div>
                          <div>
                            <label className="mb-1 block text-[11px] text-slate-400">
                              Descrição / Lembrete
                            </label>
                            <textarea
                              rows={2}
                              value={editDescription}
                              onChange={(e) =>
                                setEditDescription(e.target.value)
                              }
                              className="w-full rounded-xl border border-slate-700 bg-slate-950 p-2.5 text-xs text-white"
                            />
                          </div>
                          <div>
                            <span className="mb-1 block text-[11px] text-slate-400">
                              Lembretes no Google Agenda:
                            </span>
                            <div className="flex flex-wrap gap-1">
                              {REMINDER_PRESETS.map((p) => (
                                <button
                                  key={p.minutes}
                                  type="button"
                                  onClick={() =>
                                    toggleReminderChip(
                                      editReminders,
                                      setEditReminders,
                                      p.minutes
                                    )
                                  }
                                  className={`rounded-md px-2 py-0.5 text-[10px] font-semibold transition ${
                                    editReminders.includes(p.minutes)
                                      ? 'bg-emerald-500/25 text-emerald-200 ring-1 ring-emerald-500/40'
                                      : 'bg-slate-800 text-slate-400 hover:text-white'
                                  }`}
                                >
                                  {p.label}
                                </button>
                              ))}
                            </div>
                          </div>
                          <div className="flex justify-end gap-2 pt-1">
                            <button
                              type="button"
                              onClick={() => setEditingId(null)}
                              className="rounded-lg border border-slate-700 px-3 py-1.5 text-[11px] text-slate-300"
                            >
                              Cancelar
                            </button>
                            <button
                              type="submit"
                              disabled={savingEdit}
                              className="inline-flex items-center gap-1 rounded-lg bg-emerald-500 px-3 py-1.5 text-[11px] font-bold text-slate-950 hover:bg-emerald-400"
                            >
                              <Save className="h-3 w-3" />
                              {savingEdit ? 'Salvando...' : 'Salvar e Revalidar'}
                            </button>
                          </div>
                        </form>
                      ) : (
                        <div className="mt-3 space-y-2 text-xs">
                          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-emerald-300">
                            <span className="inline-flex items-center gap-1.5 font-semibold">
                              <Clock className="h-3.5 w-3.5" />
                              {formatDateTimeRange(s.startAt, s.endAt)}
                            </span>
                          </div>

                          {(s.contactName || s.contactPhone) && (
                            <p className="text-[11px] text-slate-400">
                              Contato:{' '}
                              <strong className="text-slate-200">
                                {s.contactName || s.contactPhone}
                              </strong>
                              {s.contactPhone ? ` (+${s.contactPhone})` : ''}
                            </p>
                          )}

                          {s.location && (
                            <p className="flex items-center gap-1 text-[11px] text-slate-300">
                              <MapPin className="h-3 w-3 text-slate-400" />
                              {s.location}
                            </p>
                          )}

                          {s.description && (
                            <p className="whitespace-pre-wrap break-words rounded-xl bg-slate-950/70 p-2.5 text-[11px] leading-relaxed text-slate-300">
                              {s.description}
                            </p>
                          )}

                          {s.confidenceNote && (
                            <p className="text-[11px] italic text-amber-200/80">
                              IA detectou: {s.confidenceNote}
                            </p>
                          )}

                          <div className="flex flex-wrap items-center gap-1.5 pt-0.5 text-[10px] text-slate-400">
                            <Bell className="h-3 w-3 text-emerald-400" />
                            <span>Lembretes Google:</span>
                            {(s.reminderMinutes || []).length > 0 ? (
                              s.reminderMinutes.map((m) => (
                                <span
                                  key={m}
                                  className="rounded bg-slate-800 px-1.5 py-0.5 text-slate-200"
                                >
                                  {formatReminderLabel(m)} antes
                                </span>
                              ))
                            ) : (
                              <span>Padrão da agenda</span>
                            )}
                          </div>

                          {hasConflict && conflict?.conflicts && (
                            <div className="rounded-xl border border-rose-500/40 bg-rose-500/15 p-2.5 text-[11px] text-rose-200">
                              <p className="font-bold">
                                ⚠ Conflito encontrado no Google Agenda:
                              </p>
                              {conflict.conflicts.map((c) => (
                                <p key={c.id} className="mt-0.5">
                                  • <strong>{c.title}</strong> (
                                  {formatDateTimeRange(c.start, c.end)})
                                </p>
                              ))}
                              <p className="mt-1 text-[10px] text-rose-200/80">
                                Clique em &quot;Editar&quot; para ajustar o horário ou aprove ignorando o conflito.
                              </p>
                            </div>
                          )}

                          {conflictPrompt?.suggestionId === s.id && (
                            <div className="rounded-xl border border-amber-400/50 bg-amber-500/15 p-2.5 text-[11px] text-amber-100">
                              <p>{conflictPrompt.message}</p>
                              <div className="mt-2 flex flex-wrap gap-2">
                                <button
                                  type="button"
                                  onClick={() => startEditingSuggestion(s)}
                                  className="rounded-lg bg-slate-800 px-2.5 py-1 font-semibold text-white hover:bg-slate-700"
                                >
                                  Ajustar Horário
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    void handleApproveSuggestion(s, true)
                                  }
                                  className="rounded-lg bg-amber-400 px-2.5 py-1 font-bold text-slate-950 hover:bg-amber-300"
                                >
                                  Agendar mesmo com conflito
                                </button>
                              </div>
                            </div>
                          )}
                        </div>
                      )}
                    </div>

                    {!isEditing && (
                      <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-slate-800 pt-3">
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleRejectSuggestion(s.id)}
                          className="inline-flex items-center gap-1 rounded-xl border border-slate-700 bg-slate-800/80 px-3 py-1.5 text-xs font-semibold text-slate-300 hover:bg-rose-500/20 hover:text-rose-200 disabled:opacity-50"
                        >
                          <X className="h-3.5 w-3.5" />
                          Rejeitar
                        </button>

                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() =>
                            void handleApproveSuggestion(s, false)
                          }
                          className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-500 px-4 py-1.5 text-xs font-bold text-slate-950 transition hover:bg-emerald-400 disabled:opacity-50"
                        >
                          {isBusy ? (
                            <>
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                              Agendando...
                            </>
                          ) : (
                            <>
                              <CalendarCheck className="h-3.5 w-3.5" />
                              Aprovar e Enviar ao Google Agenda
                            </>
                          )}
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {/* Histórico de Sugestões Processadas */}
          {historySuggestions.length > 0 && (
            <div className="space-y-2.5">
              <h3 className="text-xs font-bold uppercase tracking-wider text-slate-400">
                Histórico Recente (Aprovadas &amp; Rejeitadas)
              </h3>
              <div className="divide-y divide-slate-800/80 rounded-2xl border border-slate-800 bg-slate-900/60">
                {historySuggestions.slice(0, 15).map((s) => (
                  <div
                    key={s.id}
                    className="flex flex-col gap-2 px-4 py-3 text-xs sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          className={`rounded-md px-2 py-0.5 text-[10px] font-bold ${
                            s.status === 'APPROVED'
                              ? 'bg-emerald-500/15 text-emerald-300'
                              : 'bg-slate-800 text-slate-400'
                          }`}
                        >
                          {s.status === 'APPROVED' ? '✓ Agendado' : 'Rejeitado'}
                        </span>
                        <span className="truncate font-semibold text-white">
                          {s.title}
                        </span>
                      </div>
                      <p className="mt-0.5 text-[11px] text-slate-400">
                        {formatDateTimeRange(s.startAt, s.endAt)}
                        {s.contactName ? ` • ${s.contactName}` : ''}
                      </p>
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                      {s.googleEventLink && (
                        <a
                          href={s.googleEventLink}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1 text-[11px] font-semibold text-emerald-300 hover:bg-emerald-500/20"
                        >
                          Abrir no Google
                          <ExternalLink className="h-3 w-3" />
                        </a>
                      )}
                      <button
                        type="button"
                        onClick={() => void handleDeleteSuggestion(s.id)}
                        title="Remover do histórico"
                        className="rounded-lg p-1 text-slate-500 hover:bg-rose-500/10 hover:text-rose-400"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* ABA 2: PRÓXIMOS COMPROMISSOS (AGENDA GOOGLE AO VIVO) */}
      {tab === 'events' && (
        <div className="space-y-4">
          {overview?.calendarSyncError && (
            <div className="rounded-2xl border border-rose-500/40 bg-rose-500/10 p-4 text-xs text-rose-200">
              <strong>Erro ao sincronizar com Google Agenda:</strong>{' '}
              {overview.calendarSyncError}
            </div>
          )}

          {!cfg?.isConnected ? (
            <div className="rounded-2xl border border-dashed border-slate-800 bg-slate-900/40 px-6 py-12 text-center">
              <Calendar className="mx-auto mb-3 h-10 w-10 text-slate-600" />
              <p className="text-sm font-semibold text-white">
                Google Agenda ainda não conectado
              </p>
              <p className="mt-1 text-xs text-slate-400">
                Conecte sua conta na aba &quot;Conexão &amp; Configurações&quot; para visualizar e gerenciar seus compromissos aqui.
              </p>
              <button
                type="button"
                onClick={() => setTab('settings')}
                className="mt-4 inline-flex items-center gap-1.5 rounded-xl bg-emerald-500 px-4 py-2 text-xs font-bold text-slate-950 hover:bg-emerald-400"
              >
                Conectar Google Agenda
              </button>
            </div>
          ) : groupedEvents.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-slate-800 bg-slate-900/40 px-6 py-12 text-center">
              <CalendarCheck className="mx-auto mb-3 h-10 w-10 text-emerald-400/60" />
              <p className="text-sm font-semibold text-white">
                Agenda livre nos próximos 14 dias
              </p>
              <p className="mt-1 text-xs text-slate-400">
                Nenhum compromisso encontrado em &quot;{cfg.calendarName}&quot;.
              </p>
            </div>
          ) : (
            <div className="space-y-4">
              {groupedEvents.map((group) => (
                <div
                  key={group.dayLabel}
                  className="overflow-hidden rounded-2xl border border-slate-800 bg-slate-900/70"
                >
                  <div className="border-b border-slate-800 bg-slate-950/60 px-4 py-2.5 text-xs font-bold capitalize text-emerald-300">
                    {group.dayLabel}
                  </div>
                  <div className="divide-y divide-slate-800/70">
                    {group.items.map((ev) => (
                      <div
                        key={ev.id}
                        className="flex flex-col gap-2 px-4 py-3 text-xs sm:flex-row sm:items-center sm:justify-between"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="rounded-md bg-slate-800 px-2 py-0.5 font-mono text-[11px] font-semibold text-sky-300">
                              {ev.allDay
                                ? 'Dia inteiro'
                                : `${new Date(ev.start).toLocaleTimeString(
                                    'pt-BR',
                                    { hour: '2-digit', minute: '2-digit' }
                                  )} – ${new Date(ev.end).toLocaleTimeString(
                                    'pt-BR',
                                    { hour: '2-digit', minute: '2-digit' }
                                  )}`}
                            </span>
                            <span className="truncate font-bold text-white">
                              {ev.title}
                            </span>
                          </div>
                          {ev.location && (
                            <p className="mt-1 flex items-center gap-1 text-[11px] text-slate-400">
                              <MapPin className="h-3 w-3" />
                              {ev.location}
                            </p>
                          )}
                          {ev.description && (
                            <p className="mt-1 line-clamp-2 text-[11px] text-slate-400">
                              {ev.description}
                            </p>
                          )}
                        </div>
                        <div className="flex shrink-0 items-center gap-2">
                          {ev.htmlLink && (
                            <a
                              href={ev.htmlLink}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1 text-[11px] font-semibold text-slate-200 hover:bg-slate-700"
                            >
                              Google Agenda
                              <ExternalLink className="h-3 w-3" />
                            </a>
                          )}
                          <button
                            type="button"
                            onClick={() =>
                              void handleDeleteGoogleEvent(ev.id, ev.title)
                            }
                            title="Excluir do Google Agenda"
                            className="rounded-lg p-1.5 text-slate-400 hover:bg-rose-500/15 hover:text-rose-400"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* ABA 3: CONEXÃO & CONFIGURAÇÕES */}
      {tab === 'settings' && (
        <form onSubmit={handleSaveConfig} className="space-y-5">
          {/* Card Conexão OAuth2 */}
          <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-5 space-y-4">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <h3 className="flex items-center gap-2 text-base font-bold text-white">
                  <Link2 className="h-5 w-5 text-emerald-400" />
                  Conexão com Google Agenda (OAuth2)
                </h3>
                <p className="mt-0.5 text-xs text-slate-400">
                  {cfg?.isConnected
                    ? `Conectado como ${cfg.googleEmail || userEmail || 'sua conta Google'} com renovação automática 24/7.`
                    : userEmail
                      ? `Autorize em 1 clique usando sua conta Google (${userEmail}) para consultar horários livres e criar eventos com lembretes.`
                      : 'Autorize acesso à sua Agenda do Google para consultar horários livres e criar eventos com lembretes.'}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {cfg?.isConnected ? (
                  <>
                    <button
                      type="button"
                      disabled={connectingOAuth}
                      onClick={() => void handleConnectGoogle()}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-800 px-3.5 py-2 text-xs font-semibold text-slate-200 hover:bg-slate-700"
                    >
                      <RefreshCw className="h-3.5 w-3.5" />
                      Reconectar Conta
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleDisconnectGoogle()}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-rose-500/35 bg-rose-500/10 px-3.5 py-2 text-xs font-semibold text-rose-300 hover:bg-rose-500/20"
                    >
                      <Unlink className="h-3.5 w-3.5" />
                      Desconectar
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    disabled={connectingOAuth}
                    onClick={() => void handleConnectGoogle()}
                    className="inline-flex items-center gap-2 rounded-xl bg-emerald-500 px-4 py-2.5 text-xs font-bold text-slate-950 transition hover:bg-emerald-400 disabled:opacity-50"
                  >
                    {connectingOAuth ? (
                      <>
                        <Loader2 className="h-4 w-4 animate-spin" />
                        Redirecionando ao Google...
                      </>
                    ) : (
                      <>
                        <Calendar className="h-4 w-4" />
                        Conectar Google Agenda
                      </>
                    )}
                  </button>
                )}
              </div>
            </div>

            {/* Status OAuth em 1 clique + Opções Avançadas recolhíveis */}
            {cfg?.hasServerOAuth ? (
              <div className="rounded-xl border border-emerald-500/25 bg-emerald-500/5 px-4 py-3 text-xs text-emerald-300">
                ✓ Conexão em 1 clique ativa pelo servidor. Ao clicar em{' '}
                <strong>
                  {cfg.isConnected ? 'Reconectar Conta' : 'Conectar Google Agenda'}
                </strong>
                , o Google solicitará permissão diretamente para{' '}
                <strong className="font-mono">{userEmail || 'sua conta logada'}</strong>{' '}
                sem precisar preencher Client ID ou Client Secret.
              </div>
            ) : (
              <div className="space-y-2.5 rounded-xl border border-amber-500/30 bg-amber-500/10 p-4 text-xs">
                <p className="font-semibold text-amber-300">
                  {isAdmin
                    ? 'Ative a conexão em 1 clique para todos os usuários (configuração única no servidor):'
                    : 'A conexão rápida com o Google Agenda ainda está sendo finalizada pelo Administrador do sistema.'}
                </p>
                {isAdmin && (
                  <>
                    <ol className="list-decimal space-y-1 pl-4 text-[11px] text-slate-300">
                      <li>
                        No mesmo projeto do Google Cloud Console do seu <code>GOOGLE_CLIENT_ID</code>, ative a <strong>Google Calendar API</strong>.
                      </li>
                      <li>
                        Adicione esta URL em <strong>URIs de redirecionamento autorizados</strong> do seu Cliente OAuth:
                      </li>
                    </ol>
                    {cfg?.redirectUri && (
                      <div className="flex items-center gap-2 rounded-lg border border-slate-800 bg-slate-900 px-3 py-2">
                        <code className="min-w-0 flex-1 truncate text-[11px] text-emerald-300">
                          {cfg.redirectUri}
                        </code>
                        <button
                          type="button"
                          onClick={() => {
                            void navigator.clipboard.writeText(cfg.redirectUri);
                            setCopiedUri(true);
                            setTimeout(() => setCopiedUri(false), 2000);
                          }}
                          className="inline-flex shrink-0 items-center gap-1 rounded-md bg-slate-800 px-2 py-1 text-[10px] font-semibold text-slate-200 hover:bg-slate-700"
                        >
                          {copiedUri ? (
                            <>
                              <Check className="h-3 w-3 text-emerald-400" />
                              Copiado
                            </>
                          ) : (
                            <>
                              <Copy className="h-3 w-3" />
                              Copiar
                            </>
                          )}
                        </button>
                      </div>
                    )}
                    <p className="text-[11px] text-slate-300">
                      3. Adicione a variável <code>GOOGLE_CLIENT_SECRET</code> nas Variables do Railway — depois disso, nenhum usuário precisará digitar chaves!
                    </p>
                  </>
                )}
              </div>
            )}

            <details className="rounded-xl border border-slate-800 bg-slate-950/60 px-4 py-3 text-xs">
              <summary className="cursor-pointer select-none font-semibold text-slate-300 hover:text-white">
                Configuração avançada: usar credenciais OAuth próprias (opcional)
              </summary>
              <div className="mt-3 space-y-3 border-t border-slate-800 pt-3">
                {cfg?.redirectUri && (
                  <div className="flex items-center gap-2 rounded-lg border border-slate-800 bg-slate-900 px-3 py-2">
                    <code className="min-w-0 flex-1 truncate text-[11px] text-emerald-300">
                      {cfg.redirectUri}
                    </code>
                    <button
                      type="button"
                      onClick={() => {
                        void navigator.clipboard.writeText(cfg.redirectUri);
                        setCopiedUri(true);
                        setTimeout(() => setCopiedUri(false), 2000);
                      }}
                      className="inline-flex shrink-0 items-center gap-1 rounded-md bg-slate-800 px-2 py-1 text-[10px] font-semibold text-slate-200 hover:bg-slate-700"
                    >
                      {copiedUri ? (
                        <>
                          <Check className="h-3 w-3 text-emerald-400" />
                          Copiado
                        </>
                      ) : (
                        <>
                          <Copy className="h-3 w-3" />
                          Copiar
                        </>
                      )}
                    </button>
                  </div>
                )}

                <div className="grid gap-3 sm:grid-cols-2">
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-slate-400">
                      Google Client ID (opcional — herda servidor)
                    </label>
                    <input
                      value={cfgClientId}
                      onChange={(e) => setCfgClientId(e.target.value)}
                      placeholder="xxxxx.apps.googleusercontent.com"
                      className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-slate-400">
                      Google Client Secret{' '}
                      {cfg?.hasUserClientSecret ? '(salvo • digite apenas para trocar)' : ''}
                    </label>
                    <input
                      type="password"
                      value={cfgClientSecret}
                      onChange={(e) => setCfgClientSecret(e.target.value)}
                      placeholder={
                        cfg?.hasUserClientSecret ? '••••••••••••••••' : 'GOCSPX-...'
                      }
                      className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white"
                    />
                  </div>
                </div>
              </div>
            </details>
          </div>

          {/* Comportamento do Assistente + Agenda Destino + Lembretes */}
          <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-5 space-y-4">
            <h3 className="text-base font-bold text-white">
              Preferências do Assistente &amp; Lembretes
            </h3>

            <div className="space-y-2.5 text-xs">
              <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-slate-800 bg-slate-950/60 p-3">
                <input
                  type="checkbox"
                  checked={cfgEnabled}
                  onChange={(e) => setCfgEnabled(e.target.checked)}
                  className="mt-0.5 accent-emerald-500"
                />
                <div>
                  <p className="font-semibold text-white">
                    Ativar Módulo Assistente de Agenda
                  </p>
                  <p className="text-[11px] text-slate-400">
                    Habilita integração da IA com o Google Agenda nas conversas do WhatsApp.
                  </p>
                </div>
              </label>

              <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-slate-800 bg-slate-950/60 p-3">
                <input
                  type="checkbox"
                  checked={cfgAutoDetect}
                  onChange={(e) => setCfgAutoDetect(e.target.checked)}
                  className="mt-0.5 accent-emerald-500"
                />
                <div>
                  <p className="font-semibold text-white">
                    Detectar compromissos automaticamente nas conversas (Modo Sugestão)
                  </p>
                  <p className="text-[11px] text-slate-400">
                    Quando um cliente combinar data e hora, a IA cria um rascunho aqui para você revisar e aprovar com 1 clique antes de ir ao Google Agenda.
                  </p>
                </div>
              </label>

              <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-slate-800 bg-slate-950/60 p-3">
                <input
                  type="checkbox"
                  checked={cfgInjectAvail}
                  onChange={(e) => setCfgInjectAvail(e.target.checked)}
                  className="mt-0.5 accent-emerald-500"
                />
                <div>
                  <p className="font-semibold text-white">
                    Consultar horários livres e evitar conflitos ao responder clientes
                  </p>
                  <p className="text-[11px] text-slate-400">
                    Informa os blocos ocupados dos próximos 7 dias para a IA (sem revelar títulos privados de outros clientes) para que ela só sugira horários livres.
                  </p>
                </div>
              </label>
            </div>

            <div className="grid gap-4 sm:grid-cols-3">
              <div>
                <div className="mb-1 flex items-center justify-between">
                  <label className="text-xs font-medium text-slate-400">
                    Agenda Destino
                  </label>
                  {cfg?.isConnected && (
                    <button
                      type="button"
                      disabled={loadingCalendars}
                      onClick={() => void loadGoogleCalendars()}
                      className="text-[10px] font-semibold text-emerald-400 hover:text-emerald-300"
                    >
                      {loadingCalendars ? 'Carregando...' : 'Atualizar'}
                    </button>
                  )}
                </div>
                {calendars.length > 0 ? (
                  <select
                    value={cfgCalendarId}
                    onChange={(e) => {
                      const nextId = e.target.value;
                      setCfgCalendarId(nextId);
                      const found = calendars.find((c) => c.id === nextId);
                      if (found) setCfgCalendarName(found.summary);
                    }}
                    className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white"
                  >
                    {calendars.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.summary} {c.primary ? '(Principal)' : ''}
                      </option>
                    ))}
                  </select>
                ) : (
                  <input
                    value={cfgCalendarId}
                    onChange={(e) => setCfgCalendarId(e.target.value)}
                    placeholder="primary"
                    className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white"
                  />
                )}
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-slate-400">
                  Duração Padrão do Evento
                </label>
                <select
                  value={cfgDuration}
                  onChange={(e) => setCfgDuration(Number(e.target.value))}
                  className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white"
                >
                  <option value={30}>30 minutos</option>
                  <option value={45}>45 minutos</option>
                  <option value={60}>1 hora (60 min)</option>
                  <option value={90}>1h30 (90 min)</option>
                  <option value={120}>2 horas (120 min)</option>
                </select>
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-slate-400">
                  Lembrete extra por E-mail (Google)
                </label>
                <select
                  value={cfgEmailReminder}
                  onChange={(e) => setCfgEmailReminder(Number(e.target.value))}
                  className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white"
                >
                  <option value={0}>Desativado (só notificação)</option>
                  <option value={30}>30 minutos antes</option>
                  <option value={60}>1 hora antes</option>
                  <option value={1440}>1 dia antes</option>
                </select>
              </div>
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-medium text-slate-400">
                Lembretes nativos (Notificação / Pop-up do Google Agenda)
              </label>
              <div className="flex flex-wrap gap-1.5">
                {REMINDER_PRESETS.map((p) => {
                  const active = cfgReminders.includes(p.minutes);
                  return (
                    <button
                      key={p.minutes}
                      type="button"
                      onClick={() =>
                        toggleReminderChip(cfgReminders, setCfgReminders, p.minutes)
                      }
                      className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-semibold transition ${
                        active
                          ? 'bg-emerald-500/20 text-emerald-200 ring-1 ring-emerald-500/40'
                          : 'border border-slate-800 bg-slate-950 text-slate-400 hover:text-white'
                      }`}
                    >
                      <Bell className="h-3 w-3" />
                      {p.label} antes
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-800 pt-4">
              {savedConfigBanner ? (
                <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-400">
                  <CheckCircle2 className="h-4 w-4" />
                  Configurações da Agenda salvas!
                </span>
              ) : (
                <span className="text-[11px] text-slate-500">
                  Fuso horário: {cfgTimezone}
                </span>
              )}

              <button
                type="submit"
                disabled={savingConfig}
                className="inline-flex items-center gap-2 rounded-xl bg-emerald-500 px-5 py-2 text-xs font-bold text-slate-950 transition hover:bg-emerald-400 disabled:opacity-50"
              >
                <Save className="h-4 w-4" />
                {savingConfig ? 'Salvando...' : 'Salvar Configurações'}
              </button>
            </div>
          </div>
        </form>
      )}

      {/* Modal Novo Evento Manual */}
      {showNewModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-3 sm:p-4">
          <form
            onSubmit={handleCreateManualEvent}
            className="max-h-[92dvh] w-full max-w-lg space-y-4 overflow-y-auto rounded-2xl border border-slate-800 bg-slate-900 p-5 sm:p-6"
          >
            <div className="flex items-center justify-between">
              <h3 className="flex items-center gap-2 text-base font-bold text-white">
                <Plus className="h-5 w-5 text-emerald-400" />
                Novo Compromisso na Agenda
              </h3>
              <button
                type="button"
                onClick={() => setShowNewModal(false)}
                className="text-slate-400 hover:text-white"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-slate-400">
                Título *
              </label>
              <input
                required
                value={newTitle}
                onChange={(e) => setNewTitle(e.target.value)}
                placeholder="Ex: Reunião de Alinhamento — Cliente X"
                className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3.5 py-2 text-sm text-white"
              />
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-400">
                  Início *
                </label>
                <input
                  required
                  type="datetime-local"
                  value={newStart}
                  onChange={(e) => setNewStart(e.target.value)}
                  className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-400">
                  Término *
                </label>
                <input
                  required
                  type="datetime-local"
                  value={newEnd}
                  onChange={(e) => setNewEnd(e.target.value)}
                  className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white"
                />
              </div>
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-slate-400">
                Local / Link (opcional)
              </label>
              <input
                value={newLocation}
                onChange={(e) => setNewLocation(e.target.value)}
                placeholder="Ex: Online, Escritório, Ligação"
                className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3.5 py-2 text-sm text-white"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-slate-400">
                Descrição / Observações
              </label>
              <textarea
                rows={3}
                value={newDescription}
                onChange={(e) => setNewDescription(e.target.value)}
                placeholder="Detalhes do assunto, telefone ou lembretes..."
                className="w-full rounded-xl border border-slate-700 bg-slate-950 p-3 text-xs text-white"
              />
            </div>

            {cfg?.isConnected && (
              <label className="flex cursor-pointer items-center gap-2 text-xs text-slate-300">
                <input
                  type="checkbox"
                  checked={newApproveNow}
                  onChange={(e) => setNewApproveNow(e.target.checked)}
                  className="accent-emerald-500"
                />
                Enviar direto ao Google Agenda agora (verifica conflitos antes)
              </label>
            )}

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowNewModal(false)}
                className="rounded-xl border border-slate-700 px-4 py-2 text-xs font-medium text-slate-300"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={creatingEvent}
                className="rounded-xl bg-emerald-500 px-5 py-2 text-xs font-bold text-slate-950 hover:bg-emerald-400 disabled:opacity-50"
              >
                {creatingEvent
                  ? 'Salvando...'
                  : newApproveNow && cfg?.isConnected
                    ? 'Criar no Google Agenda'
                    : 'Salvar Rascunho'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
