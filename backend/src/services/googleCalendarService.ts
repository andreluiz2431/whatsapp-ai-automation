import crypto from 'crypto';
import { GoogleCalendarConfig } from '@prisma/client';
import { config } from '../config';
import { prisma } from '../db';
import { emitUserEvent, logActivity } from './activityLog';
import { getSessionSecret } from './authService';

const GOOGLE_OAUTH_AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const GOOGLE_OAUTH_TOKEN_URL = 'https://oauth2.googleapis.com/token';
const GOOGLE_USERINFO_URL = 'https://www.googleapis.com/oauth2/v2/userinfo';
const GOOGLE_CALENDAR_API = 'https://www.googleapis.com/calendar/v3';

const CALENDAR_SCOPES = [
  'https://www.googleapis.com/auth/calendar.events',
  'https://www.googleapis.com/auth/calendar.readonly',
  'https://www.googleapis.com/auth/userinfo.email',
].join(' ');

export interface CalendarListItem {
  id: string;
  summary: string;
  primary: boolean;
  timeZone?: string;
  backgroundColor?: string;
}

export interface GoogleCalendarEventItem {
  id: string;
  title: string;
  description: string;
  location: string;
  start: string;
  end: string;
  allDay: boolean;
  htmlLink: string;
  status: string;
  transparency: string;
}

export interface CalendarConflictResult {
  checked: boolean;
  hasConflict: boolean;
  conflicts: Array<{
    id: string;
    title: string;
    start: string;
    end: string;
    htmlLink: string;
  }>;
  error?: string;
}

// Cache leve de disponibilidade (60s por usuário) para não sobrecarregar a API do Google durante o chat
const availabilityCache = new Map<
  string,
  { expiresAt: number; block: string | null }
>();

export function invalidateCalendarAvailabilityCache(userId: string): void {
  availabilityCache.delete(userId);
}

export function parseReminderMinutes(raw?: string | null): number[] {
  if (!raw) return [30, 10];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [30, 10];
    const clean = Array.from(
      new Set(
        parsed
          .map((n) => Math.round(Number(n)))
          .filter((n) => Number.isFinite(n) && n >= 0 && n <= 40320)
      )
    )
      .sort((a, b) => b - a)
      .slice(0, 5);
    return clean;
  } catch {
    return [30, 10];
  }
}

export async function getOrCreateCalendarConfig(
  userId: string
): Promise<GoogleCalendarConfig> {
  let cfg = await prisma.googleCalendarConfig.findUnique({ where: { userId } });
  if (!cfg) {
    cfg = await prisma.googleCalendarConfig.create({
      data: {
        userId,
        enabled: false,
        autoDetectFromChats: true,
        injectAvailabilityToAi: true,
        calendarId: 'primary',
        calendarName: 'Agenda Principal',
        timezone: 'America/Sao_Paulo',
        defaultDurationMin: 60,
        reminderMinutesJson: '[30, 10]',
        emailReminderMinutes: 0,
      },
    });
  }
  return cfg;
}

export function resolveOAuthCredentials(cfg: GoogleCalendarConfig): {
  clientId: string;
  clientSecret: string;
  source: 'user' | 'server' | 'missing';
} {
  const userClientId = (cfg.googleClientId || '').trim();
  const userClientSecret = (cfg.googleClientSecret || '').trim();
  const serverClientId = config.googleClientId;
  const serverClientSecret = config.googleClientSecret;

  // Permite credencial própria do usuário ou fallback para variáveis globais do servidor
  const clientId = userClientId || serverClientId;
  const clientSecret = userClientSecret || serverClientSecret;

  if (!clientId || !clientSecret) {
    return { clientId, clientSecret, source: 'missing' };
  }
  return {
    clientId,
    clientSecret,
    source: userClientSecret ? 'user' : 'server',
  };
}

export function createOAuthState(userId: string, redirectUri: string): string {
  const payload = Buffer.from(
    JSON.stringify({ userId, redirectUri, ts: Date.now() }),
    'utf-8'
  ).toString('base64url');
  const sig = crypto
    .createHmac('sha256', getSessionSecret())
    .update(payload)
    .digest('base64url');
  return `${payload}.${sig}`;
}

