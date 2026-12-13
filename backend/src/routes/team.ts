import { Router } from 'express';
import { prisma } from '../db';
import { emitUserEvent, logActivity } from '../services/activityLog';
import {
  getWorkspaceUserId,
  hashPassword,
  rejectTeamAgent,
  serializePermissions,
} from '../services/authService';
import { formatCnpj, isValidCnpj, normalizeCnpj } from '../services/cnpj';

export const teamRouter = Router();

async function ensureMultiAgentUnlocked(ownerUserId: string): Promise<{
  ok: true;
  owner: { id: string; cnpj: string; companyName: string | null; name: string };
} | {
  ok: false;
  error: string;
}> {
  const owner = await prisma.user.findUnique({
    where: { id: ownerUserId },
    select: {
      id: true,
      name: true,
      cnpj: true,
      companyName: true,
      multiAgentEnabled: true,
    },
  });
  if (!owner) {
    return { ok: false, error: 'Conta proprietária não encontrada.' };
  }
  if (!owner.cnpj || !isValidCnpj(owner.cnpj)) {
    return {
      ok: false,
      error:
        'Cadastre primeiro um CNPJ válido e único para utilizar o módulo Multi-Atendente.',
    };
  }
  if (!owner.multiAgentEnabled) {
    return {
      ok: false,
      error:
        'O módulo Multi-Atendente está desabilitado por padrão. Aguarde a habilitação pelo Administrador do sistema após o cadastro do seu CNPJ.',
    };
  }
  return {
    ok: true,
    owner: {
      id: owner.id,
      cnpj: owner.cnpj,
      companyName: owner.companyName,
      name: owner.name,
    },
  };
}

/**
 * Lista enxuta de participantes ativos do workspace (dono + atendentes)
 * para exibição e atribuição de conversas/cards no Pipeline.
 * Disponível tanto para o dono quanto para os atendentes da conta.
 */
teamRouter.get('/agents', async (req, res) => {
  try {
    const workspaceOwnerId = getWorkspaceUserId(req);
    const [owner, members] = await Promise.all([
      prisma.user.findUnique({
        where: { id: workspaceOwnerId },
        select: {
          id: true,
          name: true,
          email: true,
          avatarUrl: true,
          companyName: true,
          multiAgentEnabled: true,
        },
      }),
      prisma.teamMember.findMany({
        where: { ownerUserId: workspaceOwnerId, isActive: true },
        orderBy: { name: 'asc' },
        include: {
          memberUser: {
            select: { id: true, name: true, email: true, avatarUrl: true },
          },
        },
      }),
    ]);

    const agents: Array<{
      userId: string | null;
      teamMemberId: string | null;
      name: string;
      email: string;
      roleTitle: string;
      isOwner: boolean;
      avatarUrl: string | null;
      accessScope: 'ALL' | 'SELECTED';
      linked: boolean;
    }> = [];

    if (owner) {
      agents.push({
        userId: owner.id,
        teamMemberId: null,
        name: owner.name,
        email: owner.email,
        roleTitle: 'Responsável / Dono',
        isOwner: true,
        avatarUrl: owner.avatarUrl,
        accessScope: 'ALL',
        linked: true,
      });
    }

    for (const m of members) {
      agents.push({
        userId: m.memberUserId,
        teamMemberId: m.id,
        name: m.memberUser?.name || m.name,
        email: m.email,
        roleTitle: m.roleTitle || 'Atendente',
        isOwner: false,
        avatarUrl: m.memberUser?.avatarUrl || null,
        accessScope: m.accessScope === 'SELECTED' ? 'SELECTED' : 'ALL',
        linked: Boolean(m.memberUserId),
      });
    }

    res.json({
      multiAgentEnabled: Boolean(owner?.multiAgentEnabled),
      companyName: owner?.companyName || owner?.name || null,
      agents,
    });
  } catch (err) {
    res.status(500).json({
      error:
        err instanceof Error
          ? err.message
          : 'Erro ao carregar atendentes da equipe.',
    });
  }
});

