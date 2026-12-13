import crypto from 'crypto';
import { Router } from 'express';
import fs from 'fs';
import multer from 'multer';
import path from 'path';
import { config } from '../config';
import { prisma } from '../db';
import { emitUserEvent, logActivity } from '../services/activityLog';
import {
  canAgentAccessConversation,
  getAllowedConversationIdsForAgent,
  getWorkspaceUserId,
  rejectTeamAgent,
} from '../services/authService';

export const pipelineRouter = Router();

const VALID_FIELD_TYPES = new Set([
  'TEXT',
  'NUMBER',
  'CURRENCY',
  'DATE',
  'SELECT',
  'BOOLEAN',
]);
const VALID_PRIORITIES = new Set(['LOW', 'MEDIUM', 'HIGH', 'URGENT']);

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 }, // 10 MB
});

function getAttachmentsDir(workspaceOwnerId: string): string {
  const dir = path.join(
    path.dirname(config.sessionDir),
    'pipeline_attachments',
    workspaceOwnerId
  );
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function parseJsonSafe<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function computeSlaDueAt(slaHours: number | null | undefined): Date | null {
  if (!slaHours || !Number.isFinite(slaHours) || slaHours <= 0) return null;
  return new Date(Date.now() + slaHours * 60 * 60 * 1000);
}

async function ensureDefaultPipeline(workspaceOwnerId: string) {
  const existing = await prisma.pipeline.findFirst({
    where: { userId: workspaceOwnerId },
    select: { id: true },
  });
  if (existing) return;

  await prisma.pipeline.create({
    data: {
      userId: workspaceOwnerId,
      name: 'Funil de Atendimento & Vendas',
      description: 'Funil padrão para acompanhar leads, negociações e prazos de atendimento.',
      isDefault: true,
      stages: {
        create: [
          { name: 'Novo Contato', color: '#38bdf8', position: 0, slaHours: 4 },
          { name: 'Em Atendimento', color: '#a78bfa', position: 1, slaHours: 8 },
          { name: 'Proposta / Orçamento', color: '#f59e0b', position: 2, slaHours: 24 },
          { name: 'Aguardando Retorno', color: '#fb7185', position: 3, slaHours: 48 },
          { name: 'Concluído', color: '#10b981', position: 4, slaHours: null },
        ],
      },
      customFields: {
        create: [
          {
            name: 'Origem do Lead',
            fieldType: 'SELECT',
            optionsJson: JSON.stringify([
              'WhatsApp Orgânico',
              'Indicação',
              'Anúncio / Tráfego',
              'Instagram',
              'Site',
            ]),
            isRequired: false,
            position: 0,
          },
          {
            name: 'Serviço / Produto',
            fieldType: 'TEXT',
            optionsJson: '[]',
            isRequired: false,
            position: 1,
          },
        ],
      },
    },
  });
}

function serializeCard(card: {
  id: string;
  userId: string;
  pipelineId: string;
  stageId: string;
  conversationId: string | null;
  title: string;
  description: string;
  priority: string;
  valueAmount: number | null;
  position: number;
  slaDueAt: Date | null;
  stageEnteredAt: Date;
  assignedToUserId: string | null;
  assignedToName: string | null;
  customFieldsJson: string;
  createdAt: Date;
  updatedAt: Date;
  conversation?: {
    id: string;
    mode: string;
    needsHumanAttention: boolean;
    unreadCount: number;
    lastMessagePreview: string | null;
    lastMessageAt: Date;
    contact: {
      id: string;
      name: string | null;
      phone: string;
    };
  } | null;
  tasks?: Array<{
    id: string;
    cardId: string;
    title: string;
    isDone: boolean;
    dueAt: Date | null;
    assignedToName: string | null;
    createdAt: Date;
  }>;
  attachments?: Array<{
    id: string;
    cardId: string;
    fileName: string;
    mimeType: string;
    sizeBytes: number;
    uploadedByName: string | null;
    createdAt: Date;
  }>;
}) {
  return {
    id: card.id,
    pipelineId: card.pipelineId,
    stageId: card.stageId,
    conversationId: card.conversationId,
    title: card.title,
    description: card.description,
    priority: card.priority,
    valueAmount: card.valueAmount,
    position: card.position,
    slaDueAt: card.slaDueAt ? card.slaDueAt.toISOString() : null,
    stageEnteredAt: card.stageEnteredAt.toISOString(),
    assignedToUserId: card.assignedToUserId,
    assignedToName: card.assignedToName,
    customFields: parseJsonSafe<Record<string, unknown>>(card.customFieldsJson, {}),
    conversation: card.conversation
      ? {
          id: card.conversation.id,
          mode: card.conversation.mode,
          needsHumanAttention: card.conversation.needsHumanAttention,
          unreadCount: card.conversation.unreadCount,
          lastMessagePreview: card.conversation.lastMessagePreview,
          lastMessageAt: card.conversation.lastMessageAt.toISOString(),
          contactName:
            card.conversation.contact.name || card.conversation.contact.phone,
          contactPhone: card.conversation.contact.phone,
        }
      : null,
    tasks: (card.tasks || []).map((t) => ({
      id: t.id,
      cardId: t.cardId,
      title: t.title,
      isDone: t.isDone,
      dueAt: t.dueAt ? t.dueAt.toISOString() : null,
      assignedToName: t.assignedToName,
      createdAt: t.createdAt.toISOString(),
    })),
    attachments: (card.attachments || []).map((a) => ({
      id: a.id,
      cardId: a.cardId,
      fileName: a.fileName,
      mimeType: a.mimeType,
      sizeBytes: a.sizeBytes,
      uploadedByName: a.uploadedByName,
      createdAt: a.createdAt.toISOString(),
    })),
    createdAt: card.createdAt.toISOString(),
    updatedAt: card.updatedAt.toISOString(),
  };
}

async function canAccessCard(
  user: Express.Request['user'],
  card: { userId: string; conversationId: string | null; assignedToUserId: string | null }
): Promise<boolean> {
  if (!user) return false;
  const workspaceOwnerId = user.workspaceOwnerId || user.id;
  if (card.userId !== workspaceOwnerId) return false;
  if (!user.isTeamAgent || user.teamAccessScope !== 'SELECTED') return true;
  if (card.assignedToUserId && card.assignedToUserId === user.id) return true;
  if (card.conversationId) {
    return canAgentAccessConversation(user, card.conversationId);
  }
  return false;
}

// =========================================================================
// FUNIS (PIPELINES)
// =========================================================================

pipelineRouter.get('/funnels', async (req, res) => {
  try {
    const workspaceOwnerId = getWorkspaceUserId(req);
    await ensureDefaultPipeline(workspaceOwnerId);

    const funnels = await prisma.pipeline.findMany({
      where: { userId: workspaceOwnerId },
      orderBy: [{ isDefault: 'desc' }, { createdAt: 'asc' }],
      include: {
        stages: { orderBy: { position: 'asc' } },
        customFields: { orderBy: { position: 'asc' } },
        _count: { select: { cards: true } },
      },
    });

    res.json(
      funnels.map((f) => ({
        id: f.id,
        name: f.name,
        description: f.description,
        isDefault: f.isDefault,
        cardsCount: f._count.cards,
        stages: f.stages.map((s) => ({
          id: s.id,
          pipelineId: s.pipelineId,
          name: s.name,
          color: s.color,
          position: s.position,
          slaHours: s.slaHours,
        })),
        customFields: f.customFields.map((cf) => ({
          id: cf.id,
          pipelineId: cf.pipelineId,
          name: cf.name,
          fieldType: cf.fieldType,
          options: parseJsonSafe<string[]>(cf.optionsJson, []),
          isRequired: cf.isRequired,
          position: cf.position,
        })),
        createdAt: f.createdAt.toISOString(),
      }))
    );
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Erro ao listar funis.',
    });
  }
});

