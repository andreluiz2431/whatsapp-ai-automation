import makeWASocket, {
  Browsers,
  CacheStore,
  DisconnectReason,
  WASocket,
  downloadMediaMessage,
  fetchLatestBaileysVersion,
  fetchLatestWaWebVersion,
  makeCacheableSignalKeyStore,
  proto,
  useMultiFileAuthState,
} from '@whiskeysockets/baileys';
import { Boom } from '@hapi/boom';
import fs from 'fs';
import path from 'path';
import pino from 'pino';
import QRCode from 'qrcode';
import { config } from '../config';
import { prisma } from '../db';
import { WhatsAppConnectionStatus, WhatsAppStatePayload } from '../types';
import { emitUserEvent, logActivity } from './activityLog';
import {
  analyzeImageWithAi,
  detectCalendarSuggestionFromConversation,
  generateConversationReply,
  generateConversationSummary,
  transcribeAudioWithAi,
} from './aiService';
import { isUserAdmin, parsePermissions } from './authService';
import {
  evaluateBusinessHours,
  renderOffHoursMessage,
} from './businessHours';

const logger = pino({ level: 'silent' });

const FALLBACK_WA_VERSION: [number, number, number] = [2, 3000, 1056670190];
const WA_VERSION_CACHE_TTL_MS = 60 * 60 * 1000; // 1 hora
const WA_WEB_FETCH_HEADERS: Record<string, string> = {
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36',
  'Sec-Fetch-Site': 'none',
  'Sec-Fetch-Mode': 'navigate',
  'Sec-Fetch-Dest': 'document',
  'Accept-Language': 'pt-BR,pt;q=0.9,en-US;q=0.8,en;q=0.7',
};

let cachedWaVersion: {
  version: [number, number, number];
  source: string;
  fetchedAt: number;
} | null = null;

/**
 * Resolve dinamicamente a revisão mais recente do WhatsApp Web para evitar erros 405 (client_too_old).
 * Prioridade:
 *  1) https://web.whatsapp.com/sw.js (revisão real e imediata do WA Web)
 *  2) fetchLatestWaWebVersion() do Baileys (com headers de navegador)
 *  3) fetchLatestBaileysVersion() do GitHub (somente se não for mais antigo que o fallback atual)
 *  4) Última versão válida em cache ou FALLBACK_WA_VERSION
 */
async function resolveLatestWhatsAppVersion(forceRefresh = false): Promise<{
  version: [number, number, number];
  source: string;
}> {
  if (
    !forceRefresh &&
    cachedWaVersion &&
    Date.now() - cachedWaVersion.fetchedAt < WA_VERSION_CACHE_TTL_MS
  ) {
    return {
      version: cachedWaVersion.version,
      source: `${cachedWaVersion.source}:cache`,
    };
  }

  // 1) Consulta direta ao sw.js oficial do WhatsApp Web
  try {
    const res = await fetch('https://web.whatsapp.com/sw.js', {
      headers: WA_WEB_FETCH_HEADERS,
      signal: AbortSignal.timeout(10000),
    });
    if (res.ok) {
      const text = await res.text();
      const match =
        text.match(/\\?"client_revision\\?":\s*(\d+)/) ||
        text.match(/"client_revision"\s*:\s*(\d+)/);
      const rev = match?.[1] ? Number(match[1]) : NaN;
      if (Number.isFinite(rev) && rev >= 1000000000) {
        const version: [number, number, number] = [2, 3000, rev];
        cachedWaVersion = {
          version,
          source: 'wa-web-sw',
          fetchedAt: Date.now(),
        };
        console.log(
          `[WA] Versão WA Web resolvida: ${version.join('.')} (origem: wa-web-sw)`
        );
        return { version, source: 'wa-web-sw' };
      }
    }
  } catch (err) {
    console.warn(
      '[WA] Falha ao consultar web.whatsapp.com/sw.js:',
      err instanceof Error ? err.message : err
    );
  }

  // 2) Helper nativo do Baileys (fetchLatestWaWebVersion)
  try {
    const waWeb = await fetchLatestWaWebVersion({
      headers: WA_WEB_FETCH_HEADERS,
      timeout: 10000,
    });
    if (
      waWeb?.isLatest &&
      Array.isArray(waWeb.version) &&
      waWeb.version.length === 3 &&
      waWeb.version[2] >= 1000000000
    ) {
      cachedWaVersion = {
        version: waWeb.version,
        source: 'baileys-wa-web',
        fetchedAt: Date.now(),
      };
      console.log(
        `[WA] Versão WA Web resolvida: ${waWeb.version.join('.')} (origem: baileys-wa-web)`
      );
      return { version: waWeb.version, source: 'baileys-wa-web' };
    }
  } catch {
    // segue para próximo fallback
  }

  // 3) GitHub baileys-version.json (somente se for mais novo que o fallback conhecido)
  try {
    const latest = await fetchLatestBaileysVersion({ timeout: 8000 });
    if (
      latest?.isLatest &&
      Array.isArray(latest.version) &&
      latest.version.length === 3 &&
      latest.version[2] >= FALLBACK_WA_VERSION[2]
    ) {
      cachedWaVersion = {
        version: latest.version,
        source: 'baileys-github',
        fetchedAt: Date.now(),
      };
      console.log(
        `[WA] Versão WA Web resolvida: ${latest.version.join('.')} (origem: baileys-github)`
      );
      return { version: latest.version, source: 'baileys-github' };
    }
  } catch {
    // segue para fallback local
  }

  if (cachedWaVersion) {
    return {
      version: cachedWaVersion.version,
      source: `${cachedWaVersion.source}:stale-cache`,
    };
  }

  console.warn(
    `[WA] Usando versão WA Web fallback: ${FALLBACK_WA_VERSION.join('.')}`
  );
  return { version: FALLBACK_WA_VERSION, source: 'fallback' };
}

/**
 * Cache em memória com TTL e limite de entradas compatível com Baileys CacheStore
 * (evita condições de corrida no SignalKeyStore e rastreia retries de descriptografia).
 */
class MemoryCacheStore implements CacheStore {
  private store = new Map<string, { value: unknown; expiresAt: number }>();

  constructor(
    private readonly ttlMs = 30 * 60 * 1000,
    private readonly maxEntries = 2000
  ) {}

  get<T>(key: string): T | undefined {
    const entry = this.store.get(key);
    if (!entry) return undefined;
    if (Date.now() > entry.expiresAt) {
      this.store.delete(key);
      return undefined;
    }
    return entry.value as T;
  }

  set<T>(key: string, value: T): void {
    if (this.store.size >= this.maxEntries && !this.store.has(key)) {
      const oldestKey = this.store.keys().next().value;
      if (oldestKey !== undefined) {
        this.store.delete(oldestKey);
      }
    }
    this.store.set(key, { value, expiresAt: Date.now() + this.ttlMs });
  }

  del(key: string): void {
    this.store.delete(key);
  }

  deleteMatching(predicate: (key: string) => boolean): number {
    let removed = 0;
    for (const key of Array.from(this.store.keys())) {
      if (predicate(key)) {
        this.store.delete(key);
        removed++;
      }
    }
    return removed;
  }

  flushAll(): void {
    this.store.clear();
  }
}

export type AiReplyQueueStatus =
  | 'RECEIVED_QUEUED'
  | 'PROCESSING'
  | 'RESPONDING'
  | 'RESPONDED'
  | 'FAILED';

