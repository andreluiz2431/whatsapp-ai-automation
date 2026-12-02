import {
  AlertTriangle,
  BookCheck,
  Bot,
  Check,
  Download,
  Edit3,
  FileJson,
  FileSpreadsheet,
  GraduationCap,
  History,
  Lightbulb,
  Loader2,
  MessageSquare,
  Plus,
  RotateCcw,
  Search,
  Send,
  Sparkles,
  Tag as TagIcon,
  ThumbsUp,
  Trash2,
  Upload,
  User,
  Wand2,
  X,
} from 'lucide-react';
import { ChangeEvent, FormEvent, useEffect, useRef, useState } from 'react';
import { api } from '../lib/api';
import {
  AiTrainingExample,
  SuggestedTrainingExampleItem,
  TrainingExtractionResult,
  TrainingSuggestionsResult,
} from '../types';

interface RuleSummary {
  id: string;
  name: string;
  scope: string;
  isActive: boolean;
  objective: string;
  knowledgeBase: string;
}

interface ConvSummary {
  id: string;
  lastMessageAt: string;
  lastMessagePreview: string | null;
  contact: { id: string; name: string | null; phone: string };
  _count: { messages: number };
}

interface SimMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  savedAsExample?: boolean;
}

type TrainingTab = 'simulator' | 'history' | 'examples' | 'suggestions';

interface EditableSuggestionCard extends SuggestedTrainingExampleItem {
  localId: string;
  ruleId: string;
  inserted: boolean;
  editing: boolean;
}