pipelineRouter.post('/funnels', rejectTeamAgent, async (req, res) => {
  try {
    const workspaceOwnerId = getWorkspaceUserId(req);
    const name = String(req.body?.name || '').trim().slice(0, 80);
    const description = String(req.body?.description || '').trim().slice(0, 300);
    const isDefault = Boolean(req.body?.isDefault);
    const rawStages = Array.isArray(req.body?.stages) ? req.body.stages : null;

    if (!name) {
      res.status(400).json({ error: 'Informe um nome para o funil.' });
      return;
    }

    if (isDefault) {
      await prisma.pipeline.updateMany({
        where: { userId: workspaceOwnerId },
        data: { isDefault: false },
      });
    }

    const stagesToCreate =
      rawStages && rawStages.length > 0
        ? rawStages
            .filter((s: unknown) => s && typeof s === 'object')
            .map(
              (
                s: { name?: string; color?: string; slaHours?: number | null },
                idx: number
              ) => ({
                name: String(s.name || `Estágio ${idx + 1}`).trim().slice(0, 60),
                color: String(s.color || '#10b981').trim() || '#10b981',
                position: idx,
                slaHours:
                  s.slaHours !== undefined && s.slaHours !== null && Number(s.slaHours) > 0
                    ? Math.round(Number(s.slaHours))
                    : null,
              })
            )
        : [
            { name: 'Entrada', color: '#38bdf8', position: 0, slaHours: 4 },
            { name: 'Qualificação', color: '#a78bfa', position: 1, slaHours: 12 },
            { name: 'Em Negociação', color: '#f59e0b', position: 2, slaHours: 24 },
            { name: 'Fechado / Ganho', color: '#10b981', position: 3, slaHours: null },
          ];

    const created = await prisma.pipeline.create({
      data: {
        userId: workspaceOwnerId,
        name,
        description,
        isDefault,
        stages: { create: stagesToCreate },
      },
      include: {
        stages: { orderBy: { position: 'asc' } },
        customFields: { orderBy: { position: 'asc' } },
      },
    });

    emitUserEvent(workspaceOwnerId, 'pipeline:updated', { pipelineId: created.id });
    await logActivity(
      workspaceOwnerId,
      'SYSTEM',
      `Funil "${created.name}" criado no Pipeline Kanban.`,
      'SUCCESS'
    );

    res.status(201).json({
      id: created.id,
      name: created.name,
      description: created.description,
      isDefault: created.isDefault,
      cardsCount: 0,
      stages: created.stages,
      customFields: [],
      createdAt: created.createdAt.toISOString(),
    });
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Erro ao criar funil.',
    });
  }
});

