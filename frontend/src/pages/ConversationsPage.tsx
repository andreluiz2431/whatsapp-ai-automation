import {
  AlertTriangle,
  ArrowLeft,
  BellRing,
  Bot,
  CalendarPlus,
  Check,
  CheckCircle2,
  CheckSquare,
  ChevronDown,
  ChevronUp,
  Clock,
  Eye,
  FileText,
  Kanban,
  Loader2,
  Megaphone,
  MessageSquarePlus,
  Mic,
  Pencil,
  RotateCcw,
  Search,
  Send,
  SlidersHorizontal,
  Sparkles,
  Square,
  Tag as TagIcon,
  Upload,
  User,
  Users,
  X,
} from 'lucide-react';
import {
  ChangeEvent,
  FormEvent,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { api } from '../lib/api';
import { socket } from '../lib/socket';
import {
  AiReplyQueueItem,
  AiRule,
  AuthUser,
  Conversation,
  Message,
  Tag,
  WhatsAppState,
  WorkspaceAgentOption,
} from '../types';

function parseNumbersPreview(rawText: string): Array<{ phone: string; name: string }> {
  const lines = String(rawText || '')
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  const out: Array<{ phone: string; name: string }> = [];
  const seen = new Set<string>();

  for (const line of lines) {
    const parts = line
      .split(/[;,\t|]+|\s+-\s+/)
      .map((p) => p.replace(/^["']+|["']+$/g, '').trim())
      .filter(Boolean);

    let phone = '';
    let name = '';
    for (const part of parts) {
      const digits = part.replace(/\D/g, '');
      if (!phone && digits.length >= 8 && digits.length <= 15) {
        phone = digits;
      } else if (!name && !/^\d+$/.test(part)) {
        name = part;
      }
    }

    if (!phone) {
      const match = line.match(/(?:\+?\d[\d\s().-]{7,18}\d)/);
      if (match) {
        const digits = match[0].replace(/\D/g, '');
        if (digits.length >= 8 && digits.length <= 15) {
          phone = digits;
          const leftover = line
            .replace(match[0], '')
            .replace(/^[\s,;:|/-]+|[\s,;:|/-]+$/g, '')
            .trim();
          if (leftover && !name) name = leftover;
        }
      }
    }

    if (!phone) continue;
    const normalized =
      phone.length === 10 || phone.length === 11 ? `55${phone}` : phone;
    if (seen.has(normalized)) continue;
    seen.add(normalized);
    out.push({ phone: normalized, name: name.slice(0, 100) });
  }
  return out;
}

interface Props {
  user: AuthUser;
  waState: WhatsAppState;
  onUnreadChange: () => void;
  initialConversationId?: string | null;
  onSelectedConversationChange?: (conversationId: string | null) => void;
  canUseCalendar?: boolean;
  canUsePipeline?: boolean;
  onOpenCalendar?: () => void;
  onOpenPipeline?: () => void;
}

export function ConversationsPage({
  user,
  waState,
  onUnreadChange,
  initialConversationId,
  onSelectedConversationChange,
  canUseCalendar = false,
  canUsePipeline = false,
  onOpenCalendar,
  onOpenPipeline,
}: Props) {
  const isAgent = Boolean(user.isTeamAgent);
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [workspaceAgents, setWorkspaceAgents] = useState<WorkspaceAgentOption[]>([]);
  const [multiAgentActive, setMultiAgentActive] = useState(false);
  const [assigningConv, setAssigningConv] = useState(false);
  const [creatingPipelineCard, setCreatingPipelineCard] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(
    () => initialConversationId ?? null
  );
  const lastSyncedConvIdRef = useRef<string | null>(
    initialConversationId ?? null
  );
  const [messages, setMessages] = useState<Message[]>([]);
  const [replyQueue, setReplyQueue] = useState<AiReplyQueueItem[]>([]);
  const [queueActionId, setQueueActionId] = useState<string | null>(null);
  const [retryingAllFailed, setRetryingAllFailed] = useState(false);
  const [allTags, setAllTags] = useState<Tag[]>([]);
  const [allRules, setAllRules] = useState<AiRule[]>([]);
  const [search, setSearch] = useState('');
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [aiReplying, setAiReplying] = useState(false);
  const [summarizing, setSummarizing] = useState(false);
  const [detectingCalendar, setDetectingCalendar] = useState(false);
  const [showSummary, setShowSummary] = useState(false);
  const [showTagsPanel, setShowTagsPanel] = useState(false);
  const [openHeaderMenu, setOpenHeaderMenu] = useState<'ai' | 'organize' | null>(
    null
  );
  const headerMenuRef = useRef<HTMLDivElement>(null);
  const [showNewModal, setShowNewModal] = useState(false);
  const [newPhone, setNewPhone] = useState('');
  const [newName, setNewName] = useState('');
  const [newFirstMsg, setNewFirstMsg] = useState('');
  const [newMode, setNewMode] = useState<'MANUAL' | 'AUTO'>('MANUAL');

  // Edição inline do nome do contato
  const [editingContactName, setEditingContactName] = useState(false);
  const [contactNameDraft, setContactNameDraft] = useState('');
  const [savingContactName, setSavingContactName] = useState(false);

  // Modal Importar (Números ou Conversa Antiga)
  const [showImportModal, setShowImportModal] = useState(false);
  const [importTab, setImportTab] = useState<'numbers' | 'chat'>('numbers');
  const [numbersRawText, setNumbersRawText] = useState('');
  const [numbersMode, setNumbersMode] = useState<'MANUAL' | 'AUTO'>('MANUAL');
  const [numbersUseNumberAsName, setNumbersUseNumberAsName] = useState(false);
  const [numbersUpdateExistingMode, setNumbersUpdateExistingMode] =
    useState(true);
  const [importingNumbers, setImportingNumbers] = useState(false);

  const [importPhone, setImportPhone] = useState('');
  const [importContactName, setImportContactName] = useState('');
  const [importUseNumberAsName, setImportUseNumberAsName] = useState(false);
  const [importRawText, setImportRawText] = useState('');
  const [importSpeakers, setImportSpeakers] = useState<string[]>([]);
  const [importMySender, setImportMySender] = useState('');
  const [importParsedMessages, setImportParsedMessages] = useState<
    Array<{ sender: string; body: string; timestamp: string | null }>
  >([]);
  const [importMode, setImportMode] = useState<'MANUAL' | 'AUTO'>('MANUAL');
  const [importAutoSummarize, setImportAutoSummarize] = useState(true);
  const [importing, setImporting] = useState(false);
  const [parsingImport, setParsingImport] = useState(false);

  // Seleção em massa (ativar modo IA ou Manual em várias conversas)
  const [selectionMode, setSelectionMode] = useState(false);
  const [selectedBulkIds, setSelectedBulkIds] = useState<string[]>([]);
  const [applyingBulk, setApplyingBulk] = useState(false);
  const [queueCollapsedMobile, setQueueCollapsedMobile] = useState(false);
  const messagesContainerRef = useRef<HTMLDivElement>(null);
  const messagesEndRef = useRef<HTMLDivElement>(null);

  const selectedConv =
    conversations.find((c) => c.id === selectedId) || null;

  const loadConversations = async () => {
    try {
      const data = await api.get<Conversation[]>('/conversations');
      setConversations(data);
      onUnreadChange();
    } catch {
      // ignora
    }
  };

  const loadMeta = async () => {
    if (isAgent) return;
    try {
      const data = await api.get<{ rules: AiRule[]; tags: Tag[] }>('/rules');
      setAllTags(data.tags);
      setAllRules(data.rules);
    } catch {
      // ignora
    }
  };

  const loadWorkspaceAgents = async () => {
    try {
      const data = await api.get<{
        multiAgentEnabled: boolean;
        agents: WorkspaceAgentOption[];
      }>('/team/agents');
      setWorkspaceAgents(data.agents || []);
      setMultiAgentActive(Boolean(data.multiAgentEnabled));
    } catch {
      // ignora
    }
  };

  const handleAssignConversation = async (agentEmailOrEmpty: string) => {
    if (!selectedConv) return;
    setAssigningConv(true);
    try {
      const chosen = workspaceAgents.find((a) => a.email === agentEmailOrEmpty);
      const updated = await api.patch<Conversation>(
        `/conversations/${selectedConv.id}/assign`,
        chosen
          ? {
              assignedToUserId: chosen.userId,
              teamMemberId: chosen.teamMemberId,
            }
          : { assignedToUserId: null, teamMemberId: null }
      );
      setConversations((prev) =>
        prev.map((c) => (c.id === updated.id ? { ...c, ...updated } : c))
      );
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Erro ao atribuir conversa.');
    } finally {
      setAssigningConv(false);
    }
  };

  const handleOpenOrSendToPipeline = async () => {
    if (!selectedConv || !onOpenPipeline) return;
    if (selectedConv.pipelineCard) {
      onOpenPipeline();
      return;
    }
    setCreatingPipelineCard(true);
    try {
      await api.post('/pipeline/cards', {
        conversationId: selectedConv.id,
        title: selectedConv.contact.name || selectedConv.contact.phone,
      });
      await loadConversations();
      onOpenPipeline();
    } catch (err) {
      alert(
        err instanceof Error
          ? err.message
          : 'Erro ao adicionar conversa ao Pipeline.'
      );
    } finally {
      setCreatingPipelineCard(false);
    }
  };

  const loadReplyQueue = async () => {
    try {
      const data = await api.get<{ items: AiReplyQueueItem[] }>(
        '/conversations/reply-queue'
      );
      setReplyQueue(data.items || []);
    } catch {
      // ignora
    }
  };

  useEffect(() => {
    void loadConversations();
    void loadMeta();
    void loadReplyQueue();
    void loadWorkspaceAgents();
  }, []);

  useEffect(() => {
    const incoming = initialConversationId ?? null;
    if (incoming !== lastSyncedConvIdRef.current) {
      lastSyncedConvIdRef.current = incoming;
      setSelectedId(incoming);
      if (incoming) {
        setShowTagsPanel(false);
      }
    }
  }, [initialConversationId]);

  useEffect(() => {
    if (selectedId !== lastSyncedConvIdRef.current) {
      lastSyncedConvIdRef.current = selectedId;
      onSelectedConversationChange?.(selectedId);
    }
  }, [selectedId, onSelectedConversationChange]);

  useEffect(() => {
    setEditingContactName(false);
    setContactNameDraft('');
    setOpenHeaderMenu(null);
    if (!selectedId) {
      setMessages([]);
      return;
    }
    api
      .get<Message[]>(`/conversations/${selectedId}/messages`)
      .then((msgs) => {
        setMessages(msgs);
        setConversations((prev) =>
          prev.map((c) => (c.id === selectedId ? { ...c, unreadCount: 0 } : c))
        );
        onUnreadChange();
      })
      .catch(() => {});
  }, [selectedId]);

  useEffect(() => {
    if (!openHeaderMenu) return;
    const handleOutside = (e: MouseEvent) => {
      if (
        headerMenuRef.current &&
        !headerMenuRef.current.contains(e.target as Node)
      ) {
        setOpenHeaderMenu(null);
      }
    };
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpenHeaderMenu(null);
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleEsc);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleEsc);
    };
  }, [openHeaderMenu]);

  useEffect(() => {
    const el = messagesContainerRef.current;
    if (el) {
      el.scrollTop = el.scrollHeight;
    } else {
      messagesEndRef.current?.scrollIntoView({ behavior: 'auto', block: 'nearest' });
    }
  }, [messages]);

  useEffect(() => {
    const onNewMessage = (msg: Message) => {
      if (msg.conversationId === selectedId) {
        setMessages((prev) =>
          prev.some((m) => m.id === msg.id) ? prev : [...prev, msg]
        );
      }
    };
    const onConvUpdated = () => {
      void loadConversations();
    };
    const onReplyQueue = (items: AiReplyQueueItem[]) => {
      setReplyQueue(Array.isArray(items) ? items : []);
    };

    socket.on('message:new', onNewMessage);
    socket.on('conversation:updated', onConvUpdated);
    socket.on('ai:reply-queue', onReplyQueue);
    return () => {
      socket.off('message:new', onNewMessage);
      socket.off('conversation:updated', onConvUpdated);
      socket.off('ai:reply-queue', onReplyQueue);
    };
  }, [selectedId]);

  const handleSend = async (e: FormEvent) => {
    e.preventDefault();
    if (!selectedId || !draft.trim() || sending) return;
    setSending(true);
    try {
      await api.post(`/conversations/${selectedId}/send`, {
        body: draft.trim(),
      });
      setDraft('');
      await loadConversations();
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Erro ao enviar mensagem.');
    } finally {
      setSending(false);
    }
  };

  const handleDetectCalendarEvent = async () => {
    if (!selectedConv || detectingCalendar) return;
    setDetectingCalendar(true);
    try {
      const res = await api.post<{
        detected: boolean;
        updatedExisting?: boolean;
        reason?: string;
        suggestion?: { title: string; startAt: string };
      }>(`/calendar/detect/${selectedConv.id}`);
      if (res.detected && res.suggestion) {
        const when = new Date(res.suggestion.startAt).toLocaleString('pt-BR', {
          day: '2-digit',
          month: '2-digit',
          hour: '2-digit',
          minute: '2-digit',
        });
        const go = confirm(
          `Sugestão de evento ${res.updatedExisting ? 'atualizada' : 'criada'}: "${res.suggestion.title}" (${when}).\n\nDeseja abrir a aba Agenda Google para revisar e aprovar agora?`
        );
        if (go && onOpenCalendar) {
          onOpenCalendar();
        }
      } else {
        alert(
          res.reason ||
            'Nenhum compromisso com data e horário definidos foi detectado nesta conversa.'
        );
      }
    } catch (err) {
      alert(
        err instanceof Error
          ? err.message
          : 'Erro ao detectar compromisso para a Agenda Google.'
      );
    } finally {
      setDetectingCalendar(false);
    }
  };

  const handleToggleMode = async () => {
    if (!selectedConv) return;
    const nextMode = selectedConv.mode === 'AUTO' ? 'MANUAL' : 'AUTO';
    try {
      const updated = await api.patch<Conversation>(
        `/conversations/${selectedConv.id}/mode`,
        { mode: nextMode }
      );
      setConversations((prev) =>
        prev.map((c) => (c.id === updated.id ? updated : c))
      );
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Erro ao alternar modo.');
    }
  };

  const handleAssignRule = async (ruleId: string) => {
    if (!selectedConv) return;
    try {
      const updated = await api.patch<Conversation>(
        `/conversations/${selectedConv.id}/mode`,
        { mode: selectedConv.mode, activeRuleId: ruleId || null }
      );
      setConversations((prev) =>
        prev.map((c) => (c.id === updated.id ? updated : c))
      );
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Erro ao vincular fluxo.');
    }
  };

  const handleAiReplyNow = async () => {
    if (!selectedConv || aiReplying) return;
    setAiReplying(true);
    try {
      await api.post(`/conversations/${selectedConv.id}/ai-reply`);
      await loadConversations();
    } catch (err) {
      alert(
        err instanceof Error
          ? err.message
          : 'Erro ao acionar resposta da IA agora.'
      );
    } finally {
      setAiReplying(false);
    }
  };

  const handleSummarize = async () => {
    if (!selectedConv) return;
    setSummarizing(true);
    setShowSummary(true);
    try {
      const res = await api.post<{ summary: string; updatedAt: string }>(
        `/conversations/${selectedConv.id}/summary`
      );
      setConversations((prev) =>
        prev.map((c) =>
          c.id === selectedConv.id
            ? { ...c, aiSummary: res.summary, aiSummaryUpdatedAt: res.updatedAt }
            : c
        )
      );
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Erro ao gerar resumo.');
    } finally {
      setSummarizing(false);
    }
  };

  const handleToggleTag = async (tagId: string) => {
    if (!selectedConv) return;
    const currentTagIds = (selectedConv.contact.tags || []).map((t) => t.tag.id);
    const nextTagIds = currentTagIds.includes(tagId)
      ? currentTagIds.filter((id) => id !== tagId)
      : [...currentTagIds, tagId];

    try {
      const updated = await api.patch<Conversation>(
        `/conversations/${selectedConv.id}/contact`,
        { tagIds: nextTagIds }
      );
      setConversations((prev) =>
        prev.map((c) => (c.id === updated.id ? updated : c))
      );
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Erro ao atualizar tags.');
    }
  };

  const previewParsedNumbers = useMemo(
    () => parseNumbersPreview(numbersRawText),
    [numbersRawText]
  );

  const handleStartEditContactName = () => {
    if (!selectedConv) return;
    setContactNameDraft(selectedConv.contact.name || '');
    setEditingContactName(true);
  };

  const handleSaveContactName = async (e?: FormEvent) => {
    e?.preventDefault();
    if (!selectedConv || savingContactName) return;
    setSavingContactName(true);
    try {
      const updated = await api.patch<Conversation>(
        `/conversations/${selectedConv.id}/contact`,
        { name: contactNameDraft }
      );
      setConversations((prev) =>
        prev.map((c) => (c.id === updated.id ? { ...c, ...updated } : c))
      );
      setEditingContactName(false);
    } catch (err) {
      alert(
        err instanceof Error ? err.message : 'Erro ao salvar nome do contato.'
      );
    } finally {
      setSavingContactName(false);
    }
  };

  const handleNumbersFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const content = String(reader.result || '');
      setNumbersRawText((prev) =>
        prev.trim() ? `${prev.trim()}\n${content}` : content
      );
    };
    reader.readAsText(file, 'utf-8');
    e.target.value = '';
  };

  const handleConfirmImportNumbers = async (e: FormEvent) => {
    e.preventDefault();
    if (previewParsedNumbers.length === 0) {
      alert(
        'Cole ao menos um número válido (com DDD) ou selecione um arquivo .csv/.txt.'
      );
      return;
    }
    setImportingNumbers(true);
    try {
      const res = await api.post<{
        importedCount: number;
        createdCount: number;
        updatedCount: number;
        firstConversationId: string | null;
      }>('/conversations/import-numbers', {
        contacts: previewParsedNumbers,
        mode: numbersMode,
        useNumberAsName: numbersUseNumberAsName,
        updateExistingMode: numbersUpdateExistingMode,
      });
      await loadConversations();
      if (res.importedCount === 1 && res.firstConversationId) {
        setSelectedId(res.firstConversationId);
      }
      setShowImportModal(false);
      setNumbersRawText('');
      alert(
        `Importação concluída! ${res.createdCount} novo(s) e ${res.updatedCount} atualizado(s) em modo ${
          numbersMode === 'AUTO' ? 'IA Automática' : 'Manual'
        }.`
      );
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Erro ao importar números.');
    } finally {
      setImportingNumbers(false);
    }
  };

  const handleStartConversation = async (e: FormEvent) => {
    e.preventDefault();
    try {
      const conv = await api.post<Conversation>('/conversations/start', {
        phone: newPhone,
        name: newName,
        message: newFirstMsg,
        mode: newMode,
      });
      await loadConversations();
      setSelectedId(conv.id);
      setShowNewModal(false);
      setNewPhone('');
      setNewName('');
      setNewFirstMsg('');
      setNewMode('MANUAL');
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Erro ao iniciar conversa.');
    }
  };

  const applyImportPreview = (res: {
    speakers: string[];
    messages: Array<{ sender: string; body: string; timestamp: string | null }>;
  }) => {
    setImportSpeakers(res.speakers);
    setImportParsedMessages(res.messages);
    if (res.speakers.length > 0 && !res.speakers.includes(importMySender)) {
      const guessedMe = res.speakers[0];
      setImportMySender(guessedMe);
      const other = res.speakers.find((s) => s !== guessedMe);
      if (other && !importContactName) {
        setImportContactName(other);
      }
    }
  };

  const handleImportFileChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setParsingImport(true);
    const formData = new FormData();
    formData.append('file', file);
    try {
      const res = await api.post<{
        speakers: string[];
        messages: Array<{ sender: string; body: string; timestamp: string | null }>;
      }>('/conversations/import-preview', formData);
      applyImportPreview(res);
    } catch (err) {
      alert(
        err instanceof Error ? err.message : 'Erro ao ler arquivo exportado.'
      );
    } finally {
      setParsingImport(false);
      e.target.value = '';
    }
  };

  const handleParseImportText = async () => {
    if (!importRawText.trim()) return;
    setParsingImport(true);
    try {
      const res = await api.post<{
        speakers: string[];
        messages: Array<{ sender: string; body: string; timestamp: string | null }>;
      }>('/conversations/import-preview', { text: importRawText });
      applyImportPreview(res);
    } catch (err) {
      alert(
        err instanceof Error ? err.message : 'Erro ao interpretar conversa.'
      );
    } finally {
      setParsingImport(false);
    }
  };

  const handleConfirmImport = async (e: FormEvent) => {
    e.preventDefault();
    if (importParsedMessages.length === 0 && !importRawText.trim()) {
      alert('Envie um arquivo .txt do WhatsApp ou cole o texto da conversa.');
      return;
    }
    setImporting(true);
    try {
      const res = await api.post<{
        conversation: Conversation;
        importedCount: number;
      }>('/conversations/import', {
        phone: importPhone,
        contactName: importUseNumberAsName ? '' : importContactName,
        useNumberAsName: importUseNumberAsName,
        mySenderName: importMySender,
        mode: importMode,
        autoSummarize: importAutoSummarize,
        rawText: importParsedMessages.length === 0 ? importRawText : undefined,
        messages: importParsedMessages.length > 0 ? importParsedMessages : undefined,
      });
      await loadConversations();
      if (res.conversation?.id) {
        setSelectedId(res.conversation.id);
      }
      setShowImportModal(false);
      setImportPhone('');
      setImportContactName('');
      setImportUseNumberAsName(false);
      setImportRawText('');
      setImportSpeakers([]);
      setImportMySender('');
      setImportParsedMessages([]);
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Erro ao importar conversa.');
    } finally {
      setImporting(false);
    }
  };

  const toggleBulkSelect = (convId: string) => {
    setSelectedBulkIds((prev) =>
      prev.includes(convId)
        ? prev.filter((id) => id !== convId)
        : [...prev, convId]
    );
  };

  const handleBulkMode = async (mode: 'AUTO' | 'MANUAL') => {
    if (selectedBulkIds.length === 0 || applyingBulk) return;
    setApplyingBulk(true);
    try {
      await api.patch('/conversations/bulk-mode', {
        conversationIds: selectedBulkIds,
        mode,
      });
      await loadConversations();
      setSelectedBulkIds([]);
      setSelectionMode(false);
    } catch (err) {
      alert(
        err instanceof Error
          ? err.message
          : 'Erro ao atualizar modo das conversas selecionadas.'
      );
    } finally {
      setApplyingBulk(false);
    }
  };

  const handleClearCompletedQueue = async () => {
    try {
      const res = await api.post<{ items: AiReplyQueueItem[] }>(
        '/conversations/reply-queue/clear'
      );
      setReplyQueue(res.items || []);
    } catch {
      // ignora
    }
  };

  const handleResolveAttention = async (conversationId: string) => {
    try {
      const updated = await api.post<Conversation>(
        `/conversations/${conversationId}/resolve-attention`
      );
      setConversations((prev) =>
        prev.map((c) => (c.id === updated.id ? { ...c, ...updated } : c))
      );
    } catch (err) {
      alert(
        err instanceof Error
          ? err.message
          : 'Erro ao marcar atenção humana como resolvida.'
      );
    }
  };

  const handleRetryQueueItem = async (conversationId: string) => {
    setQueueActionId(conversationId);
    try {
      const res = await api.post<{ items: AiReplyQueueItem[] }>(
        `/conversations/reply-queue/${conversationId}/retry`
      );
      setReplyQueue(res.items || []);
    } catch (err) {
      alert(
        err instanceof Error
          ? err.message
          : 'Erro ao reprocessar resposta da IA.'
      );
    } finally {
      setQueueActionId(null);
    }
  };

  const handleCancelQueueItem = async (conversationId: string) => {
    setQueueActionId(conversationId);
    try {
      const res = await api.post<{ items: AiReplyQueueItem[] }>(
        `/conversations/reply-queue/${conversationId}/cancel`
      );
      setReplyQueue(res.items || []);
    } catch (err) {
      alert(
        err instanceof Error
          ? err.message
          : 'Erro ao cancelar processamento da IA.'
      );
    } finally {
      setQueueActionId(null);
    }
  };

  const handleRetryAllFailedQueue = async () => {
    setRetryingAllFailed(true);
    try {
      const res = await api.post<{ items: AiReplyQueueItem[] }>(
        '/conversations/reply-queue/retry-failed'
      );
      setReplyQueue(res.items || []);
    } catch (err) {
      alert(
        err instanceof Error
          ? err.message
          : 'Erro ao reprocessar falhas da fila.'
      );
    } finally {
      setRetryingAllFailed(false);
    }
  };

  const queuedOrProcessingCount = replyQueue.filter(
    (i) => i.status === 'RECEIVED_QUEUED' || i.status === 'PROCESSING'
  ).length;
  const respondingCount = replyQueue.filter(
    (i) => i.status === 'RESPONDING'
  ).length;
  const respondedCount = replyQueue.filter(
    (i) => i.status === 'RESPONDED'
  ).length;
  const failedCount = replyQueue.filter((i) => i.status === 'FAILED').length;

  const filtered = conversations.filter((c) => {
    const q = search.toLowerCase();
    return (
      (c.contact.name || '').toLowerCase().includes(q) ||
      c.contact.phone.includes(q) ||
      (c.lastMessagePreview || '').toLowerCase().includes(q)
    );
  });

  return (
    <div className="mx-auto flex h-full min-h-0 w-full max-w-7xl flex-col gap-2 sm:gap-3">
      {/* Bloco Superior: Fila de Pendência de Respostas da IA em Tempo Real */}
      <div
        className={`shrink-0 rounded-2xl border border-slate-800 bg-slate-900/80 px-3 py-2 sm:px-4 sm:py-3 ${
          selectedConv && replyQueue.length === 0 ? 'hidden lg:block' : ''
        }`}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex min-w-0 flex-wrap items-center gap-1.5 sm:gap-2">
            <span className="inline-flex items-center gap-1.5 text-xs font-bold text-white">
              <Clock className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
              <span className="sm:hidden">Fila IA</span>
              <span className="hidden sm:inline">
                Fila de Pendência de Respostas (IA)
              </span>
            </span>
            <span className="rounded-full bg-violet-500/15 px-2 py-0.5 text-[10px] font-semibold text-violet-300">
              Proc: {queuedOrProcessingCount}
            </span>
            <span className="rounded-full bg-sky-500/15 px-2 py-0.5 text-[10px] font-semibold text-sky-300">
              Resp: {respondingCount}
            </span>
            <span className="hidden rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-semibold text-emerald-300 sm:inline-block">
              Respondidos: {respondedCount}
            </span>
            {failedCount > 0 && (
              <span className="rounded-full bg-rose-500/15 px-2 py-0.5 text-[10px] font-semibold text-rose-300">
                Erros: {failedCount}
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
            {failedCount > 0 && (
              <button
                type="button"
                disabled={retryingAllFailed}
                onClick={() => void handleRetryAllFailedQueue()}
                className="inline-flex items-center gap-1 rounded-lg border border-rose-500/40 bg-rose-500/15 px-2 py-1 text-[10px] font-semibold text-rose-200 transition hover:bg-rose-500/25 disabled:opacity-50 sm:px-2.5 sm:text-[11px]"
              >
                <RotateCcw
                  className={`h-3 w-3 ${retryingAllFailed ? 'animate-spin' : ''}`}
                />
                {retryingAllFailed
                  ? 'Reprocessando...'
                  : `Reprocessar (${failedCount})`}
              </button>
            )}
            {(respondedCount > 0 || failedCount > 0) && (
              <button
                type="button"
                onClick={handleClearCompletedQueue}
                className="text-[10px] font-medium text-slate-400 transition hover:text-white sm:text-[11px]"
              >
                Limpar
              </button>
            )}
            {replyQueue.length > 0 && (
              <button
                type="button"
                onClick={() => setQueueCollapsedMobile((v) => !v)}
                aria-label={
                  queueCollapsedMobile ? 'Expandir fila IA' : 'Recolher fila IA'
                }
                className="inline-flex items-center gap-0.5 rounded-lg border border-slate-700 bg-slate-800/80 px-1.5 py-1 text-[10px] font-semibold text-slate-300 lg:hidden"
              >
                {queueCollapsedMobile ? (
                  <ChevronDown className="h-3.5 w-3.5" />
                ) : (
                  <ChevronUp className="h-3.5 w-3.5" />
                )}
              </button>
            )}
          </div>
        </div>

        {replyQueue.length === 0 ? (
          <p className="mt-1.5 hidden text-[11px] text-slate-500 sm:block">
            Nenhuma mensagem em processamento no momento. Quando um cliente enviar mensagem com a IA ativa, o status (Na fila → Processando → Respondendo → Respondido) aparecerá aqui ao vivo.
          </p>
        ) : (
          <div
            className={`mt-2 flex gap-2 overflow-x-auto pb-1 ${
              queueCollapsedMobile ? 'hidden lg:flex' : ''
            }`}
          >
            {replyQueue.map((item) => {
              const badgeMeta =
                item.status === 'RECEIVED_QUEUED'
                  ? {
                      label: 'Na fila',
                      cls: 'border-amber-500/35 bg-amber-500/10 text-amber-200',
                      icon: <Clock className="h-3 w-3 text-amber-300" />,
                    }
                  : item.status === 'PROCESSING'
                    ? {
                        label: 'Processando IA',
                        cls: 'border-violet-500/40 bg-violet-500/15 text-violet-200',
                        icon: (
                          <Loader2 className="h-3 w-3 animate-spin text-violet-300" />
                        ),
                      }
                    : item.status === 'RESPONDING'
                      ? {
                          label: 'Respondendo...',
                          cls: 'border-sky-500/40 bg-sky-500/15 text-sky-200',
                          icon: (
                            <span className="h-2 w-2 animate-ping rounded-full bg-sky-400" />
                          ),
                        }
                      : item.status === 'RESPONDED'
                        ? {
                            label: 'Respondido',
                            cls: 'border-emerald-500/35 bg-emerald-500/10 text-emerald-200',
                            icon: (
                              <CheckCircle2 className="h-3 w-3 text-emerald-400" />
                            ),
                          }
                        : {
                            label: 'Falha',
                            cls: 'border-rose-500/40 bg-rose-500/15 text-rose-200',
                            icon: (
                              <AlertTriangle className="h-3 w-3 text-rose-400" />
                            ),
                          };

              const isInFlight =
                item.status === 'RECEIVED_QUEUED' ||
                item.status === 'PROCESSING' ||
                item.status === 'RESPONDING';
              const isBusy = queueActionId === item.conversationId;

              return (
                <div
                  key={item.conversationId}
                  className={`flex shrink-0 items-center gap-2 rounded-xl border px-3 py-1.5 transition ${badgeMeta.cls}`}
                >
                  <button
                    type="button"
                    title={item.detail || item.lastIncomingPreview}
                    onClick={() => {
                      setSelectionMode(false);
                      setSelectedId(item.conversationId);
                    }}
                    className="flex items-center gap-2 text-left hover:brightness-110"
                  >
                    {badgeMeta.icon}
                    <div className="max-w-[175px]">
                      <div className="flex items-center gap-1.5">
                        <span className="truncate text-[11px] font-bold text-white">
                          {item.contactName}
                        </span>
                        <span className="text-[10px] font-semibold opacity-90">
                          • {badgeMeta.label}
                        </span>
                      </div>
                      <p className="truncate text-[10px] opacity-75">
                        {item.detail || item.lastIncomingPreview}
                      </p>
                    </div>
                  </button>

                  {item.status === 'FAILED' && (
                    <div className="ml-1 flex items-center gap-1 border-l border-rose-500/30 pl-2">
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() =>
                          void handleRetryQueueItem(item.conversationId)
                        }
                        title="Reprocessar resposta com a IA"
                        className="inline-flex items-center gap-1 rounded-lg bg-rose-500/25 px-2 py-1 text-[10px] font-semibold text-white transition hover:bg-emerald-500 hover:text-slate-950 disabled:opacity-50"
                      >
                        <RotateCcw
                          className={`h-3 w-3 ${isBusy ? 'animate-spin' : ''}`}
                        />
                        Reprocessar
                      </button>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() =>
                          void handleCancelQueueItem(item.conversationId)
                        }
                        title="Remover da fila"
                        className="rounded-md p-1 text-rose-200/70 transition hover:bg-rose-500/20 hover:text-white disabled:opacity-50"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    </div>
                  )}

                  {isInFlight && (
                    <div className="ml-1 border-l border-white/15 pl-2">
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() =>
                          void handleCancelQueueItem(item.conversationId)
                        }
                        title="Cancelar processamento desta mensagem"
                        className="inline-flex items-center gap-1 rounded-lg bg-slate-950/60 px-2 py-1 text-[10px] font-semibold text-slate-200 transition hover:bg-rose-500 hover:text-white disabled:opacity-50"
                      >
                        <X className="h-3 w-3" />
                        Cancelar
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-2xl border border-slate-800 bg-slate-900/70 lg:flex-row">
      {/* Coluna Esquerda: Lista de Conversas (oculta no celular quando um chat está aberto) */}
      <div
        className={`${
          selectedConv ? 'hidden lg:flex' : 'flex min-h-0 flex-1'
        } w-full flex-col border-slate-800 lg:w-80 lg:flex-none lg:shrink-0 lg:border-r`}
      >
        <div className="shrink-0 space-y-2.5 border-b border-slate-800 p-3 sm:space-y-3 sm:p-4">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-base font-bold text-white">Conversas</h2>
            {!isAgent && (
              <div className="flex items-center gap-1.5">
                <button
                  onClick={() => setShowImportModal(true)}
                  title="Importar números em massa (.csv/.txt) ou conversa antiga do WhatsApp"
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-xs font-semibold text-slate-200 hover:bg-slate-700"
                >
                  <Upload className="h-3.5 w-3.5 text-emerald-400" />
                  Importar
                </button>
                <button
                  onClick={() => setShowNewModal(true)}
                  className="inline-flex items-center gap-1 rounded-lg bg-emerald-500/15 px-2.5 py-1.5 text-xs font-semibold text-emerald-300 ring-1 ring-emerald-500/30 hover:bg-emerald-500/25"
                >
                  <MessageSquarePlus className="h-3.5 w-3.5" />
                  Novo
                </button>
              </div>
            )}
          </div>

          <div className="relative">
            <Search className="pointer-events-none absolute top-2.5 left-3 h-4 w-4 text-slate-500" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Buscar contato ou mensagem..."
              className="w-full rounded-xl border border-slate-800 bg-slate-950 py-2 pr-3 pl-9 text-xs text-slate-200 placeholder-slate-500 focus:border-emerald-500 focus:outline-none"
            />
          </div>

          {/* Controle de Seleção em Massa (somente dono) */}
          {!isAgent && (
            <div className="flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => {
                  setSelectionMode((prev) => {
                    if (prev) setSelectedBulkIds([]);
                    return !prev;
                  });
                }}
                className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-[11px] font-semibold transition ${
                  selectionMode
                    ? 'bg-emerald-500/20 text-emerald-300 ring-1 ring-emerald-500/40'
                    : 'border border-slate-800 bg-slate-950 text-slate-400 hover:text-slate-200'
                }`}
              >
                <CheckSquare className="h-3.5 w-3.5" />
                {selectionMode ? 'Sair da Seleção' : 'Selecionar Conversas'}
              </button>

              {selectionMode && filtered.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    const filteredIds = filtered.map((c) => c.id);
                    const allSelected = filteredIds.every((id) =>
                      selectedBulkIds.includes(id)
                    );
                    setSelectedBulkIds(allSelected ? [] : filteredIds);
                  }}
                className="text-[11px] font-medium text-emerald-400 hover:text-emerald-300"
              >
                {filtered.every((c) => selectedBulkIds.includes(c.id))
                  ? 'Desmarcar todas'
                  : `Selecionar todas (${filtered.length})`}
              </button>
            )}
          </div>
          )}

          {selectionMode && (
            <div className="space-y-2 rounded-xl border border-emerald-500/25 bg-slate-950/90 p-2.5">
              <div className="flex items-center justify-between text-[11px] text-slate-300">
                <span>
                  <strong>{selectedBulkIds.length}</strong> conversa(s) selecionada(s)
                </span>
                {selectedBulkIds.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setSelectedBulkIds([])}
                    className="text-slate-400 hover:text-white"
                  >
                    Limpar
                  </button>
                )}
              </div>
              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  disabled={selectedBulkIds.length === 0 || applyingBulk}
                  onClick={() => handleBulkMode('AUTO')}
                  className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-emerald-500 px-2.5 py-1.5 text-[11px] font-semibold text-slate-950 transition hover:bg-emerald-400 disabled:opacity-40"
                >
                  <Bot className="h-3.5 w-3.5" />
                  Ativar IA
                </button>
                <button
                  type="button"
                  disabled={selectedBulkIds.length === 0 || applyingBulk}
                  onClick={() => handleBulkMode('MANUAL')}
                  className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-sky-500 px-2.5 py-1.5 text-[11px] font-semibold text-slate-950 transition hover:bg-sky-400 disabled:opacity-40"
                >
                  <User className="h-3.5 w-3.5" />
                  Modo Manual
                </button>
              </div>
            </div>
          )}
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain divide-y divide-slate-800/60">
          {filtered.length === 0 ? (
            <div className="p-8 text-center text-xs text-slate-500">
              Nenhuma conversa encontrada. Conecte o WhatsApp ou inicie um novo chat.
            </div>
          ) : (
            filtered.map((conv) => {
              const isSelected = conv.id === selectedId;
              const isChecked = selectedBulkIds.includes(conv.id);
              const label = conv.contact.name || conv.contact.phone;
              return (
                <button
                  key={conv.id}
                  onClick={() => {
                    if (selectionMode) {
                      toggleBulkSelect(conv.id);
                      return;
                    }
                    setSelectedId(conv.id);
                    setShowTagsPanel(false);
                  }}
                  className={`flex w-full items-start gap-3 p-3.5 text-left transition ${
                    selectionMode && isChecked
                      ? 'bg-emerald-500/15'
                      : isSelected
                        ? 'bg-emerald-500/10'
                        : conv.needsHumanAttention
                          ? 'bg-amber-500/10 hover:bg-amber-500/15'
                          : 'hover:bg-slate-800/40'
                  }`}
                >
                  {selectionMode && (
                    <span className="mt-2.5 shrink-0 text-emerald-400">
                      {isChecked ? (
                        <CheckSquare className="h-4 w-4" />
                      ) : (
                        <Square className="h-4 w-4 text-slate-500" />
                      )}
                    </span>
                  )}
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-slate-800 text-xs font-bold text-emerald-300">
                    {label.slice(0, 2).toUpperCase()}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <p className="truncate text-sm font-semibold text-white">
                        {label}
                      </p>
                      <span className="shrink-0 text-[10px] text-slate-500">
                        {new Date(conv.lastMessageAt).toLocaleTimeString('pt-BR', {
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                      </span>
                    </div>
                    <p className="mt-0.5 truncate text-xs text-slate-400">
                      {conv.lastMessagePreview || 'Sem mensagens ainda'}
                    </p>
                    <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                      <span
                        className={`inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[10px] font-semibold ${
                          conv.mode === 'AUTO'
                            ? 'bg-emerald-500/15 text-emerald-300'
                            : 'bg-sky-500/15 text-sky-300'
                        }`}
                      >
                        {conv.mode === 'AUTO' ? (
                          <>
                            <Bot className="h-3 w-3" /> IA Auto
                          </>
                        ) : (
                          <>
                            <User className="h-3 w-3" /> Manual
                          </>
                        )}
                      </span>
                      {conv.needsHumanAttention && (
                        <span className="inline-flex items-center gap-1 rounded-md bg-amber-400/20 px-1.5 py-0.5 text-[10px] font-bold text-amber-300 ring-1 ring-amber-400/40">
                          <BellRing className="h-2.5 w-2.5" /> Atenção Humana
                        </span>
                      )}
                      {conv.assignedToName && (
                        <span className="inline-flex items-center gap-1 rounded-md bg-indigo-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-indigo-300">
                          <Users className="h-2.5 w-2.5" /> {conv.assignedToName}
                        </span>
                      )}
                      {conv.pipelineCard && (
                        <span
                          className="inline-flex items-center gap-1 rounded-md border border-slate-700 bg-slate-900 px-1.5 py-0.5 text-[10px] font-medium text-slate-200"
                        >
                          <span
                            className="h-1.5 w-1.5 rounded-full"
                            style={{ backgroundColor: conv.pipelineCard.stageColor }}
                          />
                          {conv.pipelineCard.stageName}
                        </span>
                      )}
                      {(conv.contact.tags || []).slice(0, 2).map(({ tag }) => (
                        <span
                          key={tag.id}
                          className="rounded-md bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-300"
                        >
                          {tag.name}
                        </span>
                      ))}
                      {conv.unreadCount > 0 && (
                        <span className="ml-auto rounded-full bg-emerald-500 px-1.5 py-0.5 text-[10px] font-bold text-slate-950">
                          {conv.unreadCount}
                        </span>
                      )}
                    </div>
                  </div>
                </button>
              );
            })
          )}
        </div>
      </div>

      {/* Coluna Direita: Janela do Chat (tela inteira no celular quando selecionada) */}
      <div
        className={`${
          selectedConv ? 'flex' : 'hidden lg:flex'
        } min-h-0 min-w-0 flex-1 flex-col bg-slate-950/40`}
      >
        {!selectedConv ? (
          <div className="flex flex-1 flex-col items-center justify-center p-8 text-center text-slate-500">
            <Bot className="mb-3 h-12 w-12 text-slate-700" />
            <p className="text-sm font-semibold text-slate-300">
              Selecione uma conversa
            </p>
            <p className="mt-1 max-w-sm text-xs">
              Alterne entre Modo Automático (IA) e Manual (Humano), envie mensagens diretas ou gere resumos com IA.
            </p>
          </div>
        ) : (
          <>
            {/* Header da conversa */}
            <div className="flex shrink-0 flex-col gap-2 border-b border-slate-800 bg-slate-900/80 px-3 py-2.5 sm:px-5 sm:py-3.5 lg:flex-row lg:items-center lg:justify-between lg:gap-3">
              <div className="flex min-w-0 flex-1 items-start gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedId(null);
                      setShowTagsPanel(false);
                      setShowSummary(false);
                    }}
                    aria-label="Voltar para lista de conversas"
                    className="mt-0.5 inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-slate-700 bg-slate-800 text-slate-200 transition hover:bg-slate-700 lg:hidden"
                  >
                    <ArrowLeft className="h-4 w-4" />
                  </button>
                  <div className="min-w-0 flex-1">
                    {editingContactName ? (
                      <form
                        onSubmit={handleSaveContactName}
                        className="flex items-center gap-1.5"
                      >
                        <input
                          autoFocus
                          value={contactNameDraft}
                          onChange={(e) => setContactNameDraft(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Escape') {
                              setEditingContactName(false);
                            }
                          }}
                          placeholder="Nome (vazio = usar número)"
                          className="min-w-0 flex-1 rounded-lg border border-emerald-500/60 bg-slate-950 px-2.5 py-1 text-xs font-semibold text-white placeholder-slate-500 focus:outline-none sm:max-w-xs sm:text-sm"
                        />
                        <button
                          type="submit"
                          disabled={savingContactName}
                          title="Salvar nome"
                          className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-emerald-500 text-slate-950 transition hover:bg-emerald-400 disabled:opacity-50"
                        >
                          <Check className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditingContactName(false)}
                          title="Cancelar edição"
                          className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-slate-700 bg-slate-800 text-slate-300 transition hover:bg-slate-700 hover:text-white"
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      </form>
                    ) : (
                      <div className="flex items-center gap-1.5">
                        <h3 className="truncate text-sm font-bold text-white">
                          {selectedConv.contact.name ||
                            selectedConv.contact.phone}
                        </h3>
                        {!isAgent && (
                          <button
                            type="button"
                            onClick={handleStartEditContactName}
                            title="Editar nome do contato"
                            className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-slate-400 transition hover:bg-slate-800 hover:text-emerald-300"
                          >
                            <Pencil className="h-3 w-3" />
                          </button>
                        )}
                      </div>
                    )}
                    <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-slate-400">
                      <span className="shrink-0">
                        +{selectedConv.contact.phone}
                      </span>
                      {selectedConv.assignedToName && (
                        <span className="inline-flex max-w-full items-center gap-1 rounded bg-indigo-500/15 px-1.5 py-0.5 text-[10px] font-medium text-indigo-300">
                          <Users className="h-2.5 w-2.5 shrink-0" />
                          <span className="truncate">{selectedConv.assignedToName}</span>
                        </span>
                      )}
                      {selectedConv.pipelineCard && (
                        <span className="inline-flex max-w-full items-center gap-1 rounded border border-slate-700 bg-slate-800/80 px-1.5 py-0.5 text-[10px] font-medium text-slate-200">
                          <span
                            className="h-1.5 w-1.5 shrink-0 rounded-full"
                            style={{ backgroundColor: selectedConv.pipelineCard.stageColor }}
                          />
                          <span className="truncate">
                            {selectedConv.pipelineCard.stageName}
                          </span>
                        </span>
                      )}
                      {selectedConv.resolvedRule && (
                        <span className="max-w-full truncate rounded bg-slate-800 px-1.5 py-0.5 text-[10px] text-emerald-300 sm:text-[11px]">
                          Regra ({selectedConv.resolvedRule.levelLabel}):{' '}
                          {selectedConv.resolvedRule.name}
                        </span>
                      )}
                      {selectedConv.campaignAiPrompt?.trim() && (
                        <span
                          title={selectedConv.campaignAiPrompt}
                          className="inline-flex max-w-full items-center gap-1 rounded bg-cyan-500/15 px-1.5 py-0.5 text-[10px] text-cyan-300 sm:text-[11px]"
                        >
                          <span className="truncate">
                            Roteiro Campanha
                            {selectedConv.campaignName
                              ? `: ${selectedConv.campaignName}`
                              : ''}
                          </span>
                          <button
                            type="button"
                            onClick={async () => {
                              if (
                                !confirm(
                                  'Remover o roteiro de campanha desta conversa?'
                                )
                              )
                                return;
                              try {
                                const updated = await api.patch<Conversation>(
                                  `/conversations/${selectedConv.id}/mode`,
                                  {
                                    mode: selectedConv.mode,
                                    clearCampaignPrompt: true,
                                  }
                                );
                                setConversations((prev) =>
                                  prev.map((c) =>
                                    c.id === updated.id ? updated : c
                                  )
                                );
                              } catch (err) {
                                alert(
                                  err instanceof Error
                                    ? err.message
                                    : 'Erro ao remover roteiro da campanha.'
                                );
                              }
                            }}
                            title="Remover roteiro de campanha desta conversa"
                            className="ml-0.5 shrink-0 text-cyan-200 hover:text-rose-300"
                          >
                            ×
                          </button>
                        </span>
                      )}
                    </div>
                  </div>
              </div>

              {/* Barra de ações organizada em dropdowns intuitivos + Switch IA/Manual */}
              <div
                ref={headerMenuRef}
                className="relative flex shrink-0 flex-wrap items-center gap-1.5 sm:gap-2"
              >
                {/* Dropdown 1: Ações IA (Responder IA, Resumo IA, Agendar Google) */}
                {!isAgent && (
                  <div className="sm:relative">
                    <button
                      type="button"
                      onClick={() =>
                        setOpenHeaderMenu((prev) => (prev === 'ai' ? null : 'ai'))
                      }
                      aria-expanded={openHeaderMenu === 'ai'}
                      className={`inline-flex items-center gap-1.5 rounded-xl border px-2.5 py-1.5 text-[11px] font-semibold transition sm:px-3 sm:text-xs ${
                        openHeaderMenu === 'ai' ||
                        aiReplying ||
                        summarizing ||
                        detectingCalendar
                          ? 'border-violet-500/50 bg-violet-500/20 text-violet-200'
                          : 'border-violet-500/30 bg-violet-500/10 text-violet-300 hover:bg-violet-500/20'
                      }`}
                    >
                      {aiReplying || summarizing || detectingCalendar ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Sparkles className="h-3.5 w-3.5" />
                      )}
                      <span>
                        {aiReplying
                          ? 'Respondendo...'
                          : summarizing
                            ? 'Resumindo...'
                            : detectingCalendar
                              ? 'Detectando...'
                              : 'Ações IA'}
                      </span>
                      <ChevronDown
                        className={`h-3.5 w-3.5 transition-transform ${
                          openHeaderMenu === 'ai' ? 'rotate-180' : ''
                        }`}
                      />
                    </button>

                    {openHeaderMenu === 'ai' && (
                      <div className="absolute left-0 right-0 top-full z-40 mt-1.5 space-y-1 rounded-2xl border border-slate-700 bg-slate-900 p-2 shadow-2xl sm:left-auto sm:right-0 sm:w-72">
                        <p className="px-2.5 pt-1 pb-0.5 text-[10px] font-bold uppercase tracking-wider text-slate-500">
                          Assistente de IA nesta conversa
                        </p>

                        <button
                          type="button"
                          onClick={() => {
                            setOpenHeaderMenu(null);
                            void handleAiReplyNow();
                          }}
                          disabled={aiReplying || waState.status === 'DISCONNECTED'}
                          className="flex w-full items-start gap-2.5 rounded-xl px-2.5 py-2 text-left transition hover:bg-slate-800/80 disabled:cursor-not-allowed disabled:opacity-45"
                        >
                          <div className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-violet-500/15 text-violet-300">
                            <Bot className="h-3.5 w-3.5" />
                          </div>
                          <div className="min-w-0 flex-1">
                            <p className="text-xs font-semibold text-white">
                              {aiReplying ? 'Respondendo...' : 'Responder com IA agora'}
                            </p>
                            <p className="text-[11px] text-slate-400">
                              Gera e envia resposta imediata para a última mensagem
                            </p>
                          </div>
                        </button>

                        <button
                          type="button"
                          onClick={() => {
                            setOpenHeaderMenu(null);
                            void handleSummarize();
                          }}
                          disabled={summarizing}
                          className="flex w-full items-start gap-2.5 rounded-xl px-2.5 py-2 text-left transition hover:bg-slate-800/80 disabled:cursor-not-allowed disabled:opacity-45"
                        >
                          <div className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-emerald-500/15 text-emerald-300">
                            <Sparkles className="h-3.5 w-3.5" />
                          </div>
                          <div className="min-w-0 flex-1">
                            <p className="text-xs font-semibold text-white">
                              {summarizing ? 'Resumindo...' : 'Resumo IA da conversa'}
                            </p>
                            <p className="text-[11px] text-slate-400">
                              Sintetiza contexto, pedidos e próximos passos
                            </p>
                          </div>
                        </button>

                        {canUseCalendar && (
                          <button
                            type="button"
                            onClick={() => {
                              setOpenHeaderMenu(null);
                              void handleDetectCalendarEvent();
                            }}
                            disabled={detectingCalendar}
                            className="flex w-full items-start gap-2.5 rounded-xl px-2.5 py-2 text-left transition hover:bg-slate-800/80 disabled:cursor-not-allowed disabled:opacity-45"
                          >
                            <div className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-amber-500/15 text-amber-300">
                              <CalendarPlus className="h-3.5 w-3.5" />
                            </div>
                            <div className="min-w-0 flex-1">
                              <p className="text-xs font-semibold text-white">
                                {detectingCalendar
                                  ? 'Analisando agenda...'
                                  : 'Detectar compromisso (Agenda)'}
                              </p>
                              <p className="text-[11px] text-slate-400">
                                Cria sugestão de evento no Google Agenda para aprovar
                              </p>
                            </div>
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                )}

                {/* Dropdown 2: Organizar / CRM (Pipeline, Responsável, Tags & Fluxo, Editar Nome) */}
                {(!isAgent ||
                  (canUsePipeline && onOpenPipeline) ||
                  multiAgentActive ||
                  workspaceAgents.length > 1) && (
                  <div className="sm:relative">
                    <button
                      type="button"
                      onClick={() =>
                        setOpenHeaderMenu((prev) =>
                          prev === 'organize' ? null : 'organize'
                        )
                      }
                      aria-expanded={openHeaderMenu === 'organize'}
                      className={`inline-flex items-center gap-1.5 rounded-xl border px-2.5 py-1.5 text-[11px] font-semibold transition sm:px-3 sm:text-xs ${
                        openHeaderMenu === 'organize' || showTagsPanel
                          ? 'border-sky-500/50 bg-sky-500/15 text-sky-200'
                          : 'border-slate-700 bg-slate-800 text-slate-200 hover:bg-slate-700'
                      }`}
                    >
                      <SlidersHorizontal className="h-3.5 w-3.5 text-sky-400" />
                      <span>Organizar</span>
                      {((selectedConv.contact.tags?.length || 0) > 0 ||
                        Boolean(selectedConv.pipelineCard) ||
                        Boolean(selectedConv.assignedToName)) && (
                        <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
                      )}
                      <ChevronDown
                        className={`h-3.5 w-3.5 transition-transform ${
                          openHeaderMenu === 'organize' ? 'rotate-180' : ''
                        }`}
                      />
                    </button>

                    {openHeaderMenu === 'organize' && (
                      <div className="absolute left-0 right-0 top-full z-40 mt-1.5 space-y-2.5 rounded-2xl border border-slate-700 bg-slate-900 p-3 shadow-2xl sm:left-auto sm:right-0 sm:w-72">
                        {(multiAgentActive || workspaceAgents.length > 1) && (
                          <div className="space-y-1">
                            <label className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                              <Users className="h-3 w-3 text-indigo-400" />
                              Responsável pelo atendimento
                            </label>
                            <select
                              disabled={assigningConv}
                              value={
                                workspaceAgents.find(
                                  (a) =>
                                    (selectedConv.assignedToUserId &&
                                      a.userId === selectedConv.assignedToUserId) ||
                                    (selectedConv.assignedToName &&
                                      a.name === selectedConv.assignedToName)
                                )?.email || ''
                              }
                              onChange={(e) => {
                                void handleAssignConversation(e.target.value);
                                setOpenHeaderMenu(null);
                              }}
                              className="w-full rounded-xl border border-indigo-500/35 bg-slate-950 px-2.5 py-2 text-xs font-medium text-indigo-200 outline-none focus:border-indigo-400"
                            >
                              <option value="" className="bg-slate-900 text-slate-300">
                                Fila Geral (Sem responsável)
                              </option>
                              {workspaceAgents.map((a) => (
                                <option
                                  key={a.email}
                                  value={a.email}
                                  className="bg-slate-900 text-white"
                                >
                                  Resp.: {a.name}
                                </option>
                              ))}
                            </select>
                          </div>
                        )}

                        <div className="space-y-1">
                          <p className="px-1 text-[10px] font-bold uppercase tracking-wider text-slate-500">
                            Gestão da conversa
                          </p>

                          {canUsePipeline && onOpenPipeline && (
                            <button
                              type="button"
                              disabled={creatingPipelineCard}
                              onClick={() => {
                                setOpenHeaderMenu(null);
                                void handleOpenOrSendToPipeline();
                              }}
                              className="flex w-full items-center justify-between gap-2 rounded-xl px-2.5 py-2 text-left text-xs font-medium text-slate-200 transition hover:bg-slate-800/80 disabled:opacity-50"
                            >
                              <span className="flex items-center gap-2.5">
                                <Kanban className="h-4 w-4 text-sky-400" />
                                <span>
                                  {creatingPipelineCard
                                    ? 'Adicionando ao Pipeline...'
                                    : selectedConv.pipelineCard
                                      ? 'Abrir card no Pipeline'
                                      : 'Adicionar ao Pipeline'}
                                </span>
                              </span>
                              {selectedConv.pipelineCard && (
                                <span className="inline-flex max-w-[110px] items-center gap-1 rounded-md border border-slate-700 bg-slate-950 px-1.5 py-0.5 text-[10px] text-sky-300">
                                  <span
                                    className="h-1.5 w-1.5 shrink-0 rounded-full"
                                    style={{
                                      backgroundColor:
                                        selectedConv.pipelineCard.stageColor,
                                    }}
                                  />
                                  <span className="truncate">
                                    {selectedConv.pipelineCard.stageName}
                                  </span>
                                </span>
                              )}
                            </button>
                          )}

                          {!isAgent && (
                            <>
                              <button
                                type="button"
                                onClick={() => {
                                  setShowTagsPanel((v) => !v);
                                  setOpenHeaderMenu(null);
                                }}
                                className="flex w-full items-center justify-between gap-2 rounded-xl px-2.5 py-2 text-left text-xs font-medium text-slate-200 transition hover:bg-slate-800/80"
                              >
                                <span className="flex items-center gap-2.5">
                                  <TagIcon className="h-4 w-4 text-emerald-400" />
                                  <span>
                                    {showTagsPanel
                                      ? 'Ocultar Tags & Fluxo IA'
                                      : 'Tags & Fluxo IA'}
                                  </span>
                                </span>
                                {(selectedConv.contact.tags?.length || 0) > 0 && (
                                  <span className="rounded-full bg-emerald-500/20 px-2 py-0.5 text-[10px] font-bold text-emerald-300">
                                    {selectedConv.contact.tags?.length}
                                  </span>
                                )}
                              </button>

                              <button
                                type="button"
                                onClick={() => {
                                  setOpenHeaderMenu(null);
                                  handleStartEditContactName();
                                }}
                                className="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left text-xs font-medium text-slate-200 transition hover:bg-slate-800/80"
                              >
                                <Pencil className="h-4 w-4 text-slate-400" />
                                <span>Editar nome do contato</span>
                              </button>
                            </>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {/* Switch Automático vs Manual (sempre visível em destaque) */}
                <button
                  type="button"
                  onClick={handleToggleMode}
                  title={
                    selectedConv.mode === 'AUTO'
                      ? 'IA respondendo automaticamente — clique para assumir no Manual'
                      : 'Atendimento Manual — clique para reativar a IA nesta conversa'
                  }
                  className={`inline-flex shrink-0 items-center gap-1.5 rounded-xl px-2.5 py-1.5 text-[11px] font-semibold transition sm:px-3 sm:text-xs ${
                    selectedConv.mode === 'AUTO'
                      ? 'bg-emerald-500 text-slate-950 hover:bg-emerald-400'
                      : 'bg-sky-500 text-slate-950 hover:bg-sky-400'
                  }`}
                >
                  {selectedConv.mode === 'AUTO' ? (
                    <>
                      <Bot className="h-3.5 w-3.5" />
                      <span className="sm:hidden">IA Auto</span>
                      <span className="hidden sm:inline">IA Auto • Assumir</span>
                    </>
                  ) : (
                    <>
                      <User className="h-3.5 w-3.5" />
                      <span className="sm:hidden">Manual</span>
                      <span className="hidden sm:inline">Manual • Ativar IA</span>
                    </>
                  )}
                </button>
              </div>
            </div>

            {/* Alerta Amarelo dentro do Chat quando transferido para Humano */}
            {selectedConv.needsHumanAttention && (
              <div className="flex shrink-0 flex-col gap-2 border-b border-amber-400/40 bg-amber-500/15 px-3.5 py-2 text-xs sm:flex-row sm:items-center sm:justify-between sm:px-5 sm:py-2.5">
                <div className="flex min-w-0 flex-1 items-start gap-2 text-amber-200 sm:items-center">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400 sm:mt-0" />
                  <span className="min-w-0 break-words leading-snug">
                    <strong>Atenção Humana:</strong>{' '}
                    {selectedConv.humanAttentionReason ||
                      'Conversa redirecionada para um atendente humano.'}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => handleResolveAttention(selectedConv.id)}
                  className="inline-flex w-full shrink-0 items-center justify-center gap-1.5 rounded-lg bg-amber-400 px-3 py-1.5 text-[11px] font-bold text-slate-950 transition hover:bg-amber-300 sm:w-auto sm:py-1"
                >
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  Marcar como atendido
                </button>
              </div>
            )}

            {/* Painel retrátil de Tags & Fluxo */}
            {showTagsPanel && (
              <div className="max-h-48 shrink-0 overflow-y-auto border-b border-slate-800 bg-slate-900/60 px-3.5 py-3 text-xs sm:px-5">
                <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between sm:gap-4">
                  <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
                    <span className="font-semibold text-slate-400">Tags do contato:</span>
                    {allTags.map((tag) => {
                      const active = (selectedConv.contact.tags || []).some(
                        (t) => t.tag.id === tag.id
                      );
                      return (
                        <button
                          key={tag.id}
                          onClick={() => handleToggleTag(tag.id)}
                          className={`rounded-lg border px-2.5 py-1 text-xs font-medium transition ${
                            active
                              ? 'border-emerald-500/50 bg-emerald-500/20 text-emerald-200'
                              : 'border-slate-700 bg-slate-800 text-slate-400 hover:text-slate-200'
                          }`}
                        >
                          {active ? '✓ ' : '+ '}
                          {tag.name}
                        </button>
                      );
                    })}
                  </div>
                  <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:gap-2">
                    <span className="shrink-0 font-semibold text-slate-400">Fluxo específico:</span>
                    <select
                      value={selectedConv.activeRuleId || ''}
                      onChange={(e) => handleAssignRule(e.target.value)}
                      className="w-full max-w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-200 sm:w-auto sm:py-1"
                    >
                      <option value="">Usar hierarquia padrão (Individual → Tag → Global)</option>
                      {allRules.map((r) => (
                        <option key={r.id} value={r.id}>
                          [{r.scope}] {r.name}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              </div>
            )}

            {/* Painel de Resumo IA da Conversa */}
            {(showSummary || selectedConv.aiSummary) && showSummary && (
              <div className="max-h-40 shrink-0 overflow-y-auto border-b border-emerald-500/20 bg-emerald-500/5 px-3.5 py-2.5 sm:px-5 sm:py-3">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <p className="flex items-center gap-1.5 text-xs font-semibold text-emerald-300">
                      <Sparkles className="h-3.5 w-3.5 shrink-0" />
                      Resumo Executivo da Conversa
                    </p>
                    <p className="mt-1 whitespace-pre-wrap break-words text-xs leading-relaxed text-slate-200">
                      {summarizing
                        ? 'Gerando resumo com a IA...'
                        : selectedConv.aiSummary || 'Clique em Resumo IA para gerar.'}
                    </p>
                  </div>
                  <button
                    onClick={() => setShowSummary(false)}
                    className="shrink-0 text-slate-400 hover:text-white"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
              </div>
            )}

            {/* Lista de Mensagens */}
            <div
              ref={messagesContainerRef}
              className="min-h-0 flex-1 touch-pan-y space-y-3 overflow-y-auto overscroll-contain p-3 sm:p-5"
            >
              {messages.map((msg) => {
                const isOutbound = msg.direction === 'OUTBOUND';
                return (
                  <div
                    key={msg.id}
                    className={`flex ${isOutbound ? 'justify-end' : 'justify-start'}`}
                  >
                    <div
                      className={`max-w-[88%] rounded-2xl px-3.5 py-2 text-sm shadow-sm sm:max-w-[78%] sm:px-4 sm:py-2.5 ${
                        !isOutbound
                          ? 'rounded-tl-sm border border-slate-800 bg-slate-900 text-slate-100'
                          : msg.senderType === 'AI'
                            ? 'rounded-tr-sm border border-emerald-500/30 bg-emerald-500/15 text-emerald-50'
                            : msg.senderType === 'CAMPAIGN'
                              ? 'rounded-tr-sm border border-violet-500/30 bg-violet-500/15 text-violet-50'
                              : 'rounded-tr-sm border border-sky-500/30 bg-sky-500/15 text-sky-50'
                      }`}
                    >
                      <div className="mb-1 flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wide opacity-75">
                        {msg.senderType === 'AI' && (
                          <>
                            <Bot className="h-3 w-3 text-emerald-400" /> IA Automática
                          </>
                        )}
                        {msg.senderType === 'HUMAN' && (
                          <>
                            <User className="h-3 w-3 text-sky-400" />{' '}
                            {msg.senderName
                              ? `${msg.senderName} (Manual)`
                              : 'Você (Manual)'}
                          </>
                        )}
                        {msg.senderType === 'CAMPAIGN' && (
                          <>
                            <Megaphone className="h-3 w-3 text-violet-400" /> Campanha
                          </>
                        )}
                        {msg.senderType === 'CONTACT' && <span>Cliente</span>}
                      </div>
                      <p className="whitespace-pre-wrap break-words leading-relaxed">
                        {msg.body}
                      </p>
                      {msg.imageAnalysis && (
                        <div className="mt-2 rounded-xl border border-emerald-500/25 bg-slate-950/70 p-2.5 text-xs text-slate-200">
                          <p className="mb-1 flex items-center gap-1 text-[10px] font-bold uppercase tracking-wide text-emerald-300">
                            <Eye className="h-3 w-3" />
                            Leitura da Imagem (IA)
                          </p>
                          <p className="whitespace-pre-wrap break-words leading-relaxed text-slate-300">
                            {msg.imageAnalysis}
                          </p>
                        </div>
                      )}
                      {msg.audioTranscript && (
                        <div className="mt-2 rounded-xl border border-sky-500/25 bg-slate-950/70 p-2.5 text-xs text-slate-200">
                          <p className="mb-1 flex items-center gap-1 text-[10px] font-bold uppercase tracking-wide text-sky-300">
                            <Mic className="h-3 w-3" />
                            Transcrição do Áudio (IA)
                          </p>
                          <p className="whitespace-pre-wrap break-words leading-relaxed text-slate-300">
                            {msg.audioTranscript}
                          </p>
                        </div>
                      )}
                      <p className="mt-1 text-right text-[10px] opacity-60">
                        {new Date(msg.createdAt).toLocaleTimeString('pt-BR', {
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                      </p>
                    </div>
                  </div>
                );
              })}
              <div ref={messagesEndRef} />
            </div>

            {/* Input de Envio Manual */}
            <form
              onSubmit={handleSend}
              className="shrink-0 border-t border-slate-800 bg-slate-900/80 p-2.5 sm:p-3.5"
            >
              {waState.status === 'DISCONNECTED' && (
                <p className="mb-2 text-xs text-amber-300">
                  WhatsApp desconectado — conecte no Painel de Controle para enviar mensagens.
                </p>
              )}
              <div className="flex items-center gap-2 sm:gap-2.5">
                <input
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                  placeholder="Digite uma mensagem manual..."
                  className="min-w-0 flex-1 rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white placeholder-slate-500 focus:border-emerald-500 focus:outline-none sm:px-4 sm:py-2.5"
                />
                <button
                  type="submit"
                  disabled={sending || !draft.trim()}
                  className="inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-emerald-500 px-3 py-2 text-sm font-semibold text-slate-950 transition hover:bg-emerald-400 disabled:opacity-50 sm:gap-2 sm:px-4 sm:py-2.5"
                >
                  <Send className="h-4 w-4" />
                  <span className="hidden sm:inline">Enviar</span>
                </button>
              </div>
            </form>
          </>
        )}
      </div>

      {/* Modal Importar (Números ou Conversa Antiga) */}
      {showImportModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-3 sm:p-4">
          <div className="max-h-[92dvh] w-full max-w-2xl space-y-4 overflow-y-auto rounded-2xl border border-slate-800 bg-slate-900 p-4 sm:p-6">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="flex items-center gap-2 text-base font-bold text-white">
                  <Upload className="h-5 w-5 text-emerald-400" />
                  Importar Números ou Conversas
                </h3>
                <p className="mt-0.5 text-xs text-slate-400">
                  Cadastre vários números de uma vez ou importe o histórico de uma conversa antiga, já escolhendo Manual ou IA.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowImportModal(false)}
                className="text-slate-400 hover:text-white"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {/* Abas do Modal de Importação */}
            <div className="grid grid-cols-2 gap-1.5 rounded-xl border border-slate-800 bg-slate-950 p-1">
              <button
                type="button"
                onClick={() => setImportTab('numbers')}
                className={`inline-flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-semibold transition ${
                  importTab === 'numbers'
                    ? 'bg-emerald-500 text-slate-950'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                <Users className="h-3.5 w-3.5" />
                Importar Números
              </button>
              <button
                type="button"
                onClick={() => setImportTab('chat')}
                className={`inline-flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-semibold transition ${
                  importTab === 'chat'
                    ? 'bg-emerald-500 text-slate-950'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                <FileText className="h-3.5 w-3.5" />
                Importar Conversa (.txt)
              </button>
            </div>

            {importTab === 'numbers' ? (
              <form onSubmit={handleConfirmImportNumbers} className="space-y-4">
                <div className="space-y-2.5 rounded-xl border border-slate-800 bg-slate-950/60 p-3.5 sm:p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-slate-200">
                      1. Cole os números (um por linha) ou envie um arquivo .csv / .txt
                    </span>
                    <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-emerald-500/15 px-3 py-1.5 text-xs font-semibold text-emerald-300 ring-1 ring-emerald-500/30 hover:bg-emerald-500/25">
                      <Upload className="h-3.5 w-3.5" />
                      Carregar .csv / .txt
                      <input
                        type="file"
                        accept=".csv,.txt,text/csv,text/plain"
                        onChange={handleNumbersFileChange}
                        className="hidden"
                      />
                    </label>
                  </div>
                  <p className="text-[11px] text-slate-400">
                    Pode colar só o número ou número + nome (ex.: <code>11999998888</code>, <code>João Silva; 11988887777</code> ou <code>5551999990000, Maria</code>).
                  </p>
                  <textarea
                    rows={5}
                    value={numbersRawText}
                    onChange={(e) => setNumbersRawText(e.target.value)}
                    placeholder={`11999998888\nJoão Silva; 11988887777\n5551999990000, Maria`}
                    className="w-full rounded-xl border border-slate-700 bg-slate-900 p-3 font-mono text-xs text-white placeholder-slate-500 focus:border-emerald-500 focus:outline-none"
                  />

                  {previewParsedNumbers.length > 0 && (
                    <div className="space-y-1.5 rounded-lg border border-emerald-500/25 bg-emerald-500/5 p-2.5">
                      <p className="text-xs font-bold text-emerald-300">
                        ✓ {previewParsedNumbers.length} número(s) válido(s) detectado(s)
                      </p>
                      <div className="max-h-28 space-y-1 overflow-y-auto text-[11px]">
                        {previewParsedNumbers.slice(0, 6).map((item) => (
                          <div
                            key={item.phone}
                            className="flex items-center justify-between gap-2 text-slate-300"
                          >
                            <span className="truncate font-medium text-white">
                              {numbersUseNumberAsName || !item.name
                                ? `+${item.phone}`
                                : item.name}
                            </span>
                            <span className="shrink-0 text-[10px] text-slate-400">
                              {numbersUseNumberAsName || !item.name
                                ? 'usará o número (editável depois)'
                                : `+${item.phone}`}
                            </span>
                          </div>
                        ))}
                        {previewParsedNumbers.length > 6 && (
                          <p className="text-slate-500">
                            ... e mais {previewParsedNumbers.length - 6} contato(s)
                          </p>
                        )}
                      </div>
                    </div>
                  )}
                </div>

                {/* Escolha de Modo Inicial: Manual vs IA */}
                <div>
                  <label className="mb-1.5 block text-xs font-semibold text-slate-300">
                    2. Como deseja adicionar estes contatos?
                  </label>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => setNumbersMode('MANUAL')}
                      className={`flex items-center gap-2.5 rounded-xl border p-3 text-left transition ${
                        numbersMode === 'MANUAL'
                          ? 'border-sky-400 bg-sky-500/15 text-white'
                          : 'border-slate-800 bg-slate-950/60 text-slate-400 hover:border-slate-700'
                      }`}
                    >
                      <User className="h-4 w-4 shrink-0 text-sky-400" />
                      <div>
                        <p className="text-xs font-bold">Modo Manual</p>
                        <p className="text-[10px] opacity-80">
                          IA pausada até você ativar
                        </p>
                      </div>
                    </button>
                    <button
                      type="button"
                      onClick={() => setNumbersMode('AUTO')}
                      className={`flex items-center gap-2.5 rounded-xl border p-3 text-left transition ${
                        numbersMode === 'AUTO'
                          ? 'border-emerald-400 bg-emerald-500/15 text-white'
                          : 'border-slate-800 bg-slate-950/60 text-slate-400 hover:border-slate-700'
                      }`}
                    >
                      <Bot className="h-4 w-4 shrink-0 text-emerald-400" />
                      <div>
                        <p className="text-xs font-bold">IA Automática</p>
                        <p className="text-[10px] opacity-80">
                          IA já ativa para responder
                        </p>
                      </div>
                    </button>
                  </div>
                </div>

                <div className="space-y-2 rounded-xl border border-slate-800 bg-slate-950/50 p-3 text-xs text-slate-300">
                  <label className="flex cursor-pointer items-center gap-2">
                    <input
                      type="checkbox"
                      checked={numbersUseNumberAsName}
                      onChange={(e) =>
                        setNumbersUseNumberAsName(e.target.checked)
                      }
                      className="accent-emerald-500"
                    />
                    <span>
                      Deixar o <strong>número como nome</strong> por enquanto (você pode editar o nome na conversa depois)
                    </span>
                  </label>
                  <label className="flex cursor-pointer items-center gap-2">
                    <input
                      type="checkbox"
                      checked={numbersUpdateExistingMode}
                      onChange={(e) =>
                        setNumbersUpdateExistingMode(e.target.checked)
                      }
                      className="accent-emerald-500"
                    />
                    <span>
                      Se o número já existir nas conversas, atualizar também o modo (Manual / IA)
                    </span>
                  </label>
                </div>

                <div className="flex justify-end gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => setShowImportModal(false)}
                    className="rounded-xl border border-slate-700 px-4 py-2 text-xs font-medium text-slate-300"
                  >
                    Cancelar
                  </button>
                  <button
                    type="submit"
                    disabled={
                      importingNumbers || previewParsedNumbers.length === 0
                    }
                    className="rounded-xl bg-emerald-500 px-5 py-2 text-xs font-semibold text-slate-950 hover:bg-emerald-400 disabled:opacity-50"
                  >
                    {importingNumbers
                      ? 'Importando...'
                      : `Importar ${previewParsedNumbers.length || ''} Número(s)`}
                  </button>
                </div>
              </form>
            ) : (
              <form onSubmit={handleConfirmImport} className="space-y-4">
                <div className="grid gap-3 sm:grid-cols-2">
                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-400">
                      WhatsApp do Contato (com DDD) *
                    </label>
                    <input
                      required
                      value={importPhone}
                      onChange={(e) => setImportPhone(e.target.value)}
                      placeholder="Ex: 5511999998888 ou 11999998888"
                      className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3.5 py-2 text-sm text-white"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-400">
                      Nome do Contato (opcional)
                    </label>
                    <input
                      disabled={importUseNumberAsName}
                      value={importUseNumberAsName ? '' : importContactName}
                      onChange={(e) => setImportContactName(e.target.value)}
                      placeholder={
                        importUseNumberAsName
                          ? 'Usará o número (editável depois)'
                          : 'Detectado automaticamente se vazio'
                      }
                      className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3.5 py-2 text-sm text-white disabled:opacity-50"
                    />
                    <label className="mt-1.5 flex cursor-pointer items-center gap-1.5 text-[11px] text-slate-400">
                      <input
                        type="checkbox"
                        checked={importUseNumberAsName}
                        onChange={(e) =>
                          setImportUseNumberAsName(e.target.checked)
                        }
                        className="accent-emerald-500"
                      />
                      Deixar o número como nome por enquanto
                    </label>
                  </div>
                </div>

                {/* Upload .txt ou Colar Texto */}
                <div className="space-y-3 rounded-xl border border-slate-800 bg-slate-950/60 p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="flex items-center gap-1.5 text-xs font-semibold text-slate-200">
                      <FileText className="h-4 w-4 text-emerald-400" />
                      1. Envie o arquivo .txt do WhatsApp ou cole o texto
                    </span>
                    <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-emerald-500/15 px-3 py-1.5 text-xs font-semibold text-emerald-300 ring-1 ring-emerald-500/30 hover:bg-emerald-500/25">
                      <Upload className="h-3.5 w-3.5" />
                      {parsingImport ? 'Lendo...' : 'Selecionar arquivo .txt'}
                      <input
                        type="file"
                        accept=".txt,text/plain"
                        onChange={handleImportFileChange}
                        className="hidden"
                      />
                    </label>
                  </div>
                  <p className="text-[11px] text-slate-500">
                    No WhatsApp: abra a conversa → menu (⋮) → Mais → Exportar conversa → <strong>Sem mídia</strong>.
                  </p>

                  <textarea
                    rows={4}
                    value={importRawText}
                    onChange={(e) => setImportRawText(e.target.value)}
                    placeholder={`Ou cole aqui no formato exportado pelo WhatsApp ou "Nome: mensagem":\n25/11/2026 14:30 - João: Olá, qual o valor?\n25/11/2026 14:31 - André: Olá João! Custa R$ 97.`}
                    className="w-full rounded-xl border border-slate-700 bg-slate-900 p-3 font-mono text-xs text-white"
                  />
                  {importRawText.trim() && (
                    <button
                      type="button"
                      onClick={handleParseImportText}
                      disabled={parsingImport}
                      className="rounded-lg bg-slate-800 px-3 py-1.5 text-xs font-semibold text-slate-200 hover:bg-slate-700"
                    >
                      {parsingImport ? 'Interpretando...' : 'Analisar Texto Colado'}
                    </button>
                  )}
                </div>

                {/* Seleção de quem é você + Preview */}
                {importParsedMessages.length > 0 && (
                  <div className="space-y-3 rounded-xl border border-emerald-500/30 bg-emerald-500/5 p-4">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-bold text-emerald-300">
                        ✓ {importParsedMessages.length} mensagem(ns) reconhecida(s)
                      </span>
                      <span className="text-slate-400">
                        {importSpeakers.length} participante(s)
                      </span>
                    </div>

                    {importSpeakers.length > 0 && (
                      <div>
                        <p className="mb-1.5 text-xs font-semibold text-white">
                          2. Qual destes nomes representa VOCÊ (suas mensagens enviadas)?
                        </p>
                        <div className="flex flex-wrap gap-2">
                          {importSpeakers.map((sp) => (
                            <button
                              key={sp}
                              type="button"
                              onClick={() => {
                                setImportMySender(sp);
                                const other = importSpeakers.find((s) => s !== sp);
                                if (other && !importUseNumberAsName) {
                                  setImportContactName(other);
                                }
                              }}
                              className={`rounded-lg border px-3 py-1.5 text-xs font-semibold transition ${
                                importMySender === sp
                                  ? 'border-emerald-400 bg-emerald-500 text-slate-950'
                                  : 'border-slate-700 bg-slate-900 text-slate-300 hover:text-white'
                              }`}
                            >
                              {importMySender === sp ? '✓ Sou eu: ' : ''}
                              {sp}
                            </button>
                          ))}
                        </div>
                      </div>
                    )}

                    <div className="max-h-32 space-y-1 overflow-y-auto rounded-lg bg-slate-950/70 p-2.5 text-[11px]">
                      {importParsedMessages.slice(0, 5).map((m, i) => (
                        <p key={i} className="truncate text-slate-300">
                          <span
                            className={
                              m.sender === importMySender
                                ? 'font-semibold text-sky-300'
                                : 'font-semibold text-emerald-300'
                            }
                          >
                            [{m.sender === importMySender ? 'Você' : m.sender}]:
                          </span>{' '}
                          {m.body}
                        </p>
                      ))}
                      {importParsedMessages.length > 5 && (
                        <p className="text-slate-500">
                          ... e mais {importParsedMessages.length - 5} mensagem(ns)
                        </p>
                      )}
                    </div>
                  </div>
                )}

                <div>
                  <label className="mb-1.5 block text-xs font-semibold text-slate-300">
                    Modo Inicial Após Importar
                  </label>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => setImportMode('MANUAL')}
                      className={`flex items-center gap-2 rounded-xl border p-2.5 text-left transition ${
                        importMode === 'MANUAL'
                          ? 'border-sky-400 bg-sky-500/15 text-white'
                          : 'border-slate-800 bg-slate-950/60 text-slate-400 hover:border-slate-700'
                      }`}
                    >
                      <User className="h-4 w-4 shrink-0 text-sky-400" />
                      <div>
                        <p className="text-xs font-bold">Modo Manual</p>
                        <p className="text-[10px] opacity-80">
                          Você revisa antes da IA
                        </p>
                      </div>
                    </button>
                    <button
                      type="button"
                      onClick={() => setImportMode('AUTO')}
                      className={`flex items-center gap-2 rounded-xl border p-2.5 text-left transition ${
                        importMode === 'AUTO'
                          ? 'border-emerald-400 bg-emerald-500/15 text-white'
                          : 'border-slate-800 bg-slate-950/60 text-slate-400 hover:border-slate-700'
                      }`}
                    >
                      <Bot className="h-4 w-4 shrink-0 text-emerald-400" />
                      <div>
                        <p className="text-xs font-bold">IA Automática</p>
                        <p className="text-[10px] opacity-80">
                          IA já responde próximas msgs
                        </p>
                      </div>
                    </button>
                  </div>
                </div>

                <label className="flex cursor-pointer items-center gap-2 text-xs text-slate-300">
                  <input
                    type="checkbox"
                    checked={importAutoSummarize}
                    onChange={(e) => setImportAutoSummarize(e.target.checked)}
                    className="accent-emerald-500"
                  />
                  Gerar resumo executivo com IA ao importar
                </label>

                <div className="flex justify-end gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => setShowImportModal(false)}
                    className="rounded-xl border border-slate-700 px-4 py-2 text-xs font-medium text-slate-300"
                  >
                    Cancelar
                  </button>
                  <button
                    type="submit"
                    disabled={importing}
                    className="rounded-xl bg-emerald-500 px-5 py-2 text-xs font-semibold text-slate-950 hover:bg-emerald-400 disabled:opacity-50"
                  >
                    {importing ? 'Importando...' : 'Importar Conversa'}
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}

      {/* Modal Iniciar Nova Conversa */}
      {showNewModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-3 sm:p-4">
          <form
            onSubmit={handleStartConversation}
            className="max-h-[92dvh] w-full max-w-md space-y-4 overflow-y-auto rounded-2xl border border-slate-800 bg-slate-900 p-5 sm:p-6"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-white">
                Iniciar Nova Conversa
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
                WhatsApp (com DDD) *
              </label>
              <input
                required
                value={newPhone}
                onChange={(e) => setNewPhone(e.target.value)}
                placeholder="Ex: 5511999998888 ou 11999998888"
                className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3.5 py-2 text-sm text-white"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-400">
                Nome do Contato (opcional — se vazio, fica o número)
              </label>
              <input
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="Ex: João Silva (pode editar depois)"
                className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3.5 py-2 text-sm text-white"
              />
            </div>
            <div>
              <label className="mb-1.5 block text-xs font-medium text-slate-400">
                Modo Inicial da Conversa
              </label>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setNewMode('MANUAL')}
                  className={`flex items-center gap-2 rounded-xl border p-2.5 text-left transition ${
                    newMode === 'MANUAL'
                      ? 'border-sky-400 bg-sky-500/15 text-white'
                      : 'border-slate-800 bg-slate-950/60 text-slate-400 hover:border-slate-700'
                  }`}
                >
                  <User className="h-4 w-4 shrink-0 text-sky-400" />
                  <div>
                    <p className="text-xs font-bold">Manual</p>
                    <p className="text-[10px] opacity-80">IA pausada</p>
                  </div>
                </button>
                <button
                  type="button"
                  onClick={() => setNewMode('AUTO')}
                  className={`flex items-center gap-2 rounded-xl border p-2.5 text-left transition ${
                    newMode === 'AUTO'
                      ? 'border-emerald-400 bg-emerald-500/15 text-white'
                      : 'border-slate-800 bg-slate-950/60 text-slate-400 hover:border-slate-700'
                  }`}
                >
                  <Bot className="h-4 w-4 shrink-0 text-emerald-400" />
                  <div>
                    <p className="text-xs font-bold">IA Automática</p>
                    <p className="text-[10px] opacity-80">IA já ativa</p>
                  </div>
                </button>
              </div>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-400">
                Primeira Mensagem (opcional)
              </label>
              <textarea
                rows={3}
                value={newFirstMsg}
                onChange={(e) => setNewFirstMsg(e.target.value)}
                placeholder="Olá João, tudo bem?"
                className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3.5 py-2 text-sm text-white"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowNewModal(false)}
                className="rounded-xl border border-slate-700 px-4 py-2 text-xs font-medium text-slate-300"
              >
                Cancelar
              </button>
              <button
                type="submit"
                className="rounded-xl bg-emerald-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-emerald-400"
              >
                Criar / Enviar
              </button>
            </div>
          </form>
        </div>
      )}
      </div>
    </div>
  );
}