export interface AiReplyQueueItem {
  conversationId: string;
  contactName: string;
  contactPhone: string;
  lastIncomingPreview: string;
  status: AiReplyQueueStatus;
  detail?: string;
  updatedAt: string;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function randomInt(min: number, max: number): number {
  return Math.floor(Math.random() * (max - min + 1)) + min;
}

/**
 * Resume o erro técnico para exibição limpa na barra da Fila de Processamento,
 * enquanto o erro completo é gravado no Log de Atividades e nos logs do servidor.
 */
function summarizeQueueError(rawError: string): string {
  const clean = String(rawError || 'Erro desconhecido').replace(/\s+/g, ' ').trim();
  const lower = clean.toLowerCase();

  if (
    lower.includes('falha nos dois provedores') ||
    lower.includes('falha nos provedores')
  ) {
    return 'Falha nos provedores de IA (ver detalhes no Log)';
  }
  if (lower.includes('aborted due to timeout') || lower.includes('timeout')) {
    return 'Tempo limite excedido na IA (ver Log)';
  }
  if (lower.includes('429') || lower.includes('resource_exhausted') || lower.includes('quota')) {
    return 'Limite de cota da IA atingido (429)';
  }
  if (lower.includes('503') || lower.includes('overloaded') || lower.includes('unavailable')) {
    return 'Provedor de IA temporariamente indisponível (503)';
  }
  if (lower.includes('403')) {
    return 'Acesso negado pelo provedor de IA (403)';
  }
  if (lower.includes('fetch failed') || lower.includes('econnrefused') || lower.includes('530')) {
    return 'Falha de conexão com a IA (Ollama/rede)';
  }
  if (lower.includes('whatsapp não está conectado')) {
    return 'WhatsApp desconectado';
  }
  return clean.length > 72 ? `${clean.slice(0, 69)}...` : clean;
}

export function normalizePhoneAndJid(raw: string): {
  phone: string;
  jid: string;
} {
  let digits = raw.replace(/\D/g, '');
  if (digits.startsWith('00')) {
    digits = digits.slice(2);
  }
  if ((digits.length === 10 || digits.length === 11) && !digits.startsWith('55')) {
    digits = `55${digits}`;
  }
  return {
    phone: digits,
    jid: `${digits}@s.whatsapp.net`,
  };
}

/**
 * Desembrulha mensagens encapsuladas pelo WhatsApp / WhatsApp Business
 * (Mensagens Temporárias / ephemeralMessage, visualização única, legendas de documentos, edições, etc.).
 */
function unwrapMessage(
  msg: proto.IMessage | null | undefined
): proto.IMessage | null | undefined {
  let current = msg;
  for (let depth = 0; depth < 6 && current; depth++) {
    if (current.ephemeralMessage?.message) {
      current = current.ephemeralMessage.message;
      continue;
    }
    if (current.viewOnceMessage?.message) {
      current = current.viewOnceMessage.message;
      continue;
    }
    if (current.viewOnceMessageV2?.message) {
      current = current.viewOnceMessageV2.message;
      continue;
    }
    if (current.viewOnceMessageV2Extension?.message) {
      current = current.viewOnceMessageV2Extension.message;
      continue;
    }
    if (current.documentWithCaptionMessage?.message) {
      current = current.documentWithCaptionMessage.message;
      continue;
    }
    if (current.editedMessage?.message) {
      current = current.editedMessage.message;
      continue;
    }
    if (current.deviceSentMessage?.message) {
      current = current.deviceSentMessage.message;
      continue;
    }
    break;
  }
  return current;
}

function extractTextFromMessage(msg: proto.IMessage | null | undefined): string {
  const m = unwrapMessage(msg);
  if (!m) return '';

  if (m.conversation) return m.conversation;
  if (m.extendedTextMessage?.text) return m.extendedTextMessage.text;
  if (m.imageMessage?.caption) return `[Imagem] ${m.imageMessage.caption}`;
  if (m.videoMessage) {
    return m.videoMessage.caption
      ? `[Vídeo] ${m.videoMessage.caption}`
      : '[Vídeo enviado]';
  }
  if (m.documentMessage) {
    const fileLabel = m.documentMessage.fileName || m.documentMessage.title || '';
    const cap = m.documentMessage.caption || '';
    if (cap) return `[Documento${fileLabel ? `: ${fileLabel}` : ''}] ${cap}`;
    return `[Documento${fileLabel ? `: ${fileLabel}` : ' enviado'}]`;
  }
  if (m.stickerMessage) return '[Figurinha enviada]';
  if (m.contactMessage) {
    return `[Contato compartilhado: ${m.contactMessage.displayName || 'Contato'}]`;
  }
  if (m.locationMessage) {
    const loc = [m.locationMessage.name, m.locationMessage.address]
      .filter(Boolean)
      .join(' - ');
    return loc ? `[Localização: ${loc}]` : '[Localização enviada]';
  }

  // Mensagens do WhatsApp Business (templates, botões, listas e mensagens interativas)
  if (m.buttonsMessage) {
    return [m.buttonsMessage.contentText, m.buttonsMessage.footerText]
      .filter(Boolean)
      .join('\n');
  }
  if (m.buttonsResponseMessage?.selectedDisplayText) {
    return m.buttonsResponseMessage.selectedDisplayText;
  }
  if (m.listMessage) {
    return [m.listMessage.title, m.listMessage.description, m.listMessage.footerText]
      .filter(Boolean)
      .join('\n');
  }
  if (m.listResponseMessage) {
    return [
      m.listResponseMessage.title,
      m.listResponseMessage.description,
    ]
      .filter(Boolean)
      .join(' - ');
  }
  if (m.templateMessage) {
    const hydrated =
      m.templateMessage.hydratedTemplate ||
      m.templateMessage.hydratedFourRowTemplate;
    if (hydrated) {
      return [
        hydrated.hydratedTitleText,
        hydrated.hydratedContentText,
        hydrated.hydratedFooterText,
      ]
        .filter(Boolean)
        .join('\n');
    }
  }
  if (m.templateButtonReplyMessage?.selectedDisplayText) {
    return m.templateButtonReplyMessage.selectedDisplayText;
  }
  if (m.interactiveMessage) {
    return [
      m.interactiveMessage.header?.title,
      m.interactiveMessage.body?.text,
      m.interactiveMessage.footer?.text,
    ]
      .filter(Boolean)
      .join('\n');
  }
  if (m.interactiveResponseMessage?.body?.text) {
    return m.interactiveResponseMessage.body.text;
  }
  if (m.pollCreationMessage?.name) {
    return `[Enquete] ${m.pollCreationMessage.name}`;
  }
  if (m.pollCreationMessageV3?.name) {
    return `[Enquete] ${m.pollCreationMessageV3.name}`;
  }

  return '';
}

class UserWhatsAppSession {
  private readonly userId: string;
  private readonly sessionPath: string;
  private sock: WASocket | null = null;
  private status: WhatsAppConnectionStatus = 'DISCONNECTED';
  private connectedPhone: string | null = null;
  private connectedName: string | null = null;
  private qrDataUrl: string | null = null;
  private lastError: string | null = null;
  private isConnecting = false;
  private shouldReconnect = true;
  private reconnectAttempts = 0;
  private consecutive405Count = 0;
  private forceVersionRefreshNext = false;
  private reconnectTimer: NodeJS.Timeout | null = null;
  private campaignRunning = false;
  private pendingAiTimers = new Map<string, NodeJS.Timeout>();
  private replyGeneration = new Map<string, number>();
  private replyQueue = new Map<string, AiReplyQueueItem>();
  private lastOffHoursNoticeAt = new Map<string, number>();
  private msgRetryCounterCache = new MemoryCacheStore(15 * 60 * 1000, 1000);
  private userDevicesCache = new MemoryCacheStore(60 * 60 * 1000, 1000);
  private signalKeyCache = new MemoryCacheStore(5 * 60 * 1000, 3000);
  private sentMessageCache = new Map<string, proto.IMessage>();
  private decryptErrorTracker = new Map<
    string,
    { count: number; firstAt: number; lastRepairedAt: number }
  >();
  private preferLidForPnSends = false;

  constructor(userId: string) {
    this.userId = userId;
    this.sessionPath = path.join(config.sessionDir, userId);
  }

  private rememberSentMessage(
    waMessageId: string | null | undefined,
    message: proto.IMessage | null | undefined
  ): void {
    if (!waMessageId || !message) return;
    if (this.sentMessageCache.size >= 500 && !this.sentMessageCache.has(waMessageId)) {
      const oldest = this.sentMessageCache.keys().next().value;
      if (oldest !== undefined) {
        this.sentMessageCache.delete(oldest);
      }
    }
    this.sentMessageCache.set(waMessageId, message);
  }

  private async lookupMessageForRetry(
    key: proto.IMessageKey
  ): Promise<proto.IMessage | undefined> {
    const waId = key.id;
    if (!waId) return undefined;

    const cached = this.sentMessageCache.get(waId);
    if (cached) return cached;

    try {
      const found = await prisma.message.findFirst({
        where: {
          waMessageId: waId,
          conversation: { userId: this.userId },
        },
        select: { body: true },
      });
      if (found?.body) {
        return { conversation: found.body };
      }
    } catch {
      // fallback silencioso
    }
    return undefined;
  }

  public shutdownGracefully(): void {
    this.shouldReconnect = false;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    for (const timer of this.pendingAiTimers.values()) {
      clearTimeout(timer);
    }
    this.pendingAiTimers.clear();
    if (this.sock) {
      try {
        this.sock.end(undefined);
      } catch {
        // ignora erro ao encerrar socket
      }
      this.sock = null;
    }
    this.status = 'DISCONNECTED';
  }

  public getReplyQueue(): AiReplyQueueItem[] {
    const cutoff = Date.now() - 30 * 60 * 1000;
    for (const [key, item] of this.replyQueue.entries()) {
      if (
        (item.status === 'RESPONDED' || item.status === 'FAILED') &&
        new Date(item.updatedAt).getTime() < cutoff
      ) {
        this.replyQueue.delete(key);
      }
    }

    const priority: Record<AiReplyQueueStatus, number> = {
      RESPONDING: 0,
      PROCESSING: 1,
      RECEIVED_QUEUED: 2,
      FAILED: 3,
      RESPONDED: 4,
    };

    return Array.from(this.replyQueue.values())
      .sort((a, b) => {
        const diff = priority[a.status] - priority[b.status];
        if (diff !== 0) return diff;
        return new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime();
      })
      .slice(0, 15);
  }

  public clearCompletedReplyQueue(): AiReplyQueueItem[] {
    for (const [key, item] of this.replyQueue.entries()) {
      if (item.status === 'RESPONDED' || item.status === 'FAILED') {
        this.replyQueue.delete(key);
      }
    }
    const list = this.getReplyQueue();
    emitUserEvent(this.userId, 'ai:reply-queue', list);
    return list;
  }

  private setReplyQueueItem(item: AiReplyQueueItem): void {
    this.replyQueue.set(item.conversationId, item);
    if (this.replyQueue.size > 25) {
      const oldest = Array.from(this.replyQueue.values())
        .filter((i) => i.status === 'RESPONDED' || i.status === 'FAILED')
        .sort(
          (a, b) =>
            new Date(a.updatedAt).getTime() - new Date(b.updatedAt).getTime()
        )[0];
      if (oldest) {
        this.replyQueue.delete(oldest.conversationId);
      }
    }
    emitUserEvent(this.userId, 'ai:reply-queue', this.getReplyQueue());
  }

  private bumpReplyGeneration(conversationId: string): number {
    const next = (this.replyGeneration.get(conversationId) || 0) + 1;
    this.replyGeneration.set(conversationId, next);
    return next;
  }

  private isReplyRunActive(conversationId: string, gen: number): boolean {
    return this.replyGeneration.get(conversationId) === gen;
  }

  public async cancelReplyQueueItem(
    conversationId: string
  ): Promise<AiReplyQueueItem[]> {
    const existingTimer = this.pendingAiTimers.get(conversationId);
    if (existingTimer) {
      clearTimeout(existingTimer);
      this.pendingAiTimers.delete(conversationId);
    }

    // Invalida qualquer geração/envio em andamento para esta conversa
    this.bumpReplyGeneration(conversationId);

    const existingItem = this.replyQueue.get(conversationId);
    const wasActive =
      existingItem &&
      (existingItem.status === 'RECEIVED_QUEUED' ||
        existingItem.status === 'PROCESSING' ||
        existingItem.status === 'RESPONDING');

    this.replyQueue.delete(conversationId);
    const list = this.getReplyQueue();
    emitUserEvent(this.userId, 'ai:reply-queue', list);

    if (wasActive && existingItem) {
      await logActivity(
        this.userId,
        'AI',
        `Processamento da IA cancelado manualmente para ${existingItem.contactName}.`,
        'WARN'
      );
    }

    return list;
  }

  public async retryReplyQueueItem(
    conversationId: string
  ): Promise<AiReplyQueueItem[]> {
    const conv = await prisma.conversation.findFirst({
      where: { id: conversationId, userId: this.userId },
      include: { contact: true },
    });
    if (!conv) {
      throw new Error('Conversa não encontrada para reprocessamento.');
    }

    const existingTimer = this.pendingAiTimers.get(conversationId);
    if (existingTimer) {
      clearTimeout(existingTimer);
      this.pendingAiTimers.delete(conversationId);
    }

    const contactLabel = conv.contact.name || conv.contact.phone;
    const prevItem = this.replyQueue.get(conversationId);
    const preview =
      prevItem?.lastIncomingPreview ||
      conv.lastMessagePreview ||
      'Reprocessamento manual';

    this.setReplyQueueItem({
      conversationId,
      contactName: contactLabel,
      contactPhone: conv.contact.phone,
      lastIncomingPreview: preview,
      status: 'PROCESSING',
      detail: 'Reprocessando resposta da IA...',
      updatedAt: new Date().toISOString(),
    });

    void this.triggerAiReplyNow(conversationId).catch((err) => {
      console.error(
        `[WhatsApp][AI] Falha no reprocessamento de ${contactLabel}:`,
        err instanceof Error ? err.message : err
      );
    });

    return this.getReplyQueue();
  }

  public async retryAllFailedReplyQueue(): Promise<AiReplyQueueItem[]> {
    const failedIds = Array.from(this.replyQueue.values())
      .filter((i) => i.status === 'FAILED')
      .map((i) => i.conversationId);

    for (const convId of failedIds) {
      try {
        await this.retryReplyQueueItem(convId);
      } catch {
        // segue para o próximo
      }
    }

    return this.getReplyQueue();
  }