pipelineRouter.patch('/funnels/:id', rejectTeamAgent, async (req, res) => {
  try {
    const workspaceOwnerId = getWorkspaceUserId(req);
    const id = String(req.params.id);
    const existing = await prisma.pipeline.findFirst({
      where: { id, userId: workspaceOwnerId },
    });
    if (!existing) {
      res.status(404).json({ error: 'Funil não encontrado.' });
      return;
    }

    const data: Record<string, unknown> = {};
    if (req.body?.name !== undefined && String(req.body.name).trim()) {
      data.name = String(req.body.name).trim().slice(0, 80);
    }
    if (req.body?.description !== undefined) {
      data.description = String(req.body.description || '').trim().slice(0, 300);
    }
    if (req.body?.isDefault === true) {
      await prisma.pipeline.updateMany({
        where: { userId: workspaceOwnerId },
        data: { isDefault: false },
      });
      data.isDefault = true;
    }

    const updated = await prisma.pipeline.update({
      where: { id },
      data,
    });

    emitUserEvent(workspaceOwnerId, 'pipeline:updated', { pipelineId: id });
    res.json(updated);
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Erro ao atualizar funil.',
    });
  }
});

pipelineRouter.delete('/funnels/:id', rejectTeamAgent, async (req, res) => {
  try {
    const workspaceOwnerId = getWorkspaceUserId(req);
    const id = String(req.params.id);
    const allFunnels = await prisma.pipeline.findMany({
      where: { userId: workspaceOwnerId },
      select: { id: true, name: true, isDefault: true },
    });
    const target = allFunnels.find((f) => f.id === id);
    if (!target) {
      res.status(404).json({ error: 'Funil não encontrado.' });
      return;
    }
    if (allFunnels.length <= 1) {
      res.status(400).json({
        error: 'É necessário manter pelo menos um funil ativo no Pipeline.',
      });
      return;
    }

    await prisma.pipeline.delete({ where: { id } });

    if (target.isDefault) {
      const nextDefault = allFunnels.find((f) => f.id !== id);
      if (nextDefault) {
        await prisma.pipeline.update({
          where: { id: nextDefault.id },
          data: { isDefault: true },
        });
      }
    }

    emitUserEvent(workspaceOwnerId, 'pipeline:updated', {});
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Erro ao excluir funil.',
    });
  }
});

// =========================================================================
// ESTÁGIOS (COLUNAS DO KANBAN)
// =========================================================================

pipelineRouter.post('/funnels/:id/stages', rejectTeamAgent, async (req, res) => {
  try {
    const workspaceOwnerId = getWorkspaceUserId(req);
    const id = String(req.params.id);
    const funnel = await prisma.pipeline.findFirst({
      where: { id, userId: workspaceOwnerId },
      include: { stages: { orderBy: { position: 'desc' }, take: 1 } },
    });
    if (!funnel) {
      res.status(404).json({ error: 'Funil não encontrado.' });
      return;
    }

    const name = String(req.body?.name || '').trim().slice(0, 60);
    const color = String(req.body?.color || '#10b981').trim() || '#10b981';
    const rawSla = req.body?.slaHours;
    const slaHours =
      rawSla !== undefined && rawSla !== null && rawSla !== '' && Number(rawSla) > 0
        ? Math.round(Number(rawSla))
        : null;

    if (!name) {
      res.status(400).json({ error: 'Informe o nome do estágio.' });
      return;
    }

    const nextPos = (funnel.stages[0]?.position ?? -1) + 1;
    const created = await prisma.pipelineStage.create({
      data: {
        pipelineId: id,
        name,
        color,
        position: nextPos,
        slaHours,
      },
    });

    emitUserEvent(workspaceOwnerId, 'pipeline:updated', { pipelineId: id });
    res.status(201).json(created);
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Erro ao criar estágio.',
    });
  }
});

pipelineRouter.patch('/stages/:stageId', rejectTeamAgent, async (req, res) => {
  try {
    const workspaceOwnerId = getWorkspaceUserId(req);
    const stageId = String(req.params.stageId);
    const stage = await prisma.pipelineStage.findFirst({
      where: { id: stageId, pipeline: { userId: workspaceOwnerId } },
    });
    if (!stage) {
      res.status(404).json({ error: 'Estágio não encontrado.' });
      return;
    }

    const data: Record<string, unknown> = {};
    if (req.body?.name !== undefined && String(req.body.name).trim()) {
      data.name = String(req.body.name).trim().slice(0, 60);
    }
    if (req.body?.color !== undefined && String(req.body.color).trim()) {
      data.color = String(req.body.color).trim();
    }
    if (req.body?.slaHours !== undefined) {
      const raw = req.body.slaHours;
      data.slaHours =
        raw !== null && raw !== '' && Number(raw) > 0
          ? Math.round(Number(raw))
          : null;
    }
    if (req.body?.position !== undefined && Number.isFinite(Number(req.body.position))) {
      data.position = Math.max(0, Math.round(Number(req.body.position)));
    }

    const updated = await prisma.pipelineStage.update({
      where: { id: stageId },
      data,
    });

    emitUserEvent(workspaceOwnerId, 'pipeline:updated', {
      pipelineId: stage.pipelineId,
    });
    res.json(updated);
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Erro ao atualizar estágio.',
    });
  }
});

pipelineRouter.post(
  '/funnels/:id/stages/reorder',
  rejectTeamAgent,
  async (req, res) => {
    try {
      const workspaceOwnerId = getWorkspaceUserId(req);
      const id = String(req.params.id);
      const stageIds: string[] = Array.isArray(req.body?.stageIds)
        ? req.body.stageIds.map((s: unknown) => String(s || '')).filter(Boolean)
        : [];

      const funnel = await prisma.pipeline.findFirst({
        where: { id, userId: workspaceOwnerId },
        include: { stages: true },
      });
      if (!funnel) {
        res.status(404).json({ error: 'Funil não encontrado.' });
        return;
      }

      const validIds = new Set(funnel.stages.map((s) => s.id));
      const updates = stageIds
        .filter((sid) => validIds.has(sid))
        .map((sid, idx) =>
          prisma.pipelineStage.update({
            where: { id: sid },
            data: { position: idx },
          })
        );

      if (updates.length > 0) {
        await prisma.$transaction(updates);
      }

      emitUserEvent(workspaceOwnerId, 'pipeline:updated', { pipelineId: id });
      res.json({ ok: true });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Erro ao reordenar estágios.',
      });
    }
  }
);

