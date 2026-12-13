import { Router } from 'express';
import multer from 'multer';
import { prisma } from '../db';
import { emitUserEvent, logActivity } from '../services/activityLog';
import {
  generateConversationSummary,
  resolveRuleForContact,
} from '../services/aiService';
import {
  canAgentAccessConversation,
  getAllowedConversationIdsForAgent,
  getWorkspaceUserId,
  rejectTeamAgent,
} from '../services/authService';
import { parseWhatsAppExport } from '../services/chatImportParser';
import {
  normalizePhoneAndJid,
  whatsappManager,
} from '../services/whatsappService';

export const conversationsRouter = Router();
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 8 * 1024 * 1024 },
});

conversationsRouter.get('/', async (req, res) => {
  try {
    const userId = getWorkspaceUserId(req);
    const allowedConvIds = await getAllowedConversationIdsForAgent(req.user!);

    const conversations = await prisma.conversation.findMany({
      where:
        allowedConvIds !== null
          ? { userId, id: { in: allowedConvIds } }
          : { userId },
      orderBy: { lastMessageAt: 'desc' },
      include: {
        contact: {
          include: {
            tags: { include: { tag: true } },
          },
        },
        activeRule: true,
        pipelineCards: {
          take: 1,
          orderBy: { updatedAt: 'desc' },
          select: {
            id: true,
            pipelineId: true,
            stageId: true,
            slaDueAt: true,
            stage: { select: { name: true, color: true } },
          },
        },
      },
    });

    const enriched = await Promise.all(
      conversations.map(async (conv) => {
        const resolved = await resolveRuleForContact(
          userId,
          conv.contactId,
          conv.activeRuleId
        );
        const primaryCard = conv.pipelineCards[0] || null;
        return {
          ...conv,
          pipelineCard: primaryCard
            ? {
                id: primaryCard.id,
                pipelineId: primaryCard.pipelineId,
                stageId: primaryCard.stageId,
                stageName: primaryCard.stage.name,
                stageColor: primaryCard.stage.color,
                slaDueAt: primaryCard.slaDueAt
                  ? primaryCard.slaDueAt.toISOString()
                  : null,
              }
            : null,
          resolvedRule: resolved.rule
            ? {
                id: resolved.rule.id,
                name: resolved.rule.name,
                scope: resolved.rule.scope,
                levelLabel: resolved.levelLabel,
              }
            : null,
        };
      })
    );

    res.json(enriched);
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Erro ao listar conversas.',
    });
  }
});

conversationsRouter.post('/start', rejectTeamAgent, async (req, res) => {
  try {
    const userId = getWorkspaceUserId(req);
    const { phone: rawPhone, name, message, mode } = req.body as {
      phone?: string;
      name?: string;
      message?: string;
      mode?: 'AUTO' | 'MANUAL';
    };

    if (!rawPhone || rawPhone.replace(/\D/g, '').length < 8) {
      res.status(400).json({ error: 'Informe um número de telefone válido.' });
      return;
    }

    const initialMode =
      String(mode || '').toUpperCase() === 'AUTO' ? 'AUTO' : 'MANUAL';
    const cleanName = typeof name === 'string' ? name.trim() : '';

    const { phone, jid } = normalizePhoneAndJid(rawPhone);
    const contact = await prisma.contact.upsert({
      where: { userId_jid: { userId, jid } },
      update: cleanName ? { name: cleanName } : {},
      create: { userId, phone, jid, name: cleanName || null },
    });

    const conversation = await prisma.conversation.upsert({
      where: { contactId: contact.id },
      update: mode ? { mode: initialMode } : {},
      create: {
        userId,
        contactId: contact.id,
        mode: initialMode,
        lastMessageAt: new Date(),
      },
      include: {
        contact: { include: { tags: { include: { tag: true } } } },
        activeRule: true,
      },
    });

    if (message && message.trim()) {
      await whatsappManager
        .getSession(userId)
        .sendManualMessage(conversation.id, message.trim(), {
          userId: req.user!.id,
          name: req.user!.name,
        });
    }

    emitUserEvent(userId, 'conversation:updated', conversation);
    res.status(201).json(conversation);
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : String(err);
    const diagnostic = (err as { diagnostic?: Record<string, unknown> })
      ?.diagnostic;
    console.error(
      `[Conversations][POST /start] Erro ao iniciar conversa (${req.user?.id}):`,
      errMsg
    );
    if (req.user) {
      await logActivity(
        getWorkspaceUserId(req),
        'WHATSAPP',
        `Falha ao iniciar conversa/enviar mensagem (${req.body?.phone || 'número não informado'}): ${errMsg}`,
        'ERROR',
        {
          route: 'POST /api/conversations/start',
          actor: req.user.email,
          phone: req.body?.phone || null,
          ...(diagnostic ? { diagnostic } : {}),
        }
      ).catch(() => {});
    }
    res.status(500).json({
      error: errMsg || 'Erro ao iniciar conversa.',
    });
  }
});

