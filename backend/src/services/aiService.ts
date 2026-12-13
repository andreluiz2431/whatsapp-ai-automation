import { AiRule, AiTrainingExample, UserSettings } from '@prisma/client';
import { config } from '../config';
import { ensureUserDefaults, prisma } from '../db';
import { emitUserEvent, logActivity } from './activityLog';
import { parsePermissions } from './authService';
import {
  CalendarConflictResult,
  checkGoogleCalendarConflicts,
  getCalendarAvailabilityPromptBlock,
  getOrCreateCalendarConfig,
} from './googleCalendarService';

export type AiProviderType = 'gemini' | 'groq' | 'ollama';

export type AiUsageFeature =
  | 'chat'
  | 'vision'
  | 'audio'
  | 'summary'
  | 'variation'
  | 'training'
  | 'test';

export interface AiUsageSummary {
  requestsToday: number;
  dailyRequestLimit: number;
  inputTokensToday: number;
  outputTokensToday: number;
  totalTokensToday: number;
  visionToday: number;
  audioToday: number;
  requestsMonth: number;
  totalTokensMonth: number;
  provider: AiProviderType;
  model: string;
}

export interface ChatTurn {
  role: 'user' | 'assistant';
  content: string;
}

export interface TrainingExtractionResult {
  suggestedExamples: Array<{
    customerMessage: string;
    idealResponse: string;
    feedbackNote: string;
  }>;
  knowledgeAdditions: string;
  promptTips: string;
}

export interface ResolvedRuleResult {
  rule: AiRule | null;
  levelLabel: 'Individual' | 'Campanha' | 'Grupo/Tag' | 'Global' | 'Padrão';
}

export interface AiReplyResult {
  text: string;
  shouldTransferToHuman: boolean;
  conversationEnded: boolean;
  conversationEndReason?: string;
  ruleName: string;
  ruleLevel: string;
}

export interface AiHealthStatus {
  provider: AiProviderType;
  model: string;
  ready: boolean;
  details: string;
}

const TRANSFER_TOKEN = '[TRANSFERIR_HUMANO]';
const CONVERSATION_END_TOKEN = '[FIM_CONVERSA]';
const CONVERSATION_END_MATCH_RE = /\[FIM_CONVERSA(?:\s*:\s*([^\]]+))?\]/i;
const CONVERSATION_END_STRIP_RE = /\[FIM_CONVERSA(?:\s*:\s*[^\]]+)?\]/gi;
const BRAZIL_TZ = 'America/Sao_Paulo';

function parseAiControlTokens(rawText: string): {
  cleanText: string;
  shouldTransferToHuman: boolean;
  conversationEnded: boolean;
  conversationEndReason?: string;
} {
  const shouldTransferToHuman = rawText.includes(TRANSFER_TOKEN);
  const endMatch = rawText.match(CONVERSATION_END_MATCH_RE);
  const conversationEnded = Boolean(endMatch);
  const rawReason = endMatch?.[1]?.replace(/\s+/g, ' ').trim();
  const conversationEndReason =
    rawReason && rawReason.length > 0 ? rawReason.slice(0, 120) : undefined;

  const cleanText = rawText
    .replace(new RegExp(TRANSFER_TOKEN.replace(/[[\]]/g, '\\$&'), 'gi'), '')
    .replace(CONVERSATION_END_STRIP_RE, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  return {
    cleanText,
    shouldTransferToHuman,
    conversationEnded,
    conversationEndReason,
  };
}

export interface ConversationRuntimeContext {
  alreadySentToday: boolean;
  recent20MinTranscript: string;
  recent20MinCount: number;
  currentTimeBrt: string;
  campaignName?: string | null;
  campaignPrompt?: string | null;
  calendarAvailabilityBlock?: string | null;
}

function getStartOfTodayBrt(now = new Date()): Date {
  // Obtém YYYY-MM-DD no fuso de São Paulo (UTC-3)
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: BRAZIL_TZ,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now);
  const year = Number(parts.find((p) => p.type === 'year')?.value || now.getUTCFullYear());
  const month = Number(parts.find((p) => p.type === 'month')?.value || now.getUTCMonth() + 1);
  const day = Number(parts.find((p) => p.type === 'day')?.value || now.getUTCDate());
  // 00:00:00 BRT = 03:00:00 UTC (Brasil não adota horário de verão atualmente)
  return new Date(Date.UTC(year, month - 1, day, 3, 0, 0, 0));
}

function formatBrtTime(date: Date): string {
  try {
    return new Intl.DateTimeFormat('pt-BR', {
      timeZone: BRAZIL_TZ,
      hour: '2-digit',
      minute: '2-digit',
    }).format(date);
  } catch {
    return date.toTimeString().slice(0, 5);
  }
}

/**
 * Rede de segurança: se já enviamos mensagem hoje para este contato e o modelo ainda
 * iniciar a resposta com uma saudação redundante ("Olá! Tudo bem? ..."), remove apenas
 * a saudação inicial preservando integralmente o restante da resposta.
 */
function stripRedundantGreeting(text: string, contactName?: string | null): string {
  const trimmed = text.trim();
  if (!trimmed) return trimmed;

  const firstName = (contactName || '').trim().split(/\s+/)[0] || '';
  const escapedName = firstName
    ? firstName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    : '';

  const namePart = escapedName ? `(?:\\s+${escapedName})?` : '(?:\\s+[A-ZÀ-Ú][a-zà-ú]+)?';
  const greetingRegex = new RegExp(
    `^(?:ol[áa]|oi+|oie+|e\\s+a[íi]|fala|bom\\s+dia|boa\\s+tarde|boa\\s+noite|sauda[çc][õo]es)(?:[,!\\s]+${namePart})?[,!\\s.]*(?:(?:tudo\\s+(?:bem|certo|ótimo|joia)|como\\s+(?:vai|está|voce\\s+est[áa]|voc[êe]\\s+est[áa]))[?!.,\\s]*)?`,
    'i'
  );

  const match = trimmed.match(greetingRegex);
  if (!match || match[0].length === 0) return trimmed;

  const remainder = trimmed.slice(match[0].length).replace(/^[\s,.\-–—!:;]+/, '').trim();
  // Só remove se restar conteúdo real de resposta (evita esvaziar mensagens muito curtas)
  if (remainder.length < 12) return trimmed;

  return remainder.charAt(0).toUpperCase() + remainder.slice(1);
}

const TONE_DIRECTIVES: Record<string, string> = {
  CONSULTATIVE:
    'Consultivo e profissional: seja claro, educado, prestativo e transmita confiança, orientando o cliente de forma natural.',
  CASUAL:
    'Descontraído e amigável: escreva de forma leve, próxima e natural como em uma conversa real de WhatsApp, mantendo respeito e clareza.',
  FORMAL:
    'Formal e corporativo: utilize linguagem polida, respeitosa e estruturada, evitando gírias e abreviações informais.',
  DIRECT:
    'Direto e objetivo: vá direto ao ponto com respostas enxutas, claras e sem rodeios desnecessários.',
  EMPATHETIC:
    'Empático e acolhedor: demonstre compreensão, paciência e cuidado genuíno antes de propor a solução.',
  PERSUASIVE:
    'Comercial e persuasivo: destaque benefícios práticos, responda objeções com segurança e conduza naturalmente para o próximo passo sem ser invasivo.',
};

const FLEXIBILITY_CONFIG: Record<
  string,
  { temperature: number; instruction: string }
> = {
  STRICT: {
    temperature: 0.35,
    instruction:
      'Siga os exemplos de treinamento de forma rigorosa e fiel, mantendo redação, estrutura e abordagem muito próximas ao aprovado (adaptando apenas nome e pequenos detalhes do cliente).',
  },
  BALANCED: {
    temperature: 0.65,
    instruction:
      'Use os exemplos de treinamento como referência forte de conteúdo, precisão e estilo, mas adapte naturalmente a construção das frases ao contexto atual da conversa.',
  },
  FLEXIBLE: {
    temperature: 0.85,
    instruction:
      'Use os exemplos de treinamento APENAS como referência de assertividade, regras e fatos corretos — NÃO copie o texto ao pé da letra. Reescreva livremente de forma natural, humana e variada conforme o jeito que o cliente falou, preservando 100% da precisão das informações.',
  },
};

const LENGTH_DIRECTIVES: Record<string, string> = {
  SHORT:
    'Tamanho da resposta: bem curto e objetivo (preferencialmente 1 a 2 frases rápidas).',
  MEDIUM:
    'Tamanho da resposta: equilibrado para WhatsApp (2 a 4 frases claras e fáceis de ler no celular).',
  DETAILED:
    'Tamanho da resposta: detalhado quando o assunto exigir, explicando bem os pontos de forma organizada e legível no WhatsApp.',
};

const EMOJI_DIRECTIVES: Record<string, string> = {
  NONE: 'Emojis: NÃO utilize emojis nas respostas.',
  LIGHT:
    'Emojis: use com moderação (no máximo 1 ou 2 emojis discretos quando fizer sentido natural).',
  EXPRESSIVE:
    'Emojis: use emojis de forma calorosa e amigável para deixar a conversa próxima, sem atrapalhar a leitura.',
};

function resolveResponseStyle(rule: AiRule | null, settings: UserSettings) {
  const toneKey = (
    rule?.responseTone ||
    settings.responseTone ||
    'CONSULTATIVE'
  ).toUpperCase();
  const flexKey = (
    rule?.trainingFlexibility ||
    settings.trainingFlexibility ||
    'BALANCED'
  ).toUpperCase();
  const lengthKey = (
    rule?.responseLength ||
    settings.responseLength ||
    'MEDIUM'
  ).toUpperCase();
  const emojiKey = (
    rule?.emojiStyle ||
    settings.emojiStyle ||
    'LIGHT'
  ).toUpperCase();

  const flex = FLEXIBILITY_CONFIG[flexKey] || FLEXIBILITY_CONFIG.BALANCED;

  return {
    toneDirective: TONE_DIRECTIVES[toneKey] || TONE_DIRECTIVES.CONSULTATIVE,
    flexibilityInstruction: flex.instruction,
    temperature: flex.temperature,
    lengthDirective: LENGTH_DIRECTIVES[lengthKey] || LENGTH_DIRECTIVES.MEDIUM,
    emojiDirective: EMOJI_DIRECTIVES[emojiKey] || EMOJI_DIRECTIVES.LIGHT,
    customStyleNote: (settings.customStyleNote || '').trim(),
  };
}

export async function getUserSettings(userId: string): Promise<UserSettings> {
  let settings = await prisma.userSettings.findUnique({ where: { userId } });
  if (!settings) {
    await ensureUserDefaults(userId, false);
    settings = await prisma.userSettings.findUnique({ where: { userId } });
  }
  if (!settings) {
    throw new Error('Configurações do usuário não encontradas.');
  }
  return settings;
}

/**
 * Resolve a regra de IA do usuário seguindo a hierarquia:
 * 1. Individual (contato específico)
 * 2. Fluxo específico atribuído à conversa (ex: via campanha)
 * 3. Grupo / Tag do contato
 * 4. Global (padrão)
 */
export async function resolveRuleForContact(
  userId: string,
  contactId: string,
  assignedRuleId?: string | null
): Promise<ResolvedRuleResult> {
  const contactRule = await prisma.aiRule.findFirst({
    where: { userId, scope: 'CONTACT', contactId, isActive: true },
    orderBy: { updatedAt: 'desc' },
  });
  if (contactRule) {
    return { rule: contactRule, levelLabel: 'Individual' };
  }

  if (assignedRuleId) {
    const campaignRule = await prisma.aiRule.findFirst({
      where: { id: assignedRuleId, userId, isActive: true },
    });
    if (campaignRule) {
      return { rule: campaignRule, levelLabel: 'Campanha' };
    }
  }

  const contactTags = await prisma.contactTag.findMany({
    where: { contactId },
    select: { tagId: true },
  });
  if (contactTags.length > 0) {
    const tagIds = contactTags.map((t) => t.tagId);
    const tagRule = await prisma.aiRule.findFirst({
      where: { userId, scope: 'TAG', tagId: { in: tagIds }, isActive: true },
      orderBy: { updatedAt: 'desc' },
    });
    if (tagRule) {
      return { rule: tagRule, levelLabel: 'Grupo/Tag' };
    }
  }

  const globalRule = await prisma.aiRule.findFirst({
    where: { userId, scope: 'GLOBAL', isActive: true },
    orderBy: { updatedAt: 'desc' },
  });
  if (globalRule) {
    return { rule: globalRule, levelLabel: 'Global' };
  }

  return { rule: null, levelLabel: 'Padrão' };
}

const PT_STOPWORDS = new Set([
  'a', 'o', 'e', 'de', 'do', 'da', 'dos', 'das', 'em', 'no', 'na', 'nos', 'nas',
  'um', 'uma', 'uns', 'umas', 'para', 'pra', 'por', 'com', 'sem', 'sob', 'sobre',
  'que', 'qual', 'quais', 'quem', 'onde', 'como', 'quando', 'porque', 'se',
  'mas', 'ou', 'ao', 'aos', 'as', 'os', 'eu', 'voce', 'voces', 'ele', 'ela',
  'eles', 'elas', 'meu', 'minha', 'seu', 'sua', 'nosso', 'nossa', 'este',
  'esta', 'isso', 'isto', 'esse', 'essa', 'aquele', 'aquela', 'aqui', 'ali',
  'nao', 'sim', 'muito', 'mais', 'menos', 'bem', 'mal', 'ainda', 'tambem',
  'apenas', 'tudo', 'todo', 'toda', 'todos', 'todas', 'tem', 'tenho', 'estou',
  'estao', 'foi', 'vai', 'vou', 'pode', 'posso', 'preciso', 'quero', 'ola',
  'oie', 'bom', 'boa', 'dia', 'tarde', 'noite', 'obrigado', 'obrigada',
  'valeu', 'favor', 'ajuda', 'fazer', 'feito', 'dar', 'ver', 'esta', 'estava',
  'estamos', 'estao', 'aqui', 'agora', 'hoje', 'ontem', 'amanha', 'pelo', 'pela',
]);