  private removeReplyQueueItem(conversationId: string): void {
    if (this.replyQueue.delete(conversationId)) {
      emitUserEvent(this.userId, 'ai:reply-queue', this.getReplyQueue());
    }
  }

  public hasSavedSession(): boolean {
    try {
      return (
        fs.existsSync(this.sessionPath) &&
        fs.existsSync(path.join(this.sessionPath, 'creds.json'))
      );
    } catch {
      return false;
    }
  }

  public setCampaignRunning(running: boolean): void {
    this.campaignRunning = running;
    void this.broadcastStatus();
  }

  public isConnected(): boolean {
    return this.status === 'CONNECTED' && this.sock !== null;
  }

  public getQuickStatus(): {
    status: WhatsAppConnectionStatus;
    connectedPhone: string | null;
  } {
    const effectiveStatus: WhatsAppConnectionStatus =
      this.status === 'CONNECTED' && this.campaignRunning
        ? 'CAMPAIGN_RUNNING'
        : this.status;
    return {
      status: effectiveStatus,
      connectedPhone: this.connectedPhone,
    };
  }

  public async getState(): Promise<WhatsAppStatePayload> {
    const settings = await prisma.userSettings.findUnique({
      where: { userId: this.userId },
    });
    const effectiveStatus: WhatsAppConnectionStatus =
      this.status === 'CONNECTED' && this.campaignRunning
        ? 'CAMPAIGN_RUNNING'
        : this.status;

    return {
      status: effectiveStatus,
      connectedPhone: this.connectedPhone,
      connectedName: this.connectedName,
      qrDataUrl: this.qrDataUrl,
      globalAutomationPaused: settings?.globalAutomationPaused ?? false,
      defaultNewConversationMode:
        settings?.defaultNewConversationMode === 'MANUAL' ? 'MANUAL' : 'AUTO',
      hasSavedSession: this.hasSavedSession(),
      lastError: this.lastError,
    };
  }

  public async broadcastStatus(): Promise<void> {
    const state = await this.getState();
    emitUserEvent(this.userId, 'whatsapp:status', state);
  }

  public async connect(): Promise<void> {
    if (this.isConnecting || this.status === 'CONNECTED') {
      return;
    }

    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }

    this.isConnecting = true;
    this.shouldReconnect = true;
    this.lastError = null;

    try {
      fs.mkdirSync(this.sessionPath, { recursive: true });
      const { state, saveCreds } = await useMultiFileAuthState(this.sessionPath);

      const { version, source } = await resolveLatestWhatsAppVersion(
        this.forceVersionRefreshNext
      );
      this.forceVersionRefreshNext = false;

      const sock = makeWASocket({
        version,
        auth: {
          creds: state.creds,
          // Usa o NodeCache nativo do Baileys (TTL curto de 5 min) para nunca reter chaves Signal obsoletas
          keys: makeCacheableSignalKeyStore(state.keys, logger),
        },
        logger,
        printQRInTerminal: false,
        browser: Browsers.ubuntu('ZapFlow AI'),
        markOnlineOnConnect: false,
        syncFullHistory: false,
        generateHighQualityLinkPreview: false,
        msgRetryCounterCache: this.msgRetryCounterCache,
        userDevicesCache: this.userDevicesCache,
        maxMsgRetryCount: 5,
        retryRequestDelayMs: 350,
        getMessage: (key) => this.lookupMessageForRetry(key),
      });

      this.sock = sock;

      sock.ev.on('creds.update', saveCreds);

      sock.ev.on('connection.update', async (update) => {
        const { connection, lastDisconnect, qr } = update;

        if (qr) {
          this.status = 'AWAITING_QR';
          this.qrDataUrl = await QRCode.toDataURL(qr, {
            width: 300,
            margin: 2,
          });
          emitUserEvent(this.userId, 'whatsapp:qr', {
            qrDataUrl: this.qrDataUrl,
          });
          await this.broadcastStatus();
          await logActivity(
            this.userId,
            'WHATSAPP',
            'Novo QR Code gerado. Escaneie no WhatsApp em "Dispositivos Conectados".',
            'INFO'
          );
        }

        if (connection === 'open') {
          this.isConnecting = false;
          this.reconnectAttempts = 0;
          this.consecutive405Count = 0;
          this.status = 'CONNECTED';
          this.qrDataUrl = null;
          this.lastError = null;
          const rawId = sock.user?.id || '';
          this.connectedPhone = rawId.split(':')[0]?.split('@')[0] || null;
          this.connectedName = sock.user?.name || 'Dispositivo Conectado';

          console.log(
            `[WA][${this.userId}] Conectado (${this.connectedPhone || 'ativo'}) via WA v${version.join('.')} (${source})`
          );

          emitUserEvent(this.userId, 'whatsapp:qr', { qrDataUrl: null });
          await this.broadcastStatus();
          await logActivity(
            this.userId,
            'WHATSAPP',
            `WhatsApp conectado com sucesso (${this.connectedPhone || 'ativo'}).`,
            'SUCCESS'
          );
        }

        if (connection === 'close') {
          this.isConnecting = false;
          this.sock = null;
          this.qrDataUrl = null;

          const boomErr = lastDisconnect?.error as Boom | undefined;
          const statusCode = boomErr?.output?.statusCode;
          const loggedOut = statusCode === DisconnectReason.loggedOut;
          const replaced = statusCode === DisconnectReason.connectionReplaced;

          console.warn(
            `[WA][${this.userId}] connection.close statusCode=${statusCode ?? 'unknown'} msg=${boomErr?.message ?? 'n/a'} data=${JSON.stringify(boomErr?.data ?? null)} waVersion=${version.join('.')} (${source})`
          );

          this.status = 'DISCONNECTED';

          if (loggedOut) {
            this.consecutive405Count = 0;
            this.connectedPhone = null;
            this.connectedName = null;
            this.lastError =
              'Sessão desconectada pelo celular. Limpe a sessão e escaneie um novo QR Code.';
            this.shouldReconnect = false;
            await this.clearSessionFiles();
            await logActivity(this.userId, 'WHATSAPP', this.lastError, 'WARN');
          } else if (replaced) {
            this.consecutive405Count = 0;
            // Outra instância assumiu temporariamente a sessão (ex: redeploy) — não briga pela conexão
            this.shouldReconnect = false;
            this.lastError =
              'Conexão substituída por outra instância ativa. Se necessário, clique em Conectar.';
            await logActivity(this.userId, 'WHATSAPP', this.lastError, 'WARN');
          } else if (this.shouldReconnect) {
            this.reconnectAttempts += 1;

            if (statusCode === 405) {
              this.consecutive405Count += 1;
              this.forceVersionRefreshNext = true;
            } else {
              this.consecutive405Count = 0;
            }

            const delayMs = Math.min(3000 * this.reconnectAttempts, 30000);
            const delaySec = Math.round(delayMs / 1000);

            if (statusCode === 405 && this.consecutive405Count >= 3) {
              this.lastError = `Conexão rejeitada pelo WhatsApp (código 405). Atualizando versão do protocolo e tentando novamente em ${delaySec}s... Se persistir, clique em "Limpar Sessão" e escaneie o QR novamente.`;
            } else if (statusCode === 405) {
              this.lastError = `Conexão rejeitada pelo WhatsApp (código 405 — atualizando versão do WhatsApp Web). Reconectando em ${delaySec}s...`;
            } else {
              this.lastError = `Conexão interrompida (código ${statusCode ?? 'desconhecido'}). Reconectando em ${delaySec}s...`;
            }

            await logActivity(this.userId, 'WHATSAPP', this.lastError, 'WARN');

            this.reconnectTimer = setTimeout(() => {
              void this.connect();
            }, delayMs);
          } else {
            this.consecutive405Count = 0;
            await logActivity(this.userId, 'WHATSAPP', 'WhatsApp desconectado.', 'INFO');
          }

          await this.broadcastStatus();
        }
      });

      sock.ev.on('messages.upsert', async ({ messages, type }) => {
        for (const msg of messages) {
          if (msg.messageStubType === proto.WebMessageInfo.StubType.CIPHERTEXT) {
            void this.handleDecryptFailureStub(msg);
            continue;
          }
          if (type !== 'notify') continue;
          const jid = msg.key?.remoteJid || 'unknown';
          if (
            jid !== 'status@broadcast' &&
            !jid.endsWith('@g.us') &&
            !jid.endsWith('@newsletter')
          ) {
            console.log(
              `[WA][${this.userId}] Evento messages.upsert (type=${type}, fromMe=${Boolean(msg.key?.fromMe)}, jid=${jid})`
            );
          }
          await this.handleIncomingMessage(msg);
        }
      });
    } catch (err) {
      this.isConnecting = false;
      this.status = 'DISCONNECTED';
      this.lastError =
        err instanceof Error ? err.message : 'Erro ao inicializar conexão Baileys.';
      await logActivity(this.userId, 'WHATSAPP', this.lastError, 'ERROR');
      await this.broadcastStatus();
    }
  }

  public async disconnect(clearSession = false): Promise<void> {
    this.shouldReconnect = false;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }

    if (this.sock) {
      try {
        if (clearSession) {
          await this.sock.logout();
        } else {
          this.sock.end(new Error('Desconectado pelo usuário'));
        }
      } catch {
        // Ignora erro se socket já estiver fechado
      }
      this.sock = null;
    }

    if (clearSession) {
      await this.clearSessionFiles();
    }

    this.status = 'DISCONNECTED';
    this.isConnecting = false;
    this.reconnectAttempts = 0;
    this.consecutive405Count = 0;
    this.forceVersionRefreshNext = false;
    this.qrDataUrl = null;
    this.connectedPhone = null;
    this.connectedName = null;
    this.lastError = null;