pipelineRouter.delete('/stages/:stageId', rejectTeamAgent, async (req, res) => {
  try {
    const workspaceOwnerId = getWorkspaceUserId(req);
    const stageId = String(req.params.stageId);
    const stage = await prisma.pipelineStage.findFirst({
      where: { id: stageId, pipeline: { userId: workspaceOwnerId } },
      include: {
        pipeline: {
          include: { stages: { orderBy: { position: 'asc' } } },
        },
      },
    });
    if (!stage) {
      res.status(404).json({ error: 'Estágio não encontrado.' });
      return;
    }
    if (stage.pipeline.stages.length <= 1) {
      res.status(400).json({
        error: 'O funil precisa ter pelo menos 1 estágio.',
      });
      return;
    }

    const fallbackStage = stage.pipeline.stages.find((s) => s.id !== stageId)!;
    await prisma.$transaction([
      prisma.pipelineCard.updateMany({
        where: { stageId },
        data: { stageId: fallbackStage.id },
      }),
      prisma.pipelineStage.delete({ where: { id: stageId } }),
    ]);

    emitUserEvent(workspaceOwnerId, 'pipeline:updated', {
      pipelineId: stage.pipelineId,
    });
    res.json({ ok: true, movedToStageId: fallbackStage.id });
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Erro ao excluir estágio.',
    });
  }
});

// =========================================================================
// CAMPOS PERSONALIZADOS DO FUNIL
// =========================================================================

pipelineRouter.post('/funnels/:id/fields', rejectTeamAgent, async (req, res) => {
  try {
    const workspaceOwnerId = getWorkspaceUserId(req);
    const id = String(req.params.id);
    const funnel = await prisma.pipeline.findFirst({
      where: { id, userId: workspaceOwnerId },
      include: { customFields: { orderBy: { position: 'desc' }, take: 1 } },
    });
    if (!funnel) {
      res.status(404).json({ error: 'Funil não encontrado.' });
      return;
    }

    const name = String(req.body?.name || '').trim().slice(0, 60);
    const rawType = String(req.body?.fieldType || 'TEXT').trim().toUpperCase();
    const fieldType = VALID_FIELD_TYPES.has(rawType) ? rawType : 'TEXT';
    const isRequired = Boolean(req.body?.isRequired);
    const options: string[] = Array.isArray(req.body?.options)
      ? req.body.options
          .map((o: unknown) => String(o || '').trim().slice(0, 60))
          .filter(Boolean)
          .slice(0, 30)
      : [];

    if (!name) {
      res.status(400).json({ error: 'Informe o nome do campo personalizado.' });
      return;
    }

    const nextPos = (funnel.customFields[0]?.position ?? -1) + 1;
    const created = await prisma.pipelineCustomField.create({
      data: {
        pipelineId: id,
        name,
        fieldType,
        optionsJson: JSON.stringify(options),
        isRequired,
        position: nextPos,
      },
    });

    emitUserEvent(workspaceOwnerId, 'pipeline:updated', { pipelineId: id });
    res.status(201).json({
      id: created.id,
      pipelineId: created.pipelineId,
      name: created.name,
      fieldType: created.fieldType,
      options,
      isRequired: created.isRequired,
      position: created.position,
    });
  } catch (err) {
    res.status(500).json({
      error:
        err instanceof Error
          ? err.message
          : 'Erro ao criar campo personalizado.',
    });
  }
});

pipelineRouter.delete('/fields/:fieldId', rejectTeamAgent, async (req, res) => {
  try {
    const workspaceOwnerId = getWorkspaceUserId(req);
    const fieldId = String(req.params.fieldId);
    const existing = await prisma.pipelineCustomField.findFirst({
      where: { id: fieldId, pipeline: { userId: workspaceOwnerId } },
    });
    if (!existing) {
      res.status(404).json({ error: 'Campo personalizado não encontrado.' });
      return;
    }

    await prisma.pipelineCustomField.delete({ where: { id: fieldId } });
    emitUserEvent(workspaceOwnerId, 'pipeline:updated', {
      pipelineId: existing.pipelineId,
    });
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({
      error:
        err instanceof Error
          ? err.message
          : 'Erro ao remover campo personalizado.',
    });
  }
});

// =========================================================================
// BOARD & CARDS DO KANBAN
// =========================================================================