/**
 * Visão geral do módulo Multi-Atendente (CNPJ, status de aprovação e lista de atendentes).
 * Restrito ao dono da conta.
 */
teamRouter.get('/overview', rejectTeamAgent, async (req, res) => {
  try {
    const ownerUserId = req.user!.id;
    const [owner, members, totalConversations] = await Promise.all([
      prisma.user.findUnique({
        where: { id: ownerUserId },
        select: {
          id: true,
          name: true,
          email: true,
          cnpj: true,
          companyName: true,
          multiAgentEnabled: true,
        },
      }),
      prisma.teamMember.findMany({
        where: { ownerUserId },
        orderBy: { createdAt: 'desc' },
        include: {
          memberUser: {
            select: {
              id: true,
              name: true,
              email: true,
              avatarUrl: true,
              lastLoginAt: true,
            },
          },
          conversationAssignments: {
            select: { conversationId: true },
          },
        },
      }),
      prisma.conversation.count({ where: { userId: ownerUserId } }),
    ]);

    if (!owner) {
      res.status(404).json({ error: 'Conta não encontrada.' });
      return;
    }

    const hasValidCnpj = Boolean(owner.cnpj && isValidCnpj(owner.cnpj));
    const canManageTeam = Boolean(hasValidCnpj && owner.multiAgentEnabled);

    res.json({
      company: {
        cnpj: owner.cnpj || '',
        cnpjFormatted: owner.cnpj ? formatCnpj(owner.cnpj) : '',
        companyName: owner.companyName || '',
        hasValidCnpj,
        multiAgentEnabled: Boolean(owner.multiAgentEnabled),
        canManageTeam,
      },
      summary: {
        totalMembers: members.length,
        activeMembers: members.filter((m) => m.isActive).length,
        linkedMembers: members.filter((m) => Boolean(m.memberUserId)).length,
        totalConversations,
      },
      members: members.map((m) => ({
        id: m.id,
        email: m.email,
        name: m.name,
        roleTitle: m.roleTitle,
        accessScope: m.accessScope === 'SELECTED' ? 'SELECTED' : 'ALL',
        canViewPipeline: m.canViewPipeline,
        isActive: m.isActive,
        memberUserId: m.memberUserId,
        linked: Boolean(m.memberUserId),
        avatarUrl: m.memberUser?.avatarUrl || null,
        lastLoginAt: m.memberUser?.lastLoginAt
          ? m.memberUser.lastLoginAt.toISOString()
          : null,
        assignedConversationIds: m.conversationAssignments.map(
          (a) => a.conversationId
        ),
        createdAt: m.createdAt.toISOString(),
      })),
    });
  } catch (err) {
    res.status(500).json({
      error:
        err instanceof Error
          ? err.message
          : 'Erro ao carregar módulo Multi-Atendente.',
    });
  }
});

/**
 * Cadastra ou atualiza o CNPJ válido e único e a Razão Social/Nome da Empresa.
 * O módulo permanece desabilitado até aprovação do Admin do sistema.
 */