function normalizeSearchText(text: string): string {
  return String(text || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s/-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractMeaningfulTokens(text: string): string[] {
  const norm = normalizeSearchText(text);
  if (!norm) return [];
  return Array.from(
    new Set(
      norm
        .split(/[\s/-]+/)
        .map((t) => t.trim())
        .filter((t) => t.length >= 3 && !PT_STOPWORDS.has(t))
    )
  );
}

/**
 * Classificador ultrarrápido opcional (timeout curto de 2.5s) usando Groq ou Gemini
 * apenas quando a busca local por categoria/palavras-chave não encontra correspondência exata.
 */
async function classifyMessageCategoryFast(
  settings: UserSettings,
  categories: string[],
  customerText: string
): Promise<string | null> {
  if (categories.length < 2) return null;

  const geminiKey = (settings.geminiApiKey || '').trim();
  const groqKey = (settings.groqApiKey || '').trim();
  if (!geminiKey && !groqKey) return null;

  const prompt = [
    'Classifique a mensagem do cliente abaixo em EXATAMENTE UMA das categorias disponíveis, ou responda NENHUMA se for apenas saudação/assunto sem relação.',
    `Categorias disponíveis: ${categories.join(' | ')}`,
    `Mensagem do cliente: "${customerText.slice(0, 350)}"`,
    'Responda APENAS o nome exato de uma categoria da lista acima ou a palavra NENHUMA, sem explicações.',
  ].join('\n');

  const matchCategory = (rawText: string): string | null => {
    const raw = rawText.trim().replace(/^["'`]+|["'`]+$/g, '');
    if (!raw || normalizeSearchText(raw) === 'nenhuma') return null;

    const normRaw = normalizeSearchText(raw);
    const exact = categories.find((c) => normalizeSearchText(c) === normRaw);
    if (exact) return exact;

    const partial = categories.find(
      (c) =>
        normRaw.includes(normalizeSearchText(c)) ||
        normalizeSearchText(c).includes(normRaw)
    );
    return partial || null;
  };

  // Prefere Groq (llama-3.1-8b-instant, ~150ms) se for o provedor principal ou se não houver chave Gemini
  const tryGroqFirst =
    Boolean(groqKey) && (settings.aiProvider === 'groq' || !geminiKey);

  if (tryGroqFirst && groqKey) {
    try {
      const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${groqKey}`,
        },
        signal: AbortSignal.timeout(2500),
        body: JSON.stringify({
          model: 'openai/gpt-oss-20b',
          messages: [{ role: 'user', content: prompt }],
          temperature: 0,
          max_tokens: 40,
        }),
      });
      if (res.ok) {
        const data = (await res.json()) as {
          choices?: Array<{ message?: { content?: string } }>;
        };
        const content = data.choices?.[0]?.message?.content || '';
        const matched = matchCategory(content);
        if (matched) return matched;
        if (normalizeSearchText(content) === 'nenhuma') return null;
      }
    } catch {
      // tenta Gemini se disponível
    }
  }

  if (!geminiKey) return null;

  const model = settings.geminiModel || config.geminiModel;
  try {
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
      model
    )}:generateContent?key=${encodeURIComponent(geminiKey)}`;
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(2500),
      body: JSON.stringify({
        contents: [{ role: 'user', parts: [{ text: prompt }] }],
        generationConfig: { temperature: 0, maxOutputTokens: 40 },
      }),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string; thought?: boolean }> } }>;
    };
    const parts = data.candidates?.[0]?.content?.parts || [];
    const visible = parts.filter((p) => !p.thought && p.text);
    const raw = (visible.length > 0 ? visible : parts)
      .map((p) => p.text || '')
      .join('');
    return matchCategory(raw);
  } catch {
    return null;
  }
}

/**
 * Seleciona apenas os exemplos de treinamento relevantes para a categoria/assunto
 * da mensagem atual do cliente (economiza tokens e acelera muito as respostas da IA).
 */
async function selectRelevantTrainingExamples(
  userId: string,
  ruleId: string | null | undefined,
  settings: UserSettings,
  recentCustomerMessages: string[]
): Promise<{
  examples: AiTrainingExample[];
  matchedCategories: string[];
  totalAvailable: number;
  strategy: string;
}> {
  const all = await prisma.aiTrainingExample.findMany({
    where: {
      userId,
      isActive: true,
      OR: ruleId ? [{ ruleId }, { ruleId: null }] : [{ ruleId: null }],
    },
    orderBy: { updatedAt: 'desc' },
  });

  if (all.length <= 4) {
    return {
      examples: all,
      matchedCategories: [],
      totalAvailable: all.length,
      strategy: 'all_small',
    };
  }

  const cleanMsgs = recentCustomerMessages
    .map((m) => m.trim())
    .filter(Boolean)
    .slice(-3);

  if (cleanMsgs.length === 0) {
    return {
      examples: all.slice(0, 4),
      matchedCategories: [],
      totalAvailable: all.length,
      strategy: 'no_query_fallback',
    };
  }

  const latestMsg = cleanMsgs[cleanMsgs.length - 1];
  const combinedText = cleanMsgs.join(' ');
  const latestNorm = normalizeSearchText(latestMsg);
  const combinedNorm = normalizeSearchText(combinedText);
  const latestTokens = extractMeaningfulTokens(latestMsg);
  const combinedTokens = extractMeaningfulTokens(combinedText);

  // 1) Pontuação lexical rápida (0ms) em categorias, palavras-chave e textos dos exemplos
  const scored = all.map((ex) => {
    let score = 0;
    const catNorm = normalizeSearchText(ex.category || '');
    const catTokens = extractMeaningfulTokens(ex.category || '');
    const kwList = (ex.keywords || '')
      .split(',')
      .map((k) => normalizeSearchText(k))
      .filter((k) => k.length >= 2);
    const custTokens = extractMeaningfulTokens(ex.customerMessage);
    const idealTokens = extractMeaningfulTokens(ex.idealResponse);

    // Match na categoria
    if (catNorm && latestNorm.includes(catNorm)) score += 14;
    else if (catNorm && combinedNorm.includes(catNorm)) score += 9;

    for (const ct of catTokens) {
      if (latestTokens.includes(ct)) score += 6;
      else if (combinedTokens.includes(ct)) score += 3.5;
    }

    // Match nas palavras-chave específicas (softwares, siglas, sintomas)
    for (const kw of kwList) {
      if (latestNorm.includes(kw)) score += 9;
      else if (combinedNorm.includes(kw)) score += 5;
      else {
        const kwTokens = extractMeaningfulTokens(kw);
        for (const kt of kwTokens) {
          if (latestTokens.includes(kt)) score += 4.5;
          else if (combinedTokens.includes(kt)) score += 2.5;
        }
      }
    }

    // Match no texto da pergunta exemplo do cliente
    for (const tok of custTokens) {
      if (latestTokens.includes(tok)) score += 3;
      else if (combinedTokens.includes(tok)) score += 1.5;
    }

    // Match leve na resposta ideal
    for (const tok of idealTokens) {
      if (latestTokens.includes(tok)) score += 1;
    }

    // Leve prioridade para exemplos da regra específica (vs global)
    if (score > 0 && ruleId && ex.ruleId === ruleId) {
      score += 1.5;
    }

    return { ex, score, catKey: (ex.category || '').trim() };
  });

  // Agrupa pontuação por categoria existente
  const catMap = new Map<
    string,
    { category: string; items: typeof scored; maxScore: number; totalScore: number }
  >();
  for (const s of scored) {
    if (!s.catKey) continue;
    const entry = catMap.get(s.catKey) || {
      category: s.catKey,
      items: [],
      maxScore: 0,
      totalScore: 0,
    };
    entry.items.push(s);
    if (s.score > entry.maxScore) entry.maxScore = s.score;
    entry.totalScore += s.score;
    catMap.set(s.catKey, entry);
  }

  const rankedCategories = Array.from(catMap.values())
    .map((c) => {
      const sortedItems = [...c.items].sort((a, b) => b.score - a.score);
      const topSum = sortedItems.slice(0, 3).reduce((acc, x) => acc + x.score, 0);
      return {
        ...c,
        items: sortedItems,
        rankScore: c.maxScore + topSum * 0.25,
      };
    })
    .sort((a, b) => b.rankScore - a.rankScore);

  const MAX_SELECTED = 6;

  // Caso A: Categoria identificada com clareza pela pontuação local
  if (rankedCategories.length > 0 && rankedCategories[0].maxScore >= 5) {
    const primaryCat = rankedCategories[0];
    const pickedCategories = [primaryCat];
    if (
      rankedCategories.length > 1 &&
      rankedCategories[1].maxScore >= 6 &&
      rankedCategories[1].rankScore >= primaryCat.rankScore * 0.65
    ) {
      pickedCategories.push(rankedCategories[1]);
    }

    const pickedSet = new Set(pickedCategories.map((c) => c.category));
    const candidates = scored
      .filter((s) => pickedSet.has(s.catKey) || (!s.catKey && s.score >= 6))
      .sort((a, b) => b.score - a.score)
      .slice(0, MAX_SELECTED)
      .map((s) => s.ex);

    console.log(
      `[AI][Context] Categoria(s) identificada(s): ${Array.from(pickedSet).join(
        ', '
      )} — enviando ${candidates.length}/${all.length} exemplo(s) (local)`
    );
    return {
      examples: candidates,
      matchedCategories: Array.from(pickedSet),
      totalAvailable: all.length,
      strategy: 'local_category',
    };
  }

  // Caso B: Nenhuma categoria bateu exatamente no léxico — tenta exemplos sem categoria que bateram forte
  const directMatches = scored
    .filter((s) => s.score >= 5)
    .sort((a, b) => b.score - a.score)
    .slice(0, MAX_SELECTED)
    .map((s) => s.ex);

  if (directMatches.length > 0) {
    console.log(
      `[AI][Context] Correspondência direta por texto — enviando ${directMatches.length}/${all.length} exemplo(s)`
    );
    return {
      examples: directMatches,
      matchedCategories: Array.from(
        new Set(directMatches.map((e) => (e.category || '').trim()).filter(Boolean))
      ),
      totalAvailable: all.length,
      strategy: 'local_text',
    };
  }

  // Caso C: Classificador semântico ultrarrápido (somente quando há >= 2 categorias e mensagem tem substância)
  const uniqueCategories = Array.from(catMap.keys());
  if (uniqueCategories.length >= 2 && latestTokens.length >= 1) {
    const aiCategory = await classifyMessageCategoryFast(
      settings,
      uniqueCategories,
      combinedText
    );
    if (aiCategory && catMap.has(aiCategory)) {
      const catExamples = catMap
        .get(aiCategory)!
        .items.slice(0, MAX_SELECTED)
        .map((s) => s.ex);
      console.log(
        `[AI][Context] Categoria identificada via classificador IA: "${aiCategory}" — enviando ${catExamples.length}/${all.length} exemplo(s)`
      );
      return {
        examples: catExamples,
        matchedCategories: [aiCategory],
        totalAvailable: all.length,
        strategy: 'ai_category',
      };
    }
  }

  // Caso D: Saudação simples ou assunto fora das categorias — envia no máximo 2 exemplos gerais/recentes para manter resposta ultrarrápida
  const fallbackSmall = all.slice(0, 2);
  console.log(
    `[AI][Context] Nenhuma categoria específica detectada — enviando ${fallbackSmall.length}/${all.length} exemplo(s) leve(s)`
  );
  return {
    examples: fallbackSmall,
    matchedCategories: [],
    totalAvailable: all.length,
    strategy: 'light_fallback',
  };
}

function buildSystemPrompt(
  rule: AiRule | null,
  contactName: string | null,
  trainingExamples: AiTrainingExample[] = [],
  settings?: UserSettings | null,
  runtimeContext?: ConversationRuntimeContext
): string {
  const objective =
    rule?.objective ||
    'Ajudar o cliente de forma educada, objetiva e prestativa.';
  const ruleToneExtra = (rule?.toneOfVoice || '').trim();
  const knowledge =
    rule?.knowledgeBase || 'Nenhuma base adicional informada.';
  const stopCondition =
    rule?.stopCondition ||
    'Se o cliente pedir explicitamente para falar com um humano ou apresentar um problema crítico.';

  const style = settings ? resolveResponseStyle(rule, settings) : null;

  const toneBlockLines = [
    style
      ? `- Tonalidade principal: ${style.toneDirective}`
      : `- Tonalidade: ${ruleToneExtra || 'Cordial, natural e direto (estilo WhatsApp).'}`,
    style && ruleToneExtra
      ? `- Nuances específicas deste fluxo: ${ruleToneExtra}`
      : '',
    style ? `- ${style.lengthDirective}` : '',
    style ? `- ${style.emojiDirective}` : '',
    style && style.customStyleNote
      ? `- Diretriz geral de estilo da conta: ${style.customStyleNote}`
      : '',
  ].filter(Boolean);

  const examplesInstruction =
    style?.flexibilityInstruction ||
    'Use estes exemplos reais e correções como referência prioritária de estilo e precisão:';

  const examplesBlock =
    trainingExamples.length > 0
      ? [
          '',
          '### EXEMPLOS DE ATENDIMENTO APROVADOS (TREINAMENTO)',
          examplesInstruction,
          ...trainingExamples.map((ex, idx) =>
            [
              `Exemplo ${idx + 1}:`,
              `- Cliente: ${ex.customerMessage}`,
              `- Resposta ideal: ${ex.idealResponse}`,
              ex.feedbackNote ? `- Observação: ${ex.feedbackNote}` : '',
            ]
              .filter(Boolean)
              .join('\n')
          ),
        ].join('\n')
      : '';

  const continuityBlockLines: string[] = [];
  if (runtimeContext) {
    continuityBlockLines.push('', '### CONTINUIDADE DA CONVERSA E REGRA DE SAUDAÇÃO');
    continuityBlockLines.push(`- Horário atual (Brasília): ${runtimeContext.currentTimeBrt}.`);
    if (runtimeContext.alreadySentToday) {
      continuityBlockLines.push(
        '- REGRA CRÍTICA DE SAUDAÇÃO: JÁ FOI ENVIADA MENSAGEM PARA ESTE CONTATO HOJE. É PROIBIDO iniciar a resposta com saudações repetitivas como "Olá", "Oi", "Bom dia", "Boa tarde", "Boa noite" ou "Tudo bem?". Continue a conversa diretamente de onde ela parou.'
      );
    } else {
      continuityBlockLines.push(
        '- Ainda não foi enviada nenhuma mensagem nossa para este contato hoje. Se for o primeiro contato do dia, você pode fazer uma saudação breve e natural.'
      );
    }

    if (runtimeContext.recent20MinTranscript) {
      continuityBlockLines.push(
        `- ANDAMENTO DOS ÚLTIMOS 20 MINUTOS (${runtimeContext.recent20MinCount} mensagem(ns)): analise TODO o contexto abaixo antes de responder — NÃO responda olhando apenas a última mensagem isolada. Evite repetir perguntas ou informações já ditas:`,
        runtimeContext.recent20MinTranscript
      );
    }
  }

  const campaignBlockLines: string[] = [];
  const trimmedCampaignPrompt = (runtimeContext?.campaignPrompt || '').trim();
  if (trimmedCampaignPrompt) {
    campaignBlockLines.push(
      '',
      '### INSTRUÇÕES ESPECÍFICAS DESTA CAMPANHA (PRIORIDADE ALTA PARA CONDUZIR ESTA CONVERSA)'
    );
    if (runtimeContext?.campaignName?.trim()) {
      campaignBlockLines.push(`Campanha ativa: ${runtimeContext.campaignName.trim()}`);
    }
    campaignBlockLines.push(
      'Este contato recebeu um disparo de campanha. Siga prioritariamente estas orientações sobre como conduzir a conversa:',
      trimmedCampaignPrompt
    );
  }

  return [
    'Você é um assistente virtual de atendimento no WhatsApp.',
    contactName ? `Nome do contato: ${contactName}.` : '',
    '',
    '### OBJETIVO DA CONVERSA',
    objective,
    ...campaignBlockLines,
    '',
    '### TOM DE VOZ E ESTILO DE RESPOSTA',
    ...toneBlockLines,
    ...continuityBlockLines,
    '',
    '### INFORMAÇÕES DE CONTEXTO / BASE DE CONHECIMENTO',
    knowledge,
    examplesBlock,
    runtimeContext?.calendarAvailabilityBlock
      ? `\n${runtimeContext.calendarAvailabilityBlock}`
      : '',
    '',
    '### CONDIÇÃO DE PARADA / TRANSFERÊNCIA PARA HUMANO',
    stopCondition,
    '',
    '### REGRAS OBRIGATÓRIAS DE RESPOSTA',
    '- Responda em português do Brasil (a menos que o cliente escreva em outro idioma).',
    '- Mantenha as mensagens naturais e fáceis de ler no WhatsApp (evite blocos enormes de texto ou markdown excessivo).',
    '- Sempre considere o andamento completo da conversa (especialmente os últimos 20 minutos) antes de responder, garantindo coerência e evitando repetir perguntas ou saudações.',
    '- Mesmo ao variar ou adaptar a forma de escrever, mantenha 100% de assertividade nas informações, valores, prazos e regras da base de conhecimento e dos exemplos.',
    '- Não invente preços, promessas ou dados que não estejam na base de conhecimento.',
    `- Se a CONDIÇÃO DE PARADA for atingida, informe educadamente que um atendente humano dará continuidade e inclua exatamente a tag ${TRANSFER_TOKEN} no final da mensagem.`,
    ...(settings?.alertOnConversationEnd
      ? [
          '',
          '### DETECÇÃO DE FIM DE CONVERSA (ALERTA PARA REVISÃO HUMANA)',
          `- Se ficar claro pelo histórico e pela última mensagem que a conversa chegou a um encerramento natural (ex.: cliente agradeceu e se despediu, confirmou que a dúvida/problema foi resolvido, confirmou conclusão de pedido/agendamento sem novas pendências, ou encerrou com "obrigado", "valeu", "resolvido", "tudo certo", "até mais"), responda normalmente de forma cordial e inclua exatamente a tag ${CONVERSATION_END_TOKEN} (ou [FIM_CONVERSA: motivo bem curto]) no final da mensagem.`,
          `- NÃO inclua ${CONVERSATION_END_TOKEN} se o cliente ainda tiver dúvidas abertas, estiver no meio de uma negociação/suporte ou tiver acabado de iniciar o contato.`,
        ]
      : []),
  ]
    .filter(Boolean)
    .join('\n');
}

async function sleepMs(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function listAvailableGeminiModels(userId: string): Promise<string[]> {
  const settings = await getUserSettings(userId);
  const apiKey = settings.geminiApiKey;
  if (!apiKey) return [];

  try {
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(
        apiKey
      )}`
    );
    if (!res.ok) return [];
    const data = (await res.json()) as {
      models?: Array<{
        name?: string;
        supportedGenerationMethods?: string[];
      }>;
    };
    return (data.models || [])
      .filter(
        (m) =>
          m.name?.startsWith('models/gemini-') &&
          m.supportedGenerationMethods?.includes('generateContent')
      )
      .map((m) => (m.name || '').replace(/^models\//, ''));
  } catch {
    return [];
  }
}

const DEFAULT_GROQ_MODEL = 'openai/gpt-oss-120b';
const DEFAULT_GROQ_VISION_MODEL = 'qwen/qwen-3.8-27b';
const PREFERRED_GROQ_MODELS = [
  'openai/gpt-oss-120b',
  'qwen/qwen-3.8-27b',
  'openai/gpt-oss-20b',
];

export async function listAvailableGroqModels(userId: string): Promise<string[]> {
  const settings = await getUserSettings(userId);
  const apiKey = (settings.groqApiKey || '').trim();
  if (!apiKey) return [];

  try {
    const res = await fetch('https://api.groq.com/openai/v1/models', {
      headers: { Authorization: `Bearer ${apiKey}` },
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) return [];
    const data = (await res.json()) as {
      data?: Array<{ id?: string; active?: boolean }>;
    };
    return (data.data || [])
      .filter((m) => {
        const id = (m.id || '').toLowerCase();
        if (!id || m.active === false) return false;
        // Filtra fora modelos de áudio/guard/tts/moderação para listar apenas modelos de chat/visão
        return (
          !id.includes('whisper') &&
          !id.includes('guard') &&
          !id.includes('tts') &&
          !id.includes('playai') &&
          !id.includes('orpheus') &&
          !id.includes('safety') &&
          !id.includes('distil-whisper')
        );
      })
      .map((m) => m.id as string)
      .sort((a, b) => a.localeCompare(b));
  } catch {
    return [];
  }
}

export async function getAiUsageSummary(
  userId: string
): Promise<AiUsageSummary> {
  const startOfDay = new Date();
  startOfDay.setHours(0, 0, 0, 0);

  const startOfMonth = new Date();
  startOfMonth.setDate(1);
  startOfMonth.setHours(0, 0, 0, 0);

  const [settings, todayAgg, visionToday, audioToday, monthAgg] = await Promise.all([
    getUserSettings(userId),
    prisma.aiUsageLog.aggregate({
      where: { userId, createdAt: { gte: startOfDay } },
      _count: { id: true },
      _sum: { inputTokens: true, outputTokens: true, totalTokens: true },
    }),
    prisma.aiUsageLog.count({
      where: { userId, feature: 'vision', createdAt: { gte: startOfDay } },
    }),
    prisma.aiUsageLog.count({
      where: { userId, feature: 'audio', createdAt: { gte: startOfDay } },
    }),
    prisma.aiUsageLog.aggregate({
      where: { userId, createdAt: { gte: startOfMonth } },
      _count: { id: true },
      _sum: { totalTokens: true },
    }),
  ]);

  const rawProvider = (settings.aiProvider || 'gemini').toLowerCase();
  const provider: AiProviderType =
    rawProvider === 'ollama'
      ? 'ollama'
      : rawProvider === 'groq'
        ? 'groq'
        : 'gemini';
  const model =
    provider === 'ollama'
      ? settings.ollamaModel || config.ollamaModel
      : provider === 'groq'
        ? settings.groqModel || DEFAULT_GROQ_MODEL
        : settings.geminiModel || config.geminiModel;

  return {
    requestsToday: todayAgg._count.id || 0,
    dailyRequestLimit: Math.max(1, settings.dailyAiRequestLimit || 250),
    inputTokensToday: todayAgg._sum.inputTokens || 0,
    outputTokensToday: todayAgg._sum.outputTokens || 0,
    totalTokensToday: todayAgg._sum.totalTokens || 0,
    visionToday,
    audioToday,
    requestsMonth: monthAgg._count.id || 0,
    totalTokensMonth: monthAgg._sum.totalTokens || 0,
    provider,
    model,
  };
}

async function recordAiUsage(
  userId: string,
  provider: AiProviderType,
  model: string,
  feature: AiUsageFeature,
  inputTokens: number,
  outputTokens: number,
  totalTokens?: number
): Promise<void> {
  try {
    const safeIn = Math.max(0, Math.round(inputTokens || 0));
    const safeOut = Math.max(0, Math.round(outputTokens || 0));
    const safeTotal = Math.max(safeIn + safeOut, Math.round(totalTokens || 0));

    await prisma.aiUsageLog.create({
      data: {
        userId,
        provider,
        model,
        feature,
        inputTokens: safeIn,
        outputTokens: safeOut,
        totalTokens: safeTotal,
      },
    });

    const summary = await getAiUsageSummary(userId);
    emitUserEvent(userId, 'ai:usage', summary);
  } catch (err) {
    console.error('[AiUsage] Falha ao registrar uso da IA:', err);
  }
}

async function callGeminiSingleModel(
  apiKey: string,
  model: string,
  systemPrompt: string,
  contents: Array<{ role: string; parts: Array<{ text: string }> }>,
  temperature = 0.7
): Promise<
  | {
      ok: true;
      text: string;
      inputTokens: number;
      outputTokens: number;
      totalTokens: number;
    }
  | { ok: false; status: number; errText: string }
> {
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
    model
  )}:generateContent?key=${encodeURIComponent(apiKey)}`;

  const response = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      systemInstruction: {
        parts: [{ text: systemPrompt }],
      },
      contents,
      generationConfig: {
        temperature,
        maxOutputTokens: 4096,
      },
    }),
  });

  if (!response.ok) {
    const errText = await response.text();
    return { ok: false, status: response.status, errText };
  }

  const data = (await response.json()) as {
    candidates?: Array<{
      content?: { parts?: Array<{ text?: string; thought?: boolean }> };
      finishReason?: string;
    }>;
    usageMetadata?: {
      promptTokenCount?: number;
      candidatesTokenCount?: number;
      totalTokenCount?: number;
    };
  };

  const parts = data.candidates?.[0]?.content?.parts || [];
  const visibleParts = parts.filter((p) => !p.thought && p.text);
  const text = (visibleParts.length > 0 ? visibleParts : parts)
    .map((p) => p.text || '')
    .join('')
    .trim();

  if (!text) {
    const reason = data.candidates?.[0]?.finishReason || 'UNKNOWN';
    return {
      ok: false,
      status: 500,
      errText: `A API Gemini retornou uma resposta vazia (finishReason: ${reason}).`,
    };
  }

  const inputTokens =
    data.usageMetadata?.promptTokenCount ??
    Math.ceil(
      (systemPrompt.length +
        contents.reduce((a, c) => a + (c.parts[0]?.text?.length || 0), 0)) /
        4
    );
  const outputTokens =
    data.usageMetadata?.candidatesTokenCount ?? Math.ceil(text.length / 4);
  const totalTokens =
    data.usageMetadata?.totalTokenCount ?? inputTokens + outputTokens;

  return { ok: true, text, inputTokens, outputTokens, totalTokens };
}

