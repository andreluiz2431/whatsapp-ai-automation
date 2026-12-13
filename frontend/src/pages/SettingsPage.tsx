import {
  Bot,
  CheckCircle2,
  ChevronDown,
  Clock,
  Cpu,
  ExternalLink,
  Eye,
  FlaskConical,
  Image as ImageIcon,
  Mic,
  Moon,
  MousePointerClick,
  Plus,
  RotateCcw,
  Save,
  ShieldAlert,
  Shuffle,
  SlidersHorizontal,
  Sparkles,
  Sun,
  Terminal,
  Trash2,
  X,
  Zap,
} from 'lucide-react';
import {
  ChangeEvent,
  FormEvent,
  ReactNode,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  EMOJI_STYLE_OPTIONS,
  RESPONSE_LENGTH_OPTIONS,
  RESPONSE_TONE_OPTIONS,
  TRAINING_FLEXIBILITY_OPTIONS,
} from '../lib/aiStyleOptions';
import { api } from '../lib/api';
import {
  AiHealth,
  AiProviderRouteChoice,
  AppSettings,
  AuthUser,
  BusinessHoursStatus,
  OffHoursTemplate,
  WeeklyBusinessHours,
} from '../types';

type BlockId =
  | 'provider'
  | 'routing'
  | 'style'
  | 'behavior'
  | 'businessHours'
  | 'vision'
  | 'audio'
  | 'antiBan';

const ALL_BLOCK_IDS: BlockId[] = [
  'provider',
  'routing',
  'style',
  'behavior',
  'businessHours',
  'vision',
  'audio',
  'antiBan',
];

const BLOCK_KEYS: Record<BlockId, Array<keyof AppSettings>> = {
  provider: [
    'aiProvider',
    'geminiApiKey',
    'geminiModel',
    'groqApiKey',
    'groqModel',
    'ollamaBaseUrl',
    'ollamaModel',
    'dailyAiRequestLimit',
  ],
  routing: [
    'aiAutoFallback',
    'aiProviderChat',
    'aiProviderCampaign',
    'aiProviderTraining',
    'aiProviderSummary',
    'aiProviderVision',
  ],
  style: [
    'trainingFlexibility',
    'responseTone',
    'responseLength',
    'emojiStyle',
    'customStyleNote',
  ],
  behavior: [
    'autoPauseOnManualSend',
    'autoSummarizeConversations',
    'alertOnConversationEnd',
    'alertOnLongConversation',
    'longConversationMessageLimit',
    'pauseAiOnLongConversation',
  ],
  businessHours: [
    'businessHoursEnabled',
    'businessHoursTimezone',
    'businessHoursMode',
    'businessHoursScheduleJson',
    'offHoursAction',
    'offHoursMessage',
    'offHoursCooldownMin',
  ],
  vision: ['enableImageReading', 'geminiVisionModel', 'imageAnalysisPrompt'],
  audio: [
    'enableAudioTranscription',
    'geminiAudioModel',
    'audioTranscriptionPrompt',
  ],
  antiBan: [
    'defaultMinDelaySec',
    'defaultMaxDelaySec',
    'defaultBatchSize',
    'defaultBatchPauseMin',
  ],
};

const DAY_LIST: Array<{ key: string; label: string; short: string }> = [
  { key: '1', label: 'Segunda-feira', short: 'Seg' },
  { key: '2', label: 'Terça-feira', short: 'Ter' },
  { key: '3', label: 'Quarta-feira', short: 'Qua' },
  { key: '4', label: 'Quinta-feira', short: 'Qui' },
  { key: '5', label: 'Sexta-feira', short: 'Sex' },
  { key: '6', label: 'Sábado', short: 'Sáb' },
  { key: '0', label: 'Domingo', short: 'Dom' },
];

const DEFAULT_SCHEDULE: WeeklyBusinessHours = {
  '0': { enabled: false, intervals: [] },
  '1': { enabled: true, intervals: [{ start: '08:00', end: '18:00' }] },
  '2': { enabled: true, intervals: [{ start: '08:00', end: '18:00' }] },
  '3': { enabled: true, intervals: [{ start: '08:00', end: '18:00' }] },
  '4': { enabled: true, intervals: [{ start: '08:00', end: '18:00' }] },
  '5': { enabled: true, intervals: [{ start: '08:00', end: '18:00' }] },
  '6': { enabled: false, intervals: [{ start: '09:00', end: '13:00' }] },
};

const TIMEZONE_OPTIONS = [
  { value: 'America/Sao_Paulo', label: 'Brasília / São Paulo (UTC-3)' },
  { value: 'America/Manaus', label: 'Manaus / Cuiabá (UTC-4)' },
  { value: 'America/Rio_Branco', label: 'Rio Branco / Acre (UTC-5)' },
  { value: 'America/Noronha', label: 'Fernando de Noronha (UTC-2)' },
  { value: 'Europe/Lisbon', label: 'Lisboa / Portugal' },
  { value: 'UTC', label: 'UTC (Horário Universal)' },
];

const OFF_HOURS_TEMPLATES = [
  {
    label: 'Horário Comercial',
    text: 'Olá {{primeiro_nome}}! No momento estamos fora do nosso horário de atendimento (Seg a Sex, das 08h às 18h). Sua mensagem foi registrada e retornaremos assim que o expediente iniciar!',
  },
  {
    label: 'Plantão / NOC',
    text: 'Olá {{primeiro_nome}}! Nosso atendimento regular está encerrado neste horário. Para emergências ou incidentes críticos, acione nosso plantão NOC pelo telefone/WhatsApp (11) 99999-0000 ou e-mail noc@suaempresa.com. Assuntos comuns serão respondidos no próximo dia útil.',
  },
  {
    label: 'Pausa / Almoço',
    text: 'Olá {{primeiro_nome}}! Estamos em pausa temporária agora e voltamos em breve. Pode deixar sua dúvida aqui que já te respondemos assim que retornarmos!',
  },
];

function parseOffHoursTemplatesSafe(raw?: string | null): OffHoursTemplate[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (t): t is OffHoursTemplate =>
          Boolean(
            t &&
              typeof t === 'object' &&
              typeof t.name === 'string' &&
              typeof t.text === 'string' &&
              t.name.trim() &&
              t.text.trim()
          )
      )
      .map((t, idx) => ({
        id: t.id || `tpl-${idx}`,
        name: t.name.trim(),
        text: t.text.trim(),
      }));
  } catch {
    return [];
  }
}

function parseScheduleSafe(raw?: string | null): WeeklyBusinessHours {
  if (!raw) return structuredClone(DEFAULT_SCHEDULE);
  try {
    const parsed = JSON.parse(raw) as WeeklyBusinessHours;
    const out: WeeklyBusinessHours = {};
    for (const d of DAY_LIST) {
      const item = parsed[d.key];
      out[d.key] = item
        ? {
            enabled: Boolean(item.enabled),
            intervals: Array.isArray(item.intervals) ? item.intervals : [],
          }
        : structuredClone(DEFAULT_SCHEDULE[d.key]);
    }
    return out;
  } catch {
    return structuredClone(DEFAULT_SCHEDULE);
  }
}

function normalizeVal(val: unknown): string {
  if (val === undefined || val === null) return '';
  if (typeof val === 'string') return val.trim();
  if (typeof val === 'boolean' || typeof val === 'number') return String(val);
  return JSON.stringify(val);
}

interface AccordionBlockProps {
  id: BlockId;
  icon: ReactNode;
  title: string;
  summary: string;
  badge?: ReactNode;
  isExpanded: boolean;
  isPinned: boolean;
  changedCount: number;
  isSaving: boolean;
  justSaved: boolean;
  onTogglePin: () => void;
  onMouseEnter: () => void;
  onMouseLeave: () => void;
  onFocusOrInteract: () => void;
  onSaveBlock: () => void;
  onResetBlock: () => void;
  children: ReactNode;
}

