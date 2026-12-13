import {
  AlertTriangle,
  ArrowRight,
  Bot,
  CalendarClock,
  CheckSquare,
  Download,
  FileText,
  Filter,
  Kanban,
  MessageSquare,
  Paperclip,
  Plus,
  Search,
  Settings2,
  Square,
  Trash2,
  Upload,
  User,
  X,
} from 'lucide-react';
import { ChangeEvent, FormEvent, useCallback, useEffect, useMemo, useState } from 'react';
import { api } from '../lib/api';
import { socket } from '../lib/socket';
import {
  AuthUser,
  Conversation,
  PipelineBoardResponse,
  PipelineCardItem,
  PipelineCardPriority,
  PipelineFieldType,
  PipelineFunnelItem,
  WorkspaceAgentOption,
} from '../types';

interface Props {
  user: AuthUser;
  onOpenConversation: (conversationId: string) => void;
}

const PRIORITY_META: Record<
  PipelineCardPriority,
  { label: string; cls: string }
> = {
  LOW: { label: 'Baixa', cls: 'bg-slate-800 text-slate-300' },
  MEDIUM: { label: 'Normal', cls: 'bg-sky-500/15 text-sky-300' },
  HIGH: { label: 'Alta', cls: 'bg-amber-500/15 text-amber-300' },
  URGENT: { label: 'Urgente', cls: 'bg-rose-500/20 text-rose-300' },
};

const STAGE_COLORS = [
  '#38bdf8',
  '#a78bfa',
  '#f59e0b',
  '#fb7185',
  '#10b981',
  '#22d3ee',
  '#f97316',
  '#6366f1',
];

function formatMoney(val: number | null | undefined): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return '';
  return val.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function getSlaBadge(slaDueAt: string | null): {
  status: 'none' | 'ok' | 'warning' | 'overdue';
  label: string;
  cls: string;
} {
  if (!slaDueAt) {
    return { status: 'none', label: '', cls: '' };
  }
  const due = new Date(slaDueAt).getTime();
  if (Number.isNaN(due)) return { status: 'none', label: '', cls: '' };
  const diffMs = due - Date.now();
  const absHours = Math.abs(diffMs) / (1000 * 60 * 60);

  if (diffMs < 0) {
    const overdueTxt =
      absHours < 1
        ? `${Math.max(1, Math.round(absHours * 60))}m atrás`
        : absHours < 48
          ? `${Math.round(absHours)}h atrás`
          : `${Math.round(absHours / 24)}d atrás`;
    return {
      status: 'overdue',
      label: `SLA vencido (${overdueTxt})`,
      cls: 'border-rose-500/40 bg-rose-500/15 text-rose-300',
    };
  }
  if (absHours <= 3) {
    const remTxt =
      absHours < 1
        ? `${Math.max(1, Math.round(absHours * 60))}m`
        : `${Math.round(absHours)}h`;
    return {
      status: 'warning',
      label: `SLA em ${remTxt}`,
      cls: 'border-amber-500/40 bg-amber-500/15 text-amber-300',
    };
  }
  const okTxt =
    absHours < 48
      ? `${Math.round(absHours)}h`
      : `${Math.round(absHours / 24)}d`;
  return {
    status: 'ok',
    label: `SLA: ${okTxt}`,
    cls: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300',
  };
}