async function callGemini(
  userId: string,
  apiKey: string,
  model: string,
  systemPrompt: string,
  turns: ChatTurn[],
  feature: AiUsageFeature,
  temperature = 0.7
): Promise<string> {
  if (!apiKey) {
    throw new Error(
      'GEMINI_API_KEY não configurada na sua conta. Adicione sua chave gratuita do Google AI Studio em Configurações IA.'
    );
  }

  const contents = turns.map((t) => ({
    role: t.role === 'assistant' ? 'model' : 'user',
    parts: [{ text: t.content }],
  }));

  if (contents.length === 0) {
    contents.push({ role: 'user', parts: [{ text: 'Olá' }] });
  } else if (contents[0].role === 'model') {
    contents.unshift({ role: 'user', parts: [{ text: '(início da conversa)' }] });
  }

  let lastError = '';
  let lastStatus = 0;

  for (let attempt = 1; attempt <= 3; attempt++) {
    const res = await callGeminiSingleModel(
      apiKey,
      model,
      systemPrompt,
      contents,
      temperature
    );
    if (res.ok) {
      await recordAiUsage(
        userId,
        'gemini',
        model,
        feature,
        res.inputTokens,
        res.outputTokens,
        res.totalTokens
      );
      return res.text;
    }

    lastStatus = res.status;
    lastError = res.errText;

    if (res.status === 503 || res.status === 429) {
      if (attempt < 3) {
        await sleepMs(1500 * attempt);
        continue;
      }
    } else {
      break;
    }
  }

  if (lastStatus === 503 || lastStatus === 429 || lastStatus === 404) {
    const available = await listAvailableGeminiModels(userId);
    const fallbacks = available
      .filter(
        (m) =>
          m !== model &&
          (m.includes('flash') || m.includes('lite')) &&
          !m.includes('tts') &&
          !m.includes('image') &&
          !m.includes('audio')
      )
      .slice(0, 3);

    for (const fallbackModel of fallbacks) {
      const res = await callGeminiSingleModel(
        apiKey,
        fallbackModel,
        systemPrompt,
        contents,
        temperature
      );
      if (res.ok) {
        await recordAiUsage(
          userId,
          'gemini',
          fallbackModel,
          feature,
          res.inputTokens,
          res.outputTokens,
          res.totalTokens
        );
        await logActivity(
          userId,
          'AI',
          `Modelo principal "${model}" indisponível (${lastStatus}); resposta gerada via fallback "${fallbackModel}".`,
          'WARN'
        );
        return res.text;
      }
    }
  }

  throw new Error(`Erro Gemini API (${lastStatus}): ${lastError.slice(0, 300)}`);
}

async function callOllama(
  userId: string,
  baseUrl: string,
  model: string,
  systemPrompt: string,
  turns: ChatTurn[],
  feature: AiUsageFeature,
  temperature = 0.7
): Promise<string> {
  const cleanUrl = baseUrl.replace(/\/+$/, '');
  const endpoint = `${cleanUrl}/api/chat`;

  const messages = [
    { role: 'system', content: systemPrompt },
    ...turns.map((t) => ({
      role: t.role,
      content: t.content,
    })),
  ];

  const response = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    signal: AbortSignal.timeout(120000),
    body: JSON.stringify({
      model,
      messages,
      stream: false,
      options: { temperature },
    }),
  });

  if (!response.ok) {
    const errText = await response.text();
    throw new Error(`Erro Ollama (${response.status}): ${errText.slice(0, 300)}`);
  }

  const data = (await response.json()) as {
    message?: { content?: string };
    prompt_eval_count?: number;
    eval_count?: number;
  };

  const text = data.message?.content?.trim();
  if (!text) {
    throw new Error('O Ollama retornou uma resposta vazia.');
  }

  const inputTokens =
    data.prompt_eval_count ??
    Math.ceil(
      (systemPrompt.length +
        turns.reduce((a, t) => a + t.content.length, 0)) /
        4
    );
  const outputTokens = data.eval_count ?? Math.ceil(text.length / 4);
  await recordAiUsage(userId, 'ollama', model, feature, inputTokens, outputTokens);

  return text;
}