export function verifyOAuthState(
  state: string
): { userId: string; redirectUri: string } | null {
  try {
    const [payload, sig] = String(state || '').split('.');
    if (!payload || !sig) return null;
    const expected = crypto
      .createHmac('sha256', getSessionSecret())
      .update(payload)
      .digest('base64url');
    const sigBuf = Buffer.from(sig);
    const expBuf = Buffer.from(expected);
    if (
      sigBuf.length !== expBuf.length ||
      !crypto.timingSafeEqual(sigBuf, expBuf)
    ) {
      return null;
    }
    const decoded = JSON.parse(
      Buffer.from(payload, 'base64url').toString('utf-8')
    ) as { userId?: string; redirectUri?: string; ts?: number };
    if (!decoded.userId || !decoded.redirectUri || !decoded.ts) return null;
    // Expira em 15 minutos
    if (Date.now() - decoded.ts > 15 * 60 * 1000) return null;
    return { userId: decoded.userId, redirectUri: decoded.redirectUri };
  } catch {
    return null;
  }
}

export async function buildGoogleCalendarAuthUrl(
  userId: string,
  redirectUri: string,
  loginHint?: string
): Promise<string> {
  const cfg = await getOrCreateCalendarConfig(userId);
  const creds = resolveOAuthCredentials(cfg);
  if (!creds.clientId || !creds.clientSecret) {
    throw new Error(
      'Credenciais OAuth do Google incompletas. Configure GOOGLE_CLIENT_ID e GOOGLE_CLIENT_SECRET no servidor (Railway) para liberar conexão em 1 clique para todas as contas.'
    );
  }

  const state = createOAuthState(userId, redirectUri);
  const params = new URLSearchParams({
    client_id: creds.clientId,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: CALENDAR_SCOPES,
    access_type: 'offline',
    prompt: 'consent',
    include_granted_scopes: 'true',
    state,
    ...(loginHint && loginHint.includes('@') ? { login_hint: loginHint.trim() } : {}),
  });

  return `${GOOGLE_OAUTH_AUTH_URL}?${params.toString()}`;
}

export async function exchangeGoogleCalendarCode(
  userId: string,
  code: string,
  redirectUri: string
): Promise<{ email: string | null }> {
  const cfg = await getOrCreateCalendarConfig(userId);
  const creds = resolveOAuthCredentials(cfg);
  if (!creds.clientId || !creds.clientSecret) {
    throw new Error('Credenciais OAuth do Google não configuradas.');
  }

  const body = new URLSearchParams({
    code,
    client_id: creds.clientId,
    client_secret: creds.clientSecret,
    redirect_uri: redirectUri,
    grant_type: 'authorization_code',
  });

  const tokenRes = await fetch(GOOGLE_OAUTH_TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
    signal: AbortSignal.timeout(15000),
  });

  if (!tokenRes.ok) {
    const errText = await tokenRes.text();
    throw new Error(
      `Falha ao autenticar no Google (${tokenRes.status}): ${errText.slice(0, 260)}`
    );
  }

  const tokenData = (await tokenRes.json()) as {
    access_token?: string;
    refresh_token?: string;
    expires_in?: number;
  };

  if (!tokenData.access_token) {
    throw new Error('Google OAuth não retornou access_token.');
  }

  const expiresAt = new Date(
    Date.now() + Math.max(60, (tokenData.expires_in || 3600) - 120) * 1000
  );

  // Busca o e-mail conectado para exibir na interface
  let googleEmail = cfg.googleEmail || null;
  try {
    const infoRes = await fetch(GOOGLE_USERINFO_URL, {
      headers: { Authorization: `Bearer ${tokenData.access_token}` },
      signal: AbortSignal.timeout(8000),
    });
    if (infoRes.ok) {
      const info = (await infoRes.json()) as { email?: string };
      if (info.email) googleEmail = info.email;
    }
  } catch {
    // ignora erro secundário ao ler e-mail
  }

  await prisma.googleCalendarConfig.update({
    where: { userId },
    data: {
      enabled: true,
      googleEmail,
      accessToken: tokenData.access_token,
      ...(tokenData.refresh_token
        ? { refreshToken: tokenData.refresh_token }
        : {}),
      tokenExpiresAt: expiresAt,
    },
  });

  invalidateCalendarAvailabilityCache(userId);
  emitUserEvent(userId, 'calendar:updated', {});
  await logActivity(
    userId,
    'SYSTEM',
    `Google Agenda conectado com sucesso${googleEmail ? ` (${googleEmail})` : ''}.`,
    'SUCCESS'
  );

  return { email: googleEmail };
}

export async function disconnectGoogleCalendar(userId: string): Promise<void> {
  await getOrCreateCalendarConfig(userId);
  await prisma.googleCalendarConfig.update({
    where: { userId },
    data: {
      enabled: false,
      googleEmail: null,
      accessToken: null,
      refreshToken: null,
      tokenExpiresAt: null,
    },
  });
  invalidateCalendarAvailabilityCache(userId);
  emitUserEvent(userId, 'calendar:updated', {});
  await logActivity(userId, 'SYSTEM', 'Google Agenda desconectado.', 'WARN');
}

