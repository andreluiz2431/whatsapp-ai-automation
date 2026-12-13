import { Request, Response, Router } from 'express';
import { config } from '../config';
import { prisma } from '../db';
import { emitUserEvent, logActivity } from '../services/activityLog';
import { detectCalendarSuggestionFromConversation } from '../services/aiService';
import {
  buildGoogleCalendarAuthUrl,
  checkGoogleCalendarConflicts,
  createGoogleCalendarEvent,
  deleteGoogleCalendarEvent,
  disconnectGoogleCalendar,
  exchangeGoogleCalendarCode,
  getOrCreateCalendarConfig,
  GoogleCalendarEventItem,
  invalidateCalendarAvailabilityCache,
  listUpcomingGoogleEvents,
  listUserGoogleCalendars,
  parseReminderMinutes,
  resolveOAuthCredentials,
  verifyOAuthState,
} from '../services/googleCalendarService';

export const calendarRouter = Router();

function buildCalendarRedirectUri(req: Request): string {
  if (process.env.RAILWAY_PUBLIC_DOMAIN) {
    return `https://${process.env.RAILWAY_PUBLIC_DOMAIN}/api/calendar/oauth/callback`;
  }
  const forwardedProto = String(req.headers['x-forwarded-proto'] || '')
    .split(',')[0]
    .trim();
  const proto = forwardedProto || req.protocol || 'http';
  const host = req.get('host') || `localhost:${config.port}`;
  return `${proto}://${host}/api/calendar/oauth/callback`;
}

function getFrontendBaseUrl(req: Request): string {
  if (process.env.RAILWAY_PUBLIC_DOMAIN) {
    return `https://${process.env.RAILWAY_PUBLIC_DOMAIN}`;
  }
  if (config.frontendUrl) {
    return config.frontendUrl.replace(/\/+$/, '');
  }
  const proto =
    String(req.headers['x-forwarded-proto'] || '')
      .split(',')[0]
      .trim() ||
    req.protocol ||
    'http';
  const host = req.get('host') || `localhost:${config.port}`;
  return `${proto}://${host}`;
}

/**
 * Callback público do Google OAuth2 (validado via state HMAC assinado + TTL 15 min).
 * Montado antes do middleware requireAuth para evitar problemas com cookies cross-site.
 */
export async function handleCalendarOAuthCallback(
  req: Request,
  res: Response
): Promise<void> {
  const frontendBase = getFrontendBaseUrl(req);
  const errorParam = String(req.query.error || '').trim();
  if (errorParam) {
    res.redirect(
      `${frontendBase}/?tab=calendar&calendar_error=${encodeURIComponent(
        `Autorização cancelada ou negada pelo Google (${errorParam}).`
      )}`
    );
    return;
  }

  const code = String(req.query.code || '').trim();
  const state = String(req.query.state || '').trim();
  const verified = verifyOAuthState(state);

  if (!code || !verified) {
    res.redirect(
      `${frontendBase}/?tab=calendar&calendar_error=${encodeURIComponent(
        'Sessão de autorização inválida ou expirada. Tente conectar novamente.'
      )}`
    );
    return;
  }

  try {
    await exchangeGoogleCalendarCode(
      verified.userId,
      code,
      verified.redirectUri
    );
    res.redirect(`${frontendBase}/?tab=calendar&calendar_connected=1`);
  } catch (err) {
    const msg =
      err instanceof Error
        ? err.message
        : 'Erro ao finalizar conexão com Google Agenda.';
    res.redirect(
      `${frontendBase}/?tab=calendar&calendar_error=${encodeURIComponent(msg)}`
    );
  }
}

