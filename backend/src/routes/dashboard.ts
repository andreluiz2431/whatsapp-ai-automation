import { Router } from 'express';
import { prisma } from '../db';
import {
  checkAiHealth,
  generateDailyExecutiveSummary,
  getAiUsageSummary,
  getUserSettings,
} from '../services/aiService';
import {
  getAllowedConversationIdsForAgent,
  getWorkspaceUserId,
  rejectTeamAgent,
} from '../services/authService';
import { campaignQueueManager } from '../services/campaignQueue';

export const dashboardRouter = Router();

dashboardRouter.get('/ai-usage', rejectTeamAgent, async (req, res) => {
  try {
    const summary = await getAiUsageSummary(req.user!.id);
    res.json(summary);
  } catch (err) {
    res.status(500).json({
      error:
        err instanceof Error ? err.message : 'Erro ao consultar uso da IA.',
    });
  }
});

dashboardRouter.get('/overview', async (req, res) => {
  try {
    const userId = getWorkspaceUserId(req);
    const isAgent = Boolean(req.user!.isTeamAgent);
    const allowedConvIds = await getAllowedConversationIdsForAgent(req.user!);
    const convScopeWhere =
      allowedConvIds !== null
        ? { userId, id: { in: allowedConvIds } }
        : { userId };

    const startOfDay = new Date();
    startOfDay.setHours(0, 0, 0, 0);

    const [
      activeConversations,
      autoConversations,
      messagesSentToday,
      messagesReceivedToday,
      pendingQueueCount,
      settings,
      logs,
      aiHealth,
      attentionConversations,
    ] = await Promise.all([
      prisma.conversation.count({ where: convScopeWhere }),
      prisma.conversation.count({ where: { ...convScopeWhere, mode: 'AUTO' } }),
      prisma.message.count({
        where: {
          direction: 'OUTBOUND',
          createdAt: { gte: startOfDay },
          conversation: convScopeWhere,
        },
      }),
      prisma.message.count({
        where: {
          direction: 'INBOUND',
          createdAt: { gte: startOfDay },
          conversation: convScopeWhere,
        },
      }),
      isAgent
        ? Promise.resolve(0)
        : prisma.campaignItem.count({
            where: {
              status: 'PENDING',
              campaign: {
                userId,
                status: { in: ['DRAFT', 'RUNNING', 'PAUSED'] },
              },
            },
          }),
      isAgent ? Promise.resolve(null) : getUserSettings(userId),
      isAgent
        ? Promise.resolve([])
        : prisma.activityLog.findMany({
            where: { userId },
            orderBy: { createdAt: 'desc' },
            take: 60,
          }),
      isAgent
        ? Promise.resolve({
            provider: 'gemini' as const,
            model: 'restrito',
            ready: true,
            details: 'Gerenciado pelo administrador da empresa',
          })
        : checkAiHealth(userId),
      prisma.conversation.findMany({
        where: { ...convScopeWhere, needsHumanAttention: true },
        orderBy: { humanAttentionAt: 'desc' },
        include: { contact: true },
        take: 25,
      }),
    ]);

    const humanAttentionAlerts = attentionConversations.map((c) => ({
      conversationId: c.id,
      contactName: c.contact.name || c.contact.phone,
      contactPhone: c.contact.phone,
      reason:
        c.humanAttentionReason ||
        'Conversa redirecionada para atendimento humano.',
      lastMessagePreview: c.lastMessagePreview,
      since: (c.humanAttentionAt || c.updatedAt).toISOString(),
      unreadCount: c.unreadCount,
      assignedToName: c.assignedToName || null,
    }));

    res.json({
      metrics: {
        activeConversations,
        autoConversations,
        messagesSentToday,
        messagesReceivedToday,
        pendingQueueCount,
      },
      aiHealth,
      campaignRuntime: isAgent
        ? {
            activeCampaignId: null,
            activeCampaignName: null,
            phase: 'IDLE',
            nextSendAt: null,
            currentContactName: null,
            batchSentCounter: 0,
          }
        : campaignQueueManager.getRunner(userId).getRuntimeState(),
      humanAttentionAlerts,
      dailySummary: {
        text: settings?.lastDailySummary || null,
        updatedAt: settings?.lastDailySummaryAt || null,
      },
      logs,
    });
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Erro ao carregar dashboard.',
    });
  }
});

dashboardRouter.get('/logs', rejectTeamAgent, async (req, res) => {
  try {
    const userId = req.user!.id;
    const limit = Math.min(Number(req.query.limit || 80), 200);
    const logs = await prisma.activityLog.findMany({
      where: { userId },
      orderBy: { createdAt: 'desc' },
      take: limit,
    });
    res.json(logs);
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Erro ao carregar logs.',
    });
  }
});

dashboardRouter.post('/daily-summary', rejectTeamAgent, async (req, res) => {
  try {
    const userId = req.user!.id;
    const summary = await generateDailyExecutiveSummary(userId);
    res.json({ summary, updatedAt: new Date().toISOString() });
  } catch (err) {
    res.status(500).json({
      error:
        err instanceof Error
          ? err.message
          : 'Erro ao gerar resumo executivo do dia.',
    });
  }
});