pipelineRouter.get('/funnels/:id/board', async (req, res) => {
  try {
    const workspaceOwnerId = getWorkspaceUserId(req);
    const { id } = req.params;

    const funnel = await prisma.pipeline.findFirst({
      where: { id, userId: workspaceOwnerId },
      include: {
        stages: { orderBy: { position: 'asc' } },
        customFields: { orderBy: { position: 'asc' } },
      },
    });
    if (!funnel) {
      res.status(404).json({ error: 'Funil não encontrado.' });
      return;
    }

    const allowedConvIds = await getAllowedConversationIdsForAgent(req.user!);

    const cards = await prisma.pipelineCard.findMany({
      where: {
        userId: workspaceOwnerId,
        pipelineId: id,
        ...(allowedConvIds !== null
          ? {
              OR: [
                { conversationId: { in: allowedConvIds } },
                { assignedToUserId: req.user!.id },
              ],
            }
          : {}),
      },
      orderBy: [{ position: 'asc' }, { updatedAt: 'desc' }],
      include: {
        conversation: {
          select: {
            id: true,
            mode: true,
            needsHumanAttention: true,
            unreadCount: true,
            lastMessagePreview: true,
            lastMessageAt: true,
            contact: { select: { id: true, name: true, phone: true } },
          },
        },
        tasks: { orderBy: [{ isDone: 'asc' }, { createdAt: 'asc' }] },
        attachments: { orderBy: { createdAt: 'desc' } },
      },
    });

    res.json({
      funnel: {
        id: funnel.id,
        name: funnel.name,
        description: funnel.description,
        isDefault: funnel.isDefault,
        stages: funnel.stages.map((s) => ({
          id: s.id,
          pipelineId: s.pipelineId,
          name: s.name,
          color: s.color,
          position: s.position,
          slaHours: s.slaHours,
        })),
        customFields: funnel.customFields.map((cf) => ({
          id: cf.id,
          pipelineId: cf.pipelineId,
          name: cf.name,
          fieldType: cf.fieldType,
          options: parseJsonSafe<string[]>(cf.optionsJson, []),
          isRequired: cf.isRequired,
          position: cf.position,
        })),
      },
      cards: cards.map(serializeCard),
    });
  } catch (err) {
    res.status(500).json({
      error:
        err instanceof Error ? err.message : 'Erro ao carregar quadro Kanban.',
    });
  }
});

pipelineRouter.get('/conversation/:conversationId', async (req, res) => {
  try {
    const workspaceOwnerId = getWorkspaceUserId(req);
    const { conversationId } = req.params;

    const allowed = await canAgentAccessConversation(req.user!, conversationId);
    if (!allowed) {
      res.status(403).json({ error: 'Sem permissão para esta conversa.' });
      return;
    }

    const cards = await prisma.pipelineCard.findMany({
      where: { userId: workspaceOwnerId, conversationId },
      include: {
        pipeline: { select: { id: true, name: true } },
        stage: { select: { id: true, name: true, color: true } },
      },
      orderBy: { updatedAt: 'desc' },
    });

    res.json(
      cards.map((c) => ({
        id: c.id,
        title: c.title,
        pipelineId: c.pipelineId,
        pipelineName: c.pipeline.name,
        stageId: c.stageId,
        stageName: c.stage.name,
        stageColor: c.stage.color,
        slaDueAt: c.slaDueAt ? c.slaDueAt.toISOString() : null,
      }))
    );
  } catch (err) {
    res.status(500).json({
      error:
        err instanceof Error
          ? err.message
          : 'Erro ao consultar cards da conversa.',
    });
  }
});

pipelineRouter.post('/cards', async (req, res) => {
  try {
    const workspaceOwnerId = getWorkspaceUserId(req);
    await ensureDefaultPipeline(workspaceOwnerId);

    const rawPipelineId = String(req.body?.pipelineId || '').trim();
    const rawStageId = String(req.body?.stageId || '').trim();
    const conversationId = req.body?.conversationId
      ? String(req.body.conversationId).trim()
      : null;

    // Resolve funil e estágio
    const funnel = rawPipelineId
      ? await prisma.pipeline.findFirst({
          where: { id: rawPipelineId, userId: workspaceOwnerId },
          include: { stages: { orderBy: { position: 'asc' } } },
        })
      : await prisma.pipeline.findFirst({
          where: { userId: workspaceOwnerId },
          orderBy: [{ isDefault: 'desc' }, { createdAt: 'asc' }],
          include: { stages: { orderBy: { position: 'asc' } } },
        });

    if (!funnel || funnel.stages.length === 0) {
      res.status(404).json({ error: 'Funil ou estágio não encontrado.' });
      return;
    }

    const stage =
      (rawStageId ? funnel.stages.find((s) => s.id === rawStageId) : null) ||
      funnel.stages[0];

    let defaultTitle = '';
    let defaultAssignedId: string | null = null;
    let defaultAssignedName: string | null = null;

    if (conversationId) {
      const allowed = await canAgentAccessConversation(req.user!, conversationId);
      if (!allowed) {
        res.status(403).json({
          error: 'Você não tem permissão para vincular esta conversa.',
        });
        return;
      }
      const conv = await prisma.conversation.findFirst({
        where: { id: conversationId, userId: workspaceOwnerId },
        include: { contact: true },
      });
      if (!conv) {
        res.status(404).json({ error: 'Conversa vinculada não encontrada.' });
        return;
      }
      defaultTitle = conv.contact.name || conv.contact.phone;
      defaultAssignedId = conv.assignedToUserId;
      defaultAssignedName = conv.assignedToName;
    }

    const title =
      String(req.body?.title || '').trim().slice(0, 120) ||
      defaultTitle ||
      'Nova Negociação';
    const description = String(req.body?.description || '').trim().slice(0, 2000);
    const rawPriority = String(req.body?.priority || 'MEDIUM').trim().toUpperCase();
    const priority = VALID_PRIORITIES.has(rawPriority) ? rawPriority : 'MEDIUM';
    const valueAmount =
      req.body?.valueAmount !== undefined &&
      req.body?.valueAmount !== null &&
      req.body?.valueAmount !== '' &&
      Number.isFinite(Number(req.body.valueAmount))
        ? Number(req.body.valueAmount)
        : null;

    let slaDueAt: Date | null = null;
    if (req.body?.slaDueAt) {
      const parsed = new Date(String(req.body.slaDueAt));
      if (!Number.isNaN(parsed.getTime())) slaDueAt = parsed;
    } else if (stage.slaHours) {
      slaDueAt = computeSlaDueAt(stage.slaHours);
    }

    const assignedToUserId =
      req.body?.assignedToUserId !== undefined
        ? req.body.assignedToUserId
          ? String(req.body.assignedToUserId)
          : null
        : defaultAssignedId || (req.user!.isTeamAgent ? req.user!.id : null);
    const assignedToName =
      req.body?.assignedToName !== undefined
        ? req.body.assignedToName
          ? String(req.body.assignedToName).slice(0, 100)
          : null
        : defaultAssignedName || (req.user!.isTeamAgent ? req.user!.name : null);

    const customFields =
      req.body?.customFields && typeof req.body.customFields === 'object'
        ? req.body.customFields
        : {};

    const created = await prisma.pipelineCard.create({
      data: {
        userId: workspaceOwnerId,
        pipelineId: funnel.id,
        stageId: stage.id,
        conversationId,
        title,
        description,
        priority,
        valueAmount,
        slaDueAt,
        stageEnteredAt: new Date(),
        assignedToUserId,
        assignedToName,
        customFieldsJson: JSON.stringify(customFields),
      },
      include: {
        conversation: {
          select: {
            id: true,
            mode: true,
            needsHumanAttention: true,
            unreadCount: true,
            lastMessagePreview: true,
            lastMessageAt: true,
            contact: { select: { id: true, name: true, phone: true } },
          },
        },
        tasks: true,
        attachments: true,
      },
    });

    emitUserEvent(workspaceOwnerId, 'pipeline:updated', {
      pipelineId: funnel.id,
      cardId: created.id,
    });
    await logActivity(
      workspaceOwnerId,
      'SYSTEM',
      `Card "${created.title}" adicionado ao estágio "${stage.name}" (${funnel.name}) por ${req.user!.name}.`,
      'INFO'
    );

    res.status(201).json(serializeCard(created));
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Erro ao criar card.',
    });
  }
});