teamRouter.put('/company', rejectTeamAgent, async (req, res) => {
  try {
    const ownerUserId = req.user!.id;
    const rawCnpj = String(req.body?.cnpj || '').trim();
    const companyName = String(req.body?.companyName || '').trim().slice(0, 120);

    const normalized = normalizeCnpj(rawCnpj);
    if (!normalized) {
      res.status(400).json({
        error: 'Informe um CNPJ válido com 14 dígitos.',
      });
      return;
    }
    if (!isValidCnpj(normalized)) {
      res.status(400).json({
        error:
          'CNPJ inválido. Verifique os 14 dígitos (validação oficial dos dígitos verificadores).',
      });
      return;
    }

    const existingWithCnpj = await prisma.user.findFirst({
      where: {
        cnpj: normalized,
        NOT: { id: ownerUserId },
      },
      select: { id: true },
    });
    if (existingWithCnpj) {
      res.status(409).json({
        error:
          'Este CNPJ já está cadastrado em outra conta do sistema. Cada CNPJ deve ser único.',
      });
      return;
    }

    const updated = await prisma.user.update({
      where: { id: ownerUserId },
      data: {
        cnpj: normalized,
        companyName: companyName || null,
      },
      select: {
        cnpj: true,
        companyName: true,
        multiAgentEnabled: true,
      },
    });

    await logActivity(
      ownerUserId,
      'SYSTEM',
      `CNPJ ${formatCnpj(normalized)}${companyName ? ` (${companyName})` : ''} cadastrado na conta.${
        updated.multiAgentEnabled
          ? ''
          : ' Aguardando habilitação do módulo Multi-Atendente pelo Administrador.'
      }`,
      'SUCCESS'
    );

    res.json({
      ok: true,
      company: {
        cnpj: updated.cnpj || '',
        cnpjFormatted: updated.cnpj ? formatCnpj(updated.cnpj) : '',
        companyName: updated.companyName || '',
        hasValidCnpj: true,
        multiAgentEnabled: Boolean(updated.multiAgentEnabled),
        canManageTeam: Boolean(updated.multiAgentEnabled),
      },
    });
  } catch (err) {
    res.status(500).json({
      error:
        err instanceof Error
          ? err.message
          : 'Erro ao salvar CNPJ da empresa.',
    });
  }
});

/**
 * Cadastra (pré-cadastra) um novo atendente na empresa.
 * Só permitido quando CNPJ válido está cadastrado E módulo Multi-Atendente foi habilitado pelo Admin.
 */
teamRouter.post('/members', rejectTeamAgent, async (req, res) => {
  try {
    const ownerUserId = req.user!.id;
    const gate = await ensureMultiAgentUnlocked(ownerUserId);
    if (!gate.ok) {
      res.status(403).json({ error: gate.error });
      return;
    }

    const name = String(req.body?.name || '').trim().slice(0, 100);
    const email = String(req.body?.email || '').trim().toLowerCase();
    const roleTitle =
      String(req.body?.roleTitle || 'Atendente').trim().slice(0, 60) ||
      'Atendente';
    const accessScope =
      String(req.body?.accessScope || 'ALL').trim().toUpperCase() === 'SELECTED'
        ? 'SELECTED'
        : 'ALL';
    const canViewPipeline =
      req.body?.canViewPipeline !== undefined
        ? Boolean(req.body.canViewPipeline)
        : true;
    const initialPassword = String(req.body?.initialPassword || '');
    const conversationIds: string[] = Array.isArray(req.body?.conversationIds)
      ? req.body.conversationIds
          .map((id: unknown) => String(id || '').trim())
          .filter(Boolean)
      : [];

    if (!name || !email || !email.includes('@')) {
      res.status(400).json({ error: 'Informe nome e um e-mail válido para o atendente.' });
      return;
    }
    if (email === req.user!.email.toLowerCase()) {
      res.status(400).json({
        error: 'Você não pode cadastrar o seu próprio e-mail como atendente.',
      });
      return;
    }
    if (initialPassword && initialPassword.length < 6) {
      res.status(400).json({
        error: 'A senha inicial opcional deve ter no mínimo 6 caracteres.',
      });
      return;
    }

    const existingMember = await prisma.teamMember.findUnique({
      where: { email },
    });
    if (existingMember) {
      res.status(409).json({
        error:
          existingMember.ownerUserId === ownerUserId
            ? 'Este e-mail já está cadastrado na sua equipe.'
            : 'Este e-mail já está vinculado como atendente em outra empresa.',
      });
      return;
    }

    const existingUser = await prisma.user.findUnique({ where: { email } });
    if (existingUser && (existingUser.isOwner || existingUser.role === 'ADMIN')) {
      res.status(400).json({
        error: 'Não é possível vincular um administrador da plataforma como atendente.',
      });
      return;
    }

    let linkedUserId: string | null = existingUser?.id || null;

    // Se o dono informou uma senha inicial e o usuário ainda não existe, já cria a conta pronta para login
    if (!existingUser && initialPassword.length >= 6) {
      const createdAgentUser = await prisma.user.create({
        data: {
          name,
          email,
          passwordHash: hashPassword(initialPassword),
          isOwner: false,
          role: 'USER',
          status: 'ACTIVE',
          plan: 'FREE',
          licenseStatus: 'ACTIVE',
          permissionsJson: serializePermissions({
            conversations: true,
            pipeline: canViewPipeline,
            rules: false,
            training: false,
            campaigns: false,
            vision: false,
            audio: false,
            calendar: false,
          }),
        },
      });
      linkedUserId = createdAgentUser.id;
    }

    // Valida que todas as conversas selecionadas pertencem a este dono
    let validConvIds: string[] = [];
    if (accessScope === 'SELECTED' && conversationIds.length > 0) {
      const owned = await prisma.conversation.findMany({
        where: { userId: ownerUserId, id: { in: conversationIds } },
        select: { id: true },
      });
      validConvIds = owned.map((c) => c.id);
    }

    const created = await prisma.teamMember.create({
      data: {
        ownerUserId,
        memberUserId: linkedUserId,
        email,
        name,
        roleTitle,
        accessScope,
        canViewPipeline,
        isActive: true,
        ...(validConvIds.length > 0
          ? {
              conversationAssignments: {
                create: validConvIds.map((conversationId) => ({
                  conversationId,
                })),
              },
            }
          : {}),
      },
      include: {
        conversationAssignments: { select: { conversationId: true } },
      },
    });

    emitUserEvent(ownerUserId, 'team:updated', {});
    await logActivity(
      ownerUserId,
      'SYSTEM',
      `Atendente ${name} (${email}) cadastrado na equipe (${
        accessScope === 'ALL'
          ? 'acesso a todas as conversas'
          : `${validConvIds.length} conversa(s) selecionada(s)`
      }).`,
      'SUCCESS'
    );

    res.status(201).json({
      id: created.id,
      email: created.email,
      name: created.name,
      roleTitle: created.roleTitle,
      accessScope: created.accessScope,
      canViewPipeline: created.canViewPipeline,
      isActive: created.isActive,
      memberUserId: created.memberUserId,
      linked: Boolean(created.memberUserId),
      assignedConversationIds: created.conversationAssignments.map(
        (a) => a.conversationId
      ),
      createdAt: created.createdAt.toISOString(),
    });
  } catch (err) {
    res.status(500).json({
      error:
        err instanceof Error ? err.message : 'Erro ao cadastrar atendente.',
    });
  }
});