interface ParsedNumberEntry {
  phone: string;
  name: string;
}

function parseBulkNumbersText(rawText: string): ParsedNumberEntry[] {
  const lines = String(rawText || '')
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  const results: ParsedNumberEntry[] = [];
  const seen = new Set<string>();

  for (const line of lines) {
    // Divide por ; , tab | ou " - "
    const parts = line
      .split(/[;,\t|]+|\s+-\s+/)
      .map((p) => p.replace(/^["']+|["']+$/g, '').trim())
      .filter(Boolean);

    let phoneCandidate = '';
    let nameCandidate = '';

    for (const part of parts) {
      const digits = part.replace(/\D/g, '');
      if (!phoneCandidate && digits.length >= 8 && digits.length <= 15) {
        phoneCandidate = digits;
      } else if (!nameCandidate && !/^\d+$/.test(part)) {
        nameCandidate = part;
      }
    }

    // Fallback: extrai qualquer bloco numérico com 8-15 dígitos da linha
    if (!phoneCandidate) {
      const match = line.match(/(?:\+?\d[\d\s().-]{7,18}\d)/);
      if (match) {
        const digits = match[0].replace(/\D/g, '');
        if (digits.length >= 8 && digits.length <= 15) {
          phoneCandidate = digits;
          const leftover = line
            .replace(match[0], '')
            .replace(/^[\s,;:|/-]+|[\s,;:|/-]+$/g, '')
            .trim();
          if (leftover && !nameCandidate) {
            nameCandidate = leftover;
          }
        }
      }
    }

    if (!phoneCandidate) continue;

    const { phone } = normalizePhoneAndJid(phoneCandidate);
    if (seen.has(phone)) continue;
    seen.add(phone);

    results.push({
      phone,
      name: nameCandidate.slice(0, 100),
    });
  }

  return results;
}

conversationsRouter.post('/import-numbers', rejectTeamAgent, async (req, res) => {
  try {
    const userId = getWorkspaceUserId(req);
    const {
      rawText,
      contacts: providedContacts,
      mode = 'MANUAL',
      useNumberAsName = false,
      updateExistingMode = true,
    } = req.body as {
      rawText?: string;
      contacts?: Array<{ phone?: string; name?: string }>;
      mode?: 'AUTO' | 'MANUAL';
      useNumberAsName?: boolean;
      updateExistingMode?: boolean;
    };

    const targetMode: 'AUTO' | 'MANUAL' =
      String(mode).toUpperCase() === 'AUTO' ? 'AUTO' : 'MANUAL';

    let entries: ParsedNumberEntry[] = [];
    if (Array.isArray(providedContacts) && providedContacts.length > 0) {
      const seen = new Set<string>();
      for (const item of providedContacts) {
        const digits = String(item?.phone || '').replace(/\D/g, '');
        if (digits.length < 8 || digits.length > 15) continue;
        const { phone } = normalizePhoneAndJid(digits);
        if (seen.has(phone)) continue;
        seen.add(phone);
        entries.push({
          phone,
          name: String(item?.name || '').trim().slice(0, 100),
        });
      }
    } else if (rawText?.trim()) {
      entries = parseBulkNumbersText(rawText);
    }

    if (entries.length === 0) {
      res.status(400).json({
        error:
          'Nenhum número válido encontrado. Cole um número por linha (com DDD) ou envie um arquivo .csv/.txt.',
      });
      return;
    }

    const limited = entries.slice(0, 1000);
    let createdCount = 0;
    let updatedCount = 0;
    let firstConversationId: string | null = null;

    for (const entry of limited) {
      const { phone, jid } = normalizePhoneAndJid(entry.phone);
      const finalName = useNumberAsName ? null : entry.name.trim() || null;

      const existingContact = await prisma.contact.findUnique({
        where: { userId_jid: { userId, jid } },
      });

      const contact = existingContact
        ? await prisma.contact.update({
            where: { id: existingContact.id },
            data: finalName ? { name: finalName } : {},
          })
        : await prisma.contact.create({
            data: { userId, phone, jid, name: finalName },
          });

      const existingConv = await prisma.conversation.findUnique({
        where: { contactId: contact.id },
      });

      if (existingConv) {
        if (updateExistingMode && existingConv.mode !== targetMode) {
          await prisma.conversation.update({
            where: { id: existingConv.id },
            data: { mode: targetMode },
          });
        }
        updatedCount += 1;
        if (!firstConversationId) firstConversationId = existingConv.id;
      } else {
        const createdConv = await prisma.conversation.create({
          data: {
            userId,
            contactId: contact.id,
            mode: targetMode,
            lastMessageAt: new Date(),
            unreadCount: 0,
          },
        });
        createdCount += 1;
        if (!firstConversationId) firstConversationId = createdConv.id;
      }
    }

    emitUserEvent(userId, 'conversation:updated', { bulkImported: true });
    emitUserEvent(userId, 'dashboard:refresh', {});
    await logActivity(
      userId,
      'WHATSAPP',
      `Importação de números concluída: ${createdCount} novo(s), ${updatedCount} já existente(s) (modo ${targetMode === 'AUTO' ? 'IA Automática' : 'Manual'}).`,
      'SUCCESS'
    );

    res.status(201).json({
      importedCount: createdCount + updatedCount,
      createdCount,
      updatedCount,
      firstConversationId,
      mode: targetMode,
    });
  } catch (err) {
    res.status(500).json({
      error:
        err instanceof Error ? err.message : 'Erro ao importar números.',
    });
  }
});

conversationsRouter.post(
  '/import-preview',
  rejectTeamAgent,
  upload.single('file'),
  (req, res) => {
    try {
      let rawText = String(req.body?.text || '');
      if (req.file) {
        rawText = req.file.buffer.toString('utf-8');
      }
      if (!rawText.trim()) {
        res.status(400).json({
          error: 'Envie um arquivo .txt exportado do WhatsApp ou cole o texto da conversa.',
        });
        return;
      }

      const parsed = parseWhatsAppExport(rawText);
      res.json({
        totalMessages: parsed.messages.length,
        speakers: parsed.speakers,
        sample: parsed.messages.slice(0, 6),
        messages: parsed.messages,
      });
    } catch (err) {
      res.status(500).json({
        error:
          err instanceof Error
            ? err.message
            : 'Erro ao interpretar arquivo de conversa.',
      });
    }
  }
);

conversationsRouter.post('/import', rejectTeamAgent, async (req, res) => {
  try {
    const userId = getWorkspaceUserId(req);
    const {
      phone: rawPhone,
      contactName,
      mySenderName,
      mode = 'MANUAL',
      autoSummarize = false,
      useNumberAsName = false,
      rawText,
      messages: providedMessages,
    } = req.body as {
      phone?: string;
      contactName?: string;
      mySenderName?: string;
      mode?: 'AUTO' | 'MANUAL';
      autoSummarize?: boolean;
      useNumberAsName?: boolean;
      rawText?: string;
      messages?: Array<{ sender: string; body: string; timestamp?: string | null }>;
    };

    if (!rawPhone || rawPhone.replace(/\D/g, '').length < 8) {
      res.status(400).json({
        error: 'Informe o número de WhatsApp válido do contato (com DDD).',
      });
      return;
    }

    let parsedMessages = Array.isArray(providedMessages)
      ? providedMessages
      : [];

    if (parsedMessages.length === 0 && rawText?.trim()) {
      parsedMessages = parseWhatsAppExport(rawText).messages;
    }

    if (parsedMessages.length === 0) {
      res.status(400).json({
        error:
          'Nenhuma mensagem reconhecida no texto/arquivo. Use a exportação .txt do WhatsApp ou o formato "Nome: mensagem".',
      });
      return;
    }

    // Limita a 1000 mensagens mais recentes por importação para manter o banco leve
    const trimmed = parsedMessages.slice(-1000);
    const normalizedMe = (mySenderName || '').trim().toLowerCase();

    // Tenta inferir nome do contato a partir do outro participante se não informado (exceto quando o usuário escolheu manter o número como nome)
    const inferredContactName = useNumberAsName
      ? null
      : contactName?.trim() ||
        trimmed.find((m) => m.sender.trim().toLowerCase() !== normalizedMe)
          ?.sender ||
        null;

    const { phone, jid } = normalizePhoneAndJid(rawPhone);
    const contact = await prisma.contact.upsert({
      where: { userId_jid: { userId, jid } },
      update: inferredContactName ? { name: inferredContactName } : {},
      create: { userId, phone, jid, name: inferredContactName },
    });

    const baseNow = Date.now();
    const messageRecords = trimmed.map((m, idx) => {
      const isMe =
        normalizedMe.length > 0 &&
        m.sender.trim().toLowerCase() === normalizedMe;
      const createdAt = m.timestamp
        ? new Date(m.timestamp)
        : new Date(baseNow - (trimmed.length - idx) * 60 * 1000);

      return {
        direction: isMe ? 'OUTBOUND' : 'INBOUND',
        senderType: isMe ? 'HUMAN' : 'CONTACT',
        body: m.body.trim(),
        status: isMe ? 'SENT' : 'DELIVERED',
        createdAt: Number.isNaN(createdAt.getTime()) ? new Date() : createdAt,
      };
    });

    const lastMsg = messageRecords[messageRecords.length - 1];

    const conversation = await prisma.conversation.upsert({
      where: { contactId: contact.id },
      update: {
        mode: mode === 'AUTO' ? 'AUTO' : 'MANUAL',
        lastMessageAt: lastMsg.createdAt,
        lastMessagePreview: lastMsg.body.slice(0, 120),
      },
      create: {
        userId,
        contactId: contact.id,
        mode: mode === 'AUTO' ? 'AUTO' : 'MANUAL',
        lastMessageAt: lastMsg.createdAt,
        lastMessagePreview: lastMsg.body.slice(0, 120),
        unreadCount: 0,
      },
    });

    await prisma.message.createMany({
      data: messageRecords.map((rec) => ({
        conversationId: conversation.id,
        ...rec,
      })),
    });

    if (autoSummarize) {
      void generateConversationSummary(userId, conversation.id).catch(() => {});
    }

    const fullConv = await prisma.conversation.findUnique({
      where: { id: conversation.id },
      include: {
        contact: { include: { tags: { include: { tag: true } } } },
        activeRule: true,
      },
    });

    emitUserEvent(userId, 'conversation:updated', fullConv);
    emitUserEvent(userId, 'dashboard:refresh', {});
    await logActivity(
      userId,
      'WHATSAPP',
      `Conversa com ${contact.name || contact.phone} importada (${messageRecords.length} mensagem(ns)).`,
      'SUCCESS'
    );

    res.status(201).json({
      conversation: fullConv,
      importedCount: messageRecords.length,
    });
  } catch (err) {
    res.status(500).json({
      error:
        err instanceof Error ? err.message : 'Erro ao importar conversa.',
    });
  }
});

conversationsRouter.get('/reply-queue', async (req, res) => {
  const userId = getWorkspaceUserId(req);
  const allItems = whatsappManager.getSession(userId).getReplyQueue();
  const allowedConvIds = await getAllowedConversationIdsForAgent(req.user!);
  const items =
    allowedConvIds !== null
      ? allItems.filter((item) => allowedConvIds.includes(item.conversationId))
      : allItems;
  res.json({ items });
});

conversationsRouter.post('/reply-queue/clear', rejectTeamAgent, (req, res) => {
  const userId = getWorkspaceUserId(req);
  const items = whatsappManager.getSession(userId).clearCompletedReplyQueue();
  res.json({ items });
});

conversationsRouter.post('/reply-queue/retry-failed', rejectTeamAgent, async (req, res) => {
  try {
    const userId = getWorkspaceUserId(req);
    const items = await whatsappManager
      .getSession(userId)
      .retryAllFailedReplyQueue();
    res.json({ items });
  } catch (err) {
    res.status(500).json({
      error:
        err instanceof Error
          ? err.message
          : 'Erro ao reprocessar falhas da fila.',
    });
  }
});

conversationsRouter.post(
  '/reply-queue/:conversationId/retry',
  rejectTeamAgent,
  async (req, res) => {
    try {
      const userId = getWorkspaceUserId(req);
      const items = await whatsappManager
        .getSession(userId)
        .retryReplyQueueItem(String(req.params.conversationId));
      res.json({ items });
    } catch (err) {
      res.status(400).json({
        error:
          err instanceof Error
            ? err.message
            : 'Erro ao reprocessar item da fila.',
      });
    }
  }
);

conversationsRouter.post(
  '/reply-queue/:conversationId/cancel',
  rejectTeamAgent,
  async (req, res) => {
    try {
      const userId = getWorkspaceUserId(req);
      const items = await whatsappManager
        .getSession(userId)
        .cancelReplyQueueItem(String(req.params.conversationId));
      res.json({ items });
    } catch (err) {
      res.status(400).json({
        error:
          err instanceof Error ? err.message : 'Erro ao cancelar item da fila.',
      });
    }
  }
);

conversationsRouter.post('/:id/resolve-attention', async (req, res) => {
  try {
    const userId = getWorkspaceUserId(req);
    const { id } = req.params;
    if (!(await canAgentAccessConversation(req.user!, id))) {
      res.status(403).json({ error: 'Sem permissão para esta conversa.' });
      return;
    }
    const existing = await prisma.conversation.findFirst({
      where: { id, userId },
      include: { contact: true },
    });
    if (!existing) {
      res.status(404).json({ error: 'Conversa não encontrada.' });
      return;
    }

    const updated = await prisma.conversation.update({
      where: { id },
      data: {
        needsHumanAttention: false,
        humanAttentionReason: null,
        humanAttentionAt: null,
        attentionResolvedAt: new Date(),
      },
      include: {
        contact: { include: { tags: { include: { tag: true } } } },
        activeRule: true,
      },
    });

    emitUserEvent(userId, 'conversation:updated', updated);
    emitUserEvent(userId, 'dashboard:refresh', {});
    await logActivity(
      userId,
      'SYSTEM',
      `Alerta de atenção humana marcado como resolvido para ${existing.contact.name || existing.contact.phone}.`,
      'SUCCESS'
    );
    res.json(updated);
  } catch (err) {
    res.status(500).json({
      error:
        err instanceof Error
          ? err.message
          : 'Erro ao resolver alerta de atenção humana.',
    });
  }
});

conversationsRouter.get('/:id/messages', async (req, res) => {
  try {
    const userId = getWorkspaceUserId(req);
    const { id } = req.params;
    if (!(await canAgentAccessConversation(req.user!, id))) {
      res.status(403).json({ error: 'Sem permissão para esta conversa.' });
      return;
    }
    const conv = await prisma.conversation.findFirst({
      where: { id, userId },
    });
    if (!conv) {
      res.status(404).json({ error: 'Conversa não encontrada.' });
      return;
    }

    const messages = await prisma.message.findMany({
      where: { conversationId: id },
      orderBy: { createdAt: 'asc' },
      take: 200,
    });

    await prisma.conversation.update({
      where: { id },
      data: { unreadCount: 0 },
    });

    res.json(messages);
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Erro ao carregar mensagens.',
    });
  }
});

conversationsRouter.post('/:id/ai-reply', rejectTeamAgent, async (req, res) => {
  try {
    const userId = getWorkspaceUserId(req);
    const result = await whatsappManager
      .getSession(userId)
      .triggerAiReplyNow(String(req.params.id));
    res.json(result);
  } catch (err) {
    res.status(500).json({
      error:
        err instanceof Error
          ? err.message
          : 'Erro ao gerar e enviar resposta da IA.',
    });
  }
});

conversationsRouter.post('/:id/send', async (req, res) => {
  try {
    const userId = getWorkspaceUserId(req);
    const { id } = req.params;
    if (!(await canAgentAccessConversation(req.user!, id))) {
      res.status(403).json({ error: 'Sem permissão para enviar mensagem nesta conversa.' });
      return;
    }
    const body = String(req.body?.body || '').trim();
    if (!body) {
      res.status(400).json({ error: 'A mensagem não pode estar vazia.' });
      return;
    }

    const result = await whatsappManager
      .getSession(userId)
      .sendManualMessage(id, body, {
        userId: req.user!.id,
        name: req.user!.name,
      });
    res.json(result);
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : String(err);
    const diagnostic = (err as { diagnostic?: Record<string, unknown> })
      ?.diagnostic;
    console.error(
      `[Conversations][POST /:id/send] Erro ao enviar mensagem (${req.params.id}):`,
      errMsg
    );
    if (req.user) {
      await logActivity(
        getWorkspaceUserId(req),
        'WHATSAPP',
        `Falha ao enviar mensagem manual na conversa ${req.params.id}: ${errMsg}`,
        'ERROR',
        {
          route: 'POST /api/conversations/:id/send',
          conversationId: req.params.id,
          actor: req.user.email,
          ...(diagnostic ? { diagnostic } : {}),
        }
      ).catch(() => {});
    }
    res.status(500).json({
      error: errMsg || 'Erro ao enviar mensagem.',
    });
  }
});

conversationsRouter.patch('/:id/assign', async (req, res) => {
  try {
    const userId = getWorkspaceUserId(req);
    const { id } = req.params;
    if (!(await canAgentAccessConversation(req.user!, id))) {
      res.status(403).json({ error: 'Sem permissão para atribuir esta conversa.' });
      return;
    }
    const existing = await prisma.conversation.findFirst({
      where: { id, userId },
      include: { contact: true },
    });
    if (!existing) {
      res.status(404).json({ error: 'Conversa não encontrada.' });
      return;
    }

    const rawAssignedId = req.body?.assignedToUserId
      ? String(req.body.assignedToUserId).trim()
      : null;
    const rawTeamMemberId = req.body?.teamMemberId
      ? String(req.body.teamMemberId).trim()
      : null;

    let finalUserId: string | null = null;
    let finalName: string | null = null;

    if (rawAssignedId || rawTeamMemberId) {
      if (rawAssignedId === userId) {
        const owner = await prisma.user.findUnique({
          where: { id: userId },
          select: { id: true, name: true },
        });
        if (owner) {
          finalUserId = owner.id;
          finalName = owner.name;
        }
      } else {
        const member = await prisma.teamMember.findFirst({
          where: {
            ownerUserId: userId,
            isActive: true,
            ...(rawTeamMemberId
              ? { id: rawTeamMemberId }
              : { memberUserId: rawAssignedId }),
          },
          include: { memberUser: { select: { id: true, name: true } } },
        });
        if (!member) {
          res.status(404).json({ error: 'Atendente não encontrado na equipe.' });
          return;
        }
        finalUserId = member.memberUserId || null;
        finalName = member.memberUser?.name || member.name;

        // Se o atendente tiver escopo SELECTED, garante que a conversa também fique visível para ele
        if (member.accessScope === 'SELECTED') {
          await prisma.teamMemberConversation
            .upsert({
              where: {
                teamMemberId_conversationId: {
                  teamMemberId: member.id,
                  conversationId: id,
                },
              },
              update: {},
              create: {
                teamMemberId: member.id,
                conversationId: id,
              },
            })
            .catch(() => {});
        }
      }
    }

    const updated = await prisma.conversation.update({
      where: { id },
      data: {
        assignedToUserId: finalUserId,
        assignedToName: finalName,
      },
      include: {
        contact: { include: { tags: { include: { tag: true } } } },
        activeRule: true,
      },
    });

    emitUserEvent(userId, 'conversation:updated', updated);
    emitUserEvent(userId, 'dashboard:refresh', {});
    await logActivity(
      userId,
      'SYSTEM',
      finalName
        ? `Conversa com ${existing.contact.name || existing.contact.phone} atribuída para ${finalName} (por ${req.user!.name}).`
        : `Conversa com ${existing.contact.name || existing.contact.phone} devolvida para a fila geral (por ${req.user!.name}).`,
      'INFO'
    );

    res.json(updated);
  } catch (err) {
    res.status(500).json({
      error:
        err instanceof Error ? err.message : 'Erro ao atribuir conversa.',
    });
  }
});

conversationsRouter.patch('/bulk-mode', rejectTeamAgent, async (req, res) => {
  try {
    const userId = getWorkspaceUserId(req);
    const rawIds = req.body?.conversationIds;
    const mode = req.body?.mode === 'MANUAL' ? 'MANUAL' : 'AUTO';

    if (!Array.isArray(rawIds) || rawIds.length === 0) {
      res.status(400).json({ error: 'Selecione ao menos uma conversa.' });
      return;
    }

    const conversationIds = rawIds
      .map((v) => String(v || '').trim())
      .filter(Boolean);

    const result = await prisma.conversation.updateMany({
      where: { id: { in: conversationIds }, userId },
      data: {
        mode,
        ...(mode === 'AUTO'
          ? {
              needsHumanAttention: false,
              humanAttentionReason: null,
              humanAttentionAt: null,
            }
          : {}),
      },
    });

    emitUserEvent(userId, 'conversation:updated', { bulk: true });
    emitUserEvent(userId, 'dashboard:refresh', {});
    await logActivity(
      userId,
      'SYSTEM',
      `Modo ${
        mode === 'AUTO' ? 'Automático (IA)' : 'Manual (Humano)'
      } aplicado em massa para ${result.count} conversa(s).`,
      'INFO'
    );

    res.json({ ok: true, updatedCount: result.count, mode });
  } catch (err) {
    res.status(500).json({
      error:
        err instanceof Error
          ? err.message
          : 'Erro ao atualizar modo em massa.',
    });
  }
});

conversationsRouter.patch('/:id/mode', async (req, res) => {
  try {
    const userId = getWorkspaceUserId(req);
    const { id } = req.params;
    if (!(await canAgentAccessConversation(req.user!, id))) {
      res.status(403).json({ error: 'Sem permissão para alterar o modo desta conversa.' });
      return;
    }
    const existing = await prisma.conversation.findFirst({
      where: { id, userId },
    });
    if (!existing) {
      res.status(404).json({ error: 'Conversa não encontrada.' });
      return;
    }

    const mode = req.body?.mode === 'MANUAL' ? 'MANUAL' : 'AUTO';
    // Atendentes só podem alternar Manual <-> IA (não podem trocar regras/prompts da IA)
    const activeRuleId =
      !req.user!.isTeamAgent && req.body?.activeRuleId !== undefined
        ? req.body.activeRuleId
        : undefined;
    const clearCampaignPrompt =
      !req.user!.isTeamAgent && Boolean(req.body?.clearCampaignPrompt);

    if (activeRuleId) {
      const rule = await prisma.aiRule.findFirst({
        where: { id: activeRuleId, userId },
      });
      if (!rule) {
        res.status(400).json({ error: 'Regra de IA inválida.' });
        return;
      }
    }

    const updated = await prisma.conversation.update({
      where: { id },
      data: {
        mode,
        ...(mode === 'AUTO'
          ? {
              needsHumanAttention: false,
              humanAttentionReason: null,
              humanAttentionAt: null,
            }
          : {}),
        ...(activeRuleId !== undefined ? { activeRuleId: activeRuleId || null } : {}),
        ...(clearCampaignPrompt
          ? { campaignAiPrompt: null, campaignName: null }
          : {}),
      },
      include: {
        contact: { include: { tags: { include: { tag: true } } } },
        activeRule: true,
      },
    });

    const resolved = await resolveRuleForContact(
      userId,
      updated.contactId,
      updated.activeRuleId
    );
    const enriched = {
      ...updated,
      resolvedRule: resolved.rule
        ? {
            id: resolved.rule.id,
            name: resolved.rule.name,
            scope: resolved.rule.scope,
            levelLabel: resolved.levelLabel,
          }
        : null,
    };

    emitUserEvent(userId, 'conversation:updated', enriched);
    emitUserEvent(userId, 'dashboard:refresh', {});
    await logActivity(
      userId,
      'SYSTEM',
      `Conversa com ${updated.contact.name || updated.contact.phone} alterada para modo ${
        mode === 'AUTO' ? 'Automático (IA)' : 'Manual (Humano)'
      }.`,
      'INFO'
    );

    res.json(enriched);
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Erro ao atualizar modo.',
    });
  }
});