pipelineRouter.patch('/cards/:cardId', async (req, res) => {
  try {
    const workspaceOwnerId = getWorkspaceUserId(req);
    const { cardId } = req.params;

    const existing = await prisma.pipelineCard.findFirst({
      where: { id: cardId, userId: workspaceOwnerId },
    });
    if (!existing) {
      res.status(404).json({ error: 'Card não encontrado.' });
      return;
    }
    if (!(await canAccessCard(req.user, existing))) {
      res.status(403).json({ error: 'Sem permissão para editar este card.' });
      return;
    }

    const data: Record<string, unknown> = {};
    if (req.body?.title !== undefined && String(req.body.title).trim()) {
      data.title = String(req.body.title).trim().slice(0, 120);
    }
    if (req.body?.description !== undefined) {
      data.description = String(req.body.description || '').trim().slice(0, 2000);
    }
    if (req.body?.priority !== undefined) {
      const p = String(req.body.priority).trim().toUpperCase();
      if (VALID_PRIORITIES.has(p)) data.priority = p;
    }
    if (req.body?.valueAmount !== undefined) {
      const raw = req.body.valueAmount;
      data.valueAmount =
        raw !== null && raw !== '' && Number.isFinite(Number(raw))
          ? Number(raw)
          : null;
    }
    if (req.body?.assignedToUserId !== undefined) {
      data.assignedToUserId = req.body.assignedToUserId
        ? String(req.body.assignedToUserId)
        : null;
    }
    if (req.body?.assignedToName !== undefined) {
      data.assignedToName = req.body.assignedToName
        ? String(req.body.assignedToName).slice(0, 100)
        : null;
    }
    if (req.body?.customFields && typeof req.body.customFields === 'object') {
      data.customFieldsJson = JSON.stringify(req.body.customFields);
    }
    if (req.body?.position !== undefined && Number.isFinite(Number(req.body.position))) {
      data.position = Math.max(0, Math.round(Number(req.body.position)));
    }
    if (req.body?.conversationId !== undefined) {
      const nextConvId = req.body.conversationId
        ? String(req.body.conversationId).trim()
        : null;
      if (nextConvId) {
        const conv = await prisma.conversation.findFirst({
          where: { id: nextConvId, userId: workspaceOwnerId },
          select: { id: true },
        });
        if (!conv) {
          res.status(404).json({ error: 'Conversa não encontrada.' });
          return;
        }
      }
      data.conversationId = nextConvId;
    }

    // Mudança de estágio recalcula SLA automaticamente (a menos que slaDueAt seja explicitamente enviado)
    if (req.body?.stageId && String(req.body.stageId) !== existing.stageId) {
      const nextStage = await prisma.pipelineStage.findFirst({
        where: {
          id: String(req.body.stageId),
          pipelineId: existing.pipelineId,
        },
      });
      if (!nextStage) {
        res.status(400).json({ error: 'Estágio de destino inválido.' });
        return;
      }
      data.stageId = nextStage.id;
      data.stageEnteredAt = new Date();
      if (req.body?.slaDueAt === undefined) {
        data.slaDueAt = computeSlaDueAt(nextStage.slaHours);
      }
    }

    if (req.body?.slaDueAt !== undefined) {
      if (!req.body.slaDueAt) {
        data.slaDueAt = null;
      } else {
        const parsed = new Date(String(req.body.slaDueAt));
        if (!Number.isNaN(parsed.getTime())) data.slaDueAt = parsed;
      }
    }

    const updated = await prisma.pipelineCard.update({
      where: { id: cardId },
      data,
      include: {
        conversation: {
          select: {
            id: true,
            mode: true,
            needsHumanAttention: true,
            unreadCount: true,
            lastMessagePreview: true,
            lastMessageAt: true,
            contact: { select: { id: true, name: true, phone: true } },
          },
        },
        tasks: { orderBy: [{ isDone: 'asc' }, { createdAt: 'asc' }] },
        attachments: { orderBy: { createdAt: 'desc' } },
      },
    });

    emitUserEvent(workspaceOwnerId, 'pipeline:updated', {
      pipelineId: updated.pipelineId,
      cardId: updated.id,
    });
    res.json(serializeCard(updated));
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Erro ao atualizar card.',
    });
  }
});