export function TrainingPage() {
  const [tab, setTab] = useState<TrainingTab>('simulator');
  const [examples, setExamples] = useState<AiTrainingExample[]>([]);
  const [rules, setRules] = useState<RuleSummary[]>([]);
  const [conversations, setConversations] = useState<ConvSummary[]>([]);
  const [selectedRuleId, setSelectedRuleId] = useState<string>('');

  // Simulador ao vivo
  const [simMessages, setSimMessages] = useState<SimMessage[]>([]);
  const [simInput, setSimInput] = useState('');
  const [simLoading, setSimLoading] = useState(false);
  const [simFeedback, setSimFeedback] = useState('');
  const [analyzingSim, setAnalyzingSim] = useState(false);
  const [simExtraction, setSimExtraction] =
    useState<TrainingExtractionResult | null>(null);
  const [correctingIndex, setCorrectingIndex] = useState<number | null>(null);
  const [correctionIdeal, setCorrectionIdeal] = useState('');
  const [correctionNote, setCorrectionNote] = useState('');
  const simEndRef = useRef<HTMLDivElement>(null);

  // Análise de conversa real ou importada (.txt / texto)
  const [historySource, setHistorySource] = useState<'existing' | 'import'>(
    'existing'
  );
  const [selectedConvId, setSelectedConvId] = useState('');
  const [rawImportText, setRawImportText] = useState('');
  const [rawImportFile, setRawImportFile] = useState<File | null>(null);
  const [historyFeedback, setHistoryFeedback] = useState('');
  const [analyzingConv, setAnalyzingConv] = useState(false);
  const [convExtraction, setConvExtraction] =
    useState<TrainingExtractionResult | null>(null);
  const [savedSuggestionKeys, setSavedSuggestionKeys] = useState<string[]>([]);
  const [appliedKnowledgeMsg, setAppliedKnowledgeMsg] = useState<string | null>(
    null
  );

  // Form exemplo manual + Importação/Exportação em lote
  const [showAddForm, setShowAddForm] = useState(false);
  const [manualPanelMode, setManualPanelMode] = useState<'single' | 'batch'>(
    'single'
  );
  const [newCustomerMsg, setNewCustomerMsg] = useState('');
  const [newIdealResp, setNewIdealResp] = useState('');
  const [newNote, setNewNote] = useState('');
  const [newCategory, setNewCategory] = useState('');
  const [newRuleId, setNewRuleId] = useState('');

  // Caracterizador / Categorizador com IA + Filtros por assunto
  const [categorizing, setCategorizing] = useState(false);
  const [categorizeBanner, setCategorizeBanner] = useState<{
    ok: boolean;
    message: string;
  } | null>(null);
  const [exampleSearch, setExampleSearch] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<string>('ALL');
  const [filterRuleId, setFilterRuleId] = useState<string>('ALL');
  const [editingCatId, setEditingCatId] = useState<string | null>(null);
  const [editingCatValue, setEditingCatValue] = useState('');

  // Edição completa de exemplo + troca rápida de Regra / Persona
  const [editingExampleId, setEditingExampleId] = useState<string | null>(null);
  const [editCustomerMsg, setEditCustomerMsg] = useState('');
  const [editIdealResp, setEditIdealResp] = useState('');
  const [editNote, setEditNote] = useState('');
  const [editCategory, setEditCategory] = useState('');
  const [editKeywords, setEditKeywords] = useState('');
  const [editRuleId, setEditRuleId] = useState('');
  const [savingEdit, setSavingEdit] = useState(false);
  const [updatingRuleForId, setUpdatingRuleForId] = useState<string | null>(null);

  const [batchFile, setBatchFile] = useState<File | null>(null);
  const [batchText, setBatchText] = useState('');
  const [batchImportMode, setBatchImportMode] = useState<'KEEP' | 'OVERWRITE'>(
    'KEEP'
  );
  const [batchDefaultRuleId, setBatchDefaultRuleId] = useState('');
  const [importingBatch, setImportingBatch] = useState(false);
  const [batchResult, setBatchResult] = useState<{
    ok: boolean;
    message: string;
  } | null>(null);

  // Aba: Sugestão de Exemplos baseada nos exemplos já criados
  const [aiSuggestions, setAiSuggestions] = useState<EditableSuggestionCard[]>(
    []
  );
  const [coverageSummary, setCoverageSummary] = useState<string>('');
  const [suggestionsBasedOnCount, setSuggestionsBasedOnCount] =
    useState<number>(0);
  const [suggestionFocus, setSuggestionFocus] = useState<string>('');
  const [suggestionCount, setSuggestionCount] = useState<number>(6);
  const [generatingSuggestions, setGeneratingSuggestions] = useState(false);
  const [suggestionsError, setSuggestionsError] = useState<string | null>(null);
  const [insertingSuggestionId, setInsertingSuggestionId] = useState<
    string | null
  >(null);
  const [insertingAllSuggestions, setInsertingAllSuggestions] = useState(false);

  const loadOverview = async () => {
    try {
      const data = await api.get<{
        examples: AiTrainingExample[];
        rules: RuleSummary[];
        conversations: ConvSummary[];
      }>('/training/overview');
      setExamples(data.examples);
      setRules(data.rules);
      setConversations(data.conversations);
      if (!selectedRuleId && data.rules.length > 0) {
        const globalRule =
          data.rules.find((r) => r.scope === 'GLOBAL') || data.rules[0];
        setSelectedRuleId(globalRule.id);
      }
      if (!selectedConvId && data.conversations.length > 0) {
        setSelectedConvId(data.conversations[0].id);
      }
    } catch {
      // ignora erro temporário
    }
  };

  useEffect(() => {
    void loadOverview();
  }, []);

  useEffect(() => {
    simEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [simMessages]);

  const handleSimSend = async (e: FormEvent) => {
    e.preventDefault();
    if (!simInput.trim() || simLoading) return;

    const userMsg: SimMessage = {
      id: `u-${Date.now()}`,
      role: 'user',
      content: simInput.trim(),
    };
    const nextHistory = [...simMessages, userMsg];
    setSimMessages(nextHistory);
    setSimInput('');
    setSimLoading(true);

    try {
      const res = await api.post<{
        reply: string;
        ruleName: string;
        shouldTransferToHuman: boolean;
      }>('/training/simulate', {
        ruleId: selectedRuleId || null,
        messages: nextHistory.map((m) => ({
          role: m.role,
          content: m.content,
        })),
      });
      setSimMessages((prev) => [
        ...prev,
        {
          id: `a-${Date.now()}`,
          role: 'assistant',
          content: res.shouldTransferToHuman
            ? `${res.reply}\n\n[Transferência automática para humano acionada]`
            : res.reply,
        },
      ]);
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Erro ao simular IA.');
    } finally {
      setSimLoading(false);
    }
  };

  const getPreviousCustomerMessage = (assistantIdx: number): string => {
    for (let i = assistantIdx - 1; i >= 0; i--) {
      if (simMessages[i].role === 'user') return simMessages[i].content;
    }
    return '';
  };

  const handleApproveSimReply = async (assistantIdx: number) => {
    const customerMessage = getPreviousCustomerMessage(assistantIdx);
    const idealResponse = simMessages[assistantIdx].content;
    if (!customerMessage) return;

    try {
      await api.post('/training/examples', {
        ruleId: selectedRuleId || null,
        customerMessage,
        idealResponse,
        feedbackNote: 'Resposta aprovada no simulador de treinamento.',
        source: 'SIMULATOR',
      });
      setSimMessages((prev) =>
        prev.map((m, i) =>
          i === assistantIdx ? { ...m, savedAsExample: true } : m
        )
      );
      await loadOverview();
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Erro ao aprovar exemplo.');
    }
  };

  const handleSaveCorrection = async (e: FormEvent, assistantIdx: number) => {
    e.preventDefault();
    const customerMessage = getPreviousCustomerMessage(assistantIdx);
    if (!customerMessage || !correctionIdeal.trim()) return;

    try {
      await api.post('/training/examples', {
        ruleId: selectedRuleId || null,
        customerMessage,
        idealResponse: correctionIdeal.trim(),
        feedbackNote:
          correctionNote.trim() || 'Correção manual feita no simulador.',
        source: 'SIMULATOR',
      });
      setSimMessages((prev) =>
        prev.map((m, i) =>
          i === assistantIdx
            ? {
                ...m,
                content: correctionIdeal.trim(),
                savedAsExample: true,
              }
            : m
        )
      );
      setCorrectingIndex(null);
      setCorrectionIdeal('');
      setCorrectionNote('');
      await loadOverview();
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Erro ao salvar correção.');
    }
  };

  const handleAnalyzeSimulator = async () => {
    if (simMessages.length === 0) return;
    setAnalyzingSim(true);
    setSimExtraction(null);
    setSavedSuggestionKeys([]);
    setAppliedKnowledgeMsg(null);
    try {
      const res = await api.post<TrainingExtractionResult>(
        '/training/analyze-simulator',
        {
          ruleId: selectedRuleId || null,
          feedback: simFeedback,
          messages: simMessages.map((m) => ({
            role: m.role,
            content: m.content,
          })),
        }
      );
      setSimExtraction(res);
    } catch (err) {
      alert(
        err instanceof Error ? err.message : 'Erro ao analisar sessão de treino.'
      );
    } finally {
      setAnalyzingSim(false);
    }
  };

  const handleAnalyzeConversation = async () => {
    setAnalyzingConv(true);
    setConvExtraction(null);
    setSavedSuggestionKeys([]);
    setAppliedKnowledgeMsg(null);
    try {
      if (historySource === 'import') {
        if (!rawImportFile && !rawImportText.trim()) {
          alert('Envie um arquivo .txt ou cole o histórico da conversa.');
          return;
        }
        const formData = new FormData();
        if (rawImportFile) {
          formData.append('file', rawImportFile);
        } else {
          formData.append('text', rawImportText);
        }
        formData.append('feedback', historyFeedback);
        if (selectedRuleId) formData.append('ruleId', selectedRuleId);

        const res = await api.post<TrainingExtractionResult>(
          '/training/analyze-raw',
          formData
        );
        setConvExtraction(res);
      } else {
        if (!selectedConvId) return;
        const res = await api.post<TrainingExtractionResult>(
          '/training/analyze-conversation',
          {
            conversationId: selectedConvId,
            ruleId: selectedRuleId || null,
            feedback: historyFeedback,
          }
        );
        setConvExtraction(res);
      }
    } catch (err) {
      alert(
        err instanceof Error
          ? err.message
          : 'Erro ao analisar conversa do WhatsApp.'
      );
    } finally {
      setAnalyzingConv(false);
    }
  };

  const handleRawFileSelect = (e: ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0] || null;
    setRawImportFile(f);
  };

  const handleSaveSuggestedExample = async (
    key: string,
    ex: { customerMessage: string; idealResponse: string; feedbackNote: string },
    source: 'SIMULATOR' | 'CONVERSATION'
  ) => {
    try {
      await api.post('/training/examples', {
        ruleId: selectedRuleId || null,
        customerMessage: ex.customerMessage,
        idealResponse: ex.idealResponse,
        feedbackNote: ex.feedbackNote,
        source,
      });
      setSavedSuggestionKeys((prev) => [...prev, key]);
      await loadOverview();
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Erro ao salvar sugestão.');
    }
  };

  const handleApplyKnowledge = async (knowledgeAddition: string) => {
    if (!selectedRuleId) {
      alert('Selecione uma regra de destino no topo da tela.');
      return;
    }
    try {
      await api.post('/training/apply-knowledge', {
        ruleId: selectedRuleId,
        knowledgeAddition,
      });
      setAppliedKnowledgeMsg(
        'Conhecimento incorporado automaticamente na Base de Conhecimento da regra selecionada!'
      );
      await loadOverview();
    } catch (err) {
      alert(
        err instanceof Error ? err.message : 'Erro ao aplicar conhecimento.'
      );
    }
  };

  const handleAddManualExample = async (e: FormEvent) => {
    e.preventDefault();
    try {
      await api.post('/training/examples', {
        ruleId: newRuleId || null,
        customerMessage: newCustomerMsg,
        idealResponse: newIdealResp,
        feedbackNote: newNote,
        category: newCategory.trim() || null,
        source: 'MANUAL',
      });
      setNewCustomerMsg('');
      setNewIdealResp('');
      setNewNote('');
      setNewCategory('');
      setShowAddForm(false);
      await loadOverview();
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Erro ao salvar exemplo.');
    }
  };

  const handleCategorizeWithAi = async (onlyUncategorized: boolean) => {
    if (categorizing || examples.length === 0) return;
    setCategorizing(true);
    setCategorizeBanner(null);
    try {
      const res = await api.post<{
        ok: boolean;
        categorizedCount: number;
        categories: string[];
      }>('/training/examples/categorize', { onlyUncategorized });
      await loadOverview();
      setCategorizeBanner({
        ok: true,
        message:
          res.categorizedCount > 0
            ? `${res.categorizedCount} exemplo(s) caracterizado(s) com IA em ${res.categories.length} assunto(s): ${res.categories.join(', ')}.`
            : 'Todos os exemplos já estão categorizados! Clique em "Re-categorizar todos" se quiser reclassificar tudo.',
      });
    } catch (err) {
      setCategorizeBanner({
        ok: false,
        message:
          err instanceof Error
            ? err.message
            : 'Erro ao categorizar exemplos com IA.',
      });
    } finally {
      setCategorizing(false);
    }
  };

  const handleSaveManualCategory = async (exampleId: string) => {
    try {
      await api.put(`/training/examples/${exampleId}`, {
        category: editingCatValue.trim() || null,
      });
      setEditingCatId(null);
      setEditingCatValue('');
      await loadOverview();
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Erro ao atualizar assunto.');
    }
  };

  const startEditExample = (ex: AiTrainingExample) => {
    setEditingCatId(null);
    setEditingExampleId(ex.id);
    setEditCustomerMsg(ex.customerMessage);
    setEditIdealResp(ex.idealResponse);
    setEditNote(ex.feedbackNote || '');
    setEditCategory(ex.category || '');
    setEditKeywords(ex.keywords || '');
    setEditRuleId(ex.ruleId || '');
  };

  const cancelEditExample = () => {
    setEditingExampleId(null);
    setEditCustomerMsg('');
    setEditIdealResp('');
    setEditNote('');
    setEditCategory('');
    setEditKeywords('');
    setEditRuleId('');
  };

  const handleSaveExampleEdit = async (e: FormEvent) => {
    e.preventDefault();
    if (!editingExampleId) return;
    if (!editCustomerMsg.trim() || !editIdealResp.trim()) {
      alert('Preencha a mensagem do cliente e a resposta ideal da IA.');
      return;
    }
    setSavingEdit(true);
    try {
      await api.put(`/training/examples/${editingExampleId}`, {
        ruleId: editRuleId || null,
        customerMessage: editCustomerMsg.trim(),
        idealResponse: editIdealResp.trim(),
        feedbackNote: editNote.trim() || null,
        category: editCategory.trim() || null,
        keywords: editKeywords.trim() || null,
      });
      cancelEditExample();
      await loadOverview();
    } catch (err) {
      alert(
        err instanceof Error ? err.message : 'Erro ao salvar alterações do exemplo.'
      );
    } finally {
      setSavingEdit(false);
    }
  };

  const handleQuickChangeRule = async (exampleId: string, nextRuleId: string) => {
    setUpdatingRuleForId(exampleId);
    try {
      await api.put(`/training/examples/${exampleId}`, {
        ruleId: nextRuleId || null,
      });
      await loadOverview();
    } catch (err) {
      alert(
        err instanceof Error
          ? err.message
          : 'Erro ao alterar Regra / Persona do exemplo.'
      );
    } finally {
      setUpdatingRuleForId(null);
    }
  };

  const handleToggleExample = async (ex: AiTrainingExample) => {
    await api.put(`/training/examples/${ex.id}`, { isActive: !ex.isActive });
    await loadOverview();
  };

  const handleDeleteExample = async (id: string) => {
    if (!confirm('Excluir este exemplo de treinamento?')) return;
    await api.del(`/training/examples/${id}`);
    await loadOverview();
  };

  const downloadFromApi = async (endpoint: string, fallbackName: string) => {
    try {
      const res = await fetch(`/api${endpoint}`, { credentials: 'include' });
      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        throw new Error(errData.error || 'Erro ao baixar arquivo.');
      }
      const blob = await res.blob();
      const cd = res.headers.get('Content-Disposition') || '';
      const match = cd.match(/filename="?([^"]+)"?/i);
      const filename = match?.[1] || fallbackName;
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Erro ao baixar arquivo.');
    }
  };

  const handleBatchImport = async (e: FormEvent) => {
    e.preventDefault();
    if (!batchFile && !batchText.trim()) {
      setBatchResult({
        ok: false,
        message: 'Selecione um arquivo (.csv ou .json) ou cole os roteiros abaixo.',
      });
      return;
    }

    if (
      batchImportMode === 'OVERWRITE' &&
      examples.length > 0 &&
      !confirm(
        `Atenção: o modo "Sobrescrever todos" apagará os ${examples.length} exemplo(s) existentes antes de importar os novos roteiros. Deseja continuar?`
      )
    ) {
      return;
    }

    setImportingBatch(true);
    setBatchResult(null);
    try {
      const formData = new FormData();
      if (batchFile) {
        formData.append('file', batchFile);
      } else {
        formData.append('text', batchText);
      }
      formData.append('mode', batchImportMode);
      if (batchDefaultRuleId) {
        formData.append('defaultRuleId', batchDefaultRuleId);
      }

      const res = await api.post<{
        ok: boolean;
        mode: 'KEEP' | 'OVERWRITE';
        importedCount: number;
        deletedCount: number;
        skippedCount: number;
      }>('/training/examples/import', formData);

      setBatchResult({
        ok: true,
        message:
          res.mode === 'OVERWRITE'
            ? `${res.importedCount} roteiro(s) importado(s) com sucesso (${res.deletedCount} exemplo(s) anterior(es) substituído(s)${
                res.skippedCount > 0
                  ? ` • ${res.skippedCount} linha(s) ignorada(s)`
                  : ''
              }).`
            : `${res.importedCount} roteiro(s) adicionado(s) mantendo os existentes${
                res.skippedCount > 0
                  ? ` (${res.skippedCount} linha(s) ignorada(s))`
                  : ''
              }.`,
      });
      setBatchFile(null);
      setBatchText('');
      await loadOverview();
    } catch (err) {
      setBatchResult({
        ok: false,
        message:
          err instanceof Error
            ? err.message
            : 'Erro ao importar roteiros de treinamento.',
      });
    } finally {
      setImportingBatch(false);
    }
  };

  const renderExtractionPanel = (
    extraction: TrainingExtractionResult,
    source: 'SIMULATOR' | 'CONVERSATION'
  ) => (
    <div className="space-y-4 rounded-2xl border border-emerald-500/30 bg-emerald-500/5 p-5">
      <h4 className="flex items-center gap-2 text-sm font-bold text-emerald-300">
        <Sparkles className="h-4 w-4" />
        Aprendizados Extraídos pela IA
      </h4>

      {extraction.promptTips && (
        <div className="rounded-xl border border-slate-800 bg-slate-950/70 p-3.5 text-xs">
          <p className="font-semibold text-white">Diagnóstico &amp; Dicas:</p>
          <p className="mt-1 whitespace-pre-wrap leading-relaxed text-slate-300">
            {extraction.promptTips}
          </p>
        </div>
      )}

      {extraction.knowledgeAdditions && (
        <div className="rounded-xl border border-slate-800 bg-slate-950/70 p-3.5 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="font-semibold text-amber-300">
              Sugestão para Base de Conhecimento:
            </p>
            <button
              type="button"
              onClick={() => handleApplyKnowledge(extraction.knowledgeAdditions)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 px-3 py-1.5 text-[11px] font-semibold text-slate-950 hover:bg-emerald-400"
            >
              <BookCheck className="h-3.5 w-3.5" />
              Incorporar na Regra Selecionada
            </button>
          </div>
          <p className="mt-2 whitespace-pre-wrap leading-relaxed text-slate-300">
            {extraction.knowledgeAdditions}
          </p>
          {appliedKnowledgeMsg && (
            <p className="mt-2 font-semibold text-emerald-400">
              ✓ {appliedKnowledgeMsg}
            </p>
          )}
        </div>
      )}

      {extraction.suggestedExamples.length > 0 && (
        <div className="space-y-2.5">
          <p className="text-xs font-semibold text-slate-300">
            Exemplos Sugeridos ({extraction.suggestedExamples.length}):
          </p>
          {extraction.suggestedExamples.map((ex, idx) => {
            const key = `${source}-${idx}`;
            const saved = savedSuggestionKeys.includes(key);
            return (
              <div
                key={key}
                className="rounded-xl border border-slate-800 bg-slate-950/70 p-3.5 text-xs"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="space-y-1.5">
                    <p>
                      <span className="font-semibold text-slate-400">
                        Cliente:{' '}
                      </span>
                      <span className="text-slate-200">{ex.customerMessage}</span>
                    </p>
                    <p>
                      <span className="font-semibold text-emerald-300">
                        Resposta ideal:{' '}
                      </span>
                      <span className="text-white">{ex.idealResponse}</span>
                    </p>
                    {ex.feedbackNote && (
                      <p className="text-[11px] text-slate-400">
                        Obs: {ex.feedbackNote}
                      </p>
                    )}
                  </div>
                  <button
                    type="button"
                    disabled={saved}
                    onClick={() => handleSaveSuggestedExample(key, ex, source)}
                    className={`shrink-0 rounded-lg px-3 py-1.5 text-[11px] font-semibold transition ${
                      saved
                        ? 'bg-emerald-500/20 text-emerald-300'
                        : 'bg-slate-800 text-white hover:bg-emerald-500 hover:text-slate-950'
                    }`}
                  >
                    {saved ? '✓ Salvo' : 'Salvar Exemplo'}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );

  const activeCount = examples.filter((e) => e.isActive).length;
  const pendingSuggestionsCount = aiSuggestions.filter((s) => !s.inserted).length;

  const handleGenerateSuggestions = async (overrideFocus?: string) => {
    setGeneratingSuggestions(true);
    setSuggestionsError(null);
    const focusToUse =
      overrideFocus !== undefined ? overrideFocus : suggestionFocus;
    try {
      const res = await api.post<TrainingSuggestionsResult>(
        '/training/suggest-examples',
        {
          ruleId: selectedRuleId || null,
          focusTopic: focusToUse.trim(),
          count: suggestionCount,
        }
      );
      setCoverageSummary(res.coverageSummary || '');
      setSuggestionsBasedOnCount(res.basedOnCount || 0);
      setAiSuggestions(
        (res.suggestions || []).map((item, idx) => ({
          ...item,
          localId: `sug-${Date.now()}-${idx}`,
          ruleId: selectedRuleId || '',
          inserted: false,
          editing: false,
        }))
      );
    } catch (err) {
      setSuggestionsError(
        err instanceof Error
          ? err.message
          : 'Erro ao gerar sugestões de exemplos.'
      );
    } finally {
      setGeneratingSuggestions(false);
    }
  };

  const handleUpdateSuggestionField = (
    localId: string,
    patch: Partial<EditableSuggestionCard>
  ) => {
    setAiSuggestions((prev) =>
      prev.map((item) =>
        item.localId === localId ? { ...item, ...patch } : item
      )
    );
  };

  const handleDismissSuggestion = (localId: string) => {
    setAiSuggestions((prev) => prev.filter((item) => item.localId !== localId));
  };

  const handleInsertSuggestion = async (item: EditableSuggestionCard) => {
    if (
      item.inserted ||
      !item.customerMessage.trim() ||
      !item.idealResponse.trim()
    ) {
      return;
    }
    setInsertingSuggestionId(item.localId);
    try {
      await api.post('/training/examples', {
        ruleId: item.ruleId || null,
        customerMessage: item.customerMessage.trim(),
        idealResponse: item.idealResponse.trim(),
        feedbackNote: item.feedbackNote.trim() || null,
        category: item.category.trim() || null,
        keywords: item.keywords.trim() || null,
        source: 'AI_SUGGESTION',
      });
      setAiSuggestions((prev) =>
        prev.map((s) =>
          s.localId === item.localId
            ? { ...s, inserted: true, editing: false }
            : s
        )
      );
      await loadOverview();
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Erro ao inserir exemplo.');
    } finally {
      setInsertingSuggestionId(null);
    }
  };

  const handleInsertAllPendingSuggestions = async () => {
    const pending = aiSuggestions.filter(
      (s) => !s.inserted && s.customerMessage.trim() && s.idealResponse.trim()
    );
    if (pending.length === 0 || insertingAllSuggestions) return;
    setInsertingAllSuggestions(true);
    try {
      for (const item of pending) {
        await api.post('/training/examples', {
          ruleId: item.ruleId || null,
          customerMessage: item.customerMessage.trim(),
          idealResponse: item.idealResponse.trim(),
          feedbackNote: item.feedbackNote.trim() || null,
          category: item.category.trim() || null,
          keywords: item.keywords.trim() || null,
          source: 'AI_SUGGESTION',
        });
        setAiSuggestions((prev) =>
          prev.map((s) =>
            s.localId === item.localId
              ? { ...s, inserted: true, editing: false }
              : s
          )
        );
      }
      await loadOverview();
    } catch (err) {
      alert(
        err instanceof Error ? err.message : 'Erro ao inserir sugestões.'
      );
    } finally {
      setInsertingAllSuggestions(false);
    }
  };
  const uncategorizedCount = examples.filter(
    (e) => !e.category || !e.category.trim()
  ).length;

  const categoryCounts = examples.reduce<Record<string, number>>((acc, ex) => {
    const cat = (ex.category || '').trim();
    if (cat) {
      acc[cat] = (acc[cat] || 0) + 1;
    }
    return acc;
  }, {});

  const sortedCategories = Object.entries(categoryCounts).sort((a, b) =>
    a[0].localeCompare(b[0], 'pt-BR')
  );

  const filteredExamples = examples.filter((ex) => {
    if (filterRuleId === '__GLOBAL__' && ex.ruleId) return false;
    if (
      filterRuleId !== 'ALL' &&
      filterRuleId !== '__GLOBAL__' &&
      ex.ruleId !== filterRuleId
    ) {
      return false;
    }

    const cat = (ex.category || '').trim();
    if (selectedCategory === '__UNCATEGORIZED__' && cat) return false;
    if (
      selectedCategory !== 'ALL' &&
      selectedCategory !== '__UNCATEGORIZED__' &&
      cat !== selectedCategory
    ) {
      return false;
    }

    const q = exampleSearch.trim().toLowerCase();
    if (!q) return true;
    return (
      ex.customerMessage.toLowerCase().includes(q) ||
      ex.idealResponse.toLowerCase().includes(q) ||
      (ex.feedbackNote || '').toLowerCase().includes(q) ||
      cat.toLowerCase().includes(q) ||
      (ex.keywords || '').toLowerCase().includes(q) ||
      (ex.rule?.name || 'global').toLowerCase().includes(q)
    );
  });

  return (
    <div className="mx-auto max-w-7xl space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="flex items-center gap-2.5 text-2xl font-bold tracking-tight text-white">
            <GraduationCap className="h-6 w-6 text-emerald-400" />
            Treinamento da IA
          </h2>
          <p className="text-sm text-slate-400">
            Converse com sua IA no simulador, corrija respostas ou analise conversas reais do WhatsApp para evoluir o atendimento automaticamente.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <label className="text-xs font-medium text-slate-400">
            Regra / Persona alvo:
          </label>
          <select
            value={selectedRuleId}
            onChange={(e) => setSelectedRuleId(e.target.value)}
            className="rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 text-xs text-white"
          >
            <option value="">Global (Aplicar a todas)</option>
            {rules.map((r) => (
              <option key={r.id} value={r.id}>
                [{r.scope}] {r.name}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Abas */}
      <div className="flex flex-wrap gap-2">
        {[
          {
            id: 'simulator',
            label: 'Simulador & Treino ao Vivo',
            icon: Bot,
          },
          {
            id: 'history',
            label: 'Aprender de Conversas Reais',
            icon: History,
          },
          {
            id: 'examples',
            label: `Exemplos Treinados (${activeCount} ativo${activeCount === 1 ? '' : 's'})`,
            icon: BookCheck,
          },
          {
            id: 'suggestions',
            label:
              pendingSuggestionsCount > 0
                ? `Sugestão de Exemplos (${pendingSuggestionsCount})`
                : 'Sugestão de Exemplos',
            icon: Lightbulb,
          },
        ].map((t) => {
          const Icon = t.icon;
          const active = tab === t.id;
          return (
            <button
              key={t.id}
              onClick={() => setTab(t.id as TrainingTab)}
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

      {/* ABA 1: SIMULADOR AO VIVO */}
      {tab === 'simulator' && (
        <div className="grid gap-6 lg:grid-cols-12">
          <div className="flex h-[580px] flex-col overflow-hidden rounded-2xl border border-slate-800 bg-slate-900/70 lg:col-span-7">
            <div className="flex items-center justify-between border-b border-slate-800 px-5 py-3.5">
              <div>
                <h3 className="text-sm font-bold text-white">
                  Chat Simulador de Atendimento
                </h3>
                <p className="text-[11px] text-slate-400">
                  Teste perguntas difíceis como se fosse um cliente e aprove ou corrija cada resposta da IA.
                </p>
              </div>
              <button
                onClick={() => {
                  setSimMessages([]);
                  setSimExtraction(null);
                  setCorrectingIndex(null);
                }}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-xs text-slate-300 hover:bg-slate-700"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                Limpar
              </button>
            </div>

            <div className="flex-1 space-y-3 overflow-y-auto p-4">
              {simMessages.length === 0 ? (
                <div className="flex h-full flex-col items-center justify-center text-center text-slate-500">
                  <MessageSquare className="mb-2 h-10 w-10 text-slate-700" />
                  <p className="text-sm font-medium text-slate-300">
                    Envie uma mensagem simulando um cliente
                  </p>
                  <p className="mt-1 max-w-sm text-xs">
                    A IA responderá usando a regra selecionada e todos os exemplos já treinados. Nada será enviado para o WhatsApp real.
                  </p>
                </div>
              ) : (
                simMessages.map((msg, idx) => (
                  <div
                    key={msg.id}
                    className={`flex flex-col ${
                      msg.role === 'user' ? 'items-end' : 'items-start'
                    }`}
                  >
                    <div
                      className={`max-w-[85%] rounded-2xl px-4 py-2.5 text-sm ${
                        msg.role === 'user'
                          ? 'rounded-tr-sm border border-sky-500/30 bg-sky-500/15 text-sky-50'
                          : 'rounded-tl-sm border border-emerald-500/30 bg-slate-950/90 text-slate-100'
                      }`}
                    >
                      <div className="mb-1 flex items-center gap-1.5 text-[10px] font-semibold uppercase opacity-70">
                        {msg.role === 'user' ? (
                          <>
                            <User className="h-3 w-3 text-sky-400" /> Você (simulando cliente)
                          </>
                        ) : (
                          <>
                            <Bot className="h-3 w-3 text-emerald-400" /> IA
                          </>
                        )}
                      </div>
                      <p className="whitespace-pre-wrap leading-relaxed">
                        {msg.content}
                      </p>

                      {msg.role === 'assistant' && (
                        <div className="mt-2.5 flex flex-wrap items-center gap-2 border-t border-slate-800 pt-2">
                          {msg.savedAsExample ? (
                            <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-400">
                              <Check className="h-3.5 w-3.5" />
                              Aprendizado salvo na IA!
                            </span>
                          ) : (
                            <>
                              <button
                                type="button"
                                onClick={() => handleApproveSimReply(idx)}
                                className="inline-flex items-center gap-1 rounded-lg bg-emerald-500/15 px-2.5 py-1 text-[11px] font-semibold text-emerald-300 hover:bg-emerald-500/25"
                              >
                                <ThumbsUp className="h-3 w-3" />
                                Aprovar resposta
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setCorrectingIndex(idx);
                                  setCorrectionIdeal(msg.content);
                                  setCorrectionNote('');
                                }}
                                className="inline-flex items-center gap-1 rounded-lg bg-amber-500/15 px-2.5 py-1 text-[11px] font-semibold text-amber-300 hover:bg-amber-500/25"
                              >
                                <Edit3 className="h-3 w-3" />
                                Corrigir resposta
                              </button>
                            </>
                          )}
                        </div>
                      )}
                    </div>

                    {correctingIndex === idx && (
                      <form
                        onSubmit={(e) => handleSaveCorrection(e, idx)}
                        className="mt-2 w-full max-w-[85%] space-y-2 rounded-xl border border-amber-500/40 bg-slate-950 p-3 text-xs"
                      >
                        <div className="flex items-center justify-between">
                          <span className="font-semibold text-amber-300">
                            Como a IA deveria ter respondido?
                          </span>
                          <button
                            type="button"
                            onClick={() => setCorrectingIndex(null)}
                            className="text-slate-400 hover:text-white"
                          >
                            <X className="h-3.5 w-3.5" />
                          </button>
                        </div>
                        <textarea
                          required
                          rows={3}
                          value={correctionIdeal}
                          onChange={(e) => setCorrectionIdeal(e.target.value)}
                          className="w-full rounded-lg border border-slate-700 bg-slate-900 p-2 text-xs text-white"
                        />
                        <input
                          value={correctionNote}
                          onChange={(e) => setCorrectionNote(e.target.value)}
                          placeholder="Motivo da correção (opcional, ex: sempre informar link do catálogo)"
                          className="w-full rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-white"
                        />
                        <button
                          type="submit"
                          className="rounded-lg bg-emerald-500 px-3 py-1.5 text-xs font-semibold text-slate-950 hover:bg-emerald-400"
                        >
                          Salvar Correção no Treinamento
                        </button>
                      </form>
                    )}
                  </div>
                ))
              )}
              <div ref={simEndRef} />
            </div>

            <form
              onSubmit={handleSimSend}
              className="flex items-center gap-2 border-t border-slate-800 bg-slate-950/60 p-3"
            >
              <input
                value={simInput}
                onChange={(e) => setSimInput(e.target.value)}
                placeholder="Digite como se fosse um cliente no WhatsApp..."
                className="flex-1 rounded-xl border border-slate-700 bg-slate-900 px-3.5 py-2.5 text-sm text-white placeholder-slate-500 focus:border-emerald-500 focus:outline-none"
              />
              <button
                type="submit"
                disabled={simLoading || !simInput.trim()}
                className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-500 px-4 py-2.5 text-sm font-semibold text-slate-950 hover:bg-emerald-400 disabled:opacity-50"
              >
                <Send className="h-4 w-4" />
                {simLoading ? '...' : 'Enviar'}
              </button>
            </form>
          </div>

          {/* Lateral: Consolidação com IA */}
          <div className="space-y-4 lg:col-span-5">
            <div className="space-y-3 rounded-2xl border border-slate-800 bg-slate-900/70 p-5">
              <h3 className="flex items-center gap-2 text-sm font-bold text-white">
                <Wand2 className="h-4 w-4 text-emerald-400" />
                Consolidar Aprendizados da Sessão
              </h3>
              <p className="text-xs text-slate-400">
                Após conversar no simulador, explique o que gostaria de melhorar e peça para a IA extrair automaticamente exemplos e atualizações para sua Base de Conhecimento.
              </p>
              <textarea
                rows={3}
                value={simFeedback}
                onChange={(e) => setSimFeedback(e.target.value)}
                placeholder="Ex: A IA foi muito formal; quero que seja mais objetiva e sempre pergunte o nome do cliente."
                className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white"
              />
              <button
                type="button"
                disabled={analyzingSim || simMessages.length === 0}
                onClick={handleAnalyzeSimulator}
                className="flex w-full items-center justify-center gap-2 rounded-xl bg-emerald-500/15 py-2.5 text-xs font-semibold text-emerald-300 ring-1 ring-emerald-500/30 hover:bg-emerald-500/25 disabled:opacity-50"
              >
                <Sparkles className="h-4 w-4" />
                {analyzingSim
                  ? 'Analisando histórico de treino...'
                  : 'Extrair Aprendizados com IA'}
              </button>
            </div>

            {simExtraction && renderExtractionPanel(simExtraction, 'SIMULATOR')}
          </div>
        </div>
      )}

      {/* ABA 2: APRENDER DE CONVERSAS REAIS */}
      {tab === 'history' && (
        <div className="space-y-5">
          <div className="space-y-4 rounded-2xl border border-slate-800 bg-slate-900/70 p-6">
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => setHistorySource('existing')}
                className={`rounded-xl px-3.5 py-2 text-xs font-semibold transition ${
                  historySource === 'existing'
                    ? 'bg-emerald-500/20 text-emerald-300 ring-1 ring-emerald-500/40'
                    : 'bg-slate-950 text-slate-400 hover:text-white'
                }`}
              >
                Usar Conversa do Painel
              </button>
              <button
                type="button"
                onClick={() => setHistorySource('import')}
                className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold transition ${
                  historySource === 'import'
                    ? 'bg-emerald-500/20 text-emerald-300 ring-1 ring-emerald-500/40'
                    : 'bg-slate-950 text-slate-400 hover:text-white'
                }`}
              >
                <Upload className="h-3.5 w-3.5" />
                Importar .txt / Colar Conversa Antiga
              </button>
            </div>

            <div className="grid gap-4 md:grid-cols-12">
              <div className="space-y-3 md:col-span-6">
                {historySource === 'existing' ? (
                  <>
                    <label className="block text-xs font-semibold text-slate-300">
                      Selecione uma Conversa Real do WhatsApp
                    </label>
                    <select
                      value={selectedConvId}
                      onChange={(e) => setSelectedConvId(e.target.value)}
                      className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3.5 py-2.5 text-sm text-white"
                    >
                      {conversations.length === 0 && (
                        <option value="">
                          Nenhuma conversa real disponível ainda
                        </option>
                      )}
                      {conversations.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.contact.name || c.contact.phone} (+{c.contact.phone}) —{' '}
                          {c._count.messages} msg(s)
                        </option>
                      ))}
                    </select>
                    <p className="text-[11px] text-slate-400">
                      A IA analisa perguntas dos clientes e respostas humanas enviadas para aprender seu estilo real de atendimento.
                    </p>
                  </>
                ) : (
                  <>
                    <div className="flex items-center justify-between">
                      <label className="text-xs font-semibold text-slate-300">
                        Arquivo .txt exportado do WhatsApp ou texto colado
                      </label>
                      <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-slate-800 px-2.5 py-1 text-[11px] font-semibold text-emerald-300 hover:bg-slate-700">
                        <Upload className="h-3 w-3" />
                        {rawImportFile ? rawImportFile.name : 'Subir .txt'}
                        <input
                          type="file"
                          accept=".txt,text/plain"
                          onChange={handleRawFileSelect}
                          className="hidden"
                        />
                      </label>
                    </div>
                    <textarea
                      rows={4}
                      value={rawImportText}
                      onChange={(e) => {
                        setRawImportText(e.target.value);
                        if (rawImportFile) setRawImportFile(null);
                      }}
                      placeholder="Cole aqui o histórico antigo do WhatsApp para a IA aprender com ele..."
                      className="w-full rounded-xl border border-slate-700 bg-slate-950 p-3 font-mono text-xs text-white"
                    />
                  </>
                )}
              </div>

              <div className="space-y-3 md:col-span-6">
                <label className="block text-xs font-semibold text-slate-300">
                  Orientação para a Análise (opcional)
                </label>
                <textarea
                  rows={3}
                  value={historyFeedback}
                  onChange={(e) => setHistoryFeedback(e.target.value)}
                  placeholder="Ex: Priorize extrair como respondi sobre prazos de entrega e formas de pagamento."
                  className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white"
                />
                <button
                  type="button"
                  disabled={
                    analyzingConv ||
                    (historySource === 'existing'
                      ? !selectedConvId
                      : !rawImportFile && !rawImportText.trim())
                  }
                  onClick={handleAnalyzeConversation}
                  className="inline-flex items-center gap-2 rounded-xl bg-emerald-500 px-4 py-2.5 text-xs font-semibold text-slate-950 hover:bg-emerald-400 disabled:opacity-50"
                >
                  <Sparkles className="h-4 w-4" />
                  {analyzingConv
                    ? 'Analisando conversa...'
                    : 'Analisar Histórico com IA'}
                </button>
              </div>
            </div>
          </div>

          {convExtraction &&
            renderExtractionPanel(convExtraction, 'CONVERSATION')}
        </div>
      )}

      {/* ABA 3: BASE DE EXEMPLOS TREINADOS */}
      {tab === 'examples' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="max-w-2xl text-xs text-slate-400">
              Os exemplos ativos são filtrados automaticamente pela{' '}
              <strong className="text-violet-300">categoria (tipo de problema / software)</strong>{' '}
              e pelas palavras-chave da mensagem do cliente — enviando à IA apenas os roteiros relevantes para economizar tokens e acelerar as respostas.
            </p>
            <div className="flex flex-wrap items-center gap-2">
              {uncategorizedCount > 0 && (
                <button
                  type="button"
                  disabled={categorizing || examples.length === 0}
                  onClick={() => void handleCategorizeWithAi(true)}
                  title={`Usar IA para caracterizar os ${uncategorizedCount} exemplo(s) sem assunto por software/tipo de problema`}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-violet-500/40 bg-violet-500/15 px-3 py-2 text-xs font-semibold text-violet-200 transition hover:bg-violet-500/25 disabled:opacity-40"
                >
                  {categorizing ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Sparkles className="h-3.5 w-3.5 text-violet-300" />
                  )}
                  {categorizing
                    ? 'Categorizando...'
                    : `Caracterizar novos (${uncategorizedCount})`}
                </button>
              )}
              <button
                type="button"
                disabled={categorizing || examples.length === 0}
                onClick={() => void handleCategorizeWithAi(false)}
                title="Reclassificar todos os exemplos em categorias específicas (por software, sistema ou tipo de problema)"
                className="inline-flex items-center gap-1.5 rounded-xl border border-violet-500/35 bg-violet-500/10 px-3 py-2 text-xs font-semibold text-violet-200 transition hover:bg-violet-500/25 disabled:opacity-40"
              >
                {categorizing ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Sparkles className="h-3.5 w-3.5 text-violet-300" />
                )}
                {categorizing
                  ? 'Categorizando...'
                  : 'Re-caracterizar todos (IA)'}
              </button>
              <button
                type="button"
                disabled={examples.length === 0}
                onClick={() =>
                  void downloadFromApi(
                    '/training/examples/export?format=csv',
                    'roteiros-treinamento-zapflow.csv'
                  )
                }
                title="Exportar todos os roteiros existentes em CSV (Excel)"
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-800 px-3 py-2 text-xs font-semibold text-slate-200 transition hover:bg-slate-700 disabled:opacity-40"
              >
                <Download className="h-3.5 w-3.5 text-emerald-400" />
                Exportar CSV
              </button>
              <button
                type="button"
                disabled={examples.length === 0}
                onClick={() =>
                  void downloadFromApi(
                    '/training/examples/export?format=json',
                    'roteiros-treinamento-zapflow.json'
                  )
                }
                title="Exportar todos os roteiros existentes em JSON"
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-800 px-3 py-2 text-xs font-semibold text-slate-200 transition hover:bg-slate-700 disabled:opacity-40"
              >
                <FileJson className="h-3.5 w-3.5 text-sky-400" />
                Exportar JSON
              </button>
              <button
                type="button"
                onClick={() => {
                  setManualPanelMode('batch');
                  setBatchResult(null);
                  setShowAddForm(true);
                }}
                className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-500/40 bg-emerald-500/15 px-3.5 py-2 text-xs font-semibold text-emerald-300 transition hover:bg-emerald-500/25"
              >
                <Upload className="h-3.5 w-3.5" />
                Importar Roteiros
              </button>
              <button
                type="button"
                onClick={() => {
                  if (showAddForm && manualPanelMode === 'single') {
                    setShowAddForm(false);
                  } else {
                    setManualPanelMode('single');
                    setNewRuleId(selectedRuleId || '');
                    setShowAddForm(true);
                  }
                }}
                className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-emerald-400"
              >
                <Plus className="h-4 w-4" />
                Novo Exemplo Manual
              </button>
            </div>
          </div>

          {showAddForm && (
            <div className="space-y-4 rounded-2xl border border-slate-800 bg-slate-900/80 p-5">
              {/* Sub-abas dentro do painel Novo Exemplo Manual */}
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 pb-3">
                <div className="inline-flex rounded-xl border border-slate-800 bg-slate-950 p-1 text-xs font-semibold">
                  <button
                    type="button"
                    onClick={() => setManualPanelMode('single')}
                    className={`rounded-lg px-3 py-1.5 transition ${
                      manualPanelMode === 'single'
                        ? 'bg-emerald-500 text-slate-950'
                        : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    Exemplo Único
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setManualPanelMode('batch');
                      setBatchResult(null);
                    }}
                    className={`rounded-lg px-3 py-1.5 transition ${
                      manualPanelMode === 'batch'
                        ? 'bg-emerald-500 text-slate-950'
                        : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    Importar Vários / Exportar &amp; Modelo
                  </button>
                </div>

                <button
                  type="button"
                  onClick={() => setShowAddForm(false)}
                  className="text-slate-400 hover:text-white"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              {manualPanelMode === 'single' ? (
                <form onSubmit={handleAddManualExample} className="space-y-3">
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div>
                      <label className="mb-1 block text-xs font-medium text-slate-400">
                        Quando o cliente perguntar / disser:
                      </label>
                      <textarea
                        required
                        rows={3}
                        value={newCustomerMsg}
                        onChange={(e) => setNewCustomerMsg(e.target.value)}
                        placeholder="Ex: Vocês parcelam no cartão ou aceitam Pix?"
                        className="w-full rounded-xl border border-slate-700 bg-slate-950 p-3 text-xs text-white"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-medium text-emerald-300">
                        Resposta ideal da IA:
                      </label>
                      <textarea
                        required
                        rows={3}
                        value={newIdealResp}
                        onChange={(e) => setNewIdealResp(e.target.value)}
                        placeholder="Ex: Aceitamos Pix com 5% de desconto ou cartão de crédito em até 6x sem juros!"
                        className="w-full rounded-xl border border-slate-700 bg-slate-950 p-3 text-xs text-white"
                      />
                    </div>
                  </div>
                  <div className="grid gap-3 sm:grid-cols-3">
                    <input
                      value={newCategory}
                      onChange={(e) => setNewCategory(e.target.value)}
                      placeholder="Assunto / Categoria (opcional, ou use a IA depois)"
                      className="rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white"
                    />
                    <input
                      value={newNote}
                      onChange={(e) => setNewNote(e.target.value)}
                      placeholder="Observação / regra extra (opcional)"
                      className="rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white"
                    />
                    <select
                      value={newRuleId}
                      onChange={(e) => setNewRuleId(e.target.value)}
                      className="rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white"
                    >
                      <option value="">Global (aplicar em todas as regras)</option>
                      {rules.map((r) => (
                        <option key={r.id} value={r.id}>
                          Somente na regra: [{r.scope}] {r.name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setShowAddForm(false)}
                      className="rounded-xl border border-slate-700 px-3.5 py-2 text-xs text-slate-300"
                    >
                      Cancelar
                    </button>
                    <button
                      type="submit"
                      className="rounded-xl bg-emerald-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-emerald-400"
                    >
                      Salvar Exemplo
                    </button>
                  </div>
                </form>
              ) : (
                <form onSubmit={handleBatchImport} className="space-y-4">
                  {/* Bloco 1: Baixar Estrutura Aceitável + Exportar Existentes */}
                  <div className="grid gap-3 md:grid-cols-2">
                    <div className="space-y-2 rounded-xl border border-slate-800 bg-slate-950/70 p-3.5">
                      <p className="text-xs font-bold text-white">
                        1. Baixar Estrutura Modelo (Pronta para Preencher)
                      </p>
                      <p className="text-[11px] text-slate-400">
                        Baixe o arquivo já formatado com exemplos reais nos campos aceitos (<code>mensagem_cliente</code>, <code>resposta_ideal</code>, <code>observacao</code>, <code>regra</code>, <code>ativo</code>).
                      </p>
                      <div className="flex flex-wrap gap-2 pt-1">
                        <button
                          type="button"
                          onClick={() =>
                            void downloadFromApi(
                              '/training/examples/template?format=csv',
                              'modelo-roteiros-treinamento-zapflow.csv'
                            )
                          }
                          className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-3 py-1.5 text-[11px] font-semibold text-emerald-300 hover:bg-emerald-500/25"
                        >
                          <FileSpreadsheet className="h-3.5 w-3.5" />
                          Baixar Modelo CSV (Excel)
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            void downloadFromApi(
                              '/training/examples/template?format=json',
                              'modelo-roteiros-treinamento-zapflow.json'
                            )
                          }
                          className="inline-flex items-center gap-1.5 rounded-lg border border-sky-500/40 bg-sky-500/15 px-3 py-1.5 text-[11px] font-semibold text-sky-300 hover:bg-sky-500/25"
                        >
                          <FileJson className="h-3.5 w-3.5" />
                          Baixar Modelo JSON
                        </button>
                      </div>
                    </div>

                    <div className="space-y-2 rounded-xl border border-slate-800 bg-slate-950/70 p-3.5">
                      <p className="text-xs font-bold text-white">
                        2. Exportar Roteiros Existentes ({examples.length})
                      </p>
                      <p className="text-[11px] text-slate-400">
                        Faça backup ou edite em lote seus roteiros já cadastrados — o arquivo exportado já segue a mesma estrutura aceita para reimportação.
                      </p>
                      <div className="flex flex-wrap gap-2 pt-1">
                        <button
                          type="button"
                          disabled={examples.length === 0}
                          onClick={() =>
                            void downloadFromApi(
                              '/training/examples/export?format=csv',
                              'roteiros-treinamento-zapflow.csv'
                            )
                          }
                          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-[11px] font-semibold text-slate-200 hover:bg-slate-700 disabled:opacity-40"
                        >
                          <Download className="h-3.5 w-3.5 text-emerald-400" />
                          Exportar Existentes (.csv)
                        </button>
                        <button
                          type="button"
                          disabled={examples.length === 0}
                          onClick={() =>
                            void downloadFromApi(
                              '/training/examples/export?format=json',
                              'roteiros-treinamento-zapflow.json'
                            )
                          }
                          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-[11px] font-semibold text-slate-200 hover:bg-slate-700 disabled:opacity-40"
                        >
                          <Download className="h-3.5 w-3.5 text-sky-400" />
                          Exportar Existentes (.json)
                        </button>
                      </div>
                    </div>
                  </div>

                  {/* Bloco 2: Escolher arquivo ou colar */}
                  <div className="space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <label className="text-xs font-semibold text-slate-300">
                        3. Envie o arquivo (.csv ou .json) ou cole o conteúdo abaixo
                      </label>
                      <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-slate-800 px-3 py-1.5 text-xs font-semibold text-emerald-300 hover:bg-slate-700">
                        <Upload className="h-3.5 w-3.5" />
                        {batchFile ? batchFile.name : 'Selecionar arquivo .csv / .json'}
                        <input
                          type="file"
                          accept=".csv,.json,.txt,text/csv,application/json"
                          onChange={(e) => {
                            const f = e.target.files?.[0] || null;
                            setBatchFile(f);
                            if (f) setBatchText('');
                          }}
                          className="hidden"
                        />
                      </label>
                    </div>
                    <textarea
                      rows={4}
                      value={batchText}
                      onChange={(e) => {
                        setBatchText(e.target.value);
                        if (batchFile) setBatchFile(null);
                      }}
                      placeholder={`Opcional: cole aqui seu CSV ou JSON diretamente...\nEx CSV:\nmensagem_cliente;resposta_ideal;observacao;regra;ativo\n"Qual o prazo de entrega?";"Entregamos em até 3 dias úteis para todo o Brasil.";"";Global;true`}
                      className="w-full rounded-xl border border-slate-700 bg-slate-950 p-3 font-mono text-[11px] text-white placeholder-slate-500"
                    />
                  </div>

                  {/* Bloco 3: Modo de Importação (Manter vs Sobrescrever) + Regra Padrão */}
                  <div className="grid gap-3 md:grid-cols-2">
                    <div className="space-y-2">
                      <label className="block text-xs font-semibold text-slate-300">
                        4. O que fazer com os exemplos já existentes?
                      </label>
                      <div className="grid gap-2 sm:grid-cols-2">
                        <button
                          type="button"
                          onClick={() => setBatchImportMode('KEEP')}
                          className={`rounded-xl border p-3 text-left transition ${
                            batchImportMode === 'KEEP'
                              ? 'border-emerald-500 bg-emerald-500/15'
                              : 'border-slate-800 bg-slate-950/60 hover:border-slate-700'
                          }`}
                        >
                          <p className="text-xs font-bold text-white">
                            Manter existentes
                          </p>
                          <p className="mt-0.5 text-[11px] text-slate-400">
                            Preserva os {examples.length} exemplo(s) atuais e soma os novos roteiros.
                          </p>
                        </button>

                        <button
                          type="button"
                          onClick={() => setBatchImportMode('OVERWRITE')}
                          className={`rounded-xl border p-3 text-left transition ${
                            batchImportMode === 'OVERWRITE'
                              ? 'border-amber-400 bg-amber-500/15'
                              : 'border-slate-800 bg-slate-950/60 hover:border-slate-700'
                          }`}
                        >
                          <p className="flex items-center gap-1 text-xs font-bold text-amber-200">
                            <AlertTriangle className="h-3.5 w-3.5 text-amber-400" />
                            Sobrescrever todos
                          </p>
                          <p className="mt-0.5 text-[11px] text-slate-400">
                            Remove todos os exemplos atuais e substitui pelos importados.
                          </p>
                        </button>
                      </div>
                    </div>

                    <div className="space-y-2">
                      <label className="block text-xs font-semibold text-slate-300">
                        Regra padrão (quando a coluna &quot;regra&quot; estiver vazia)
                      </label>
                      <select
                        value={batchDefaultRuleId}
                        onChange={(e) => setBatchDefaultRuleId(e.target.value)}
                        className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2.5 text-xs text-white"
                      >
                        <option value="">Global (aplicar em todas as regras)</option>
                        {rules.map((r) => (
                          <option key={r.id} value={r.id}>
                            [{r.scope}] {r.name}
                          </option>
                        ))}
                      </select>
                      <p className="text-[11px] text-slate-500">
                        Se o arquivo já informar o nome exato de uma regra (ex: <em>Qualificação de Leads</em>), ela será vinculada automaticamente.
                      </p>
                    </div>
                  </div>

                  {batchResult && (
                    <div
                      className={`rounded-xl border px-3.5 py-2.5 text-xs ${
                        batchResult.ok
                          ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-200'
                          : 'border-rose-500/30 bg-rose-500/10 text-rose-200'
                      }`}
                    >
                      {batchResult.ok ? '✓ ' : '✗ '}
                      {batchResult.message}
                    </div>
                  )}

                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setShowAddForm(false)}
                      className="rounded-xl border border-slate-700 px-3.5 py-2 text-xs text-slate-300"
                    >
                      Fechar
                    </button>
                    <button
                      type="submit"
                      disabled={importingBatch || (!batchFile && !batchText.trim())}
                      className={`inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-bold transition disabled:opacity-50 ${
                        batchImportMode === 'OVERWRITE'
                          ? 'bg-amber-400 text-slate-950 hover:bg-amber-300'
                          : 'bg-emerald-500 text-slate-950 hover:bg-emerald-400'
                      }`}
                    >
                      <Upload className="h-3.5 w-3.5" />
                      {importingBatch
                        ? 'Importando roteiros...'
                        : batchImportMode === 'OVERWRITE'
                          ? 'Sobrescrever e Importar Roteiros'
                          : 'Importar e Manter Existentes'}
                    </button>
                  </div>
                </form>
              )}
            </div>
          )}

          {categorizeBanner && (
            <div
              className={`flex items-center justify-between gap-3 rounded-xl border px-4 py-2.5 text-xs ${
                categorizeBanner.ok
                  ? 'border-violet-500/35 bg-violet-500/10 text-violet-200'
                  : 'border-rose-500/35 bg-rose-500/10 text-rose-200'
              }`}
            >
              <span>
                {categorizeBanner.ok ? '✓ ' : '✗ '}
                {categorizeBanner.message}
              </span>
              <button
                type="button"
                onClick={() => setCategorizeBanner(null)}
                className="text-slate-400 hover:text-white"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          )}

          {/* Barra de Busca + Filtro por Assunto / Categoria */}
          {examples.length > 0 && (
            <div className="space-y-3 rounded-2xl border border-slate-800 bg-slate-900/60 p-4">
              <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
                <div className="relative flex-1">
                  <Search className="pointer-events-none absolute top-2.5 left-3 h-4 w-4 text-slate-500" />
                  <input
                    value={exampleSearch}
                    onChange={(e) => setExampleSearch(e.target.value)}
                    placeholder="Buscar por assunto, palavra-chave, pergunta do cliente ou resposta..."
                    className="w-full rounded-xl border border-slate-800 bg-slate-950 py-2 pr-3 pl-9 text-xs text-slate-200 placeholder-slate-500 focus:border-violet-500 focus:outline-none"
                  />
                </div>
                <div className="flex items-center gap-2">
                  <select
                    value={filterRuleId}
                    onChange={(e) => setFilterRuleId(e.target.value)}
                    title="Filtrar exemplos por Regra / Persona"
                    className="rounded-xl border border-slate-800 bg-slate-950 px-3 py-2 text-xs text-slate-200 focus:border-emerald-500 focus:outline-none"
                  >
                    <option value="ALL">Todas as Regras / Personas</option>
                    <option value="__GLOBAL__">Somente Global</option>
                    {rules.map((r) => (
                      <option key={r.id} value={r.id}>
                        [{r.scope}] {r.name}
                      </option>
                    ))}
                  </select>
                  <span className="shrink-0 text-[11px] text-slate-400">
                    {filteredExamples.length}/{examples.length}
                  </span>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                <span className="mr-1 inline-flex items-center gap-1 text-[11px] font-semibold text-slate-400">
                  <TagIcon className="h-3 w-3 text-violet-400" />
                  Assuntos:
                </span>
                <button
                  type="button"
                  onClick={() => setSelectedCategory('ALL')}
                  className={`rounded-full px-2.5 py-1 text-[11px] font-semibold transition ${
                    selectedCategory === 'ALL'
                      ? 'bg-emerald-500 text-slate-950'
                      : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                  }`}
                >
                  Todos ({examples.length})
                </button>
                {sortedCategories.map(([cat, count]) => (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setSelectedCategory(cat)}
                    className={`rounded-full px-2.5 py-1 text-[11px] font-semibold transition ${
                      selectedCategory === cat
                        ? 'bg-violet-500 text-white'
                        : 'border border-violet-500/30 bg-violet-500/10 text-violet-200 hover:bg-violet-500/20'
                    }`}
                  >
                    {cat} ({count})
                  </button>
                ))}
                {uncategorizedCount > 0 && (
                  <button
                    type="button"
                    onClick={() => setSelectedCategory('__UNCATEGORIZED__')}
                    className={`rounded-full px-2.5 py-1 text-[11px] font-semibold transition ${
                      selectedCategory === '__UNCATEGORIZED__'
                        ? 'bg-amber-400 text-slate-950'
                        : 'bg-slate-800 text-amber-300/90 hover:bg-slate-700'
                    }`}
                  >
                    Sem assunto ({uncategorizedCount})
                  </button>
                )}
              </div>
            </div>
          )}

          {examples.length === 0 ? (
            <div className="rounded-2xl border border-slate-800 bg-slate-900/50 p-10 text-center text-sm text-slate-500">
              Nenhum exemplo de treinamento salvo ainda. Use o Simulador ao Vivo, importe um modelo ou analise uma conversa real!
            </div>
          ) : filteredExamples.length === 0 ? (
            <div className="rounded-2xl border border-slate-800 bg-slate-900/50 p-8 text-center text-xs text-slate-400">
              Nenhum exemplo encontrado para esse filtro ou busca.{' '}
              <button
                type="button"
                onClick={() => {
                  setSelectedCategory('ALL');
                  setFilterRuleId('ALL');
                  setExampleSearch('');
                }}
                className="font-semibold text-emerald-400 hover:underline"
              >
                Limpar filtros
              </button>
            </div>
          ) : (
            <div className="grid gap-3 lg:grid-cols-2">
              {filteredExamples.map((ex) => {
                const isEditing = editingExampleId === ex.id;
                return (
                <div
                  key={ex.id}
                  className={`rounded-2xl border p-4 transition ${
                    isEditing
                      ? 'border-emerald-500/60 bg-slate-900/90 shadow-lg shadow-emerald-950/30'
                      : ex.isActive
                        ? 'border-slate-800 bg-slate-900/70'
                        : 'border-slate-800/50 bg-slate-900/30 opacity-60'
                  }`}
                >
                  {isEditing ? (
                    <form onSubmit={handleSaveExampleEdit} className="space-y-3">
                      <div className="flex items-center justify-between gap-2 border-b border-slate-800 pb-2">
                        <span className="inline-flex items-center gap-1.5 text-xs font-bold text-emerald-300">
                          <Edit3 className="h-3.5 w-3.5" />
                          Editando Exemplo de Treinamento
                        </span>
                        <button
                          type="button"
                          onClick={cancelEditExample}
                          className="text-slate-400 hover:text-white"
                          title="Cancelar edição"
                        >
                          <X className="h-4 w-4" />
                        </button>
                      </div>

                      <div>
                        <label className="mb-1 block text-[11px] font-semibold text-slate-300">
                          Regra / Persona vinculada
                        </label>
                        <select
                          value={editRuleId}
                          onChange={(e) => setEditRuleId(e.target.value)}
                          className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white focus:border-emerald-500 focus:outline-none"
                        >
                          <option value="">
                            Global (aplicar em todas as regras)
                          </option>
                          {rules.map((r) => (
                            <option key={r.id} value={r.id}>
                              Somente na regra: [{r.scope}] {r.name}
                            </option>
                          ))}
                        </select>
                      </div>

                      <div>
                        <label className="mb-1 block text-[11px] font-medium text-slate-400">
                          Quando o cliente perguntar / disser:
                        </label>
                        <textarea
                          required
                          rows={2}
                          value={editCustomerMsg}
                          onChange={(e) => setEditCustomerMsg(e.target.value)}
                          className="w-full rounded-xl border border-slate-700 bg-slate-950 p-2.5 text-xs text-white focus:border-emerald-500 focus:outline-none"
                        />
                      </div>

                      <div>
                        <label className="mb-1 block text-[11px] font-medium text-emerald-300">
                          Resposta ideal da IA:
                        </label>
                        <textarea
                          required
                          rows={3}
                          value={editIdealResp}
                          onChange={(e) => setEditIdealResp(e.target.value)}
                          className="w-full rounded-xl border border-slate-700 bg-slate-950 p-2.5 text-xs text-white focus:border-emerald-500 focus:outline-none"
                        />
                      </div>

                      <div className="grid gap-2 sm:grid-cols-2">
                        <div>
                          <label className="mb-1 block text-[11px] font-medium text-slate-400">
                            Assunto / Categoria
                          </label>
                          <input
                            value={editCategory}
                            onChange={(e) => setEditCategory(e.target.value)}
                            placeholder="Ex: Preços e Pagamento"
                            className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs text-white focus:border-violet-500 focus:outline-none"
                          />
                        </div>
                        <div>
                          <label className="mb-1 block text-[11px] font-medium text-slate-400">
                            Palavras-chave (separadas por vírgula)
                          </label>
                          <input
                            value={editKeywords}
                            onChange={(e) => setEditKeywords(e.target.value)}
                            placeholder="Ex: pix, boleto, desconto"
                            className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs text-white focus:border-violet-500 focus:outline-none"
                          />
                        </div>
                      </div>

                      <div>
                        <label className="mb-1 block text-[11px] font-medium text-slate-400">
                          Observação / regra extra (opcional)
                        </label>
                        <input
                          value={editNote}
                          onChange={(e) => setEditNote(e.target.value)}
                          placeholder="Observação para guiar a IA..."
                          className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs text-white focus:border-emerald-500 focus:outline-none"
                        />
                      </div>

                      <div className="flex items-center justify-end gap-2 pt-1">
                        <button
                          type="button"
                          disabled={savingEdit}
                          onClick={cancelEditExample}
                          className="rounded-xl border border-slate-700 px-3 py-1.5 text-xs font-medium text-slate-300 hover:bg-slate-800"
                        >
                          Cancelar
                        </button>
                        <button
                          type="submit"
                          disabled={savingEdit}
                          className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-500 px-3.5 py-1.5 text-xs font-semibold text-slate-950 hover:bg-emerald-400 disabled:opacity-50"
                        >
                          <Check className="h-3.5 w-3.5" />
                          {savingEdit ? 'Salvando...' : 'Salvar Alterações'}
                        </button>
                      </div>
                    </form>
                  ) : (
                    <>
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <select
                            value={ex.ruleId || ''}
                            disabled={updatingRuleForId === ex.id}
                            onChange={(e) =>
                              void handleQuickChangeRule(ex.id, e.target.value)
                            }
                            title="Clique para alterar a Regra / Persona deste exemplo"
                            className="max-w-[190px] cursor-pointer truncate rounded-full border border-emerald-500/35 bg-emerald-500/15 px-2.5 py-0.5 text-[10px] font-semibold text-emerald-300 transition hover:bg-emerald-500/25 focus:border-emerald-400 focus:outline-none disabled:opacity-50"
                          >
                            <option value="" className="bg-slate-900 text-white">
                              Global (todas)
                            </option>
                            {rules.map((r) => (
                              <option
                                key={r.id}
                                value={r.id}
                                className="bg-slate-900 text-white"
                              >
                                [{r.scope}] {r.name}
                              </option>
                            ))}
                          </select>

                          {editingCatId === ex.id ? (
                            <span className="inline-flex items-center gap-1">
                              <input
                                value={editingCatValue}
                                onChange={(e) => setEditingCatValue(e.target.value)}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter') {
                                    e.preventDefault();
                                    void handleSaveManualCategory(ex.id);
                                  } else if (e.key === 'Escape') {
                                    setEditingCatId(null);
                                  }
                                }}
                                placeholder="Assunto..."
                                className="w-36 rounded-md border border-violet-500/50 bg-slate-950 px-2 py-0.5 text-[10px] text-white focus:outline-none"
                                autoFocus
                              />
                              <button
                                type="button"
                                onClick={() => void handleSaveManualCategory(ex.id)}
                                className="rounded bg-violet-500 px-1.5 py-0.5 text-[10px] font-bold text-white"
                              >
                                OK
                              </button>
                              <button
                                type="button"
                                onClick={() => setEditingCatId(null)}
                                className="text-slate-400 hover:text-white"
                              >
                                <X className="h-3 w-3" />
                              </button>
                            </span>
                          ) : ex.category ? (
                            <span className="inline-flex items-center gap-1 rounded-full border border-violet-500/35 bg-violet-500/15 px-2.5 py-0.5 text-[10px] font-semibold text-violet-200">
                              <button
                                type="button"
                                onClick={() => setSelectedCategory(ex.category!)}
                                title="Filtrar por este assunto"
                                className="hover:underline"
                              >
                                {ex.category}
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingCatId(ex.id);
                                  setEditingCatValue(ex.category || '');
                                }}
                                title="Editar assunto"
                                className="text-violet-300/70 hover:text-white"
                              >
                                <Edit3 className="h-2.5 w-2.5" />
                              </button>
                            </span>
                          ) : (
                            <button
                              type="button"
                              onClick={() => {
                                setEditingCatId(ex.id);
                                setEditingCatValue('');
                              }}
                              className="rounded-full border border-dashed border-slate-700 px-2 py-0.5 text-[10px] text-slate-400 hover:border-violet-500/50 hover:text-violet-300"
                            >
                              + Assunto
                            </button>
                          )}

                          <span className="rounded-full bg-slate-800 px-2 py-0.5 text-[10px] text-slate-400">
                            {ex.source}
                          </span>
                        </div>
                        <div className="flex shrink-0 items-center gap-1">
                          <button
                            type="button"
                            onClick={() => startEditExample(ex)}
                            title="Editar exemplo e Regra / Persona"
                            className="inline-flex items-center gap-1 rounded-lg bg-slate-800 px-2 py-1 text-[10px] font-semibold text-slate-200 transition hover:bg-emerald-500/20 hover:text-emerald-300"
                          >
                            <Edit3 className="h-3 w-3" />
                            Editar
                          </button>
                          <button
                            type="button"
                            onClick={() => handleToggleExample(ex)}
                            className={`rounded-lg px-2 py-1 text-[10px] font-semibold ${
                              ex.isActive
                                ? 'bg-emerald-500/15 text-emerald-300'
                                : 'bg-slate-800 text-slate-400'
                            }`}
                          >
                            {ex.isActive ? 'Ativo' : 'Pausado'}
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeleteExample(ex.id)}
                            title="Excluir exemplo"
                            className="rounded-lg p-1 text-slate-400 hover:bg-rose-500/10 hover:text-rose-400"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                      <div className="mt-3 space-y-2 text-xs">
                        <div className="rounded-xl bg-slate-950/70 p-2.5">
                          <span className="font-semibold text-slate-400">
                            Cliente:{' '}
                          </span>
                          <span className="whitespace-pre-wrap text-slate-200">
                            {ex.customerMessage}
                          </span>
                        </div>
                        <div className="rounded-xl border border-emerald-500/20 bg-emerald-500/5 p-2.5">
                          <span className="font-semibold text-emerald-300">
                            Resposta Ideal:{' '}
                          </span>
                          <span className="whitespace-pre-wrap text-white">
                            {ex.idealResponse}
                          </span>
                        </div>
                        {ex.feedbackNote && (
                          <p className="text-[11px] text-slate-400">
                            Obs: {ex.feedbackNote}
                          </p>
                        )}
                        {ex.keywords && (
                          <div className="flex flex-wrap gap-1 pt-0.5">
                            {ex.keywords
                              .split(',')
                              .map((k) => k.trim())
                              .filter(Boolean)
                              .slice(0, 7)
                              .map((kw) => (
                                <button
                                  key={kw}
                                  type="button"
                                  onClick={() => setExampleSearch(kw)}
                                  className="rounded bg-slate-800/80 px-1.5 py-0.5 text-[10px] text-slate-400 hover:bg-violet-500/20 hover:text-violet-200"
                                >
                                  #{kw}
                                </button>
                              ))}
                          </div>
                        )}
                      </div>
                    </>
                  )}
                </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* ABA 4: SUGESTÃO DE EXEMPLOS COM IA (BASEADA NOS EXEMPLOS JÁ CRIADOS) */}
      {tab === 'suggestions' && (
        <div className="space-y-5">
          {/* Painel de controle / geração */}
          <div className="rounded-2xl border border-amber-500/25 bg-slate-900/75 p-4 sm:p-5">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
              <div className="min-w-0 flex-1">
                <h3 className="flex items-center gap-2 text-base font-bold text-white">
                  <Lightbulb className="h-5 w-5 shrink-0 text-amber-400" />
                  Sugestão Inteligente de Novos Exemplos
                </h3>
                <p className="mt-1 text-xs leading-relaxed text-slate-400">
                  A IA analisa os seus{' '}
                  <strong className="text-slate-200">
                    {activeCount} exemplo(s) já treinados
                  </strong>{' '}
                  (e a Base de Conhecimento da regra selecionada acima) para recomendar novas perguntas e respostas que complementam lacunas do seu atendimento — prontas para editar e inserir com 1 clique.
                </p>
              </div>

              <div className="flex shrink-0 flex-wrap items-center gap-2">
                <select
                  value={suggestionCount}
                  onChange={(e) => setSuggestionCount(Number(e.target.value))}
                  className="rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-slate-200"
                  title="Quantidade de sugestões por rodada"
                >
                  <option value={4}>4 sugestões</option>
                  <option value={6}>6 sugestões</option>
                  <option value={8}>8 sugestões</option>
                </select>
                <button
                  type="button"
                  disabled={generatingSuggestions}
                  onClick={() => void handleGenerateSuggestions()}
                  className="inline-flex items-center gap-2 rounded-xl bg-amber-400 px-4 py-2 text-xs font-bold text-slate-950 transition hover:bg-amber-300 disabled:opacity-50"
                >
                  {generatingSuggestions ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" />
                      Analisando seus exemplos...
                    </>
                  ) : (
                    <>
                      <Sparkles className="h-4 w-4" />
                      {aiSuggestions.length > 0
                        ? 'Gerar Novas Sugestões'
                        : 'Gerar Sugestões com IA'}
                    </>
                  )}
                </button>
              </div>
            </div>

            {/* Foco opcional + atalhos das categorias existentes */}
            <div className="mt-4 space-y-2.5 border-t border-slate-800/80 pt-3.5">
              <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                <input
                  value={suggestionFocus}
                  onChange={(e) => setSuggestionFocus(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !generatingSuggestions) {
                      e.preventDefault();
                      void handleGenerateSuggestions();
                    }
                  }}
                  placeholder="Foco opcional (ex.: erros de acesso, objeções de preço, dúvidas pós-venda — deixe vazio para lacunas gerais)"
                  className="min-w-0 flex-1 rounded-xl border border-slate-700 bg-slate-950 px-3.5 py-2 text-xs text-white placeholder-slate-500 focus:border-amber-400 focus:outline-none"
                />
                {suggestionFocus.trim() && (
                  <button
                    type="button"
                    onClick={() => setSuggestionFocus('')}
                    className="self-start rounded-lg px-2.5 py-1.5 text-[11px] font-medium text-slate-400 hover:bg-slate-800 hover:text-white sm:self-auto"
                  >
                    Limpar foco
                  </button>
                )}
              </div>

              {sortedCategories.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[11px] font-medium text-slate-500">
                    Focar em assunto já treinado:
                  </span>
                  {sortedCategories.slice(0, 10).map(([cat, count]) => (
                    <button
                      key={cat}
                      type="button"
                      disabled={generatingSuggestions}
                      onClick={() => {
                        setSuggestionFocus(cat);
                        void handleGenerateSuggestions(cat);
                      }}
                      className={`rounded-lg border px-2 py-0.5 text-[11px] font-medium transition ${
                        suggestionFocus === cat
                          ? 'border-amber-400/50 bg-amber-400/20 text-amber-200'
                          : 'border-slate-800 bg-slate-950 text-slate-400 hover:border-amber-400/40 hover:text-amber-200'
                      }`}
                    >
                      {cat} ({count})
                    </button>
                  ))}
                </div>
              )}
            </div>

            {suggestionsError && (
              <div className="mt-3 flex items-start gap-2 rounded-xl border border-rose-500/40 bg-rose-500/10 p-3 text-xs text-rose-200">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
                <span>{suggestionsError}</span>
              </div>
            )}
          </div>

          {/* Resumo da cobertura detectada pela IA + ação em lote */}
          {aiSuggestions.length > 0 && (
            <div className="flex flex-col gap-3 rounded-2xl border border-emerald-500/25 bg-emerald-500/5 p-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="min-w-0 flex-1">
                <p className="flex items-center gap-1.5 text-xs font-bold text-emerald-300">
                  <Sparkles className="h-3.5 w-3.5 shrink-0" />
                  Diagnóstico baseado nos seus {suggestionsBasedOnCount}{' '}
                  exemplo(s) ativos
                </p>
                <p className="mt-1 text-xs leading-relaxed text-slate-200">
                  {coverageSummary}
                </p>
              </div>
              {pendingSuggestionsCount > 0 && (
                <button
                  type="button"
                  disabled={insertingAllSuggestions}
                  onClick={() => void handleInsertAllPendingSuggestions()}
                  className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-xl bg-emerald-500 px-4 py-2 text-xs font-bold text-slate-950 transition hover:bg-emerald-400 disabled:opacity-50"
                >
                  {insertingAllSuggestions ? (
                    <>
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      Inserindo...
                    </>
                  ) : (
                    <>
                      <Plus className="h-3.5 w-3.5" />
                      Inserir Todas ({pendingSuggestionsCount})
                    </>
                  )}
                </button>
              )}
            </div>
          )}

          {/* Lista de Cards de Sugestões */}
          {aiSuggestions.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-slate-800 bg-slate-900/40 px-6 py-12 text-center">
              <Lightbulb className="mx-auto mb-3 h-10 w-10 text-amber-400/70" />
              <p className="text-sm font-semibold text-white">
                Pronto para descobrir novos exemplos de treino
              </p>
              <p className="mx-auto mt-1 max-w-lg text-xs leading-relaxed text-slate-400">
                Clique em <strong>Gerar Sugestões com IA</strong> acima (ou escolha uma das suas categorias já treinadas) para a IA analisar seus exemplos atuais e sugerir novas situações prontas para inserir.
              </p>
            </div>
          ) : (
            <div className="grid gap-4 lg:grid-cols-2">
              {aiSuggestions.map((item) => {
                const isInserting = insertingSuggestionId === item.localId;
                return (
                  <div
                    key={item.localId}
                    className={`flex flex-col justify-between rounded-2xl border p-4 transition ${
                      item.inserted
                        ? 'border-emerald-500/40 bg-emerald-500/5'
                        : 'border-slate-800 bg-slate-900/75'
                    }`}
                  >
                    <div>
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-1.5">
                          {item.category && (
                            <span className="inline-flex items-center gap-1 rounded-md bg-violet-500/15 px-2 py-0.5 text-[10px] font-semibold text-violet-300">
                              <TagIcon className="h-2.5 w-2.5" />
                              {item.category}
                            </span>
                          )}
                          <span className="rounded-md bg-amber-400/15 px-2 py-0.5 text-[10px] font-semibold text-amber-200">
                            {item.reason}
                          </span>
                        </div>

                        {!item.inserted && (
                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() =>
                                handleUpdateSuggestionField(item.localId, {
                                  editing: !item.editing,
                                })
                              }
                              className="inline-flex items-center gap-1 rounded-lg bg-slate-800 px-2 py-1 text-[10px] font-semibold text-slate-200 hover:bg-slate-700"
                            >
                              <Edit3 className="h-3 w-3" />
                              {item.editing ? 'Prévia' : 'Editar'}
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                handleDismissSuggestion(item.localId)
                              }
                              title="Descartar sugestão"
                              className="rounded-lg p-1 text-slate-400 hover:bg-rose-500/10 hover:text-rose-400"
                            >
                              <X className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        )}
                      </div>

                      {item.editing && !item.inserted ? (
                        <div className="mt-3 space-y-2.5 text-xs">
                          <div>
                            <label className="mb-1 block text-[11px] font-semibold text-slate-400">
                              Mensagem do Cliente
                            </label>
                            <textarea
                              rows={2}
                              value={item.customerMessage}
                              onChange={(e) =>
                                handleUpdateSuggestionField(item.localId, {
                                  customerMessage: e.target.value,
                                })
                              }
                              className="w-full rounded-xl border border-slate-700 bg-slate-950 p-2.5 text-xs text-white"
                            />
                          </div>
                          <div>
                            <label className="mb-1 block text-[11px] font-semibold text-emerald-300">
                              Resposta Ideal da IA
                            </label>
                            <textarea
                              rows={3}
                              value={item.idealResponse}
                              onChange={(e) =>
                                handleUpdateSuggestionField(item.localId, {
                                  idealResponse: e.target.value,
                                })
                              }
                              className="w-full rounded-xl border border-emerald-500/35 bg-slate-950 p-2.5 text-xs text-white"
                            />
                          </div>
                          <div className="grid gap-2 sm:grid-cols-2">
                            <div>
                              <label className="mb-1 block text-[11px] font-medium text-slate-400">
                                Categoria
                              </label>
                              <input
                                value={item.category}
                                onChange={(e) =>
                                  handleUpdateSuggestionField(item.localId, {
                                    category: e.target.value,
                                  })
                                }
                                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-white"
                              />
                            </div>
                            <div>
                              <label className="mb-1 block text-[11px] font-medium text-slate-400">
                                Regra / Persona
                              </label>
                              <select
                                value={item.ruleId}
                                onChange={(e) =>
                                  handleUpdateSuggestionField(item.localId, {
                                    ruleId: e.target.value,
                                  })
                                }
                                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-white"
                              >
                                <option value="">Global (todas)</option>
                                {rules.map((r) => (
                                  <option key={r.id} value={r.id}>
                                    [{r.scope}] {r.name}
                                  </option>
                                ))}
                              </select>
                            </div>
                          </div>
                          <div>
                            <label className="mb-1 block text-[11px] font-medium text-slate-400">
                              Observação / Regra extra
                            </label>
                            <input
                              value={item.feedbackNote}
                              onChange={(e) =>
                                handleUpdateSuggestionField(item.localId, {
                                  feedbackNote: e.target.value,
                                })
                              }
                              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-white"
                            />
                          </div>
                          <div>
                            <label className="mb-1 block text-[11px] font-medium text-slate-400">
                              Palavras-chave (separadas por vírgula)
                            </label>
                            <input
                              value={item.keywords}
                              onChange={(e) =>
                                handleUpdateSuggestionField(item.localId, {
                                  keywords: e.target.value,
                                })
                              }
                              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-white"
                            />
                          </div>
                        </div>
                      ) : (
                        <div className="mt-3 space-y-2 text-xs">
                          <div className="rounded-xl bg-slate-950/75 p-2.5">
                            <span className="font-semibold text-slate-400">
                              Cliente:{' '}
                            </span>
                            <span className="whitespace-pre-wrap break-words text-slate-200">
                              {item.customerMessage}
                            </span>
                          </div>
                          <div className="rounded-xl border border-emerald-500/20 bg-emerald-500/5 p-2.5">
                            <span className="font-semibold text-emerald-300">
                              Resposta Ideal:{' '}
                            </span>
                            <span className="whitespace-pre-wrap break-words text-white">
                              {item.idealResponse}
                            </span>
                          </div>
                          {item.feedbackNote && (
                            <p className="text-[11px] text-slate-400">
                              Obs: {item.feedbackNote}
                            </p>
                          )}
                          {item.keywords && (
                            <div className="flex flex-wrap gap-1 pt-0.5">
                              {item.keywords
                                .split(',')
                                .map((k) => k.trim())
                                .filter(Boolean)
                                .slice(0, 6)
                                .map((kw) => (
                                  <span
                                    key={kw}
                                    className="rounded bg-slate-800/80 px-1.5 py-0.5 text-[10px] text-slate-400"
                                  >
                                    #{kw}
                                  </span>
                                ))}
                            </div>
                          )}
                        </div>
                      )}
                    </div>

                    <div className="mt-3.5 flex flex-wrap items-center justify-between gap-2 border-t border-slate-800/80 pt-3">
                      <select
                        disabled={item.inserted}
                        value={item.ruleId}
                        onChange={(e) =>
                          handleUpdateSuggestionField(item.localId, {
                            ruleId: e.target.value,
                          })
                        }
                        className="max-w-[200px] truncate rounded-lg border border-slate-800 bg-slate-950 px-2 py-1 text-[11px] text-slate-300 disabled:opacity-50"
                        title="Regra / Persona destino"
                      >
                        <option value="">Destino: Global</option>
                        {rules.map((r) => (
                          <option key={r.id} value={r.id}>
                            Destino: {r.name}
                          </option>
                        ))}
                      </select>

                      <button
                        type="button"
                        disabled={item.inserted || isInserting}
                        onClick={() => void handleInsertSuggestion(item)}
                        className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-1.5 text-xs font-bold transition ${
                          item.inserted
                            ? 'bg-emerald-500/20 text-emerald-300'
                            : 'bg-emerald-500 text-slate-950 hover:bg-emerald-400 disabled:opacity-50'
                        }`}
                      >
                        {item.inserted ? (
                          <>
                            <Check className="h-3.5 w-3.5" />
                            Inserido nos Exemplos
                          </>
                        ) : isInserting ? (
                          <>
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            Inserindo...
                          </>
                        ) : (
                          <>
                            <Plus className="h-3.5 w-3.5" />
                            Inserir Exemplo
                          </>
                        )}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