async function getValidAccessToken(userId: string): Promise<{
  accessToken: string;
  cfg: GoogleCalendarConfig;
}> {
  const cfg = await getOrCreateCalendarConfig(userId);
  if (!cfg.accessToken && !cfg.refreshToken) {
    throw new Error(
      'Google Agenda não está conectado. Conecte sua conta Google na aba Agenda Google.'
    );
  }

  const now = Date.now();
  if (
    cfg.accessToken &&
    cfg.tokenExpiresAt &&
    cfg.tokenExpiresAt.getTime() > now + 60_000
  ) {
    return { accessToken: cfg.accessToken, cfg };
  }

  if (!cfg.refreshToken) {
    throw new Error(
      'Sessão do Google Agenda expirou. Clique em "Conectar Google Agenda" novamente.'
    );
  }

  const creds = resolveOAuthCredentials(cfg);
  if (!creds.clientId || !creds.clientSecret) {
    throw new Error(
      'Credenciais OAuth ausentes para renovar token do Google Agenda.'
    );
  }

  const body = new URLSearchParams({
    client_id: creds.clientId,
    client_secret: creds.clientSecret,
    refresh_token: cfg.refreshToken,
    grant_type: 'refresh_token',
  });

  const res = await fetch(GOOGLE_OAUTH_TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
    signal: AbortSignal.timeout(15000),
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(
      `Falha ao renovar acesso ao Google Agenda (${res.status}): ${errText.slice(0, 220)}`
    );
  }

  const data = (await res.json()) as {
    access_token?: string;
    expires_in?: number;
  };
  if (!data.access_token) {
    throw new Error('Google não retornou novo access_token ao renovar.');
  }

  const expiresAt = new Date(
    Date.now() + Math.max(60, (data.expires_in || 3600) - 120) * 1000
  );

  const updated = await prisma.googleCalendarConfig.update({
    where: { userId },
    data: {
      accessToken: data.access_token,
      tokenExpiresAt: expiresAt,
    },
  });

  return { accessToken: data.access_token, cfg: updated };
}

export async function listUserGoogleCalendars(
  userId: string
): Promise<CalendarListItem[]> {
  const { accessToken } = await getValidAccessToken(userId);
  const res = await fetch(`${GOOGLE_CALENDAR_API}/users/me/calendarList`, {
    headers: { Authorization: `Bearer ${accessToken}` },
    signal: AbortSignal.timeout(12000),
  });
  if (!res.ok) {
    const errText = await res.text();
    throw new Error(
      `Erro ao listar agendas do Google (${res.status}): ${errText.slice(0, 220)}`
    );
  }
  const data = (await res.json()) as {
    items?: Array<{
      id?: string;
      summary?: string;
      primary?: boolean;
      accessRole?: string;
      timeZone?: string;
      backgroundColor?: string;
    }>;
  };
  return (data.items || [])
    .filter(
      (c) =>
        Boolean(c.id) &&
        (c.accessRole === 'owner' || c.accessRole === 'writer')
    )
    .map((c) => ({
      id: c.id as string,
      summary: c.summary || (c.primary ? 'Agenda Principal' : (c.id as string)),
      primary: Boolean(c.primary),
      timeZone: c.timeZone,
      backgroundColor: c.backgroundColor,
    }));
}

export async function listUpcomingGoogleEvents(
  userId: string,
  timeMin: Date,
  timeMax: Date,
  maxResults = 100
): Promise<GoogleCalendarEventItem[]> {
  const { accessToken, cfg } = await getValidAccessToken(userId);
  const calId = encodeURIComponent(cfg.calendarId || 'primary');
  const params = new URLSearchParams({
    singleEvents: 'true',
    orderBy: 'startTime',
    timeMin: timeMin.toISOString(),
    timeMax: timeMax.toISOString(),
    maxResults: String(maxResults),
  });

  const res = await fetch(
    `${GOOGLE_CALENDAR_API}/calendars/${calId}/events?${params.toString()}`,
    {
      headers: { Authorization: `Bearer ${accessToken}` },
      signal: AbortSignal.timeout(12000),
    }
  );

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(
      `Erro ao consultar eventos do Google Agenda (${res.status}): ${errText.slice(0, 220)}`
    );
  }

  const data = (await res.json()) as {
    items?: Array<{
      id?: string;
      summary?: string;
      description?: string;
      location?: string;
      status?: string;
      transparency?: string;
      htmlLink?: string;
      start?: { dateTime?: string; date?: string };
      end?: { dateTime?: string; date?: string };
    }>;
  };

  return (data.items || [])
    .filter((ev) => ev.status !== 'cancelled' && (ev.start?.dateTime || ev.start?.date))
    .map((ev) => {
      const allDay = Boolean(!ev.start?.dateTime && ev.start?.date);
      return {
        id: ev.id || '',
        title: ev.summary || '(Sem título)',
        description: ev.description || '',
        location: ev.location || '',
        start: ev.start?.dateTime || ev.start?.date || '',
        end: ev.end?.dateTime || ev.end?.date || '',
        allDay,
        htmlLink: ev.htmlLink || '',
        status: ev.status || 'confirmed',
        transparency: ev.transparency || 'opaque',
      };
    });
}