calendarRouter.get('/overview', async (req, res) => {
  try {
    const userId = req.user!.id;
    const cfg = await getOrCreateCalendarConfig(userId);
    const creds = resolveOAuthCredentials(cfg);
    const isConnected = Boolean(cfg.refreshToken || cfg.accessToken);
    const redirectUri = buildCalendarRedirectUri(req);

    const [suggestions, recentConversations] = await Promise.all([
      prisma.calendarEventSuggestion.findMany({
        where: { userId },
        orderBy: [{ status: 'asc' }, { startAt: 'asc' }],
        take: 60,
      }),
      prisma.conversation.findMany({
        where: { userId },
        orderBy: { lastMessageAt: 'desc' },
        take: 30,
        include: {
          contact: { select: { name: true, phone: true } },
        },
      }),
    ]);

    let upcomingEvents: GoogleCalendarEventItem[] = [];
    let calendarSyncError: string | null = null;

    if (isConnected) {
      try {
        const now = new Date();
        const twoWeeksAhead = new Date(
          now.getTime() + 14 * 24 * 60 * 60 * 1000
        );
        upcomingEvents = await listUpcomingGoogleEvents(
          userId,
          now,
          twoWeeksAhead,
          80
        );
      } catch (err) {
        calendarSyncError =
          err instanceof Error
            ? err.message
            : 'Erro ao ler eventos da Agenda Google.';
      }
    }

    // Enriquece sugestões pendentes com verificação de conflito local contra os eventos já carregados (rápido e sem chamadas extras)
    const nonTransparentBusy = upcomingEvents.filter(
      (ev) => !ev.allDay && ev.transparency !== 'transparent'
    );

    const enrichedSuggestions = await Promise.all(
      suggestions.map(async (s) => {
        const reminderMinutes = parseReminderMinutes(s.reminderMinutes);
        if (s.status !== 'PENDING' || !isConnected) {
          return {
            ...s,
            reminderMinutes,
            conflictCheck: {
              checked: false,
              hasConflict: false,
              conflicts: [],
            },
          };
        }

        const sStart = s.startAt.getTime();
        const sEnd = s.endAt.getTime();
        const withinTwoWeeks =
          sStart >= Date.now() - 24 * 60 * 60 * 1000 &&
          sEnd <= Date.now() + 14 * 24 * 60 * 60 * 1000;

        if (withinTwoWeeks && !calendarSyncError) {
          const conflicts = nonTransparentBusy
            .filter((ev) => {
              const evStart = new Date(ev.start).getTime();
              const evEnd = new Date(ev.end).getTime();
              return (
                !Number.isNaN(evStart) &&
                !Number.isNaN(evEnd) &&
                evStart < sEnd &&
                evEnd > sStart
              );
            })
            .map((ev) => ({
              id: ev.id,
              title: ev.title,
              start: ev.start,
              end: ev.end,
              htmlLink: ev.htmlLink,
            }));

          return {
            ...s,
            reminderMinutes,
            conflictCheck: {
              checked: true,
              hasConflict: conflicts.length > 0,
              conflicts,
            },
          };
        }

        const conflictCheck = await checkGoogleCalendarConflicts(
          userId,
          s.startAt,
          s.endAt
        );
        return {
          ...s,
          reminderMinutes,
          conflictCheck,
        };
      })
    );

    // Ordena: PENDING primeiro (por startAt asc), depois APPROVED/REJECTED (por updatedAt desc)
    enrichedSuggestions.sort((a, b) => {
      if (a.status === 'PENDING' && b.status !== 'PENDING') return -1;
      if (a.status !== 'PENDING' && b.status === 'PENDING') return 1;
      if (a.status === 'PENDING') {
        return a.startAt.getTime() - b.startAt.getTime();
      }
      return b.updatedAt.getTime() - a.updatedAt.getTime();
    });

    res.json({
      config: {
        enabled: cfg.enabled,
        autoDetectFromChats: cfg.autoDetectFromChats,
        injectAvailabilityToAi: cfg.injectAvailabilityToAi,
        googleClientId: cfg.googleClientId,
        hasUserClientSecret: Boolean(cfg.googleClientSecret),
        hasServerOAuth: Boolean(
          config.googleClientId && config.googleClientSecret
        ),
        oauthReady: creds.source !== 'missing',
        oauthSource: creds.source,
        isConnected,
        googleEmail: cfg.googleEmail,
        calendarId: cfg.calendarId,
        calendarName: cfg.calendarName,
        timezone: cfg.timezone,
        defaultDurationMin: cfg.defaultDurationMin,
        reminderMinutes: parseReminderMinutes(cfg.reminderMinutesJson),
        emailReminderMinutes: cfg.emailReminderMinutes,
        redirectUri,
      },
      pendingCount: enrichedSuggestions.filter((s) => s.status === 'PENDING')
        .length,
      suggestions: enrichedSuggestions,
      upcomingEvents,
      calendarSyncError,
      recentConversations: recentConversations.map((c) => ({
        id: c.id,
        contactName: c.contact.name || c.contact.phone,
        contactPhone: c.contact.phone,
        lastMessagePreview: c.lastMessagePreview,
        lastMessageAt: c.lastMessageAt,
      })),
    });
  } catch (err) {
    res.status(500).json({
      error:
        err instanceof Error
          ? err.message
          : 'Erro ao carregar visão da Agenda Google.',
    });
  }
});