teamRouter.patch('/members/:id', rejectTeamAgent, async (req, res) => {
  try {
    const ownerUserId = req.user!.id;
    const gate = await ensureMultiAgentUnlocked(ownerUserId);
    if (!gate.ok) {
      res.status(403).json({ error: gate.error });
      return;
    }

    const id = String(req.params.id);
    const existing = await prisma.teamMember.findFirst({
      where: { id, ownerUserId },
    });
    if (!existing) {
      res.status(404).json({ error: 'Atendente não encontrado.' });
      return;
    }

    const data: Record<string, unknown> = {};
    if (req.body?.name !== undefined && String(req.body.name).trim()) {
      data.name = String(req.body.name).trim().slice(0, 100);
    }
    if (req.body?.roleTitle !== undefined && String(req.body.roleTitle).trim()) {
      data.roleTitle = String(req.body.roleTitle).trim().slice(0, 60);
    }
    if (req.body?.accessScope !== undefined) {
      data.accessScope =
        String(req.body.accessScope).trim().toUpperCase() === 'SELECTED'
          ? 'SELECTED'
          : 'ALL';
    }
    if (req.body?.canViewPipeline !== undefined) {
      data.canViewPipeline = Boolean(req.body.canViewPipeline);
    }
    if (req.body?.isActive !== undefined) {
      data.isActive = Boolean(req.body.isActive);
    }

    if (
      req.body?.newPassword &&
      String(req.body.newPassword).length >= 6 &&
      existing.memberUserId
    ) {
      await prisma.user.update({
        where: { id: existing.memberUserId },
        data: { passwordHash: hashPassword(String(req.body.newPassword)) },
      });
    }

    const updated = await prisma.teamMember.update({
      where: { id },
      data,
      include: {
        conversationAssignments: { select: { conversationId: true } },
      },
    });

    if (Array.isArray(req.body?.conversationIds)) {
      const ids = req.body.conversationIds
        .map((cid: unknown) => String(cid || '').trim())
        .filter(Boolean);
      const owned = await prisma.conversation.findMany({
        where: { userId: ownerUserId, id: { in: ids } },
        select: { id: true },
      });
      await prisma.$transaction([
        prisma.teamMemberConversation.deleteMany({
          where: { teamMemberId: id },
        }),
        ...owned.map((c) =>
          prisma.teamMemberConversation.create({
            data: { teamMemberId: id, conversationId: c.id },
          })
        ),
      ]);
    }

    emitUserEvent(ownerUserId, 'team:updated', {});
    await logActivity(
      ownerUserId,
      'SYSTEM',
      `Atendente ${updated.name} (${updated.email}) atualizado (${updated.isActive ? 'Ativo' : 'Pausado'}).`,
      'INFO'
    );

    res.json({ ok: true, id: updated.id });
  } catch (err) {
    res.status(500).json({
      error:
        err instanceof Error ? err.message : 'Erro ao atualizar atendente.',
    });
  }
});