export async function checkGoogleCalendarConflicts(
  userId: string,
  startAt: Date,
  endAt: Date
): Promise<CalendarConflictResult> {
  const cfg = await getOrCreateCalendarConfig(userId);
  if (!cfg.refreshToken && !cfg.accessToken) {
    return { checked: false, hasConflict: false, conflicts: [] };
  }

  try {
    // Janela levemente ampliada para capturar eventos que começam antes e invadem o intervalo
    const searchMin = new Date(startAt.getTime() - 12 * 60 * 60 * 1000);
    const searchMax = new Date(endAt.getTime() + 60 * 60 * 1000);
    const events = await listUpcomingGoogleEvents(
      userId,
      searchMin,
      searchMax,
      50
    );

    const reqStartMs = startAt.getTime();
    const reqEndMs = endAt.getTime();

    const conflicts = events
      .filter((ev) => {
        // Eventos marcados como "Livre" (transparent) ou dia inteiro não bloqueiam horário por padrão
        if (ev.transparency === 'transparent' || ev.allDay) return false;
        const evStartMs = new Date(ev.start).getTime();
        const evEndMs = new Date(ev.end).getTime();
        if (Number.isNaN(evStartMs) || Number.isNaN(evEndMs)) return false;
        return evStartMs < reqEndMs && evEndMs > reqStartMs;
      })
      .map((ev) => ({
        id: ev.id,
        title: ev.title,
        start: ev.start,
        end: ev.end,
        htmlLink: ev.htmlLink,
      }));

    return {
      checked: true,
      hasConflict: conflicts.length > 0,
      conflicts,
    };
  } catch (err) {
    return {
      checked: false,
      hasConflict: false,
      conflicts: [],
      error: err instanceof Error ? err.message : 'Erro ao verificar conflitos.',
    };
  }
}

export async function createGoogleCalendarEvent(
  userId: string,
  input: {
    title: string;
    description?: string;
    location?: string;
    startAt: Date;
    endAt: Date;
    timezone?: string;
    reminderMinutes?: number[];
    emailReminderMinutes?: number;
  }
): Promise<{ googleEventId: string; googleEventLink: string }> {
  const { accessToken, cfg } = await getValidAccessToken(userId);
  const calId = encodeURIComponent(cfg.calendarId || 'primary');
  const tz = input.timezone || cfg.timezone || 'America/Sao_Paulo';

  const popupReminders = (
    input.reminderMinutes ?? parseReminderMinutes(cfg.reminderMinutesJson)
  )
    .filter((m) => Number.isFinite(m) && m >= 0)
    .map((minutes) => ({ method: 'popup' as const, minutes }));

  const emailMin =
    input.emailReminderMinutes !== undefined
      ? input.emailReminderMinutes
      : cfg.emailReminderMinutes || 0;

  const overrides: Array<{ method: 'popup' | 'email'; minutes: number }> = [
    ...popupReminders,
    ...(emailMin > 0 ? [{ method: 'email' as const, minutes: emailMin }] : []),
  ].slice(0, 5);

  const payload = {
    summary: input.title.trim(),
    description: (input.description || '').trim(),
    ...(input.location?.trim() ? { location: input.location.trim() } : {}),
    start: {
      dateTime: input.startAt.toISOString(),
      timeZone: tz,
    },
    end: {
      dateTime: input.endAt.toISOString(),
      timeZone: tz,
    },
    reminders:
      overrides.length > 0
        ? { useDefault: false, overrides }
        : { useDefault: true },
  };

  const res = await fetch(`${GOOGLE_CALENDAR_API}/calendars/${calId}/events`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(15000),
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(
      `Erro ao criar evento no Google Agenda (${res.status}): ${errText.slice(0, 260)}`
    );
  }

  const created = (await res.json()) as { id?: string; htmlLink?: string };
  invalidateCalendarAvailabilityCache(userId);

  return {
    googleEventId: created.id || '',
    googleEventLink: created.htmlLink || '',
  };
}