function toDatetimeLocalValue(iso: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function PipelinePage({ user, onOpenConversation }: Props) {
  const isAgent = Boolean(user.isTeamAgent);

  const [funnels, setFunnels] = useState<PipelineFunnelItem[]>([]);
  const [selectedFunnelId, setSelectedFunnelId] = useState<string>('');
  const [board, setBoard] = useState<PipelineBoardResponse | null>(null);
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [agents, setAgents] = useState<WorkspaceAgentOption[]>([]);
  const [loading, setLoading] = useState(true);

  // Filtros
  const [search, setSearch] = useState('');
  const [slaFilter, setSlaFilter] = useState<'ALL' | 'OVERDUE' | 'WARNING'>('ALL');
  const [assigneeFilter, setAssigneeFilter] = useState<string>('ALL');

  // Drag & drop
  const [draggingCardId, setDraggingCardId] = useState<string | null>(null);
  const [dragOverStageId, setDragOverStageId] = useState<string | null>(null);

  // Modal Novo Funil
  const [showNewFunnelModal, setShowNewFunnelModal] = useState(false);
  const [newFunnelName, setNewFunnelName] = useState('');
  const [newFunnelDesc, setNewFunnelDesc] = useState('');

  // Modal Configurar Funil (Estágios + Campos Personalizados)
  const [showConfigModal, setShowConfigModal] = useState(false);
  const [newStageName, setNewStageName] = useState('');
  const [newStageColor, setNewStageColor] = useState('#10b981');
  const [newStageSla, setNewStageSla] = useState('24');
  const [newFieldName, setNewFieldName] = useState('');
  const [newFieldType, setNewFieldType] = useState<PipelineFieldType>('TEXT');
  const [newFieldOptions, setNewFieldOptions] = useState('');

  // Modal Novo Card
  const [showNewCardModal, setShowNewCardModal] = useState(false);
  const [newCardStageId, setNewCardStageId] = useState('');
  const [newCardTitle, setNewCardTitle] = useState('');
  const [newCardConvId, setNewCardConvId] = useState('');
  const [newCardValue, setNewCardValue] = useState('');
  const [newCardPriority, setNewCardPriority] =
    useState<PipelineCardPriority>('MEDIUM');
  const [newCardAssignee, setNewCardAssignee] = useState('');
  const [creatingCard, setCreatingCard] = useState(false);

  // Modal Detalhes do Card
  const [activeCardId, setActiveCardId] = useState<string | null>(null);
  const [cardDraft, setCardDraft] = useState<{
    title: string;
    description: string;
    stageId: string;
    priority: PipelineCardPriority;
    valueAmount: string;
    slaDueAt: string;
    assignedToUserId: string;
    assignedToName: string;
    customFields: Record<string, unknown>;
  } | null>(null);
  const [savingCard, setSavingCard] = useState(false);
  const [newTaskTitle, setNewTaskTitle] = useState('');
  const [newTaskDue, setNewTaskDue] = useState('');
  const [uploadingAttachment, setUploadingAttachment] = useState(false);

  const loadFunnelsAndRefs = useCallback(async () => {
    try {
      const [fList, convs, agentRes] = await Promise.all([
        api.get<PipelineFunnelItem[]>('/pipeline/funnels'),
        api.get<Conversation[]>('/conversations').catch(() => []),
        api
          .get<{ agents: WorkspaceAgentOption[] }>('/team/agents')
          .catch(() => ({ agents: [] })),
      ]);
      setFunnels(fList);
      setConversations(convs);
      setAgents(agentRes.agents || []);
      setSelectedFunnelId((prev) => {
        if (prev && fList.some((f) => f.id === prev)) return prev;
        return fList[0]?.id || '';
      });
    } catch (err) {
      console.error('Erro ao carregar funis:', err);
    } finally {
      setLoading(false);
    }
  }, []);

  const loadBoard = useCallback(async (funnelId: string) => {
    if (!funnelId) return;
    try {
      const b = await api.get<PipelineBoardResponse>(
        `/pipeline/funnels/${funnelId}/board`
      );
      setBoard(b);
    } catch (err) {
      console.error('Erro ao carregar board:', err);
    }
  }, []);

  useEffect(() => {
    void loadFunnelsAndRefs();
  }, [loadFunnelsAndRefs]);

  useEffect(() => {
    if (selectedFunnelId) {
      void loadBoard(selectedFunnelId);
    }
  }, [selectedFunnelId, loadBoard]);

  useEffect(() => {
    const onPipelineUpdated = () => {
      void loadFunnelsAndRefs();
      if (selectedFunnelId) void loadBoard(selectedFunnelId);
    };
    socket.on('pipeline:updated', onPipelineUpdated);
    return () => {
      socket.off('pipeline:updated', onPipelineUpdated);
    };
  }, [selectedFunnelId, loadFunnelsAndRefs, loadBoard]);

  const activeCard = useMemo(
    () => board?.cards.find((c) => c.id === activeCardId) || null,
    [board, activeCardId]
  );

  const openCardModal = (card: PipelineCardItem) => {
    setActiveCardId(card.id);
    setCardDraft({
      title: card.title,
      description: card.description || '',
      stageId: card.stageId,
      priority: card.priority,
      valueAmount:
        card.valueAmount !== null && card.valueAmount !== undefined
          ? String(card.valueAmount)
          : '',
      slaDueAt: toDatetimeLocalValue(card.slaDueAt),
      assignedToUserId: card.assignedToUserId || '',
      assignedToName: card.assignedToName || '',
      customFields: { ...(card.customFields || {}) },
    });
    setNewTaskTitle('');
    setNewTaskDue('');
  };

  const filteredCards = useMemo(() => {
    if (!board) return [];
    const q = search.trim().toLowerCase();
    return board.cards.filter((c) => {
      if (q) {
        const hay = [
          c.title,
          c.description,
          c.conversation?.contactName || '',
          c.conversation?.contactPhone || '',
          c.assignedToName || '',
        ]
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      if (slaFilter !== 'ALL') {
        const st = getSlaBadge(c.slaDueAt).status;
        if (slaFilter === 'OVERDUE' && st !== 'overdue') return false;
        if (slaFilter === 'WARNING' && st !== 'warning' && st !== 'overdue')
          return false;
      }
      if (assigneeFilter === 'MINE') {
        if (c.assignedToUserId !== user.id) return false;
      } else if (assigneeFilter === 'UNASSIGNED') {
        if (c.assignedToName) return false;
      } else if (assigneeFilter !== 'ALL') {
        if (c.assignedToName !== assigneeFilter) return false;
      }
      return true;
    });
  }, [board, search, slaFilter, assigneeFilter, user.id]);

  const kpis = useMemo(() => {
    const cards = filteredCards;
    let totalValue = 0;
    let overdueCount = 0;
    let openTasks = 0;
    for (const c of cards) {
      if (c.valueAmount && Number.isFinite(c.valueAmount)) totalValue += c.valueAmount;
      if (getSlaBadge(c.slaDueAt).status === 'overdue') overdueCount++;
      openTasks += c.tasks.filter((t) => !t.isDone).length;
    }
    return { totalCards: cards.length, totalValue, overdueCount, openTasks };
  }, [filteredCards]);

  const handleMoveCardToStage = async (cardId: string, nextStageId: string) => {
    if (!board) return;
    const card = board.cards.find((c) => c.id === cardId);
    if (!card || card.stageId === nextStageId) return;

    // Otimista
    setBoard((prev) =>
      prev
        ? {
            ...prev,
            cards: prev.cards.map((c) =>
              c.id === cardId ? { ...c, stageId: nextStageId } : c
            ),
          }
        : prev
    );

    try {
      await api.patch(`/pipeline/cards/${cardId}`, { stageId: nextStageId });
      await loadBoard(board.funnel.id);
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Erro ao mover card.');
      await loadBoard(board.funnel.id);
    }
  };

  const handleCreateFunnel = async (e: FormEvent) => {
    e.preventDefault();
    if (!newFunnelName.trim()) return;
    try {
      const created = await api.post<PipelineFunnelItem>('/pipeline/funnels', {
        name: newFunnelName.trim(),
        description: newFunnelDesc.trim(),
      });
      setShowNewFunnelModal(false);
      setNewFunnelName('');
      setNewFunnelDesc('');
      await loadFunnelsAndRefs();
      setSelectedFunnelId(created.id);
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Erro ao criar funil.');
    }
  };

  const handleDeleteFunnel = async () => {
    if (!board) return;
    if (
      !window.confirm(
        `Excluir o funil "${board.funnel.name}" e todos os cards dentro dele?`
      )
    ) {
      return;
    }
    try {
      await api.del(`/pipeline/funnels/${board.funnel.id}`);
      setShowConfigModal(false);
      setSelectedFunnelId('');
      await loadFunnelsAndRefs();
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Erro ao excluir funil.');
    }
  };

  const handleAddStage = async (e: FormEvent) => {
    e.preventDefault();
    if (!board || !newStageName.trim()) return;
    try {
      await api.post(`/pipeline/funnels/${board.funnel.id}/stages`, {
        name: newStageName.trim(),
        color: newStageColor,
        slaHours: newStageSla ? Number(newStageSla) : null,
      });
      setNewStageName('');
      await loadBoard(board.funnel.id);
      await loadFunnelsAndRefs();
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Erro ao adicionar estágio.');
    }
  };

  const handleDeleteStage = async (stageId: string, stageName: string) => {
    if (!board) return;
    if (
      !window.confirm(
        `Excluir o estágio "${stageName}"? Cards existentes serão movidos para outro estágio do funil.`
      )
    ) {
      return;
    }
    try {
      await api.del(`/pipeline/stages/${stageId}`);
      await loadBoard(board.funnel.id);
      await loadFunnelsAndRefs();
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Erro ao excluir estágio.');
    }
  };

  const handleAddCustomField = async (e: FormEvent) => {
    e.preventDefault();
    if (!board || !newFieldName.trim()) return;
    try {
      const options =
        newFieldType === 'SELECT'
          ? newFieldOptions
              .split(/[,;\n]+/)
              .map((o) => o.trim())
              .filter(Boolean)
          : [];
      await api.post(`/pipeline/funnels/${board.funnel.id}/fields`, {
        name: newFieldName.trim(),
        fieldType: newFieldType,
        options,
      });
      setNewFieldName('');
      setNewFieldOptions('');
      await loadBoard(board.funnel.id);
      await loadFunnelsAndRefs();
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Erro ao criar campo.');
    }
  };

  const handleDeleteCustomField = async (fieldId: string) => {
    if (!board) return;
    try {
      await api.del(`/pipeline/fields/${fieldId}`);
      await loadBoard(board.funnel.id);
      await loadFunnelsAndRefs();
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Erro ao remover campo.');
    }
  };

  const openNewCardModal = (stageId?: string) => {
    setNewCardStageId(stageId || board?.funnel.stages[0]?.id || '');
    setNewCardTitle('');
    setNewCardConvId('');
    setNewCardValue('');
    setNewCardPriority('MEDIUM');
    setNewCardAssignee('');
    setShowNewCardModal(true);
  };

  const handleCreateCard = async (e: FormEvent) => {
    e.preventDefault();
    if (!board) return;
    setCreatingCard(true);
    try {
      const chosenAgent = agents.find((a) => a.name === newCardAssignee);
      await api.post('/pipeline/cards', {
        pipelineId: board.funnel.id,
        stageId: newCardStageId || board.funnel.stages[0]?.id,
        conversationId: newCardConvId || null,
        title: newCardTitle.trim() || undefined,
        valueAmount: newCardValue ? Number(newCardValue) : null,
        priority: newCardPriority,
        assignedToUserId: chosenAgent?.userId || null,
        assignedToName: chosenAgent?.name || (newCardAssignee || null),
      });
      setShowNewCardModal(false);
      await loadBoard(board.funnel.id);
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Erro ao criar card.');
    } finally {
      setCreatingCard(false);
    }
  };

  const handleSaveCardDraft = async () => {
    if (!activeCard || !cardDraft || !board) return;
    setSavingCard(true);
    try {
      await api.patch(`/pipeline/cards/${activeCard.id}`, {
        title: cardDraft.title.trim(),
        description: cardDraft.description,
        stageId: cardDraft.stageId,
        priority: cardDraft.priority,
        valueAmount: cardDraft.valueAmount ? Number(cardDraft.valueAmount) : null,
        slaDueAt: cardDraft.slaDueAt
          ? new Date(cardDraft.slaDueAt).toISOString()
          : null,
        assignedToUserId: cardDraft.assignedToUserId || null,
        assignedToName: cardDraft.assignedToName || null,
        customFields: cardDraft.customFields,
      });
      await loadBoard(board.funnel.id);
      setActiveCardId(null);
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Erro ao salvar card.');
    } finally {
      setSavingCard(false);
    }
  };

  const handleDeleteCard = async () => {
    if (!activeCard || !board) return;
    if (!window.confirm(`Excluir o card "${activeCard.title}"?`)) return;
    try {
      await api.del(`/pipeline/cards/${activeCard.id}`);
      setActiveCardId(null);
      await loadBoard(board.funnel.id);
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Erro ao excluir card.');
    }
  };

  const handleAddTask = async (e: FormEvent) => {
    e.preventDefault();
    if (!activeCard || !board || !newTaskTitle.trim()) return;
    try {
      await api.post(`/pipeline/cards/${activeCard.id}/tasks`, {
        title: newTaskTitle.trim(),
        dueAt: newTaskDue ? new Date(newTaskDue).toISOString() : null,
      });
      setNewTaskTitle('');
      setNewTaskDue('');
      await loadBoard(board.funnel.id);
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Erro ao adicionar tarefa.');
    }
  };

  const handleToggleTask = async (taskId: string, isDone: boolean) => {
    if (!board) return;
    try {
      await api.patch(`/pipeline/tasks/${taskId}`, { isDone: !isDone });
      await loadBoard(board.funnel.id);
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Erro ao atualizar tarefa.');
    }
  };

  const handleDeleteTask = async (taskId: string) => {
    if (!board) return;
    try {
      await api.del(`/pipeline/tasks/${taskId}`);
      await loadBoard(board.funnel.id);
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Erro ao remover tarefa.');
    }
  };

  const handleUploadAttachment = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !activeCard || !board) return;
    setUploadingAttachment(true);
    try {
      const fd = new FormData();
      fd.append('file', file);
      await api.post(`/pipeline/cards/${activeCard.id}/attachments`, fd);
      await loadBoard(board.funnel.id);
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Erro ao anexar arquivo.');
    } finally {
      setUploadingAttachment(false);
      e.target.value = '';
    }
  };

  const handleDeleteAttachment = async (attId: string) => {
    if (!board) return;
    try {
      await api.del(`/pipeline/attachments/${attId}`);
      await loadBoard(board.funnel.id);
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Erro ao remover anexo.');
    }
  };

  if (loading) {
    return (
      <div className="p-8 text-center text-sm text-slate-400">
        Carregando Pipeline Kanban...
      </div>
    );
  }

  return (
    <div className="flex h-full min-h-0 flex-col gap-4 p-4 sm:p-6">
      {/* Cabeçalho + Seletor de Funil */}
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-500/15 text-emerald-400 ring-1 ring-emerald-500/30">
            <Kanban className="h-5 w-5" />
          </div>
          <div>
            <h2 className="text-lg font-bold text-white sm:text-xl">
              Pipeline Visual (Kanban)
            </h2>
            <p className="text-xs text-slate-400">
              Acompanhe estágios, prazos SLA, campos personalizados, tarefas e anexos das negociações.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            value={selectedFunnelId}
            onChange={(e) => setSelectedFunnelId(e.target.value)}
            className="rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 text-xs font-semibold text-white outline-none focus:border-emerald-500"
          >
            {funnels.map((f) => (
              <option key={f.id} value={f.id}>
                {f.name} ({f.cardsCount ?? 0})
              </option>
            ))}
          </select>

          {!isAgent && (
            <>
              <button
                type="button"
                onClick={() => setShowNewFunnelModal(true)}
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 text-xs font-semibold text-slate-200 hover:bg-slate-800"
              >
                <Plus className="h-3.5 w-3.5" />
                Novo Funil
              </button>
              <button
                type="button"
                onClick={() => setShowConfigModal(true)}
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 text-xs font-semibold text-slate-200 hover:bg-slate-800"
              >
                <Settings2 className="h-3.5 w-3.5" />
                Configurar Funil
              </button>
            </>
          )}

          <button
            type="button"
            onClick={() => openNewCardModal()}
            className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-500 px-3.5 py-2 text-xs font-semibold text-slate-950 shadow-sm transition hover:bg-emerald-400"
          >
            <Plus className="h-3.5 w-3.5" />
            Novo Card
          </button>
        </div>
      </div>

      {/* KPIs + Barra de Filtros */}
      <div className="grid grid-cols-2 gap-2.5 lg:grid-cols-4">
        <div className="rounded-xl border border-slate-800 bg-slate-900/70 px-3.5 py-2.5">
          <p className="text-[11px] text-slate-400">Cards no Funil</p>
          <p className="text-lg font-bold text-white">{kpis.totalCards}</p>
        </div>
        <div className="rounded-xl border border-slate-800 bg-slate-900/70 px-3.5 py-2.5">
          <p className="text-[11px] text-slate-400">Valor em Negociação</p>
          <p className="text-lg font-bold text-emerald-400">
            {formatMoney(kpis.totalValue) || 'R$ 0,00'}
          </p>
        </div>
        <div className="rounded-xl border border-slate-800 bg-slate-900/70 px-3.5 py-2.5">
          <p className="text-[11px] text-slate-400">SLA Vencido</p>
          <p
            className={`text-lg font-bold ${
              kpis.overdueCount > 0 ? 'text-rose-400' : 'text-slate-300'
            }`}
          >
            {kpis.overdueCount}
          </p>
        </div>
        <div className="rounded-xl border border-slate-800 bg-slate-900/70 px-3.5 py-2.5">
          <p className="text-[11px] text-slate-400">Tarefas Pendentes</p>
          <p className="text-lg font-bold text-sky-400">{kpis.openTasks}</p>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2 rounded-xl border border-slate-800 bg-slate-900/60 p-2.5">
        <div className="relative min-w-[200px] flex-1">
          <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-slate-500" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Buscar card, cliente, telefone ou responsável..."
            className="w-full rounded-lg border border-slate-800 bg-slate-950 py-1.5 pl-8 pr-3 text-xs text-white outline-none focus:border-emerald-500"
          />
        </div>

        <div className="flex items-center gap-1 text-xs">
          <Filter className="h-3.5 w-3.5 text-slate-500" />
          {(['ALL', 'OVERDUE', 'WARNING'] as const).map((f) => (
            <button
              key={f}
              type="button"
              onClick={() => setSlaFilter(f)}
              className={`rounded-lg px-2.5 py-1.5 text-[11px] font-semibold transition ${
                slaFilter === f
                  ? 'bg-emerald-500/20 text-emerald-300 ring-1 ring-emerald-500/40'
                  : 'bg-slate-950 text-slate-400 hover:text-white'
              }`}
            >
              {f === 'ALL'
                ? 'Todos'
                : f === 'OVERDUE'
                  ? 'SLA Vencido'
                  : 'SLA Crítico'}
            </button>
          ))}
        </div>

        <select
          value={assigneeFilter}
          onChange={(e) => setAssigneeFilter(e.target.value)}
          className="rounded-lg border border-slate-800 bg-slate-950 px-2.5 py-1.5 text-[11px] text-slate-200 outline-none focus:border-emerald-500"
        >
          <option value="ALL">Todos responsáveis</option>
          <option value="MINE">Meus cards</option>
          <option value="UNASSIGNED">Sem responsável</option>
          {agents.map((a) => (
            <option key={a.email} value={a.name}>
              {a.name}
            </option>
          ))}
        </select>
      </div>

      {/* Quadro Kanban Horizontal */}
      {board && (
        <div className="flex min-h-[420px] flex-1 gap-3.5 overflow-x-auto pb-4">
          {board.funnel.stages.map((stage) => {
            const stageCards = filteredCards.filter(
              (c) => c.stageId === stage.id
            );
            const stageTotal = stageCards.reduce(
              (acc, c) => acc + (c.valueAmount || 0),
              0
            );
            const isDropTarget = dragOverStageId === stage.id;

            return (
              <div
                key={stage.id}
                onDragOver={(e) => {
                  e.preventDefault();
                  setDragOverStageId(stage.id);
                }}
                onDragLeave={() => {
                  setDragOverStageId((cur) => (cur === stage.id ? null : cur));
                }}
                onDrop={(e) => {
                  e.preventDefault();
                  setDragOverStageId(null);
                  const droppedId =
                    e.dataTransfer.getData('text/plain') || draggingCardId;
                  setDraggingCardId(null);
                  if (droppedId) {
                    void handleMoveCardToStage(droppedId, stage.id);
                  }
                }}
                className={`flex w-80 shrink-0 flex-col rounded-2xl border transition ${
                  isDropTarget
                    ? 'border-emerald-400 bg-emerald-950/20'
                    : 'border-slate-800 bg-slate-900/60'
                }`}
              >
                {/* Header da Coluna */}
                <div className="flex items-center justify-between gap-2 border-b border-slate-800/90 px-3.5 py-3">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span
                        className="h-2.5 w-2.5 shrink-0 rounded-full"
                        style={{ backgroundColor: stage.color }}
                      />
                      <h3 className="truncate text-sm font-bold text-white">
                        {stage.name}
                      </h3>
                      <span className="rounded-full bg-slate-800 px-2 py-0.5 text-[10px] font-bold text-slate-300">
                        {stageCards.length}
                      </span>
                    </div>
                    <div className="mt-1 flex items-center gap-2 text-[10px] text-slate-400">
                      {stage.slaHours ? (
                        <span className="inline-flex items-center gap-1">
                          <CalendarClock className="h-3 w-3 text-amber-400" />
                          SLA {stage.slaHours}h
                        </span>
                      ) : (
                        <span>Sem SLA fixo</span>
                      )}
                      {stageTotal > 0 && (
                        <span className="font-semibold text-emerald-400">
                          • {formatMoney(stageTotal)}
                        </span>
                      )}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => openNewCardModal(stage.id)}
                    title="Adicionar card neste estágio"
                    className="rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-800 hover:text-emerald-400"
                  >
                    <Plus className="h-4 w-4" />
                  </button>
                </div>

                {/* Lista de Cards */}
                <div className="flex-1 space-y-2.5 overflow-y-auto p-3">
                  {stageCards.map((card) => {
                    const sla = getSlaBadge(card.slaDueAt);
                    const doneTasks = card.tasks.filter((t) => t.isDone).length;
                    const prio = PRIORITY_META[card.priority] || PRIORITY_META.MEDIUM;

                    return (
                      <div
                        key={card.id}
                        draggable
                        onDragStart={(e) => {
                          setDraggingCardId(card.id);
                          e.dataTransfer.setData('text/plain', card.id);
                        }}
                        onDragEnd={() => {
                          setDraggingCardId(null);
                          setDragOverStageId(null);
                        }}
                        onClick={() => openCardModal(card)}
                        className="group cursor-pointer rounded-xl border border-slate-800 bg-slate-950/85 p-3 shadow-sm transition hover:border-emerald-500/40 hover:bg-slate-950"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <h4 className="line-clamp-2 text-xs font-bold text-white group-hover:text-emerald-300">
                            {card.title}
                          </h4>
                          <span
                            className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold ${prio.cls}`}
                          >
                            {prio.label}
                          </span>
                        </div>

                        {card.conversation && (
                          <div className="mt-2 flex items-center justify-between gap-2 rounded-lg border border-slate-800/80 bg-slate-900/70 px-2 py-1.5">
                            <div className="min-w-0">
                              <p className="truncate text-[11px] font-medium text-slate-200">
                                {card.conversation.contactName}
                              </p>
                              <p className="truncate text-[10px] text-slate-500">
                                {card.conversation.contactPhone}
                              </p>
                            </div>
                            <span
                              className={`inline-flex shrink-0 items-center gap-1 rounded-full px-1.5 py-0.5 text-[9px] font-bold ${
                                card.conversation.mode === 'AUTO'
                                  ? 'bg-emerald-500/15 text-emerald-300'
                                  : 'bg-amber-500/15 text-amber-300'
                              }`}
                            >
                              {card.conversation.mode === 'AUTO' ? (
                                <>
                                  <Bot className="h-2.5 w-2.5" /> IA
                                </>
                              ) : (
                                <>
                                  <User className="h-2.5 w-2.5" /> Manual
                                </>
                              )}
                            </span>
                          </div>
                        )}

                        <div className="mt-2 flex flex-wrap items-center gap-1.5">
                          {card.valueAmount !== null &&
                            card.valueAmount !== undefined && (
                              <span className="rounded-md bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-bold text-emerald-300">
                                {formatMoney(card.valueAmount)}
                              </span>
                            )}
                          {sla.status !== 'none' && (
                            <span
                              className={`inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-[10px] font-semibold ${sla.cls}`}
                            >
                              {sla.status === 'overdue' && (
                                <AlertTriangle className="h-2.5 w-2.5" />
                              )}
                              {sla.label}
                            </span>
                          )}
                        </div>

                        {/* Preview de até 2 campos personalizados */}
                        {board.funnel.customFields.length > 0 && (
                          <div className="mt-2 flex flex-wrap gap-1">
                            {board.funnel.customFields
                              .filter(
                                (cf) =>
                                  card.customFields[cf.id] !== undefined &&
                                  card.customFields[cf.id] !== '' &&
                                  card.customFields[cf.id] !== null
                              )
                              .slice(0, 2)
                              .map((cf) => (
                                <span
                                  key={cf.id}
                                  className="max-w-full truncate rounded bg-slate-900 px-1.5 py-0.5 text-[10px] text-slate-400"
                                >
                                  <strong className="text-slate-300">
                                    {cf.name}:
                                  </strong>{' '}
                                  {cf.fieldType === 'BOOLEAN'
                                    ? card.customFields[cf.id]
                                      ? 'Sim'
                                      : 'Não'
                                    : String(card.customFields[cf.id])}
                                </span>
                              ))}
                          </div>
                        )}

                        <div className="mt-2.5 flex items-center justify-between border-t border-slate-800/80 pt-2 text-[10px] text-slate-400">
                          <div className="flex items-center gap-2.5">
                            {card.tasks.length > 0 && (
                              <span className="inline-flex items-center gap-1">
                                <CheckSquare className="h-3 w-3 text-emerald-400" />
                                {doneTasks}/{card.tasks.length}
                              </span>
                            )}
                            {card.attachments.length > 0 && (
                              <span className="inline-flex items-center gap-1">
                                <Paperclip className="h-3 w-3 text-sky-400" />
                                {card.attachments.length}
                              </span>
                            )}
                            {card.assignedToName && (
                              <span className="max-w-[110px] truncate rounded bg-slate-900 px-1.5 py-0.5 text-slate-300">
                                {card.assignedToName}
                              </span>
                            )}
                          </div>

                          {card.conversationId && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                onOpenConversation(card.conversationId!);
                              }}
                              className="inline-flex items-center gap-1 rounded-md bg-emerald-500/15 px-2 py-0.5 font-semibold text-emerald-300 hover:bg-emerald-500/25"
                            >
                              <MessageSquare className="h-2.5 w-2.5" />
                              Chat
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}

                  {stageCards.length === 0 && (
                    <div className="rounded-xl border border-dashed border-slate-800/90 py-8 text-center text-[11px] text-slate-500">
                      Arraste um card para cá ou clique em +
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Modal Novo Funil */}
      {showNewFunnelModal && !isAgent && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-4 backdrop-blur-sm">
          <div className="w-full max-w-md rounded-2xl border border-slate-800 bg-slate-900 p-5 shadow-2xl">
            <div className="mb-4 flex items-center justify-between">
              <h3 className="text-base font-bold text-white">Novo Funil Kanban</h3>
              <button
                type="button"
                onClick={() => setShowNewFunnelModal(false)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-800 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <form onSubmit={handleCreateFunnel} className="space-y-3">
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-300">
                  Nome do Funil *
                </label>
                <input
                  type="text"
                  required
                  value={newFunnelName}
                  onChange={(e) => setNewFunnelName(e.target.value)}
                  placeholder="Ex.: Pós-Venda, Suporte Técnico, Comercial B2B"
                  className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white outline-none focus:border-emerald-500"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-300">
                  Descrição (opcional)
                </label>
                <textarea
                  rows={2}
                  value={newFunnelDesc}
                  onChange={(e) => setNewFunnelDesc(e.target.value)}
                  className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white outline-none focus:border-emerald-500"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowNewFunnelModal(false)}
                  className="rounded-xl border border-slate-700 px-3.5 py-2 text-xs font-semibold text-slate-300"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  className="rounded-xl bg-emerald-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-emerald-400"
                >
                  Criar Funil
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal Configurar Funil (Estágios + Campos Personalizados) */}
      {showConfigModal && board && !isAgent && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-4 backdrop-blur-sm">
          <div className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-2xl border border-slate-800 bg-slate-900 p-5 shadow-2xl">
            <div className="mb-4 flex items-center justify-between">
              <div>
                <h3 className="text-base font-bold text-white">
                  Configurar Funil: {board.funnel.name}
                </h3>
                <p className="text-xs text-slate-400">
                  Personalize estágios, SLA padrão por coluna e campos customizados.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowConfigModal(false)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-800 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* Estágios */}
            <div className="space-y-3 border-b border-slate-800 pb-5">
              <h4 className="text-xs font-bold uppercase tracking-wide text-emerald-400">
                Estágios &amp; Prazos SLA
              </h4>
              <div className="space-y-1.5">
                {board.funnel.stages.map((s) => (
                  <div
                    key={s.id}
                    className="flex items-center justify-between gap-2 rounded-xl border border-slate-800 bg-slate-950/70 px-3 py-2 text-xs"
                  >
                    <div className="flex items-center gap-2">
                      <span
                        className="h-3 w-3 rounded-full"
                        style={{ backgroundColor: s.color }}
                      />
                      <span className="font-semibold text-white">{s.name}</span>
                      <span className="text-[11px] text-slate-400">
                        {s.slaHours ? `SLA padrão: ${s.slaHours}h` : 'Sem SLA'}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleDeleteStage(s.id, s.name)}
                      className="rounded-lg p-1 text-rose-400 hover:bg-rose-500/10"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}
              </div>

              <form
                onSubmit={handleAddStage}
                className="grid grid-cols-1 gap-2 sm:grid-cols-12"
              >
                <input
                  type="text"
                  required
                  value={newStageName}
                  onChange={(e) => setNewStageName(e.target.value)}
                  placeholder="Nome do novo estágio"
                  className="rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white sm:col-span-5"
                />
                <input
                  type="number"
                  min={0}
                  value={newStageSla}
                  onChange={(e) => setNewStageSla(e.target.value)}
                  placeholder="SLA (horas)"
                  className="rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white sm:col-span-3"
                />
                <div className="flex items-center gap-1 sm:col-span-2">
                  {STAGE_COLORS.slice(0, 5).map((col) => (
                    <button
                      key={col}
                      type="button"
                      onClick={() => setNewStageColor(col)}
                      className={`h-5 w-5 rounded-full ${
                        newStageColor === col ? 'ring-2 ring-white' : ''
                      }`}
                      style={{ backgroundColor: col }}
                    />
                  ))}
                </div>
                <button
                  type="submit"
                  className="rounded-xl bg-emerald-500 px-3 py-2 text-xs font-semibold text-slate-950 hover:bg-emerald-400 sm:col-span-2"
                >
                  Adicionar
                </button>
              </form>
            </div>

            {/* Campos Personalizados */}
            <div className="mt-5 space-y-3">
              <h4 className="text-xs font-bold uppercase tracking-wide text-sky-400">
                Campos Personalizados do Funil
              </h4>
              <div className="space-y-1.5">
                {board.funnel.customFields.map((cf) => (
                  <div
                    key={cf.id}
                    className="flex items-center justify-between gap-2 rounded-xl border border-slate-800 bg-slate-950/70 px-3 py-2 text-xs"
                  >
                    <div>
                      <span className="font-semibold text-white">{cf.name}</span>
                      <span className="ml-2 rounded bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-300">
                        {cf.fieldType}
                      </span>
                      {cf.options.length > 0 && (
                        <span className="ml-2 text-[10px] text-slate-400">
                          ({cf.options.join(', ')})
                        </span>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleDeleteCustomField(cf.id)}
                      className="rounded-lg p-1 text-rose-400 hover:bg-rose-500/10"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}
                {board.funnel.customFields.length === 0 && (
                  <p className="text-xs text-slate-500">
                    Nenhum campo personalizado cadastrado neste funil.
                  </p>
                )}
              </div>

              <form onSubmit={handleAddCustomField} className="space-y-2">
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-12">
                  <input
                    type="text"
                    required
                    value={newFieldName}
                    onChange={(e) => setNewFieldName(e.target.value)}
                    placeholder="Nome do campo (ex.: Origem, Plano, CPF)"
                    className="rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white sm:col-span-6"
                  />
                  <select
                    value={newFieldType}
                    onChange={(e) =>
                      setNewFieldType(e.target.value as PipelineFieldType)
                    }
                    className="rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white sm:col-span-4"
                  >
                    <option value="TEXT">Texto</option>
                    <option value="NUMBER">Número</option>
                    <option value="CURRENCY">Valor (R$)</option>
                    <option value="DATE">Data</option>
                    <option value="SELECT">Lista de Opções</option>
                    <option value="BOOLEAN">Sim / Não</option>
                  </select>
                  <button
                    type="submit"
                    className="rounded-xl bg-sky-500 px-3 py-2 text-xs font-semibold text-slate-950 hover:bg-sky-400 sm:col-span-2"
                  >
                    Criar
                  </button>
                </div>
                {newFieldType === 'SELECT' && (
                  <input
                    type="text"
                    value={newFieldOptions}
                    onChange={(e) => setNewFieldOptions(e.target.value)}
                    placeholder="Opções separadas por vírgula (ex.: Instagram, Google, Indicação)"
                    className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white"
                  />
                )}
              </form>
            </div>

            {funnels.length > 1 && (
              <div className="mt-6 flex justify-between border-t border-slate-800 pt-4">
                <button
                  type="button"
                  onClick={() => void handleDeleteFunnel()}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs font-semibold text-rose-300 hover:bg-rose-500/20"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  Excluir Este Funil
                </button>
                <button
                  type="button"
                  onClick={() => setShowConfigModal(false)}
                  className="rounded-xl bg-slate-800 px-4 py-2 text-xs font-semibold text-white"
                >
                  Fechar
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Modal Novo Card */}
      {showNewCardModal && board && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-4 backdrop-blur-sm">
          <div className="w-full max-w-md rounded-2xl border border-slate-800 bg-slate-900 p-5 shadow-2xl">
            <div className="mb-4 flex items-center justify-between">
              <h3 className="text-base font-bold text-white">
                Novo Card no Pipeline
              </h3>
              <button
                type="button"
                onClick={() => setShowNewCardModal(false)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-800 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <form onSubmit={handleCreateCard} className="space-y-3">
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-300">
                  Vincular a uma Conversa do WhatsApp (opcional)
                </label>
                <select
                  value={newCardConvId}
                  onChange={(e) => {
                    const cid = e.target.value;
                    setNewCardConvId(cid);
                    const found = conversations.find((c) => c.id === cid);
                    if (found && !newCardTitle.trim()) {
                      setNewCardTitle(found.contact.name || found.contact.phone);
                    }
                  }}
                  className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white outline-none focus:border-emerald-500"
                >
                  <option value="">Sem conversa vinculada (card avulso)</option>
                  {conversations.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.contact.name || c.contact.phone} ({c.contact.phone})
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-slate-300">
                  Título do Card *
                </label>
                <input
                  type="text"
                  required
                  value={newCardTitle}
                  onChange={(e) => setNewCardTitle(e.target.value)}
                  placeholder="Ex.: Orçamento Plano Pro — João"
                  className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white outline-none focus:border-emerald-500"
                />
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-300">
                    Estágio Inicial
                  </label>
                  <select
                    value={newCardStageId}
                    onChange={(e) => setNewCardStageId(e.target.value)}
                    className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white"
                  >
                    {board.funnel.stages.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-300">
                    Prioridade
                  </label>
                  <select
                    value={newCardPriority}
                    onChange={(e) =>
                      setNewCardPriority(e.target.value as PipelineCardPriority)
                    }
                    className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white"
                  >
                    <option value="LOW">Baixa</option>
                    <option value="MEDIUM">Normal</option>
                    <option value="HIGH">Alta</option>
                    <option value="URGENT">Urgente</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-300">
                    Valor Estimado (R$)
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    value={newCardValue}
                    onChange={(e) => setNewCardValue(e.target.value)}
                    placeholder="0,00"
                    className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-300">
                    Responsável
                  </label>
                  <select
                    value={newCardAssignee}
                    onChange={(e) => setNewCardAssignee(e.target.value)}
                    className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white"
                  >
                    <option value="">Sem responsável</option>
                    {agents.map((a) => (
                      <option key={a.email} value={a.name}>
                        {a.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowNewCardModal(false)}
                  className="rounded-xl border border-slate-700 px-3.5 py-2 text-xs font-semibold text-slate-300"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={creatingCard}
                  className="rounded-xl bg-emerald-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-emerald-400 disabled:opacity-50"
                >
                  {creatingCard ? 'Criando...' : 'Criar Card'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal Completo de Detalhes do Card (SLA, Campos, Tarefas, Anexos) */}
      {activeCard && cardDraft && board && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-3 sm:p-4 backdrop-blur-sm">
          <div className="max-h-[92vh] w-full max-w-3xl overflow-y-auto rounded-2xl border border-slate-800 bg-slate-900 p-5 shadow-2xl">
            <div className="mb-4 flex items-start justify-between gap-3">
              <div className="min-w-0 flex-1">
                <input
                  type="text"
                  value={cardDraft.title}
                  onChange={(e) =>
                    setCardDraft({ ...cardDraft, title: e.target.value })
                  }
                  className="w-full rounded-lg border border-transparent bg-transparent text-lg font-bold text-white outline-none focus:border-slate-700 focus:bg-slate-950 focus:px-2"
                />
                {activeCard.conversation && (
                  <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-slate-400">
                    <span>
                      Contato:{' '}
                      <strong className="text-slate-200">
                        {activeCard.conversation.contactName}
                      </strong>{' '}
                      ({activeCard.conversation.contactPhone})
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setActiveCardId(null);
                        onOpenConversation(activeCard.conversation!.id);
                      }}
                      className="inline-flex items-center gap-1 rounded-lg bg-emerald-500/15 px-2.5 py-1 text-[11px] font-semibold text-emerald-300 hover:bg-emerald-500/25"
                    >
                      <MessageSquare className="h-3 w-3" />
                      Abrir Conversa
                      <ArrowRight className="h-3 w-3" />
                    </button>
                  </div>
                )}
              </div>
              <button
                type="button"
                onClick={() => setActiveCardId(null)}
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
              {/* Coluna Principal */}
              <div className="space-y-4 lg:col-span-7">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-300">
                    Notas / Resumo da Negociação
                  </label>
                  <textarea
                    rows={3}
                    value={cardDraft.description}
                    onChange={(e) =>
                      setCardDraft({ ...cardDraft, description: e.target.value })
                    }
                    placeholder="Anote contexto importante para toda a equipe acompanhar..."
                    className="w-full rounded-xl border border-slate-800 bg-slate-950 p-3 text-xs text-white outline-none focus:border-emerald-500"
                  />
                </div>

                {/* Campos Personalizados */}
                {board.funnel.customFields.length > 0 && (
                  <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-3.5">
                    <h4 className="mb-2.5 text-xs font-bold uppercase tracking-wide text-sky-400">
                      Campos Personalizados
                    </h4>
                    <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                      {board.funnel.customFields.map((cf) => {
                        const val = cardDraft.customFields[cf.id];
                        return (
                          <div key={cf.id}>
                            <label className="mb-1 block text-[11px] font-medium text-slate-300">
                              {cf.name}
                            </label>
                            {cf.fieldType === 'SELECT' ? (
                              <select
                                value={String(val || '')}
                                onChange={(e) =>
                                  setCardDraft({
                                    ...cardDraft,
                                    customFields: {
                                      ...cardDraft.customFields,
                                      [cf.id]: e.target.value,
                                    },
                                  })
                                }
                                className="w-full rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-white"
                              >
                                <option value="">Selecionar...</option>
                                {cf.options.map((opt) => (
                                  <option key={opt} value={opt}>
                                    {opt}
                                  </option>
                                ))}
                              </select>
                            ) : cf.fieldType === 'BOOLEAN' ? (
                              <label className="flex cursor-pointer items-center gap-2 py-1 text-xs text-slate-200">
                                <input
                                  type="checkbox"
                                  checked={Boolean(val)}
                                  onChange={(e) =>
                                    setCardDraft({
                                      ...cardDraft,
                                      customFields: {
                                        ...cardDraft.customFields,
                                        [cf.id]: e.target.checked,
                                      },
                                    })
                                  }
                                  className="accent-emerald-500"
                                />
                                {val ? 'Sim' : 'Não'}
                              </label>
                            ) : (
                              <input
                                type={
                                  cf.fieldType === 'DATE'
                                    ? 'date'
                                    : cf.fieldType === 'NUMBER' ||
                                        cf.fieldType === 'CURRENCY'
                                      ? 'number'
                                      : 'text'
                                }
                                value={String(val ?? '')}
                                onChange={(e) =>
                                  setCardDraft({
                                    ...cardDraft,
                                    customFields: {
                                      ...cardDraft.customFields,
                                      [cf.id]: e.target.value,
                                    },
                                  })
                                }
                                className="w-full rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-white"
                              />
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* Tarefas */}
                <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-3.5">
                  <div className="mb-2.5 flex items-center justify-between">
                    <h4 className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide text-emerald-400">
                      <CheckSquare className="h-3.5 w-3.5" />
                      Tarefas ({activeCard.tasks.filter((t) => t.isDone).length}/
                      {activeCard.tasks.length})
                    </h4>
                  </div>

                  <div className="space-y-1.5">
                    {activeCard.tasks.map((task) => (
                      <div
                        key={task.id}
                        className="flex items-center justify-between gap-2 rounded-lg border border-slate-800/80 bg-slate-900/70 px-2.5 py-2 text-xs"
                      >
                        <button
                          type="button"
                          onClick={() =>
                            void handleToggleTask(task.id, task.isDone)
                          }
                          className="flex min-w-0 flex-1 items-center gap-2 text-left"
                        >
                          {task.isDone ? (
                            <CheckSquare className="h-4 w-4 shrink-0 text-emerald-400" />
                          ) : (
                            <Square className="h-4 w-4 shrink-0 text-slate-500" />
                          )}
                          <span
                            className={`truncate ${
                              task.isDone
                                ? 'text-slate-500 line-through'
                                : 'text-slate-200'
                            }`}
                          >
                            {task.title}
                          </span>
                        </button>
                        {task.dueAt && (
                          <span className="shrink-0 text-[10px] text-amber-300">
                            {new Date(task.dueAt).toLocaleDateString('pt-BR')}
                          </span>
                        )}
                        <button
                          type="button"
                          onClick={() => void handleDeleteTask(task.id)}
                          className="text-slate-500 hover:text-rose-400"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>

                  <form onSubmit={handleAddTask} className="mt-2.5 flex gap-2">
                    <input
                      type="text"
                      value={newTaskTitle}
                      onChange={(e) => setNewTaskTitle(e.target.value)}
                      placeholder="Adicionar nova tarefa..."
                      className="min-w-0 flex-1 rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-white outline-none focus:border-emerald-500"
                    />
                    <input
                      type="date"
                      value={newTaskDue}
                      onChange={(e) => setNewTaskDue(e.target.value)}
                      className="w-32 rounded-lg border border-slate-700 bg-slate-900 px-2 py-1.5 text-[11px] text-slate-200"
                    />
                    <button
                      type="submit"
                      className="rounded-lg bg-emerald-500 px-3 py-1.5 text-xs font-semibold text-slate-950 hover:bg-emerald-400"
                    >
                      +
                    </button>
                  </form>
                </div>

                {/* Arquivos Anexados */}
                <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-3.5">
                  <div className="mb-2.5 flex items-center justify-between">
                    <h4 className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide text-sky-400">
                      <Paperclip className="h-3.5 w-3.5" />
                      Arquivos Anexados ({activeCard.attachments.length})
                    </h4>
                    <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-sky-500/40 bg-sky-500/10 px-2.5 py-1 text-[11px] font-semibold text-sky-300 hover:bg-sky-500/20">
                      <Upload className="h-3 w-3" />
                      {uploadingAttachment ? 'Enviando...' : 'Anexar Arquivo'}
                      <input
                        type="file"
                        className="hidden"
                        disabled={uploadingAttachment}
                        onChange={(e) => void handleUploadAttachment(e)}
                      />
                    </label>
                  </div>

                  <div className="space-y-1.5">
                    {activeCard.attachments.map((att) => (
                      <div
                        key={att.id}
                        className="flex items-center justify-between gap-2 rounded-lg border border-slate-800 bg-slate-900/70 px-2.5 py-2 text-xs"
                      >
                        <div className="flex min-w-0 items-center gap-2">
                          <FileText className="h-4 w-4 shrink-0 text-sky-400" />
                          <div className="min-w-0">
                            <p className="truncate font-medium text-slate-200">
                              {att.fileName}
                            </p>
                            <p className="text-[10px] text-slate-500">
                              {formatBytes(att.sizeBytes)}
                              {att.uploadedByName
                                ? ` • por ${att.uploadedByName}`
                                : ''}
                            </p>
                          </div>
                        </div>
                        <div className="flex shrink-0 items-center gap-1.5">
                          <a
                            href={`/api/pipeline/attachments/${att.id}/download`}
                            target="_blank"
                            rel="noreferrer"
                            className="rounded-lg bg-slate-800 p-1.5 text-sky-300 hover:bg-slate-700"
                            title="Baixar arquivo"
                          >
                            <Download className="h-3.5 w-3.5" />
                          </a>
                          <button
                            type="button"
                            onClick={() => void handleDeleteAttachment(att.id)}
                            className="rounded-lg p-1.5 text-slate-500 hover:bg-rose-500/10 hover:text-rose-400"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                    ))}
                    {activeCard.attachments.length === 0 && (
                      <p className="text-[11px] text-slate-500">
                        Nenhum arquivo anexado (propostas, PDFs, contratos, comprovantes — até 10 MB).
                      </p>
                    )}
                  </div>
                </div>
              </div>

              {/* Barra Lateral do Card */}
              <div className="space-y-3 lg:col-span-5">
                <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-3.5 space-y-3">
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-slate-400">
                      Estágio
                    </label>
                    <select
                      value={cardDraft.stageId}
                      onChange={(e) =>
                        setCardDraft({ ...cardDraft, stageId: e.target.value })
                      }
                      className="w-full rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-2 text-xs font-semibold text-white"
                    >
                      {board.funnel.stages.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.name}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-slate-400">
                      Prazo SLA
                    </label>
                    <input
                      type="datetime-local"
                      value={cardDraft.slaDueAt}
                      onChange={(e) =>
                        setCardDraft({ ...cardDraft, slaDueAt: e.target.value })
                      }
                      className="w-full rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-2 text-xs text-white"
                    />
                  </div>

                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-slate-400">
                      Prioridade
                    </label>
                    <select
                      value={cardDraft.priority}
                      onChange={(e) =>
                        setCardDraft({
                          ...cardDraft,
                          priority: e.target.value as PipelineCardPriority,
                        })
                      }
                      className="w-full rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-2 text-xs text-white"
                    >
                      <option value="LOW">Baixa</option>
                      <option value="MEDIUM">Normal</option>
                      <option value="HIGH">Alta</option>
                      <option value="URGENT">Urgente</option>
                    </select>
                  </div>

                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-slate-400">
                      Valor Estimado (R$)
                    </label>
                    <input
                      type="number"
                      step="0.01"
                      value={cardDraft.valueAmount}
                      onChange={(e) =>
                        setCardDraft({
                          ...cardDraft,
                          valueAmount: e.target.value,
                        })
                      }
                      className="w-full rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-2 text-xs text-white"
                    />
                  </div>

                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-slate-400">
                      Responsável pelo Atendimento
                    </label>
                    <select
                      value={cardDraft.assignedToName}
                      onChange={(e) => {
                        const chosen = agents.find(
                          (a) => a.name === e.target.value
                        );
                        setCardDraft({
                          ...cardDraft,
                          assignedToName: e.target.value,
                          assignedToUserId: chosen?.userId || '',
                        });
                      }}
                      className="w-full rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-2 text-xs text-white"
                    >
                      <option value="">Sem responsável</option>
                      {agents.map((a) => (
                        <option key={a.email} value={a.name}>
                          {a.name} ({a.roleTitle})
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className="flex flex-col gap-2">
                  <button
                    type="button"
                    disabled={savingCard}
                    onClick={() => void handleSaveCardDraft()}
                    className="w-full rounded-xl bg-emerald-500 px-4 py-2.5 text-xs font-bold text-slate-950 hover:bg-emerald-400 disabled:opacity-50"
                  >
                    {savingCard ? 'Salvando...' : 'Salvar Alterações do Card'}
                  </button>
                  {!isAgent && (
                    <button
                      type="button"
                      onClick={() => void handleDeleteCard()}
                      className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-2 text-xs font-semibold text-rose-300 hover:bg-rose-500/20"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      Excluir Card
                    </button>
                  )}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
