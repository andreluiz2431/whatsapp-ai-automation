import cors from 'cors';
import express from 'express';
import fs from 'fs';
import http from 'http';
import path from 'path';
import { Server } from 'socket.io';
import { config } from './config';
import { ensureServerRecovery, prisma } from './db';
import { adminRouter } from './routes/admin';
import { authRouter } from './routes/auth';
import { calendarRouter, handleCalendarOAuthCallback } from './routes/calendar';
import { campaignsRouter } from './routes/campaigns';
import { conversationsRouter } from './routes/conversations';
import { dashboardRouter } from './routes/dashboard';
import { pipelineRouter } from './routes/pipeline';
import { rulesRouter } from './routes/rules';
import { settingsRouter } from './routes/settings';
import { teamRouter } from './routes/team';
import { trainingRouter } from './routes/training';
import { whatsappRouter } from './routes/whatsapp';
import { getUserRoom, setSocketServer } from './services/activityLog';
import { getAiUsageSummary } from './services/aiService';
import {
  extractTokenFromHeaders,
  getUserAccessBlockReason,
  rejectTeamAgent,
  requireAdmin,
  requireAuth,
  requireModule,
  resolveUserFromToken,
} from './services/authService';
import { campaignQueueManager } from './services/campaignQueue';
import {
  renderPrivacyPolicyHtml,
  renderTermsOfServiceHtml,
} from './services/legalPagesHtml';
import { migrateLegacyDataForOwner } from './services/legacyMigration';
import { whatsappManager } from './services/whatsappService';