export async function deleteGoogleCalendarEvent(
  userId: string,
  eventId: string
): Promise<void> {
  const { accessToken, cfg } = await getValidAccessToken(userId);
  const calId = encodeURIComponent(cfg.calendarId || 'primary');
  const res = await fetch(
    `${GOOGLE_CALENDAR_API}/calendars/${calId}/events/${encodeURIComponent(eventId)}`,
    {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${accessToken}` },
      signal: AbortSignal.timeout(12000),
    }
  );
  if (!res.ok && res.status !== 404 && res.status !== 410) {
    const errText = await res.text();
    throw new Error(
      `Erro ao remover evento no Google Agenda (${res.status}): ${errText.slice(0, 220)}`
    );
  }
  invalidateCalendarAvailabilityCache(userId);
}

/**
 * Monta um bloco compacto com a data/hora atual e os horários OCUPADOS dos próximos 7 dias
 * na Agenda do Google para a IA consultar ao negociar reuniões com clientes (sem expor títulos privados).
 */
export async function getCalendarAvailabilityPromptBlock(
  userId: string
): Promise<string | null> {
  const cached = availabilityCache.get(userId);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.block;
  }

  try {
    const cfg = await prisma.googleCalendarConfig.findUnique({
      where: { userId },
    });
    if (
      !cfg ||
      !cfg.enabled ||
      !cfg.injectAvailabilityToAi ||
      (!cfg.refreshToken && !cfg.accessToken)
    ) {
      availabilityCache.set(userId, {
        expiresAt: Date.now() + 30_000,
        block: null,
      });
      return null;
    }

    const tz = cfg.timezone || 'America/Sao_Paulo';
    const now = new Date();
    const weekAhead = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);
    const events = await listUpcomingGoogleEvents(userId, now, weekAhead, 80);

    const busyEvents = events.filter(
      (ev) => !ev.allDay && ev.transparency !== 'transparent'
    );

    const dateFmt = new Intl.DateTimeFormat('pt-BR', {
      timeZone: tz,
      weekday: 'short',
      day: '2-digit',
      month: '2-digit',
    });
    const timeFmt = new Intl.DateTimeFormat('pt-BR', {
      timeZone: tz,
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    });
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

    const byDay = new Map<string, string[]>();
    for (const ev of busyEvents) {
      const s = new Date(ev.start);
      const e = new Date(ev.end);
      if (Number.isNaN(s.getTime()) || Number.isNaN(e.getTime())) continue;
      const dayKey = dateFmt.format(s);
      const slot = `${timeFmt.format(s)}–${timeFmt.format(e)}`;
      const list = byDay.get(dayKey) || [];
      list.push(slot);
      byDay.set(dayKey, list);
    }

    const busyLines =
      byDay.size > 0
        ? Array.from(byDay.entries()).map(
            ([day, slots]) => `  * ${day}: OCUPADO em ${slots.join(', ')}`
          )
        : ['  * Nenhum compromisso ocupado nos próximos 7 dias (agenda livre).'];

    const block = [
      '### AGENDA GOOGLE — CONSULTA DE DISPONIBILIDADE (ASSISTENTE)',
      `- Data/hora atual de referência: ${fullNowFmt.format(now)} (${tz}).`,
      `- Duração padrão de agendamentos: ${cfg.defaultDurationMin || 60} minutos.`,
      '- Horários JÁ OCUPADOS nos próximos 7 dias (NUNCA marque ou ofereça horários que sobreponham estes blocos):',
      ...busyLines,
      '- REGRAS DE AGENDAMENTO:',
      '  1) Se o cliente quiser marcar reunião, atendimento, demonstração ou compromisso, consulte os horários ocupados acima e ofereça somente horários livres.',
      '  2) Nunca revele nomes/detalhes de compromissos de outros clientes; diga apenas que aquele horário já está ocupado.',
      '  3) Confirme com clareza o dia, horário exato e o assunto combinado, e informe que o agendamento foi pré-registrado para confirmação final na agenda.',
    ].join('\n');

    availabilityCache.set(userId, {
      expiresAt: Date.now() + 60_000,
      block,
    });
    return block;
  } catch {
    availabilityCache.set(userId, {
      expiresAt: Date.now() + 30_000,
      block: null,
    });
    return null;
  }
}