teamRouter.put('/members/:id/conversations', rejectTeamAgent, async (req, res) => {
  try {
    const ownerUserId = req.user!.id;
    const gate = await ensureMultiAgentUnlocked(ownerUserId);
    if (!gate.ok) {
      res.status(403).json({ error: gate.error });
      return;
    }

    const id = String(req.params.id);
    const existing = await prisma.teamMember.findFirst({
      where: { id, ownerUserId },
    });
    if (!existing) {
      res.status(404).json({ error: 'Atendente não encontrado.' });
      return;
    }

    const rawIds: string[] = Array.isArray(req.body?.conversationIds)
      ? req.body.conversationIds
          .map((cid: unknown) => String(cid || '').trim())
          .filter(Boolean)
      : [];

    const owned = await prisma.conversation.findMany({
      where: { userId: ownerUserId, id: { in: rawIds } },
      select: { id: true },
    });
    const validIds = owned.map((c) => c.id);

    await prisma.$transaction([
      prisma.teamMemberConversation.deleteMany({
        where: { teamMemberId: id },
      }),
      ...validIds.map((conversationId) =>
        prisma.teamMemberConversation.create({
          data: { teamMemberId: id, conversationId },
        })
      ),
    ]);

    emitUserEvent(ownerUserId, 'team:updated', {});
    emitUserEvent(ownerUserId, 'conversation:updated', { teamChanged: true });
    await logActivity(
      ownerUserId,
      'SYSTEM',
      `Conversas atribuídas ao atendente ${existing.name} atualizadas (${validIds.length} selecionada(s)).`,
      'INFO'
    );

    res.json({ ok: true, assignedConversationIds: validIds });
  } catch (err) {
    res.status(500).json({
      error:
        err instanceof Error
          ? err.message
          : 'Erro ao atualizar conversas do atendente.',
    });
  }
});

teamRouter.delete('/members/:id', rejectTeamAgent, async (req, res) => {
  try {
    const ownerUserId = req.user!.id;
    const id = String(req.params.id);
    const existing = await prisma.teamMember.findFirst({
      where: { id, ownerUserId },
    });
    if (!existing) {
      res.status(404).json({ error: 'Atendente não encontrado.' });
      return;
    }

    await prisma.teamMember.delete({ where: { id } });

    if (existing.memberUserId) {
      await prisma.conversation.updateMany({
        where: {
          userId: ownerUserId,
          assignedToUserId: existing.memberUserId,
        },
        data: {
          assignedToUserId: null,
          assignedToName: null,
        },
      });
    }

    emitUserEvent(ownerUserId, 'team:updated', {});
    await logActivity(
      ownerUserId,
      'SYSTEM',
      `Atendente ${existing.name} (${existing.email}) removido da equipe.`,
      'WARN'
    );

    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Erro ao remover atendente.',
    });
  }
});