async function bootstrap(): Promise<void> {
  await ensureServerRecovery();

  // Se o usuário dono (ex: alm28062001@gmail.com) já existir, migra imediatamente o backup legado
  const owner = await prisma.user.findFirst({
    where: config.ownerEmail
      ? { email: config.ownerEmail }
      : { isOwner: true },
    select: { id: true },
  });
  if (owner) {
    await migrateLegacyDataForOwner(owner.id);
  }

  const allowedOrigins = [
    config.frontendUrl,
    'http://localhost:5173',
    'http://127.0.0.1:5173',
    ...(process.env.RAILWAY_PUBLIC_DOMAIN
      ? [`https://${process.env.RAILWAY_PUBLIC_DOMAIN}`]
      : []),
  ].filter(Boolean);

  const app = express();
  app.set('trust proxy', 1);
  app.use(
    cors({
      origin: (origin, callback) => {
        if (!origin || allowedOrigins.includes(origin)) {
          callback(null, true);
          return;
        }
        callback(null, true);
      },
      credentials: true,
    })
  );
  app.use(express.json({ limit: '5mb' }));

  const server = http.createServer(app);
  const io = new Server(server, {
    cors: {
      origin: true,
      credentials: true,
      methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'],
    },
  });

  // Autenticação obrigatória no WebSocket — isola cada usuário em sua própria sala privada
  io.use(async (socket, next) => {
    try {
      const token = extractTokenFromHeaders(
        socket.handshake.headers.cookie,
        socket.handshake.headers.authorization
      );
      if (!token) {
        next(new Error('UNAUTHORIZED'));
        return;
      }
      const user = await resolveUserFromToken(token);
      if (!user || getUserAccessBlockReason(user)) {
        next(new Error('UNAUTHORIZED'));
        return;
      }
      socket.data.userId = user.workspaceOwnerId || user.id;
      socket.data.isTeamAgent = Boolean(user.isTeamAgent);
      next();
    } catch {
      next(new Error('UNAUTHORIZED'));
    }
  });

  setSocketServer(io);

  io.on('connection', async (socket) => {
    const userId = socket.data.userId as string;
    const isTeamAgent = Boolean(socket.data.isTeamAgent);
    await socket.join(getUserRoom(userId));

    const state = await whatsappManager.getSession(userId).getState();
    socket.emit(
      'whatsapp:status',
      isTeamAgent ? { ...state, qrDataUrl: null } : state
    );
    if (!isTeamAgent) {
      if (state.qrDataUrl) {
        socket.emit('whatsapp:qr', { qrDataUrl: state.qrDataUrl });
      }
      socket.emit(
        'campaign:runtime',
        campaignQueueManager.getRunner(userId).getRuntimeState()
      );
      getAiUsageSummary(userId)
        .then((usage) => socket.emit('ai:usage', usage))
        .catch(() => {});
    }
  });

  // Endpoints públicos mínimos
  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, timestamp: new Date().toISOString() });
  });
  app.use('/api/auth', authRouter);
  app.get('/api/calendar/oauth/callback', (req, res) => {
    void handleCalendarOAuthCallback(req, res);
  });

  // Todas as demais rotas exigem usuário autenticado e isolam dados por workspaceOwnerId
  app.use('/api/admin', requireAuth, requireAdmin, adminRouter);
  app.use('/api/whatsapp', requireAuth, whatsappRouter);
  app.use('/api/dashboard', requireAuth, dashboardRouter);
  app.use('/api/conversations', requireAuth, requireModule('conversations'), conversationsRouter);
  app.use('/api/pipeline', requireAuth, requireModule('pipeline'), pipelineRouter);
  app.use('/api/team', requireAuth, teamRouter);
  app.use('/api/rules', requireAuth, rejectTeamAgent, requireModule('rules'), rulesRouter);
  app.use('/api/campaigns', requireAuth, rejectTeamAgent, requireModule('campaigns'), campaignsRouter);
  app.use('/api/calendar', requireAuth, rejectTeamAgent, requireModule('calendar'), calendarRouter);
  app.use('/api/settings', requireAuth, rejectTeamAgent, settingsRouter);
  app.use('/api/training', requireAuth, rejectTeamAgent, requireModule('training'), trainingRouter);

  // Páginas públicas legais renderizadas no servidor (SSR) para crawlers de verificação OAuth do Google
  const googleSiteVerification = (
    process.env.GOOGLE_SITE_VERIFICATION || ''
  ).trim();
  const googleSiteVerificationFile = (
    process.env.GOOGLE_SITE_VERIFICATION_FILE || ''
  ).trim();

  if (googleSiteVerificationFile && /^google[a-zA-Z0-9_-]+\.html$/.test(googleSiteVerificationFile)) {
    app.get(`/${googleSiteVerificationFile}`, (_req, res) => {
      res
        .type('text/html; charset=utf-8')
        .send(`google-site-verification: ${googleSiteVerificationFile}`);
    });
  }

  app.get(
    ['/privacidade', '/privacy', '/privacy-policy', '/politica-de-privacidade'],
    (_req, res) => {
      res
        .type('text/html; charset=utf-8')
        .send(renderPrivacyPolicyHtml(googleSiteVerification || undefined));
    }
  );
  app.get(
    ['/termos', '/terms', '/terms-of-service', '/termos-de-servico', '/termos-de-uso'],
    (_req, res) => {
      res
        .type('text/html; charset=utf-8')
        .send(renderTermsOfServiceHtml(googleSiteVerification || undefined));
    }
  );

  // Serve o frontend compilado em produção (Railway single-service deploy)
  const frontendDist = path.resolve(__dirname, '../../frontend/dist');
  if (fs.existsSync(frontendDist)) {
    const indexHtmlPath = path.join(frontendDist, 'index.html');
    let cachedIndexHtml: string | null = null;
    if (fs.existsSync(indexHtmlPath)) {
      cachedIndexHtml = fs.readFileSync(indexHtmlPath, 'utf-8');
      if (googleSiteVerification) {
        const escaped = googleSiteVerification.replace(/"/g, '&quot;');
        cachedIndexHtml = cachedIndexHtml.replace(
          '</head>',
          `    <meta name="google-site-verification" content="${escaped}" />\n  </head>`
        );
      }
    }

    app.use(express.static(frontendDist, { index: false }));
    app.get(/^(?!\/api|\/socket\.io).*/, (_req, res) => {
      if (cachedIndexHtml) {
        res.type('text/html; charset=utf-8').send(cachedIndexHtml);
        return;
      }
      res.sendFile(indexHtmlPath);
    });
  }

  server.listen(config.port, '0.0.0.0', async () => {
    console.log(
      `\n🚀 Backend ZapFlow AI (Multi-Tenant) rodando em http://0.0.0.0:${config.port}\n`
    );
    await whatsappManager.autoConnectExistingSessions();
  });

  let shuttingDown = false;
  const gracefulShutdown = async (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`[Server] Recebido ${signal}. Encerrando conexões WhatsApp com segurança...`);
    whatsappManager.shutdownAll();
    io.close();
    server.close(async () => {
      await prisma.$disconnect().catch(() => {});
      process.exit(0);
    });
    setTimeout(() => process.exit(0), 4000).unref();
  };

  const isKnownNonFatalWhatsAppError = (err: unknown): boolean => {
    const msg =
      err instanceof Error
        ? err.message
        : typeof err === 'string'
        ? err
        : '';
    const stack = err instanceof Error ? err.stack || '' : '';
    const lowerMsg = msg.toLowerCase();
    const lowerStack = stack.toLowerCase();

    if (
      lowerStack.includes('@whiskeysockets/baileys') ||
      lowerStack.includes('libsignal')
    ) {
      return true;
    }
    return (
      lowerMsg.includes('bad-request') ||
      lowerMsg.includes('timed out') ||
      lowerMsg.includes('connection closed') ||
      lowerMsg.includes('stream errored') ||
      lowerMsg.includes('messagecountererror') ||
      lowerMsg.includes('bad mac') ||
      lowerMsg.includes('no sessions')
    );
  };

  process.on('SIGTERM', () => void gracefulShutdown('SIGTERM'));
  process.on('SIGINT', () => void gracefulShutdown('SIGINT'));
  process.on('unhandledRejection', (reason) => {
    if (isKnownNonFatalWhatsAppError(reason)) {
      const msg = reason instanceof Error ? reason.message : String(reason);
      const originFrame =
        reason instanceof Error && reason.stack
          ? reason.stack
              .split('\n')
              .slice(1, 5)
              .map((l) => l.trim())
              .join(' | ')
          : '';
      console.warn(
        `[Server] Rejeição não fatal do WhatsApp/Baileys interceptada (servidor online): ${msg}${originFrame ? ` [${originFrame}]` : ''}`
      );
      return;
    }
    console.error(
      '[Server] Promessa não tratada interceptada (mantendo servidor online):',
      reason
    );
  });
  process.on('uncaughtException', (err, origin) => {
    const code = (err as NodeJS.ErrnoException)?.code;
    if (code === 'EADDRINUSE' || code === 'EACCES') {
      console.error(`[Server] Erro fatal de inicialização (${code}):`, err);
      process.exit(1);
    }
    if (isKnownNonFatalWhatsAppError(err)) {
      console.warn(
        `[Server] Exceção não fatal do WhatsApp/Baileys interceptada (${origin}, servidor online): ${err.message}`
      );
      return;
    }
    console.error(
      `[Server] Exceção não capturada interceptada (${origin}, mantendo servidor online):`,
      err
    );
  });
}

bootstrap().catch((err) => {
  console.error('Falha crítica ao iniciar servidor:', err);
  process.exit(1);
});