pipelineRouter.delete('/cards/:cardId', rejectTeamAgent, async (req, res) => {
  try {
    const workspaceOwnerId = getWorkspaceUserId(req);
    const cardId = String(req.params.cardId);
    const existing = await prisma.pipelineCard.findFirst({
      where: { id: cardId, userId: workspaceOwnerId },
      include: { attachments: true },
    });
    if (!existing) {
      res.status(404).json({ error: 'Card não encontrado.' });
      return;
    }

    const dir = getAttachmentsDir(workspaceOwnerId);
    for (const att of existing.attachments) {
      try {
        fs.rmSync(path.join(dir, att.storedName), { force: true });
      } catch {
        // ignora erro individual
      }
    }

    await prisma.pipelineCard.delete({ where: { id: cardId } });
    emitUserEvent(workspaceOwnerId, 'pipeline:updated', {
      pipelineId: existing.pipelineId,
    });
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Erro ao excluir card.',
    });
  }
});

// =========================================================================
// TAREFAS DO CARD
// =========================================================================

pipelineRouter.post('/cards/:cardId/tasks', async (req, res) => {
  try {
    const workspaceOwnerId = getWorkspaceUserId(req);
    const { cardId } = req.params;
    const card = await prisma.pipelineCard.findFirst({
      where: { id: cardId, userId: workspaceOwnerId },
    });
    if (!card) {
      res.status(404).json({ error: 'Card não encontrado.' });
      return;
    }
    if (!(await canAccessCard(req.user, card))) {
      res.status(403).json({ error: 'Sem permissão para este card.' });
      return;
    }

    const title = String(req.body?.title || '').trim().slice(0, 160);
    if (!title) {
      res.status(400).json({ error: 'Informe o título da tarefa.' });
      return;
    }

    let dueAt: Date | null = null;
    if (req.body?.dueAt) {
      const parsed = new Date(String(req.body.dueAt));
      if (!Number.isNaN(parsed.getTime())) dueAt = parsed;
    }

    const assignedToName = req.body?.assignedToName
      ? String(req.body.assignedToName).trim().slice(0, 80)
      : req.user!.name;

    const created = await prisma.pipelineCardTask.create({
      data: {
        cardId,
        title,
        dueAt,
        assignedToName,
      },
    });

    emitUserEvent(workspaceOwnerId, 'pipeline:updated', {
      pipelineId: card.pipelineId,
      cardId,
    });
    res.status(201).json({
      id: created.id,
      cardId: created.cardId,
      title: created.title,
      isDone: created.isDone,
      dueAt: created.dueAt ? created.dueAt.toISOString() : null,
      assignedToName: created.assignedToName,
      createdAt: created.createdAt.toISOString(),
    });
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Erro ao adicionar tarefa.',
    });
  }
});

pipelineRouter.patch('/tasks/:taskId', async (req, res) => {
  try {
    const workspaceOwnerId = getWorkspaceUserId(req);
    const { taskId } = req.params;
    const task = await prisma.pipelineCardTask.findFirst({
      where: { id: taskId, card: { userId: workspaceOwnerId } },
      include: { card: true },
    });
    if (!task) {
      res.status(404).json({ error: 'Tarefa não encontrada.' });
      return;
    }
    if (!(await canAccessCard(req.user, task.card))) {
      res.status(403).json({ error: 'Sem permissão para esta tarefa.' });
      return;
    }

    const data: Record<string, unknown> = {};
    if (req.body?.isDone !== undefined) data.isDone = Boolean(req.body.isDone);
    if (req.body?.title !== undefined && String(req.body.title).trim()) {
      data.title = String(req.body.title).trim().slice(0, 160);
    }
    if (req.body?.assignedToName !== undefined) {
      data.assignedToName = req.body.assignedToName
        ? String(req.body.assignedToName).trim().slice(0, 80)
        : null;
    }
    if (req.body?.dueAt !== undefined) {
      if (!req.body.dueAt) {
        data.dueAt = null;
      } else {
        const parsed = new Date(String(req.body.dueAt));
        if (!Number.isNaN(parsed.getTime())) data.dueAt = parsed;
      }
    }

    const updated = await prisma.pipelineCardTask.update({
      where: { id: taskId },
      data,
    });

    emitUserEvent(workspaceOwnerId, 'pipeline:updated', {
      pipelineId: task.card.pipelineId,
      cardId: task.cardId,
    });
    res.json({
      id: updated.id,
      cardId: updated.cardId,
      title: updated.title,
      isDone: updated.isDone,
      dueAt: updated.dueAt ? updated.dueAt.toISOString() : null,
      assignedToName: updated.assignedToName,
      createdAt: updated.createdAt.toISOString(),
    });
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Erro ao atualizar tarefa.',
    });
  }
});