conversationsRouter.post('/:id/summary', rejectTeamAgent, async (req, res) => {
  try {
    const userId = getWorkspaceUserId(req);
    const id = String(req.params.id);
    const summary = await generateConversationSummary(userId, id);
    res.json({ summary, updatedAt: new Date().toISOString() });
  } catch (err) {
    res.status(500).json({
      error:
        err instanceof Error
          ? err.message
          : 'Erro ao gerar resumo da conversa.',
    });
  }
});

conversationsRouter.patch('/:id/contact', rejectTeamAgent, async (req, res) => {
  try {
    const userId = getWorkspaceUserId(req);
    const id = String(req.params.id);
    const { name, notes, tagIds } = req.body as {
      name?: string;
      notes?: string;
      tagIds?: string[];
    };

    const conv = await prisma.conversation.findFirst({
      where: { id, userId },
    });
    if (!conv) {
      res.status(404).json({ error: 'Conversa não encontrada.' });
      return;
    }

    await prisma.contact.update({
      where: { id: conv.contactId },
      data: {
        ...(name !== undefined
          ? { name: String(name).trim().slice(0, 100) || null }
          : {}),
        ...(notes !== undefined ? { notes: String(notes).trim() || null } : {}),
      },
    });

    if (Array.isArray(tagIds)) {
      const validTags = await prisma.tag.findMany({
        where: { id: { in: tagIds }, userId },
        select: { id: true },
      });
      await prisma.contactTag.deleteMany({
        where: { contactId: conv.contactId },
      });
      for (const t of validTags) {
        await prisma.contactTag.create({
          data: { contactId: conv.contactId, tagId: t.id },
        });
      }
    }

    const updated = await prisma.conversation.findUnique({
      where: { id },
      include: {
        contact: { include: { tags: { include: { tag: true } } } },
        activeRule: true,
      },
    });

    if (updated) {
      const resolved = await resolveRuleForContact(
        userId,
        updated.contactId,
        updated.activeRuleId
      );
      const enriched = {
        ...updated,
        resolvedRule: resolved.rule
          ? {
              id: resolved.rule.id,
              name: resolved.rule.name,
              scope: resolved.rule.scope,
              levelLabel: resolved.levelLabel,
            }
          : null,
      };
      emitUserEvent(userId, 'conversation:updated', enriched);
    emitUserEvent(userId, 'dashboard:refresh', {});
      res.json(enriched);
      return;
    }

    res.json(updated);
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Erro ao atualizar contato.',
    });
  }
});