async function callGroq(
  userId: string,
  apiKey: string,
  model: string,
  systemPrompt: string,
  turns: ChatTurn[],
  feature: AiUsageFeature,
  temperature = 0.7
): Promise<string> {
  const cleanKey = (apiKey || '').trim();
  if (!cleanKey) {
    throw new Error(
      'GROQ_API_KEY não configurada na sua conta. Crie uma chave grátis em console.groq.com/keys e adicione em Configurações IA.'
    );
  }

  const messages = [
    { role: 'system', content: systemPrompt },
    ...(turns.length > 0
      ? turns.map((t) => ({ role: t.role, content: t.content }))
      : [{ role: 'user', content: 'Olá' }]),
  ];

  const tryGroqModel = async (modelName: string) => {
    const response = await fetch(
      'https://api.groq.com/openai/v1/chat/completions',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${cleanKey}`,
        },
        signal: AbortSignal.timeout(45000),
        body: JSON.stringify({
          model: modelName,
          messages,
          temperature,
          max_tokens: 2048,
        }),
      }
    );

    if (!response.ok) {
      const errText = await response.text();
      return { ok: false as const, status: response.status, errText };
    }

    const data = (await response.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
      usage?: {
        prompt_tokens?: number;
        completion_tokens?: number;
        total_tokens?: number;
      };
    };

    const rawText = data.choices?.[0]?.message?.content?.trim() || '';
    const text = rawText.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
    if (!text) {
      return {
        ok: false as const,
        status: 500,
        errText: 'A Groq API retornou uma resposta vazia.',
      };
    }

    const inputTokens =
      data.usage?.prompt_tokens ??
      Math.ceil(
        (systemPrompt.length +
          turns.reduce((a, t) => a + t.content.length, 0)) /
          4
      );
    const outputTokens =
      data.usage?.completion_tokens ?? Math.ceil(text.length / 4);
    const totalTokens = data.usage?.total_tokens ?? inputTokens + outputTokens;

    return { ok: true as const, text, inputTokens, outputTokens, totalTokens };
  };

  const targetModel = (model || '').trim() || DEFAULT_GROQ_MODEL;
  let lastStatus = 0;
  let lastError = '';

  for (let attempt = 1; attempt <= 2; attempt++) {
    const res = await tryGroqModel(targetModel);
    if (res.ok) {
      await recordAiUsage(
        userId,
        'groq',
        targetModel,
        feature,
        res.inputTokens,
        res.outputTokens,
        res.totalTokens
      );
      return res.text;
    }
    lastStatus = res.status;
    lastError = res.errText;
    if (res.status === 429 || res.status === 503) {
      if (attempt < 2) await sleepMs(1200);
    } else {
      break;
    }
  }

  // Fallback interno dinâmico consultando os modelos ativos reais da conta na Groq em caso de 404/429/503
  if (lastStatus === 429 || lastStatus === 503 || lastStatus === 404) {
    const liveModels = await listAvailableGroqModels(userId);
    const orderedCandidates =
      liveModels.length > 0
        ? [
            ...PREFERRED_GROQ_MODELS.filter((m) => liveModels.includes(m)),
            ...liveModels.filter((m) => !PREFERRED_GROQ_MODELS.includes(m)),
          ]
        : [...PREFERRED_GROQ_MODELS];

    const fallbackCandidates = Array.from(new Set(orderedCandidates))
      .filter((m) => m !== targetModel)
      .slice(0, 6);

    for (const fb of fallbackCandidates) {
      const res = await tryGroqModel(fb);
      if (res.ok) {
        await recordAiUsage(
          userId,
          'groq',
          fb,
          feature,
          res.inputTokens,
          res.outputTokens,
          res.totalTokens
        );
        // Se o modelo salvo na conta foi descontinuado (404), atualiza automaticamente para o modelo ativo
        if (lastStatus === 404) {
          await prisma.userSettings
            .update({
              where: { userId },
              data: { groqModel: fb },
            })
            .catch(() => {});
        }
        await logActivity(
          userId,
          'AI',
          `Modelo Groq "${targetModel}" indisponível (${lastStatus}); resposta gerada via modelo ativo "${fb}".`,
          'WARN'
        );
        return res.text;
      }
    }
  }

  throw new Error(`Erro Groq API (${lastStatus}): ${lastError.slice(0, 300)}`);
}

function resolveFeatureProvider(
  settings: UserSettings,
  feature: AiUsageFeature
): AiProviderType {
  const rawMain = (settings.aiProvider || 'gemini').toLowerCase();
  const main: AiProviderType =
    rawMain === 'ollama' ? 'ollama' : rawMain === 'groq' ? 'groq' : 'gemini';

  let choice = 'DEFAULT';
  switch (feature) {
    case 'chat':
      choice = settings.aiProviderChat || 'DEFAULT';
      break;
    case 'variation':
      choice = settings.aiProviderCampaign || 'DEFAULT';
      break;
    case 'training':
      choice = settings.aiProviderTraining || 'DEFAULT';
      break;
    case 'summary':
      choice = settings.aiProviderSummary || 'DEFAULT';
      break;
    case 'vision':
      choice = settings.aiProviderVision || 'DEFAULT';
      break;
    default:
      choice = 'DEFAULT';
  }

  const normalized = choice.toLowerCase();
  if (
    normalized === 'gemini' ||
    normalized === 'groq' ||
    normalized === 'ollama'
  ) {
    return normalized;
  }
  return main;
}

function isProviderConfiguredForFallback(
  settings: UserSettings,
  target: AiProviderType
): boolean {
  if (target === 'gemini') {
    return Boolean((settings.geminiApiKey || '').trim());
  }
  if (target === 'groq') {
    return Boolean((settings.groqApiKey || '').trim());
  }
  return Boolean(
    (settings.ollamaBaseUrl || '').trim() && (settings.ollamaModel || '').trim()
  );
}

/**
 * Retorna a cadeia ordenada de provedores de fallback configurados na conta
 * (prioriza provedores em nuvem ultrarrápidos antes do Ollama local).
 */
function getFallbackChain(
  settings: UserSettings,
  primary: AiProviderType
): AiProviderType[] {
  const preferredOrder: AiProviderType[] =
    primary === 'gemini'
      ? ['groq', 'ollama']
      : primary === 'groq'
        ? ['gemini', 'ollama']
        : ['groq', 'gemini'];
  return preferredOrder.filter((p) =>
    isProviderConfiguredForFallback(settings, p)
  );
}

const FEATURE_LABELS_PT: Record<AiUsageFeature, string> = {
  chat: 'Atendimento WhatsApp',
  variation: 'Campanhas Anti-Ban',
  training: 'Treinamento IA',
  summary: 'Resumos IA',
  vision: 'Leitura de Imagens',
  audio: 'Transcrição de Áudios',
  test: 'Teste de Conexão',
};

async function runSingleProvider(
  provider: AiProviderType,
  settings: UserSettings,
  userId: string,
  systemPrompt: string,
  turns: ChatTurn[],
  feature: AiUsageFeature,
  temperature: number
): Promise<string> {
  if (provider === 'ollama') {
    const baseUrl = settings.ollamaBaseUrl || config.ollamaBaseUrl;
    const model = settings.ollamaModel || config.ollamaModel;
    return callOllama(
      userId,
      baseUrl,
      model,
      systemPrompt,
      turns,
      feature,
      temperature
    );
  }

  if (provider === 'groq') {
    return callGroq(
      userId,
      settings.groqApiKey || '',
      settings.groqModel || DEFAULT_GROQ_MODEL,
      systemPrompt,
      turns,
      feature,
      temperature
    );
  }

  const apiKey = settings.geminiApiKey;
  const model = settings.geminiModel || config.geminiModel;
  return callGemini(
    userId,
    apiKey,
    model,
    systemPrompt,
    turns,
    feature,
    temperature
  );
}

async function invokeProvider(
  userId: string,
  systemPrompt: string,
  turns: ChatTurn[],
  feature: AiUsageFeature = 'chat',
  temperature = 0.7
): Promise<string> {
  const settings = await getUserSettings(userId);
  const primary = resolveFeatureProvider(settings, feature);

  try {
    return await runSingleProvider(
      primary,
      settings,
      userId,
      systemPrompt,
      turns,
      feature,
      temperature
    );
  } catch (primaryErr) {
    // Em 'test' testamos diretamente o provedor principal selecionado sem mascarar erros
    if (feature === 'test' || !settings.aiAutoFallback) {
      throw primaryErr;
    }

    const fallbacks = getFallbackChain(settings, primary);
    if (fallbacks.length === 0) {
      throw primaryErr;
    }

    const primaryMsg =
      primaryErr instanceof Error ? primaryErr.message : String(primaryErr);
    const featureLabel = FEATURE_LABELS_PT[feature] || feature;
    const errorsSummary: string[] = [`${primary.toUpperCase()}: ${primaryMsg}`];

    for (const nextProvider of fallbacks) {
      console.warn(
        `[AI][Fallback] (${featureLabel}) ${primary.toUpperCase()} falhou -> tentando ${nextProvider.toUpperCase()}`
      );
      await logActivity(
        userId,
        'AI',
        `Fallback automático (${featureLabel}): alternando para ${nextProvider.toUpperCase()} após falha em ${primary.toUpperCase()} (${primaryMsg}).`,
        'WARN'
      );

      try {
        return await runSingleProvider(
          nextProvider,
          settings,
          userId,
          systemPrompt,
          turns,
          feature,
          temperature
        );
      } catch (fbErr) {
        const fbMsg = fbErr instanceof Error ? fbErr.message : String(fbErr);
        errorsSummary.push(`Fallback ${nextProvider.toUpperCase()}: ${fbMsg}`);
      }
    }

    const fullError = `Falha nos provedores (${featureLabel}) — ${errorsSummary.join(' | ')}`;
    console.error(`[AI][Fallback][ERROR] ${fullError}`);
    throw new Error(fullError);
  }
}

export async function generateConversationReply(
  userId: string,
  conversationId: string
): Promise<AiReplyResult> {
  const now = new Date();
  const startOfTodayBrt = getStartOfTodayBrt(now);
  const twentyMinAgo = new Date(now.getTime() - 20 * 60 * 1000);

  const [conversation, outboundToday] = await Promise.all([
    prisma.conversation.findFirst({
      where: { id: conversationId, userId },
      include: {
        contact: true,
        messages: {
          orderBy: { createdAt: 'desc' },
          take: 30,
        },
      },
    }),
    prisma.message.findFirst({
      where: {
        conversationId,
        direction: 'OUTBOUND',
        createdAt: { gte: startOfTodayBrt },
      },
      select: { id: true },
    }),
  ]);

  if (!conversation) {
    throw new Error('Conversa não encontrada.');
  }

  const { rule, levelLabel } = await resolveRuleForContact(
    userId,
    conversation.contactId,
    conversation.activeRuleId
  );

  const settings = await getUserSettings(userId);
  const ordered = [...conversation.messages].reverse();
  const recentCustomerTexts = ordered
    .filter((m) => m.direction === 'INBOUND')
    .slice(-3)
    .map((m) =>
      [m.body, m.imageAnalysis, m.audioTranscript].filter(Boolean).join(' ')
    );

  const { examples } = await selectRelevantTrainingExamples(
    userId,
    rule?.id,
    settings,
    recentCustomerTexts
  );

  const alreadySentToday =
    Boolean(outboundToday) ||
    ordered.some(
      (m) => m.direction === 'OUTBOUND' && m.createdAt >= startOfTodayBrt
    );

  const recent20MinMsgs = ordered.filter((m) => m.createdAt >= twentyMinAgo);
  const recent20MinTranscript = recent20MinMsgs
    .map((m) => {
      const who =
        m.direction === 'INBOUND'
          ? 'Cliente'
          : m.senderType === 'HUMAN'
            ? 'Atendente Humano'
            : m.senderType === 'CAMPAIGN'
              ? 'Campanha'
              : 'Você/IA';
      const extras: string[] = [];
      if (m.imageAnalysis) extras.push(`[Imagem: ${m.imageAnalysis}]`);
      if (m.audioTranscript) extras.push(`[Áudio: ${m.audioTranscript}]`);
      const extraText = extras.length > 0 ? ` ${extras.join(' ')}` : '';
      return `  [${formatBrtTime(m.createdAt)}] ${who}: ${m.body}${extraText}`;
    })
    .join('\n');

  let calendarAvailabilityBlock: string | null = null;
  try {
    const ownerUser = await prisma.user.findUnique({
      where: { id: userId },
      select: { isOwner: true, role: true, permissionsJson: true },
    });
    const canUseCalendar =
      ownerUser &&
      (ownerUser.isOwner ||
        ownerUser.role === 'ADMIN' ||
        parsePermissions(ownerUser.permissionsJson).calendar !== false);
    if (canUseCalendar) {
      calendarAvailabilityBlock =
        await getCalendarAvailabilityPromptBlock(userId);
    }
  } catch {
    calendarAvailabilityBlock = null;
  }

  const runtimeContext: ConversationRuntimeContext = {
    alreadySentToday,
    recent20MinTranscript,
    recent20MinCount: recent20MinMsgs.length,
    currentTimeBrt: formatBrtTime(now),
    campaignName: conversation.campaignName,
    campaignPrompt: conversation.campaignAiPrompt,
    calendarAvailabilityBlock,
  };

  const style = resolveResponseStyle(rule, settings);
  const systemPrompt = buildSystemPrompt(
    rule,
    conversation.contact.name,
    examples,
    settings,
    runtimeContext
  );

  const turns: ChatTurn[] = [];
  for (const msg of ordered) {
    const role: 'user' | 'assistant' =
      msg.direction === 'INBOUND' ? 'user' : 'assistant';
    const extras: string[] = [];
    if (msg.imageAnalysis) {
      extras.push(`[Conteúdo lido da imagem enviada]: ${msg.imageAnalysis}`);
    }
    if (msg.audioTranscript) {
      extras.push(`[Transcrição do áudio enviado]: ${msg.audioTranscript}`);
    }
    const timeTag = `[${formatBrtTime(msg.createdAt)}] `;
    const baseContent =
      extras.length > 0 ? `${msg.body}\n${extras.join('\n')}` : msg.body;
    const contentText = `${timeTag}${baseContent}`;
    const prev = turns[turns.length - 1];
    if (prev && prev.role === role) {
      prev.content = `${prev.content}\n${contentText}`;
    } else {
      turns.push({ role, content: contentText });
    }
  }

  const rawText = await invokeProvider(
    userId,
    systemPrompt,
    turns,
    'chat',
    style.temperature
  );
  const parsed = parseAiControlTokens(rawText);
  let cleanText = parsed.cleanText;
  if (alreadySentToday && cleanText) {
    cleanText = stripRedundantGreeting(cleanText, conversation.contact.name);
  }

  return {
    text:
      cleanText ||
      'Vou transferir seu atendimento para um de nossos especialistas humanos agora mesmo!',
    shouldTransferToHuman: parsed.shouldTransferToHuman,
    conversationEnded: parsed.conversationEnded,
    conversationEndReason: parsed.conversationEndReason,
    ruleName: rule?.name || 'Padrão do Sistema',
    ruleLevel: levelLabel,
  };
}

export async function generateConversationSummary(
  userId: string,
  conversationId: string
): Promise<string> {
  const conversation = await prisma.conversation.findFirst({
    where: { id: conversationId, userId },
    include: {
      contact: true,
      messages: {
        orderBy: { createdAt: 'asc' },
        take: 60,
      },
    },
  });

  if (!conversation) {
    throw new Error('Conversa não encontrada.');
  }

  if (conversation.messages.length === 0) {
    return 'Ainda não há mensagens nesta conversa para resumir.';
  }

  const transcript = conversation.messages
    .map((m) => {
      const who =
        m.direction === 'INBOUND'
          ? conversation.contact.name || conversation.contact.phone
          : m.senderType === 'AI'
            ? 'IA'
            : m.senderType === 'CAMPAIGN'
              ? 'Campanha'
              : 'Humano';
      return `[${who}]: ${m.body}`;
    })
    .join('\n');

  const systemPrompt =
    'Você é um analista de atendimento executivo. Gere um resumo objetivo em português com: 1) Assunto/Interesse principal, 2) Status atual da conversa, 3) Próximo passo recomendado. Máximo de 4 frases ou tópicos curtos.';

  const summary = await invokeProvider(
    userId,
    systemPrompt,
    [{ role: 'user', content: `Resuma esta conversa de WhatsApp:\n\n${transcript}` }],
    'summary'
  );

  await prisma.conversation.update({
    where: { id: conversationId },
    data: {
      aiSummary: summary,
      aiSummaryUpdatedAt: new Date(),
    },
  });

  await logActivity(
    userId,
    'AI',
    `Resumo gerado por IA para ${conversation.contact.name || conversation.contact.phone}`,
    'INFO'
  );

  return summary;
}

export async function generateDailyExecutiveSummary(
  userId: string
): Promise<string> {
  const startOfDay = new Date();
  startOfDay.setHours(0, 0, 0, 0);

  const [todayMessages, activeConversations, campaigns] = await Promise.all([
    prisma.message.findMany({
      where: {
        createdAt: { gte: startOfDay },
        conversation: { userId },
      },
      include: { conversation: { include: { contact: true } } },
      orderBy: { createdAt: 'desc' },
      take: 120,
    }),
    prisma.conversation.count({
      where: { userId, lastMessageAt: { gte: startOfDay } },
    }),
    prisma.campaign.findMany({
      where: { userId, updatedAt: { gte: startOfDay } },
      select: {
        name: true,
        status: true,
        sentCount: true,
        failedCount: true,
        totalCount: true,
      },
    }),
  ]);

  if (todayMessages.length === 0 && campaigns.length === 0) {
    const emptySummary =
      'Nenhuma mensagem ou campanha registrada hoje até o momento.';
    await prisma.userSettings.update({
      where: { userId },
      data: { lastDailySummary: emptySummary, lastDailySummaryAt: new Date() },
    });
    return emptySummary;
  }

  const inboundCount = todayMessages.filter((m) => m.direction === 'INBOUND').length;
  const aiCount = todayMessages.filter((m) => m.senderType === 'AI').length;
  const humanCount = todayMessages.filter((m) => m.senderType === 'HUMAN').length;
  const campaignMsgCount = todayMessages.filter(
    (m) => m.senderType === 'CAMPAIGN'
  ).length;

  const sampleTranscript = [...todayMessages]
    .reverse()
    .slice(-50)
    .map((m) => {
      const contactLabel =
        m.conversation.contact.name || m.conversation.contact.phone;
      return `(${contactLabel} | ${m.senderType}): ${m.body.slice(0, 140)}`;
    })
    .join('\n');

  const statsText = [
    `Conversas movimentadas hoje: ${activeConversations}`,
    `Mensagens recebidas: ${inboundCount}`,
    `Respostas da IA: ${aiCount}`,
    `Mensagens manuais (humano): ${humanCount}`,
    `Disparos de campanha: ${campaignMsgCount}`,
    `Campanhas ativas/atualizadas hoje: ${
      campaigns.length > 0
        ? campaigns
            .map((c) => `${c.name} (${c.status}: ${c.sentCount}/${c.totalCount})`)
            .join('; ')
        : 'Nenhuma'
    }`,
  ].join('\n');

  const systemPrompt =
    'Você é um gerente de operações de atendimento. Gere um Resumo Executivo do Dia em português do Brasil claro e estruturado com tópicos: Visão Geral, Principais Temas dos Clientes, Desempenho da IA/Campanhas e Alertas/Recomendações.';

  const summary = await invokeProvider(
    userId,
    systemPrompt,
    [
      {
        role: 'user',
        content: `Dados do dia:\n${statsText}\n\nAmostra recente das conversas:\n${sampleTranscript}`,
      },
    ],
    'summary'
  );

  await prisma.userSettings.update({
    where: { userId },
    data: {
      lastDailySummary: summary,
      lastDailySummaryAt: new Date(),
    },
  });

  await logActivity(userId, 'AI', 'Resumo executivo diário gerado pela IA.', 'SUCCESS');
  return summary;
}

export async function generateMessageVariation(
  userId: string,
  renderedTemplate: string,
  contactName: string
): Promise<string> {
  try {
    const systemPrompt =
      'Você reescreve mensagens curtas de WhatsApp criando pequenas variações naturais na saudação e na fraseologia para evitar textos idênticos em massa. Mantenha 100% do sentido original, o nome do contato e qualquer link/informação importante. Retorne APENAS a mensagem final, sem aspas nem explicações.';

    const varied = await invokeProvider(
      userId,
      systemPrompt,
      [
        {
          role: 'user',
          content: `Crie uma variação natural e humana desta mensagem para ${contactName}:\n\n${renderedTemplate}`,
        },
      ],
      'variation'
    );

    return varied || renderedTemplate;
  } catch {
    return renderedTemplate;
  }
}

export async function checkAiHealth(userId: string): Promise<AiHealthStatus> {
  const settings = await getUserSettings(userId);
  const rawProvider = (settings.aiProvider || 'gemini').toLowerCase();
  const provider: AiProviderType =
    rawProvider === 'ollama'
      ? 'ollama'
      : rawProvider === 'groq'
        ? 'groq'
        : 'gemini';

  if (provider === 'groq') {
    const apiKey = (settings.groqApiKey || '').trim();
    const model = settings.groqModel || DEFAULT_GROQ_MODEL;
    if (!apiKey) {
      return {
        provider: 'groq',
        model,
        ready: false,
        details:
          'Configure sua chave gratuita da Groq (console.groq.com/keys) em Configurações IA.',
      };
    }
    return {
      provider: 'groq',
      model,
      ready: true,
      details: 'Groq API (Free Tier • Ultrarrápido) configurada na sua conta.',
    };
  }

  if (provider === 'ollama') {
    const baseUrl = (settings.ollamaBaseUrl || config.ollamaBaseUrl).replace(
      /\/+$/,
      ''
    );
    const model = settings.ollamaModel || config.ollamaModel;
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 3000);
      const res = await fetch(`${baseUrl}/api/tags`, {
        signal: controller.signal,
      });
      clearTimeout(timeout);

      if (!res.ok) {
        return {
          provider: 'ollama',
          model,
          ready: false,
          details: `Ollama respondeu com status ${res.status}`,
        };
      }

      const data = (await res.json()) as {
        models?: Array<{ name: string }>;
      };
      const installed = data.models?.map((m) => m.name) || [];
      const hasModel = installed.some(
        (n) => n === model || n.startsWith(`${model}:`)
      );

      return {
        provider: 'ollama',
        model,
        ready: hasModel,
        details: hasModel
          ? `Ollama online (${installed.length} modelo(s) disponível(is))`
          : `Ollama online, mas modelo "${model}" não encontrado. Rode: ollama pull ${model}`,
      };
    } catch {
      return {
        provider: 'ollama',
        model,
        ready: false,
        details: `Ollama inacessível em ${baseUrl}. Inicie o serviço Ollama localmente.`,
      };
    }
  }

  const apiKey = settings.geminiApiKey;
  const model = settings.geminiModel || config.geminiModel;

  if (!apiKey) {
    return {
      provider: 'gemini',
      model,
      ready: false,
      details:
        'Configure sua própria chave GEMINI_API_KEY em Configurações IA.',
    };
  }

  return {
    provider: 'gemini',
    model,
    ready: true,
    details: 'Google Gemini API (Free Tier) configurado na sua conta.',
  };
}

export async function testAiConnection(userId: string): Promise<{
  ok: boolean;
  reply?: string;
  error?: string;
}> {
  try {
    const reply = await invokeProvider(
      userId,
      'Responda de forma muito curta em português confirmando que o motor de IA está ativo.',
      [{ role: 'user', content: 'Teste de conexão. Tudo funcionando?' }],
      'test'
    );
    return { ok: true, reply };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Erro desconhecido ao testar IA.',
    };
  }
}

/**
 * Leitura multimodal de imagens usando Gemini Flash/Flash-Lite (nativo no Free Tier)
 * ou Ollama multimodal (ex: llama3.2-vision, gemma3, llava).
 */
export async function analyzeImageWithAi(
  userId: string,
  base64Data: string,
  mimeType: string,
  caption?: string
): Promise<{ description: string; modelUsed: string }> {
  const settings = await getUserSettings(userId);
  const primaryProvider = resolveFeatureProvider(settings, 'vision');
  const promptBase =
    settings.imageAnalysisPrompt ||
    'Descreva a imagem de forma objetiva em português para ajudar no atendimento de WhatsApp. Extraia textos legíveis, valores, datas, códigos, comprovantes ou detalhes do produto/erro mostrados.';
  const fullPrompt = caption
    ? `${promptBase}\n\nLegenda enviada pelo cliente junto com a imagem: "${caption}"`
    : promptBase;

  const runOllamaVision = async (): Promise<{
    description: string;
    modelUsed: string;
  }> => {
    const baseUrl = (settings.ollamaBaseUrl || config.ollamaBaseUrl).replace(
      /\/+$/,
      ''
    );
    const model = settings.ollamaModel || config.ollamaModel;
    const response = await fetch(`${baseUrl}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(120000),
      body: JSON.stringify({
        model,
        stream: false,
        messages: [
          {
            role: 'user',
            content: fullPrompt,
            images: [base64Data],
          },
        ],
      }),
    });
    if (!response.ok) {
      const errText = await response.text();
      throw new Error(
        `Erro Ollama Vision (${response.status}): ${errText.slice(0, 260)}`
      );
    }
    const data = (await response.json()) as {
      message?: { content?: string };
      prompt_eval_count?: number;
      eval_count?: number;
    };
    const description = data.message?.content?.trim();
    if (!description) {
      throw new Error('Ollama não retornou descrição para a imagem.');
    }
    await recordAiUsage(
      userId,
      'ollama',
      model,
      'vision',
      data.prompt_eval_count ?? 300,
      data.eval_count ?? Math.ceil(description.length / 4)
    );
    return { description, modelUsed: model };
  };

  const runGeminiVision = async (): Promise<{
    description: string;
    modelUsed: string;
  }> => {
    const apiKey = settings.geminiApiKey;
    if (!apiKey) {
      throw new Error(
        'GEMINI_API_KEY não configurada na sua conta para leitura de imagens.'
      );
    }

    const primaryModel =
      settings.geminiVisionModel?.trim() ||
      settings.geminiModel ||
      config.geminiModel;

    const tryVisionModel = async (modelName: string) => {
      const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
        modelName
      )}:generateContent?key=${encodeURIComponent(apiKey)}`;
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [
            {
              role: 'user',
              parts: [
                { text: fullPrompt },
                {
                  inlineData: {
                    mimeType: mimeType || 'image/jpeg',
                    data: base64Data,
                  },
                },
              ],
            },
          ],
          generationConfig: {
            temperature: 0.3,
            maxOutputTokens: 500,
          },
        }),
      });

      if (!response.ok) {
        const errText = await response.text();
        return { ok: false as const, status: response.status, errText };
      }
      const data = (await response.json()) as {
        candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
        usageMetadata?: {
          promptTokenCount?: number;
          candidatesTokenCount?: number;
          totalTokenCount?: number;
        };
      };
      const text = data.candidates?.[0]?.content?.parts
        ?.map((p) => p.text || '')
        .join('')
        .trim();
      if (!text) {
        return {
          ok: false as const,
          status: 500,
          errText: 'Gemini retornou resposta vazia para a imagem.',
        };
      }
      return {
        ok: true as const,
        text,
        inputTokens: data.usageMetadata?.promptTokenCount ?? 350,
        outputTokens:
          data.usageMetadata?.candidatesTokenCount ??
          Math.ceil(text.length / 4),
        totalTokens: data.usageMetadata?.totalTokenCount,
      };
    };

    let lastStatus = 0;
    let lastError = '';
    for (let attempt = 1; attempt <= 2; attempt++) {
      const res = await tryVisionModel(primaryModel);
      if (res.ok) {
        await recordAiUsage(
          userId,
          'gemini',
          primaryModel,
          'vision',
          res.inputTokens,
          res.outputTokens,
          res.totalTokens
        );
        return { description: res.text, modelUsed: primaryModel };
      }
      lastStatus = res.status;
      lastError = res.errText;
      if (res.status === 503 || res.status === 429) {
        await sleepMs(1500 * attempt);
      } else {
        break;
      }
    }

    // Fallback automático para modelos Flash/Lite da conta
    if (lastStatus === 503 || lastStatus === 429 || lastStatus === 404) {
      const available = await listAvailableGeminiModels(userId);
      const fallbacks = available
        .filter(
          (m) =>
            m !== primaryModel &&
            (m.includes('lite') || m.includes('flash')) &&
            !m.includes('tts') &&
            !m.includes('image') &&
            !m.includes('audio')
        )
        .slice(0, 3);

      for (const fb of fallbacks) {
        const res = await tryVisionModel(fb);
        if (res.ok) {
          await recordAiUsage(
            userId,
            'gemini',
            fb,
            'vision',
            res.inputTokens,
            res.outputTokens,
            res.totalTokens
          );
          return { description: res.text, modelUsed: fb };
        }
      }
    }

    throw new Error(
      `Erro Gemini Vision (${lastStatus}): ${lastError.slice(0, 300)}`
    );
  };

  const runGroqVision = async (): Promise<{
    description: string;
    modelUsed: string;
  }> => {
    const apiKey = (settings.groqApiKey || '').trim();
    if (!apiKey) {
      throw new Error(
        'GROQ_API_KEY não configurada na sua conta para leitura de imagens.'
      );
    }
    const configured = (settings.groqModel || '').trim();
    const lowerCfg = configured.toLowerCase();
    const model =
      lowerCfg.includes('qwen') ||
      lowerCfg.includes('llama-4') ||
      lowerCfg.includes('vision')
        ? configured
        : DEFAULT_GROQ_VISION_MODEL;

    const response = await fetch(
      'https://api.groq.com/openai/v1/chat/completions',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
        },
        signal: AbortSignal.timeout(45000),
        body: JSON.stringify({
          model,
          temperature: 0.3,
          max_tokens: 500,
          messages: [
            {
              role: 'user',
              content: [
                { type: 'text', text: fullPrompt },
                {
                  type: 'image_url',
                  image_url: {
                    url: `data:${mimeType || 'image/jpeg'};base64,${base64Data}`,
                  },
                },
              ],
            },
          ],
        }),
      }
    );

    if (!response.ok) {
      const errText = await response.text();
      throw new Error(
        `Erro Groq Vision (${response.status}): ${errText.slice(0, 260)}`
      );
    }
    const data = (await response.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
      usage?: {
        prompt_tokens?: number;
        completion_tokens?: number;
        total_tokens?: number;
      };
    };
    const description = data.choices?.[0]?.message?.content?.trim();
    if (!description) {
      throw new Error('Groq não retornou descrição para a imagem.');
    }
    await recordAiUsage(
      userId,
      'groq',
      model,
      'vision',
      data.usage?.prompt_tokens ?? 350,
      data.usage?.completion_tokens ?? Math.ceil(description.length / 4),
      data.usage?.total_tokens
    );
    return { description, modelUsed: model };
  };

  const executeVision = async (provider: AiProviderType) => {
    if (provider === 'ollama') return runOllamaVision();
    if (provider === 'groq') return runGroqVision();
    return runGeminiVision();
  };

  try {
    return await executeVision(primaryProvider);
  } catch (primaryErr) {
    if (!settings.aiAutoFallback) {
      throw primaryErr;
    }
    const fallbacks = getFallbackChain(settings, primaryProvider);
    if (fallbacks.length === 0) {
      throw primaryErr;
    }

    const primaryMsg =
      primaryErr instanceof Error ? primaryErr.message : String(primaryErr);
    const errorsSummary: string[] = [
      `${primaryProvider.toUpperCase()}: ${primaryMsg}`,
    ];

    for (const nextProvider of fallbacks) {
      console.warn(
        `[AI][Vision][Fallback] ${primaryProvider.toUpperCase()} falhou -> tentando ${nextProvider.toUpperCase()}`
      );
      await logActivity(
        userId,
        'AI',
        `Fallback automático (Leitura de Imagens): alternando para ${nextProvider.toUpperCase()} após falha em ${primaryProvider.toUpperCase()} (${primaryMsg}).`,
        'WARN'
      );
      try {
        return await executeVision(nextProvider);
      } catch (fbErr) {
        const fbMsg = fbErr instanceof Error ? fbErr.message : String(fbErr);
        errorsSummary.push(`Fallback ${nextProvider.toUpperCase()}: ${fbMsg}`);
      }
    }

    const fullError = `Falha nos provedores (Leitura de Imagens) — ${errorsSummary.join(
      ' | '
    )}`;
    console.error(`[AI][Vision][Fallback][ERROR] ${fullError}`);
    throw new Error(fullError);
  }
}

/**
 * Transcrição e interpretação nativa de áudios/mensagens de voz do WhatsApp (OGG Opus, MP3, M4A, WAV)
 * usando modelos Gemini Flash/Flash-Lite diretamente no Free Tier (sem Whisper externo nem FFmpeg).
 */
export async function transcribeAudioWithAi(
  userId: string,
  base64Data: string,
  rawMimeType: string
): Promise<{ transcript: string; modelUsed: string }> {
  const settings = await getUserSettings(userId);
  const apiKey = settings.geminiApiKey;

  if (!apiKey) {
    throw new Error(
      'Transcrição nativa de áudio requer GEMINI_API_KEY configurada na sua conta (mesmo se usar Ollama para texto, você pode salvar sua chave gratuita do Gemini).'
    );
  }

  // Normaliza mimeType do WhatsApp (ex: "audio/ogg; codecs=opus" -> "audio/ogg")
  const cleanMime = (rawMimeType || 'audio/ogg').split(';')[0].trim().toLowerCase();
  const mimeType = cleanMime.startsWith('audio/') ? cleanMime : 'audio/ogg';

  const prompt =
    settings.audioTranscriptionPrompt ||
    'Transcreva fielmente o áudio enviado no WhatsApp em português. Se houver informações importantes no tom ou contexto, adicione uma breve observação entre colchetes ao final.';

  const primaryModel =
    settings.geminiAudioModel?.trim() ||
    settings.geminiModel ||
    config.geminiModel;

  const tryAudioModel = async (modelName: string) => {
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
      modelName
    )}:generateContent?key=${encodeURIComponent(apiKey)}`;

    const response = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [
          {
            role: 'user',
            parts: [
              { text: prompt },
              {
                inlineData: {
                  mimeType,
                  data: base64Data,
                },
              },
            ],
          },
        ],
        generationConfig: {
          temperature: 0.2,
          maxOutputTokens: 700,
        },
      }),
    });

    if (!response.ok) {
      const errText = await response.text();
      return { ok: false as const, status: response.status, errText };
    }

    const data = (await response.json()) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
      usageMetadata?: {
        promptTokenCount?: number;
        candidatesTokenCount?: number;
        totalTokenCount?: number;
      };
    };

    const text = data.candidates?.[0]?.content?.parts
      ?.map((p) => p.text || '')
      .join('')
      .trim();

    if (!text) {
      return {
        ok: false as const,
        status: 500,
        errText: 'Gemini retornou transcrição vazia para o áudio.',
      };
    }

    return {
      ok: true as const,
      text,
      inputTokens: data.usageMetadata?.promptTokenCount ?? 400,
      outputTokens:
        data.usageMetadata?.candidatesTokenCount ?? Math.ceil(text.length / 4),
      totalTokens: data.usageMetadata?.totalTokenCount,
    };
  };

  let lastStatus = 0;
  let lastError = '';
  for (let attempt = 1; attempt <= 2; attempt++) {
    const res = await tryAudioModel(primaryModel);
    if (res.ok) {
      await recordAiUsage(
        userId,
        'gemini',
        primaryModel,
        'audio',
        res.inputTokens,
        res.outputTokens,
        res.totalTokens
      );
      return { transcript: res.text, modelUsed: primaryModel };
    }
    lastStatus = res.status;
    lastError = res.errText;
    if (res.status === 503 || res.status === 429) {
      await sleepMs(1500 * attempt);
    } else {
      break;
    }
  }

  // Fallback automático para outros modelos Flash/Lite disponíveis na conta
  if (lastStatus === 503 || lastStatus === 429 || lastStatus === 404) {
    const available = await listAvailableGeminiModels(userId);
    const fallbacks = available
      .filter(
        (m) =>
          m !== primaryModel &&
          (m.includes('lite') || m.includes('flash')) &&
          !m.includes('tts') &&
          !m.includes('image')
      )
      .slice(0, 3);

    for (const fb of fallbacks) {
      const res = await tryAudioModel(fb);
      if (res.ok) {
        await recordAiUsage(
          userId,
          'gemini',
          fb,
          'audio',
          res.inputTokens,
          res.outputTokens,
          res.totalTokens
        );
        return { transcript: res.text, modelUsed: fb };
      }
    }
  }

  throw new Error(
    `Erro Gemini Áudio (${lastStatus}): ${lastError.slice(0, 300)}`
  );
}