pipelineRouter.delete('/tasks/:taskId', async (req, res) => {
  try {
    const workspaceOwnerId = getWorkspaceUserId(req);
    const { taskId } = req.params;
    const task = await prisma.pipelineCardTask.findFirst({
      where: { id: taskId, card: { userId: workspaceOwnerId } },
      include: { card: true },
    });
    if (!task) {
      res.status(404).json({ error: 'Tarefa não encontrada.' });
      return;
    }
    if (!(await canAccessCard(req.user, task.card))) {
      res.status(403).json({ error: 'Sem permissão para remover esta tarefa.' });
      return;
    }

    await prisma.pipelineCardTask.delete({ where: { id: taskId } });
    emitUserEvent(workspaceOwnerId, 'pipeline:updated', {
      pipelineId: task.card.pipelineId,
      cardId: task.cardId,
    });
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Erro ao excluir tarefa.',
    });
  }
});

// =========================================================================
// ANEXOS / ARQUIVOS DO CARD
// =========================================================================

pipelineRouter.post(
  '/cards/:cardId/attachments',
  upload.single('file'),
  async (req, res) => {
    try {
      const workspaceOwnerId = getWorkspaceUserId(req);
      const cardId = String(req.params.cardId);
      const card = await prisma.pipelineCard.findFirst({
        where: { id: cardId, userId: workspaceOwnerId },
      });
      if (!card) {
        res.status(404).json({ error: 'Card não encontrado.' });
        return;
      }
      if (!(await canAccessCard(req.user, card))) {
        res.status(403).json({ error: 'Sem permissão para anexar arquivos neste card.' });
        return;
      }

      if (!req.file) {
        res.status(400).json({ error: 'Selecione um arquivo para anexar (máx. 10 MB).' });
        return;
      }

      const originalName = Buffer.from(req.file.originalname, 'latin1')
        .toString('utf8')
        .replace(/[^\w.\-\s()À-ÿ]/g, '_')
        .slice(0, 140) || 'arquivo';
      const ext = path.extname(originalName).slice(0, 12);
      const storedName = `${Date.now()}-${crypto.randomBytes(6).toString('hex')}${ext}`;
      const targetPath = path.join(getAttachmentsDir(workspaceOwnerId), storedName);

      fs.writeFileSync(targetPath, req.file.buffer);

      const created = await prisma.pipelineCardAttachment.create({
        data: {
          cardId,
          fileName: originalName,
          storedName,
          mimeType: req.file.mimetype || 'application/octet-stream',
          sizeBytes: req.file.size,
          uploadedByName: req.user!.name,
        },
      });

      emitUserEvent(workspaceOwnerId, 'pipeline:updated', {
        pipelineId: card.pipelineId,
        cardId,
      });

      res.status(201).json({
        id: created.id,
        cardId: created.cardId,
        fileName: created.fileName,
        mimeType: created.mimeType,
        sizeBytes: created.sizeBytes,
        uploadedByName: created.uploadedByName,
        createdAt: created.createdAt.toISOString(),
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Erro ao anexar arquivo.',
      });
    }
  }
);

pipelineRouter.get('/attachments/:attachmentId/download', async (req, res) => {
  try {
    const workspaceOwnerId = getWorkspaceUserId(req);
    const { attachmentId } = req.params;
    const att = await prisma.pipelineCardAttachment.findFirst({
      where: { id: attachmentId, card: { userId: workspaceOwnerId } },
      include: { card: true },
    });
    if (!att) {
      res.status(404).json({ error: 'Anexo não encontrado.' });
      return;
    }
    if (!(await canAccessCard(req.user, att.card))) {
      res.status(403).json({ error: 'Sem permissão para baixar este anexo.' });
      return;
    }

    const filePath = path.join(getAttachmentsDir(workspaceOwnerId), att.storedName);
    if (!fs.existsSync(filePath)) {
      res.status(404).json({ error: 'Arquivo não encontrado no servidor.' });
      return;
    }

    res.setHeader('Content-Type', att.mimeType || 'application/octet-stream');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${encodeURIComponent(att.fileName)}"`
    );
    fs.createReadStream(filePath).pipe(res);
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Erro ao baixar anexo.',
    });
  }
});

pipelineRouter.delete('/attachments/:attachmentId', async (req, res) => {
  try {
    const workspaceOwnerId = getWorkspaceUserId(req);
    const { attachmentId } = req.params;
    const att = await prisma.pipelineCardAttachment.findFirst({
      where: { id: attachmentId, card: { userId: workspaceOwnerId } },
      include: { card: true },
    });
    if (!att) {
      res.status(404).json({ error: 'Anexo não encontrado.' });
      return;
    }
    if (!(await canAccessCard(req.user, att.card))) {
      res.status(403).json({ error: 'Sem permissão para remover este anexo.' });
      return;
    }

    const filePath = path.join(getAttachmentsDir(workspaceOwnerId), att.storedName);
    try {
      fs.rmSync(filePath, { force: true });
    } catch {
      // ignora erro se já não existir
    }

    await prisma.pipelineCardAttachment.delete({ where: { id: attachmentId } });
    emitUserEvent(workspaceOwnerId, 'pipeline:updated', {
      pipelineId: att.card.pipelineId,
      cardId: att.cardId,
    });
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Erro ao remover anexo.',
    });
  }
});