calendarRouter.get('/pending-count', async (req, res) => {
  try {
    const userId = req.user!.id;
    const pendingCount = await prisma.calendarEventSuggestion.count({
      where: { userId, status: 'PENDING' },
    });
    res.json({ pendingCount });
  } catch {
    res.json({ pendingCount: 0 });
  }
});

calendarRouter.put('/config', async (req, res) => {
  try {
    const userId = req.user!.id;
    await getOrCreateCalendarConfig(userId);
    const {
      enabled,
      autoDetectFromChats,
      injectAvailabilityToAi,
      googleClientId,
      googleClientSecret,
      calendarId,
      calendarName,
      timezone,
      defaultDurationMin,
      reminderMinutes,
      emailReminderMinutes,
    } = req.body as {
      enabled?: boolean;
      autoDetectFromChats?: boolean;
      injectAvailabilityToAi?: boolean;
      googleClientId?: string;
      googleClientSecret?: string;
      calendarId?: string;
      calendarName?: string;
      timezone?: string;
      defaultDurationMin?: number;
      reminderMinutes?: number[];
      emailReminderMinutes?: number;
    };

    const cleanReminders = Array.isArray(reminderMinutes)
      ? JSON.stringify(parseReminderMinutes(JSON.stringify(reminderMinutes)))
      : undefined;

    await prisma.googleCalendarConfig.update({
      where: { userId },
      data: {
        ...(enabled !== undefined ? { enabled: Boolean(enabled) } : {}),
        ...(autoDetectFromChats !== undefined
          ? { autoDetectFromChats: Boolean(autoDetectFromChats) }
          : {}),
        ...(injectAvailabilityToAi !== undefined
          ? { injectAvailabilityToAi: Boolean(injectAvailabilityToAi) }
          : {}),
        ...(googleClientId !== undefined
          ? { googleClientId: String(googleClientId).trim() }
          : {}),
        ...(googleClientSecret !== undefined &&
        String(googleClientSecret).trim() !== ''
          ? { googleClientSecret: String(googleClientSecret).trim() }
          : {}),
        ...(calendarId !== undefined
          ? { calendarId: String(calendarId).trim() || 'primary' }
          : {}),
        ...(calendarName !== undefined
          ? { calendarName: String(calendarName).trim() || 'Agenda Principal' }
          : {}),
        ...(timezone !== undefined
          ? { timezone: String(timezone).trim() || 'America/Sao_Paulo' }
          : {}),
        ...(defaultDurationMin !== undefined
          ? {
              defaultDurationMin: Math.max(
                15,
                Math.min(480, Math.round(Number(defaultDurationMin) || 60))
              ),
            }
          : {}),
        ...(cleanReminders !== undefined
          ? { reminderMinutesJson: cleanReminders }
          : {}),
        ...(emailReminderMinutes !== undefined
          ? {
              emailReminderMinutes: Math.max(
                0,
                Math.min(40320, Math.round(Number(emailReminderMinutes) || 0))
              ),
            }
          : {}),
      },
    });

    invalidateCalendarAvailabilityCache(userId);
    emitUserEvent(userId, 'calendar:updated', {});
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({
      error:
        err instanceof Error
          ? err.message
          : 'Erro ao salvar configurações da Agenda Google.',
    });
  }
});