/**
 * Simulador interativo de atendimento para treinar a IA antes ou durante o uso real.
 */
export async function simulateTrainingChat(
  userId: string,
  ruleId: string | null,
  turns: ChatTurn[]
): Promise<{ reply: string; ruleName: string; shouldTransferToHuman: boolean }> {
  let rule: AiRule | null = null;
  if (ruleId) {
    rule = await prisma.aiRule.findFirst({ where: { id: ruleId, userId } });
  }
  if (!rule) {
    rule = await prisma.aiRule.findFirst({
      where: { userId, scope: 'GLOBAL', isActive: true },
      orderBy: { updatedAt: 'desc' },
    });
  }

  const settings = await getUserSettings(userId);
  const recentSimCustomerTexts = turns
    .filter((t) => t.role === 'user')
    .slice(-3)
    .map((t) => t.content);
  const { examples } = await selectRelevantTrainingExamples(
    userId,
    rule?.id,
    settings,
    recentSimCustomerTexts
  );
  const alreadySentInSim = turns.some((t) => t.role === 'assistant');
  const style = resolveResponseStyle(rule, settings);
  const systemPrompt = buildSystemPrompt(
    rule,
    'Cliente (Simulação)',
    examples,
    settings,
    {
      alreadySentToday: alreadySentInSim,
      recent20MinTranscript: turns
        .slice(-10)
        .map((t) => `  ${t.role === 'assistant' ? 'Você/IA' : 'Cliente'}: ${t.content}`)
        .join('\n'),
      recent20MinCount: Math.min(turns.length, 10),
      currentTimeBrt: formatBrtTime(new Date()),
    }
  );

  const rawText = await invokeProvider(
    userId,
    systemPrompt,
    turns,
    'training',
    style.temperature
  );
  const parsed = parseAiControlTokens(rawText);
  let cleanText = parsed.cleanText;
  if (alreadySentInSim && cleanText) {
    cleanText = stripRedundantGreeting(cleanText, 'Cliente');
  }

  return {
    reply: cleanText || 'Transferindo para um atendente humano.',
    ruleName: rule?.name || 'Padrão do Sistema',
    shouldTransferToHuman: parsed.shouldTransferToHuman,
  };
}