    emitUserEvent(this.userId, 'whatsapp:qr', { qrDataUrl: null });
    await this.broadcastStatus();
    await logActivity(
      this.userId,
      'WHATSAPP',
      clearSession
        ? 'Sessão encerrada e credenciais locais removidas.'
        : 'Conexão encerrada (sessão local preservada).',
      'INFO'
    );
  }

  /**
   * Repara sessões de criptografia Signal corrompidas (Bad MAC / "Aguardando mensagem...")
   * removendo apenas arquivos session-*.json e sender-key-*.json — preservando creds.json
   * para reconectar automaticamente SEM precisar escanear QR Code novamente.
   */
  public async repairEncryptionSessions(): Promise<{ removedFiles: number }> {
    const hadSession = this.hasSavedSession();
    await this.disconnect(false);

    this.signalKeyCache.flushAll();
    this.msgRetryCounterCache.flushAll();
    this.userDevicesCache.flushAll();

    let removedFiles = 0;
    try {
      if (fs.existsSync(this.sessionPath)) {
        const files = fs.readdirSync(this.sessionPath);
        for (const file of files) {
          if (
            file.startsWith('session-') ||
            file.startsWith('sender-key-') ||
            file.startsWith('sender-key-memory-')
          ) {
            try {
              fs.rmSync(path.join(this.sessionPath, file), { force: true });
              removedFiles++;
            } catch {
              // ignora falha individual
            }
          }
        }
      }
    } catch (err) {
      console.error('[WhatsApp] Erro ao reparar sessões Signal:', err);
    }

    await logActivity(
      this.userId,
      'WHATSAPP',
      `Reparo de criptografia Signal executado (${removedFiles} chave(s) de sessão renovada(s) sem perder login). Reconectando...`,
      'SUCCESS'
    );

    if (hadSession) {
      void this.connect();
    }

    return { removedFiles };
  }

  /**
   * Autocura cirúrgica: quando um contato/LID específico falha repetidamente na descriptografia
   * Signal (MessageCounterError / Bad MAC / No sessions), limpa APENAS os arquivos session-<id>.*
   * e o cache Signal daquele remetente, sem desconectar o WhatsApp nem pedir QR Code.
   */
  private async handleDecryptFailureStub(
    msg: proto.IWebMessageInfo
  ): Promise<void> {
    try {
      const rawJid = msg.key?.participant || msg.key?.remoteJid || '';
      if (
        !rawJid ||
        rawJid === 'status@broadcast' ||
        rawJid.endsWith('@broadcast') ||
        rawJid.endsWith('@newsletter') ||
        rawJid.endsWith('@g.us')
      ) {
        return;
      }

      const reason = String(msg.messageStubParameters?.[0] || '');
      const lowerReason = reason.toLowerCase();
      const isSignalCorruption =
        lowerReason.includes('messagecountererror') ||
        lowerReason.includes('bad mac') ||
        lowerReason.includes('no matching sessions') ||
        lowerReason.includes('no sessions') ||
        lowerReason.includes('invalid prekey') ||
        lowerReason.includes('failed to decrypt') ||
        lowerReason.includes('key used already');

      if (!isSignalCorruption) return;

      const senderId = rawJid.split('@')[0]?.split(':')[0]?.trim();
      if (!senderId || !/^\d{5,}$/.test(senderId)) return;

      const now = Date.now();
      const windowMs = 5 * 60 * 1000;
      const cooldownMs = 15 * 60 * 1000;

      const prev = this.decryptErrorTracker.get(senderId);
      const entry =
        prev && now - prev.firstAt <= windowMs
          ? { ...prev, count: prev.count + 1 }
          : {
              count: 1,
              firstAt: now,
              lastRepairedAt: prev?.lastRepairedAt || 0,
            };

      this.decryptErrorTracker.set(senderId, entry);

      // Mantém o mapa enxuto
      if (this.decryptErrorTracker.size > 300) {
        for (const [k, v] of this.decryptErrorTracker.entries()) {
          if (now - v.firstAt > cooldownMs && now - v.lastRepairedAt > cooldownMs) {
            this.decryptErrorTracker.delete(k);
          }
        }
      }

      if (entry.count < 3) return;
      if (entry.lastRepairedAt && now - entry.lastRepairedAt < cooldownMs) {
        return;
      }

      entry.count = 0;
      entry.firstAt = now;
      entry.lastRepairedAt = now;
      this.decryptErrorTracker.set(senderId, entry);

      let removedFiles = 0;
      if (fs.existsSync(this.sessionPath)) {
        const files = fs.readdirSync(this.sessionPath);
        const prefix = `session-${senderId}.`;
        const exactFile = `session-${senderId}.json`;
        for (const file of files) {
          if (file.startsWith(prefix) || file === exactFile) {
            try {
              fs.rmSync(path.join(this.sessionPath, file), { force: true });
              removedFiles++;
            } catch {
              // ignora falha individual
            }
          }
        }
      }

      const removedCache = this.signalKeyCache.deleteMatching(
        (key) =>
          key === `session.${senderId}` ||
          key.startsWith(`session.${senderId}.`)
      );

      if (removedFiles > 0 || removedCache > 0) {
        console.warn(
          `[WA][${this.userId}] Autocura Signal executada para ${senderId} (${removedFiles} arquivo(s) e ${removedCache} chave(s) em cache removidos após ${reason || 'erro de descriptografia'}).`
        );
        await logActivity(
          this.userId,
          'WHATSAPP',
          `Autocura de criptografia Signal executada para o contato ${senderId} (${removedFiles} sessão(ões) dessincronizada(s) renovada(s) automaticamente sem desconectar).`,
          'WARN'
        );
      }
    } catch (err) {
      console.warn(
        `[WA][${this.userId}] Falha na autocura de sessão Signal:`,
        err instanceof Error ? err.message : err
      );
    }
  }

  private async clearSessionFiles(): Promise<void> {
    this.signalKeyCache.flushAll();
    this.msgRetryCounterCache.flushAll();
    this.userDevicesCache.flushAll();
    this.sentMessageCache.clear();
    try {
      if (fs.existsSync(this.sessionPath)) {
        fs.rmSync(this.sessionPath, { recursive: true, force: true });
      }
    } catch (err) {
      console.error('[WhatsApp] Erro ao limpar sessão do usuário:', err);
    }
  }

  private normalizeLidJid(raw: unknown): string | null {
    if (typeof raw !== 'string') return null;
    const trimmed = raw.trim();
    if (!trimmed) return null;
    if (trimmed.endsWith('@lid')) {
      const bareUser = trimmed.split('@')[0]?.split(':')[0]?.replace(/\D/g, '');
      return bareUser && bareUser.length >= 5 ? `${bareUser}@lid` : null;
    }
    if (/^\d{5,}$/.test(trimmed)) {
      return `${trimmed}@lid`;
    }
    return null;
  }

  private hasUsableMeLid(): boolean {
    const rawMeLid = (this.sock?.user as { lid?: string } | undefined)?.lid;
    if (!rawMeLid || typeof rawMeLid !== 'string') return false;
    const beforeColon = rawMeLid.split(':')[0] || '';
    return /^\d{5,}$/.test(beforeColon);
  }

  private buildBrazilianCandidates(digits: string): string[] {
    const candidates: string[] = [digits];
    if (digits.startsWith('55') && digits.length === 13 && digits[4] === '9') {
      candidates.push(`${digits.slice(0, 4)}${digits.slice(5)}`);
    } else if (digits.startsWith('55') && digits.length === 12) {
      candidates.push(`${digits.slice(0, 4)}9${digits.slice(4)}`);
    }
    return candidates;
  }

  /**
   * Resolve o JID e o LID (@lid) realmente registrados no WhatsApp para números @s.whatsapp.net
   * (incluindo variação do 9º dígito brasileiro e contas migradas para endereçamento LID).
   */
  private async resolveDeliverableTarget(jid: string): Promise<{
    status: 'FOUND' | 'NOT_FOUND' | 'LOOKUP_ERROR' | 'PASSTHROUGH';
    originalJid: string;
    pnJid: string | null;
    lidJid: string | null;
    checkedCandidates: string[];
    lookupError?: string;
  }> {
    if (!this.sock || !jid || !jid.endsWith('@s.whatsapp.net')) {
      return {
        status: 'PASSTHROUGH',
        originalJid: jid,
        pnJid: jid.endsWith('@s.whatsapp.net') ? jid : null,
        lidJid: jid.endsWith('@lid') ? jid : null,
        checkedCandidates: [],
      };
    }

    const digits = jid.split('@')[0].replace(/\D/g, '');
    if (!digits) {
      return {
        status: 'PASSTHROUGH',
        originalJid: jid,
        pnJid: jid,
        lidJid: null,
        checkedCandidates: [],
      };
    }

    const candidates = this.buildBrazilianCandidates(digits);

    try {
      const sentinel = Symbol('timeout');
      const results = await Promise.race([
        this.sock.onWhatsApp(...candidates),
        sleep(5000).then(() => sentinel),
      ]);

      if (results === sentinel) {
        return {
          status: 'LOOKUP_ERROR',
          originalJid: jid,
          pnJid: jid,
          lidJid: null,
          checkedCandidates: candidates,
          lookupError: 'onWhatsApp timeout (5s)',
        };
      }

      if (Array.isArray(results)) {
        const found = results.find(
          (r) => Boolean(r?.exists) && (Boolean(r?.jid) || Boolean(r?.lid))
        );
        if (found) {
          return {
            status: 'FOUND',
            originalJid: jid,
            pnJid: found.jid || jid,
            lidJid: this.normalizeLidJid(found.lid),
            checkedCandidates: candidates,
          };
        }
        return {
          status: 'NOT_FOUND',
          originalJid: jid,
          pnJid: null,
          lidJid: null,
          checkedCandidates: candidates,
        };
      }

      return {
        status: 'LOOKUP_ERROR',
        originalJid: jid,
        pnJid: jid,
        lidJid: null,
        checkedCandidates: candidates,
        lookupError: 'onWhatsApp returned empty/undefined',
      };
    } catch (err) {
      return {
        status: 'LOOKUP_ERROR',
        originalJid: jid,
        pnJid: jid,
        lidJid: null,
        checkedCandidates: candidates,
        lookupError: err instanceof Error ? err.message : String(err),
      };
    }
  }

  private purgeContactSignalSession(jid: string, includeMeDevices = true): number {
    const senderId = jid.split('@')[0]?.split(':')[0]?.replace(/\D/g, '');
    let removed = 0;
    try {
      if (senderId && senderId.length >= 5) {
        if (fs.existsSync(this.sessionPath)) {
          const files = fs.readdirSync(this.sessionPath);
          for (const file of files) {
            if (
              file.startsWith(`session-${senderId}.`) ||
              file === `session-${senderId}.json`
            ) {
              try {
                fs.rmSync(path.join(this.sessionPath, file), { force: true });
                removed++;
              } catch {
                // ignora
              }
            }
          }
        }
        this.signalKeyCache.deleteMatching(
          (key) =>
            key === `session.${senderId}` ||
            key.startsWith(`session.${senderId}.`)
        );
        this.userDevicesCache.del(senderId);
      }

      if (includeMeDevices) {
        const mePhone = this.sock?.user?.id
          ?.split('@')[0]
          ?.split(':')[0]
          ?.replace(/\D/g, '');
        if (mePhone) {
          this.userDevicesCache.del(mePhone);
        }
        const meLid = (this.sock?.user as { lid?: string } | undefined)?.lid
          ?.split('@')[0]
          ?.split(':')[0]
          ?.replace(/\D/g, '');
        if (meLid) {
          this.userDevicesCache.del(meLid);
        }
      }
    } catch {
      // ignora
    }
    return removed;
  }

  private extractErrorDiagnostic(err: unknown): {
    message: string;
    data: unknown;
    statusCode: number | null;
    stackTop: string[];
  } {
    const boom = err as Boom | undefined;
    const message = err instanceof Error ? err.message : String(err);
    const stackTop =
      err instanceof Error && err.stack
        ? err.stack
            .split('\n')
            .map((l) => l.trim())
            .filter(Boolean)
            .slice(0, 5)
        : [];
    return {
      message,
      data: boom?.data ?? null,
      statusCode: boom?.output?.statusCode ?? null,
      stackTop,
    };
  }

  public async simulateTypingAndSend(
    jid: string,
    text: string,
    simulateTyping = true,
    shouldCancel?: () => boolean,
    options?: {
      fallbackJid?: string | null;
      onDeliveredJid?: (deliveredJid: string) => Promise<void> | void;
    }
  ): Promise<string | null> {
    if (shouldCancel?.()) {
      throw new Error('REPLY_CANCELLED');
    }
    if (!this.sock || this.status !== 'CONNECTED') {
      throw new Error('WhatsApp não está conectado.');
    }

    const resolved = await this.resolveDeliverableTarget(jid);
    const meId = this.sock.user?.id || null;
    const meLid = (this.sock.user as { lid?: string } | undefined)?.lid || null;

    if (resolved.status === 'NOT_FOUND') {
      const digits = jid.split('@')[0].replace(/\D/g, '');
      const notFoundMsg = `Número +${digits} não está registrado no WhatsApp (verificado com e sem o 9º dígito). Confira o DDD e os dígitos do contato.`;
      console.warn(
        `[WA][${this.userId}] Envio bloqueado — número não encontrado no WhatsApp:`,
        JSON.stringify({
          originalJid: jid,
          checkedCandidates: resolved.checkedCandidates,
          meId,
          meLid,
        })
      );
      const err = new Error(notFoundMsg) as Error & {
        diagnostic?: Record<string, unknown>;
      };
      err.diagnostic = {
        reason: 'NUMBER_NOT_ON_WHATSAPP',
        originalJid: jid,
        checkedCandidates: resolved.checkedCandidates,
        meId,
        meLid,
      };
      throw err;
    }

    const canUseLid = this.hasUsableMeLid();
    const rawTargets: Array<string | null | undefined> = [];

    if (resolved.status === 'FOUND') {
      if (this.preferLidForPnSends && resolved.lidJid && canUseLid) {
        rawTargets.push(resolved.lidJid, resolved.pnJid);
      } else if (resolved.lidJid && canUseLid) {
        rawTargets.push(resolved.pnJid, resolved.lidJid);
      } else {
        rawTargets.push(resolved.pnJid);
      }
    } else if (resolved.status === 'LOOKUP_ERROR') {
      rawTargets.push(jid);
      for (const candidate of resolved.checkedCandidates) {
        rawTargets.push(`${candidate}@s.whatsapp.net`);
      }
    } else {
      rawTargets.push(jid, options?.fallbackJid);
    }

    const targetQueue = Array.from(
      new Set(rawTargets.filter((t): t is string => Boolean(t && t.trim())))
    );
    const primaryTarget = targetQueue[0] || jid;

    if (simulateTyping) {
      try {
        // Timeout de segurança para presenceSubscribe nunca travar envio em contas Business/@lid
        await Promise.race([
          (async () => {
            await this.sock!.presenceSubscribe(primaryTarget);
            await this.sock!.sendPresenceUpdate('composing', primaryTarget);
          })(),
          sleep(2000),
        ]);
        const typingMs = randomInt(3000, 7000);
        const deadline = Date.now() + typingMs;
        while (Date.now() < deadline) {
          if (shouldCancel?.()) {
            await Promise.race([
              this.sock.sendPresenceUpdate('paused', primaryTarget),
              sleep(800),
            ]);
            throw new Error('REPLY_CANCELLED');
          }
          await sleep(Math.min(250, deadline - Date.now()));
        }
        await Promise.race([
          this.sock.sendPresenceUpdate('paused', primaryTarget),
          sleep(1500),
        ]);
      } catch (err) {
        if (err instanceof Error && err.message === 'REPLY_CANCELLED') {
          throw err;
        }
        // Best-effort
      }
    }

    if (shouldCancel?.()) {
      throw new Error('REPLY_CANCELLED');
    }

    const attempts: Array<{
      target: string;
      phase: 'initial' | 'fallback' | 'retry-after-purge';
      error: ReturnType<UserWhatsAppSession['extractErrorDiagnostic']>;
    }> = [];

    let sent: Awaited<ReturnType<WASocket['sendMessage']>> | undefined;
    let deliveredJid = primaryTarget;
    let lastError: unknown = null;
    let sawBadRequestOnPn = false;

    for (let idx = 0; idx < targetQueue.length; idx++) {
      const target = targetQueue[idx];
      if (!this.sock || this.status !== 'CONNECTED') {
        throw new Error('WhatsApp não está conectado.');
      }

      try {
        sent = await this.sock.sendMessage(target, { text });
        deliveredJid = target;
        if (
          sawBadRequestOnPn &&
          target.endsWith('@lid') &&
          !this.preferLidForPnSends
        ) {
          this.preferLidForPnSends = true;
          console.log(
            `[WA][${this.userId}] Fallback via LID (${target}) funcionou após bad-request em ${jid} — ativando preferência LID para esta conta.`
          );
        }
        break;
      } catch (err) {
        lastError = err;
        const diag = this.extractErrorDiagnostic(err);
        attempts.push({
          target,
          phase: idx === 0 ? 'initial' : 'fallback',
          error: diag,
        });

        const lower = diag.message.toLowerCase();
        const isRecoverable =
          lower.includes('bad-request') ||
          lower.includes('bad mac') ||
          lower.includes('messagecountererror') ||
          lower.includes('no sessions') ||
          lower.includes('session');

        if (lower.includes('bad-request') && target.endsWith('@s.whatsapp.net')) {
          sawBadRequestOnPn = true;
        }

        if (!isRecoverable || !this.sock || this.status !== 'CONNECTED') {
          break;
        }

        const purged = this.purgeContactSignalSession(target, true);
        const hasNextTarget = idx + 1 < targetQueue.length;

        console.warn(
          `[WA][${this.userId}] Erro "${diag.message}" ao enviar para ${target} (purged=${purged}, nextTarget=${hasNextTarget ? targetQueue[idx + 1] : 'retry-same'}).`,
          JSON.stringify({
            originalJid: jid,
            resolvedStatus: resolved.status,
            resolvedPn: resolved.pnJid,
            resolvedLid: resolved.lidJid,
            meId,
            meLid,
            errData: diag.data,
            stackTop: diag.stackTop.slice(0, 3),
          })
        );

        if (hasNextTarget) {
          await sleep(200);
          continue;
        }

        // Último alvo da fila: faz uma tentativa extra após limpeza de sessão Signal e cache de dispositivos
        await sleep(350);
        try {
          sent = await this.sock.sendMessage(target, { text });
          deliveredJid = target;
          break;
        } catch (retryErr) {
          lastError = retryErr;
          attempts.push({
            target,
            phase: 'retry-after-purge',
            error: this.extractErrorDiagnostic(retryErr),
          });
        }
      }
    }

    if (!sent) {
      const lastDiag = this.extractErrorDiagnostic(lastError);
      const diagnosticPayload = {
        originalJid: jid,
        resolved,
        targetQueue,
        preferLidForPnSends: this.preferLidForPnSends,
        canUseLid,
        meId,
        meLid,
        attempts,
      };
      console.error(
        `[WA][${this.userId}] Falha definitiva no envio para ${jid}:`,
        JSON.stringify(diagnosticPayload)
      );

      const finalMsg = lastDiag.message.toLowerCase().includes('bad-request')
        ? `WhatsApp recusou o envio (bad-request) para ${jid.split('@')[0]}. Verifique se o número possui WhatsApp ativo; se o problema ocorrer com vários contatos, clique em "Reparar Criptografia" ou reconecte o WhatsApp na aba Conexão.`
        : lastDiag.message;

      const wrapped = new Error(finalMsg) as Error & {
        diagnostic?: Record<string, unknown>;
      };
      wrapped.diagnostic = diagnosticPayload;
      throw wrapped;
    }

    if (options?.onDeliveredJid) {
      try {
        await options.onDeliveredJid(deliveredJid);
      } catch {
        // best-effort
      }
    }

    const sentId = sent?.key?.id || null;
    this.rememberSentMessage(sentId, sent?.message || { conversation: text });
    return sentId;
  }

  public async sendManualMessage(
    conversationId: string,
    body: string,
    senderMeta?: { userId?: string; name?: string }
  ): Promise<{
    message: Awaited<ReturnType<typeof prisma.message.create>>;
    autoPausedAi: boolean;
  }> {
    const conversation = await prisma.conversation.findFirst({
      where: { id: conversationId, userId: this.userId },
      include: { contact: true },
    });

    if (!conversation) {
      throw new Error('Conversa não encontrada.');
    }

    const targetJid = conversation.contact.replyJid || conversation.contact.jid;
    const fallbackJid =
      conversation.contact.replyJid &&
      conversation.contact.replyJid !== conversation.contact.jid
        ? conversation.contact.jid
        : null;

    const waMessageId = await this.simulateTypingAndSend(
      targetJid,
      body,
      false,
      undefined,
      {
        fallbackJid,
        onDeliveredJid: async (deliveredJid) => {
          if (deliveredJid && deliveredJid !== conversation.contact.replyJid) {
            await prisma.contact
              .update({
                where: { id: conversation.contact.id },
                data: { replyJid: deliveredJid },
              })
              .catch(() => {});
          }
        },
      }
    );

    const message = await prisma.message.create({
      data: {
        conversationId: conversation.id,
        waMessageId: waMessageId || undefined,
        direction: 'OUTBOUND',
        senderType: 'HUMAN',
        senderUserId: senderMeta?.userId || null,
        senderName: senderMeta?.name || null,
        body,
        status: 'SENT',
      },
    });

    const settings = await prisma.userSettings.findUnique({
      where: { userId: this.userId },
    });
    let autoPausedAi = false;

    const updateData: {
      lastMessageAt: Date;
      lastMessagePreview: string;
      unreadCount: number;
      needsHumanAttention: boolean;
      humanAttentionReason: null;
      humanAttentionAt: null;
      attentionResolvedAt: Date;
      mode?: string;
    } = {
      lastMessageAt: new Date(),
      lastMessagePreview: body.slice(0, 120),
      unreadCount: 0,
      needsHumanAttention: false,
      humanAttentionReason: null,
      humanAttentionAt: null,
      attentionResolvedAt: new Date(),
    };

    if (settings?.autoPauseOnManualSend && conversation.mode === 'AUTO') {
      updateData.mode = 'MANUAL';
      autoPausedAi = true;
    }

    const updatedConv = await prisma.conversation.update({
      where: { id: conversation.id },
      data: updateData,
      include: {
        contact: { include: { tags: { include: { tag: true } } } },
        activeRule: true,
      },
    });

    emitUserEvent(this.userId, 'message:new', message);
    emitUserEvent(this.userId, 'conversation:updated', updatedConv);
    emitUserEvent(this.userId, 'dashboard:refresh', {});

    await logActivity(
      this.userId,
      'WHATSAPP',
      `Mensagem manual enviada${senderMeta?.name ? ` por ${senderMeta.name}` : ''} para ${conversation.contact.name || conversation.contact.phone}${
        autoPausedAi ? ' (IA pausada automaticamente neste chat)' : ''
      }.`,
      'INFO'
    );

    return { message, autoPausedAi };
  }

  private async handleIncomingMessage(msg: proto.IWebMessageInfo): Promise<void> {
    try {
      const rawRemoteJid = msg.key?.remoteJid;
      if (!rawRemoteJid) return;
      if (msg.key.fromMe) return;
      if (rawRemoteJid === 'status@broadcast' || rawRemoteJid.endsWith('@g.us')) {
        return;
      }

      // Resolve JID real em contas Business/multi-device que enviam @lid com remoteJidAlt/senderPn
      const keyAny = msg.key as unknown as {
        remoteJidAlt?: string;
        senderPn?: string;
      };
      let remoteJid = rawRemoteJid;
      if (rawRemoteJid.endsWith('@lid')) {
        const alt = keyAny.remoteJidAlt || keyAny.senderPn;
        if (alt && alt.endsWith('@s.whatsapp.net')) {
          remoteJid = alt;
        }
      }

      const unwrapped = unwrapMessage(msg.message);
      const imageMsg = unwrapped?.imageMessage;
      const audioMsg = unwrapped?.audioMessage;
      const caption = imageMsg?.caption?.trim() || '';
      let body = extractTextFromMessage(unwrapped).trim();
      let mediaType: string | null = null;
      let imageAnalysis: string | null = null;
      let audioTranscript: string | null = null;

      if (imageMsg) {
        mediaType = 'image';
        if (!body) {
          body = caption ? `[Imagem] ${caption}` : '[Imagem enviada]';
        }
      } else if (audioMsg) {
        mediaType = 'audio';
        const secs = audioMsg.seconds ? ` (${audioMsg.seconds}s)` : '';
        body = audioMsg.ptt
          ? `[Mensagem de voz${secs}]`
          : `[Áudio enviado${secs}]`;
      }

      if (!body) {
        const keys = Object.keys(msg.message || {}).filter(
          (k) =>
            k !== 'messageContextInfo' &&
            k !== 'senderKeyDistributionMessage' &&
            k !== 'protocolMessage' &&
            k !== 'reactionMessage'
        );
        if (keys.length > 0) {
          console.log(
            `[WhatsApp] Mensagem ignorada de ${remoteJid} (tipos não textuais: ${keys.join(', ')})`
          );
        }
        return;
      }

      const [settings, userMeta] = await Promise.all([
        prisma.userSettings.findUnique({ where: { userId: this.userId } }),
        prisma.user.findUnique({
          where: { id: this.userId },
          select: { isOwner: true, role: true, permissionsJson: true },
        }),
      ]);
      const userPerms =
        userMeta && isUserAdmin({ isOwner: userMeta.isOwner, role: (userMeta.role as 'ADMIN' | 'USER') || 'USER' })
          ? { vision: true, audio: true }
          : parsePermissions(userMeta?.permissionsJson);

      const phone = remoteJid.split('@')[0].replace(/\D/g, '');
      const pushName = msg.pushName?.trim() || null;

      // Se o módulo de leitura de imagens estiver ativo e permitido para este usuário, analisa com IA multimodal
      if (imageMsg && settings?.enableImageReading && userPerms.vision) {
        try {
          const mediaBuffer = (await downloadMediaMessage(
            msg,
            'buffer',
            {},
            {
              logger,
              reuploadRequest: this.sock!.updateMediaMessage,
            }
          )) as Buffer;

          const maxBytes = 6 * 1024 * 1024; // Limite de 6MB por segurança
          if (mediaBuffer && mediaBuffer.length > 0 && mediaBuffer.length <= maxBytes) {
            const mimeType = imageMsg.mimetype || 'image/jpeg';
            const vision = await analyzeImageWithAi(
              this.userId,
              mediaBuffer.toString('base64'),
              mimeType,
              caption || undefined
            );
            imageAnalysis = vision.description;
            await logActivity(
              this.userId,
              'AI',
              `Imagem recebida de ${pushName || phone} analisada com sucesso (${vision.modelUsed}).`,
              'SUCCESS'
            );
          } else if (mediaBuffer && mediaBuffer.length > maxBytes) {
            await logActivity(
              this.userId,
              'AI',
              `Imagem de ${pushName || phone} excedeu 6MB e foi ignorada na leitura de visão.`,
              'WARN'
            );
          }
        } catch (visionErr) {
          await logActivity(
            this.userId,
            'AI',
            `Falha ao ler imagem de ${pushName || phone}: ${
              visionErr instanceof Error ? visionErr.message : 'erro desconhecido'
            }`,
            'ERROR'
          );
        }
      }

      // Se o módulo de transcrição de áudio estiver ativo e permitido para este usuário, transcreve com Gemini multimodal
      if (audioMsg && settings?.enableAudioTranscription && userPerms.audio) {
        try {
          const mediaBuffer = (await downloadMediaMessage(
            msg,
            'buffer',
            {},
            {
              logger,
              reuploadRequest: this.sock!.updateMediaMessage,
            }
          )) as Buffer;

          const maxAudioBytes = 10 * 1024 * 1024; // Limite de 10MB (~15-20 min OGG Opus)
          if (
            mediaBuffer &&
            mediaBuffer.length > 0 &&
            mediaBuffer.length <= maxAudioBytes
          ) {
            const mimeType = audioMsg.mimetype || 'audio/ogg';
            const result = await transcribeAudioWithAi(
              this.userId,
              mediaBuffer.toString('base64'),
              mimeType
            );
            audioTranscript = result.transcript;
            await logActivity(
              this.userId,
              'AI',
              `Áudio recebido de ${pushName || phone} transcrito com sucesso (${result.modelUsed}).`,
              'SUCCESS'
            );
          } else if (mediaBuffer && mediaBuffer.length > maxAudioBytes) {
            await logActivity(
              this.userId,
              'AI',
              `Áudio de ${pushName || phone} excedeu 10MB e não foi transcrito.`,
              'WARN'
            );
          }
        } catch (audioErr) {
          await logActivity(
            this.userId,
            'AI',
            `Falha ao transcrever áudio de ${pushName || phone}: ${
              audioErr instanceof Error ? audioErr.message : 'erro desconhecido'
            }`,
            'ERROR'
          );
        }
      }

      // Preserva rawRemoteJid (incluindo @lid) como replyJid para manter as chaves Signal
      // sincronizadas ao responder, evitando Bad MAC / "Aguardando mensagem..." no cliente.
      const contact = await prisma.contact.upsert({
        where: { userId_jid: { userId: this.userId, jid: remoteJid } },
        update: {
          ...(pushName ? { name: pushName } : {}),
          replyJid: rawRemoteJid,
        },
        create: {
          userId: this.userId,
          phone,
          jid: remoteJid,
          replyJid: rawRemoteJid,
          name: pushName,
        },
      });

      const initialNewConvMode: 'AUTO' | 'MANUAL' =
        settings?.defaultNewConversationMode === 'MANUAL' ? 'MANUAL' : 'AUTO';

      const conversation = await prisma.conversation.upsert({
        where: { contactId: contact.id },
        update: {
          lastMessageAt: new Date(),
          lastMessagePreview: body.slice(0, 120),
          unreadCount: { increment: 1 },
        },
        create: {
          userId: this.userId,
          contactId: contact.id,
          mode: initialNewConvMode,
          lastMessageAt: new Date(),
          lastMessagePreview: body.slice(0, 120),
          unreadCount: 1,
        },
        include: {
          contact: { include: { tags: { include: { tag: true } } } },
          activeRule: true,
        },
      });

      const waMessageId = msg.key.id || undefined;
      if (waMessageId) {
        const exists = await prisma.message.findUnique({
          where: {
            conversationId_waMessageId: {
              conversationId: conversation.id,
              waMessageId,
            },
          },
        });
        if (exists) return;
      }

      const savedMsg = await prisma.message.create({
        data: {
          conversationId: conversation.id,
          waMessageId,
          direction: 'INBOUND',
          senderType: 'CONTACT',
          body,
          mediaType,
          imageAnalysis,
          audioTranscript,
          status: 'DELIVERED',
        },
      });

      emitUserEvent(this.userId, 'message:new', savedMsg);
      emitUserEvent(this.userId, 'conversation:updated', conversation);
      emitUserEvent(this.userId, 'dashboard:refresh', {});

      const contactLabel = contact.name || contact.phone;
      await logActivity(
        this.userId,
        'WHATSAPP',
        `${imageMsg ? 'Imagem' : audioMsg ? 'Áudio' : 'Mensagem'} recebido(a) de ${contactLabel}.`,
        'INFO'
      );

      if (settings?.globalAutomationPaused) {
        await logActivity(
          this.userId,
          'AI',
          `Automação global pausada — IA não respondeu ${contactLabel}.`,
          'WARN'
        );
        return;
      }

      if (conversation.mode !== 'AUTO') {
        await logActivity(
          this.userId,
          'AI',
          `Chat com ${contactLabel} está em modo Manual — aguardando resposta humana.`,
          'INFO'
        );
        void detectCalendarSuggestionFromConversation(
          this.userId,
          conversation.id,
          false
        ).catch(() => {});
        return;
      }

      // Se o alerta de conversa longa + pausa automática estiverem ativos e o limite já foi atingido,
      // alerta e pausa antes de acionar a IA novamente para evitar respostas confusas.
      if (settings?.alertOnLongConversation) {
        const longLimit = Math.max(
          4,
          Math.min(200, settings.longConversationMessageLimit || 20)
        );
        const activeCount = await this.countMessagesSinceLastHumanReview(
          conversation.id,
          conversation.attentionResolvedAt
        );
        if (activeCount >= longLimit) {
          const longReason = settings.pauseAiOnLongConversation
            ? `Conversa longa (${activeCount} mensagens sem intervenção humana — limite: ${longLimit}). IA pausada automaticamente para evitar confusão.`
            : `Conversa longa (${activeCount} mensagens sem intervenção humana — limite: ${longLimit}). Recomenda-se revisar no painel para evitar confusão da IA.`;
          const flaggedConv = await prisma.conversation.update({
            where: { id: conversation.id },
            data: {
              ...(settings.pauseAiOnLongConversation ? { mode: 'MANUAL' } : {}),
              needsHumanAttention: true,
              humanAttentionAt: new Date(),
              humanAttentionReason: longReason,
            },
            include: {
              contact: { include: { tags: { include: { tag: true } } } },
              activeRule: true,
            },
          });
          emitUserEvent(this.userId, 'conversation:updated', flaggedConv);
          emitUserEvent(this.userId, 'dashboard:refresh', {});

          if (!conversation.needsHumanAttention || settings.pauseAiOnLongConversation) {
            await logActivity(
              this.userId,
              'AI',
              `Alerta de conversa longa para ${contactLabel}: ${activeCount} mensagens sem revisão humana (limite: ${longLimit})${
                settings.pauseAiOnLongConversation ? ' — IA pausada automaticamente.' : '.'
              }`,
              'WARN'
            );
          }

          if (settings.pauseAiOnLongConversation) {
            void detectCalendarSuggestionFromConversation(
              this.userId,
              conversation.id,
              false
            ).catch(() => {});
            return;
          }
        }
      }

      // Controle de Horário de Trabalho (Horário Comercial ou Atendimento Inverso)
      const bh = evaluateBusinessHours(settings);
      if (bh.enabled && !bh.aiAllowedNow) {
        const customerSnippet = body.replace(/\s+/g, ' ').trim().slice(0, 90);
        const flagOffHoursAttention = async (
          reason: string,
          extraData: Record<string, unknown> = {}
        ) => {
          const flaggedConv = await prisma.conversation.update({
            where: { id: conversation.id },
            data: {
              ...extraData,
              needsHumanAttention: true,
              humanAttentionAt: new Date(),
              humanAttentionReason: reason,
            },
            include: {
              contact: { include: { tags: { include: { tag: true } } } },
              activeRule: true,
            },
          });
          emitUserEvent(this.userId, 'conversation:updated', flaggedConv);
          emitUserEvent(this.userId, 'dashboard:refresh', {});
          return flaggedConv;
        };

        if (bh.offHoursAction === 'SEND_MESSAGE' && bh.offHoursMessage.trim()) {
          const lastSentMs = this.lastOffHoursNoticeAt.get(conversation.id) || 0;
          const cooldownMs = bh.offHoursCooldownMin * 60 * 1000;
          if (Date.now() - lastSentMs >= cooldownMs) {
            this.lastOffHoursNoticeAt.set(conversation.id, Date.now());
            const noticeText = renderOffHoursMessage(
              bh.offHoursMessage,
              contact.name
            );
            try {
              const targetJid = contact.replyJid || contact.jid;
              const waNoticeId = await this.simulateTypingAndSend(
                targetJid,
                noticeText,
                true
              );
              const savedNotice = await prisma.message.create({
                data: {
                  conversationId: conversation.id,
                  waMessageId: waNoticeId || undefined,
                  direction: 'OUTBOUND',
                  senderType: 'AI',
                  body: noticeText,
                  status: 'SENT',
                },
              });
              emitUserEvent(this.userId, 'message:new', savedNotice);
              await flagOffHoursAttention(
                `Mensagem fora do horário (${bh.currentLocalTime}) — aviso enviado. Cliente: "${customerSnippet}"`,
                {
                  lastMessageAt: new Date(),
                  lastMessagePreview: noticeText.slice(0, 120),
                }
              );
              await logActivity(
                this.userId,
                'AI',
                `Aviso de fora do horário (${bh.currentLocalTime}) enviado para ${contactLabel} e alerta de atenção humana gerado no Painel.`,
                'WARN'
              );
            } catch (noticeErr) {
              await flagOffHoursAttention(
                `Mensagem fora do horário (${bh.currentLocalTime}) — falha ao enviar aviso automático. Cliente: "${customerSnippet}"`
              );
              await logActivity(
                this.userId,
                'AI',
                `Falha ao enviar aviso de fora do horário para ${contactLabel}: ${
                  noticeErr instanceof Error ? noticeErr.message : 'erro desconhecido'
                } (alerta de atenção humana gerado).`,
                'ERROR'
              );
            }
          } else {
            await flagOffHoursAttention(
              `Nova mensagem fora do horário (${bh.currentLocalTime}) — aviso já enviado recentemente. Cliente: "${customerSnippet}"`
            );
            await logActivity(
              this.userId,
              'AI',
              `Fora do horário (${bh.currentLocalTime}) — aviso já enviado recentemente para ${contactLabel} (cooldown ${bh.offHoursCooldownMin} min); alerta de atenção humana mantido.`,
              'INFO'
            );
          }
        } else {
          await flagOffHoursAttention(
            `Mensagem recebida fora do horário (${bh.currentLocalTime}) — IA pausada. Cliente: "${customerSnippet}"`
          );
          await logActivity(
            this.userId,
            'AI',
            `Fora do horário de trabalho (${bh.currentLocalTime}) — IA pausada para ${contactLabel} e alerta de atenção humana gerado no Painel.`,
            'WARN'
          );
        }
        return;
      }

      const existingTimer = this.pendingAiTimers.get(conversation.id);
      if (existingTimer) {
        clearTimeout(existingTimer);
      }

      const runGen = this.bumpReplyGeneration(conversation.id);

      this.setReplyQueueItem({
        conversationId: conversation.id,
        contactName: contactLabel,
        contactPhone: contact.phone,
        lastIncomingPreview: body.slice(0, 80),
        status: 'RECEIVED_QUEUED',
        detail: 'Mensagem recebida — na fila de processamento',
        updatedAt: new Date().toISOString(),
      });

      const timer = setTimeout(() => {
        this.pendingAiTimers.delete(conversation.id);
        if (!this.isReplyRunActive(conversation.id, runGen)) return;
        void this.respondWithAi(
          conversation.id,
          contact.replyJid || contact.jid,
          contactLabel,
          contact.phone,
          body.slice(0, 80),
          runGen
        );
      }, 2500);

      this.pendingAiTimers.set(conversation.id, timer);
    } catch (err) {
      console.error('[WhatsApp] Erro ao processar mensagem recebida:', err);
      await logActivity(
        this.userId,
        'WHATSAPP',
        `Erro ao processar mensagem recebida: ${
          err instanceof Error ? err.message : 'desconhecido'
        }`,
        'ERROR'
      );
    }
  }

  public async triggerAiReplyNow(conversationId: string): Promise<{
    message: Awaited<ReturnType<typeof prisma.message.create>>;
    ruleName: string;
    ruleLevel: string;
  }> {
    const conv = await prisma.conversation.findFirst({
      where: { id: conversationId, userId: this.userId },
      include: { contact: true },
    });
    if (!conv) {
      throw new Error('Conversa não encontrada.');
    }
    const existingTimer = this.pendingAiTimers.get(conversationId);
    if (existingTimer) {
      clearTimeout(existingTimer);
      this.pendingAiTimers.delete(conversationId);
    }

    const runGen = this.bumpReplyGeneration(conversationId);
    const contactLabel = conv.contact.name || conv.contact.phone;
    const preview = conv.lastMessagePreview || 'Resposta acionada manualmente';

    try {
      this.setReplyQueueItem({
        conversationId,
        contactName: contactLabel,
        contactPhone: conv.contact.phone,
        lastIncomingPreview: preview,
        status: 'PROCESSING',
        detail: 'Analisando últimos 20 min e gerando resposta...',
        updatedAt: new Date().toISOString(),
      });

      const reply = await generateConversationReply(this.userId, conversationId);
      if (!this.isReplyRunActive(conversationId, runGen)) {
        throw new Error('REPLY_CANCELLED');
      }

      this.setReplyQueueItem({
        conversationId,
        contactName: contactLabel,
        contactPhone: conv.contact.phone,
        lastIncomingPreview: preview,
        status: 'RESPONDING',
        detail: 'Digitando e enviando resposta no WhatsApp...',
        updatedAt: new Date().toISOString(),
      });

      const waMessageId = await this.simulateTypingAndSend(
        conv.contact.replyJid || conv.contact.jid,
        reply.text,
        true,
        () => !this.isReplyRunActive(conversationId, runGen)
      );

      const savedOut = await prisma.message.create({
        data: {
          conversationId,
          waMessageId: waMessageId || undefined,
          direction: 'OUTBOUND',
          senderType: 'AI',
          body: reply.text,
          status: 'SENT',
        },
      });

      const settingsForAlerts = await prisma.userSettings.findUnique({
        where: { userId: this.userId },
      });
      const attentionEval = await this.evaluatePostAiAttentionAlerts(
        conversationId,
        conv.attentionResolvedAt,
        reply,
        settingsForAlerts
      );

      const updatedConv = await prisma.conversation.update({
        where: { id: conversationId },
        data: {
          lastMessageAt: new Date(),
          lastMessagePreview: reply.text.slice(0, 120),
          ...(attentionEval.shouldFlag
            ? {
                ...(attentionEval.shouldPauseToManual ? { mode: 'MANUAL' } : {}),
                needsHumanAttention: true,
                humanAttentionAt: new Date(),
                humanAttentionReason: attentionEval.reason,
              }
            : {}),
        },
        include: {
          contact: { include: { tags: { include: { tag: true } } } },
          activeRule: true,
        },
      });

      if (this.isReplyRunActive(conversationId, runGen)) {
        this.setReplyQueueItem({
          conversationId,
          contactName: contactLabel,
          contactPhone: conv.contact.phone,
          lastIncomingPreview: preview,
          status: 'RESPONDED',
          detail: attentionEval.queueBadge
            ? `Respondido • ${attentionEval.queueBadge}`
            : `Respondido (${reply.ruleName})`,
          updatedAt: new Date().toISOString(),
        });
      }

      emitUserEvent(this.userId, 'message:new', savedOut);
      emitUserEvent(this.userId, 'conversation:updated', updatedConv);
      emitUserEvent(this.userId, 'dashboard:refresh', {});

      await logActivity(
        this.userId,
        'AI',
        `IA respondeu ${contactLabel} (Regra ${reply.ruleLevel}: ${reply.ruleName}).`,
        'SUCCESS'
      );

      if (attentionEval.shouldFlag && attentionEval.logMessage) {
        await logActivity(
          this.userId,
          'AI',
          attentionEval.logMessage(contactLabel),
          'WARN'
        );
      }

      void detectCalendarSuggestionFromConversation(
        this.userId,
        conversationId,
        false
      ).catch(() => {});

      return {
        message: savedOut,
        ruleName: reply.ruleName,
        ruleLevel: reply.ruleLevel,
      };
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : 'Erro desconhecido';
      if (
        errMsg === 'REPLY_CANCELLED' ||
        !this.isReplyRunActive(conversationId, runGen)
      ) {
        throw new Error('Processamento cancelado pelo usuário.');
      }
      this.setReplyQueueItem({
        conversationId,
        contactName: contactLabel,
        contactPhone: conv.contact.phone,
        lastIncomingPreview: preview,
        status: 'FAILED',
        detail: summarizeQueueError(errMsg),
        updatedAt: new Date().toISOString(),
      });
      console.error(
        `[WhatsApp][AI] Falha na resposta manual da IA para ${contactLabel} (${conversationId}):`,
        errMsg
      );
      await logActivity(
        this.userId,
        'AI',
        `Falha na resposta da IA para ${contactLabel}: ${errMsg}`,
        'ERROR'
      );
      throw err;
    }
  }

  private async respondWithAi(
    conversationId: string,
    jid: string,
    contactLabel: string,
    contactPhone = '',
    lastIncomingPreview = '',
    runGen?: number
  ): Promise<void> {
    const activeGen =
      runGen !== undefined ? runGen : this.bumpReplyGeneration(conversationId);
    try {
      if (!this.isReplyRunActive(conversationId, activeGen)) return;

      const [settings, conv] = await Promise.all([
        prisma.userSettings.findUnique({ where: { userId: this.userId } }),
        prisma.conversation.findFirst({
          where: { id: conversationId, userId: this.userId },
          include: { contact: true },
        }),
      ]);

      if (!this.isReplyRunActive(conversationId, activeGen)) return;

      const phone = contactPhone || conv?.contact.phone || '';
      const preview = lastIncomingPreview || conv?.lastMessagePreview || '';

      const bhCheck = evaluateBusinessHours(settings);
      if (
        !conv ||
        conv.mode !== 'AUTO' ||
        settings?.globalAutomationPaused ||
        (bhCheck.enabled && !bhCheck.aiAllowedNow)
      ) {
        console.log(
          `[WhatsApp][AI] Ignorando resposta para ${contactLabel} (mode=${conv?.mode}, globalPaused=${settings?.globalAutomationPaused}, bhAllowed=${bhCheck.aiAllowedNow})`
        );
        this.removeReplyQueueItem(conversationId);
        return;
      }

      this.setReplyQueueItem({
        conversationId,
        contactName: contactLabel,
        contactPhone: phone,
        lastIncomingPreview: preview,
        status: 'PROCESSING',
        detail: 'Analisando últimos 20 min e gerando resposta...',
        updatedAt: new Date().toISOString(),
      });

      const reply = await generateConversationReply(this.userId, conversationId);
      if (!this.isReplyRunActive(conversationId, activeGen)) return;

      this.setReplyQueueItem({
        conversationId,
        contactName: contactLabel,
        contactPhone: phone,
        lastIncomingPreview: preview,
        status: 'RESPONDING',
        detail: 'Digitando e enviando resposta no WhatsApp...',
        updatedAt: new Date().toISOString(),
      });

      const targetJid = conv.contact.replyJid || jid || conv.contact.jid;
      const waMessageId = await this.simulateTypingAndSend(
        targetJid,
        reply.text,
        true,
        () => !this.isReplyRunActive(conversationId, activeGen)
      );

      const savedOut = await prisma.message.create({
        data: {
          conversationId,
          waMessageId: waMessageId || undefined,
          direction: 'OUTBOUND',
          senderType: 'AI',
          body: reply.text,
          status: 'SENT',
        },
      });

      const attentionEval = await this.evaluatePostAiAttentionAlerts(
        conversationId,
        conv.attentionResolvedAt,
        reply,
        settings
      );

      const updatedConv = await prisma.conversation.update({
        where: { id: conversationId },
        data: {
          lastMessageAt: new Date(),
          lastMessagePreview: reply.text.slice(0, 120),
          ...(attentionEval.shouldFlag
            ? {
                ...(attentionEval.shouldPauseToManual ? { mode: 'MANUAL' } : {}),
                needsHumanAttention: true,
                humanAttentionAt: new Date(),
                humanAttentionReason: attentionEval.reason,
              }
            : {}),
        },
        include: {
          contact: { include: { tags: { include: { tag: true } } } },
          activeRule: true,
        },
      });

      if (this.isReplyRunActive(conversationId, activeGen)) {
        this.setReplyQueueItem({
          conversationId,
          contactName: contactLabel,
          contactPhone: phone,
          lastIncomingPreview: preview,
          status: 'RESPONDED',
          detail: attentionEval.queueBadge
            ? `Respondido • ${attentionEval.queueBadge}`
            : `Respondido (${reply.ruleName})`,
          updatedAt: new Date().toISOString(),
        });
      }

      emitUserEvent(this.userId, 'message:new', savedOut);
      emitUserEvent(this.userId, 'conversation:updated', updatedConv);
      emitUserEvent(this.userId, 'dashboard:refresh', {});

      await logActivity(
        this.userId,
        'AI',
        `IA respondeu ${contactLabel} (Regra ${reply.ruleLevel}: ${reply.ruleName}).`,
        'SUCCESS'
      );

      if (attentionEval.shouldFlag && attentionEval.logMessage) {
        await logActivity(
          this.userId,
          'AI',
          attentionEval.logMessage(contactLabel),
          'WARN'
        );
      }

      if (settings?.autoSummarizeConversations) {
        void generateConversationSummary(this.userId, conversationId).catch(
          () => {}
        );
      }

      void detectCalendarSuggestionFromConversation(
        this.userId,
        conversationId,
        false
      ).catch(() => {});
    } catch (err) {
      const errMsg =
        err instanceof Error ? err.message : 'Erro desconhecido';
      if (
        errMsg === 'REPLY_CANCELLED' ||
        !this.isReplyRunActive(conversationId, activeGen)
      ) {
        return;
      }
      this.setReplyQueueItem({
        conversationId,
        contactName: contactLabel,
        contactPhone: contactPhone || '',
        lastIncomingPreview: lastIncomingPreview || '',
        status: 'FAILED',
        detail: summarizeQueueError(errMsg),
        updatedAt: new Date().toISOString(),
      });
      console.error(
        `[WhatsApp][AI] Falha na resposta da IA para ${contactLabel} (${jid}):`,
        errMsg
      );
      await logActivity(
        this.userId,
        'AI',
        `Falha na resposta da IA para ${contactLabel}: ${errMsg}`,
        'ERROR'
      );
    }
  }

  /**
   * Conta quantas mensagens foram trocadas desde a última intervenção humana
   * (mensagem manual enviada ou marcação de alerta como resolvido no painel).
   */
  private async countMessagesSinceLastHumanReview(
    conversationId: string,
    attentionResolvedAt?: Date | null
  ): Promise<number> {
    const lastHumanMsg = await prisma.message.findFirst({
      where: {
        conversationId,
        senderType: 'HUMAN',
      },
      orderBy: { createdAt: 'desc' },
      select: { createdAt: true },
    });

    let cutoff: Date | null = null;
    if (lastHumanMsg?.createdAt && attentionResolvedAt) {
      cutoff =
        lastHumanMsg.createdAt > attentionResolvedAt
          ? lastHumanMsg.createdAt
          : attentionResolvedAt;
    } else {
      cutoff = lastHumanMsg?.createdAt || attentionResolvedAt || null;
    }

    return prisma.message.count({
      where: {
        conversationId,
        ...(cutoff ? { createdAt: { gt: cutoff } } : {}),
      },
    });
  }

  private async evaluatePostAiAttentionAlerts(
    conversationId: string,
    attentionResolvedAt: Date | null | undefined,
    reply: {
      shouldTransferToHuman: boolean;
      conversationEnded: boolean;
      conversationEndReason?: string;
      ruleName: string;
    },
    settings: {
      alertOnConversationEnd?: boolean;
      alertOnLongConversation?: boolean;
      longConversationMessageLimit?: number;
      pauseAiOnLongConversation?: boolean;
    } | null
  ): Promise<{
    shouldFlag: boolean;
    shouldPauseToManual: boolean;
    reason: string;
    queueBadge?: string;
    logMessage?: (contactLabel: string) => string;
  }> {
    const reasons: string[] = [];
    let shouldPauseToManual = false;
    let queueBadge: string | undefined;

    if (reply.shouldTransferToHuman) {
      reasons.push(
        `Regra "${reply.ruleName}" redirecionou para atendimento humano.`
      );
      shouldPauseToManual = true;
      queueBadge = 'Redirecionado p/ Humano';
    }

    if (settings?.alertOnLongConversation) {
      const longLimit = Math.max(
        4,
        Math.min(200, settings.longConversationMessageLimit || 20)
      );
      const activeCount = await this.countMessagesSinceLastHumanReview(
        conversationId,
        attentionResolvedAt
      );
      if (activeCount >= longLimit) {
        if (settings.pauseAiOnLongConversation) {
          shouldPauseToManual = true;
        }
        reasons.push(
          `Conversa longa (${activeCount} mensagens sem intervenção humana — limite: ${longLimit}).${
            settings.pauseAiOnLongConversation
              ? ' IA pausada automaticamente para evitar confusão.'
              : ' Revise para evitar confusão da IA.'
          }`
        );
        if (!queueBadge) {
          queueBadge = settings.pauseAiOnLongConversation
            ? 'Conversa longa (IA pausada)'
            : 'Alerta: Conversa longa';
        }
      }
    }

    if (settings?.alertOnConversationEnd && reply.conversationEnded) {
      reasons.push(
        reply.conversationEndReason
          ? `Fim de conversa identificado pela IA (${reply.conversationEndReason}) — analisar atendimento.`
          : 'Fim de conversa identificado pela IA — analisar atendimento no painel.'
      );
      if (!queueBadge) {
        queueBadge = 'Alerta: Fim de conversa';
      }
    }

    if (reasons.length === 0) {
      return {
        shouldFlag: false,
        shouldPauseToManual: false,
        reason: '',
      };
    }

    const joinedReason = reasons.join(' • ');
    return {
      shouldFlag: true,
      shouldPauseToManual,
      reason: joinedReason,
      queueBadge,
      logMessage: (contactLabel: string) =>
        `Alerta gerado no Painel para ${contactLabel}: ${joinedReason}`,
    };
  }
}