function SettingsAccordionBlock({
  icon,
  title,
  summary,
  badge,
  isExpanded,
  isPinned,
  changedCount,
  isSaving,
  justSaved,
  onTogglePin,
  onMouseEnter,
  onMouseLeave,
  onFocusOrInteract,
  onSaveBlock,
  onResetBlock,
  children,
}: AccordionBlockProps) {
  const isDirty = changedCount > 0;

  return (
    <div
      onMouseEnter={onMouseEnter}
      onMouseLeave={onMouseLeave}
      className={`overflow-hidden rounded-2xl border bg-slate-900/70 transition-colors ${
        isDirty
          ? 'border-amber-500/45 shadow-[0_0_0_1px_rgba(245,158,11,0.12)]'
          : isExpanded
            ? 'border-slate-700'
            : 'border-slate-800 hover:border-slate-700/80'
      }`}
    >
      {/* Cabeçalho Dropdown */}
      <button
        type="button"
        onClick={onTogglePin}
        aria-expanded={isExpanded}
        className="flex w-full items-center justify-between gap-4 px-5 py-4 text-left transition hover:bg-slate-800/35"
      >
        <div className="flex min-w-0 flex-1 items-center gap-3.5">
          <div
            className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border ${
              isDirty
                ? 'border-amber-500/40 bg-amber-500/10'
                : 'border-slate-800 bg-slate-950/80'
            }`}
          >
            {icon}
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-sm font-bold text-white sm:text-base">
                {title}
              </h3>
              {isDirty && (
                <span className="inline-flex items-center gap-1 rounded-full border border-amber-500/40 bg-amber-500/15 px-2 py-0.5 text-[10px] font-semibold text-amber-300">
                  ● {changedCount}{' '}
                  {changedCount === 1 ? 'alteração' : 'alterações'}
                </span>
              )}
              {justSaved && !isDirty && (
                <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-semibold text-emerald-300">
                  <CheckCircle2 className="h-3 w-3" />
                  Salvo
                </span>
              )}
            </div>
            <p className="mt-0.5 truncate text-xs text-slate-400">{summary}</p>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-2.5">
          {badge}
          <span
            title={
              isPinned
                ? 'Clique para recolher'
                : isExpanded
                  ? 'Clique para fixar aberto'
                  : 'Clique ou passe o mouse para expandir'
            }
            className={`flex h-7 w-7 items-center justify-center rounded-lg border border-slate-800 bg-slate-950/70 text-slate-400 transition-transform duration-200 ${
              isExpanded ? 'rotate-180 text-emerald-400' : ''
            }`}
          >
            <ChevronDown className="h-4 w-4" />
          </span>
        </div>
      </button>

      {/* Conteúdo Expansível */}
      {isExpanded && (
        <div
          onFocusCapture={onFocusOrInteract}
          onClickCapture={onFocusOrInteract}
          className="space-y-5 border-t border-slate-800/80 px-5 py-5 sm:px-6"
        >
          {children}

          {/* Rodapé com botão Salvar individual do bloco */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-800/80 pt-4">
            <div className="text-xs">
              {justSaved && !isDirty ? (
                <span className="inline-flex items-center gap-1.5 font-semibold text-emerald-400">
                  <CheckCircle2 className="h-4 w-4" />
                  Bloco salvo com sucesso!
                </span>
              ) : isDirty ? (
                <span className="font-medium text-amber-300">
                  {changedCount}{' '}
                  {changedCount === 1
                    ? 'configuração alterada'
                    : 'configurações alteradas'}{' '}
                  neste bloco (não salvo).
                </span>
              ) : (
                <span className="text-slate-500">
                  Nenhuma alteração pendente neste bloco.
                </span>
              )}
            </div>

            <div className="flex items-center gap-2">
              {isDirty && (
                <button
                  type="button"
                  disabled={isSaving}
                  onClick={onResetBlock}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-800/80 px-3 py-2 text-xs font-semibold text-slate-300 transition hover:bg-slate-700 disabled:opacity-50"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  Desfazer
                </button>
              )}
              <button
                type="button"
                disabled={isSaving || !isDirty}
                onClick={onSaveBlock}
                className={`inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-semibold transition disabled:cursor-not-allowed disabled:opacity-45 ${
                  isDirty
                    ? 'bg-emerald-500 text-slate-950 hover:bg-emerald-400'
                    : 'border border-slate-700 bg-slate-800 text-slate-400'
                }`}
              >
                <Save className="h-3.5 w-3.5" />
                {isSaving ? 'Salvando bloco...' : 'Salvar este bloco'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

interface Props {
  user?: AuthUser;
  theme?: 'dark' | 'light';
  onChangeTheme?: (next: 'dark' | 'light') => void;
}

export function SettingsPage({ user, theme = 'dark', onChangeTheme }: Props) {
  const isAdmin = Boolean(user?.isOwner || user?.role === 'ADMIN');
  const canUseVision = isAdmin || user?.permissions?.vision !== false;
  const canUseAudio = isAdmin || user?.permissions?.audio !== false;

  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [savedSettings, setSavedSettings] = useState<AppSettings | null>(null);
  const [aiHealth, setAiHealth] = useState<AiHealth | null>(null);
  const [businessHoursStatus, setBusinessHoursStatus] =
    useState<BusinessHoursStatus | null>(null);
  const [schedule, setSchedule] = useState<WeeklyBusinessHours>(() =>
    structuredClone(DEFAULT_SCHEDULE)
  );
  const [savedScheduleJson, setSavedScheduleJson] = useState<string>(() =>
    JSON.stringify(DEFAULT_SCHEDULE)
  );
  const [customTemplates, setCustomTemplates] = useState<OffHoursTemplate[]>(
    []
  );
  const [newTemplateName, setNewTemplateName] = useState('');
  const [savingTemplate, setSavingTemplate] = useState(false);
  const [templateNotice, setTemplateNotice] = useState<string | null>(null);
  const [geminiModels, setGeminiModels] = useState<string[]>([]);
  const [groqModels, setGroqModels] = useState<string[]>([]);

  // Estado de expansão estilo dropdown (clique fixa aberto; passar mouse expande suavemente)
  const [pinnedBlocks, setPinnedBlocks] = useState<Record<BlockId, boolean>>({
    provider: false,
    routing: false,
    style: false,
    behavior: false,
    businessHours: false,
    vision: false,
    audio: false,
    antiBan: false,
  });
  const [hoveredBlock, setHoveredBlock] = useState<BlockId | null>(null);
  const [hoverExpandEnabled, setHoverExpandEnabled] = useState(true);
  const hoverOpenTimerRef = useRef<number | null>(null);
  const hoverCloseTimerRef = useRef<number | null>(null);

  // Estado de salvamento individual e geral
  const [savingBlock, setSavingBlock] = useState<BlockId | null>(null);
  const [justSavedBlocks, setJustSavedBlocks] = useState<
    Partial<Record<BlockId, boolean>>
  >({});
  const [savingAll, setSavingAll] = useState(false);
  const [savedAllBanner, setSavedAllBanner] = useState(false);

  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{
    ok: boolean;
    reply?: string;
    error?: string;
  } | null>(null);
  const [testingVision, setTestingVision] = useState(false);
  const [visionTestResult, setVisionTestResult] = useState<{
    ok: boolean;
    description?: string;
    modelUsed?: string;
    error?: string;
  } | null>(null);
  const [testingAudio, setTestingAudio] = useState(false);
  const [audioTestResult, setAudioTestResult] = useState<{
    ok: boolean;
    transcript?: string;
    modelUsed?: string;
    error?: string;
  } | null>(null);

  const loadSettings = async () => {
    try {
      const data = await api.get<{
        settings: AppSettings;
        aiHealth: AiHealth;
        businessHoursStatus?: BusinessHoursStatus;
      }>('/settings');
      const parsedSchedule = parseScheduleSafe(
        data.settings.businessHoursScheduleJson
      );
      const canonicalScheduleJson = JSON.stringify(parsedSchedule);
      const normalizedSettings: AppSettings = {
        ...data.settings,
        businessHoursScheduleJson: canonicalScheduleJson,
      };
      setSettings(normalizedSettings);
      setSavedSettings(normalizedSettings);
      setAiHealth(data.aiHealth);
      setBusinessHoursStatus(data.businessHoursStatus || null);
      setSchedule(parsedSchedule);
      setSavedScheduleJson(canonicalScheduleJson);
      setCustomTemplates(
        parseOffHoursTemplatesSafe(data.settings.offHoursTemplatesJson)
      );
    } catch {
      // ignora
    }
  };

  const loadGeminiModels = async () => {
    try {
      const r = await api.get<{ models: string[] }>('/settings/gemini-models');
      setGeminiModels(r.models || []);
    } catch {
      // ignora
    }
  };

  const loadGroqModels = async () => {
    try {
      const r = await api.get<{ models: string[] }>('/settings/groq-models');
      setGroqModels(r.models || []);
    } catch {
      // ignora
    }
  };

  useEffect(() => {
    void loadSettings();
    void loadGeminiModels();
    void loadGroqModels();
    return () => {
      if (hoverOpenTimerRef.current) clearTimeout(hoverOpenTimerRef.current);
      if (hoverCloseTimerRef.current) clearTimeout(hoverCloseTimerRef.current);
    };
  }, []);

  // Contagem de alterações por bloco em tempo real
  const currentScheduleJson = useMemo(() => JSON.stringify(schedule), [schedule]);

  const blockChangedCounts = useMemo<Record<BlockId, number>>(() => {
    const counts: Record<BlockId, number> = {
      provider: 0,
      routing: 0,
      style: 0,
      behavior: 0,
      businessHours: 0,
      vision: 0,
      audio: 0,
      antiBan: 0,
    };
    if (!settings || !savedSettings) return counts;

    for (const blockId of ALL_BLOCK_IDS) {
      let changed = 0;
      for (const key of BLOCK_KEYS[blockId]) {
        if (key === 'businessHoursScheduleJson') {
          if (currentScheduleJson !== savedScheduleJson) {
            changed += 1;
          }
        } else if (normalizeVal(settings[key]) !== normalizeVal(savedSettings[key])) {
          changed += 1;
        }
      }
      counts[blockId] = changed;
    }
    return counts;
  }, [settings, savedSettings, currentScheduleJson, savedScheduleJson]);

  const dirtyBlocks = useMemo(
    () => ALL_BLOCK_IDS.filter((id) => blockChangedCounts[id] > 0),
    [blockChangedCounts]
  );

  const totalChangedFields = useMemo(
    () =>
      ALL_BLOCK_IDS.reduce((acc, id) => acc + blockChangedCounts[id], 0),
    [blockChangedCounts]
  );

  const buildPayloadForBlocks = (
    blockIds: BlockId[]
  ): Partial<AppSettings> => {
    if (!settings) return {};
    const payload: Record<string, unknown> = {};
    for (const blockId of blockIds) {
      for (const key of BLOCK_KEYS[blockId]) {
        if (key === 'businessHoursScheduleJson') {
          payload[key] = currentScheduleJson;
        } else {
          payload[key] = settings[key];
        }
      }
    }
    return payload as Partial<AppSettings>;
  };

  /**
   * Salva somente os campos pertencentes aos blocos informados,
   * preservando intactas as alterações não salvas nos demais blocos.
   */
  const persistBlocks = async (blockIds: BlockId[]): Promise<boolean> => {
    if (!settings || blockIds.length === 0) return false;
    const payload = buildPayloadForBlocks(blockIds);
    const res = await api.put<{
      settings: AppSettings;
      aiHealth: AiHealth;
      businessHoursStatus?: BusinessHoursStatus;
    }>('/settings', payload);

    const updatedFromServer = res.settings;
    const parsedServerSchedule = parseScheduleSafe(
      updatedFromServer.businessHoursScheduleJson
    );
    const canonicalServerScheduleJson = JSON.stringify(parsedServerSchedule);

    const keysUpdated = new Set<keyof AppSettings>();
    for (const id of blockIds) {
      for (const k of BLOCK_KEYS[id]) keysUpdated.add(k);
    }

    setSavedSettings((prev) => {
      const base = prev || updatedFromServer;
      const next: AppSettings = { ...base };
      for (const k of keysUpdated) {
        if (k === 'businessHoursScheduleJson') {
          next.businessHoursScheduleJson = canonicalServerScheduleJson;
        } else {
          (next as unknown as Record<string, unknown>)[k] =
            updatedFromServer[k];
        }
      }
      return next;
    });

    setSettings((prev) => {
      if (!prev) return updatedFromServer;
      const next: AppSettings = { ...prev };
      for (const k of keysUpdated) {
        if (k === 'businessHoursScheduleJson') {
          next.businessHoursScheduleJson = canonicalServerScheduleJson;
        } else {
          (next as unknown as Record<string, unknown>)[k] =
            updatedFromServer[k];
        }
      }
      return next;
    });

    if (blockIds.includes('businessHours')) {
      setSchedule(parsedServerSchedule);
      setSavedScheduleJson(canonicalServerScheduleJson);
    }

    setAiHealth(res.aiHealth);
    setBusinessHoursStatus(res.businessHoursStatus || null);

    if (blockIds.includes('provider')) {
      void loadGeminiModels();
      void loadGroqModels();
    }
    return true;
  };

  const handleSaveSingleBlock = async (blockId: BlockId) => {
    if (!settings || blockChangedCounts[blockId] === 0) return;
    setSavingBlock(blockId);
    try {
      await persistBlocks([blockId]);
      setJustSavedBlocks((prev) => ({ ...prev, [blockId]: true }));
      setTimeout(() => {
        setJustSavedBlocks((prev) => ({ ...prev, [blockId]: false }));
      }, 3000);
    } catch (err) {
      alert(
        err instanceof Error ? err.message : 'Erro ao salvar este bloco.'
      );
    } finally {
      setSavingBlock(null);
    }
  };

  const handleResetSingleBlock = (blockId: BlockId) => {
    if (!settings || !savedSettings) return;
    setSettings((prev) => {
      if (!prev) return prev;
      const next: AppSettings = { ...prev };
      for (const k of BLOCK_KEYS[blockId]) {
        (next as unknown as Record<string, unknown>)[k] = savedSettings[k];
      }
      return next;
    });
    if (blockId === 'businessHours') {
      setSchedule(parseScheduleSafe(savedScheduleJson));
    }
  };

  const handleSaveAll = async (e?: FormEvent) => {
    e?.preventDefault();
    if (!settings || dirtyBlocks.length === 0) return;
    setSavingAll(true);
    setSavedAllBanner(false);
    try {
      const blocksToSave = [...dirtyBlocks];
      await persistBlocks(blocksToSave);
      setSavedAllBanner(true);
      setTimeout(() => setSavedAllBanner(false), 3500);
    } catch (err) {
      alert(
        err instanceof Error ? err.message : 'Erro ao salvar configurações.'
      );
    } finally {
      setSavingAll(false);
    }
  };

  const persistCustomTemplatesOnly = async (
    nextList: OffHoursTemplate[]
  ): Promise<void> => {
    const serialized = JSON.stringify(nextList);
    const res = await api.put<{
      settings: AppSettings;
      aiHealth: AiHealth;
      businessHoursStatus?: BusinessHoursStatus;
    }>('/settings', { offHoursTemplatesJson: serialized });

    const serverJson = res.settings.offHoursTemplatesJson || serialized;
    setCustomTemplates(parseOffHoursTemplatesSafe(serverJson));
    setSavedSettings((prev) =>
      prev ? { ...prev, offHoursTemplatesJson: serverJson } : prev
    );
    setSettings((prev) =>
      prev ? { ...prev, offHoursTemplatesJson: serverJson } : prev
    );
  };

  const handleSaveCustomTemplate = async () => {
    if (!settings) return;
    const cleanName = newTemplateName.trim();
    const cleanText = (settings.offHoursMessage || '').trim();
    if (!cleanName) {
      alert('Informe um nome para salvar o modelo personalizado.');
      return;
    }
    if (!cleanText) {
      alert('Escreva o texto da mensagem antes de salvar o modelo.');
      return;
    }

    setSavingTemplate(true);
    setTemplateNotice(null);
    try {
      const existingIdx = customTemplates.findIndex(
        (t) => t.name.toLowerCase() === cleanName.toLowerCase()
      );
      const nextList: OffHoursTemplate[] =
        existingIdx >= 0
          ? customTemplates.map((t, i) =>
              i === existingIdx ? { ...t, name: cleanName, text: cleanText } : t
            )
          : [
              ...customTemplates,
              {
                id: `tpl-${Date.now()}`,
                name: cleanName,
                text: cleanText,
              },
            ];
      await persistCustomTemplatesOnly(nextList);
      setNewTemplateName('');
      setTemplateNotice(
        existingIdx >= 0
          ? `Modelo "${cleanName}" atualizado na sua conta!`
          : `Modelo "${cleanName}" salvo na sua conta!`
      );
      setTimeout(() => setTemplateNotice(null), 3500);
    } catch (err) {
      alert(
        err instanceof Error
          ? err.message
          : 'Erro ao salvar modelo personalizado.'
      );
    } finally {
      setSavingTemplate(false);
    }
  };

  const handleDeleteCustomTemplate = async (tpl: OffHoursTemplate) => {
    if (!confirm(`Excluir seu modelo salvo "${tpl.name}"?`)) return;
    setSavingTemplate(true);
    try {
      const nextList = customTemplates.filter((t) => t.id !== tpl.id);
      await persistCustomTemplatesOnly(nextList);
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Erro ao excluir modelo.');
    } finally {
      setSavingTemplate(false);
    }
  };

  const applySchedulePreset = (preset: 'commercial' | 'lunch' | 'saturday') => {
    const next: WeeklyBusinessHours = structuredClone(DEFAULT_SCHEDULE);
    const workDays =
      preset === 'saturday'
        ? ['1', '2', '3', '4', '5', '6']
        : ['1', '2', '3', '4', '5'];
    for (const d of DAY_LIST) {
      if (workDays.includes(d.key)) {
        next[d.key] = {
          enabled: true,
          intervals:
            preset === 'lunch'
              ? [
                  { start: '08:00', end: '12:00' },
                  { start: '13:30', end: '18:00' },
                ]
              : preset === 'saturday' && d.key === '6'
                ? [{ start: '09:00', end: '13:00' }]
                : [{ start: '08:00', end: '18:00' }],
        };
      } else {
        next[d.key] = { enabled: false, intervals: [] };
      }
    }
    setSchedule(next);
  };

  const toggleDayEnabled = (dayKey: string) => {
    setSchedule((prev) => {
      const cur = prev[dayKey] || { enabled: false, intervals: [] };
      const nextEnabled = !cur.enabled;
      return {
        ...prev,
        [dayKey]: {
          enabled: nextEnabled,
          intervals:
            nextEnabled && cur.intervals.length === 0
              ? [{ start: '08:00', end: '18:00' }]
              : cur.intervals,
        },
      };
    });
  };

  const updateDayInterval = (
    dayKey: string,
    index: number,
    field: 'start' | 'end',
    value: string
  ) => {
    setSchedule((prev) => {
      const cur = prev[dayKey] || { enabled: true, intervals: [] };
      const nextIntervals = cur.intervals.map((iv, idx) =>
        idx === index ? { ...iv, [field]: value } : iv
      );
      return { ...prev, [dayKey]: { ...cur, intervals: nextIntervals } };
    });
  };

  const addDayInterval = (dayKey: string) => {
    setSchedule((prev) => {
      const cur = prev[dayKey] || { enabled: true, intervals: [] };
      if (cur.intervals.length >= 4) return prev;
      return {
        ...prev,
        [dayKey]: {
          enabled: true,
          intervals: [...cur.intervals, { start: '13:30', end: '18:00' }],
        },
      };
    });
  };

  const removeDayInterval = (dayKey: string, index: number) => {
    setSchedule((prev) => {
      const cur = prev[dayKey] || { enabled: true, intervals: [] };
      const nextIntervals = cur.intervals.filter((_, idx) => idx !== index);
      return {
        ...prev,
        [dayKey]: {
          enabled: nextIntervals.length > 0 ? cur.enabled : false,
          intervals: nextIntervals,
        },
      };
    });
  };

  const handleTestAi = async () => {
    setTesting(true);
    setTestResult(null);
    try {
      if (blockChangedCounts.provider > 0) {
        await persistBlocks(['provider']);
      }
      const res = await api.post<{
        ok: boolean;
        reply?: string;
        error?: string;
      }>('/settings/test-ai');
      setTestResult(res);
      if (res.ok) {
        void loadSettings();
        void loadGroqModels();
      }
    } catch (err) {
      setTestResult({
        ok: false,
        error: err instanceof Error ? err.message : 'Erro ao testar IA.',
      });
    } finally {
      setTesting(false);
    }
  };

  const handleTestVision = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setTestingVision(true);
    setVisionTestResult(null);
    const formData = new FormData();
    formData.append('image', file);
    try {
      if (blockChangedCounts.vision > 0) {
        await persistBlocks(['vision']);
      }
      const res = await api.post<{
        ok: boolean;
        description?: string;
        modelUsed?: string;
        error?: string;
      }>('/settings/test-vision', formData);
      setVisionTestResult(res);
    } catch (err) {
      setVisionTestResult({
        ok: false,
        error:
          err instanceof Error
            ? err.message
            : 'Erro ao testar leitura de imagem.',
      });
    } finally {
      setTestingVision(false);
      e.target.value = '';
    }
  };

  const handleTestAudio = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setTestingAudio(true);
    setAudioTestResult(null);
    const formData = new FormData();
    formData.append('audio', file);
    try {
      if (blockChangedCounts.audio > 0) {
        await persistBlocks(['audio']);
      }
      const res = await api.post<{
        ok: boolean;
        transcript?: string;
        modelUsed?: string;
        error?: string;
      }>('/settings/test-audio', formData);
      setAudioTestResult(res);
    } catch (err) {
      setAudioTestResult({
        ok: false,
        error:
          err instanceof Error
            ? err.message
            : 'Erro ao testar transcrição de áudio.',
      });
    } finally {
      setTestingAudio(false);
      e.target.value = '';
    }
  };

  // Controle suave de hover + clique dos dropdowns
  const handleTogglePin = (id: BlockId) => {
    if (hoverOpenTimerRef.current) clearTimeout(hoverOpenTimerRef.current);
    if (hoverCloseTimerRef.current) clearTimeout(hoverCloseTimerRef.current);
    setPinnedBlocks((prev) => {
      const nextPinned = !prev[id];
      if (!nextPinned && hoveredBlock === id) {
        setHoveredBlock(null);
      }
      return { ...prev, [id]: nextPinned };
    });
  };

  const handleCardMouseEnter = (id: BlockId) => {
    if (!hoverExpandEnabled) return;
    if (hoverCloseTimerRef.current) {
      clearTimeout(hoverCloseTimerRef.current);
      hoverCloseTimerRef.current = null;
    }
    if (hoverOpenTimerRef.current) {
      clearTimeout(hoverOpenTimerRef.current);
    }
    hoverOpenTimerRef.current = window.setTimeout(() => {
      setHoveredBlock(id);
    }, 120);
  };

  const handleCardMouseLeave = (id: BlockId) => {
    if (hoverOpenTimerRef.current) {
      clearTimeout(hoverOpenTimerRef.current);
      hoverOpenTimerRef.current = null;
    }
    if (hoveredBlock === id) {
      hoverCloseTimerRef.current = window.setTimeout(() => {
        setHoveredBlock((cur) => (cur === id ? null : cur));
      }, 220);
    }
  };

  const handleBlockInteract = (id: BlockId) => {
    // Se o usuário clicar/digitar dentro do bloco aberto por hover, fixa aberto para não fechar ao mover o mouse
    if (!pinnedBlocks[id]) {
      setPinnedBlocks((prev) => ({ ...prev, [id]: true }));
    }
  };

  const isAnyExpanded = ALL_BLOCK_IDS.some(
    (id) => pinnedBlocks[id] || hoveredBlock === id
  );

  const handleExpandAll = () => {
    const next = {} as Record<BlockId, boolean>;
    for (const id of ALL_BLOCK_IDS) next[id] = true;
    setPinnedBlocks(next);
  };

  const handleCollapseAll = () => {
    const next = {} as Record<BlockId, boolean>;
    for (const id of ALL_BLOCK_IDS) next[id] = false;
    setPinnedBlocks(next);
    setHoveredBlock(null);
  };

  if (!settings) {
    return (
      <div className="p-8 text-center text-sm text-slate-400">
        Carregando configurações...
      </div>
    );
  }

  // Resumos dinâmicos para cada bloco fechado
  const providerSummary =
    settings.aiProvider === 'gemini'
      ? `Google Gemini • Modelo: ${settings.geminiModel || 'não definido'} • Chave: ${settings.geminiApiKey ? 'configurada' : 'pendente'} • Limite: ${settings.dailyAiRequestLimit || 250}/dia`
      : settings.aiProvider === 'groq'
        ? `Groq API (Free Tier) • Modelo: ${settings.groqModel || 'openai/gpt-oss-120b'} • Chave: ${settings.groqApiKey ? 'configurada' : 'pendente'} • Limite: ${settings.dailyAiRequestLimit || 250}/dia`
        : `Ollama Local • ${settings.ollamaModel || 'llama3.2'} (${settings.ollamaBaseUrl}) • Limite: ${settings.dailyAiRequestLimit || 250}/dia`;

  const mainProviderLabel =
    settings.aiProvider === 'ollama'
      ? 'Ollama'
      : settings.aiProvider === 'groq'
        ? 'Groq'
        : 'Gemini';
  const hasGeminiConfigured = Boolean((settings.geminiApiKey || '').trim());
  const hasGroqConfigured = Boolean((settings.groqApiKey || '').trim());
  const hasOllamaConfigured = Boolean(
    (settings.ollamaBaseUrl || '').trim() && (settings.ollamaModel || '').trim()
  );
  const configuredProviderNames = [
    hasGeminiConfigured ? 'Gemini' : null,
    hasGroqConfigured ? 'Groq' : null,
    hasOllamaConfigured ? 'Ollama' : null,
  ].filter(Boolean) as string[];
  const hasMultipleProvidersConfigured = configuredProviderNames.length >= 2;

  const routingRows: Array<{
    key:
      | 'aiProviderChat'
      | 'aiProviderCampaign'
      | 'aiProviderTraining'
      | 'aiProviderSummary'
      | 'aiProviderVision';
    label: string;
    description: string;
  }> = [
    {
      key: 'aiProviderChat',
      label: 'Respostas no WhatsApp (Atendimento)',
      description: 'Atendimento automático e botão manual "Responder com IA".',
    },
    {
      key: 'aiProviderCampaign',
      label: 'Campanhas Anti-Ban (Variação IA)',
      description: 'Reescrita natural de mensagens para evitar disparos idênticos.',
    },
    {
      key: 'aiProviderTraining',
      label: 'Treinamento, Simulador & Categorizador',
      description: 'Chat simulador, análise de conversas e categorização automática.',
    },
    {
      key: 'aiProviderSummary',
      label: 'Resumos (Conversas & Diário)',
      description: 'Resumo executivo por atendimento e resumo diário do Dashboard.',
    },
    {
      key: 'aiProviderVision',
      label: 'Leitura de Imagens (Visão IA)',
      description:
        'Análise de comprovantes, prints e fotos (Gemini, Groq Qwen 3.8 ou Ollama multimodal).',
    },
  ];

  const customRouteCount = routingRows.filter(
    (r) => (settings[r.key] || 'DEFAULT') !== 'DEFAULT'
  ).length;

  const routingSummary = `${
    settings.aiAutoFallback
      ? 'Fallback automático ATIVO (Gemini ↔ Groq ↔ Ollama)'
      : 'Fallback automático desativado'
  } • ${
    customRouteCount > 0
      ? `${customRouteCount} função(ões) personalizada(s)`
      : `Todas as funções no Padrão (${mainProviderLabel})`
  }`;

  const toneLabel =
    RESPONSE_TONE_OPTIONS.find((o) => o.value === settings.responseTone)
      ?.label || 'Consultivo';
  const flexLabel =
    TRAINING_FLEXIBILITY_OPTIONS.find(
      (o) => o.value === settings.trainingFlexibility
    )?.label || 'Equilibrada';
  const lengthLabel =
    RESPONSE_LENGTH_OPTIONS.find((o) => o.value === settings.responseLength)
      ?.label || 'Médio';
  const emojiLabel =
    EMOJI_STYLE_OPTIONS.find((o) => o.value === settings.emojiStyle)?.label ||
    'Leve';
  const styleSummary = `Tom: ${toneLabel} • Flexibilidade: ${flexLabel} • Tamanho: ${lengthLabel} • Emojis: ${emojiLabel}`;

  const behaviorSummary = [
    `Pausa manual: ${settings.autoPauseOnManualSend ? 'Ativa' : 'Inativa'}`,
    `Resumo IA: ${settings.autoSummarizeConversations ? 'Ativo' : 'Inativo'}`,
    settings.alertOnConversationEnd ? 'Alerta fim de conversa: Ativo' : null,
    settings.alertOnLongConversation
      ? `Alerta conversa longa: ≥ ${settings.longConversationMessageLimit || 20} msgs${settings.pauseAiOnLongConversation ? ' (pausa IA)' : ''}`
      : null,
  ]
    .filter(Boolean)
    .join(' • ');

  const activeDaysCount = DAY_LIST.filter(
    (d) => schedule[d.key]?.enabled
  ).length;
  const businessHoursSummary = !settings.businessHoursEnabled
    ? 'Funcionamento 24/7 — IA responde em qualquer dia e horário'
    : `${settings.businessHoursMode === 'INVERSE_AFTER_HOURS' ? 'Atendimento Inverso' : 'Horário Comercial'} • ${activeDaysCount} dia(s) configurado(s) • Ação fora: ${settings.offHoursAction === 'SEND_MESSAGE' ? 'Mensagem específica' : 'Pausa silenciosa'}`;

  const visionSummary = !canUseVision
    ? 'Módulo bloqueado pelo administrador para esta conta'
    : settings.enableImageReading
      ? `Ativado • Modelo: ${settings.geminiVisionModel || 'Padrão principal'}`
      : 'Desativado — ative para ler comprovantes Pix, fotos e prints automaticamente';

  const audioSummary = !canUseAudio
    ? 'Módulo bloqueado pelo administrador para esta conta'
    : settings.enableAudioTranscription
      ? `Ativado • Modelo: ${settings.geminiAudioModel || 'Padrão principal'}`
      : 'Desativado — ative para transcrever e entender mensagens de voz automaticamente';

  const antiBanSummary = `Intervalo ${settings.defaultMinDelaySec}s–${settings.defaultMaxDelaySec}s • Lote de ${settings.defaultBatchSize} msgs • Pausa de ${settings.defaultBatchPauseMin} min`;

  return (
    <div className="mx-auto max-w-4xl space-y-5 pb-24">
      {/* Cabeçalho da página + Controles de visualização */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h2 className="text-2xl font-bold tracking-tight text-white">
            Configurações de IA &amp; Automação
          </h2>
          <p className="text-sm text-slate-400">
            Passe o mouse ou clique em cada bloco para expandir e salvar individualmente — ou salve tudo ao final.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => {
              setHoverExpandEnabled((v) => {
                if (v) setHoveredBlock(null);
                return !v;
              });
            }}
            className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-semibold transition ${
              hoverExpandEnabled
                ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300'
                : 'border-slate-700 bg-slate-900 text-slate-400 hover:text-white'
            }`}
            title="Expandir blocos automaticamente ao passar o mouse"
          >
            <MousePointerClick className="h-3.5 w-3.5" />
            Expandir ao passar mouse: {hoverExpandEnabled ? 'Sim' : 'Não'}
          </button>

          <button
            type="button"
            onClick={isAnyExpanded ? handleCollapseAll : handleExpandAll}
            className="rounded-xl border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-semibold text-slate-300 transition hover:bg-slate-800 hover:text-white"
          >
            {isAnyExpanded ? 'Recolher todos' : 'Expandir todos'}
          </button>
        </div>
      </div>

      {/* Card Aparência & Tema da Aplicação (salvo direto na conta do usuário) */}
      {onChangeTheme && (
        <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-5">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-start gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-slate-800 bg-slate-950/80 text-amber-400">
                {theme === 'light' ? (
                  <Sun className="h-5 w-5" />
                ) : (
                  <Moon className="h-5 w-5 text-emerald-400" />
                )}
              </div>
              <div>
                <h3 className="text-sm font-bold text-white sm:text-base">
                  Aparência &amp; Tema da Aplicação
                </h3>
                <p className="text-xs text-slate-400">
                  Escolha entre o tema escuro ou claro. Sua preferência é salva automaticamente na sua conta e sincronizada em todos os dispositivos.
                </p>
              </div>
            </div>
            <span className="self-start rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1 text-[11px] font-semibold text-emerald-300 sm:self-center">
              Ativo: {theme === 'light' ? 'Tema Claro' : 'Tema Escuro'}
            </span>
          </div>

          <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
            <button
              type="button"
              onClick={() => onChangeTheme('dark')}
              className={`flex items-center gap-3.5 rounded-xl border p-3.5 text-left transition ${
                theme === 'dark'
                  ? 'border-emerald-500 bg-emerald-500/10 ring-1 ring-emerald-500/30'
                  : 'border-slate-800 bg-slate-950/60 hover:border-slate-700'
              }`}
            >
              <div className="flex h-11 w-14 shrink-0 flex-col justify-between rounded-lg border border-slate-700 bg-[#020617] p-1.5">
                <div className="h-1.5 w-8 rounded-full bg-emerald-400" />
                <div className="space-y-1">
                  <div className="h-1 w-full rounded-full bg-slate-700" />
                  <div className="h-1 w-2/3 rounded-full bg-slate-800" />
                </div>
              </div>
              <div className="min-w-0 flex-1">
                <p className="flex items-center gap-1.5 text-sm font-bold text-white">
                  <Moon className="h-4 w-4 text-emerald-400" />
                  Tema Escuro
                </p>
                <p className="mt-0.5 text-[11px] text-slate-400">
                  Conforto visual em ambientes com pouca luz.
                </p>
              </div>
              {theme === 'dark' && (
                <CheckCircle2 className="h-5 w-5 shrink-0 text-emerald-400" />
              )}
            </button>

            <button
              type="button"
              onClick={() => onChangeTheme('light')}
              className={`flex items-center gap-3.5 rounded-xl border p-3.5 text-left transition ${
                theme === 'light'
                  ? 'border-amber-500 bg-amber-500/10 ring-1 ring-amber-500/30'
                  : 'border-slate-800 bg-slate-950/60 hover:border-slate-700'
              }`}
            >
              <div className="flex h-11 w-14 shrink-0 flex-col justify-between rounded-lg border border-slate-300 bg-[#f1f5f9] p-1.5">
                <div className="h-1.5 w-8 rounded-full bg-emerald-500" />
                <div className="space-y-1">
                  <div className="h-1 w-full rounded-full bg-slate-300" />
                  <div className="h-1 w-2/3 rounded-full bg-slate-200" />
                </div>
              </div>
              <div className="min-w-0 flex-1">
                <p className="flex items-center gap-1.5 text-sm font-bold text-white">
                  <Sun className="h-4 w-4 text-amber-400" />
                  Tema Claro
                </p>
                <p className="mt-0.5 text-[11px] text-slate-400">
                  Interface clara e limpa para uso diurno intenso.
                </p>
              </div>
              {theme === 'light' && (
                <CheckCircle2 className="h-5 w-5 shrink-0 text-amber-400" />
              )}
            </button>
          </div>
        </div>
      )}

      <form onSubmit={handleSaveAll} className="space-y-3.5">
        {/* 1. Provedor de IA */}
        <SettingsAccordionBlock
          id="provider"
          icon={<Cpu className="h-5 w-5 text-emerald-400" />}
          title="Provedor de Inteligência Artificial"
          summary={providerSummary}
          badge={
            aiHealth ? (
              <span
                className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                  aiHealth.ready
                    ? 'bg-emerald-500/15 text-emerald-300'
                    : 'bg-amber-500/15 text-amber-300'
                }`}
              >
                {aiHealth.ready ? 'Motor Pronto' : 'Atenção'}
              </span>
            ) : undefined
          }
          isExpanded={pinnedBlocks.provider || hoveredBlock === 'provider'}
          isPinned={pinnedBlocks.provider}
          changedCount={blockChangedCounts.provider}
          isSaving={savingBlock === 'provider' || savingAll}
          justSaved={Boolean(justSavedBlocks.provider)}
          onTogglePin={() => handleTogglePin('provider')}
          onMouseEnter={() => handleCardMouseEnter('provider')}
          onMouseLeave={() => handleCardMouseLeave('provider')}
          onFocusOrInteract={() => handleBlockInteract('provider')}
          onSaveBlock={() => void handleSaveSingleBlock('provider')}
          onResetBlock={() => handleResetSingleBlock('provider')}
        >
          <div className="grid gap-3 sm:grid-cols-3">
            <button
              type="button"
              onClick={() => setSettings({ ...settings, aiProvider: 'gemini' })}
              className={`rounded-xl border p-4 text-left transition ${
                settings.aiProvider === 'gemini'
                  ? 'border-emerald-500 bg-emerald-500/10'
                  : 'border-slate-800 bg-slate-950/60 hover:border-slate-700'
              }`}
            >
              <div className="flex items-center gap-2 font-semibold text-white">
                <Sparkles className="h-4 w-4 text-emerald-400" />
                Google Gemini (Free)
              </div>
              <p className="mt-1 text-xs text-slate-400">
                Gratuito via Google AI Studio. Excelente em português, visão e transcrição de áudio.
              </p>
            </button>

            <button
              type="button"
              onClick={() => setSettings({ ...settings, aiProvider: 'groq' })}
              className={`rounded-xl border p-4 text-left transition ${
                settings.aiProvider === 'groq'
                  ? 'border-amber-500 bg-amber-500/10'
                  : 'border-slate-800 bg-slate-950/60 hover:border-slate-700'
              }`}
            >
              <div className="flex items-center gap-2 font-semibold text-white">
                <Zap className="h-4 w-4 text-amber-400" />
                Groq API (Ultrarrápido)
              </div>
              <p className="mt-1 text-xs text-slate-400">
                Gratuito na nuvem (GPT-OSS 120B / Qwen 3.8 ultrarrápidos). Inteligente, instantâneo e 24/7 sem usar seu PC.
              </p>
            </button>

            <button
              type="button"
              onClick={() => setSettings({ ...settings, aiProvider: 'ollama' })}
              className={`rounded-xl border p-4 text-left transition ${
                settings.aiProvider === 'ollama'
                  ? 'border-sky-500 bg-sky-500/10'
                  : 'border-slate-800 bg-slate-950/60 hover:border-slate-700'
              }`}
            >
              <div className="flex items-center gap-2 font-semibold text-white">
                <Terminal className="h-4 w-4 text-sky-400" />
                Ollama (100% Local)
              </div>
              <p className="mt-1 text-xs text-slate-400">
                Roda modelos open-source (Llama 3.2, Qwen 2.5, Gemma) na sua própria máquina com privacidade total.
              </p>
            </button>
          </div>

          {settings.aiProvider === 'gemini' ? (
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <div className="mb-1 flex items-center justify-between gap-2">
                  <label className="text-xs font-medium text-slate-400">
                    Gemini API Key (Google AI Studio)
                  </label>
                  <a
                    href="https://aistudio.google.com/apikey"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-400 hover:text-emerald-300"
                  >
                    Obter chave grátis
                    <ExternalLink className="h-3 w-3" />
                  </a>
                </div>
                <input
                  type="password"
                  value={settings.geminiApiKey}
                  onChange={(e) =>
                    setSettings({ ...settings, geminiApiKey: e.target.value })
                  }
                  placeholder="AIza..."
                  className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3.5 py-2.5 text-sm text-white"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-400">
                  Modelo Gemini
                </label>
                <input
                  list="gemini-models-list"
                  value={settings.geminiModel}
                  onChange={(e) =>
                    setSettings({ ...settings, geminiModel: e.target.value })
                  }
                  placeholder="gemini-2.5-flash"
                  className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3.5 py-2.5 text-sm text-white"
                />
                <datalist id="gemini-models-list">
                  {geminiModels.map((m) => (
                    <option key={m} value={m} />
                  ))}
                </datalist>
                {geminiModels.length > 0 && (
                  <div className="mt-1.5 flex flex-wrap gap-1">
                    {geminiModels
                      .filter((m) => m.includes('flash') || m.includes('lite'))
                      .slice(0, 4)
                      .map((m) => (
                        <button
                          key={m}
                          type="button"
                          onClick={() =>
                            setSettings({ ...settings, geminiModel: m })
                          }
                          className={`rounded-md px-2 py-0.5 text-[10px] font-medium transition ${
                            settings.geminiModel === m
                              ? 'bg-emerald-500/20 text-emerald-300'
                              : 'bg-slate-800 text-slate-400 hover:text-white'
                          }`}
                        >
                          {m}
                        </button>
                      ))}
                  </div>
                )}
              </div>
            </div>
          ) : settings.aiProvider === 'groq' ? (
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <div className="mb-1 flex items-center justify-between gap-2">
                  <label className="text-xs font-medium text-slate-400">
                    Groq API Key (Console Groq — Grátis)
                  </label>
                  <a
                    href="https://console.groq.com/keys"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-[11px] font-semibold text-amber-400 hover:text-amber-300"
                  >
                    Obter chave grátis
                    <ExternalLink className="h-3 w-3" />
                  </a>
                </div>
                <input
                  type="password"
                  value={settings.groqApiKey || ''}
                  onChange={(e) =>
                    setSettings({ ...settings, groqApiKey: e.target.value })
                  }
                  placeholder="gsk_..."
                  className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3.5 py-2.5 text-sm text-white"
                />
                <p className="mt-1 text-[11px] text-slate-500">
                  Login com conta Google ou GitHub, sem cartão de crédito.
                </p>
              </div>
              <div>
                <div className="mb-1 flex items-center justify-between gap-2">
                  <label className="text-xs font-medium text-slate-400">
                    Modelo Groq
                  </label>
                  <button
                    type="button"
                    onClick={() => void loadGroqModels()}
                    className="text-[11px] font-semibold text-amber-400 hover:text-amber-300"
                  >
                    Atualizar lista da conta
                  </button>
                </div>
                <input
                  list="groq-models-list"
                  value={settings.groqModel || 'openai/gpt-oss-120b'}
                  onChange={(e) =>
                    setSettings({ ...settings, groqModel: e.target.value })
                  }
                  placeholder="openai/gpt-oss-120b"
                  className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3.5 py-2.5 text-sm text-white"
                />
                <datalist id="groq-models-list">
                  {Array.from(
                    new Set([
                      ...groqModels,
                      'openai/gpt-oss-120b',
                      'qwen/qwen-3.8-27b',
                      'openai/gpt-oss-20b',
                    ])
                  ).map((m) => (
                    <option key={m} value={m} />
                  ))}
                </datalist>
                <div className="mt-1.5 flex flex-wrap gap-1">
                  {(groqModels.length > 0
                    ? groqModels.slice(0, 6).map((id) => ({ id, label: id }))
                    : [
                        {
                          id: 'openai/gpt-oss-120b',
                          label: 'openai/gpt-oss-120b (Recomendado)',
                        },
                        {
                          id: 'qwen/qwen-3.8-27b',
                          label: 'qwen/qwen-3.8-27b (Visão+Texto)',
                        },
                        {
                          id: 'openai/gpt-oss-20b',
                          label: 'openai/gpt-oss-20b (Rápido)',
                        },
                      ]
                  ).map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() =>
                        setSettings({ ...settings, groqModel: m.id })
                      }
                      className={`rounded-md px-2 py-0.5 text-[10px] font-medium transition ${
                        (settings.groqModel || 'openai/gpt-oss-120b') === m.id
                          ? 'bg-amber-500/20 text-amber-300'
                          : 'bg-slate-800 text-slate-400 hover:text-white'
                      }`}
                    >
                      {m.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          ) : (
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-400">
                  URL do Ollama Local
                </label>
                <input
                  value={settings.ollamaBaseUrl}
                  onChange={(e) =>
                    setSettings({ ...settings, ollamaBaseUrl: e.target.value })
                  }
                  placeholder="http://localhost:11434"
                  className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3.5 py-2.5 text-sm text-white"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-400">
                  Modelo Instalado no Ollama
                </label>
                <input
                  value={settings.ollamaModel}
                  onChange={(e) =>
                    setSettings({ ...settings, ollamaModel: e.target.value })
                  }
                  placeholder="llama3.2"
                  className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3.5 py-2.5 text-sm text-white"
                />
              </div>
            </div>
          )}

          {aiHealth && (
            <p className="text-xs text-slate-400">{aiHealth.details}</p>
          )}

          <div className="max-w-xs">
            <label className="mb-1 block text-xs font-medium text-slate-400">
              Limite Diário de Referência (barra lateral de uso da IA)
            </label>
            <input
              type="number"
              min={10}
              value={settings.dailyAiRequestLimit || 250}
              onChange={(e) =>
                setSettings({
                  ...settings,
                  dailyAiRequestLimit: Number(e.target.value),
                })
              }
              className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3.5 py-2 text-sm text-white"
            />
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={handleTestAi}
              disabled={testing}
              className="inline-flex items-center gap-2 rounded-xl border border-slate-700 bg-slate-800 px-3.5 py-2 text-xs font-semibold text-slate-200 hover:bg-slate-700 disabled:opacity-50"
            >
              <FlaskConical className="h-3.5 w-3.5" />
              {testing ? 'Testando motor...' : 'Testar Conexão com IA'}
            </button>
            {testResult && (
              <span
                className={`text-xs ${
                  testResult.ok ? 'text-emerald-300' : 'text-rose-300'
                }`}
              >
                {testResult.ok
                  ? `✓ Resposta: "${testResult.reply}"`
                  : `✗ ${testResult.error}`}
              </span>
            )}
          </div>
        </SettingsAccordionBlock>

        {/* 2. Distribuição de IAs por Função & Fallback Automático */}
        <SettingsAccordionBlock
          id="routing"
          icon={<Shuffle className="h-5 w-5 text-sky-400" />}
          title="Distribuição de IAs por Função & Fallback Automático"
          summary={routingSummary}
          badge={
            settings.aiAutoFallback ? (
              <span className="rounded-full bg-emerald-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-300">
                Fallback Ativo
              </span>
            ) : customRouteCount > 0 ? (
              <span className="rounded-full bg-sky-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-sky-300">
                Personalizado
              </span>
            ) : (
              <span className="hidden rounded-full bg-slate-800 px-2.5 py-0.5 text-[11px] font-semibold text-slate-400 sm:inline-block">
                Padrão
              </span>
            )
          }
          isExpanded={pinnedBlocks.routing || hoveredBlock === 'routing'}
          isPinned={pinnedBlocks.routing}
          changedCount={blockChangedCounts.routing}
          isSaving={savingBlock === 'routing' || savingAll}
          justSaved={Boolean(justSavedBlocks.routing)}
          onTogglePin={() => handleTogglePin('routing')}
          onMouseEnter={() => handleCardMouseEnter('routing')}
          onMouseLeave={() => handleCardMouseLeave('routing')}
          onFocusOrInteract={() => handleBlockInteract('routing')}
          onSaveBlock={() => void handleSaveSingleBlock('routing')}
          onResetBlock={() => handleResetSingleBlock('routing')}
        >
          {/* Toggle de Fallback / Balanceamento Automático */}
          <div
            className={`rounded-xl border p-4 transition ${
              settings.aiAutoFallback
                ? 'border-emerald-500/40 bg-emerald-500/5'
                : 'border-slate-800 bg-slate-950/60'
            }`}
          >
            <label className="flex cursor-pointer items-start gap-3 text-sm">
              <input
                type="checkbox"
                checked={Boolean(settings.aiAutoFallback)}
                onChange={(e) =>
                  setSettings({
                    ...settings,
                    aiAutoFallback: e.target.checked,
                  })
                }
                className="mt-1 accent-emerald-500"
              />
              <div className="flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <p className="font-semibold text-white">
                    Ativar Balanceamento / Fallback Automático (Gemini ↔ Groq ↔ Ollama)
                  </p>
                  <span
                    className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                      hasMultipleProvidersConfigured
                        ? 'bg-emerald-500/15 text-emerald-300'
                        : 'bg-amber-500/15 text-amber-300'
                    }`}
                  >
                    {hasMultipleProvidersConfigured
                      ? `${configuredProviderNames.join(' + ')} configurados`
                      : 'Configure ao menos 2 IAs acima'}
                  </span>
                </div>
                <p className="mt-1 text-xs leading-relaxed text-slate-400">
                  Se a IA escolhida para uma função falhar (ex.: limite/cota <code>429</code>/<code>503</code> no Gemini ou Groq, ou PC/túnel do Ollama desligado), o ZapFlow AI alterna automaticamente para a próxima IA configurada sem deixar o cliente sem resposta.
                </p>
              </div>
            </label>
          </div>

          {/* Atalhos rápidos de distribuição */}
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[11px] font-semibold text-slate-400">
              Combinações rápidas:
            </span>
            <button
              type="button"
              onClick={() =>
                setSettings({
                  ...settings,
                  aiProviderChat: 'DEFAULT',
                  aiProviderCampaign: 'DEFAULT',
                  aiProviderTraining: 'DEFAULT',
                  aiProviderSummary: 'DEFAULT',
                  aiProviderVision: 'DEFAULT',
                })
              }
              className="rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1 text-[11px] font-semibold text-slate-200 hover:bg-slate-700"
            >
              Tudo no Padrão ({mainProviderLabel})
            </button>
            <button
              type="button"
              onClick={() =>
                setSettings({
                  ...settings,
                  aiAutoFallback: true,
                  aiProviderChat: 'groq',
                  aiProviderCampaign: 'groq',
                  aiProviderTraining: 'gemini',
                  aiProviderSummary: 'groq',
                  aiProviderVision: 'gemini',
                })
              }
              className="rounded-lg border border-amber-500/35 bg-amber-500/10 px-2.5 py-1 text-[11px] font-semibold text-amber-200 hover:bg-amber-500/20"
            >
              Nuvem Dupla: Groq no Chat/Resumos + Gemini em Treino/Visão
            </button>
            <button
              type="button"
              onClick={() =>
                setSettings({
                  ...settings,
                  aiAutoFallback: true,
                  aiProviderChat: 'gemini',
                  aiProviderCampaign: 'groq',
                  aiProviderTraining: 'groq',
                  aiProviderSummary: 'groq',
                  aiProviderVision: 'gemini',
                })
              }
              className="rounded-lg border border-emerald-500/35 bg-emerald-500/10 px-2.5 py-1 text-[11px] font-semibold text-emerald-200 hover:bg-emerald-500/20"
            >
              Nuvem Dupla: Gemini no Chat/Visão + Groq em Campanhas/Treino
            </button>
            <button
              type="button"
              onClick={() =>
                setSettings({
                  ...settings,
                  aiAutoFallback: true,
                  aiProviderChat: 'ollama',
                  aiProviderCampaign: 'ollama',
                  aiProviderTraining: 'gemini',
                  aiProviderSummary: 'gemini',
                  aiProviderVision: 'gemini',
                })
              }
              className="rounded-lg border border-sky-500/35 bg-sky-500/10 px-2.5 py-1 text-[11px] font-semibold text-sky-200 hover:bg-sky-500/20"
            >
              Híbrido: Ollama no Chat + Nuvem no restante
            </button>
          </div>

          {/* Escolha individual por função */}
          <div className="divide-y divide-slate-800/80 rounded-xl border border-slate-800 bg-slate-950/60">
            {routingRows.map((row) => {
              const currentChoice: AiProviderRouteChoice =
                (settings[row.key] as AiProviderRouteChoice | undefined) ||
                'DEFAULT';
              const options: Array<{
                value: AiProviderRouteChoice;
                label: string;
              }> = [
                { value: 'DEFAULT', label: `Padrão (${mainProviderLabel})` },
                { value: 'gemini', label: 'Gemini' },
                { value: 'groq', label: 'Groq' },
                { value: 'ollama', label: 'Ollama' },
              ];
              return (
                <div
                  key={row.key}
                  className="flex flex-col gap-2.5 px-4 py-3 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="min-w-0 flex-1">
                    <p className="text-xs font-semibold text-white">
                      {row.label}
                    </p>
                    <p className="text-[11px] text-slate-400">
                      {row.description}
                    </p>
                  </div>
                  <div className="inline-flex shrink-0 flex-wrap rounded-xl border border-slate-800 bg-slate-900 p-0.5 text-[11px] font-semibold">
                    {options.map((opt) => {
                      const active = currentChoice === opt.value;
                      return (
                        <button
                          key={opt.value}
                          type="button"
                          onClick={() =>
                            setSettings({
                              ...settings,
                              [row.key]: opt.value,
                            })
                          }
                          className={`rounded-lg px-2.5 py-1 transition ${
                            active
                              ? opt.value === 'ollama'
                                ? 'bg-sky-500/25 text-sky-200'
                                : opt.value === 'groq'
                                  ? 'bg-amber-500/25 text-amber-200'
                                  : opt.value === 'gemini'
                                    ? 'bg-emerald-500/25 text-emerald-200'
                                    : 'bg-slate-700 text-white'
                              : 'text-slate-400 hover:text-white'
                          }`}
                        >
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>
                </div>
              );
            })}

            {/* Linha informativa para Áudio */}
            <div className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="min-w-0 flex-1">
                <p className="text-xs font-semibold text-white">
                  Transcrição de Áudios (Áudio IA)
                </p>
                <p className="text-[11px] text-slate-400">
                  Áudio nativo utiliza sua chave gratuita do Google Gemini (o Ollama não transcreve áudios nativamente).
                </p>
              </div>
              <span className="inline-flex shrink-0 items-center self-start rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1 text-[11px] font-semibold text-emerald-300 sm:self-center">
                Gemini (nativo)
              </span>
            </div>
          </div>
        </SettingsAccordionBlock>

        {/* 2. Estilo, Tonalidade e Flexibilidade das Respostas (Geral) */}
        <SettingsAccordionBlock
          id="style"
          icon={<SlidersHorizontal className="h-5 w-5 text-emerald-400" />}
          title="Estilo, Tonalidade e Flexibilidade das Respostas"
          summary={styleSummary}
          badge={
            <span className="hidden rounded-full bg-emerald-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-300 sm:inline-block">
              Padrão Geral
            </span>
          }
          isExpanded={pinnedBlocks.style || hoveredBlock === 'style'}
          isPinned={pinnedBlocks.style}
          changedCount={blockChangedCounts.style}
          isSaving={savingBlock === 'style' || savingAll}
          justSaved={Boolean(justSavedBlocks.style)}
          onTogglePin={() => handleTogglePin('style')}
          onMouseEnter={() => handleCardMouseEnter('style')}
          onMouseLeave={() => handleCardMouseLeave('style')}
          onFocusOrInteract={() => handleBlockInteract('style')}
          onSaveBlock={() => void handleSaveSingleBlock('style')}
          onResetBlock={() => handleResetSingleBlock('style')}
        >
          <p className="text-xs text-slate-400">
            Define o padrão de como a IA escreve e o quanto ela pode adaptar os exemplos de treinamento mantendo 100% da assertividade das informações.
          </p>

          {/* Flexibilidade nos Exemplos de Treinamento */}
          <div className="space-y-2">
            <label className="block text-xs font-semibold text-slate-300">
              Flexibilidade em relação aos exemplos de Treinamento IA
            </label>
            <div className="grid gap-3 sm:grid-cols-3">
              {TRAINING_FLEXIBILITY_OPTIONS.map((opt) => {
                const active =
                  (settings.trainingFlexibility || 'BALANCED') === opt.value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() =>
                      setSettings({ ...settings, trainingFlexibility: opt.value })
                    }
                    className={`rounded-xl border p-3.5 text-left transition ${
                      active
                        ? 'border-emerald-500 bg-emerald-500/10'
                        : 'border-slate-800 bg-slate-950/60 hover:border-slate-700'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold text-white">
                        {opt.label}
                      </span>
                      <span
                        className={`rounded-md px-1.5 py-0.5 text-[10px] font-semibold ${
                          active
                            ? 'bg-emerald-500/20 text-emerald-300'
                            : 'bg-slate-800 text-slate-400'
                        }`}
                      >
                        {opt.badge}
                      </span>
                    </div>
                    <p className="mt-1.5 text-[11px] leading-relaxed text-slate-400">
                      {opt.shortDesc}
                    </p>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Tonalidade Padrão */}
          <div className="space-y-2">
            <label className="block text-xs font-semibold text-slate-300">
              Tonalidade Geral das Respostas
            </label>
            <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
              {RESPONSE_TONE_OPTIONS.map((opt) => {
                const active =
                  (settings.responseTone || 'CONSULTATIVE') === opt.value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() =>
                      setSettings({ ...settings, responseTone: opt.value })
                    }
                    className={`rounded-xl border p-3 text-left transition ${
                      active
                        ? 'border-emerald-500 bg-emerald-500/10'
                        : 'border-slate-800 bg-slate-950/60 hover:border-slate-700'
                    }`}
                  >
                    <p className="text-xs font-semibold text-white">
                      {opt.label}
                    </p>
                    <p className="mt-0.5 text-[11px] text-slate-400">
                      {opt.shortDesc}
                    </p>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Tamanho & Emojis */}
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className="mb-1.5 block text-xs font-semibold text-slate-300">
                Tamanho das Mensagens
              </label>
              <div className="grid grid-cols-3 gap-2">
                {RESPONSE_LENGTH_OPTIONS.map((opt) => {
                  const active =
                    (settings.responseLength || 'MEDIUM') === opt.value;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() =>
                        setSettings({ ...settings, responseLength: opt.value })
                      }
                      className={`rounded-xl border px-2.5 py-2 text-left transition ${
                        active
                          ? 'border-emerald-500 bg-emerald-500/10'
                          : 'border-slate-800 bg-slate-950/60 hover:border-slate-700'
                      }`}
                    >
                      <p className="text-xs font-semibold text-white">
                        {opt.label}
                      </p>
                      <p className="mt-0.5 text-[10px] text-slate-400">
                        {opt.shortDesc}
                      </p>
                    </button>
                  );
                })}
              </div>
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-semibold text-slate-300">
                Uso de Emojis
              </label>
              <div className="grid grid-cols-3 gap-2">
                {EMOJI_STYLE_OPTIONS.map((opt) => {
                  const active = (settings.emojiStyle || 'LIGHT') === opt.value;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() =>
                        setSettings({ ...settings, emojiStyle: opt.value })
                      }
                      className={`rounded-xl border px-2.5 py-2 text-left transition ${
                        active
                          ? 'border-emerald-500 bg-emerald-500/10'
                          : 'border-slate-800 bg-slate-950/60 hover:border-slate-700'
                      }`}
                    >
                      <p className="text-xs font-semibold text-white">
                        {opt.label}
                      </p>
                      <p className="mt-0.5 text-[10px] text-slate-400">
                        {opt.shortDesc}
                      </p>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Diretriz Extra de Estilo */}
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-400">
              Diretriz Extra de Estilo Global (opcional)
            </label>
            <textarea
              rows={2}
              value={settings.customStyleNote || ''}
              onChange={(e) =>
                setSettings({ ...settings, customStyleNote: e.target.value })
              }
              placeholder="Ex: Chame o cliente pelo primeiro nome, evite gírias e sempre finalize oferecendo ajuda com o próximo passo."
              className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3.5 py-2 text-xs text-white"
            />
          </div>

          <p className="rounded-xl border border-sky-500/20 bg-sky-500/5 px-3.5 py-2.5 text-[11px] text-sky-200">
            <strong>Dica:</strong> Você pode sobrescrever a tonalidade, a flexibilidade de treinamento, o tamanho e os emojis individualmente por <strong>Tag, Fluxo ou Contato</strong> em <em>Fluxos &amp; Personas IA</em> (basta editar a regra desejada).
          </p>
        </SettingsAccordionBlock>

        {/* 3. Comportamento da Automação */}
        <SettingsAccordionBlock
          id="behavior"
          icon={<Bot className="h-5 w-5 text-emerald-400" />}
          title="Comportamento do Atendimento"
          summary={behaviorSummary}
          isExpanded={pinnedBlocks.behavior || hoveredBlock === 'behavior'}
          isPinned={pinnedBlocks.behavior}
          changedCount={blockChangedCounts.behavior}
          isSaving={savingBlock === 'behavior' || savingAll}
          justSaved={Boolean(justSavedBlocks.behavior)}
          onTogglePin={() => handleTogglePin('behavior')}
          onMouseEnter={() => handleCardMouseEnter('behavior')}
          onMouseLeave={() => handleCardMouseLeave('behavior')}
          onFocusOrInteract={() => handleBlockInteract('behavior')}
          onSaveBlock={() => void handleSaveSingleBlock('behavior')}
          onResetBlock={() => handleResetSingleBlock('behavior')}
        >
          <label className="flex cursor-pointer items-start gap-3 text-sm">
            <input
              type="checkbox"
              checked={settings.autoPauseOnManualSend}
              onChange={(e) =>
                setSettings({
                  ...settings,
                  autoPauseOnManualSend: e.target.checked,
                })
              }
              className="mt-1 accent-emerald-500"
            />
            <div>
              <p className="font-medium text-white">
                Assumir conversa automaticamente ao enviar mensagem manual
              </p>
              <p className="text-xs text-slate-400">
                Quando você enviar uma mensagem pelo painel, o chat muda para Modo Manual para a IA não interromper seu atendimento.
              </p>
            </div>
          </label>

          <label className="flex cursor-pointer items-start gap-3 text-sm">
            <input
              type="checkbox"
              checked={settings.autoSummarizeConversations}
              onChange={(e) =>
                setSettings({
                  ...settings,
                  autoSummarizeConversations: e.target.checked,
                })
              }
              className="mt-1 accent-emerald-500"
            />
            <div>
              <p className="font-medium text-white">
                Resumo automático de conversas com IA
              </p>
              <p className="text-xs text-slate-400">
                Atualiza o resumo executivo da conversa automaticamente após cada resposta da IA (além do botão manual).
              </p>
            </div>
          </label>

          {/* Alertas Inteligentes de Revisão no Painel */}
          <div className="mt-4 space-y-3 border-t border-slate-800/80 pt-4">
            <div className="flex items-center gap-2">
              <ShieldAlert className="h-4 w-4 text-amber-400" />
              <p className="text-xs font-semibold uppercase tracking-wide text-amber-300">
                Alertas Inteligentes de Revisão no Painel
              </p>
            </div>

            {/* 1. Interpretar fim de conversa */}
            <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-slate-800 bg-slate-950/60 p-3 text-sm transition hover:border-slate-700">
              <input
                type="checkbox"
                checked={Boolean(settings.alertOnConversationEnd)}
                onChange={(e) =>
                  setSettings({
                    ...settings,
                    alertOnConversationEnd: e.target.checked,
                  })
                }
                className="mt-1 accent-amber-500"
              />
              <div className="min-w-0 flex-1">
                <p className="font-medium text-white">
                  Interpretar fim de conversa e gerar alerta para análise no Painel
                </p>
                <p className="mt-0.5 text-xs text-slate-400">
                  A IA identifica automaticamente quando o cliente encerra o assunto (agradecimentos, despedidas, confirmação de resolução ou conclusão) e cria um alerta em{' '}
                  <strong className="text-slate-300">Atenção de Atendente Humano</strong> para você auditar o atendimento sem interromper o chat.
                </p>
              </div>
            </label>

            {/* 2. Alerta por conversa longa */}
            <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-3">
              <label className="flex cursor-pointer items-start gap-3 text-sm">
                <input
                  type="checkbox"
                  checked={Boolean(settings.alertOnLongConversation)}
                  onChange={(e) =>
                    setSettings({
                      ...settings,
                      alertOnLongConversation: e.target.checked,
                    })
                  }
                  className="mt-1 accent-amber-500"
                />
                <div className="min-w-0 flex-1">
                  <p className="font-medium text-white">
                    Gerar alerta quando a conversa ficar muito longa (mitigar confusão da IA)
                  </p>
                  <p className="mt-0.5 text-xs text-slate-400">
                    Conversas muito extensas sem revisão humana aumentam o risco de a IA perder o contexto ou repetir informações. Defina após quantas mensagens consecutivas o alerta deve aparecer no Painel.
                  </p>
                </div>
              </label>

              {settings.alertOnLongConversation && (
                <div className="mt-3 space-y-3 border-t border-slate-800/80 pl-6 pt-3">
                  <div className="flex flex-wrap items-center gap-3">
                    <label className="text-xs font-medium text-slate-300">
                      Alertar após quantas mensagens:
                    </label>
                    <input
                      type="number"
                      min={4}
                      max={200}
                      value={settings.longConversationMessageLimit ?? 20}
                      onChange={(e) => {
                        const n = Number(e.target.value);
                        setSettings({
                          ...settings,
                          longConversationMessageLimit: Number.isFinite(n)
                            ? Math.max(4, Math.min(200, Math.round(n)))
                            : 20,
                        });
                      }}
                      className="w-24 rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-sm font-semibold text-white outline-none focus:border-amber-500"
                    />
                    <div className="flex flex-wrap items-center gap-1.5">
                      {[10, 15, 20, 30, 50].map((preset) => (
                        <button
                          key={preset}
                          type="button"
                          onClick={() =>
                            setSettings({
                              ...settings,
                              longConversationMessageLimit: preset,
                            })
                          }
                          className={`rounded-md px-2 py-1 text-[11px] font-medium transition ${
                            (settings.longConversationMessageLimit ?? 20) === preset
                              ? 'bg-amber-500/20 text-amber-300 ring-1 ring-amber-500/40'
                              : 'bg-slate-900 text-slate-400 hover:bg-slate-800 hover:text-slate-200'
                          }`}
                        >
                          {preset} msgs
                        </button>
                      ))}
                    </div>
                  </div>

                  <label className="flex cursor-pointer items-start gap-2.5 text-xs">
                    <input
                      type="checkbox"
                      checked={Boolean(settings.pauseAiOnLongConversation)}
                      onChange={(e) =>
                        setSettings({
                          ...settings,
                          pauseAiOnLongConversation: e.target.checked,
                        })
                      }
                      className="mt-0.5 accent-amber-500"
                    />
                    <span className="text-slate-300">
                      <strong className="text-white">
                        Também pausar a IA (mudar conversa para Manual)
                      </strong>{' '}
                      automaticamente ao atingir o limite de mensagens, evitando respostas confusas até um humano revisar.
                    </span>
                  </label>

                  <p className="text-[11px] text-slate-500">
                    A contagem considera mensagens trocadas desde a última resposta humana ou desde quando você clicou em <em>&ldquo;Marcar como atendido&rdquo;</em> no alerta — então a contagem reinicia automaticamente após cada revisão.
                  </p>
                </div>
              )}
            </div>
          </div>
        </SettingsAccordionBlock>

        {/* 4. Horário de Trabalho & Atendimento Fora do Expediente */}
        <SettingsAccordionBlock
          id="businessHours"
          icon={<Clock className="h-5 w-5 text-emerald-400" />}
          title="Horário de Trabalho & Pausas Programadas"
          summary={businessHoursSummary}
          badge={
            <span
              className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                !settings.businessHoursEnabled
                  ? 'bg-slate-800 text-slate-300'
                  : businessHoursStatus?.aiAllowedNow
                    ? 'bg-emerald-500/15 text-emerald-300'
                    : 'bg-amber-500/15 text-amber-300'
              }`}
            >
              {!settings.businessHoursEnabled
                ? '24/7'
                : businessHoursStatus?.aiAllowedNow
                  ? 'IA Ativa'
                  : 'Fora do horário'}
            </span>
          }
          isExpanded={
            pinnedBlocks.businessHours || hoveredBlock === 'businessHours'
          }
          isPinned={pinnedBlocks.businessHours}
          changedCount={blockChangedCounts.businessHours}
          isSaving={savingBlock === 'businessHours' || savingAll}
          justSaved={Boolean(justSavedBlocks.businessHours)}
          onTogglePin={() => handleTogglePin('businessHours')}
          onMouseEnter={() => handleCardMouseEnter('businessHours')}
          onMouseLeave={() => handleCardMouseLeave('businessHours')}
          onFocusOrInteract={() => handleBlockInteract('businessHours')}
          onSaveBlock={() => void handleSaveSingleBlock('businessHours')}
          onResetBlock={() => handleResetSingleBlock('businessHours')}
        >
          <p className="text-xs text-slate-400">
            Defina os dias e intervalos de expediente para não rodar 24/7 — escolha pausar silenciosamente, enviar aviso personalizado (ex: horário ou contato do NOC) ou ativar o modo de atendimento inverso.
          </p>

          {businessHoursStatus && settings.businessHoursEnabled && (
            <div className="rounded-xl border border-slate-800 bg-slate-950/70 px-3.5 py-2.5 text-xs text-slate-300">
              <strong className="text-emerald-300">Status atual:</strong>{' '}
              {businessHoursStatus.summary}
            </div>
          )}

          <label className="flex cursor-pointer items-start gap-3 text-sm">
            <input
              type="checkbox"
              checked={Boolean(settings.businessHoursEnabled)}
              onChange={(e) =>
                setSettings({
                  ...settings,
                  businessHoursEnabled: e.target.checked,
                })
              }
              className="mt-1 accent-emerald-500"
            />
            <div>
              <p className="font-medium text-white">
                Ativar controle de horário de trabalho (desativar funcionamento 24/7)
              </p>
              <p className="text-xs text-slate-400">
                Novas mensagens recebidas sempre continuam chegando e sendo registradas normalmente no painel em qualquer horário.
              </p>
            </div>
          </label>

          {settings.businessHoursEnabled && (
            <div className="space-y-5 border-t border-slate-800 pt-4">
              {/* Modo de Operação */}
              <div className="space-y-2">
                <label className="block text-xs font-semibold text-slate-300">
                  Modo de Funcionamento da IA
                </label>
                <div className="grid gap-3 sm:grid-cols-2">
                  <button
                    type="button"
                    onClick={() =>
                      setSettings({
                        ...settings,
                        businessHoursMode: 'ACTIVE_DURING_HOURS',
                      })
                    }
                    className={`rounded-xl border p-3.5 text-left transition ${
                      (settings.businessHoursMode || 'ACTIVE_DURING_HOURS') ===
                      'ACTIVE_DURING_HOURS'
                        ? 'border-emerald-500 bg-emerald-500/10'
                        : 'border-slate-800 bg-slate-950/60 hover:border-slate-700'
                    }`}
                  >
                    <p className="flex items-center gap-1.5 text-xs font-bold text-white">
                      <Sun className="h-4 w-4 text-emerald-400" />
                      Horário Comercial (IA ativa DENTRO do expediente)
                    </p>
                    <p className="mt-1 text-[11px] leading-relaxed text-slate-400">
                      A IA responde normalmente nos intervalos configurados abaixo. Fora deles (ex: almoço, noite, fim de semana), pausa ou envia o aviso configurado.
                    </p>
                  </button>

                  <button
                    type="button"
                    onClick={() =>
                      setSettings({
                        ...settings,
                        businessHoursMode: 'INVERSE_AFTER_HOURS',
                      })
                    }
                    className={`rounded-xl border p-3.5 text-left transition ${
                      settings.businessHoursMode === 'INVERSE_AFTER_HOURS'
                        ? 'border-emerald-500 bg-emerald-500/10'
                        : 'border-slate-800 bg-slate-950/60 hover:border-slate-700'
                    }`}
                  >
                    <p className="flex items-center gap-1.5 text-xs font-bold text-white">
                      <Moon className="h-4 w-4 text-violet-400" />
                      Atendimento Inverso (IA ativa FORA do expediente)
                    </p>
                    <p className="mt-1 text-[11px] leading-relaxed text-slate-400">
                      Durante o expediente abaixo (quando sua equipe humana atende), a IA fica pausada ou envia aviso. À noite, almoço e fins de semana a IA assume automaticamente!
                    </p>
                  </button>
                </div>
              </div>

              {/* Fuso Horário + Presets */}
              <div className="flex flex-wrap items-end justify-between gap-3">
                <div className="min-w-[240px] flex-1 sm:max-w-xs">
                  <label className="mb-1 block text-xs font-medium text-slate-400">
                    Fuso Horário
                  </label>
                  <select
                    value={settings.businessHoursTimezone || 'America/Sao_Paulo'}
                    onChange={(e) =>
                      setSettings({
                        ...settings,
                        businessHoursTimezone: e.target.value,
                      })
                    }
                    className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white"
                  >
                    {TIMEZONE_OPTIONS.map((tz) => (
                      <option key={tz.value} value={tz.value}>
                        {tz.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[11px] text-slate-400">
                    Modelos rápidos:
                  </span>
                  <button
                    type="button"
                    onClick={() => applySchedulePreset('commercial')}
                    className="rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-[11px] font-semibold text-slate-200 hover:bg-slate-700"
                  >
                    Seg–Sex 08h–18h
                  </button>
                  <button
                    type="button"
                    onClick={() => applySchedulePreset('lunch')}
                    className="rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-[11px] font-semibold text-slate-200 hover:bg-slate-700"
                  >
                    Seg–Sex c/ pausa almoço
                  </button>
                  <button
                    type="button"
                    onClick={() => applySchedulePreset('saturday')}
                    className="rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-[11px] font-semibold text-slate-200 hover:bg-slate-700"
                  >
                    Seg–Sáb (Sáb até 13h)
                  </button>
                </div>
              </div>

              {/* Grade Semanal com múltiplos intervalos */}
              <div className="space-y-2 rounded-2xl border border-slate-800 bg-slate-950/60 p-4">
                <p className="text-xs font-semibold text-slate-300">
                  {settings.businessHoursMode === 'INVERSE_AFTER_HOURS'
                    ? 'Grade do Expediente Humano (fora destes horários a IA atende automaticamente)'
                    : 'Grade de Funcionamento (nestes intervalos a IA atende automaticamente)'}
                </p>
                <div className="divide-y divide-slate-800/70">
                  {DAY_LIST.map((day) => {
                    const dayCfg = schedule[day.key] || {
                      enabled: false,
                      intervals: [],
                    };
                    return (
                      <div
                        key={day.key}
                        className="flex flex-col gap-2 py-2.5 sm:flex-row sm:items-center sm:justify-between"
                      >
                        <label className="flex w-40 shrink-0 cursor-pointer items-center gap-2.5 text-xs">
                          <input
                            type="checkbox"
                            checked={dayCfg.enabled}
                            onChange={() => toggleDayEnabled(day.key)}
                            className="accent-emerald-500"
                          />
                          <span
                            className={
                              dayCfg.enabled
                                ? 'font-semibold text-white'
                                : 'text-slate-500'
                            }
                          >
                            {day.label}
                          </span>
                        </label>

                        {!dayCfg.enabled ? (
                          <span className="text-[11px] text-slate-500">
                            {settings.businessHoursMode === 'INVERSE_AFTER_HOURS'
                              ? 'Sem expediente humano (IA ativa o dia todo)'
                              : 'Sem atendimento (fora do horário o dia todo)'}
                          </span>
                        ) : (
                          <div className="flex flex-1 flex-wrap items-center gap-2 sm:justify-end">
                            {dayCfg.intervals.map((iv, idx) => (
                              <div
                                key={`${day.key}-${idx}`}
                                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-800 bg-slate-900 px-2.5 py-1 text-xs"
                              >
                                <input
                                  type="time"
                                  value={iv.start}
                                  onChange={(e) =>
                                    updateDayInterval(
                                      day.key,
                                      idx,
                                      'start',
                                      e.target.value
                                    )
                                  }
                                  className="bg-transparent text-xs text-white focus:outline-none"
                                />
                                <span className="text-slate-500">às</span>
                                <input
                                  type="time"
                                  value={iv.end}
                                  onChange={(e) =>
                                    updateDayInterval(
                                      day.key,
                                      idx,
                                      'end',
                                      e.target.value
                                    )
                                  }
                                  className="bg-transparent text-xs text-white focus:outline-none"
                                />
                                {dayCfg.intervals.length > 1 && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      removeDayInterval(day.key, idx)
                                    }
                                    title="Remover intervalo"
                                    className="ml-0.5 text-slate-500 hover:text-rose-400"
                                  >
                                    <Trash2 className="h-3 w-3" />
                                  </button>
                                )}
                              </div>
                            ))}
                            {dayCfg.intervals.length < 4 && (
                              <button
                                type="button"
                                onClick={() => addDayInterval(day.key)}
                                title="Adicionar intervalo (ex: após pausa de almoço)"
                                className="inline-flex items-center gap-1 rounded-lg border border-dashed border-slate-700 px-2 py-1 text-[11px] font-medium text-emerald-300 hover:border-emerald-500/50 hover:bg-emerald-500/10"
                              >
                                <Plus className="h-3 w-3" />
                                Intervalo
                              </button>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Ação quando fora do horário ativo da IA */}
              <div className="space-y-3">
                <label className="block text-xs font-semibold text-slate-300">
                  {settings.businessHoursMode === 'INVERSE_AFTER_HOURS'
                    ? 'Ação durante o expediente humano (quando a IA não está ativa)'
                    : 'Ação fora do horário de trabalho (ou durante pausas/intervalos)'}
                </label>
                <div className="grid gap-3 sm:grid-cols-2">
                  <button
                    type="button"
                    onClick={() =>
                      setSettings({ ...settings, offHoursAction: 'PAUSE' })
                    }
                    className={`rounded-xl border p-3.5 text-left transition ${
                      (settings.offHoursAction || 'PAUSE') === 'PAUSE'
                        ? 'border-emerald-500 bg-emerald-500/10'
                        : 'border-slate-800 bg-slate-950/60 hover:border-slate-700'
                    }`}
                  >
                    <p className="text-xs font-bold text-white">
                      Pausar silenciosamente
                    </p>
                    <p className="mt-1 text-[11px] text-slate-400">
                      Recebe e exibe todas as conversas normalmente no painel, sem enviar nenhuma resposta automática.
                    </p>
                  </button>

                  <button
                    type="button"
                    onClick={() =>
                      setSettings({
                        ...settings,
                        offHoursAction: 'SEND_MESSAGE',
                      })
                    }
                    className={`rounded-xl border p-3.5 text-left transition ${
                      settings.offHoursAction === 'SEND_MESSAGE'
                        ? 'border-emerald-500 bg-emerald-500/10'
                        : 'border-slate-800 bg-slate-950/60 hover:border-slate-700'
                    }`}
                  >
                    <p className="text-xs font-bold text-white">
                      Enviar mensagem específica automática
                    </p>
                    <p className="mt-1 text-[11px] text-slate-400">
                      Informa horário de atendimento, contato do NOC/plantão ou orientação personalizada (com controle anti-repetição).
                    </p>
                  </button>
                </div>

                {settings.offHoursAction === 'SEND_MESSAGE' && (
                  <div className="space-y-3 rounded-2xl border border-slate-800 bg-slate-950/60 p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <label className="text-xs font-semibold text-slate-300">
                        Mensagem específica (aceita{' '}
                        <code className="text-emerald-300">
                          {'{{primeiro_nome}}'}
                        </code>{' '}
                        e <code className="text-emerald-300">{'{{nome}}'}</code>)
                      </label>
                      <div className="flex flex-wrap gap-1.5">
                        {OFF_HOURS_TEMPLATES.map((tpl) => (
                          <button
                            key={tpl.label}
                            type="button"
                            onClick={() =>
                              setSettings({
                                ...settings,
                                offHoursMessage: tpl.text,
                              })
                            }
                            className="rounded-lg bg-slate-800 px-2.5 py-1 text-[10px] font-semibold text-emerald-300 hover:bg-slate-700"
                          >
                            Modelo: {tpl.label}
                          </button>
                        ))}
                      </div>
                    </div>

                    {/* Modelos personalizados salvos pelo usuário */}
                    {customTemplates.length > 0 && (
                      <div className="space-y-1.5 rounded-xl border border-slate-800/80 bg-slate-900/60 p-3">
                        <p className="text-[11px] font-semibold text-slate-300">
                          Meus Modelos Salvos ({customTemplates.length}):
                        </p>
                        <div className="flex flex-wrap gap-1.5">
                          {customTemplates.map((tpl) => {
                            const isCurrent =
                              (settings.offHoursMessage || '').trim() ===
                              tpl.text.trim();
                            return (
                              <span
                                key={tpl.id}
                                className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-semibold transition ${
                                  isCurrent
                                    ? 'border-emerald-500/60 bg-emerald-500/20 text-emerald-200'
                                    : 'border-violet-500/35 bg-violet-500/15 text-violet-200 hover:bg-violet-500/25'
                                }`}
                              >
                                <button
                                  type="button"
                                  title={tpl.text}
                                  onClick={() => {
                                    setSettings({
                                      ...settings,
                                      offHoursMessage: tpl.text,
                                    });
                                    setNewTemplateName(tpl.name);
                                  }}
                                >
                                  {tpl.name}
                                </button>
                                <button
                                  type="button"
                                  disabled={savingTemplate}
                                  onClick={() =>
                                    void handleDeleteCustomTemplate(tpl)
                                  }
                                  title={`Excluir modelo "${tpl.name}"`}
                                  className="ml-0.5 text-slate-400 hover:text-rose-400"
                                >
                                  <X className="h-3 w-3" />
                                </button>
                              </span>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    <textarea
                      rows={3}
                      value={settings.offHoursMessage || ''}
                      onChange={(e) =>
                        setSettings({
                          ...settings,
                          offHoursMessage: e.target.value,
                        })
                      }
                      placeholder="Ex: Olá {{primeiro_nome}}! Nosso horário é de Seg a Sex das 08h às 18h. Em caso de urgência, contate nosso NOC em..."
                      className="w-full rounded-xl border border-slate-700 bg-slate-950 p-3 text-xs text-white"
                    />

                    {/* Salvar texto atual como modelo personalizado */}
                    <div className="flex flex-col gap-2 rounded-xl border border-slate-800/80 bg-slate-900/50 p-3 sm:flex-row sm:items-center">
                      <input
                        value={newTemplateName}
                        onChange={(e) => setNewTemplateName(e.target.value)}
                        placeholder="Nome do seu modelo personalizado (ex: Feriado, Plantão Fim de Semana)"
                        className="flex-1 rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs text-white placeholder-slate-500 focus:border-emerald-500 focus:outline-none"
                      />
                      <button
                        type="button"
                        disabled={
                          savingTemplate ||
                          !newTemplateName.trim() ||
                          !(settings.offHoursMessage || '').trim()
                        }
                        onClick={() => void handleSaveCustomTemplate()}
                        className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-3 py-1.5 text-xs font-semibold text-emerald-300 transition hover:bg-emerald-500/25 disabled:opacity-40"
                      >
                        <Save className="h-3.5 w-3.5" />
                        {savingTemplate
                          ? 'Salvando...'
                          : 'Salvar como Meu Modelo'}
                      </button>
                    </div>
                    {templateNotice && (
                      <p className="text-[11px] font-semibold text-emerald-400">
                        ✓ {templateNotice}
                      </p>
                    )}

                    <div className="flex flex-wrap items-center gap-3">
                      <label className="text-xs text-slate-400">
                        Não repetir este aviso para o mesmo contato por (minutos):
                      </label>
                      <input
                        type="number"
                        min={1}
                        max={1440}
                        value={settings.offHoursCooldownMin || 60}
                        onChange={(e) =>
                          setSettings({
                            ...settings,
                            offHoursCooldownMin: Number(e.target.value),
                          })
                        }
                        className="w-24 rounded-xl border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs text-white"
                      />
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}
        </SettingsAccordionBlock>

        {/* 5. Módulo de Leitura de Imagens (Visão IA) */}
        <SettingsAccordionBlock
          id="vision"
          icon={<Eye className="h-5 w-5 text-emerald-400" />}
          title="Módulo de Leitura de Imagens (Visão IA)"
          summary={visionSummary}
          badge={
            <span
              className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                !canUseVision
                  ? 'bg-amber-500/15 text-amber-300'
                  : settings.enableImageReading
                    ? 'bg-emerald-500/15 text-emerald-300'
                    : 'bg-slate-800 text-slate-400'
              }`}
            >
              {!canUseVision
                ? 'Bloqueado'
                : settings.enableImageReading
                  ? 'Ativado'
                  : 'Desativado'}
            </span>
          }
          isExpanded={pinnedBlocks.vision || hoveredBlock === 'vision'}
          isPinned={pinnedBlocks.vision}
          changedCount={blockChangedCounts.vision}
          isSaving={savingBlock === 'vision' || savingAll}
          justSaved={Boolean(justSavedBlocks.vision)}
          onTogglePin={() => handleTogglePin('vision')}
          onMouseEnter={() => handleCardMouseEnter('vision')}
          onMouseLeave={() => handleCardMouseLeave('vision')}
          onFocusOrInteract={() => handleBlockInteract('vision')}
          onSaveBlock={() => void handleSaveSingleBlock('vision')}
          onResetBlock={() => handleResetSingleBlock('vision')}
        >
          {!canUseVision && (
            <p className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-200">
              Este módulo está bloqueado pelo administrador para a sua conta. Solicite liberação em seu plano.
            </p>
          )}

          <label
            className={`flex items-start gap-3 text-sm ${
              canUseVision ? 'cursor-pointer' : 'cursor-not-allowed opacity-50'
            }`}
          >
            <input
              type="checkbox"
              disabled={!canUseVision}
              checked={canUseVision && settings.enableImageReading}
              onChange={(e) =>
                setSettings({
                  ...settings,
                  enableImageReading: e.target.checked,
                })
              }
              className="mt-1 accent-emerald-500"
            />
            <div>
              <p className="font-medium text-white">
                Ativar leitura automática de imagens enviadas nas conversas
              </p>
              <p className="text-xs text-slate-400">
                Quando um cliente enviar foto (comprovante Pix, print de erro, foto de produto), a IA analisa a imagem e usa o conteúdo extraído para responder com precisão.
              </p>
            </div>
          </label>

          {(settings.aiProvider === 'gemini' ||
            settings.aiProviderVision === 'gemini' ||
            settings.aiAutoFallback) && (
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-400">
                Modelo Gemini para Leitura de Imagens (opcional — deixe vazio para usar o modelo principal)
              </label>
              <input
                list="gemini-vision-models-list"
                value={settings.geminiVisionModel || ''}
                onChange={(e) =>
                  setSettings({
                    ...settings,
                    geminiVisionModel: e.target.value,
                  })
                }
                placeholder="Ex: gemini-2.5-flash-lite ou deixe vazio (usa o principal)"
                className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3.5 py-2 text-sm text-white"
              />
              <datalist id="gemini-vision-models-list">
                {geminiModels
                  .filter(
                    (m) =>
                      (m.includes('lite') || m.includes('flash')) &&
                      !m.includes('tts') &&
                      !m.includes('audio')
                  )
                  .map((m) => (
                    <option key={m} value={m} />
                  ))}
              </datalist>
              {geminiModels.length > 0 && (
                <div className="mt-1.5 flex flex-wrap gap-1">
                  {geminiModels
                    .filter(
                      (m) =>
                        (m.includes('lite') || m.includes('flash')) &&
                        !m.includes('tts') &&
                        !m.includes('audio')
                    )
                    .slice(0, 4)
                    .map((m) => (
                      <button
                        key={m}
                        type="button"
                        onClick={() =>
                          setSettings({ ...settings, geminiVisionModel: m })
                        }
                        className={`rounded-md px-2 py-0.5 text-[10px] font-medium transition ${
                          settings.geminiVisionModel === m
                            ? 'bg-emerald-500/20 text-emerald-300'
                            : 'bg-slate-800 text-slate-400 hover:text-white'
                        }`}
                      >
                        {m}
                      </button>
                    ))}
                </div>
              )}
              <p className="mt-1.5 text-[11px] text-slate-400">
                Dica de custo: modelos <strong>Flash-Lite</strong> e <strong>Flash</strong> do Gemini são nativamente multimodais (leem imagens direto no <strong>Free Tier</strong> com o menor consumo de tokens).
              </p>
            </div>
          )}

          <div>
            <label className="mb-1 block text-xs font-medium text-slate-400">
              Instrução de Leitura de Imagem
            </label>
            <textarea
              rows={2}
              value={settings.imageAnalysisPrompt || ''}
              onChange={(e) =>
                setSettings({
                  ...settings,
                  imageAnalysisPrompt: e.target.value,
                })
              }
              className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3.5 py-2 text-xs text-white"
            />
          </div>

          <div className="flex flex-wrap items-center gap-3 pt-1">
            <label className="inline-flex cursor-pointer items-center gap-2 rounded-xl border border-slate-700 bg-slate-800 px-3.5 py-2 text-xs font-semibold text-slate-200 hover:bg-slate-700">
              <ImageIcon className="h-3.5 w-3.5 text-emerald-400" />
              {testingVision
                ? 'Analisando imagem...'
                : 'Testar Leitura com uma Imagem'}
              <input
                type="file"
                accept="image/*"
                onChange={handleTestVision}
                disabled={testingVision}
                className="hidden"
              />
            </label>
            <span className="text-[11px] text-slate-500">
              Alterações deste bloco são salvas automaticamente ao testar.
            </span>
          </div>

          {visionTestResult && (
            <div
              className={`rounded-xl border p-3.5 text-xs ${
                visionTestResult.ok
                  ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-100'
                  : 'border-rose-500/30 bg-rose-500/10 text-rose-200'
              }`}
            >
              {visionTestResult.ok ? (
                <>
                  <p className="font-semibold text-emerald-300">
                    ✓ Imagem lida com sucesso ({visionTestResult.modelUsed}):
                  </p>
                  <p className="mt-1 whitespace-pre-wrap leading-relaxed">
                    {visionTestResult.description}
                  </p>
                </>
              ) : (
                <p>✗ {visionTestResult.error}</p>
              )}
            </div>
          )}
        </SettingsAccordionBlock>

        {/* 6. Módulo de Transcrição de Áudios (Áudio IA) */}
        <SettingsAccordionBlock
          id="audio"
          icon={<Mic className="h-5 w-5 text-emerald-400" />}
          title="Módulo de Transcrição de Áudios (Áudio IA)"
          summary={audioSummary}
          badge={
            <span
              className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                !canUseAudio
                  ? 'bg-amber-500/15 text-amber-300'
                  : settings.enableAudioTranscription
                    ? 'bg-emerald-500/15 text-emerald-300'
                    : 'bg-slate-800 text-slate-400'
              }`}
            >
              {!canUseAudio
                ? 'Bloqueado'
                : settings.enableAudioTranscription
                  ? 'Ativado'
                  : 'Desativado'}
            </span>
          }
          isExpanded={pinnedBlocks.audio || hoveredBlock === 'audio'}
          isPinned={pinnedBlocks.audio}
          changedCount={blockChangedCounts.audio}
          isSaving={savingBlock === 'audio' || savingAll}
          justSaved={Boolean(justSavedBlocks.audio)}
          onTogglePin={() => handleTogglePin('audio')}
          onMouseEnter={() => handleCardMouseEnter('audio')}
          onMouseLeave={() => handleCardMouseLeave('audio')}
          onFocusOrInteract={() => handleBlockInteract('audio')}
          onSaveBlock={() => void handleSaveSingleBlock('audio')}
          onResetBlock={() => handleResetSingleBlock('audio')}
        >
          {!canUseAudio && (
            <p className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-200">
              Este módulo está bloqueado pelo administrador para a sua conta. Solicite liberação em seu plano.
            </p>
          )}

          <label
            className={`flex items-start gap-3 text-sm ${
              canUseAudio ? 'cursor-pointer' : 'cursor-not-allowed opacity-50'
            }`}
          >
            <input
              type="checkbox"
              disabled={!canUseAudio}
              checked={canUseAudio && settings.enableAudioTranscription}
              onChange={(e) =>
                setSettings({
                  ...settings,
                  enableAudioTranscription: e.target.checked,
                })
              }
              className="mt-1 accent-emerald-500"
            />
            <div>
              <p className="font-medium text-white">
                Ativar transcrição e interpretação automática de áudios recebidos no WhatsApp
              </p>
              <p className="text-xs text-slate-400">
                Quando um cliente enviar uma mensagem de voz (OGG/Opus, MP3, M4A), a IA transcreve automaticamente, exibe o texto na conversa e responde entendendo tudo o que foi falado.
              </p>
            </div>
          </label>

          <div>
            <label className="mb-1 block text-xs font-medium text-slate-400">
              Modelo Gemini para Áudio (opcional — deixe vazio para usar o modelo principal)
            </label>
            <input
              list="gemini-audio-models-list"
              value={settings.geminiAudioModel || ''}
              onChange={(e) =>
                setSettings({
                  ...settings,
                  geminiAudioModel: e.target.value,
                })
              }
              placeholder="Ex: gemini-2.5-flash-lite ou deixe vazio (usa o principal)"
              className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3.5 py-2 text-sm text-white"
            />
            <datalist id="gemini-audio-models-list">
              {geminiModels
                .filter(
                  (m) =>
                    (m.includes('lite') || m.includes('flash')) &&
                    !m.includes('tts') &&
                    !m.includes('image')
                )
                .map((m) => (
                  <option key={m} value={m} />
                ))}
            </datalist>
            {geminiModels.length > 0 && (
              <div className="mt-1.5 flex flex-wrap gap-1">
                {geminiModels
                  .filter(
                    (m) =>
                      (m.includes('lite') || m.includes('flash')) &&
                      !m.includes('tts') &&
                      !m.includes('image')
                  )
                  .slice(0, 4)
                  .map((m) => (
                    <button
                      key={m}
                      type="button"
                      onClick={() =>
                        setSettings({ ...settings, geminiAudioModel: m })
                      }
                      className={`rounded-md px-2 py-0.5 text-[10px] font-medium transition ${
                        settings.geminiAudioModel === m
                          ? 'bg-emerald-500/20 text-emerald-300'
                          : 'bg-slate-800 text-slate-400 hover:text-white'
                      }`}
                    >
                      {m}
                    </button>
                  ))}
              </div>
            )}
            <p className="mt-1.5 text-[11px] text-slate-400">
              Os modelos <strong>Gemini Flash / Flash-Lite</strong> entendem áudios nativamente no <strong>Free Tier</strong> (sem Whisper pago nem FFmpeg). Suporta áudios de até 10MB (~15–20 min).
            </p>
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-slate-400">
              Instrução de Transcrição / Interpretação
            </label>
            <textarea
              rows={2}
              value={settings.audioTranscriptionPrompt || ''}
              onChange={(e) =>
                setSettings({
                  ...settings,
                  audioTranscriptionPrompt: e.target.value,
                })
              }
              className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3.5 py-2 text-xs text-white"
            />
          </div>

          <div className="flex flex-wrap items-center gap-3 pt-1">
            <label className="inline-flex cursor-pointer items-center gap-2 rounded-xl border border-slate-700 bg-slate-800 px-3.5 py-2 text-xs font-semibold text-slate-200 hover:bg-slate-700">
              <Mic className="h-3.5 w-3.5 text-emerald-400" />
              {testingAudio
                ? 'Transcrevendo áudio...'
                : 'Testar Transcrição com um Áudio'}
              <input
                type="file"
                accept="audio/*,.ogg,.opus,.mp3,.wav,.m4a,.webm"
                onChange={handleTestAudio}
                disabled={testingAudio}
                className="hidden"
              />
            </label>
            <span className="text-[11px] text-slate-500">
              Aceita .ogg (WhatsApp), .mp3, .m4a, .wav ou .webm.
            </span>
          </div>

          {audioTestResult && (
            <div
              className={`rounded-xl border p-3.5 text-xs ${
                audioTestResult.ok
                  ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-100'
                  : 'border-rose-500/30 bg-rose-500/10 text-rose-200'
              }`}
            >
              {audioTestResult.ok ? (
                <>
                  <p className="font-semibold text-emerald-300">
                    ✓ Áudio transcrito com sucesso ({audioTestResult.modelUsed}):
                  </p>
                  <p className="mt-1 whitespace-pre-wrap leading-relaxed">
                    {audioTestResult.transcript}
                  </p>
                </>
              ) : (
                <p>✗ {audioTestResult.error}</p>
              )}
            </div>
          )}
        </SettingsAccordionBlock>

        {/* 7. Padrões Anti-Ban */}
        <SettingsAccordionBlock
          id="antiBan"
          icon={<ShieldAlert className="h-5 w-5 text-amber-400" />}
          title="Padrões Anti-Bloqueio para Novas Campanhas"
          summary={antiBanSummary}
          isExpanded={pinnedBlocks.antiBan || hoveredBlock === 'antiBan'}
          isPinned={pinnedBlocks.antiBan}
          changedCount={blockChangedCounts.antiBan}
          isSaving={savingBlock === 'antiBan' || savingAll}
          justSaved={Boolean(justSavedBlocks.antiBan)}
          onTogglePin={() => handleTogglePin('antiBan')}
          onMouseEnter={() => handleCardMouseEnter('antiBan')}
          onMouseLeave={() => handleCardMouseLeave('antiBan')}
          onFocusOrInteract={() => handleBlockInteract('antiBan')}
          onSaveBlock={() => void handleSaveSingleBlock('antiBan')}
          onResetBlock={() => handleResetSingleBlock('antiBan')}
        >
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
            <div>
              <label className="mb-1 block text-xs text-slate-400">
                Mínimo (seg)
              </label>
              <input
                type="number"
                min={5}
                value={settings.defaultMinDelaySec}
                onChange={(e) =>
                  setSettings({
                    ...settings,
                    defaultMinDelaySec: Number(e.target.value),
                  })
                }
                className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs text-slate-400">
                Máximo (seg)
              </label>
              <input
                type="number"
                min={5}
                value={settings.defaultMaxDelaySec}
                onChange={(e) =>
                  setSettings({
                    ...settings,
                    defaultMaxDelaySec: Number(e.target.value),
                  })
                }
                className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs text-slate-400">
                Mensagens por lote
              </label>
              <input
                type="number"
                min={1}
                value={settings.defaultBatchSize}
                onChange={(e) =>
                  setSettings({
                    ...settings,
                    defaultBatchSize: Number(e.target.value),
                  })
                }
                className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs text-slate-400">
                Pausa do lote (min)
              </label>
              <input
                type="number"
                min={1}
                value={settings.defaultBatchPauseMin}
                onChange={(e) =>
                  setSettings({
                    ...settings,
                    defaultBatchPauseMin: Number(e.target.value),
                  })
                }
                className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
              />
            </div>
          </div>

          <ul className="space-y-1 rounded-xl border border-amber-500/20 bg-amber-500/5 p-4 text-xs text-slate-300">
            <li>
              • <strong>Intervalo aleatório:</strong> Recomendado entre 45s e 120s (nunca um tempo fixo idêntico).
            </li>
            <li>
              • <strong>Pausa em lotes:</strong> Pausa automática de 5 a 10 minutos a cada 15–20 mensagens.
            </li>
            <li>
              • <strong>Aquecimento diário:</strong> Número novo: 20–30 disparos/dia na 1ª semana; número antigo: até 80–100/dia.
            </li>
            <li>
              • <strong>Variação natural:</strong> Ative a variação com IA nas campanhas para evitar textos idênticos.
            </li>
          </ul>
        </SettingsAccordionBlock>

        {/* Barra final: Salvar Todos + contador de blocos/configurações alteradas */}
        <div
          className={`sticky bottom-4 z-20 flex flex-wrap items-center justify-between gap-3 rounded-2xl border px-5 py-3.5 backdrop-blur-md transition ${
            dirtyBlocks.length > 0
              ? 'border-amber-500/45 bg-slate-950/95 shadow-xl shadow-black/40'
              : 'border-slate-800 bg-slate-900/90'
          }`}
        >
          <div className="flex flex-wrap items-center gap-2.5 text-xs">
            {savedAllBanner && dirtyBlocks.length === 0 ? (
              <span className="inline-flex items-center gap-1.5 font-semibold text-emerald-400">
                <CheckCircle2 className="h-4 w-4" />
                Todas as alterações foram salvas!
              </span>
            ) : dirtyBlocks.length > 0 ? (
              <>
                <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-500/40 bg-amber-500/15 px-3 py-1 font-semibold text-amber-300">
                  ● {dirtyBlocks.length}{' '}
                  {dirtyBlocks.length === 1
                    ? 'bloco alterado'
                    : 'blocos alterados'}
                </span>
                <span className="text-slate-300">
                  <strong>{totalChangedFields}</strong>{' '}
                  {totalChangedFields === 1
                    ? 'configuração sem salvar'
                    : 'configurações sem salvar'}
                </span>
              </>
            ) : (
              <span className="text-slate-400">
                Tudo salvo — nenhuma alteração pendente.
              </span>
            )}
          </div>

          <button
            type="submit"
            disabled={savingAll || savingBlock !== null || dirtyBlocks.length === 0}
            className="inline-flex items-center gap-2 rounded-xl bg-emerald-500 px-5 py-2.5 text-sm font-semibold text-slate-950 transition hover:bg-emerald-400 disabled:cursor-not-allowed disabled:opacity-45"
          >
            <Save className="h-4 w-4" />
            {savingAll
              ? 'Salvando todos...'
              : dirtyBlocks.length > 0
                ? `Salvar Todos (${dirtyBlocks.length})`
                : 'Salvar Todos'}
          </button>
        </div>
      </form>
    </div>
  );
}