calendarRouter.get('/oauth/url', async (req, res) => {
  try {
    const userId = req.user!.id;
    const redirectUri = buildCalendarRedirectUri(req);
    const authUrl = await buildGoogleCalendarAuthUrl(
      userId,
      redirectUri,
      req.user!.email
    );
    res.json({ authUrl, redirectUri });
  } catch (err) {
    res.status(400).json({
      error:
        err instanceof Error
          ? err.message
          : 'Erro ao gerar link de autorização do Google.',
    });
  }
});

calendarRouter.post('/disconnect', async (req, res) => {
  try {
    await disconnectGoogleCalendar(req.user!.id);
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({
      error:
        err instanceof Error
          ? err.message
          : 'Erro ao desconectar Google Agenda.',
    });
  }
});

calendarRouter.get('/calendars', async (req, res) => {
  try {
    const calendars = await listUserGoogleCalendars(req.user!.id);
    res.json({ calendars });
  } catch (err) {
    res.status(400).json({
      error:
        err instanceof Error
          ? err.message
          : 'Erro ao listar agendas da sua conta Google.',
    });
  }
});

calendarRouter.post('/check-conflicts', async (req, res) => {
  try {
    const userId = req.user!.id;
    const startAt = new Date(String(req.body?.startAt || ''));
    const endAt = new Date(String(req.body?.endAt || ''));
    if (Number.isNaN(startAt.getTime()) || Number.isNaN(endAt.getTime())) {
      res.status(400).json({ error: 'Informe data/hora de início e término válidos.' });
      return;
    }
    const result = await checkGoogleCalendarConflicts(userId, startAt, endAt);
    res.json(result);
  } catch (err) {
    res.status(500).json({
      error:
        err instanceof Error ? err.message : 'Erro ao verificar conflitos.',
    });
  }
});

calendarRouter.post('/detect/:conversationId', async (req, res) => {
  try {
    const userId = req.user!.id;
    const { conversationId } = req.params;
    const result = await detectCalendarSuggestionFromConversation(
      userId,
      conversationId,
      true
    );
    res.json(result);
  } catch (err) {
    res.status(500).json({
      error:
        err instanceof Error
          ? err.message
          : 'Erro ao analisar conversa para agendamento.',
    });
  }
});