/**
 * Analisa um histórico de conversa (real do WhatsApp ou do Simulador de Treino)
 * e extrai exemplos de treinamento (few-shot) + lacunas na base de conhecimento.
 */
export async function extractTrainingFromTranscript(
  userId: string,
  transcript: string,
  userFeedback?: string,
  ruleId?: string | null
): Promise<TrainingExtractionResult> {
  let ruleContext = '';
  if (ruleId) {
    const rule = await prisma.aiRule.findFirst({ where: { id: ruleId, userId } });
    if (rule) {
      ruleContext = `\nRegra atual alvo: "${rule.name}"\nObjetivo atual: ${rule.objective}\nBase de conhecimento atual: ${rule.knowledgeBase}\n`;
    }
  }

  const systemPrompt = [
    'Você é um especialista em treinamento e engenharia de prompts para assistentes de WhatsApp.',
    'Analise o histórico da conversa abaixo e o feedback do usuário (se houver).',
    'Extraia os melhores exemplos de treinamento (pergunta do cliente -> resposta ideal aprimorada) e sugestões concretas para enriquecer a Base de Conhecimento.',
    'Responda ESTRITAMENTE em JSON válido (sem markdown ```json, sem texto fora do JSON) no formato:',
    '{',
    '  "suggestedExamples": [',
    '    { "customerMessage": "...", "idealResponse": "...", "feedbackNote": "..." }',
    '  ],',
    '  "knowledgeAdditions": "Texto curto em tópicos para adicionar na Base de Conhecimento da regra (ou string vazia se não precisar)",',
    '  "promptTips": "Resumo curto em português com 2 a 3 recomendações práticas para melhorar o atendimento"',
    '}',
  ].join('\n');

  const userPrompt = [
    ruleContext,
    userFeedback ? `Feedback / instruções do usuário:\n${userFeedback}\n` : '',
    `Histórico da conversa:\n${transcript}`,
  ]
    .filter(Boolean)
    .join('\n');

  const raw = await invokeProvider(
    userId,
    systemPrompt,
    [{ role: 'user', content: userPrompt }],
    'training'
  );

  // Remove eventuais blocos ```json ... ``` que o modelo incluir
  const cleaned = raw
    .replace(/^```json\s*/i, '')
    .replace(/^```\s*/i, '')
    .replace(/```\s*$/i, '')
    .trim();

  const jsonStart = cleaned.indexOf('{');
  const jsonEnd = cleaned.lastIndexOf('}');
  const jsonSlice =
    jsonStart !== -1 && jsonEnd !== -1
      ? cleaned.slice(jsonStart, jsonEnd + 1)
      : cleaned;

  try {
    const parsed = JSON.parse(jsonSlice) as Partial<TrainingExtractionResult>;
    return {
      suggestedExamples: Array.isArray(parsed.suggestedExamples)
        ? parsed.suggestedExamples
            .filter((e) => e?.customerMessage && e?.idealResponse)
            .slice(0, 6)
            .map((e) => ({
              customerMessage: String(e.customerMessage).trim(),
              idealResponse: String(e.idealResponse).trim(),
              feedbackNote: String(e.feedbackNote || '').trim(),
            }))
        : [],
      knowledgeAdditions: String(parsed.knowledgeAdditions || '').trim(),
      promptTips: String(parsed.promptTips || '').trim(),
    };
  } catch {
    return {
      suggestedExamples: [],
      knowledgeAdditions: '',
      promptTips: raw,
    };
  }
}

export async function extractTrainingFromConversation(
  userId: string,
  conversationId: string,
  userFeedback?: string,
  ruleId?: string | null
): Promise<TrainingExtractionResult> {
  const conv = await prisma.conversation.findFirst({
    where: { id: conversationId, userId },
    include: {
      contact: true,
      messages: { orderBy: { createdAt: 'asc' }, take: 80 },
    },
  });
  if (!conv) {
    throw new Error('Conversa não encontrada.');
  }
  if (conv.messages.length === 0) {
    throw new Error('Esta conversa ainda não possui mensagens para analisar.');
  }

  const transcript = conv.messages
    .map((m) => {
      const who =
        m.direction === 'INBOUND'
          ? `Cliente (${conv.contact.name || conv.contact.phone})`
          : m.senderType === 'HUMAN'
            ? 'Atendente Humano (referência)'
            : m.senderType === 'AI'
              ? 'IA Atual'
              : 'Campanha';
      const extraParts: string[] = [];
      if (m.imageAnalysis) extraParts.push(`[Imagem: ${m.imageAnalysis}]`);
      if (m.audioTranscript) extraParts.push(`[Áudio: ${m.audioTranscript}]`);
      const extra = extraParts.length > 0 ? ` ${extraParts.join(' ')}` : '';
      return `[${who}]: ${m.body}${extra}`;
    })
    .join('\n');

  const result = await extractTrainingFromTranscript(
    userId,
    transcript,
    userFeedback,
    ruleId || conv.activeRuleId
  );

  await logActivity(
    userId,
    'AI',
    `Histórico da conversa com ${conv.contact.name || conv.contact.phone} analisado para treinamento (${result.suggestedExamples.length} exemplo(s) sugerido(s)).`,
    'SUCCESS'
  );

  return result;
}

/**
 * Categoriza automaticamente os exemplos de treinamento do usuário usando IA
 * em lotes, atribuindo um assunto/categoria padronizado e palavras-chave para busca rápida.
 */
export async function categorizeTrainingExamplesWithAi(
  userId: string,
  onlyUncategorized = true
): Promise<{ categorizedCount: number; categories: string[] }> {
  const allExamples = await prisma.aiTrainingExample.findMany({
    where: { userId },
    orderBy: { createdAt: 'asc' },
    select: {
      id: true,
      customerMessage: true,
      idealResponse: true,
      feedbackNote: true,
      category: true,
    },
  });

  if (allExamples.length === 0) {
    throw new Error('Não há exemplos de treinamento cadastrados para categorizar.');
  }

  const existingCategories = Array.from(
    new Set(
      allExamples
        .map((e) => (e.category || '').trim())
        .filter(Boolean)
    )
  );

  const targets = onlyUncategorized
    ? allExamples.filter((e) => !e.category || !e.category.trim())
    : allExamples;

  if (targets.length === 0) {
    return { categorizedCount: 0, categories: existingCategories };
  }

  const settings = await getUserSettings(userId);
  let activeProvider: AiProviderType = resolveFeatureProvider(
    settings,
    'training'
  );
  const failedProvidersInRun = new Set<AiProviderType>();

  let categorizedCount = 0;
  // Quando re-categorizamos TODOS (onlyUncategorized=false), começamos do zero para eliminar categorias genéricas antigas
  const collectedCategories = new Set<string>(
    onlyUncategorized ? existingCategories : []
  );

  const parseCategorizationJson = (
    raw: string
  ): Array<{ id?: string; category?: string; keywords?: string }> => {
    const cleaned = raw
      .replace(/^```json\s*/i, '')
      .replace(/^```\s*/i, '')
      .replace(/```\s*$/i, '')
      .trim();
    const jsonStart = cleaned.indexOf('{');
    const jsonEnd = cleaned.lastIndexOf('}');
    const jsonSlice =
      jsonStart !== -1 && jsonEnd !== -1
        ? cleaned.slice(jsonStart, jsonEnd + 1)
        : cleaned;
    const parsed = JSON.parse(jsonSlice) as {
      items?: Array<{ id?: string; category?: string; keywords?: string }>;
    };
    if (!Array.isArray(parsed.items)) {
      throw new Error('JSON sem array items');
    }
    return parsed.items;
  };

  // Lotes menores para Ollama (evita timeout em CPU) e maiores para Gemini (mais rápido)
  let cursor = 0;
  while (cursor < targets.length) {
    const batchSize = activeProvider === 'ollama' ? 8 : 20;
    const batch = targets.slice(cursor, cursor + batchSize);
    cursor += batch.length;

    const knownSpecificCategories = Array.from(collectedCategories);

    const systemPrompt = [
      'Você é um especialista sênior em Service Desk, TI, atendimento ao cliente e taxonomia de bases de conhecimento.',
      'Sua tarefa é classificar cada exemplo de treinamento em uma categoria ESPECÍFICA por TIPO DE PROBLEMA, SOFTWARE, SISTEMA OU ASSUNTO CONCRETO, e gerar palavras-chave ricas para filtragem automática em tempo real.',
      'Retorne para cada item:',
      '1) "category": nome específico em português (2 a 4 palavras) indicando o software, módulo, equipamento ou tipo exato de problema/demanda.',
      '   Bons exemplos específicos: "VPN / Acesso Remoto", "Senha e Login", "E-mail / Outlook", "Impressora e Scanner", "Rede e Wi-Fi", "ERP / Sistema Fiscal", "Certificado Digital", "Backup e Nuvem", "Lentidão / Travamento", "Instalação de Software", "WhatsApp / Integração", "Telefonia / VoIP", "Cobrança e Boleto", "Planos e Preços", "Agendamento / Visita", "Cancelamento".',
      '2) "keywords": 4 a 7 palavras-chave curtas em minúsculas separadas por vírgula (nomes de softwares, siglas, códigos de erro, sintomas e sinônimos que um cliente digitaria no WhatsApp sobre esse problema).',
      'REGRAS OBRIGATÓRIAS:',
      '- É PROIBIDO usar categorias genéricas ou guarda-chuva como "Acesso e Suporte", "Suporte Técnico", "Suporte", "Atendimento", "Geral", "Dúvidas", "Problemas", "Outros" ou "Sistema".',
      '- Separe problemas de softwares, equipamentos ou naturezas diferentes em categorias DISTINTAS (prefira mais categorias específicas do que agrupar tudo em 1 ou 2 genéricas).',
      '- Só reutilize o mesmo nome exato de categoria quando dois exemplos realmente tratarem do MESMO software ou MESMO tipo de problema.',
      knownSpecificCategories.length > 0
        ? `- Categorias específicas já definidas nesta conta (reutilize somente quando for exatamente o mesmo software/tipo de problema; caso contrário crie uma categoria específica nova): ${knownSpecificCategories.join(', ')}.`
        : '',
      '- Responda ESTRITAMENTE em JSON válido (sem markdown ```json, sem texto fora do JSON) no formato:',
      '{ "items": [ { "id": "...", "category": "...", "keywords": "termo1, termo2, termo3, termo4" } ] }',
    ]
      .filter(Boolean)
      .join('\n');

    const payload = batch.map((ex) => ({
      id: ex.id,
      cliente: ex.customerMessage.slice(0, 180),
      resposta: ex.idealResponse.slice(0, 200),
      ...(ex.feedbackNote ? { obs: ex.feedbackNote.slice(0, 80) } : {}),
    }));

    const turns: ChatTurn[] = [
      {
        role: 'user',
        content: `Categorize os ${batch.length} exemplos abaixo com alta especificidade por software/tipo de problema:\n${JSON.stringify(
          payload
        )}`,
      },
    ];

    let parsedItems: Array<{
      id?: string;
      category?: string;
      keywords?: string;
    }> = [];

    try {
      const raw = await runSingleProvider(
        activeProvider,
        settings,
        userId,
        systemPrompt,
        turns,
        'training',
        0.25
      );
      parsedItems = parseCategorizationJson(raw);
    } catch (primaryErr) {
      const primaryMsg =
        primaryErr instanceof Error ? primaryErr.message : String(primaryErr);
      failedProvidersInRun.add(activeProvider);

      const candidates = settings.aiAutoFallback
        ? getFallbackChain(settings, activeProvider).filter(
            (p) => !failedProvidersInRun.has(p)
          )
        : [];

      if (candidates.length === 0) {
        throw primaryErr;
      }

      const errorsSummary: string[] = [
        `${activeProvider.toUpperCase()}: ${primaryMsg}`,
      ];
      let recovered = false;

      for (const nextProvider of candidates) {
        console.warn(
          `[AI][Categorize][Fallback] ${activeProvider.toUpperCase()} falhou (${primaryMsg}) -> fixando ${nextProvider.toUpperCase()} para concluir os lotes restantes.`
        );
        await logActivity(
          userId,
          'AI',
          `Fallback automático (Categorização IA): ${activeProvider.toUpperCase()} falhou (${primaryMsg}). Alternando os lotes restantes para ${nextProvider.toUpperCase()}...`,
          'WARN'
        );

        try {
          const fallbackRaw = await runSingleProvider(
            nextProvider,
            settings,
            userId,
            systemPrompt,
            turns,
            'training',
            0.25
          );
          parsedItems = parseCategorizationJson(fallbackRaw);
          activeProvider = nextProvider;
          recovered = true;
          break;
        } catch (fbErr) {
          failedProvidersInRun.add(nextProvider);
          const fbMsg = fbErr instanceof Error ? fbErr.message : String(fbErr);
          errorsSummary.push(`Fallback ${nextProvider.toUpperCase()}: ${fbMsg}`);
        }
      }

      if (!recovered) {
        const fullErr = `Falha na categorização nos provedores — ${errorsSummary.join(
          ' | '
        )}`;
        console.error(`[AI][Categorize][ERROR] ${fullErr}`);
        throw new Error(fullErr);
      }
    }

    const validIds = new Set(batch.map((b) => b.id));
    for (const item of parsedItems) {
      if (!item?.id || !validIds.has(item.id)) continue;
      const category = String(item.category || '').trim().slice(0, 50);
      const keywords = String(item.keywords || '').trim().slice(0, 160);
      if (!category) continue;

      await prisma.aiTrainingExample.update({
        where: { id: item.id },
        data: {
          category,
          keywords: keywords || null,
        },
      });
      collectedCategories.add(category);
      categorizedCount++;
    }
  }

  await logActivity(
    userId,
    'AI',
    `Categorização automática concluída: ${categorizedCount} exemplo(s) classificado(s) em ${collectedCategories.size} assunto(s).`,
    'SUCCESS'
  );

  return {
    categorizedCount,
    categories: Array.from(collectedCategories).sort((a, b) =>
      a.localeCompare(b, 'pt-BR')
    ),
  };
}