class WhatsAppManager {
  private sessions = new Map<string, UserWhatsAppSession>();

  public getSession(userId: string): UserWhatsAppSession {
    let session = this.sessions.get(userId);
    if (!session) {
      session = new UserWhatsAppSession(userId);
      this.sessions.set(userId, session);
    }
    return session;
  }

  public getSessionQuickStatus(userId: string): {
    status: WhatsAppConnectionStatus;
    connectedPhone: string | null;
  } {
    const session = this.sessions.get(userId);
    if (!session) {
      return { status: 'DISCONNECTED', connectedPhone: null };
    }
    return session.getQuickStatus();
  }

  public getConnectedCount(): number {
    let count = 0;
    for (const session of this.sessions.values()) {
      if (session.isConnected()) count++;
    }
    return count;
  }

  public shutdownAll(): void {
    for (const session of this.sessions.values()) {
      session.shutdownGracefully();
    }
  }

  public async autoConnectExistingSessions(): Promise<void> {
    try {
      if (!fs.existsSync(config.sessionDir)) return;
      const entries = fs.readdirSync(config.sessionDir, { withFileTypes: true });
      for (const entry of entries) {
        if (!entry.isDirectory()) continue;
        const userId = entry.name;
        const credsPath = path.join(config.sessionDir, userId, 'creds.json');
        if (!fs.existsSync(credsPath)) continue;

        const user = await prisma.user.findUnique({
          where: { id: userId },
          select: { id: true },
        });
        if (!user) continue;

        const session = this.getSession(userId);
        await logActivity(
          userId,
          'WHATSAPP',
          'Sessão local detectada. Restaurando conexão com o WhatsApp...',
          'INFO'
        );
        void session.connect();
      }
    } catch (err) {
      console.error('[WhatsAppManager] Falha ao restaurar sessões:', err);
    }
  }
}

export const whatsappManager = new WhatsAppManager();