calendarRouter.post('/suggestions', async (req, res) => {
  try {
    const userId = req.user!.id;
    const cfg = await getOrCreateCalendarConfig(userId);
    const {
      title,
      description = '',
      location = '',
      startAt: rawStart,
      endAt: rawEnd,
      reminderMinutes,
      conversationId = null,
      contactName = null,
      contactPhone = null,
      approveImmediately = false,
      forceIgnoreConflict = false,
    } = req.body as {
      title?: string;
      description?: string;
      location?: string;
      startAt?: string;
      endAt?: string;
      reminderMinutes?: number[];
      conversationId?: string | null;
      contactName?: string | null;
      contactPhone?: string | null;
      approveImmediately?: boolean;
      forceIgnoreConflict?: boolean;
    };

    if (!title?.trim()) {
      res.status(400).json({ error: 'Informe o título do evento.' });
      return;
    }

    const startAt = new Date(String(rawStart || ''));
    const endAt = new Date(String(rawEnd || ''));
    if (
      Number.isNaN(startAt.getTime()) ||
      Number.isNaN(endAt.getTime()) ||
      endAt.getTime() <= startAt.getTime()
    ) {
      res
        .status(400)
        .json({ error: 'Informe data/horário de início e término válidos.' });
      return;
    }

    const remList = Array.isArray(reminderMinutes)
      ? parseReminderMinutes(JSON.stringify(reminderMinutes))
      : parseReminderMinutes(cfg.reminderMinutesJson);

    if (approveImmediately) {
      if (!forceIgnoreConflict) {
        const check = await checkGoogleCalendarConflicts(userId, startAt, endAt);
        if (check.hasConflict) {
          res.status(409).json({
            error: `Conflito de horário detectado com "${check.conflicts[0]?.title}".`,
            conflictCheck: check,
          });
          return;
        }
      }

      const createdGoogle = await createGoogleCalendarEvent(userId, {
        title: title.trim(),
        description: String(description || '').trim(),
        location: String(location || '').trim(),
        startAt,
        endAt,
        timezone: cfg.timezone,
        reminderMinutes: remList,
        emailReminderMinutes: cfg.emailReminderMinutes,
      });

      const saved = await prisma.calendarEventSuggestion.create({
        data: {
          userId,
          conversationId: conversationId || null,
          contactName,
          contactPhone,
          title: title.trim(),
          description: String(description || '').trim(),
          location: String(location || '').trim(),
          startAt,
          endAt,
          timezone: cfg.timezone,
          reminderMinutes: JSON.stringify(remList),
          status: 'APPROVED',
          confidenceNote: 'Criado manualmente no painel da Agenda.',
          googleEventId: createdGoogle.googleEventId,
          googleEventLink: createdGoogle.googleEventLink,
        },
      });

      emitUserEvent(userId, 'calendar:updated', { suggestionId: saved.id });
      await logActivity(
        userId,
        'SYSTEM',
        `Evento criado no Google Agenda: "${saved.title}".`,
        'SUCCESS'
      );
      res.status(201).json(saved);
      return;
    }

    const draft = await prisma.calendarEventSuggestion.create({
      data: {
        userId,
        conversationId: conversationId || null,
        contactName,
        contactPhone,
        title: title.trim(),
        description: String(description || '').trim(),
        location: String(location || '').trim(),
        startAt,
        endAt,
        timezone: cfg.timezone,
        reminderMinutes: JSON.stringify(remList),
        status: 'PENDING',
        confidenceNote: 'Rascunho criado manualmente.',
      },
    });
    emitUserEvent(userId, 'calendar:updated', { suggestionId: draft.id });
    res.status(201).json(draft);
  } catch (err) {
    res.status(500).json({
      error:
        err instanceof Error ? err.message : 'Erro ao criar sugestão de evento.',
    });
  }
});

calendarRouter.patch('/suggestions/:id', async (req, res) => {
  try {
    const userId = req.user!.id;
    const { id } = req.params;
    const existing = await prisma.calendarEventSuggestion.findFirst({
      where: { id, userId },
    });
    if (!existing) {
      res.status(404).json({ error: 'Sugestão de evento não encontrada.' });
      return;
    }

    const { title, description, location, startAt, endAt, reminderMinutes } =
      req.body as {
        title?: string;
        description?: string;
        location?: string;
        startAt?: string;
        endAt?: string;
        reminderMinutes?: number[];
      };

    const nextStart = startAt ? new Date(startAt) : existing.startAt;
    const nextEnd = endAt ? new Date(endAt) : existing.endAt;
    if (
      Number.isNaN(nextStart.getTime()) ||
      Number.isNaN(nextEnd.getTime()) ||
      nextEnd.getTime() <= nextStart.getTime()
    ) {
      res
        .status(400)
        .json({ error: 'O horário de término deve ser posterior ao início.' });
      return;
    }

    const updated = await prisma.calendarEventSuggestion.update({
      where: { id },
      data: {
        ...(title !== undefined ? { title: String(title).trim() || existing.title } : {}),
        ...(description !== undefined
          ? { description: String(description).trim() }
          : {}),
        ...(location !== undefined ? { location: String(location).trim() } : {}),
        startAt: nextStart,
        endAt: nextEnd,
        ...(Array.isArray(reminderMinutes)
          ? {
              reminderMinutes: JSON.stringify(
                parseReminderMinutes(JSON.stringify(reminderMinutes))
              ),
            }
          : {}),
      },
    });

    const conflictCheck = await checkGoogleCalendarConflicts(
      userId,
      updated.startAt,
      updated.endAt
    );

    emitUserEvent(userId, 'calendar:updated', { suggestionId: updated.id });
    res.json({
      ...updated,
      reminderMinutes: parseReminderMinutes(updated.reminderMinutes),
      conflictCheck,
    });
  } catch (err) {
    res.status(500).json({
      error:
        err instanceof Error
          ? err.message
          : 'Erro ao atualizar sugestão de evento.',
    });
  }
});