export interface SuggestedTrainingExampleItem {
  customerMessage: string;
  idealResponse: string;
  feedbackNote: string;
  category: string;
  keywords: string;
  reason: string;
}

export interface TrainingSuggestionsResult {
  suggestions: SuggestedTrainingExampleItem[];
  coverageSummary: string;
  basedOnCount: number;
}

/**
 * Analisa os exemplos de treinamento já criados pelo usuário (e a base de conhecimento da regra alvo)
 * para recomendar novos exemplos complementares prontos para inserir, cobrindo lacunas,
 * variações de perguntas frequentes e acompanhamentos naturais do atendimento.
 */
export async function suggestTrainingExamplesFromExisting(
  userId: string,
  options: {
    ruleId?: string | null;
    focusTopic?: string;
    count?: number;
  } = {}
): Promise<TrainingSuggestionsResult> {
  const safeCount = Math.max(2, Math.min(10, Math.round(options.count || 6)));
  const focusTopic = String(options.focusTopic || '').trim().slice(0, 200);
  const targetRuleId = options.ruleId ? String(options.ruleId).trim() : null;

  const [allExamples, targetRule] = await Promise.all([
    prisma.aiTrainingExample.findMany({
      where: { userId, isActive: true },
      orderBy: { updatedAt: 'desc' },
      select: {
        id: true,
        ruleId: true,
        customerMessage: true,
        idealResponse: true,
        feedbackNote: true,
        category: true,
        keywords: true,
      },
    }),
    targetRuleId
      ? prisma.aiRule.findFirst({ where: { id: targetRuleId, userId } })
      : prisma.aiRule.findFirst({
          where: { userId, scope: 'GLOBAL', isActive: true },
        }),
  ]);

  // Prioriza exemplos da regra alvo + globais, mantendo até 40 exemplos no contexto
  const prioritized = targetRuleId
    ? [
        ...allExamples.filter((e) => e.ruleId === targetRuleId),
        ...allExamples.filter((e) => !e.ruleId),
        ...allExamples.filter((e) => e.ruleId && e.ruleId !== targetRuleId),
      ]
    : allExamples;

  const sampleExamples = prioritized.slice(0, 40);
  const existingCategories = Array.from(
    new Set(
      allExamples
        .map((e) => (e.category || '').trim())
        .filter(Boolean)
    )
  );

  if (sampleExamples.length === 0 && !targetRule?.knowledgeBase?.trim()) {
    throw new Error(
      'Cadastre ao menos 1 exemplo de treinamento (ou preencha a Base de Conhecimento da regra) para a IA gerar recomendações alinhadas ao seu negócio.'
    );
  }

  const examplesSummary = sampleExamples
    .map((ex, i) => {
      const cat = ex.category ? `[${ex.category}] ` : '';
      const obs = ex.feedbackNote ? ` | Obs: ${ex.feedbackNote.slice(0, 90)}` : '';
      return `${i + 1}. ${cat}Cliente: "${ex.customerMessage.slice(0, 170)}" -> Resposta ideal: "${ex.idealResponse.slice(0, 220)}"${obs}`;
    })
    .join('\n');

  const ruleContext = targetRule
    ? [
        `Regra/Persona alvo: "${targetRule.name}" (${targetRule.scope})`,
        targetRule.objective ? `Objetivo: ${targetRule.objective.slice(0, 400)}` : '',
        targetRule.knowledgeBase
          ? `Base de Conhecimento:\n${targetRule.knowledgeBase.slice(0, 2000)}`
          : '',
      ]
        .filter(Boolean)
        .join('\n')
    : '';

  const systemPrompt = [
    'Você é um especialista sênior em treinamento de assistentes de atendimento no WhatsApp.',
    'Sua tarefa é analisar os exemplos de treinamento JÁ CRIADOS pelo usuário e recomendar NOVOS exemplos complementares de altíssimo valor para inserir na base de treino.',
    '',
    'REGRAS OBRIGATÓRIAS:',
    `- Gere exatamente ${safeCount} sugestões NOVAS e ÚTEIS que complementem os exemplos existentes (lacunas de atendimento, dúvidas de acompanhamento, variações comuns de erro/pedido, objeções frequentes ou cenários próximos dos mesmos softwares/produtos/serviços já atendidos).`,
    '- NUNCA repita nem apenas parafraseie exemplos que já existem na lista enviada.',
    '- Mantenha 100% de fidelidade ao tom de voz, vocabulário, estilo de WhatsApp, softwares e procedimentos mostrados nos exemplos existentes e na Base de Conhecimento.',
    '- NUNCA invente preços, links, senhas, telefones ou prazos que não estejam nos exemplos ou na Base de Conhecimento; quando precisar de um dado específico não informado, use um marcador claro como [inserir link/valor/prazo].',
    '- Para cada sugestão, atribua:',
    '  * "customerMessage": mensagem realista de cliente no WhatsApp em português do Brasil.',
    '  * "idealResponse": resposta ideal clara, natural e pronta para WhatsApp.',
    '  * "feedbackNote": orientação curta para a IA lembrar ao usar este exemplo.',
    '  * "category": categoria específica por tipo de problema/software/assunto (2 a 4 palavras; proibido usar termos genéricos como "Geral", "Suporte" ou "Outros"). Reutilize uma categoria existente quando for exatamente o mesmo assunto.',
    '  * "keywords": 4 a 6 palavras-chave em minúsculas separadas por vírgula.',
    '  * "reason": motivo curto (3 a 8 palavras) explicando por que este exemplo complementa os já criados (ex.: "Dúvida frequente após o passo inicial", "Cenário complementar de erro de acesso").',
    '- Responda ESTRITAMENTE em JSON válido (sem markdown ```json e sem texto fora do JSON) no formato:',
    '{',
    '  "coverageSummary": "Resumo curto (1 a 2 frases) do que os exemplos atuais já cobrem bem e quais lacunas estas sugestões preenchem.",',
    '  "suggestions": [',
    '    {',
    '      "customerMessage": "...",',
    '      "idealResponse": "...",',
    '      "feedbackNote": "...",',
    '      "category": "...",',
    '      "keywords": "termo1, termo2, termo3, termo4",',
    '      "reason": "..."',
    '    }',
    '  ]',
    '}',
  ].join('\n');

  const userPrompt = [
    ruleContext,
    existingCategories.length > 0
      ? `Categorias já usadas nesta conta: ${existingCategories.join(', ')}`
      : '',
    focusTopic
      ? `FOCO SOLICITADO PELO USUÁRIO (priorize sugestões sobre este tema): "${focusTopic}"`
      : 'Foco: analise todos os exemplos existentes e identifique as lacunas mais úteis para evoluir o atendimento.',
    sampleExamples.length > 0
      ? `\nExemplos já treinados (${sampleExamples.length} de ${allExamples.length} ativos):\n${examplesSummary}`
      : '\nAinda não há exemplos treinados; gere sugestões iniciais com base na Base de Conhecimento acima.',
  ]
    .filter(Boolean)
    .join('\n');

  const raw = await invokeProvider(
    userId,
    systemPrompt,
    [{ role: 'user', content: userPrompt }],
    'training',
    0.55
  );

  const cleaned = raw
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .replace(/^```json\s*/i, '')
    .replace(/^```\s*/i, '')
    .replace(/```\s*$/i, '')
    .trim();

  const jsonStart = cleaned.indexOf('{');
  const jsonEnd = cleaned.lastIndexOf('}');
  const jsonSlice =
    jsonStart !== -1 && jsonEnd !== -1
      ? cleaned.slice(jsonStart, jsonEnd + 1)
      : cleaned;

  let parsed: {
    coverageSummary?: string;
    suggestions?: Array<Partial<SuggestedTrainingExampleItem>>;
  };
  try {
    parsed = JSON.parse(jsonSlice);
  } catch {
    throw new Error(
      'A IA retornou uma resposta fora do formato esperado ao gerar sugestões. Tente novamente.'
    );
  }

  const suggestions: SuggestedTrainingExampleItem[] = Array.isArray(
    parsed.suggestions
  )
    ? parsed.suggestions
        .filter((s) => s?.customerMessage && s?.idealResponse)
        .slice(0, safeCount)
        .map((s) => ({
          customerMessage: String(s.customerMessage || '').trim(),
          idealResponse: String(s.idealResponse || '').trim(),
          feedbackNote: String(s.feedbackNote || '').trim(),
          category: String(s.category || '').trim().slice(0, 50),
          keywords: String(s.keywords || '').trim().slice(0, 160),
          reason:
            String(s.reason || '').trim().slice(0, 120) ||
            'Complementa seus exemplos treinados',
        }))
    : [];

  await logActivity(
    userId,
    'AI',
    `Sugestão de exemplos gerada com base em ${allExamples.length} exemplo(s) existente(s): ${suggestions.length} recomendação(ões).`,
    'SUCCESS'
  );

  return {
    suggestions,
    coverageSummary:
      String(parsed.coverageSummary || '').trim() ||
      `Sugestões geradas com base nos seus ${allExamples.length} exemplo(s) já cadastrados.`,
    basedOnCount: allExamples.length,
  };
}

const CALENDAR_INTENT_REGEX =
  /(reuni[aã]o|reuniao|agend|marcar|hor[aá]rio|amanh[aã]|segunda|ter[cç]a|quarta|quinta|sexta|s[aá]bado|domingo|lembrete|consulta|visita|call|meet|zoom|combinado|confirmado|dia\s+\d{1,2}|\d{1,2}\s*(h|hs|hrs|horas)|:\d{2})/i;

export interface CalendarDetectionResult {
  detected: boolean;
  updatedExisting?: boolean;
  reason?: string;
  suggestion?: Awaited<ReturnType<typeof prisma.calendarEventSuggestion.create>>;
  conflictCheck?: CalendarConflictResult;
}

/**
 * Analisa as mensagens recentes de uma conversa para detectar compromissos/reuniões combinados
 * e gera (ou atualiza) um rascunho/sugestão pendente para aprovação com 1 clique antes de ir ao Google Agenda.
 */
export async function detectCalendarSuggestionFromConversation(
  userId: string,
  conversationId: string,
  manualTrigger = false
): Promise<CalendarDetectionResult> {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { isOwner: true, role: true, permissionsJson: true },
  });
  if (!user) return { detected: false, reason: 'Usuário não encontrado.' };

  const canUseCalendar =
    user.isOwner ||
    user.role === 'ADMIN' ||
    parsePermissions(user.permissionsJson).calendar !== false;
  if (!canUseCalendar) {
    if (manualTrigger) {
      throw new Error('Módulo Agenda Google não habilitado para sua conta.');
    }
    return { detected: false, reason: 'Módulo desabilitado.' };
  }

  const calCfg = await getOrCreateCalendarConfig(userId);
  if (!manualTrigger && (!calCfg.enabled || !calCfg.autoDetectFromChats)) {
    return { detected: false, reason: 'Detecção automática desativada.' };
  }

  const conv = await prisma.conversation.findFirst({
    where: { id: conversationId, userId },
    include: {
      contact: true,
      messages: {
        orderBy: { createdAt: 'desc' },
        take: 16,
      },
    },
  });
  if (!conv || conv.messages.length === 0) {
    return { detected: false, reason: 'Conversa sem mensagens.' };
  }

  const ordered = [...conv.messages].reverse();
  const recentWindowText = ordered
    .slice(-6)
    .map((m) => m.body)
    .join(' ');

  // No modo automático, só chama a IA se houver sinais claros de agendamento/horário/data para economizar recursos
  if (!manualTrigger && !CALENDAR_INTENT_REGEX.test(recentWindowText)) {
    return { detected: false, reason: 'Sem menção a data/horário/compromisso.' };
  }

  const existingSuggestions = await prisma.calendarEventSuggestion.findMany({
    where: {
      userId,
      conversationId,
      status: { in: ['PENDING', 'APPROVED'] },
    },
    orderBy: { createdAt: 'desc' },
    take: 5,
  });

  const tz = calCfg.timezone || 'America/Sao_Paulo';
  const now = new Date();
  const fullNowFmt = new Intl.DateTimeFormat('pt-BR', {
    timeZone: tz,
    weekday: 'long',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
  const isoDateNow = new Intl.DateTimeFormat('en-CA', {
    timeZone: tz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);

  const contactLabel = conv.contact.name || conv.contact.phone;
  const transcript = ordered
    .map((m) => {
      const who =
        m.direction === 'INBOUND'
          ? `Cliente (${contactLabel})`
          : m.senderType === 'HUMAN'
            ? 'Atendente Humano'
            : 'IA';
      const ts = new Intl.DateTimeFormat('pt-BR', {
        timeZone: tz,
        day: '2-digit',
        month: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
      }).format(m.createdAt);
      return `[${ts}] ${who}: ${m.body.slice(0, 300)}`;
    })
    .join('\n');

  const existingBlock =
    existingSuggestions.length > 0
      ? `\nEventos já registrados/sugeridos nesta conversa:\n${existingSuggestions
          .map(
            (s) =>
              `- [${s.status}] "${s.title}" em ${s.startAt.toISOString()} até ${s.endAt.toISOString()}`
          )
          .join('\n')}`
      : '';

  const systemPrompt = [
    'Você é um assistente de agenda inteligente integrado ao WhatsApp.',
    'Analise o histórico da conversa abaixo e identifique se há uma REUNIÃO, ATENDIMENTO, VISITA, LIGAÇÃO, DEMONSTRAÇÃO ou COMPROMISSO com DATA e HORÁRIO concretos mencionados ou combinados (mesmo que falte apenas confirmação final).',
    '',
    `REFERÊNCIA TEMPORAL ATUAL:`,
    `- Agora: ${fullNowFmt.format(now)} (data ISO local: ${isoDateNow}, fuso: ${tz}, offset Brasil: -03:00).`,
    `- Duração padrão quando o horário de término não for especificado: ${calCfg.defaultDurationMin || 60} minutos.`,
    '',
    'REGRAS OBRIGATÓRIAS:',
    '- Só retorne "hasAppointment": true quando existir uma DATA e um HORÁRIO específicos (ex.: "amanhã às 14h", "segunda 10:30", "dia 18 às 15h", "hoje às 17h").',
    '- Se o cliente apenas perguntou se tem vaga sem informar/combinar dia e hora, retorne "hasAppointment": false.',
    '- Calcule "startIso" e "endIso" em formato ISO-8601 completo COM fuso horário (ex.: "2026-12-14T14:00:00-03:00").',
    '- Se o horário já estiver idêntico a um evento APPROVED listado abaixo (sem pedido de reagendamento), retorne "hasAppointment": false.',
    '- No "title", inclua o assunto claro e o nome/contato (ex.: "Reunião de Suporte — João Silva").',
    '- No "description", inclua um resumo objetivo do contexto da conversa + telefone do contato para servir de lembrete útil.',
    '- Em "confidenceNote", cite em 1 frase curta o trecho que motivou o agendamento.',
    '- Responda ESTRITAMENTE em JSON válido (sem markdown ```json, sem texto fora do JSON):',
    '{',
    '  "hasAppointment": true | false,',
    '  "title": "...",',
    '  "startIso": "YYYY-MM-DDTHH:mm:ss-03:00",',
    '  "endIso": "YYYY-MM-DDTHH:mm:ss-03:00",',
    '  "description": "...",',
    '  "location": "...",',
    '  "confidenceNote": "..."',
    '}',
  ].join('\n');

  const userPrompt = [
    `Contato: ${contactLabel} (+${conv.contact.phone})`,
    existingBlock,
    '\nConversa recente:',
    transcript,
  ]
    .filter(Boolean)
    .join('\n');

  const raw = await invokeProvider(
    userId,
    systemPrompt,
    [{ role: 'user', content: userPrompt }],
    'summary',
    0.15
  );

  const cleaned = raw
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .replace(/^```json\s*/i, '')
    .replace(/^```\s*/i, '')
    .replace(/```\s*$/i, '')
    .trim();

  const jsonStart = cleaned.indexOf('{');
  const jsonEnd = cleaned.lastIndexOf('}');
  const jsonSlice =
    jsonStart !== -1 && jsonEnd !== -1
      ? cleaned.slice(jsonStart, jsonEnd + 1)
      : cleaned;

  let parsed: {
    hasAppointment?: boolean;
    title?: string;
    startIso?: string;
    endIso?: string;
    description?: string;
    location?: string;
    confidenceNote?: string;
  };

  try {
    parsed = JSON.parse(jsonSlice);
  } catch {
    return {
      detected: false,
      reason: 'Não foi possível extrair data/horário estruturado da conversa.',
    };
  }

  if (!parsed.hasAppointment || !parsed.startIso) {
    return {
      detected: false,
      reason: 'Nenhum compromisso com data e horário definidos foi detectado nesta conversa.',
    };
  }

  const startAt = new Date(parsed.startIso);
  if (Number.isNaN(startAt.getTime())) {
    return { detected: false, reason: 'Data/horário retornado pela IA inválido.' };
  }

  const defaultDurMs = (calCfg.defaultDurationMin || 60) * 60 * 1000;
  let endAt = parsed.endIso ? new Date(parsed.endIso) : new Date(startAt.getTime() + defaultDurMs);
  if (Number.isNaN(endAt.getTime()) || endAt.getTime() <= startAt.getTime()) {
    endAt = new Date(startAt.getTime() + defaultDurMs);
  }

  const title =
    String(parsed.title || '').trim().slice(0, 140) ||
    `Compromisso — ${contactLabel}`;
  const description = [
    String(parsed.description || '').trim(),
    `Contato WhatsApp: ${contactLabel} (+${conv.contact.phone})`,
  ]
    .filter(Boolean)
    .join('\n\n')
    .slice(0, 1500);
  const location = String(parsed.location || '').trim().slice(0, 200);
  const confidenceNote =
    String(parsed.confidenceNote || '').trim().slice(0, 240) ||
    'Detectado automaticamente pela IA na conversa.';

  // Evita duplicar evento já aprovado no mesmo horário (±10 min)
  const duplicateApproved = existingSuggestions.find(
    (s) =>
      s.status === 'APPROVED' &&
      Math.abs(s.startAt.getTime() - startAt.getTime()) < 10 * 60 * 1000
  );
  if (duplicateApproved && !manualTrigger) {
    return {
      detected: false,
      reason: 'Compromisso já aprovado anteriormente neste horário.',
    };
  }

  // Se já existe um rascunho PENDING para esta conversa, atualiza em vez de duplicar
  const existingPending = existingSuggestions.find(
    (s) => s.status === 'PENDING'
  );

  let suggestion;
  let updatedExisting = false;
  if (existingPending) {
    suggestion = await prisma.calendarEventSuggestion.update({
      where: { id: existingPending.id },
      data: {
        contactName: conv.contact.name,
        contactPhone: conv.contact.phone,
        title,
        description,
        location,
        startAt,
        endAt,
        timezone: tz,
        reminderMinutes: calCfg.reminderMinutesJson || '[30, 10]',
        confidenceNote,
      },
    });
    updatedExisting = true;
  } else {
    suggestion = await prisma.calendarEventSuggestion.create({
      data: {
        userId,
        conversationId,
        contactName: conv.contact.name,
        contactPhone: conv.contact.phone,
        title,
        description,
        location,
        startAt,
        endAt,
        timezone: tz,
        reminderMinutes: calCfg.reminderMinutesJson || '[30, 10]',
        status: 'PENDING',
        confidenceNote,
      },
    });
  }

  const conflictCheck = await checkGoogleCalendarConflicts(
    userId,
    startAt,
    endAt
  );

  emitUserEvent(userId, 'calendar:updated', { suggestionId: suggestion.id });
  emitUserEvent(userId, 'dashboard:refresh', {});

  await logActivity(
    userId,
    'AI',
    `Sugestão de evento na Agenda Google ${updatedExisting ? 'atualizada' : 'criada'}: "${title}" (aguardando sua aprovação).`,
    'INFO'
  );

  return {
    detected: true,
    updatedExisting,
    suggestion,
    conflictCheck,
  };
}