calendarRouter.post('/suggestions/:id/approve', async (req, res) => {
  try {
    const userId = req.user!.id;
    const { id } = req.params;
    const forceIgnoreConflict = Boolean(req.body?.forceIgnoreConflict);

    const suggestion = await prisma.calendarEventSuggestion.findFirst({
      where: { id, userId },
    });
    if (!suggestion) {
      res.status(404).json({ error: 'Sugestão de evento não encontrada.' });
      return;
    }
    if (suggestion.status === 'APPROVED') {
      res.json(suggestion);
      return;
    }

    if (!forceIgnoreConflict) {
      const conflictCheck = await checkGoogleCalendarConflicts(
        userId,
        suggestion.startAt,
        suggestion.endAt
      );
      if (conflictCheck.hasConflict) {
        res.status(409).json({
          error: `Conflito de horário detectado com "${conflictCheck.conflicts[0]?.title}". Ajuste o horário ou confirme mesmo assim.`,
          conflictCheck,
        });
        return;
      }
    }

    const cfg = await getOrCreateCalendarConfig(userId);
    const createdGoogle = await createGoogleCalendarEvent(userId, {
      title: suggestion.title,
      description: suggestion.description,
      location: suggestion.location,
      startAt: suggestion.startAt,
      endAt: suggestion.endAt,
      timezone: suggestion.timezone || cfg.timezone,
      reminderMinutes: parseReminderMinutes(suggestion.reminderMinutes),
      emailReminderMinutes: cfg.emailReminderMinutes,
    });

    const updated = await prisma.calendarEventSuggestion.update({
      where: { id },
      data: {
        status: 'APPROVED',
        googleEventId: createdGoogle.googleEventId,
        googleEventLink: createdGoogle.googleEventLink,
      },
    });

    emitUserEvent(userId, 'calendar:updated', { suggestionId: updated.id });
    emitUserEvent(userId, 'dashboard:refresh', {});
    await logActivity(
      userId,
      'SYSTEM',
      `Evento aprovado e agendado no Google Agenda: "${updated.title}".`,
      'SUCCESS'
    );

    res.json(updated);
  } catch (err) {
    res.status(500).json({
      error:
        err instanceof Error
          ? err.message
          : 'Erro ao aprovar e criar evento no Google Agenda.',
    });
  }
});

calendarRouter.post('/suggestions/:id/reject', async (req, res) => {
  try {
    const userId = req.user!.id;
    const { id } = req.params;
    const existing = await prisma.calendarEventSuggestion.findFirst({
      where: { id, userId },
    });
    if (!existing) {
      res.status(404).json({ error: 'Sugestão não encontrada.' });
      return;
    }
    const updated = await prisma.calendarEventSuggestion.update({
      where: { id },
      data: { status: 'REJECTED' },
    });
    emitUserEvent(userId, 'calendar:updated', { suggestionId: updated.id });
    res.json(updated);
  } catch (err) {
    res.status(500).json({
      error:
        err instanceof Error ? err.message : 'Erro ao rejeitar sugestão.',
    });
  }
});

calendarRouter.delete('/suggestions/:id', async (req, res) => {
  try {
    const userId = req.user!.id;
    await prisma.calendarEventSuggestion.deleteMany({
      where: { id: req.params.id, userId },
    });
    emitUserEvent(userId, 'calendar:updated', {});
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Erro ao remover sugestão.',
    });
  }
});

calendarRouter.delete('/events/:eventId', async (req, res) => {
  try {
    const userId = req.user!.id;
    const { eventId } = req.params;
    await deleteGoogleCalendarEvent(userId, eventId);
    emitUserEvent(userId, 'calendar:updated', {});
    await logActivity(
      userId,
      'SYSTEM',
      `Evento removido do Google Agenda (${eventId}).`,
      'WARN'
    );
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({
      error:
        err instanceof Error
          ? err.message
          : 'Erro ao remover evento do Google Agenda.',
    });
  }
});
